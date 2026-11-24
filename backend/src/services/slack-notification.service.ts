import { createHash } from "node:crypto";
import {
  EmailJobStatus,
  OutboxEventStatus,
  SlackConnectionStatus,
  SlackNotificationType,
  type Prisma,
} from "../generated/prisma/client";
import { prisma } from "../config/prisma";
import { redisConnection } from "../config/redis";
import { getOutboxPollIntervalMs, getOutboxStaleAfterMs } from "../config/runtime";
import {
  areSlackNotificationsEnabled,
  canPublishSlackNotifications,
} from "../config/slack";
import { decryptSlackToken } from "../utils/slack-token-crypto";
import { errorMessage } from "../utils/safe-error";

export const SLACK_NOTIFICATION_EVENT = "SLACK_NOTIFICATION";
const OUTBOX_BATCH_SIZE = 20;
const MAX_ATTEMPTS = 3;
const MAX_RETRY_AFTER_SECONDS = 60;
const SLACK_MESSAGE_TIMEOUT_MS = 8000;

export interface SlackNotificationTransport {
  sendMessage(token: string, channelId: string, text: string): Promise<void>;
}

export class SlackTransportError extends Error {
  constructor(
    readonly code: string,
    readonly outcomeAmbiguous: boolean,
    readonly retryAfterSeconds?: number,
  ) {
    super("Slack notification delivery failed.");
    this.name = "SlackTransportError";
  }
}

export class SlackNotificationValidationError extends Error {
  constructor() {
    super("Slack notification does not match an eligible fictional test record.");
    this.name = "SlackNotificationValidationError";
  }
}

interface SlackNotificationPayload {
  ownerUserId: string;
  type: SlackNotificationType;
  relatedEntityId: string;
  channelId: string;
}

