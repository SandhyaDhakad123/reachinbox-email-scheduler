import "dotenv/config";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import {
  CampaignStatus,
  EmailJobStatus,
} from "../generated/prisma/enums";
import { createApp } from "../app";
import {
  connectDatabase,
  disconnectDatabase,
  prisma,
} from "../config/prisma";
import {
  closeRedisConnections,
  connectRedis,
  redisConnection,
} from "../config/redis";
import type {
  GoogleIdentity,
  GoogleOAuthProvider,
  GoogleOAuthTransaction,
} from "../services/google-oauth.service";
import { getLocalTestOwner } from "../services/local-test-owner.service";
import { errorMessage } from "../utils/safe-error";

const RUN_ID = randomUUID().replaceAll("-", "").slice(0, 16);
const TEST_SECRET = randomBytes(32).toString("base64url");
const SESSION_PREFIX = `phase8:${RUN_ID}:`;
const AUTH_RATE_LIMIT_PREFIX = `phase8-auth-limit:${RUN_ID}:`;
const ISOLATED_RATE_LIMIT_PREFIX = `phase8-auth-limit-isolated:${RUN_ID}:`;
const EXPIRED_SESSION_PREFIX = `phase8-expired:${RUN_ID}:`;
const EXPIRED_STATE_PREFIX = `phase8-state:${RUN_ID}:`;
const createdUserIds: string[] = [];
const createdSenderIds: string[] = [];
const createdCampaignIds: string[] = [];
const createdEmailJobIds: string[] = [];
const servers: Server[] = [];

interface ServerHarness {
  server: Server;
  baseUrl: string;
}

interface OAuthStart {
  cookie: string;
  state: string;
  authorizationUrl: URL;
}

interface LoginResult {
  cookie: string;
  location: string;
}

function createIdentity(code: string): GoogleIdentity {
  return {
    subject: `phase8-google-${RUN_ID}-${code}`,
    email: `${code}-${RUN_ID}@example.com`,
    name: `Phase 8 ${code}`,
    avatarUrl: null,
  };
}

const identities = new Map<string, GoogleIdentity>([
  ["valid-one", createIdentity("one")],
  ["valid-two", createIdentity("two")],
  ["expired", createIdentity("expired")],
  ["conflict", {
    subject: `phase8-google-${RUN_ID}-conflict`,
    email: `conflict-${RUN_ID}@example.com`,
    name: "Phase 8 Conflict",
    avatarUrl: null,
  }],
]);

const mockGoogleProvider: GoogleOAuthProvider = {
  isConfigured: () => true,
  async createAuthorizationUrl(
    transaction: GoogleOAuthTransaction,
  ): Promise<string> {
    const url = new URL("https://accounts.google.test/authorize");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email profile");
    url.searchParams.set("state", transaction.state);
    url.searchParams.set("nonce", transaction.nonce);
    url.searchParams.set("code_challenge", transaction.codeVerifier);
    url.searchParams.set("code_challenge_method", "S256");
    if (transaction.prompt) {
      url.searchParams.set("prompt", transaction.prompt);
    }
    if (transaction.maxAge !== undefined) {
      url.searchParams.set("max_age", String(transaction.maxAge));
    }
    return url.href;
  },
  async exchangeAuthorizationCode(
    parameters: URLSearchParams,
    transaction: GoogleOAuthTransaction,
  ): Promise<GoogleIdentity> {
    if (parameters.get("state") !== transaction.state) {
      throw new Error("Mock OAuth state validation failed.");
    }
    const code = parameters.get("code");
    if (!code || code === "invalid-token") {
      throw new Error("Mock ID token validation failed.");
    }
    const identity = identities.get(code);
    if (code === "reauth-valid") {
      return {
        ...identities.get("valid-two")!,
        authTime: Math.floor(Date.now() / 1000),
      };
    }
    if (code === "reauth-conflict") {
      return {
        ...identities.get("valid-one")!,
        authTime: Math.floor(Date.now() / 1000),
      };
    }
    if (code === "reauth-old") {
      return {
        ...identities.get("valid-two")!,
        authTime: Math.floor(Date.now() / 1000) - 600,
      };
    }
    if (code === "reauth-other") {
      return {
        ...identities.get("valid-one")!,
        authTime: Math.floor(Date.now() / 1000),
      };
    }
    if (code === "reauth-no-auth-time") {
      return identities.get("valid-two")!;
    }
    if (!identity) {
      throw new Error("Mock authorization code is unknown.");
    }
    return identity;
  },
};

