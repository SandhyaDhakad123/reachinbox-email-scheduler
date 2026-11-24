import { DelayedError, Worker, type Job } from "bullmq";
import {
  EmailJobStatus,
  SendAttemptStatus,
  SlackNotificationType,
} from "../generated/prisma/enums";
import type { Prisma } from "../generated/prisma/client";
import { prisma } from "../config/prisma";
import { createWorkerRedisConnection } from "../config/redis";
import {
  getBullMqAttempts,
  getEmailDeliveryMode,
  getSimulatedMinimumDelayMs,
  getWorkerConcurrency,
  type EmailDeliveryMode,
} from "../config/runtime";
import {
  EMAIL_QUEUE_NAME,
  type EmailQueuePayload,
} from "../queues/email.queue";
import {
  etherealEmailDelivery,
  type EmailDeliveryService,
} from "../services/ethereal-email.service";
import { simulatedEmailDelivery } from "../services/simulated-email.service";
import {
  enqueueEmailSearchSync,
  notifyEmailSearchOutboxPublisher,
} from "../services/email-search-outbox.service";
import { enqueueSlackNotification } from "../services/slack-notification.service";
import { areSlackNotificationsEnabled } from "../config/slack";
import { DeliveryError } from "../services/delivery-error";
import { errorMessage } from "../utils/safe-error";

const HOUR_MS = 60 * 60 * 1000;
const RATE_RESERVED_STATUSES = [
  EmailJobStatus.PROCESSING,
  EmailJobStatus.SENT,
  EmailJobStatus.RECONCILIATION_REQUIRED,
];

function isSafeTestRecipient(address: string): boolean {
  return /^[^\s@]+@example\.com$/i.test(address);
}

function payloadEmailJobId(payload: unknown): string {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("emailJobId" in payload) ||
    typeof payload.emailJobId !== "string"
  ) {
    throw new Error("Email queue payload must contain an emailJobId.");
  }

  return payload.emailJobId;
}

async function setReconciliationRequired(
  emailJobId: string,
  error: string,
  deliveryMode: EmailDeliveryMode,
): Promise<void> {
  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.emailJob.updateMany({
      where: {
        id: emailJobId,
        status: EmailJobStatus.PROCESSING,
      },
      data: {
        status: EmailJobStatus.RECONCILIATION_REQUIRED,
        lastError: error,
      },
    });
    if (updated.count === 1) {
      await enqueueEmailSearchSync(transaction, emailJobId);
      if (deliveryMode === "simulated") {
        const emailJob = await transaction.emailJob.findUnique({
          where: { id: emailJobId },
          select: { ownerUserId: true, campaignId: true, attemptCount: true },
        });
        if (emailJob) {
          await enqueueSlackNotification(transaction, {
            ownerUserId: emailJob.ownerUserId,
            type: SlackNotificationType.RECONCILIATION_REQUIRED,
            relatedEntityId: emailJobId,
            idempotencyDiscriminator: `reconciliation:${emailJob.attemptCount}`,
          });
          await enqueueCampaignCompletionNotification(
            transaction,
            emailJob.campaignId,
            emailJob.ownerUserId,
          );
        }
      }
    }
    await transaction.sendAttempt.updateMany({
      where: {
        emailJobId,
        status: SendAttemptStatus.PROCESSING,
      },
      data: {
        status: SendAttemptStatus.RECONCILIATION_REQUIRED,
        completedAt: new Date(),
        errorDetails: error,
      },
    });
  });
}