interface SlackNotificationInput {
  ownerUserId: string;
  type: SlackNotificationType;
  relatedEntityId: string;
  idempotencyDiscriminator: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isSlackNotificationType(value: unknown): value is SlackNotificationType {
  return Object.values(SlackNotificationType).includes(
    value as SlackNotificationType,
  );
}

export function getSlackNotificationIdempotencyKey(
  input: SlackNotificationInput,
): string {
  return createHash("sha256")
    .update(
      `${input.ownerUserId}\u0000${input.type}\u0000${input.relatedEntityId}\u0000${input.idempotencyDiscriminator}`,
    )
    .digest("hex");
}

function isFictionalRecipient(address: string): boolean {
  return /^[^\s@]+@example\.com$/i.test(address);
}

export async function enqueueSlackNotification(
  transaction: Prisma.TransactionClient,
  input: SlackNotificationInput,
): Promise<string | undefined> {
  if (!areSlackNotificationsEnabled()) {
    return undefined;
  }

  const connection = await transaction.slackConnection.findUnique({
    where: { ownerUserId: input.ownerUserId },
    select: { status: true, channelId: true },
  });
  if (
    !connection ||
    connection.status !== SlackConnectionStatus.CONNECTED ||
    !/^([CG])[A-Z0-9]+$/.test(connection.channelId)
  ) {
    return undefined;
  }

  const idempotencyKey = getSlackNotificationIdempotencyKey(input);
  const event = await transaction.outboxEvent.upsert({
    where: { idempotencyKey },
    create: {
      eventType: SLACK_NOTIFICATION_EVENT,
      relatedEntityId: input.relatedEntityId,
      idempotencyKey,
      payload: {
        ownerUserId: input.ownerUserId,
        type: input.type,
        relatedEntityId: input.relatedEntityId,
        channelId: connection.channelId,
      },
    },
    update: {},
    select: { id: true },
  });
  return event.id;
}

export async function enqueueManualSlackNotification(
  transaction: Prisma.TransactionClient,
  input: SlackNotificationInput,
): Promise<{ id: string; created: boolean }> {
  const idempotencyKey = getSlackNotificationIdempotencyKey(input);
  const existing = await transaction.outboxEvent.findUnique({
    where: { idempotencyKey },
    select: { id: true },
  });
  if (existing) {
    return { id: existing.id, created: false };
  }

  const id = await enqueueSlackNotification(transaction, input);
  if (!id) {
    throw new Error("A connected Slack test channel is required.");
  }
  return { id, created: true };
}

export async function buildSlackNotificationText(
  event: SlackNotificationPayload,
): Promise<string> {
  const labels: Record<SlackNotificationType, string> = {
    [SlackNotificationType.SIMULATED_DELIVERY_SUCCESS]:
      "Simulated email delivery succeeded",
    [SlackNotificationType.SIMULATED_DELIVERY_FAILURE]:
      "A simulated email delivery attempt failed",
    [SlackNotificationType.RECONCILIATION_REQUIRED]:
      "A simulated email requires reconciliation",
    [SlackNotificationType.TEST_CAMPAIGN_COMPLETED]:
      "A test campaign has completed",
  };

  if (
    event.type === SlackNotificationType.TEST_CAMPAIGN_COMPLETED
  ) {
    const campaign = await prisma.campaign.findFirst({
      where: {
        id: event.relatedEntityId,
        ownerUserId: event.ownerUserId,
      },
      select: {
        id: true,
        emailJobs: {
          select: { status: true },
        },
      },
    });
    const pendingStatuses: EmailJobStatus[] = [
      EmailJobStatus.SCHEDULED,
      EmailJobStatus.PROCESSING,
      EmailJobStatus.DEFERRED,
    ];
    if (
      !campaign ||
      campaign.emailJobs.length === 0 ||
      campaign.emailJobs.some((job) =>
        pendingStatuses.includes(job.status),
      )
    ) {
      throw new SlackNotificationValidationError();
    }
    return `ReachInbox test notification: ${labels[event.type]}.`;
  }

  const job = await prisma.emailJob.findFirst({
    where: {
      id: event.relatedEntityId,
      ownerUserId: event.ownerUserId,
    },
    select: {
      id: true,
      status: true,
      recipientEmail: true,
    },
  });
  if (!job || !isFictionalRecipient(job.recipientEmail)) {
    throw new SlackNotificationValidationError();
  }

  if (
    event.type === SlackNotificationType.RECONCILIATION_REQUIRED &&
    job.status !== EmailJobStatus.RECONCILIATION_REQUIRED
  ) {
    throw new SlackNotificationValidationError();
  }
  if (
    event.type === SlackNotificationType.SIMULATED_DELIVERY_SUCCESS &&
    job.status !== EmailJobStatus.SENT
  ) {
    throw new SlackNotificationValidationError();
  }
  const failureStatuses: EmailJobStatus[] = [
    EmailJobStatus.DEFERRED,
    EmailJobStatus.FAILED,
    EmailJobStatus.SENT,
  ];
  if (
    event.type === SlackNotificationType.SIMULATED_DELIVERY_FAILURE &&
    !failureStatuses.includes(job.status)
  ) {
    throw new SlackNotificationValidationError();
  }

  return `ReachInbox test notification: ${labels[event.type]} (job ${job.id}).`;
}

function notificationPayload(payload: unknown): SlackNotificationPayload {
  if (
    !isRecord(payload) ||
    typeof payload.ownerUserId !== "string" ||
    !isSlackNotificationType(payload.type) ||
    typeof payload.relatedEntityId !== "string" ||
    typeof payload.channelId !== "string" ||
    !/^([CG])[A-Z0-9]+$/.test(payload.channelId)
  ) {
    throw new Error("Slack notification outbox payload is invalid.");
  }
  return {
    ownerUserId: payload.ownerUserId,
    type: payload.type,
    relatedEntityId: payload.relatedEntityId,
    channelId: payload.channelId,
  };
}

export class SlackWebApiNotificationTransport implements SlackNotificationTransport {
  async sendMessage(
    token: string,
    channelId: string,
    text: string,
  ): Promise<void> {
    let response: globalThis.Response;
    try {
      response = await fetch("https://slack.com/api/chat.postMessage", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json; charset=utf-8",
        },
        body: JSON.stringify({
          channel: channelId,
          text,
          unfurl_links: false,
          unfurl_media: false,
        }),
        signal: AbortSignal.timeout(SLACK_MESSAGE_TIMEOUT_MS),
      });
    } catch {
      throw new SlackTransportError("network_error", true);
    }

    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("retry-after"));
      throw new SlackTransportError(
        "ratelimited",
        false,
        Number.isFinite(retryAfter) ? retryAfter : undefined,
      );
    }

    const result: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      throw new SlackTransportError(
        `http_${response.status}`,
        response.status >= 500,
      );
    }
    if (!isRecord(result) || result.ok !== true) {
      const code =
        isRecord(result) && typeof result.error === "string"
          ? result.error
          : "invalid_response";
      throw new SlackTransportError(code, false);
    }
  }
}

