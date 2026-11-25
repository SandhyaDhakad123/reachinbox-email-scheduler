import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { redisConnection } from "../config/redis";

const DEFAULT_COOLDOWN_SECONDS = 5 * 60;
const DEFAULT_FAILED_LOGIN_LIMIT = 30;
const DEFAULT_SIGNUP_LIMIT = 15;
const DEFAULT_AUXILIARY_LIMIT = 15;

export interface AuthenticationRateLimitOptions {
  keyPrefix?: string;
  failedLoginMaxAttempts?: number;
  signupMaxAttempts?: number;
  auxiliaryMaxAttempts?: number;
  cooldownSeconds?: number;
}

export type AuthenticationRateLimitBucket = "signup" | "auxiliary";

const INCREMENT_UNTIL_LIMIT = `
  local count = tonumber(redis.call("GET", KEYS[1]) or "0")
  local limit = tonumber(ARGV[2])
  if count >= limit then
    return -count
  end
  count = redis.call("INCR", KEYS[1])
  if count == 1 or count == limit then
    redis.call("EXPIRE", KEYS[1], ARGV[1])
  end
  return count
`;

function rateLimitKey(
  request: Request,
  options: AuthenticationRateLimitOptions,
  category: string,
): string {
  const keyPrefix = options.keyPrefix ?? "reachinbox:auth:rate-limit:";
  const addressHash = createHash("sha256")
    .update(request.ip ?? "unknown")
    .digest("hex");
  return `${keyPrefix}${category}:${addressHash}`;
}

function limitForBucket(
  bucket: AuthenticationRateLimitBucket,
  options: AuthenticationRateLimitOptions,
): number {
  return bucket === "signup"
    ? options.signupMaxAttempts ?? DEFAULT_SIGNUP_LIMIT
    : options.auxiliaryMaxAttempts ?? DEFAULT_AUXILIARY_LIMIT;
}

function rateLimitedResponse(
  response: Response,
  message: string,
): void {
  response.status(429).json({ success: false, message });
}

export function createAuthenticationRateLimiter(
  bucket: AuthenticationRateLimitBucket,
  options: AuthenticationRateLimitOptions = {},
): (request: Request, response: Response, next: NextFunction) => Promise<void> {
  const maxAttempts = limitForBucket(bucket, options);
  const cooldownSeconds =
    options.cooldownSeconds ?? DEFAULT_COOLDOWN_SECONDS;
  const category = bucket === "signup" ? "signup" : "auxiliary";
  const message =
    bucket === "signup"
      ? "Too many signup attempts. Try again in 5 minutes."
      : "Too many authentication attempts. Try again in 5 minutes.";

  return async (request, response, next) => {
    const key = rateLimitKey(request, options, category);
    const attemptCount = Number(
      await redisConnection.eval(
        INCREMENT_UNTIL_LIMIT,
        1,
        key,
        cooldownSeconds,
        maxAttempts,
      ),
    );
    if (attemptCount < 0 || attemptCount > maxAttempts) {
      rateLimitedResponse(response, message);
      return;
    }
    next();
  };
}

export function createFailedLoginRateLimiter(
  options: AuthenticationRateLimitOptions = {},
): (request: Request, response: Response, next: NextFunction) => Promise<void> {
  const maxAttempts =
    options.failedLoginMaxAttempts ?? DEFAULT_FAILED_LOGIN_LIMIT;
  return async (request, response, next) => {
    const key = rateLimitKey(request, options, "login-failed");
    const attemptCount = Number(await redisConnection.get(key) ?? 0);
    if (attemptCount >= maxAttempts) {
      rateLimitedResponse(
        response,
        "Too many failed login attempts. Try again in 5 minutes.",
      );
      return;
    }
    next();
  };
}

export async function recordFailedLoginAttempt(
  request: Request,
  options: AuthenticationRateLimitOptions = {},
): Promise<boolean> {
  const key = rateLimitKey(request, options, "login-failed");
  const maxAttempts =
    options.failedLoginMaxAttempts ?? DEFAULT_FAILED_LOGIN_LIMIT;
  const cooldownSeconds =
    options.cooldownSeconds ?? DEFAULT_COOLDOWN_SECONDS;
  const attemptCount = Number(
    await redisConnection.eval(
      INCREMENT_UNTIL_LIMIT,
      1,
      key,
      cooldownSeconds,
      maxAttempts,
    ),
  );
  return attemptCount < 0 || attemptCount > maxAttempts;
}

export async function resetFailedLoginAttempts(
  request: Request,
  options: AuthenticationRateLimitOptions = {},
): Promise<void> {
  const key = rateLimitKey(request, options, "login-failed");
  await redisConnection.del(key);
}
