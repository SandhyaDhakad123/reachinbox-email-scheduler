import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import {
  CampaignStatus,
  EmailJobStatus,
  OutboxEventStatus,
  SlackConnectionStatus,
  SlackNotificationType,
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
import { canPublishSlackNotifications } from "../config/slack";
import type {
  GoogleIdentity,
  GoogleOAuthProvider,
  GoogleOAuthTransaction,
} from "../services/google-oauth.service";
import {
  enqueueManualSlackNotification,
  publishSlackNotificationEvent,
  SlackTransportError,
  type SlackNotificationTransport,
} from "../services/slack-notification.service";
import type {
  SlackOAuthProvider,
  SlackWorkspaceGrant,
} from "../services/slack-oauth.service";
import {
  SlackOAuthError,
  SlackWebOAuthProvider,
} from "../services/slack-oauth.service";
import { getLocalTestOwner } from "../services/local-test-owner.service";
import { decryptSlackToken } from "../utils/slack-token-crypto";
import { errorMessage } from "../utils/safe-error";

const RUN_ID = randomUUID().replaceAll("-", "").slice(0, 16);
const TEST_SECRET = randomBytes(32).toString("base64url");
const ENCRYPTION_KEY = randomBytes(32).toString("base64");
const SESSION_PREFIX = `phase9:${RUN_ID}:`;
const SLACK_TOKEN = `mock-slack-access-token-${RUN_ID}`;
const createdUserIds: string[] = [];
const createdSenderIds: string[] = [];
const createdCampaignIds: string[] = [];
const createdEmailJobIds: string[] = [];
const createdOutboxIds: string[] = [];
const servers: Server[] = [];

interface ServerHarness {
  server: Server;
  baseUrl: string;
}

interface SlackStart {
  authorizationUrl: URL;
  state: string;
}

interface LoginResult {
  cookie: string;
  userId: string;
}

interface TestEmailFixtures {
  senderId: string;
  campaignId: string;
  successJobId: string;
  failedJobId: string;
  reconciliationJobId: string;
}

const googleIdentity: GoogleIdentity = {
  subject: `phase9-google-${RUN_ID}-one`,
  email: `phase9-one-${RUN_ID}@example.com`,
  name: "Phase 9 Primary",
  avatarUrl: null,
};
const secondGoogleIdentity: GoogleIdentity = {
  subject: `phase9-google-${RUN_ID}-two`,
  email: `phase9-two-${RUN_ID}@example.com`,
  name: "Phase 9 Secondary",
  avatarUrl: null,
};

const mockGoogleProvider: GoogleOAuthProvider = {
  isConfigured: () => true,
  async createAuthorizationUrl(
    transaction: GoogleOAuthTransaction,
  ): Promise<string> {
    const url = new URL("https://accounts.google.test/authorize");
    url.searchParams.set("state", transaction.state);
    url.searchParams.set("scope", "openid email profile");
    return url.href;
  },
  async exchangeAuthorizationCode(
    parameters: URLSearchParams,
    transaction: GoogleOAuthTransaction,
  ): Promise<GoogleIdentity> {
    assert.equal(parameters.get("state"), transaction.state);
    const code = parameters.get("code");
    if (code === "phase9-user-one") {
      return googleIdentity;
    }
    if (code === "phase9-user-two") {
      return secondGoogleIdentity;
    }
    throw new Error("Unknown mocked Google code.");
  },
};

const mockSlackProvider: SlackOAuthProvider = {
  isConfigured: () => true,
  createAuthorizationUrl(state: string): string {
    const url = new URL("https://slack.test/oauth/v2/authorize");
    url.searchParams.set("state", state);
    url.searchParams.set("scope", "chat:write");
    return url.href;
  },
  async exchangeAuthorizationCode(code: string): Promise<SlackWorkspaceGrant> {
    if (code !== "phase9-slack-code") {
      throw new Error("Unknown mocked Slack code.");
    }
    return {
      accessToken: SLACK_TOKEN,
      workspaceId: `T${RUN_ID.toUpperCase()}`,
      workspaceName: "Mocked Test Workspace",
    };
  },
  async revokeToken(token: string): Promise<boolean> {
    return token === SLACK_TOKEN;
  },
};

class MockSlackTransport implements SlackNotificationTransport {
  readonly messages: Array<{
    token: string;
    channelId: string;
    text: string;
  }> = [];
  nextError: SlackTransportError | undefined;

  async sendMessage(
    token: string,
    channelId: string,
    text: string,
  ): Promise<void> {
    if (this.nextError) {
      const error = this.nextError;
      this.nextError = undefined;
      throw error;
    }
    this.messages.push({ token, channelId, text });
  }
}

async function verifySlackWebOAuthProviderMock(): Promise<void> {
  const environmentKeys = [
    "SLACK_CLIENT_ID",
    "SLACK_CLIENT_SECRET",
    "SLACK_REDIRECT_URI",
  ] as const;
  const previousEnvironment = new Map(
    environmentKeys.map((key) => [key, process.env[key]]),
  );
  const originalFetch = globalThis.fetch;
  process.env.SLACK_CLIENT_ID = "phase9-mock-client";
  process.env.SLACK_CLIENT_SECRET = `mock-secret-${RUN_ID}`;
  process.env.SLACK_REDIRECT_URI =
    "http://localhost:4000/api/slack/callback";

  const provider = new SlackWebOAuthProvider();
  const authorizationUrl = new URL(provider.createAuthorizationUrl("mock-state"));
  assert.equal(authorizationUrl.searchParams.get("scope"), "chat:write");
  assert.equal(
    authorizationUrl.searchParams.get("redirect_uri"),
    process.env.SLACK_REDIRECT_URI,
  );

  let responseScope = "chat:write";
  let requestedRevoke = false;
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://slack.com/api/oauth.v2.access") {
      assert.equal(init?.method, "POST");
      const body = new URLSearchParams(String(init?.body ?? ""));
      assert.equal(body.get("client_id"), process.env.SLACK_CLIENT_ID);
      assert.ok(
        body.get("client_secret") === process.env.SLACK_CLIENT_SECRET,
        "Slack token exchange must use the configured client secret.",
      );
      assert.equal(body.get("redirect_uri"), process.env.SLACK_REDIRECT_URI);
      return new Response(
        JSON.stringify({
          ok: true,
          access_token: SLACK_TOKEN,
          scope: responseScope,
          team: { id: `T${RUN_ID}`, name: "Mocked workspace" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url === "https://slack.com/api/auth.revoke") {
      requestedRevoke = true;
      assert.ok(
        new Headers(init?.headers).get("authorization") ===
          `Bearer ${SLACK_TOKEN}`,
        "Slack token revocation must use the supplied token.",
      );
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error("Unexpected URL in mocked Slack OAuth test.");
  };

  try {
    const grant = await provider.exchangeAuthorizationCode("mock-code");
    assert.ok(grant.accessToken === SLACK_TOKEN);
    assert.equal(grant.workspaceId, `T${RUN_ID}`);
    assert.equal(
      await provider.revokeToken(SLACK_TOKEN),
      true,
    );
    assert.equal(requestedRevoke, true);

    responseScope = "chat:write,users:read";
    await assert.rejects(
      () => provider.exchangeAuthorizationCode("mock-code"),
      (error: unknown) => error instanceof SlackOAuthError,
    );
    responseScope = "";
    await assert.rejects(
      () => provider.exchangeAuthorizationCode("mock-code"),
      (error: unknown) => error instanceof SlackOAuthError,
    );
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of previousEnvironment) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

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
  assert.ok(match);
  return match[0];
}

async function login(baseUrl: string, code: string): Promise<LoginResult> {
  const start = await fetch(`${baseUrl}/api/auth/google`, {
    redirect: "manual",
  });
  assert.equal(start.status, 302);
  const startCookie = cookieFrom(start);
  const authorizationUrl = new URL(start.headers.get("location") ?? "");
  const state = authorizationUrl.searchParams.get("state");
  assert.ok(state);
  const callback = new URL("/api/auth/google/callback", baseUrl);
  callback.searchParams.set("code", code);
  callback.searchParams.set("state", state);
  const response = await fetch(callback, {
    headers: { cookie: startCookie },
    redirect: "manual",
  });
  assert.equal(response.status, 303);
  const cookie = cookieFrom(response);
  const profile = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { cookie },
  });
  assert.equal(profile.status, 200);
  const profileBody = (await profile.json()) as {
    user: { id: string };
  };
  return { cookie, userId: profileBody.user.id };
}

async function request(
  baseUrl: string,
  path: string,
  options: {
    cookie?: string;
    method?: string;
    body?: unknown;
    idempotencyKey?: string;
  } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.cookie) {
    headers.cookie = options.cookie;
  }
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (options.idempotencyKey) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }
  return fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "manual",
  });
}

