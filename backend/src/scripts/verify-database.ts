import {
  CampaignStatus,
  EmailJobStatus,
  SendAttemptStatus,
} from "../generated/prisma/enums";
import {
  connectDatabase,
  disconnectDatabase,
  prisma,
} from "../config/prisma";

const token = crypto.randomUUID().replaceAll("-", "");
const createdUserIds: string[] = [];
const relatedEntityIds: string[] = [];

const constraintCode = (error: unknown): string | undefined => {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }

  return typeof error.code === "string" ? error.code : undefined;
};

const expectConstraintFailure = async (
  label: string,
  expectedCode: string,
  operation: () => Promise<unknown>,
): Promise<void> => {
  try {
    await operation();
  } catch (error) {
    const code = constraintCode(error);

    if (code !== expectedCode) {
      throw new Error(
        `${label}: expected ${expectedCode}, received ${code ?? "an unexpected error"}`,
      );
    }

    console.info(`${label}: passed (${code})`);
    return;
  }

  throw new Error(`${label}: expected ${expectedCode}, but the operation succeeded`);
};

const createCampaignData = (
  ownerUserId: string,
  senderId: string,
  idempotencyKey: string,
) => ({
  ownerUserId,
  senderId,
  subject: "Verification campaign",
  body: "Temporary database verification content.",
  startAt: new Date(Date.now() + 60_000),
  hourlyLimit: 20,
  totalRecipientCount: 2,
  status: CampaignStatus.SCHEDULED,
  idempotencyKey,
});

const createEmailJobData = (
  ownerUserId: string,
  campaignId: string,
  senderId: string,
  sequenceNumber: number,
  idempotencyKey: string,
) => {
  const scheduledAt = new Date(Date.now() + 60_000);

  return {
    ownerUserId,
    campaignId,
    senderId,
    recipientEmail: `recipient-${token}@example.com`,
    subject: "Temporary verification message",
    body: "No email will be sent by this script.",
    originalScheduledAt: scheduledAt,
    scheduledAt,
    sequenceNumber,
    idempotencyKey,
  };
};