async function listen(app: ReturnType<typeof createApp>): Promise<ServerHarness> {
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function stopServer(server: Server): Promise<void> {
  if (!server.listening) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  const index = servers.indexOf(server);
  if (index >= 0) {
    servers.splice(index, 1);
  }
}

function cookieFrom(response: Response): string {
  const header = response.headers.get("set-cookie");
  const match = header?.match(/reachinbox\.sid=[^;]+/);
  assert.ok(match, "Expected the server to issue an HttpOnly session cookie.");
  return match[0];
}

async function startOAuth(
  baseUrl: string,
  path = "/api/auth/google",
  cookie?: string,
): Promise<OAuthStart> {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: cookie ? { cookie } : undefined,
    redirect: "manual",
  });
  assert.equal(response.status, 302);
  const cookieHeader = response.headers.get("set-cookie") ?? "";
  assert.match(cookieHeader, /HttpOnly/i);
  assert.match(cookieHeader, /SameSite=Lax/i);
  assert.doesNotMatch(cookieHeader, /;\s*Secure(?:;|$)/i);
  const location = response.headers.get("location");
  assert.ok(location);
  const authorizationUrl = new URL(location);
  const state = authorizationUrl.searchParams.get("state");
  assert.ok(state);
  return {
    cookie: response.headers.get("set-cookie")
      ? cookieFrom(response)
      : cookie ?? cookieFrom(response),
    state,
    authorizationUrl,
  };
}

async function finishOAuth(
  baseUrl: string,
  start: OAuthStart,
  code: string,
  state = start.state,
): Promise<Response> {
  const callback = new URL("/api/auth/google/callback", baseUrl);
  callback.searchParams.set("code", code);
  callback.searchParams.set("state", state);
  return fetch(callback, {
    headers: { cookie: start.cookie },
    redirect: "manual",
  });
}

async function login(
  baseUrl: string,
  code: string,
): Promise<LoginResult> {
  const start = await startOAuth(baseUrl);
  assert.equal(
    start.authorizationUrl.searchParams.get("scope"),
    "openid email profile",
  );
  assert.equal(
    start.authorizationUrl.searchParams.get("code_challenge_method"),
    "S256",
  );
  assert.ok(start.authorizationUrl.searchParams.get("nonce"));
  const callback = await finishOAuth(baseUrl, start, code);
  assert.equal(callback.status, 303);
  const cookie = cookieFrom(callback);
  assert.notEqual(cookie, start.cookie, "Login must rotate the session ID.");
  return {
    cookie,
    location: callback.headers.get("location") ?? "",
  };
}

async function request(
  baseUrl: string,
  path: string,
  cookie?: string,
  method = "GET",
): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: cookie ? { cookie } : undefined,
    redirect: "manual",
  });
}

async function captureEtherealBaseline(ownerUserId: string) {
  const senders = await prisma.sender.findMany({
    where: {
      ownerUserId,
      smtpCredentialRef: { in: ["ethereal:primary", "ethereal:secondary"] },
    },
    select: {
      id: true,
      smtpCredentialRef: true,
      emailJobs: {
        where: { status: EmailJobStatus.SENT },
        select: { id: true },
        orderBy: { id: "asc" },
      },
    },
    orderBy: { smtpCredentialRef: "asc" },
  });
  assert.equal(senders.length, 2, "Both Ethereal sender records must exist.");
  return senders.map((sender) => ({
    id: sender.id,
    credentialRef: sender.smtpCredentialRef,
    sentJobIds: sender.emailJobs.map((job) => job.id),
  }));
}

async function createOwnedEmailJob(ownerUserId: string): Promise<string> {
  const sender = await prisma.sender.create({
    data: {
      ownerUserId,
      displayName: "Phase 8 synthetic sender",
      emailAddress: `phase8-sender-${RUN_ID}@example.com`,
      smtpUsername: `phase8-${RUN_ID}`,
      smtpCredentialRef: `simulated:phase8:${RUN_ID}`,
      hourlyLimit: 5,
      minimumDelaySeconds: 0,
    },
  });
  createdSenderIds.push(sender.id);
  const campaign = await prisma.campaign.create({
    data: {
      ownerUserId,
      senderId: sender.id,
      subject: "Phase 8 ownership verification",
      body: "Synthetic only; no email is sent.",
      startAt: new Date(Date.now() + 60_000),
      hourlyLimit: 5,
      totalRecipientCount: 1,
      status: CampaignStatus.SCHEDULED,
      idempotencyKey: `phase8:${RUN_ID}:${ownerUserId}:campaign`,
    },
  });
  createdCampaignIds.push(campaign.id);
  const scheduledAt = new Date(Date.now() + 60_000);
  const job = await prisma.emailJob.create({
    data: {
      ownerUserId,
      campaignId: campaign.id,
      senderId: sender.id,
      recipientEmail: `phase8-${RUN_ID}@example.com`,
      subject: "Phase 8 ownership verification",
      body: "Synthetic only; no email is sent.",
      originalScheduledAt: scheduledAt,
      scheduledAt,
      sequenceNumber: 1,
      idempotencyKey: `phase8:${RUN_ID}:${ownerUserId}:job`,
    },
  });
  createdEmailJobIds.push(job.id);
  return job.id;
}