async function connectSlack(
  baseUrl: string,
  cookie: string,
): Promise<SlackStart> {
  const response = await request(
    baseUrl,
    "/api/slack/connect?channelId=C0123456789",
    { cookie },
  );
  assert.equal(response.status, 302);
  const authorizationUrl = new URL(response.headers.get("location") ?? "");
  assert.equal(authorizationUrl.searchParams.get("scope"), "chat:write");
  const state = authorizationUrl.searchParams.get("state");
  assert.ok(state);
  return { authorizationUrl, state };
}

async function slackCallback(
  baseUrl: string,
  cookie: string,
  state: string,
  query: Record<string, string>,
): Promise<Response> {
  const callback = new URL("/api/slack/callback", baseUrl);
  callback.searchParams.set("state", state);
  for (const [name, value] of Object.entries(query)) {
    callback.searchParams.set(name, value);
  }
  return request(baseUrl, callback.pathname + callback.search, { cookie });
}

async function createEmailFixtures(
  ownerUserId: string,
): Promise<TestEmailFixtures> {
  const sender = await prisma.sender.create({
    data: {
      ownerUserId,
      displayName: "Phase 9 simulated sender",
      emailAddress: `phase9-sender-${RUN_ID}@example.com`,
      smtpUsername: `phase9-${RUN_ID}`,
      smtpCredentialRef: `simulated:phase9:${RUN_ID}`,
      hourlyLimit: 5,
      minimumDelaySeconds: 0,
    },
  });
  createdSenderIds.push(sender.id);
  const campaign = await prisma.campaign.create({
    data: {
      ownerUserId,
      senderId: sender.id,
      subject: "Phase 9 synthetic campaign",
      body: "This private body must never be included in Slack.",
      startAt: new Date(),
      hourlyLimit: 5,
      totalRecipientCount: 3,
      status: CampaignStatus.COMPLETED,
      idempotencyKey: `phase9:${RUN_ID}:campaign`,
    },
  });
  createdCampaignIds.push(campaign.id);

  const emailJobIds: string[] = [];
  for (const [index, status] of [
    EmailJobStatus.SENT,
    EmailJobStatus.FAILED,
    EmailJobStatus.RECONCILIATION_REQUIRED,
  ].entries()) {
    const sentAt = status === EmailJobStatus.SENT ? new Date() : null;
    const job = await prisma.emailJob.create({
      data: {
        ownerUserId,
        campaignId: campaign.id,
        senderId: sender.id,
        recipientEmail: `phase9-${RUN_ID}-${index}@example.com`,
        subject: `Phase 9 synthetic job ${index}`,
        body: "This private body must never be included in Slack.",
        originalScheduledAt: new Date(Date.now() - 1000),
        scheduledAt: new Date(Date.now() - 1000),
        sentAt,
        status,
        sequenceNumber: index + 1,
        idempotencyKey: `phase9:${RUN_ID}:job:${index}`,
      },
    });
    emailJobIds.push(job.id);
    createdEmailJobIds.push(job.id);
  }
  return {
    senderId: sender.id,
    campaignId: campaign.id,
    successJobId: emailJobIds[0]!,
    failedJobId: emailJobIds[1]!,
    reconciliationJobId: emailJobIds[2]!,
  };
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
  assert.equal(senders.length, 2);
  return senders.map((sender) => ({
    id: sender.id,
    reference: sender.smtpCredentialRef,
    sentJobIds: sender.emailJobs.map((job) => job.id),
  }));
}

