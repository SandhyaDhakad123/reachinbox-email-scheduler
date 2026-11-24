import { OutboxEventStatus } from "../generated/prisma/enums";
import { prisma } from "../config/prisma";
import { getOutboxPollIntervalMs, getOutboxStaleAfterMs } from "../config/runtime";
import { emailQueue, stableQueueJobId } from "../queues/email.queue";
import type { EmailQueuePayload } from "../queues/email.queue";
import { errorMessage } from "../utils/safe-error";

const EMAIL_JOB_SCHEDULED_EVENT = "EMAIL_JOB_SCHEDULED";
const OUTBOX_BATCH_SIZE = 25;

let timer: NodeJS.Timeout | undefined;
let runner: Promise<void> | undefined;
let publisherStopped = true;
let retryCount = 0;
let rerunRequested = false;

function emailJobIdFromPayload(payload: unknown): string {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("emailJobId" in payload) ||
    typeof payload.emailJobId !== "string"
  ) {
    throw new Error("Scheduling outbox event has an invalid payload.");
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
      status: OutboxEventStatus.PENDING,
      eventType: EMAIL_JOB_SCHEDULED_EVENT,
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
    throw new Error("Claimed scheduling outbox event could not be reloaded.");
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
  const emailJob = await prisma.emailJob.findUnique({
    where: { id: emailJobId },
    select: {
      id: true,
      queueJobId: true,
      scheduledAt: true,
      status: true,
    },
  });

  if (
    !emailJob ||
    (emailJob.status !== "SCHEDULED" && emailJob.status !== "DEFERRED")
  ) {
    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: {
        status: OutboxEventStatus.PROCESSED,
        processedAt: new Date(),
        processingStartedAt: null,
        lastError: null,
      },
    });
    return;
  }

  const queueJobId = stableQueueJobId(emailJob.id);
  if (emailJob.queueJobId && emailJob.queueJobId !== queueJobId) {
    throw new Error("Email job has a conflicting persistent queue identifier.");
  }

  const queueIdUpdate = await prisma.emailJob.updateMany({
    where: {
      id: emailJob.id,
      status: { in: ["SCHEDULED", "DEFERRED"] },
      OR: [{ queueJobId: null }, { queueJobId }],
    },
    data: { queueJobId },
  });

  if (queueIdUpdate.count !== 1) {
    const currentJob = await prisma.emailJob.findUnique({
      where: { id: emailJob.id },
      select: { queueJobId: true, status: true },
    });

    if (
      !currentJob ||
      (currentJob.status !== "SCHEDULED" && currentJob.status !== "DEFERRED")
    ) {
      await prisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: OutboxEventStatus.PROCESSED,
          processedAt: new Date(),
          processingStartedAt: null,
          lastError: null,
        },
      });
      return;
    }

    if (currentJob.queueJobId !== queueJobId) {
      throw new Error("Email job changed before its queue identifier was stored.");
    }
  }

  const payload: EmailQueuePayload = { emailJobId: emailJob.id };
  await emailQueue.add(
    "deliver-test-email",
    payload,
    {
      jobId: queueJobId,
      delay: Math.max(0, emailJob.scheduledAt.getTime() - Date.now()),
    },
  );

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

export async function publishPendingOutboxBatch(): Promise<number> {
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

export async function recoverStaleOutboxEvents(): Promise<number> {
  const staleBefore = new Date(Date.now() - getOutboxStaleAfterMs());
  const result = await prisma.outboxEvent.updateMany({
    where: {
      status: OutboxEventStatus.PROCESSING,
      eventType: EMAIL_JOB_SCHEDULED_EVENT,
      processingStartedAt: { lt: staleBefore },
    },
    data: {
      status: OutboxEventStatus.PENDING,
      processingStartedAt: null,
      lastError: "Recovered after an interrupted outbox publisher.",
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
      const processed = await publishPendingOutboxBatch();
      retryCount = 0;
      scheduleNextRun(processed === OUTBOX_BATCH_SIZE ? 0 : getOutboxPollIntervalMs());
    } catch (error) {
      retryCount = Math.min(retryCount + 1, 8);
      console.error(`[outbox] Enqueue attempt failed: ${errorMessage(error)}`);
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

export async function startOutboxPublisher(): Promise<void> {
  if (!publisherStopped) {
    return;
  }

  publisherStopped = false;
  const recovered = await recoverStaleOutboxEvents();
  if (recovered > 0) {
    console.info(`[outbox] Recovered ${recovered} interrupted scheduling event(s).`);
  }
  scheduleNextRun(0);
}

export function notifyOutboxPublisher(): void {
  if (publisherStopped) {
    return;
  }

  scheduleNextRun(0);
}

export async function stopOutboxPublisher(): Promise<void> {
  publisherStopped = true;
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  if (runner) {
    await runner;
  }
}
