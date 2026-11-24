import "dotenv/config";
import assert from "node:assert/strict";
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
): Promise<OAuthStart> {
  const response = await fetch(`${baseUrl}${path}`, { redirect: "manual" });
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
    cookie: cookieFrom(response),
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
  assert.equal(conflictResponse.status, 409);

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
        },
      }),
    );

    await verifyGoogleFlows(primaryServer.baseUrl);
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