async function verifyGoogleFlows(baseUrl: string): Promise<void> {
  const unauthenticated = await request(baseUrl, "/api/account/email-jobs");
  assert.equal(unauthenticated.status, 401);
  const unauthenticatedMe = await request(baseUrl, "/api/auth/me");
  assert.equal(unauthenticatedMe.status, 401);

  const invalidStateStart = await startOAuth(baseUrl);
  const invalidState = await finishOAuth(
    baseUrl,
    invalidStateStart,
    "valid-one",
    "not-the-returned-state",
  );
  assert.equal(invalidState.status, 400);

  const deniedStart = await startOAuth(baseUrl);
  const deniedCallback = new URL("/api/auth/google/callback", baseUrl);
  deniedCallback.searchParams.set("error", "access_denied");
  deniedCallback.searchParams.set("state", deniedStart.state);
  const denied = await fetch(deniedCallback, {
    headers: { cookie: deniedStart.cookie },
    redirect: "manual",
  });
  assert.equal(denied.status, 401);

  const invalidTokenStart = await startOAuth(baseUrl);
  const invalidToken = await finishOAuth(
    baseUrl,
    invalidTokenStart,
    "invalid-token",
  );
  assert.equal(invalidToken.status, 401);
  assert.equal(
    await prisma.user.count({
      where: { googleAccountId: identities.get("valid-one")?.subject },
    }),
    0,
  );

  const firstLogin = await login(baseUrl, "valid-one");
  const profileResponse = await request(
    baseUrl,
    "/api/auth/me",
    firstLogin.cookie,
  );
  assert.equal(profileResponse.status, 200);
  const profileBody = (await profileResponse.json()) as {
    user: { id: string; email: string; name: string };
  };
  assert.equal(profileBody.user.email, identities.get("valid-one")?.email);
  assert.ok(firstLogin.location.includes("auth=success"));

  const returningLogin = await login(baseUrl, "valid-one");
  const returningProfile = await request(
    baseUrl,
    "/api/auth/me",
    returningLogin.cookie,
  );
  assert.equal(returningProfile.status, 200);
  const returningBody = (await returningProfile.json()) as {
    user: { id: string };
  };
  assert.equal(returningBody.user.id, profileBody.user.id);
  assert.equal(
    await prisma.user.count({
      where: { googleAccountId: identities.get("valid-one")?.subject },
    }),
    1,
  );

  const emailConflict = await prisma.user.create({
    data: {
      googleAccountId: `phase8-unlinked-${RUN_ID}`,
      email: identities.get("conflict")!.email,
      name: "Existing account",
    },
  });
  createdUserIds.push(emailConflict.id);
  const conflictStart = await startOAuth(baseUrl);
  const conflictResponse = await finishOAuth(
    baseUrl,
    conflictStart,
    "conflict",
  );
  assert.equal(conflictResponse.status, 303);
  const secondGoogleIdentity = await prisma.user.findUniqueOrThrow({
    where: { googleAccountId: identities.get("conflict")!.subject },
    select: { id: true },
  });
  assert.notEqual(
    secondGoogleIdentity.id,
    emailConflict.id,
    "Matching emails must not link Google identities.",
  );

  const secondLogin = await login(baseUrl, "valid-two");
  const secondProfileResponse = await request(
    baseUrl,
    "/api/auth/me",
    secondLogin.cookie,
  );
  const secondProfile = (await secondProfileResponse.json()) as {
    user: { id: string };
  };
  assert.equal(secondProfileResponse.status, 200);

  const ownedJobId = await createOwnedEmailJob(profileBody.user.id);
  const ownJobResponse = await request(
    baseUrl,
    `/api/account/email-jobs/${ownedJobId}`,
    firstLogin.cookie,
  );
  assert.equal(ownJobResponse.status, 200);
  const foreignJobResponse = await request(
    baseUrl,
    `/api/account/email-jobs/${ownedJobId}`,
    secondLogin.cookie,
  );
  assert.equal(foreignJobResponse.status, 404);
  const listResponse = await request(
    baseUrl,
    "/api/account/email-jobs",
    firstLogin.cookie,
  );
  assert.equal(listResponse.status, 200);
  const listBody = (await listResponse.json()) as {
    items: Array<{ id: string }>;
  };
  assert.ok(listBody.items.some((job) => job.id === ownedJobId));

  const logoutResponse = await request(
    baseUrl,
    "/api/auth/logout",
    firstLogin.cookie,
    "POST",
  );
  assert.equal(logoutResponse.status, 200);
  const loggedOut = await request(
    baseUrl,
    "/api/auth/me",
    firstLogin.cookie,
  );
  assert.equal(loggedOut.status, 401);
}

