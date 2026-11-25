import { createHash } from "node:crypto";
import {
  CampaignStatus,
  EmailJobStatus,
} from "../generated/prisma/enums";
import { prisma } from "../config/prisma";
import {
  getLocalBatchLimit,
  getMinimumTestSendDelaySeconds,
  LOCAL_TEST_GOOGLE_ACCOUNT_ID,
} from "../config/runtime";
import type {
  ScheduleEmailRequest,
  ScheduleResult,
  ScheduledJobSummary,
} from "../types/scheduling";
import { HttpError } from "./http-error";
import { notifyOutboxPublisher } from "./outbox.service";
import {
  enqueueEmailSearchSync,
  notifyEmailSearchOutboxPublisher,
} from "./email-search-outbox.service";

const EMAIL_JOB_SCHEDULED_EVENT = "EMAIL_JOB_SCHEDULED";
const HOUR_MS = 60 * 60 * 1000;

interface ValidatedRequest {
  senderId: string;
  subject: string;
  body: string;
  recipients: string[];
  requestedStartAt: Date;
  delayBetweenEmailsSeconds: number;
  hourlyLimit: number;
  idempotencyKey: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseInteger(value: unknown, field: string, maximum: number): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > maximum
  ) {
    throw new HttpError(400, `${field} must be an integer from 0 to ${maximum}.`);
  }

  return value;
}

function validateRequest(input: unknown): ValidatedRequest {
  if (!isRecord(input)) {
    throw new HttpError(400, "A JSON request body is required.");
  }

  const senderId =
    typeof input.senderId === "string" ? input.senderId.trim() : "";
  const subject = typeof input.subject === "string" ? input.subject.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const idempotencyKey =
    typeof input.idempotencyKey === "string"
      ? input.idempotencyKey.trim()
      : "";

  if (!senderId) {
    throw new HttpError(400, "senderId is required.");
  }
  if (!subject || subject.length > 200) {
    throw new HttpError(400, "subject must be between 1 and 200 characters.");
  }
  if (!body || body.length > 10_000) {
    throw new HttpError(400, "body must be between 1 and 10000 characters.");
  }
  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new HttpError(400, "idempotencyKey must be between 1 and 128 characters.");
  }

  if (!Array.isArray(input.recipients) || input.recipients.length === 0) {
    throw new HttpError(400, "recipients must be a non-empty array.");
  }

  const recipients = new Set<string>();
  for (const recipient of input.recipients) {
    if (typeof recipient !== "string") {
      throw new HttpError(400, "Each recipient must be an email address.");
    }

    const normalized = recipient.trim().toLowerCase();
    if (!/^[^\s@]+@example\.com$/.test(normalized)) {
      throw new HttpError(
        400,
        "Only fictional recipient addresses at example.com are accepted.",
      );
    }
    recipients.add(normalized);
  }

  const uniqueRecipients = [...recipients];
  if (uniqueRecipients.length > getLocalBatchLimit()) {
    throw new HttpError(
      400,
      `At most ${getLocalBatchLimit()} unique test recipients are allowed per request.`,
    );
  }

  if (
    typeof input.startAt !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(
      input.startAt,
    )
  ) {
    throw new HttpError(400, "startAt must be an ISO 8601 timestamp with a timezone.");
  }
  const requestedStartAt = new Date(input.startAt);
  if (Number.isNaN(requestedStartAt.getTime())) {
    throw new HttpError(400, "startAt is not a valid date.");
  }

  const delayBetweenEmailsSeconds = parseInteger(
    input.delayBetweenEmailsSeconds,
    "delayBetweenEmailsSeconds",
    3600,
  );
  const hourlyLimit = parseInteger(input.hourlyLimit, "hourlyLimit", 10);
  if (hourlyLimit < 1) {
    throw new HttpError(400, "hourlyLimit must be at least 1.");
  }

  const effectiveDelay = Math.max(
    delayBetweenEmailsSeconds,
    getMinimumTestSendDelaySeconds(),
  );
  const recipientsPerHour = Math.min(hourlyLimit, uniqueRecipients.length);
  if ((recipientsPerHour - 1) * effectiveDelay >= 3600) {
    throw new HttpError(
      400,
      "The delay and hourly limit cannot fit this batch into its hourly schedule.",
    );
  }

  return {
    senderId,
    subject,
    body,
    recipients: uniqueRecipients,
    requestedStartAt,
    delayBetweenEmailsSeconds: effectiveDelay,
    hourlyLimit,
    idempotencyKey,
  };
}