async function cleanupTestRecords(): Promise<void> {
  if (createdUserIds.length === 0 && relatedEntityIds.length === 0) {
    return;
  }

  await prisma.$transaction(async (transaction) => {
    if (relatedEntityIds.length > 0) {
      await transaction.outboxEvent.deleteMany({
        where: { relatedEntityId: { in: relatedEntityIds } },
      });
    }

    if (createdUserIds.length > 0) {
      await transaction.sendAttempt.deleteMany({
        where: { emailJob: { ownerUserId: { in: createdUserIds } } },
      });
      await transaction.emailJob.deleteMany({
        where: { ownerUserId: { in: createdUserIds } },
      });
      await transaction.campaign.deleteMany({
        where: { ownerUserId: { in: createdUserIds } },
      });
      await transaction.slackConnection.deleteMany({
        where: { ownerUserId: { in: createdUserIds } },
      });
      await transaction.sender.deleteMany({
        where: { ownerUserId: { in: createdUserIds } },
      });
      await transaction.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
  });
}

async function verifyDatabase(): Promise<void> {
  let verificationError: unknown;

  try {
    await connectDatabase();
    console.info("Database connectivity: passed");

    const owner = await prisma.user.create({
      data: {
        googleAccountId: `verification-google-${token}`,
        email: `owner-${token}@example.com`,
        name: "Verification Owner",
      },
    });
    createdUserIds.push(owner.id);
    console.info("User creation: passed");

    const otherOwner = await prisma.user.create({
      data: {
        googleAccountId: `verification-other-google-${token}`,
        email: `other-owner-${token}@example.com`,
        name: "Verification Other Owner",
      },
    });
    createdUserIds.push(otherOwner.id);

    const senderData = {
      displayName: "Verification Sender",
      smtpUsername: `ethereal-user-${token}`,
      smtpCredentialRef: `secret-ref://verification/${token}/sender`,
      hourlyLimit: 30,
      minimumDelaySeconds: 2,
    };

    const sender = await prisma.sender.create({
      data: {
        ...senderData,
        ownerUserId: owner.id,
        emailAddress: `sender-${token}@example.com`,
      },
    });
    await prisma.sender.create({
      data: {
        ...senderData,
        ownerUserId: owner.id,
        emailAddress: `sender-second-${token}@example.com`,
      },
    });
    const otherSender = await prisma.sender.create({
      data: {
        ...senderData,
        ownerUserId: otherOwner.id,
        emailAddress: `other-sender-${token}@example.com`,
      },
    });

    const ownerSenderCount = await prisma.sender.count({
      where: { ownerUserId: owner.id },
    });
    if (ownerSenderCount !== 2) {
      throw new Error("Expected two senders for the verification owner.");
    }
    console.info("Multiple sender relationships: passed");

    const passwordOwner = await prisma.user.create({
      data: {
        email: owner.email.toUpperCase(),
        passwordHash: "verification-bcrypt-hash",
        name: "Verification Password Owner",
      },
    });
    createdUserIds.push(passwordOwner.id);
    console.info("Google and password accounts can share an email: passed");

    await expectConstraintFailure("Unique password account email", "P2002", () =>
      prisma.user.create({
        data: {
          email: owner.email.toLowerCase(),
          passwordHash: "verification-duplicate-bcrypt-hash",
          name: "Duplicate Password Account",
        },
      }),
    );

    const campaignIdempotencyKey = `campaign-idempotency-${token}`;
    const campaign = await prisma.campaign.create({
      data: createCampaignData(owner.id, sender.id, campaignIdempotencyKey),
    });
    console.info("Campaign creation: passed");

    await expectConstraintFailure(
      "Per-owner campaign idempotency",
      "P2002",
      () =>
        prisma.campaign.create({
          data: createCampaignData(
            owner.id,
            sender.id,
            campaignIdempotencyKey,
          ),
        }),
    );

    await expectConstraintFailure("Cross-owner campaign sender foreign key", "P2003", () =>
      prisma.campaign.create({
        data: createCampaignData(
          owner.id,
          otherSender.id,
          `cross-owner-campaign-${token}`,
        ),
      }),
    );

    const jobIdempotencyKey = `email-job-idempotency-${token}`;
    const job = await prisma.emailJob.create({
      data: {
        ...createEmailJobData(owner.id, campaign.id, sender.id, 1, jobIdempotencyKey),
        queueJobId: `queue-job-${token}`,
      },
    });
    relatedEntityIds.push(job.id);
    console.info("Email job creation: passed");

    await expectConstraintFailure("Missing campaign foreign key", "P2003", () =>
      prisma.emailJob.create({
        data: createEmailJobData(
          owner.id,
          `missing-campaign-${token}`,
          sender.id,
          2,
          `missing-campaign-job-${token}`,
        ),
      }),
    );

    await expectConstraintFailure("Cross-owner email job sender foreign key", "P2003", () =>
      prisma.emailJob.create({
        data: createEmailJobData(
          owner.id,
          campaign.id,
          otherSender.id,
          2,
          `cross-owner-job-${token}`,
        ),
      }),
    );

    await expectConstraintFailure("Unique email job idempotency", "P2002", () =>
      prisma.emailJob.create({
        data: {
          ...createEmailJobData(
            owner.id,
            campaign.id,
            sender.id,
            2,
            jobIdempotencyKey,
          ),
          queueJobId: `queue-job-duplicate-${token}`,
        },
      }),
    );

    const sentAt = new Date();
    const sentJob = await prisma.emailJob.update({
      where: { id: job.id },
      data: {
        status: EmailJobStatus.SENT,
        sentAt,
        smtpMessageId: `verification-message-${token}`,
        etherealPreviewUrl: `https://ethereal.email/message/${token}`,
      },
    });
    if (sentJob.status !== EmailJobStatus.SENT || !sentJob.sentAt) {
      throw new Error("Email job status update to SENT did not persist.");
    }
    console.info("Email status update: passed");

    const attempt = await prisma.sendAttempt.create({
      data: {
        emailJobId: job.id,
        attemptNumber: 1,
        status: SendAttemptStatus.SUCCEEDED,
        startedAt: new Date(sentAt.getTime() - 1_000),
        completedAt: sentAt,
        smtpMessageId: sentJob.smtpMessageId,
      },
    });
    await expectConstraintFailure("Unique send attempt number", "P2002", () =>
      prisma.sendAttempt.create({
        data: {
          emailJobId: job.id,
          attemptNumber: 1,
          status: SendAttemptStatus.FAILED,
        },
      }),
    );

    const jobWithAttempts = await prisma.emailJob.findUnique({
      where: { id: job.id },
      include: { sendAttempts: true },
    });
    if (
      !jobWithAttempts ||
      jobWithAttempts.sendAttempts.length !== 1 ||
      jobWithAttempts.sendAttempts[0].id !== attempt.id
    ) {
      throw new Error("Send attempt relationship did not persist.");
    }
    console.info("Send attempt relationship: passed");

    const outboxEvent = await prisma.outboxEvent.create({
      data: {
        eventType: "EMAIL_JOB_SENT",
        relatedEntityId: job.id,
        payload: {
          emailJobId: job.id,
          status: EmailJobStatus.SENT,
        },
      },
    });
    if (outboxEvent.status !== "PENDING") {
      throw new Error("Outbox event did not receive its pending status.");
    }
    console.info("Outbox event creation: passed");

    const rollbackEventId = `rollback-${token}`;
    const rollbackSentinel = new Error("Intentional verification rollback");
    try {
      await prisma.$transaction(async (transaction) => {
        await transaction.outboxEvent.create({
          data: {
            id: rollbackEventId,
            eventType: "VERIFICATION_ROLLBACK",
            relatedEntityId: token,
            payload: { purpose: "rollback-verification" },
          },
        });
        throw rollbackSentinel;
      });
    } catch (error) {
      if (error !== rollbackSentinel) {
        throw error;
      }
    }

    const rolledBackEventCount = await prisma.outboxEvent.count({
      where: { id: rollbackEventId },
    });
    if (rolledBackEventCount !== 0) {
      throw new Error("Transaction rollback did not remove the test outbox event.");
    }
    console.info("Transaction rollback: passed");

    console.info("Database verification completed successfully.");
  } catch (error) {
    verificationError = error;
  }

  try {
    await cleanupTestRecords();
    console.info("Temporary database records cleaned up.");

    if (createdUserIds.length > 0) {
      const remainingUsers = await prisma.user.count({
        where: { id: { in: createdUserIds } },
      });
      const remainingJobs = await prisma.emailJob.count({
        where: { ownerUserId: { in: createdUserIds } },
      });

      if (remainingUsers !== 0 || remainingJobs !== 0) {
        throw new Error("Temporary database records remain after cleanup.");
      }
    }

    if (relatedEntityIds.length > 0) {
      const remainingEvents = await prisma.outboxEvent.count({
        where: { relatedEntityId: { in: relatedEntityIds } },
      });

      if (remainingEvents !== 0) {
        throw new Error("Temporary outbox events remain after cleanup.");
      }
    }
  } catch (cleanupError) {
    console.error("Temporary record cleanup failed.");
    verificationError ??= cleanupError;
  }

  try {
    await disconnectDatabase();
  } catch (disconnectError) {
    console.error("Database disconnect failed.");
    verificationError ??= disconnectError;
  }

  if (verificationError) {
    throw verificationError;
  }
}

void verifyDatabase().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : "An unexpected verification error occurred";
  console.error(`Database verification failed: ${message}`);
  process.exitCode = 1;
});