async function enqueueCampaignCompletionNotification(
  transaction: Prisma.TransactionClient,
  campaignId: string,
  ownerUserId: string,
): Promise<void> {
  if (!areSlackNotificationsEnabled()) {
    return;
  }
  const pendingCount = await transaction.emailJob.count({
    where: {
      campaignId,
      ownerUserId,
      status: {
        in: [
          EmailJobStatus.SCHEDULED,
          EmailJobStatus.PROCESSING,
          EmailJobStatus.DEFERRED,
        ],
      },
    },
  });
  if (pendingCount > 0) {
    return;
  }
  const totalCount = await transaction.emailJob.count({
    where: { campaignId, ownerUserId },
  });
  if (totalCount === 0) {
    return;
  }
  await enqueueSlackNotification(transaction, {
    ownerUserId,
    type: SlackNotificationType.TEST_CAMPAIGN_COMPLETED,
    relatedEntityId: campaignId,
    idempotencyDiscriminator: `campaign-completed:${campaignId}`,
  });
}

async function processEmailJob(
  job: Job<EmailQueuePayload>,
  delivery: EmailDeliveryService,
  deliveryMode: EmailDeliveryMode,
): Promise<void> {
  const emailJobId = payloadEmailJobId(job.data);
  const maxAttempts = getBullMqAttempts();

  const claim = await prisma.$transaction(async (transaction) => {
    const emailJob = await transaction.emailJob.findUnique({
      where: { id: emailJobId },
      include: { sender: true },
    });

    if (!emailJob) {
      return { kind: "missing" as const };
    }

    if (
      emailJob.status === EmailJobStatus.SENT ||
      emailJob.status === EmailJobStatus.FAILED ||
      emailJob.status === EmailJobStatus.CANCELLED ||
      emailJob.status === EmailJobStatus.RECONCILIATION_REQUIRED
    ) {
      return { kind: "terminal" as const };
    }

    if (emailJob.status === EmailJobStatus.PROCESSING) {
      await transaction.emailJob.update({
        where: { id: emailJob.id },
        data: {
          status: EmailJobStatus.RECONCILIATION_REQUIRED,
          lastError:
            "A previous delivery attempt was interrupted; automatic resend was prevented.",
        },
      });
      await enqueueEmailSearchSync(transaction, emailJob.id);
      if (deliveryMode === "simulated") {
        await enqueueSlackNotification(transaction, {
          ownerUserId: emailJob.ownerUserId,
          type: SlackNotificationType.RECONCILIATION_REQUIRED,
          relatedEntityId: emailJob.id,
          idempotencyDiscriminator: `reconciliation:${emailJob.attemptCount}`,
        });
        await enqueueCampaignCompletionNotification(
          transaction,
          emailJob.campaignId,
          emailJob.ownerUserId,
        );
      }
      await transaction.sendAttempt.updateMany({
        where: {
          emailJobId: emailJob.id,
          status: SendAttemptStatus.PROCESSING,
        },
        data: {
          status: SendAttemptStatus.RECONCILIATION_REQUIRED,
          completedAt: new Date(),
          errorDetails:
            "A previous delivery attempt was interrupted; delivery outcome is unknown.",
        },
      });
      return { kind: "reconciled" as const };
    }

    if (
      emailJob.status !== EmailJobStatus.SCHEDULED &&
      emailJob.status !== EmailJobStatus.DEFERRED
    ) {
      return { kind: "terminal" as const };
    }

    if (emailJob.scheduledAt.getTime() > Date.now()) {
      return {
        kind: "early" as const,
        scheduledAt: emailJob.scheduledAt,
      };
    }

    if (emailJob.attemptCount >= maxAttempts) {
      await transaction.emailJob.update({
        where: { id: emailJob.id },
        data: {
          status: EmailJobStatus.FAILED,
          lastError: "The configured delivery attempt limit has been reached.",
          deliverySlotAt: null,
        },
      });
      await enqueueEmailSearchSync(transaction, emailJob.id);
      if (deliveryMode === "simulated") {
        await enqueueSlackNotification(transaction, {
          ownerUserId: emailJob.ownerUserId,
          type: SlackNotificationType.SIMULATED_DELIVERY_FAILURE,
          relatedEntityId: emailJob.id,
          idempotencyDiscriminator: `attempt-limit:${emailJob.attemptCount}`,
        });
        await enqueueCampaignCompletionNotification(
          transaction,
          emailJob.campaignId,
          emailJob.ownerUserId,
        );
      }
      return { kind: "terminal" as const };
    }

    let reservedAt: Date | null = null;
    if (deliveryMode === "simulated") {
      await transaction.$queryRaw`
        SELECT "id" FROM "senders" WHERE "id" = ${emailJob.senderId} FOR UPDATE
      `;

      const currentJob = await transaction.emailJob.findUnique({
        where: { id: emailJob.id },
        include: { sender: true },
      });

      if (
        !currentJob ||
        (currentJob.status !== EmailJobStatus.SCHEDULED &&
          currentJob.status !== EmailJobStatus.DEFERRED)
      ) {
        return { kind: "claimed-elsewhere" as const };
      }

      const now = Date.now();
      if (currentJob.scheduledAt.getTime() > now) {
        return {
          kind: "early" as const,
          scheduledAt: currentJob.scheduledAt,
        };
      }

      const minimumDelayMs = Math.max(
        getSimulatedMinimumDelayMs(),
        currentJob.sender.minimumDelaySeconds * 1000,
      );
      const earlierPendingJob = await transaction.emailJob.findFirst({
        where: {
          senderId: currentJob.senderId,
          status: {
            in: [EmailJobStatus.SCHEDULED, EmailJobStatus.DEFERRED],
          },
        },
        orderBy: [
          { originalScheduledAt: "asc" },
          { createdAt: "asc" },
          { sequenceNumber: "asc" },
          { id: "asc" },
        ],
        select: { id: true, scheduledAt: true },
      });

      let nextEligibleAt = now;
      if (earlierPendingJob && earlierPendingJob.id !== currentJob.id) {
        nextEligibleAt = Math.max(
          now + minimumDelayMs,
          earlierPendingJob.scheduledAt.getTime(),
        );
      }

      const windowStartMs = Math.floor(now / HOUR_MS) * HOUR_MS;
      const windowEndMs = windowStartMs + HOUR_MS;
      const reservationsInWindow = await transaction.emailJob.count({
        where: {
          senderId: currentJob.senderId,
          status: { in: RATE_RESERVED_STATUSES },
          deliverySlotAt: {
            gte: new Date(windowStartMs),
            lt: new Date(windowEndMs),
          },
        },
      });

      if (reservationsInWindow >= currentJob.sender.hourlyLimit) {
        nextEligibleAt = Math.max(nextEligibleAt, windowEndMs);
      }

      const mostRecentSlot = await transaction.emailJob.findFirst({
        where: {
          senderId: currentJob.senderId,
          status: { in: RATE_RESERVED_STATUSES },
          deliverySlotAt: { not: null },
        },
        orderBy: { deliverySlotAt: "desc" },
        select: { deliverySlotAt: true },
      });

      if (mostRecentSlot?.deliverySlotAt) {
        nextEligibleAt = Math.max(
          nextEligibleAt,
          mostRecentSlot.deliverySlotAt.getTime() + minimumDelayMs,
        );
      }

      if (nextEligibleAt > now) {
        const deferred = await transaction.emailJob.updateMany({
          where: {
            id: currentJob.id,
            status: {
              in: [EmailJobStatus.SCHEDULED, EmailJobStatus.DEFERRED],
            },
          },
          data: {
            status: EmailJobStatus.DEFERRED,
            scheduledAt: new Date(nextEligibleAt),
            deliverySlotAt: null,
            lastError:
              reservationsInWindow >= currentJob.sender.hourlyLimit
                ? "Simulated sender hourly limit reached; job deferred to the next UTC hour."
                : "Simulated sender pacing deferred this job to preserve delay and order.",
          },
        });

        if (deferred.count !== 1) {
          return { kind: "claimed-elsewhere" as const };
        }

        await enqueueEmailSearchSync(transaction, currentJob.id);
        return {
          kind: "rescheduled" as const,
          scheduledAt: new Date(nextEligibleAt),
        };
      }

      reservedAt = new Date(now);
    }

    const attemptNumber = emailJob.attemptCount + 1;
    const updated = await transaction.emailJob.updateMany({
      where: {
        id: emailJob.id,
        status: { in: [EmailJobStatus.SCHEDULED, EmailJobStatus.DEFERRED] },
        attemptCount: emailJob.attemptCount,
      },
      data: {
        status: EmailJobStatus.PROCESSING,
        attemptCount: { increment: 1 },
        lastError: null,
        ...(reservedAt ? { deliverySlotAt: reservedAt } : {}),
      },
    });

    if (updated.count !== 1) {
      return { kind: "claimed-elsewhere" as const };
    }

    await transaction.sendAttempt.create({
      data: {
        emailJobId: emailJob.id,
        attemptNumber,
        status: SendAttemptStatus.PROCESSING,
      },
    });
    await enqueueEmailSearchSync(transaction, emailJob.id);

    return {
      kind: "claimed" as const,
      emailJob,
      attemptNumber,
    };
  });

  if (
    claim.kind === "claimed" ||
    claim.kind === "rescheduled" ||
    claim.kind === "reconciled" ||
    claim.kind === "terminal"
  ) {
    notifyEmailSearchOutboxPublisher();
  }

  if (claim.kind === "early") {
    await job.moveToDelayed(claim.scheduledAt.getTime(), job.token);
    throw new DelayedError();
  }
  if (claim.kind === "rescheduled") {
    await job.moveToDelayed(claim.scheduledAt.getTime(), job.token);
    throw new DelayedError();
  }
  if (claim.kind !== "claimed") {
    return;
  }

  if (!isSafeTestRecipient(claim.emailJob.recipientEmail)) {
    await finishFailure(
      claim.emailJob.id,
      claim.attemptNumber,
      "permanent",
      "Recipient is outside the fictional example.com test domain.",
      false,
      deliveryMode,
    );
    return;
  }

  const senderCredentialReference = claim.emailJob.sender.smtpCredentialRef;
  const senderIsEligibleForMode =
    deliveryMode === "simulated"
      ? senderCredentialReference.startsWith("simulated:") ||
        senderCredentialReference.startsWith("ethereal:")
      : senderCredentialReference.startsWith("ethereal:");
  if (!senderIsEligibleForMode) {
    await finishFailure(
      claim.emailJob.id,
      claim.attemptNumber,
      "permanent",
      "Sender is not configured for the selected test delivery mode.",
      false,
      deliveryMode,
    );
    return;
  }

  try {
    const result = await delivery.send(claim.emailJob, claim.emailJob.sender);

    await prisma.$transaction(async (transaction) => {
      const updated = await transaction.emailJob.updateMany({
        where: {
          id: claim.emailJob.id,
          status: EmailJobStatus.PROCESSING,
        },
        data: {
          status: EmailJobStatus.SENT,
          sentAt: new Date(),
          smtpMessageId: result.messageId,
          etherealPreviewUrl: result.previewUrl,
          lastError: null,
        },
      });

      if (updated.count !== 1) {
        throw new Error("Email job delivery claim was lost after SMTP acceptance.");
      }

      await transaction.sendAttempt.update({
        where: {
          emailJobId_attemptNumber: {
            emailJobId: claim.emailJob.id,
            attemptNumber: claim.attemptNumber,
          },
        },
        data: {
          status: SendAttemptStatus.SUCCEEDED,
          completedAt: new Date(),
          smtpMessageId: result.messageId,
          errorDetails: null,
        },
      });
      await enqueueEmailSearchSync(transaction, claim.emailJob.id);
      if (deliveryMode === "simulated") {
        await enqueueSlackNotification(transaction, {
          ownerUserId: claim.emailJob.ownerUserId,
          type: SlackNotificationType.SIMULATED_DELIVERY_SUCCESS,
          relatedEntityId: claim.emailJob.id,
          idempotencyDiscriminator: `success:${claim.attemptNumber}`,
        });
        await enqueueCampaignCompletionNotification(
          transaction,
          claim.emailJob.campaignId,
          claim.emailJob.ownerUserId,
        );
      }
    });
    notifyEmailSearchOutboxPublisher();
  } catch (error) {
    if (!(error instanceof DeliveryError)) {
      await setReconciliationRequired(
        claim.emailJob.id,
        "Delivery result could not be safely recorded; automatic resend was prevented.",
        deliveryMode,
      );
      notifyEmailSearchOutboxPublisher();
      throw error;
    }

    await finishFailure(
      claim.emailJob.id,
      claim.attemptNumber,
      error.kind,
      error.message,
      error.kind === "definite" &&
        claim.attemptNumber < maxAttempts,
      deliveryMode,
    );

    if (
      error.kind === "definite" &&
      claim.attemptNumber < maxAttempts
    ) {
      throw error;
    }
  }
}