function scheduleOffset(index: number, hourlyLimit: number, delaySeconds: number): number {
  const hourBucket = Math.floor(index / hourlyLimit);
  const positionWithinHour = index % hourlyLimit;
  return hourBucket * HOUR_MS + positionWithinHour * delaySeconds * 1000;
}

function emailJobIdempotencyKey(
  ownerUserId: string,
  requestKey: string,
  recipient: string,
): string {
  return createHash("sha256")
    .update(`${ownerUserId}\u0000${requestKey}\u0000${recipient}`)
    .digest("hex");
}

function summaries(
  jobs: Array<{
    id: string;
    recipientEmail: string;
    originalScheduledAt: Date;
    scheduledAt: Date;
    status: string;
  }>,
): ScheduledJobSummary[] {
  return jobs.map((job) => ({
    id: job.id,
    recipientEmail: job.recipientEmail,
    originalScheduledAt: job.originalScheduledAt,
    scheduledAt: job.scheduledAt,
    status: job.status,
  }));
}

function sameRequest(
  campaign: {
    senderId: string;
    subject: string;
    body: string;
    startAt: Date;
    delayBetweenEmailsSeconds: number;
    hourlyLimit: number;
    totalRecipientCount: number;
    emailJobs: Array<{ recipientEmail: string }>;
  },
  request: ValidatedRequest,
): boolean {
  const existingRecipients = campaign.emailJobs
    .map((job) => job.recipientEmail)
    .sort();
  const requestedRecipients = [...request.recipients].sort();

  return (
    campaign.senderId === request.senderId &&
    campaign.subject === request.subject &&
    campaign.body === request.body &&
    campaign.startAt.getTime() === request.requestedStartAt.getTime() &&
    campaign.delayBetweenEmailsSeconds === request.delayBetweenEmailsSeconds &&
    campaign.hourlyLimit === request.hourlyLimit &&
    campaign.totalRecipientCount === request.recipients.length &&
    existingRecipients.length === requestedRecipients.length &&
    existingRecipients.every(
      (recipient, index) => recipient === requestedRecipients[index],
    )
  );
}

