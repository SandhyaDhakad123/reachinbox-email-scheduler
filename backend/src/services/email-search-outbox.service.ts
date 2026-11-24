import { OutboxEventStatus } from "../generated/prisma/enums";
import type { Prisma } from "../generated/prisma/client";
import { prisma } from "../config/prisma";
import {
  getOutboxPollIntervalMs,
  getOutboxStaleAfterMs,
} from "../config/runtime";
import { ensureEmailSearchIndex, indexEmailJob } from "./email-search.service";
import { errorMessage } from "../utils/safe-error";

export const EMAIL_SEARCH_SYNC_EVENT = "EMAIL_SEARCH_SYNC";
const OUTBOX_BATCH_SIZE = 25;

let timer: NodeJS.Timeout | undefined;
let runner: Promise<void> | undefined;
let publisherStopped = true;
let retryCount = 0;
let rerunRequested = false;

export async function enqueueEmailSearchSync(
  transaction: Prisma.TransactionClient,
  emailJobId: string,
): Promise<string> {
  const event = await transaction.outboxEvent.create({
    data: {
      eventType: EMAIL_SEARCH_SYNC_EVENT,
      relatedEntityId: emailJobId,
      payload: { emailJobId },
    },
  });
  return event.id;
}

function emailJobIdFromPayload(payload: unknown): string {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("emailJobId" in payload) ||
    typeof payload.emailJobId !== "string"
  ) {
    throw new Error("Email search outbox event has an invalid payload.");
  }
  return payload.emailJobId;
}

async function claimNextEvent(): Promise<
  | {
      id: string;
      payload: unknown;
    }
  | undefined
> {
  const candidate = await prisma.outboxEvent.findFirst({
    where: {
      eventType: EMAIL_SEARCH_SYNC_EVENT,
      status: OutboxEventStatus.PENDING,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  if (!candidate) {
    return undefined;
  }

  const claimed = await prisma.outboxEvent.updateMany({
    where: {
      id: candidate.id,
      status: OutboxEventStatus.PENDING,
    },
    data: {
      status: OutboxEventStatus.PROCESSING,
      processingStartedAt: new Date(),
      attemptCount: { increment: 1 },
      lastError: null,
    },
  });
  if (claimed.count !== 1) {
    return { id: "", payload: undefined };
  }

  const event = await prisma.outboxEvent.findUnique({
    where: { id: candidate.id },
    select: { id: true, payload: true },
  });
  if (!event) {
    throw new Error("Claimed email search event could not be reloaded.");
  }
  return event;
}

async function setEventPending(eventId: string, error: unknown): Promise<void> {
  await prisma.outboxEvent.updateMany({
    where: {
      id: eventId,
      status: OutboxEventStatus.PROCESSING,
    },
    data: {
      status: OutboxEventStatus.PENDING,
      processingStartedAt: null,
      lastError: errorMessage(error),
    },
  });
}

async function publishEvent(event: { id: string; payload: unknown }): Promise<void> {
  const emailJobId = emailJobIdFromPayload(event.payload);
  const job = await prisma.emailJob.findUnique({
    where: { id: emailJobId },
    select: { id: true },
  });

  if (job) {
    await ensureEmailSearchIndex();
    await indexEmailJob(job.id);
  }

  await prisma.outboxEvent.update({
    where: { id: event.id },
    data: {
      status: OutboxEventStatus.PROCESSED,
      processedAt: new Date(),
      processingStartedAt: null,
      lastError: null,
    },
  });
}

export async function publishEmailSearchOutboxEvent(
  eventId: string,
): Promise<boolean> {
  const claimed = await prisma.outboxEvent.updateMany({
    where: {
      id: eventId,
      eventType: EMAIL_SEARCH_SYNC_EVENT,
      status: OutboxEventStatus.PENDING,
    },
    data: {
      status: OutboxEventStatus.PROCESSING,
      processingStartedAt: new Date(),
      attemptCount: { increment: 1 },
      lastError: null,
    },
  });
  if (claimed.count !== 1) {
    return false;
  }

  try {
    const event = await prisma.outboxEvent.findUnique({
      where: { id: eventId },
      select: { id: true, payload: true },
    });
    if (!event) {
      throw new Error("Claimed email search event could not be reloaded.");
    }
    await publishEvent(event);
    return true;
  } catch (error) {
    await setEventPending(eventId, error);
    throw error;
  }
}

export async function publishPendingEmailSearchBatch(): Promise<number> {
  let processed = 0;

  while (processed < OUTBOX_BATCH_SIZE) {
    const event = await claimNextEvent();
    if (!event) {
      break;
    }
    if (!event.id) {
      continue;
    }

    try {
      await publishEvent(event);
      processed += 1;
    } catch (error) {
      await setEventPending(event.id, error);
      throw error;
    }
  }

  return processed;
}

export async function recoverStaleEmailSearchEvents(): Promise<number> {
  const staleBefore = new Date(Date.now() - getOutboxStaleAfterMs());
  const result = await prisma.outboxEvent.updateMany({
    where: {
      eventType: EMAIL_SEARCH_SYNC_EVENT,
      status: OutboxEventStatus.PROCESSING,
      processingStartedAt: { lt: staleBefore },
    },
    data: {
      status: OutboxEventStatus.PENDING,
      processingStartedAt: null,
      lastError: "Recovered after an interrupted email search publisher.",
    },
  });
  return result.count;
}

function scheduleNextRun(delayMs: number): void {
  if (publisherStopped) {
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
  if (publisherStopped) {
    return;
  }
  if (runner) {
    rerunRequested = true;
    return;
  }

  runner = (async () => {
    try {
      const processed = await publishPendingEmailSearchBatch();
      retryCount = 0;
      scheduleNextRun(
        processed === OUTBOX_BATCH_SIZE ? 0 : getOutboxPollIntervalMs(),
      );
    } catch (error) {
      retryCount = Math.min(retryCount + 1, 8);
      console.error(`[email-search-outbox] Sync attempt failed: ${errorMessage(error)}`);
      scheduleNextRun(Math.min(1000 * 2 ** (retryCount - 1), 60_000));
    } finally {
      runner = undefined;
      if (rerunRequested) {
        rerunRequested = false;
        scheduleNextRun(0);
      }
    }
  })();

  await runner;
}

export async function startEmailSearchOutboxPublisher(): Promise<void> {
  if (!publisherStopped) {
    return;
  }
  publisherStopped = false;
  const recovered = await recoverStaleEmailSearchEvents();
  if (recovered > 0) {
    console.info(`[email-search-outbox] Recovered ${recovered} interrupted event(s).`);
  }
  scheduleNextRun(0);
}

export function notifyEmailSearchOutboxPublisher(): void {
  if (!publisherStopped) {
    scheduleNextRun(0);
  }
}

export async function stopEmailSearchOutboxPublisher(): Promise<void> {
  publisherStopped = true;
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  if (runner) {
    await runner;
  }
}