async function verifyManualAuthentication(baseUrl: string): Promise<void> {
  const password = "correct horse battery";
  const email = `manual-${RUN_ID}@gmail.com`;
  const register = (emailAddress: string) =>
    fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: emailAddress, password }),
    });

  const registrationResponse = await register(email);
  assert.equal(registrationResponse.status, 202);
  const registrationBody = await registrationResponse.json();
  assert.equal(
    registrationBody.message,
    "If registration succeeded, sign in with your email and password.",
  );
  assert.equal(registrationResponse.headers.get("set-cookie"), null);
  const account = await prisma.user.findFirstOrThrow({
    where: {
      email: { equals: email, mode: "insensitive" },
      passwordHash: { not: null },
    },
    select: { id: true, passwordHash: true, googleAccountId: true },
  });
  createdUserIds.push(account.id);
  assert.ok(account.passwordHash);
  assert.equal(account.googleAccountId, null);
  assert.notEqual(account.passwordHash, password);
  assert.match(account.passwordHash, /^\$2[aby]\$12\$/);
  assert.equal(await bcrypt.compare(password, account.passwordHash), true);

  const duplicateResponse = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: email.toUpperCase(), password }),
  });
  assert.equal(duplicateResponse.status, registrationResponse.status);
  assert.deepEqual(await duplicateResponse.json(), registrationBody);
  assert.equal(
    await prisma.user.count({
      where: {
        email: { equals: email, mode: "insensitive" },
        passwordHash: { not: null },
      },
    }),
    1,
    "Case-insensitive duplicate signup must not create another password account.",
  );

  const futureGoogleEmail = `future-google-${RUN_ID}@northwind.edu`;
  const futureGoogleIdentity: GoogleIdentity = {
    subject: `phase8-google-${RUN_ID}-reserved-email`,
    email: futureGoogleEmail,
    name: "Future Google identity",
    avatarUrl: null,
  };
  assert.equal((await register(futureGoogleEmail)).status, 202);
  const futurePasswordAccount = await prisma.user.findFirstOrThrow({
    where: {
      email: { equals: futureGoogleEmail, mode: "insensitive" },
      passwordHash: { not: null },
    },
    select: { id: true, passwordHash: true },
  });
  createdUserIds.push(futurePasswordAccount.id);
  identities.set("reserved-email", futureGoogleIdentity);
  const reservedEmailStart = await startOAuth(baseUrl);
  const reservedEmailCallback = await finishOAuth(
    baseUrl,
    reservedEmailStart,
    "reserved-email",
  );
  assert.equal(reservedEmailCallback.status, 303);
  const futureGoogleUser = await prisma.user.findUniqueOrThrow({
    where: { googleAccountId: futureGoogleIdentity.subject },
    select: { id: true, passwordHash: true },
  });
  assert.notEqual(futureGoogleUser.id, futurePasswordAccount.id);
  assert.equal(futureGoogleUser.passwordHash, null);
  assert.equal(
    await prisma.user.count({
      where: { email: { equals: futureGoogleEmail, mode: "insensitive" } },
    }),
    2,
    "Google and password identities may share an email without linking.",
  );

  const invalidAttempts = await Promise.all([
    fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "incorrect password" }),
    }),
    fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: `missing-${RUN_ID}@example.com`,
        password,
      }),
    }),
    fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: identities.get("valid-one")!.email,
        password: "no password is set on this Google account",
      }),
    }),
  ]);
  assert.deepEqual(
    await Promise.all(invalidAttempts.map((attempt) => attempt.json())),
    [
      { success: false, message: "Invalid email or password." },
      { success: false, message: "Invalid email or password." },
      { success: false, message: "Invalid email or password." },
    ],
  );
  assert.ok(invalidAttempts.every((attempt) => attempt.status === 401));

  const existingGoogleEmail = identities.get("valid-one")!.email;
  const googleEmailRegistration = await register(existingGoogleEmail);
  assert.equal(googleEmailRegistration.status, registrationResponse.status);
  assert.deepEqual(await googleEmailRegistration.json(), registrationBody);
  const existingGooglePasswordAccount = await prisma.user.findFirstOrThrow({
    where: {
      email: { equals: existingGoogleEmail, mode: "insensitive" },
      passwordHash: { not: null },
    },
    select: { id: true, passwordHash: true },
  });
  createdUserIds.push(existingGooglePasswordAccount.id);
  const existingGoogleAccount = await prisma.user.findUniqueOrThrow({
    where: { googleAccountId: identities.get("valid-one")!.subject },
    select: { id: true, passwordHash: true },
  });
  assert.notEqual(existingGooglePasswordAccount.id, existingGoogleAccount.id);
  assert.equal(existingGoogleAccount.passwordHash, null);
  const sameEmailPasswordLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: existingGoogleEmail, password }),
  });
  assert.equal(sameEmailPasswordLogin.status, 200);
  assert.equal(
    (await sameEmailPasswordLogin.json()).user.id,
    existingGooglePasswordAccount.id,
    "Password login must select the password identity, not the Google-only row.",
  );

  const secondEmail = `manual-second-${RUN_ID}@outlook.in`;
  assert.equal((await register(secondEmail)).status, 202);
  const secondAccount = await prisma.user.findFirstOrThrow({
    where: {
      email: { equals: secondEmail, mode: "insensitive" },
      passwordHash: { not: null },
    },
    select: { id: true },
  });
  createdUserIds.push(secondAccount.id);

  const preAuthenticationSession = await startOAuth(baseUrl);
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: preAuthenticationSession.cookie,
    },
    body: JSON.stringify({ email: email.toUpperCase(), password }),
  });
  assert.equal(loginResponse.status, 200);
  const authenticatedCookie = cookieFrom(loginResponse);
  assert.notEqual(authenticatedCookie, preAuthenticationSession.cookie);
  const loginBody = await loginResponse.json();
  assert.equal(loginBody.user.id, account.id);
  assert.equal(loginBody.user.hasGoogleAccount, false);
  assert.equal(loginBody.user.hasPassword, true);
  assert.equal("passwordHash" in loginBody.user, false);
  assert.equal("password" in loginBody.user, false);
  assert.equal(
    (await request(baseUrl, "/api/auth/me", authenticatedCookie)).status,
    200,
  );
  assert.equal(
    (
      await request(
        baseUrl,
        "/api/account/email-jobs",
        authenticatedCookie,
      )
    ).status,
    200,
  );
  assert.equal(
    (await request(baseUrl, "/api/auth/me", preAuthenticationSession.cookie))
      .status,
    401,
  );

  const passwordOnlyJobId = await createOwnedEmailJob(account.id);
  const secondLoginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: secondEmail, password }),
  });
  assert.equal(secondLoginResponse.status, 200);
  const secondCookie = cookieFrom(secondLoginResponse);
  const secondAccountBody = await secondLoginResponse.json();
  assert.equal(secondAccountBody.user.id, secondAccount.id);
  assert.equal(
    (
      await request(
        baseUrl,
        `/api/account/email-jobs/${passwordOnlyJobId}`,
        secondCookie,
      )
    ).status,
    404,
  );

  assert.equal(
    (
      await request(
        baseUrl,
        "/api/auth/logout",
        authenticatedCookie,
        "POST",
      )
    ).status,
    200,
  );
  assert.equal(
    (await request(baseUrl, "/api/auth/me", authenticatedCookie)).status,
    401,
  );

}