async function queueNotification(
  ownerUserId: string,
  type: SlackNotificationType,
  relatedEntityId: string,
  discriminator: string,
): Promise<string> {
  const result = await prisma.$transaction((transaction) =>
    enqueueManualSlackNotification(transaction, {
      ownerUserId,
      type,
      relatedEntityId,
      idempotencyDiscriminator: discriminator,
    }),
  );
  createdOutboxIds.push(result.id);
  return result.id;
}

async function readOutbox(id: string) {
  const event = await prisma.outboxEvent.findUnique({
    where: { id },
    select: {
      status: true,
      attemptCount: true,
      availableAt: true,
      lastError: true,
    },
  });
  assert.ok(event);
  return event;
}

async function verifyNotificationOutbox(
  ownerUserId: string,
  fixtures: TestEmailFixtures,
  transport: MockSlackTransport,
): Promise<void> {
  const beforeStatuses = await prisma.emailJob.findMany({
    where: { id: { in: createdEmailJobIds } },
    select: { id: true, status: true },
    orderBy: { id: "asc" },
  });

  const successEventId = await queueNotification(
    ownerUserId,
    SlackNotificationType.SIMULATED_DELIVERY_SUCCESS,
    fixtures.successJobId,
    "manual-success",
  );
  const failureEventId = await queueNotification(
    ownerUserId,
    SlackNotificationType.SIMULATED_DELIVERY_FAILURE,
    fixtures.failedJobId,
    "manual-failure",
  );
  const reconciliationEventId = await queueNotification(
    ownerUserId,
    SlackNotificationType.RECONCILIATION_REQUIRED,
    fixtures.reconciliationJobId,
    "manual-reconciliation",
  );
  const campaignEventId = await queueNotification(
    ownerUserId,
    SlackNotificationType.TEST_CAMPAIGN_COMPLETED,
    fixtures.campaignId,
    "manual-campaign-completed",
  );

  assert.equal(transport.messages.length, 0, "Queueing must not send Slack messages.");
  for (const eventId of [
    successEventId,
    failureEventId,
    reconciliationEventId,
    campaignEventId,
  ]) {
    assert.equal(
      await publishSlackNotificationEvent(eventId, transport),
      true,
    );
    assert.equal((await readOutbox(eventId)).status, OutboxEventStatus.PROCESSED);
  }
  assert.equal(transport.messages.length, 4);
  for (const message of transport.messages) {
    assert.ok(message.token === SLACK_TOKEN, "The encrypted test token should be decrypted for transport.");
    assert.equal(message.channelId, "C0123456789");
    assert.ok(!message.text.includes("private body"));
    assert.ok(!message.text.includes("@example.com"));
  }

  const retryEventId = await queueNotification(
    ownerUserId,
    SlackNotificationType.SIMULATED_DELIVERY_SUCCESS,
    fixtures.successJobId,
    "rate-limit-retry",
  );
  transport.nextError = new SlackTransportError("ratelimited", false, 2);
  await publishSlackNotificationEvent(retryEventId, transport);
  const rateLimited = await readOutbox(retryEventId);
  assert.equal(rateLimited.status, OutboxEventStatus.PENDING);
  assert.equal(rateLimited.attemptCount, 1);
  assert.ok(rateLimited.availableAt.getTime() > Date.now());
  await prisma.outboxEvent.update({
    where: { id: retryEventId },
    data: { availableAt: new Date(Date.now() - 1) },
  });
  await publishSlackNotificationEvent(retryEventId, transport);
  assert.equal((await readOutbox(retryEventId)).status, OutboxEventStatus.PROCESSED);

  const boundedEventId = await queueNotification(
    ownerUserId,
    SlackNotificationType.SIMULATED_DELIVERY_SUCCESS,
    fixtures.successJobId,
    "bounded-rate-limit",
  );
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (attempt > 1) {
      await prisma.outboxEvent.update({
        where: { id: boundedEventId },
        data: { availableAt: new Date(Date.now() - 1) },
      });
    }
    transport.nextError = new SlackTransportError("ratelimited", false, 1);
    await publishSlackNotificationEvent(boundedEventId, transport);
  }
  const bounded = await readOutbox(boundedEventId);
  assert.equal(bounded.status, OutboxEventStatus.FAILED);
  assert.equal(bounded.attemptCount, 3);

  const ambiguousEventId = await queueNotification(
    ownerUserId,
    SlackNotificationType.SIMULATED_DELIVERY_SUCCESS,
    fixtures.successJobId,
    "ambiguous-delivery",
  );
  transport.nextError = new SlackTransportError("network_error", true);
  await publishSlackNotificationEvent(ambiguousEventId, transport);
  const ambiguous = await readOutbox(ambiguousEventId);
  assert.equal(
    ambiguous.status,
    OutboxEventStatus.RECONCILIATION_REQUIRED,
  );
  assert.equal(ambiguous.attemptCount, 1);

  const revokedEventId = await queueNotification(
    ownerUserId,
    SlackNotificationType.SIMULATED_DELIVERY_SUCCESS,
    fixtures.successJobId,
    "revoked-token",
  );
  transport.nextError = new SlackTransportError("invalid_auth", false);
  await publishSlackNotificationEvent(revokedEventId, transport);
  assert.equal((await readOutbox(revokedEventId)).status, OutboxEventStatus.FAILED);
  const connection = await prisma.slackConnection.findUnique({
    where: { ownerUserId },
    select: { status: true },
  });
  assert.equal(connection?.status, SlackConnectionStatus.ERROR);

  const afterStatuses = await prisma.emailJob.findMany({
    where: { id: { in: createdEmailJobIds } },
    select: { id: true, status: true },
    orderBy: { id: "asc" },
  });
  assert.deepEqual(afterStatuses, beforeStatuses);
}

