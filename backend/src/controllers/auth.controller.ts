import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import {
  findOrCreateGoogleUser,
  findUserProfile,
} from "../services/user-account.service";
import type {
  GoogleIdentity,
  GoogleOAuthProvider,
  GoogleOAuthTransaction,
} from "../services/google-oauth.service";
import type { PublicUserProfile } from "../services/user-account.service";
import { googleOidcProvider } from "../services/google-oauth.service";
import { HttpError } from "../services/http-error";

const GOOGLE_STATE_TTL_MS = 10 * 60 * 1000;

function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

function stateMatches(expected: string, actual: string): boolean {
  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(actual);
  return (
    expectedBuffer.length === actualBuffer.length &&
    timingSafeEqual(expectedBuffer, actualBuffer)
  );
}

function queryValue(request: Request, name: string): string | undefined {
  const value = request.query[name];
  return typeof value === "string" ? value : undefined;
}

function frontendUrl(): URL {
  const value = process.env.FRONTEND_URL?.trim() || "http://localhost:5173";
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    (process.env.NODE_ENV === "production" && url.protocol !== "https:")
  ) {
    throw new HttpError(503, "Frontend redirect configuration is invalid.");
  }
  return url;
}

function callbackParameters(request: Request): URLSearchParams {
  const query = request.originalUrl.split("?", 2)[1] ?? "";
  return new URLSearchParams(query);
}

function clearGoogleTransaction(request: Request): Promise<void> {
  delete request.session.googleOAuth;
  return new Promise((resolve, reject) => {
    request.session.save((error) => (error ? reject(error) : resolve()));
  });
}

function regenerateSession(request: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    request.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

function destroySession(request: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    request.session.destroy((error) => (error ? reject(error) : resolve()));
  });
}

function saveSession(request: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    request.session.save((error) => (error ? reject(error) : resolve()));
  });
}

export interface AuthRouterOptions {
  provider?: GoogleOAuthProvider;
  sessionSecretAvailable?: () => boolean;
  stateTtlMs?: number;
}

export class GoogleAuthController {
  private readonly provider: GoogleOAuthProvider;
  private readonly sessionSecretAvailable: () => boolean;
  private readonly stateTtlMs: number;

  constructor(options: AuthRouterOptions = {}) {
    this.provider = options.provider ?? googleOidcProvider;
    this.sessionSecretAvailable =
      options.sessionSecretAvailable ??
      (() => Boolean(process.env.SESSION_SECRET?.trim() && process.env.SESSION_SECRET.trim().length >= 32));
    this.stateTtlMs = options.stateTtlMs ?? GOOGLE_STATE_TTL_MS;
  }

  start = async (request: Request, response: Response): Promise<void> => {
    if (!this.provider.isConfigured() || !this.sessionSecretAvailable()) {
      response.status(503).json({
        success: false,
        message: "Google sign-in is not configured.",
      });
      return;
    }

    const transaction: GoogleOAuthTransaction = {
      state: randomToken(),
      nonce: randomToken(),
      codeVerifier: randomToken(),
    };
    const authorizationUrl = await this.provider.createAuthorizationUrl(transaction);
    request.session.googleOAuth = {
      ...transaction,
      createdAt: Date.now(),
    };
    await saveSession(request);
    response.redirect(302, authorizationUrl);
  };

  callback = async (request: Request, response: Response): Promise<void> => {
    if (!this.provider.isConfigured() || !this.sessionSecretAvailable()) {
      response.status(503).json({
        success: false,
        message: "Google sign-in is not configured.",
      });
      return;
    }

    const transaction = request.session.googleOAuth;
    const state = queryValue(request, "state");
    if (
      !transaction ||
      !state ||
      Date.now() - transaction.createdAt > this.stateTtlMs ||
      !stateMatches(transaction.state, state)
    ) {
      await clearGoogleTransaction(request);
      response.status(400).json({
        success: false,
        message: "The Google authorization request is invalid or expired.",
      });
      return;
    }

    const error = queryValue(request, "error");
    if (error) {
      await clearGoogleTransaction(request);
      response.status(401).json({
        success: false,
        message: "Google sign-in was not completed.",
      });
      return;
    }

    const code = queryValue(request, "code");
    if (!code) {
      await clearGoogleTransaction(request);
      response.status(400).json({
        success: false,
        message: "The Google authorization callback is missing a code.",
      });
      return;
    }

    await clearGoogleTransaction(request);
    let identity: GoogleIdentity;
    try {
      identity = await this.provider.exchangeAuthorizationCode(
        callbackParameters(request),
        transaction,
      );
    } catch (error) {
      if (error instanceof HttpError) {
        response.status(error.statusCode).json({
          success: false,
          message: error.message,
        });
        return;
      }
      console.warn("[auth:google] Callback rejected by provider or token validation.");
      response.status(401).json({
        success: false,
        message: "Google sign-in could not be verified.",
      });
      return;
    }

    let user: PublicUserProfile;
    try {
      user = await findOrCreateGoogleUser(identity);
    } catch (error) {
      if (!(error instanceof HttpError)) {
        throw error;
      }
      response.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
      return;
    }

    await regenerateSession(request);
    request.session.userId = user.id;
    await saveSession(request);

    const destination = frontendUrl();
    destination.searchParams.set("auth", "success");
    response.redirect(303, destination.href);
  };

  me = async (request: Request, response: Response): Promise<void> => {
    const userId = request.session.userId;
    if (!userId) {
      response.status(401).json({
        success: false,
        message: "Authentication is required.",
      });
      return;
    }
    const user = await findUserProfile(userId);
    if (!user) {
      await destroySession(request);
      response.status(401).json({
        success: false,
        message: "Authentication is required.",
      });
      return;
    }
    response.status(200).json({ user });
  };

  logout = async (request: Request, response: Response): Promise<void> => {
    await destroySession(request);
    response.clearCookie("reachinbox.sid", {
      httpOnly: true,
      sameSite: "lax",
      secure:
        process.env.NODE_ENV === "production" ||
        process.env.GOOGLE_CALLBACK_URL?.startsWith("https://") === true ||
        process.env.FRONTEND_URL?.startsWith("https://") === true,
    });
    response.status(200).json({ success: true });
  };
}
