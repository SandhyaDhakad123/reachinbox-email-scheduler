import { randomBytes } from "node:crypto";
import session from "express-session";
import type { Redis } from "ioredis";
import { redisConnection } from "./redis";

const SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;

interface SessionStoreOptions {
  redis?: Redis;
  prefix?: string;
}

export class RedisSessionStore extends session.Store {
  private readonly redis: Redis;
  private readonly prefix: string;

  constructor(options: SessionStoreOptions = {}) {
    super();
    this.redis = options.redis ?? redisConnection;
    this.prefix = options.prefix ?? "reachinbox:sess:";
  }

  override get(
    sessionId: string,
    callback: (error: unknown, value?: session.SessionData | null) => void,
  ): void {
    void this.redis
      .get(this.key(sessionId))
      .then((serialized) => {
        if (serialized === null) {
          callback(null, null);
          return;
        }

        const value: unknown = JSON.parse(serialized);
        if (typeof value !== "object" || value === null || !("cookie" in value)) {
          callback(new Error("Stored session data is invalid."));
          return;
        }
        callback(null, value as session.SessionData);
      })
      .catch(callback);
  }

  override set(
    sessionId: string,
    value: session.SessionData,
    callback?: (error?: unknown) => void,
  ): void {
    const expiresAt = value.cookie.expires
      ? new Date(value.cookie.expires).getTime()
      : Date.now() + (value.cookie.maxAge ?? SESSION_MAX_AGE_MS);
    const ttlSeconds = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));

    void this.redis
      .set(this.key(sessionId), JSON.stringify(value), "EX", ttlSeconds)
      .then(() => callback?.())
      .catch((error: unknown) => callback?.(error));
  }

  override destroy(
    sessionId: string,
    callback?: (error?: unknown) => void,
  ): void {
    void this.redis
      .del(this.key(sessionId))
      .then(() => callback?.())
      .catch((error: unknown) => callback?.(error));
  }

  override touch(
    sessionId: string,
    value: session.SessionData,
    callback?: (error?: unknown) => void,
  ): void {
    const expiresAt = value.cookie.expires
      ? new Date(value.cookie.expires).getTime()
      : Date.now() + (value.cookie.maxAge ?? SESSION_MAX_AGE_MS);
    const ttlSeconds = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
    void this.redis
      .expire(this.key(sessionId), ttlSeconds)
      .then(() => callback?.())
      .catch((error: unknown) => callback?.(error));
  }

  private key(sessionId: string): string {
    return `${this.prefix}${sessionId}`;
  }
}

export interface SessionMiddlewareOptions {
  secret?: string;
  prefix?: string;
  maxAgeMs?: number;
  secure?: boolean;
}

export function isSessionSecretConfigured(): boolean {
  return Boolean(process.env.SESSION_SECRET?.trim() && process.env.SESSION_SECRET.trim().length >= 32);
}

export function createSessionMiddleware(
  options: SessionMiddlewareOptions = {},
): ReturnType<typeof session> {
  const maxAgeMs = options.maxAgeMs ?? SESSION_MAX_AGE_MS;
  const configuredSecret = options.secret ?? process.env.SESSION_SECRET?.trim();
  const secret =
    configuredSecret && configuredSecret.length >= 32
      ? configuredSecret
      : randomBytes(32).toString("base64url");
  const secure =
    options.secure ??
    (process.env.NODE_ENV === "production" ||
      process.env.GOOGLE_CALLBACK_URL?.startsWith("https://") === true ||
      process.env.FRONTEND_URL?.startsWith("https://") === true);

  return session({
    name: "reachinbox.sid",
    secret,
    store: new RedisSessionStore({ prefix: options.prefix }),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure,
      maxAge: maxAgeMs,
    },
  });
}