async function setEventStatus(
  eventId: string,
  status: OutboxEventStatus,
  lastError: string | null,
  availableAt?: Date,
): Promise<void> {
  await prisma.outboxEvent.updateMany({
    where: {
      id: eventId,
      eventType: SLACK_NOTIFICATION_EVENT,
      status: OutboxEventStatus.PROCESSING,
    },
    data: {
      status,
      lastError,
      processingStartedAt: null,
      ...(status === OutboxEventStatus.PROCESSED
        ? { processedAt: new Date() }
        : {}),
      ...(availableAt ? { availableAt } : {}),
    },
  });
}

export async function publishSlackNotificationEvent(
  eventId: string,
  transport: SlackNotificationTransport,
): Promise<boolean> {
  const now = new Date();
  const claimed = await prisma.outboxEvent.updateMany({
    where: {
      id: eventId,
      eventType: SLACK_NOTIFICATION_EVENT,
      status: OutboxEventStatus.PENDING,
      availableAt: { lte: now },
    },
    data: {
      status: OutboxEventStatus.PROCESSING,
      processingStartedAt: now,
      attemptCount: { increment: 1 },
      lastError: null,
    },
  });
  if (claimed.count !== 1) {
    return false;
  }

  const event = await prisma.outboxEvent.findUnique({
    where: { id: eventId },
    select: { id: true, payload: true, attemptCount: true },
  });
  if (!event) {
    await setEventStatus(
      eventId,
      OutboxEventStatus.RECONCILIATION_REQUIRED,
      "Claimed Slack notification could not be reloaded.",
    );
    return false;
  }

  let externalSendStarted = false;
  try {
    const payload = notificationPayload(event.payload);
    const connection = await prisma.slackConnection.findUnique({
      where: { ownerUserId: payload.ownerUserId },
      select: {
        channelId: true,
        status: true,
        oauthTokenCiphertext: true,
      },
    });
    if (
      !connection ||
      connection.status !== SlackConnectionStatus.CONNECTED ||
      connection.channelId !== payload.channelId
    ) {
      await setEventStatus(
        event.id,
        OutboxEventStatus.FAILED,
        "The approved Slack connection or test channel is no longer available.",
      );
      return true;
    }

    const token = decryptSlackToken(
      connection.oauthTokenCiphertext,
      payload.ownerUserId,
    );
    const text = await buildSlackNotificationText(payload);
    externalSendStarted = true;
    await transport.sendMessage(token, payload.channelId, text);
    await setEventStatus(event.id, OutboxEventStatus.PROCESSED, null);
    return true;
  } catch (error) {
    if (error instanceof SlackTransportError) {
      if (error.code === "invalid_auth" || error.code === "token_revoked") {
        const payload = notificationPayload(event.payload);
        await prisma.slackConnection.updateMany({
          where: {
            ownerUserId: payload.ownerUserId,
            status: SlackConnectionStatus.CONNECTED,
          },
          data: { status: SlackConnectionStatus.ERROR },
        });
      }

      if (error.outcomeAmbiguous) {
        await setEventStatus(
          event.id,
          OutboxEventStatus.RECONCILIATION_REQUIRED,
          "Slack notification outcome is ambiguous; automatic retry was prevented.",
        );
        return true;
      }

      if (error.code === "ratelimited" && event.attemptCount < MAX_ATTEMPTS) {
        const delaySeconds = Math.min(
          Math.max(error.retryAfterSeconds ?? 2 ** (event.attemptCount - 1), 1),
          MAX_RETRY_AFTER_SECONDS,
        );
        await setEventStatus(
          event.id,
          OutboxEventStatus.PENDING,
          "Slack rate limit deferred the notification.",
          new Date(Date.now() + delaySeconds * 1000),
        );
        return true;
      }

      await setEventStatus(
        event.id,
        OutboxEventStatus.FAILED,
        `Slack rejected the notification (${error.code}).`,
      );
      return true;
    }

    await setEventStatus(
      event.id,
      externalSendStarted
        ? OutboxEventStatus.RECONCILIATION_REQUIRED
        : OutboxEventStatus.FAILED,
      externalSendStarted
        ? "Slack notification outcome is ambiguous; automatic retry was prevented."
        : "Slack notification could not be prepared; no message was sent.",
    );
    return true;
  }
}