async function main(): Promise<void> {
  process.env.NODE_ENV = "development";
  const originalSlackEnabled = process.env.SLACK_NOTIFICATIONS_ENABLED;
  const originalEncryptionKey = process.env.SLACK_TOKEN_ENCRYPTION_KEY;
  process.env.SLACK_NOTIFICATIONS_ENABLED = "false";
  process.env.SLACK_TOKEN_ENCRYPTION_KEY = ENCRYPTION_KEY;
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("ETHEREAL_")) {
      delete process.env[key];
    }
  }

  let failure: unknown;
  let primaryServer: ServerHarness | undefined;
  let etherealBaseline: Array<{
    id: string;
    reference: string;
    sentJobIds: string[];
  }> = [];
  let firstLogin: LoginResult | undefined;
  let secondLogin: LoginResult | undefined;
  let fixtures: TestEmailFixtures | undefined;
  const transport = new MockSlackTransport();

  try {
    await connectDatabase();
    await connectRedis(redisConnection);
    const localOwner = await getLocalTestOwner();
    etherealBaseline = await captureEtherealBaseline(localOwner.id);
    await verifySlackWebOAuthProviderMock();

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
        slack: { provider: mockSlackProvider },
      }),
    );

    assert.equal(
      (await request(primaryServer.baseUrl, "/api/slack/connect")).status,
      401,
    );
    assert.equal(
      (await request(primaryServer.baseUrl, "/api/slack/status")).status,
      401,
    );

    firstLogin = await login(primaryServer.baseUrl, "phase9-user-one");
    createdUserIds.push(firstLogin.userId);
    secondLogin = await login(primaryServer.baseUrl, "phase9-user-two");
    createdUserIds.push(secondLogin.userId);
    const authenticatedSecondLogin = secondLogin;
    assert.ok(authenticatedSecondLogin);
    fixtures = await createEmailFixtures(firstLogin.userId);

    const disabledResponse = await request(
      primaryServer.baseUrl,
      "/api/slack/test-notification",
      {
        cookie: firstLogin.cookie,
        method: "POST",
        body: {
          type: SlackNotificationType.SIMULATED_DELIVERY_SUCCESS,
          relatedEntityId: fixtures.successJobId,
        },
        idempotencyKey: `disabled-${RUN_ID}`,
      },
    );
    assert.equal(disabledResponse.status, 503);

    const invalidStateStart = await connectSlack(
      primaryServer.baseUrl,
      firstLogin.cookie,
    );
    const invalidState = await slackCallback(
      primaryServer.baseUrl,
      firstLogin.cookie,
      "wrong-state",
      { code: "phase9-slack-code" },
    );
    assert.equal(invalidState.status, 400);

    const deniedStart = await connectSlack(
      primaryServer.baseUrl,
      firstLogin.cookie,
    );
    const denied = await slackCallback(
      primaryServer.baseUrl,
      firstLogin.cookie,
      deniedStart.state,
      { error: "access_denied" },
    );
    assert.equal(denied.status, 401);

    const connectStart = await connectSlack(
      primaryServer.baseUrl,
      firstLogin.cookie,
    );
    const connected = await slackCallback(
      primaryServer.baseUrl,
      firstLogin.cookie,
      connectStart.state,
      { code: "phase9-slack-code" },
    );
    assert.equal(connected.status, 303);
    const replay = await slackCallback(
      primaryServer.baseUrl,
      firstLogin.cookie,
      connectStart.state,
      { code: "phase9-slack-code" },
    );
    assert.equal(replay.status, 400);

    const connection = await prisma.slackConnection.findUnique({
      where: { ownerUserId: firstLogin.userId },
      select: {
        oauthTokenCiphertext: true,
        workspaceId: true,
        channelId: true,
        status: true,
      },
    });
    assert.ok(connection);
    assert.ok(connection.oauthTokenCiphertext !== SLACK_TOKEN);
    assert.ok(connection.oauthTokenCiphertext.startsWith("v1."));
    assert.ok(
      decryptSlackToken(connection.oauthTokenCiphertext, firstLogin.userId) ===
        SLACK_TOKEN,
      "The encrypted token should round-trip for its owner.",
      SLACK_TOKEN,
    );
    assert.throws(() =>
      decryptSlackToken(
        connection.oauthTokenCiphertext,
        authenticatedSecondLogin.userId,
      ),
    );

    const firstStatus = await request(
      primaryServer.baseUrl,
      "/api/slack/status",
      { cookie: firstLogin.cookie },
    );
    const statusBody = (await firstStatus.json()) as {
      connected: boolean;
      connection: Record<string, unknown>;
    };
    assert.equal(firstStatus.status, 200);
    assert.equal(statusBody.connected, true);
    assert.equal(statusBody.connection.testChannelId, "C0123456789");
    assert.ok(!JSON.stringify(statusBody).includes(SLACK_TOKEN));
    assert.ok(!JSON.stringify(statusBody).includes("oauthTokenCiphertext"));

    const secondStatus = await request(
      primaryServer.baseUrl,
      "/api/slack/status",
      { cookie: authenticatedSecondLogin.cookie },
    );
    const secondStatusBody = (await secondStatus.json()) as {
      connected: boolean;
    };
    assert.equal(secondStatusBody.connected, false);
    await request(primaryServer.baseUrl, "/api/slack/disconnect", {
      cookie: authenticatedSecondLogin.cookie,
      method: "POST",
    });
    assert.equal(
      await prisma.slackConnection.count({
        where: { ownerUserId: firstLogin.userId },
      }),
      1,
    );

    process.env.SLACK_NOTIFICATIONS_ENABLED = "true";
    assert.equal(
      canPublishSlackNotifications(),
      false,
      "Live Slack publication must remain disabled outside production.",
    );
    const successRequest = await request(
      primaryServer.baseUrl,
      "/api/slack/test-notification",
      {
        cookie: firstLogin.cookie,
        method: "POST",
        body: {
          type: SlackNotificationType.SIMULATED_DELIVERY_SUCCESS,
          relatedEntityId: fixtures.successJobId,
        },
        idempotencyKey: `success-${RUN_ID}`,
      },
    );
    assert.equal(successRequest.status, 202);
    const successResult = (await successRequest.json()) as {
      notificationId: string;
      duplicate: boolean;
    };
    createdOutboxIds.push(successResult.notificationId);
    assert.equal(successResult.duplicate, false);

    const duplicateSuccess = await request(
      primaryServer.baseUrl,
      "/api/slack/test-notification",
      {
        cookie: firstLogin.cookie,
        method: "POST",
        body: {
          type: SlackNotificationType.SIMULATED_DELIVERY_SUCCESS,
          relatedEntityId: fixtures.successJobId,
        },
        idempotencyKey: `success-${RUN_ID}`,
      },
    );
    const duplicateResult = (await duplicateSuccess.json()) as {
      notificationId: string;
      duplicate: boolean;
    };
    assert.equal(duplicateResult.duplicate, true);
    assert.equal(duplicateResult.notificationId, successResult.notificationId);

    const failureRequest = await request(
      primaryServer.baseUrl,
      "/api/slack/test-notification",
      {
        cookie: firstLogin.cookie,
        method: "POST",
        body: {
          type: SlackNotificationType.SIMULATED_DELIVERY_FAILURE,
          relatedEntityId: fixtures.failedJobId,
        },
        idempotencyKey: `failure-${RUN_ID}`,
      },
    );
    assert.equal(failureRequest.status, 202);
    const failureResult = (await failureRequest.json()) as {
      notificationId: string;
    };
    createdOutboxIds.push(failureResult.notificationId);

    const reconciliationRequest = await request(
      primaryServer.baseUrl,
      "/api/slack/test-notification",
      {
        cookie: firstLogin.cookie,
        method: "POST",
        body: {
          type: SlackNotificationType.RECONCILIATION_REQUIRED,
          relatedEntityId: fixtures.reconciliationJobId,
        },
        idempotencyKey: `reconciliation-${RUN_ID}`,
      },
    );
    assert.equal(reconciliationRequest.status, 202);
    const reconciliationResult = (await reconciliationRequest.json()) as {
      notificationId: string;
    };
    createdOutboxIds.push(reconciliationResult.notificationId);

    const rateLimited = await request(
      primaryServer.baseUrl,
      "/api/slack/test-notification",
      {
        cookie: firstLogin.cookie,
        method: "POST",
        body: {
          type: SlackNotificationType.TEST_CAMPAIGN_COMPLETED,
          relatedEntityId: fixtures.campaignId,
        },
        idempotencyKey: `campaign-${RUN_ID}`,
      },
    );
    assert.equal(rateLimited.status, 429);
    await redisConnection.del(`reachinbox:slack-test-rate:${firstLogin.userId}`);

    const campaignEvent = await request(
      primaryServer.baseUrl,
      "/api/slack/test-notification",
      {
        cookie: firstLogin.cookie,
        method: "POST",
        body: {
          type: SlackNotificationType.TEST_CAMPAIGN_COMPLETED,
          relatedEntityId: fixtures.campaignId,
        },
        idempotencyKey: `campaign-${RUN_ID}`,
      },
    );
    assert.equal(campaignEvent.status, 202);
    const campaignResult = (await campaignEvent.json()) as {
      notificationId: string;
    };
    createdOutboxIds.push(campaignResult.notificationId);

    await verifyNotificationOutbox(firstLogin.userId, fixtures, transport);
    assert.deepEqual(
      await captureEtherealBaseline((await getLocalTestOwner()).id),
      etherealBaseline,
    );
    console.info(
      "Phase 9 mocked Slack OAuth, encryption, ownership, notifications, retries, rate limits, and Ethereal preservation passed.",
    );

    const disconnectResponse = await request(
      primaryServer.baseUrl,
      "/api/slack/disconnect",
      { cookie: firstLogin.cookie, method: "POST" },
    );
    assert.equal(disconnectResponse.status, 200);
    const disconnectBody = (await disconnectResponse.json()) as {
      disconnected: boolean;
      tokenRevoked: boolean;
    };
    assert.equal(disconnectBody.disconnected, true);
    assert.equal(disconnectBody.tokenRevoked, true);
    assert.equal(
      await prisma.slackConnection.count({
        where: { ownerUserId: firstLogin.userId },
      }),
      0,
    );
  } catch (error) {
    failure = error;
  } finally {
    for (const activeServer of [...servers]) {
      try {
        await stopServer(activeServer);
      } catch (error) {
        failure = failure
          ? new AggregateError([failure, error], "Phase 9 server cleanup failed.")
          : error;
      }
    }
    try {
      await prisma.$transaction(async (transaction) => {
        const fixtureUsers = await transaction.user.findMany({
          where: {
            googleAccountId: {
              in: [googleIdentity.subject, secondGoogleIdentity.subject],
            },
          },
          select: { id: true },
        });
        const userIds = [
          ...new Set([
            ...createdUserIds,
            ...fixtureUsers.map((user) => user.id),
          ]),
        ];
        if (createdOutboxIds.length > 0) {
          await transaction.outboxEvent.deleteMany({
            where: { id: { in: createdOutboxIds } },
          });
        }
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
        if (userIds.length > 0) {
          await transaction.slackConnection.deleteMany({
            where: { ownerUserId: { in: userIds } },
          });
          await transaction.user.deleteMany({
            where: { id: { in: userIds } },
          });
        }
      });
      if (firstLogin) {
        await redisConnection.del(
          `reachinbox:slack-test-rate:${firstLogin.userId}`,
        );
      }
      const sessionKeys = await redisConnection.keys(`${SESSION_PREFIX}*`);
      if (sessionKeys.length > 0) {
        await redisConnection.del(...sessionKeys);
      }
    } catch (error) {
      failure = failure
        ? new AggregateError([failure, error], "Phase 9 fixture cleanup failed.")
        : error;
    }

    if (originalSlackEnabled === undefined) {
      delete process.env.SLACK_NOTIFICATIONS_ENABLED;
    } else {
      process.env.SLACK_NOTIFICATIONS_ENABLED = originalSlackEnabled;
    }
    if (originalEncryptionKey === undefined) {
      delete process.env.SLACK_TOKEN_ENCRYPTION_KEY;
    } else {
      process.env.SLACK_TOKEN_ENCRYPTION_KEY = originalEncryptionKey;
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
            "Phase 9 dependency cleanup failed.",
          )
        : new AggregateError(closeErrors, "Phase 9 dependency cleanup failed.");
    }
  }

  if (failure) {
    console.error(`Phase 9 verification failed: ${errorMessage(failure)}`);
    process.exitCode = 1;
    return;
  }
  console.info("Phase 9 verification cleanup completed.");
}

void main();