async function finishFailure(
  emailJobId: string,
  attemptNumber: number,
  kind: DeliveryError["kind"],
  message: string,
  willRetry: boolean,
  deliveryMode: EmailDeliveryMode,
): Promise<void> {
  const safeMessage = errorMessage(message);
  const status =
    kind === "ambiguous"
      ? SendAttemptStatus.RECONCILIATION_REQUIRED
      : SendAttemptStatus.FAILED;
  const jobStatus =
    kind === "ambiguous"
      ? EmailJobStatus.RECONCILIATION_REQUIRED
      : willRetry
        ? EmailJobStatus.DEFERRED
        : EmailJobStatus.FAILED;

  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.emailJob.updateMany({
      where: {
        id: emailJobId,
        status: EmailJobStatus.PROCESSING,
      },
      data: {
        status: jobStatus,
        lastError: safeMessage,
        ...(kind === "ambiguous" ? {} : { deliverySlotAt: null }),
      },
    });

    if (updated.count !== 1) {
      throw new Error("Email job claim was lost while recording delivery failure.");
    }

    await transaction.sendAttempt.update({
      where: {
        emailJobId_attemptNumber: {
          emailJobId,
          attemptNumber,
        },
      },
      data: {
        status,
        completedAt: new Date(),
        errorDetails: safeMessage,
      },
    });
    await enqueueEmailSearchSync(transaction, emailJobId);
    if (deliveryMode === "simulated") {
      const emailJob = await transaction.emailJob.findUnique({
        where: { id: emailJobId },
        select: { ownerUserId: true, campaignId: true },
      });
      if (emailJob) {
        await enqueueSlackNotification(transaction, {
          ownerUserId: emailJob.ownerUserId,
          type:
            kind === "ambiguous"
              ? SlackNotificationType.RECONCILIATION_REQUIRED
              : SlackNotificationType.SIMULATED_DELIVERY_FAILURE,
          relatedEntityId: emailJobId,
          idempotencyDiscriminator: `attempt:${attemptNumber}:${kind}`,
        });
        await enqueueCampaignCompletionNotification(
          transaction,
          emailJob.campaignId,
          emailJob.ownerUserId,
        );
      }
    }
  });
  notifyEmailSearchOutboxPublisher();
}

export function createEmailWorker(
  delivery?: EmailDeliveryService,
): Worker<EmailQueuePayload> {
  const deliveryMode = getEmailDeliveryMode();
  const selectedDelivery =
    delivery ??
    (deliveryMode === "simulated"
      ? simulatedEmailDelivery
      : etherealEmailDelivery);
  const worker = new Worker<EmailQueuePayload>(
    EMAIL_QUEUE_NAME,
    (job) => processEmailJob(job, selectedDelivery, deliveryMode),
    {
      connection: createWorkerRedisConnection(),
      concurrency: getWorkerConcurrency(),
    },
  );

  worker.on("failed", (job, error) => {
    console.error(
      `[email-worker] Job ${job?.id ?? "unknown"} failed: ${errorMessage(error)}`,
    );
  });
  worker.on("error", (error) => {
    console.error(`[email-worker] Worker error: ${errorMessage(error)}`);
  });

  return worker;
}