async function findExistingCampaign(
  ownerUserId: string,
  request: ValidatedRequest,
): Promise<ScheduleResult | undefined> {
  const campaign = await prisma.campaign.findUnique({
    where: {
      ownerUserId_idempotencyKey: {
        ownerUserId,
        idempotencyKey: request.idempotencyKey,
      },
    },
    include: {
      emailJobs: {
        orderBy: { sequenceNumber: "asc" },
        select: {
          id: true,
          recipientEmail: true,
          originalScheduledAt: true,
          scheduledAt: true,
          status: true,
        },
      },
    },
  });

  if (!campaign) {
    return undefined;
  }
  if (!sameRequest(campaign, request)) {
    throw new HttpError(
      409,
      "idempotencyKey was already used with a different scheduling request.",
    );
  }

  notifyOutboxPublisher();
  return {
    campaignId: campaign.id,
    acceptedTestRecipients: campaign.emailJobs.length,
    scheduledJobs: campaign.emailJobs.length,
    schedulingStatus: "already_scheduled",
    jobs: summaries(campaign.emailJobs),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export async function scheduleTestEmails(input: unknown): Promise<ScheduleResult> {
  const owner = await prisma.user.findUnique({
    where: { googleAccountId: LOCAL_TEST_GOOGLE_ACCOUNT_ID },
    select: { id: true },
  });

  if (!owner) {
    throw new HttpError(503, "Development test identity is not seeded.");
  }

  return scheduleOwnedTestEmails(input, owner.id);
}

export async function scheduleOwnedTestEmails(
  input: unknown,
  ownerUserId: string,
): Promise<ScheduleResult> {
  const request = validateRequest(input);
  const sender = await prisma.sender.findFirst({
    where: {
      id: request.senderId,
      ownerUserId,
      isActive: true,
    },
  });
  if (!sender) {
    throw new HttpError(404, "Active sender was not found for this account.");
  }

  if (
    !sender.smtpCredentialRef.startsWith("ethereal:") &&
    !sender.smtpCredentialRef.startsWith("simulated:")
  ) {
    throw new HttpError(400, "Sender must reference a test-only delivery account.");
  }
  if (
    sender.smtpCredentialRef.startsWith("simulated:") &&
    process.env.EMAIL_DELIVERY_MODE !== "simulated"
  ) {
    throw new HttpError(
      503,
      "Simulated senders require EMAIL_DELIVERY_MODE=simulated.",
    );
  }

  if (request.hourlyLimit > sender.hourlyLimit) {
    throw new HttpError(
      400,
      "hourlyLimit cannot exceed the selected sender's configured limit.",
    );
  }

  if (request.delayBetweenEmailsSeconds < sender.minimumDelaySeconds) {
    request.delayBetweenEmailsSeconds = sender.minimumDelaySeconds;
  }
  if (
    (Math.min(request.hourlyLimit, request.recipients.length) - 1) *
      request.delayBetweenEmailsSeconds >=
    3600
  ) {
    throw new HttpError(
      400,
      "The selected sender's minimum delay cannot fit this batch into its hourly schedule.",
    );
  }

  const existing = await findExistingCampaign(ownerUserId, request);
  if (existing) {
    return existing;
  }

  const now = Date.now();
  const effectiveStartTime = Math.max(request.requestedStartAt.getTime(), now);

  try {
    const created = await prisma.$transaction(async (transaction) => {
      const campaign = await transaction.campaign.create({
        data: {
          ownerUserId,
          senderId: sender.id,
          subject: request.subject,
          body: request.body,
          startAt: request.requestedStartAt,
          delayBetweenEmailsSeconds: request.delayBetweenEmailsSeconds,
          hourlyLimit: request.hourlyLimit,
          totalRecipientCount: request.recipients.length,
          status: CampaignStatus.SCHEDULED,
          idempotencyKey: request.idempotencyKey,
        },
      });

      const jobs: ScheduledJobSummary[] = [];
      for (const [index, recipientEmail] of request.recipients.entries()) {
        const offset = scheduleOffset(
          index,
          request.hourlyLimit,
          request.delayBetweenEmailsSeconds,
        );
        const originalScheduledAt = new Date(
          request.requestedStartAt.getTime() + offset,
        );
        const scheduledAt = new Date(effectiveStartTime + offset);
        const emailJob = await transaction.emailJob.create({
          data: {
            ownerUserId,
            campaignId: campaign.id,
            senderId: sender.id,
            recipientEmail,
            subject: request.subject,
            body: request.body,
            originalScheduledAt,
            scheduledAt,
            status: EmailJobStatus.SCHEDULED,
            idempotencyKey: emailJobIdempotencyKey(
              ownerUserId,
              request.idempotencyKey,
              recipientEmail,
            ),
            sequenceNumber: index + 1,
          },
        });

        await transaction.outboxEvent.create({
          data: {
            eventType: EMAIL_JOB_SCHEDULED_EVENT,
            relatedEntityId: emailJob.id,
            payload: { emailJobId: emailJob.id },
          },
        });
        await enqueueEmailSearchSync(transaction, emailJob.id);

        jobs.push({
          id: emailJob.id,
          recipientEmail: emailJob.recipientEmail,
          originalScheduledAt: emailJob.originalScheduledAt,
          scheduledAt: emailJob.scheduledAt,
          status: emailJob.status,
        });
      }

      return { campaign, jobs };
    });

    notifyOutboxPublisher();
    notifyEmailSearchOutboxPublisher();
    return {
      campaignId: created.campaign.id,
      acceptedTestRecipients: created.jobs.length,
      scheduledJobs: created.jobs.length,
      schedulingStatus: "scheduled",
      jobs: created.jobs,
    };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const concurrentDuplicate = await findExistingCampaign(ownerUserId, request);
      if (concurrentDuplicate) {
        return concurrentDuplicate;
      }
    }

    throw error;
  }
}