async function verifyAuthenticationRateLimiting(): Promise<void> {
  const password = "rate-limit-test-password";
  const email = `rate-limit-${RUN_ID}@example.com`;
  const testUser = await prisma.user.create({
    data: {
      email,
      name: "Rate Limit Test",
      passwordHash: await bcrypt.hash(password, 12),
    },
    select: { id: true },
  });
  createdUserIds.push(testUser.id);

  const harness = await listen(
    createApp({
      session: {
        secret: TEST_SECRET,
        prefix: `phase8-rate-test:${RUN_ID}:`,
        secure: false,
      },
      auth: {
        provider: mockGoogleProvider,
        sessionSecretAvailable: () => true,
        rateLimit: { keyPrefix: ISOLATED_RATE_LIMIT_PREFIX },
      },
    }),
  );
  try {
    const requestSignup = () =>
      fetch(`${harness.baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
    for (let attempt = 0; attempt < 15; attempt += 1) {
      assert.equal((await requestSignup()).status, 400);
    }
    const signupLimited = await requestSignup();
    assert.equal(signupLimited.status, 429);
    assert.match((await signupLimited.json()).message, /5 minutes/);
    const signupKeys = await redisConnection.keys(
      `${ISOLATED_RATE_LIMIT_PREFIX}signup:*`,
    );
    assert.equal(signupKeys.length, 1);
    const signupCooldown = await redisConnection.ttl(signupKeys[0]);
    assert.ok(signupCooldown <= 300 && signupCooldown >= 280);

    const requestLogin = (loginEmail: string, loginPassword: string) =>
      fetch(`${harness.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
    for (let attempt = 0; attempt < 29; attempt += 1) {
      assert.equal(
        (await requestLogin("invalid-email", "incorrect password")).status,
        401,
      );
    }
    const loginKeysBeforeSuccess = await redisConnection.keys(
      `${ISOLATED_RATE_LIMIT_PREFIX}login-failed:*`,
    );
    assert.equal(loginKeysBeforeSuccess.length, 1);

    const successfulLogin = await requestLogin(email, password);
    assert.equal(successfulLogin.status, 200);
    assert.equal(
      await redisConnection.keys(
        `${ISOLATED_RATE_LIMIT_PREFIX}login-failed:*`,
      ).then((keys) => keys.length),
      0,
      "A successful login resets only the failed-login counter.",
    );
    assert.equal(
      (await redisConnection.keys(`${ISOLATED_RATE_LIMIT_PREFIX}signup:*`))
        .length,
      1,
      "Signup and failed-login counters are independent.",
    );

    for (let attempt = 0; attempt < 30; attempt += 1) {
      assert.equal(
        (await requestLogin("invalid-email", "incorrect password")).status,
        401,
      );
    }
    const loginLimited = await requestLogin("invalid-email", "incorrect password");
    assert.equal(loginLimited.status, 429);
    assert.match((await loginLimited.json()).message, /5 minutes/);
    const failedLoginKeys = await redisConnection.keys(
      `${ISOLATED_RATE_LIMIT_PREFIX}login-failed:*`,
    );
    assert.equal(failedLoginKeys.length, 1);
    const loginCooldown = await redisConnection.ttl(failedLoginKeys[0]);
    assert.ok(loginCooldown <= 300 && loginCooldown >= 280);
  } finally {
    await stopServer(harness.server);
    await cleanupRedisSessions(ISOLATED_RATE_LIMIT_PREFIX);
  }
}

async function verifyGooglePasswordReauthentication(
  baseUrl: string,
): Promise<void> {
  const googleLogin = await login(baseUrl, "valid-two");
  const password = "new Google account password";

  async function reauthenticate(code: string): Promise<Response> {
    const start = await startOAuth(
      baseUrl,
      "/api/auth/google/reauth",
      googleLogin.cookie,
    );
    assert.equal(start.authorizationUrl.searchParams.get("prompt"), "login");
    assert.equal(start.authorizationUrl.searchParams.get("max_age"), "0");
    return finishOAuth(baseUrl, start, code);
  }

  assert.equal((await reauthenticate("reauth-no-auth-time")).status, 401);
  assert.equal((await reauthenticate("reauth-old")).status, 401);
  assert.equal((await reauthenticate("reauth-other")).status, 403);

  const noMarkerResponse = await fetch(`${baseUrl}/api/auth/password`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: googleLogin.cookie,
    },
    body: JSON.stringify({ password }),
  });
  assert.equal(noMarkerResponse.status, 403);

  const validStart = await startOAuth(
    baseUrl,
    "/api/auth/google/reauth",
    googleLogin.cookie,
  );
  const callback = await finishOAuth(baseUrl, validStart, "reauth-valid");
  assert.equal(callback.status, 303);
  const destination = new URL(callback.headers.get("location") ?? "");
  assert.equal(destination.pathname, "/settings");
  assert.equal(destination.searchParams.get("passwordSetup"), "verified");
  const sessionCookie = cookieFrom(callback);
  assert.equal(sessionCookie, googleLogin.cookie);

  const setPasswordResponse = await fetch(`${baseUrl}/api/auth/password`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookie,
    },
    body: JSON.stringify({ password }),
  });
  assert.equal(setPasswordResponse.status, 200);
  const result = await setPasswordResponse.json();
  assert.equal(result.user.hasGoogleAccount, true);
  assert.equal(result.user.hasPassword, true);
  assert.equal("passwordHash" in result.user, false);

  const linkedUser = await prisma.user.findUniqueOrThrow({
    where: { googleAccountId: identities.get("valid-two")!.subject },
    select: { id: true, email: true, passwordHash: true },
  });
  assert.ok(linkedUser.passwordHash);
  assert.equal(await bcrypt.compare(password, linkedUser.passwordHash), true);

  const replayResponse = await fetch(`${baseUrl}/api/auth/password`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookie,
    },
    body: JSON.stringify({ password: "another replacement password" }),
  });
  assert.equal(replayResponse.status, 403);

  const passwordLoginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: linkedUser.email, password }),
  });
  assert.equal(passwordLoginResponse.status, 200);

  const separateGoogleLogin = await login(baseUrl, "valid-one");
  const conflictingReauthStart = await startOAuth(
    baseUrl,
    "/api/auth/google/reauth",
    separateGoogleLogin.cookie,
  );
  const conflictingReauth = await finishOAuth(
    baseUrl,
    conflictingReauthStart,
    "reauth-conflict",
  );
  assert.equal(conflictingReauth.status, 303);
  const conflictingSetPassword = await fetch(`${baseUrl}/api/auth/password`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: separateGoogleLogin.cookie,
    },
    body: JSON.stringify({ password: "another independent password" }),
  });
  assert.equal(
    conflictingSetPassword.status,
    409,
    "A Google identity must not overwrite an existing separate password identity.",
  );
}