async function claimNextEvent(): Promise<string | undefined> {
  const candidate = await prisma.outboxEvent.findFirst({
    where: {
      eventType: SLACK_NOTIFICATION_EVENT,
      status: OutboxEventStatus.PENDING,
      availableAt: { lte: new Date() },
    },
    orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  if (!candidate) {
    return undefined;
  }
  return candidate.id;
}

export async function publishPendingSlackNotificationBatch(
  transport: SlackNotificationTransport,
): Promise<number> {
  let processed = 0;
  while (processed < OUTBOX_BATCH_SIZE) {
    const eventId = await claimNextEvent();
    if (!eventId) {
      break;
    }
    const didProcess = await publishSlackNotificationEvent(eventId, transport);
    if (!didProcess) {
      break;
    }
    processed += 1;
  }
  return processed;
}

export async function recoverStaleSlackNotifications(): Promise<number> {
  const staleBefore = new Date(Date.now() - getOutboxStaleAfterMs());
  const result = await prisma.outboxEvent.updateMany({
    where: {
      eventType: SLACK_NOTIFICATION_EVENT,
      status: OutboxEventStatus.PROCESSING,
      processingStartedAt: { lt: staleBefore },
    },
    data: {
      status: OutboxEventStatus.RECONCILIATION_REQUIRED,
      processingStartedAt: null,
      lastError:
        "Slack notification was interrupted; automatic resend was prevented.",
    },
  });
  return result.count;
}

let timer: NodeJS.Timeout | undefined;
let runner: Promise<void> | undefined;
let stopped = true;
let retryCount = 0;

function scheduleNextRun(delayMs: number): void {
  if (stopped) {
    return;
  }
  if (timer) {
    clearTimeout(timer);
  }
  timer = setTimeout(() => {
    timer = undefined;
    void runPublisher();
  }, delayMs);
  timer.unref();
}

async function runPublisher(): Promise<void> {
  if (stopped) {
    return;
  }
  if (runner) {
    return;
  }

  runner = (async () => {
    try {
      const processed = await publishPendingSlackNotificationBatch(
        new SlackWebApiNotificationTransport(),
      );
      retryCount = 0;
      scheduleNextRun(
        processed === OUTBOX_BATCH_SIZE ? 0 : getOutboxPollIntervalMs(),
      );
    } catch (error) {
      retryCount = Math.min(retryCount + 1, 8);
      console.error(
        `[slack-notifications] Publisher failed: ${errorMessage(error)}`,
      );
      scheduleNextRun(Math.min(1000 * 2 ** (retryCount - 1), 60_000));
    } finally {
      runner = undefined;
    }
  })();
  await runner;
}

export async function startSlackNotificationPublisher(): Promise<void> {
  if (stopped && canPublishSlackNotifications()) {
    stopped = false;
    const recovered = await recoverStaleSlackNotifications();
    if (recovered > 0) {
      console.warn(
        `[slack-notifications] Marked ${recovered} interrupted event(s) for manual reconciliation.`,
      );
    }
    scheduleNextRun(0);
  }
}

export async function stopSlackNotificationPublisher(): Promise<void> {
  stopped = true;
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  if (runner) {
    await runner;
  }
}

const RATE_LIMIT_SCRIPT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
return count
`;

export async function enforceSlackTestNotificationRateLimit(
  ownerUserId: string,
): Promise<boolean> {
  const key = `reachinbox:slack-test-rate:${ownerUserId}`;
  const count = Number(await redisConnection.eval(RATE_LIMIT_SCRIPT, 1, key, 60));
  return count <= 3;
}
