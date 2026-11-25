import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import {
  findOrCreateGoogleUser,
  findGoogleAccountId,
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
import {
  isValidEmail,
  loginWithPassword,
  registerWithPassword,
  setPasswordForGoogleUser,
  validatePassword,
  validateRegistration,
} from "../services/password-auth.service";
import {
  recordFailedLoginAttempt,
  resetFailedLoginAttempts,
  type AuthenticationRateLimitOptions,
} from "../middleware/auth-rate-limit";

const GOOGLE_STATE_TTL_MS = 10 * 60 * 1000;
const PASSWORD_SETUP_REAUTH_TTL_MS = 5 * 60 * 1000;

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
  rateLimit?: AuthenticationRateLimitOptions;
}

export class AuthController {
  private readonly provider: GoogleOAuthProvider;
  private readonly sessionSecretAvailable: () => boolean;
  private readonly stateTtlMs: number;
  private readonly rateLimitOptions: AuthenticationRateLimitOptions;

  constructor(options: AuthRouterOptions = {}) {
    this.provider = options.provider ?? googleOidcProvider;
    this.sessionSecretAvailable =
      options.sessionSecretAvailable ??
      (() => Boolean(process.env.SESSION_SECRET?.trim() && process.env.SESSION_SECRET.trim().length >= 32));
    this.stateTtlMs = options.stateTtlMs ?? GOOGLE_STATE_TTL_MS;
    this.rateLimitOptions = options.rateLimit ?? {};
  }

  register = async (request: Request, response: Response): Promise<void> => {
    const body: unknown = request.body;
    const email =
      typeof body === "object" && body !== null && "email" in body
        ? body.email
        : undefined;
    const password =
      typeof body === "object" && body !== null && "password" in body
        ? body.password
        : undefined;
    const credentials = validateRegistration(email, password);
    await registerWithPassword(
      credentials.email,
      credentials.password,
    );
    response.status(202).json({
      success: true,
      message: "If registration succeeded, sign in with your email and password.",
    });
  };

  startPasswordSetup = async (
    request: Request,
    response: Response,
  ): Promise<void> => {
    const userId = request.session.userId;
    if (!userId) {
      response.status(401).json({
        success: false,
        message: "Authentication is required.",
      });
      return;
    }
    if (!this.provider.isConfigured() || !this.sessionSecretAvailable()) {
      response.status(503).json({
        success: false,
        message: "Google sign-in is not configured.",
      });
      return;
    }
    const googleAccountId = await findGoogleAccountId(userId);
    if (!googleAccountId) {
      response.status(409).json({
        success: false,
        message: "A Google-authenticated account is required to set a password.",
      });
      return;
    }

    const transaction: GoogleOAuthTransaction = {
      state: randomToken(),
      nonce: randomToken(),
      codeVerifier: randomToken(),
      prompt: "login",
      maxAge: 0,
    };
    const authorizationUrl = await this.provider.createAuthorizationUrl(transaction);
    delete request.session.passwordSetupReauth;
    request.session.googleOAuth = {
      ...transaction,
      purpose: "password_setup",
      expectedUserId: userId,
      createdAt: Date.now(),
    };
    await saveSession(request);
    response.redirect(302, authorizationUrl);
  };

  login = async (request: Request, response: Response): Promise<void> => {
    const body: unknown = request.body;
    const email =
      typeof body === "object" && body !== null && "email" in body
        ? body.email
        : undefined;
    const password =
      typeof body === "object" && body !== null && "password" in body
        ? body.password
        : undefined;
    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      !isValidEmail(email.trim())
    ) {
      await this.respondToFailedLogin(request, response);
      return;
    }

    const user = await loginWithPassword(email, password);
    if (!user) {
      await this.respondToFailedLogin(request, response);
      return;
    }

    await resetFailedLoginAttempts(request, this.rateLimitOptions);
    await regenerateSession(request);
    request.session.userId = user.id;
    await saveSession(request);
    response.status(200).json({ user });
  };

  private async respondToFailedLogin(
    request: Request,
    response: Response,
  ): Promise<void> {
    const rateLimited = await recordFailedLoginAttempt(
      request,
      this.rateLimitOptions,
    );
    response.status(rateLimited ? 429 : 401).json({
      success: false,
      message: rateLimited
        ? "Too many failed login attempts. Try again in 5 minutes."
        : "Invalid email or password.",
    });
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

    if (transaction.purpose === "password_setup") {
      const currentUserId = request.session.userId;
      const authTime = identity.authTime;
      const now = Date.now();
      if (
        !transaction.expectedUserId ||
        currentUserId !== transaction.expectedUserId ||
        typeof authTime !== "number" ||
        authTime * 1000 > now + 60_000 ||
        now - authTime * 1000 > PASSWORD_SETUP_REAUTH_TTL_MS
      ) {
        response.status(401).json({
          success: false,
          message: "Recent Google reauthentication could not be verified.",
        });
        return;
      }

      const linkedGoogleAccountId = await findGoogleAccountId(currentUserId);
      if (linkedGoogleAccountId !== identity.subject) {
        response.status(403).json({
          success: false,
          message: "The Google account does not match this signed-in account.",
        });
        return;
      }

      request.session.passwordSetupReauth = {
        userId: currentUserId,
        googleAccountId: identity.subject,
        verifiedAt: now,
      };
      await saveSession(request);
      const destination = frontendUrl();
      destination.pathname = "/settings";
      destination.search = "";
      destination.hash = "";
      destination.searchParams.set("passwordSetup", "verified");
      response.redirect(303, destination.href);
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

  setPassword = async (request: Request, response: Response): Promise<void> => {
    const userId = request.session.userId;
    const reauthentication = request.session.passwordSetupReauth;
    if (
      !userId ||
      !reauthentication ||
      reauthentication.userId !== userId ||
      Date.now() - reauthentication.verifiedAt >
        PASSWORD_SETUP_REAUTH_TTL_MS
    ) {
      delete request.session.passwordSetupReauth;
      await saveSession(request);
      response.status(403).json({
        success: false,
        message: "Reauthenticate with Google before setting a password.",
      });
      return;
    }

    const body: unknown = request.body;
    const password =
      typeof body === "object" && body !== null && "password" in body
        ? body.password
        : undefined;
    const validPassword = validatePassword(password);
    const googleAccountId = await findGoogleAccountId(userId);
    if (!googleAccountId || googleAccountId !== reauthentication.googleAccountId) {
      delete request.session.passwordSetupReauth;
      await saveSession(request);
      response.status(403).json({
        success: false,
        message: "The Google account does not match this signed-in account.",
      });
      return;
    }

    delete request.session.passwordSetupReauth;
    await saveSession(request);
    await setPasswordForGoogleUser(userId, googleAccountId, validPassword);
    const user = await findUserProfile(userId);
    if (!user) {
      throw new HttpError(401, "Authentication is required.");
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