async function verifyOAuthExpiryAndLocalRestrictions(
  baseUrl: string,
): Promise<void> {
  const localApiSetting = process.env.LOCAL_TEST_API_ENABLED;
  process.env.LOCAL_TEST_API_ENABLED = "false";
  assert.equal(
    (await request(baseUrl, "/api/dev/senders")).status,
    404,
  );
  process.env.LOCAL_TEST_API_ENABLED = "true";
  assert.equal(
    (await request(baseUrl, "/api/dev/senders")).status,
    200,
  );
  if (localApiSetting === undefined) {
    delete process.env.LOCAL_TEST_API_ENABLED;
  } else {
    process.env.LOCAL_TEST_API_ENABLED = localApiSetting;
  }

  const unconfiguredAuthApp = await listen(
    createApp({
      session: {
        secret: TEST_SECRET,
        prefix: `phase8-unconfigured:${RUN_ID}:`,
        secure: false,
      },
      auth: {
        provider: {
          ...mockGoogleProvider,
          isConfigured: () => false,
        },
      },
    }),
  );
  assert.equal(
    (await request(unconfiguredAuthApp.baseUrl, "/api/auth/google")).status,
    503,
  );
  await stopServer(unconfiguredAuthApp.server);

  const expiredStateApp = await listen(
    createApp({
      session: {
        secret: TEST_SECRET,
        prefix: EXPIRED_STATE_PREFIX,
        maxAgeMs: 30_000,
        secure: false,
      },
      auth: {
        provider: mockGoogleProvider,
        sessionSecretAvailable: () => true,
        stateTtlMs: 15,
      },
    }),
  );
  const expiredStateStart = await startOAuth(expiredStateApp.baseUrl);
  await new Promise((resolve) => setTimeout(resolve, 25));
  const expiredState = await finishOAuth(
    expiredStateApp.baseUrl,
    expiredStateStart,
    "valid-one",
  );
  assert.equal(expiredState.status, 400);
  await stopServer(expiredStateApp.server);

  const expiredSessionApp = await listen(
    createApp({
      session: {
        secret: TEST_SECRET,
        prefix: EXPIRED_SESSION_PREFIX,
        maxAgeMs: 1000,
        secure: false,
      },
      auth: {
        provider: mockGoogleProvider,
        sessionSecretAvailable: () => true,
      },
    }),
  );
  const loginResult = await login(expiredSessionApp.baseUrl, "expired");
  await new Promise((resolve) => setTimeout(resolve, 1300));
  const expiredSession = await request(
    expiredSessionApp.baseUrl,
    "/api/auth/me",
    loginResult.cookie,
  );
  assert.equal(expiredSession.status, 401);
  await stopServer(expiredSessionApp.server);
}

async function cleanupRedisSessions(prefix: string): Promise<void> {
  const keys = await redisConnection.keys(`${prefix}*`);
  if (keys.length > 0) {
    await redisConnection.del(...keys);
  }
}

async function cleanupFixtures(): Promise<void> {
  await prisma.$transaction(async (transaction) => {
    if (createdEmailJobIds.length > 0) {
      await transaction.sendAttempt.deleteMany({
        where: { emailJobId: { in: createdEmailJobIds } },
      });
      await transaction.emailJob.deleteMany({
        where: { id: { in: createdEmailJobIds } },
      });
    }
    if (createdCampaignIds.length > 0) {
      await transaction.campaign.deleteMany({
        where: { id: { in: createdCampaignIds } },
      });
    }
    if (createdSenderIds.length > 0) {
      await transaction.sender.deleteMany({
        where: { id: { in: createdSenderIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await transaction.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await transaction.user.deleteMany({
      where: { googleAccountId: { startsWith: `phase8-google-${RUN_ID}-` } },
    });
  });
  await cleanupRedisSessions(SESSION_PREFIX);
  await cleanupRedisSessions(AUTH_RATE_LIMIT_PREFIX);
  await cleanupRedisSessions(EXPIRED_SESSION_PREFIX);
  await cleanupRedisSessions(EXPIRED_STATE_PREFIX);
}

async function main(): Promise<void> {
  process.env.NODE_ENV = "development";
  const originalLocalApiSetting = process.env.LOCAL_TEST_API_ENABLED;
  process.env.LOCAL_TEST_API_ENABLED = "false";
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("ETHEREAL_")) {
      delete process.env[key];
    }
  }

  let failure: unknown;
  let primaryServer: ServerHarness | undefined;
  let etherealBaseline: Array<{
    id: string;
    credentialRef: string;
    sentJobIds: string[];
  }> = [];
  try {
    await connectDatabase();
    await connectRedis(redisConnection);
    const localOwner = await getLocalTestOwner();
    etherealBaseline = await captureEtherealBaseline(localOwner.id);
    primaryServer = await listen(
      createApp({
        session: {
          secret: TEST_SECRET,
          prefix: SESSION_PREFIX,
          maxAgeMs: 60_000,
          secure: false,
        },
        auth: {
          provider: mockGoogleProvider,
          sessionSecretAvailable: () => true,
          rateLimit: {
            keyPrefix: AUTH_RATE_LIMIT_PREFIX,
            failedLoginMaxAttempts: 100,
            signupMaxAttempts: 100,
            auxiliaryMaxAttempts: 100,
          },
        },
      }),
    );

    await verifyGoogleFlows(primaryServer.baseUrl);
    await verifyManualAuthentication(primaryServer.baseUrl);
    await verifyGooglePasswordReauthentication(primaryServer.baseUrl);
    await verifyAuthenticationRateLimiting();
    await verifyOAuthExpiryAndLocalRestrictions(primaryServer.baseUrl);
    assert.deepEqual(
      await captureEtherealBaseline(localOwner.id),
      etherealBaseline,
    );
    console.info(
      "Phase 8 mocked Google OAuth, sessions, authorization, ownership, local restrictions, and Ethereal preservation passed.",
    );
  } catch (error) {
    failure = error;
  } finally {
    for (const activeServer of [...servers]) {
      try {
        await stopServer(activeServer);
      } catch (error) {
        failure = failure
          ? new AggregateError([failure, error], "Phase 8 server cleanup failed.")
          : error;
      }
    }
    try {
      await cleanupFixtures();
    } catch (error) {
      failure = failure
        ? new AggregateError([failure, error], "Phase 8 fixture cleanup failed.")
        : error;
    }
    if (originalLocalApiSetting === undefined) {
      delete process.env.LOCAL_TEST_API_ENABLED;
    } else {
      process.env.LOCAL_TEST_API_ENABLED = originalLocalApiSetting;
    }
    const closeResults = await Promise.allSettled([
      closeRedisConnections(),
      disconnectDatabase(),
    ]);
    const closeErrors = closeResults.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (closeErrors.length > 0) {
      failure = failure
        ? new AggregateError(
            [failure, ...closeErrors],
            "Phase 8 dependency cleanup failed.",
          )
        : new AggregateError(closeErrors, "Phase 8 dependency cleanup failed.");
    }
  }

  if (failure) {
    console.error(`Phase 8 verification failed: ${errorMessage(failure)}`);
    process.exitCode = 1;
    return;
  }
  console.info("Phase 8 verification cleanup completed.");
}

void main();
