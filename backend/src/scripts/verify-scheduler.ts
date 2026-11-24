import "dotenv/config";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import app from "../app";
import {
  closeRedisConnections,
  connectRedis,
  redisConnection,
} from "../config/redis";
import {
  connectDatabase,
  disconnectDatabase,
  prisma,
} from "../config/prisma";
import { emailQueue, stableQueueJobId } from "../queues/email.queue";
import { deleteEmailSearchDocument } from "../services/email-search.service";
import { publishPendingOutboxBatch } from "../services/outbox.service";
import type { EmailDeliveryService } from "../services/ethereal-email.service";
import { createEmailWorker } from "../workers/email.worker";
import { errorMessage } from "../utils/safe-error";

const requestKey = `scheduler-verify-${Date.now()}`;
const recipient = `reachinbox-verify-${Date.now()}@example.com`;
let campaignId: string | undefined;
let emailJobId: string | undefined;
let server: Server | undefined;
let worker: ReturnType<typeof createEmailWorker> | undefined;

async function closeServer(): Promise<void> {
  if (!server?.listening) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    server?.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

async function removeTestRecords(): Promise<void> {
  const owner = await prisma.user.findUnique({
    where: { googleAccountId: "reachinbox-local-test-user" },
    select: { id: true },
  });
  const campaign = await prisma.campaign.findFirst({
    where: {
      ...(campaignId ? { id: campaignId } : {}),
      ownerUserId: owner?.id ?? "",
      idempotencyKey: requestKey,
    },
    select: {
      id: true,
      emailJobs: { select: { id: true, queueJobId: true } },
    },
  });

  if (!campaign) {
    return;
  }

  campaignId = campaign.id;
  const ids = campaign.emailJobs.map((job) => job.id);
  for (const job of campaign.emailJobs) {
    const queueJobId = job.queueJobId || stableQueueJobId(job.id);
    const queuedJob = await emailQueue.getJob(queueJobId);
    if (queuedJob) {
      await queuedJob.remove();
    }
  }

  if (ids.length > 0) {
    await prisma.outboxEvent.deleteMany({
      where: { relatedEntityId: { in: ids } },
    });
    await prisma.sendAttempt.deleteMany({
      where: { emailJobId: { in: ids } },
    });
    await prisma.emailJob.deleteMany({ where: { id: { in: ids } } });
  }

  await prisma.campaign.deleteMany({ where: { id: campaign.id } });
  await Promise.all(ids.map((id) => deleteEmailSearchDocument(id)));
}

async function verifyScheduler(): Promise<void> {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.LOCAL_TEST_API_ENABLED !== "true"
  ) {
    throw new Error(
      "Scheduler verification requires development mode and LOCAL_TEST_API_ENABLED=true.",
    );
  }

  await connectDatabase();
  await connectRedis(redisConnection);

  const pendingOutboxEvents = await prisma.outboxEvent.count({
    where: { status: "PENDING", eventType: "EMAIL_JOB_SCHEDULED" },
  });
  const queueCounts = await emailQueue.getJobCounts(
    "waiting",
    "active",
    "delayed",
    "prioritized",
  );
  assert.equal(
    pendingOutboxEvents,
    0,
    "Refusing to run while unrelated scheduling outbox events are pending.",
  );
  assert.equal(
    Object.values(queueCounts).reduce((total, count) => total + count, 0),
    0,
    "Refusing to run while unrelated email queue jobs are present.",
  );

  const senderResponse = await prisma.sender.findFirst({
    where: {
      owner: { googleAccountId: "reachinbox-local-test-user" },
      isActive: true,
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  assert.ok(senderResponse, "Run npm run seed:local before this verification.");

  const simulatedDelivery: EmailDeliveryService = {
    async send(emailJob) {
      assert.match(emailJob.recipientEmail, /@example\.com$/);
      return {
        messageId: `simulated-${emailJob.id}`,
        previewUrl: null,
      };
    },
  };

  process.env.EMAIL_DELIVERY_MODE = "simulated";
  worker = createEmailWorker(simulatedDelivery);
  await worker.waitUntilReady();

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server?.once("listening", resolve);
    server?.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not determine the local verification server port.");
  }

  const baseUrl = `http://127.0.0.1:${address.port}/api/dev`;
  const payload = {
    senderId: senderResponse.id,
    subject: "Local scheduler verification",
    body: "This message is simulated and is not sent by SMTP.",
    recipients: [recipient, recipient.toUpperCase()],
    startAt: new Date(Date.now() - 1000).toISOString(),
    delayBetweenEmailsSeconds: 10,
    hourlyLimit: 1,
    idempotencyKey: requestKey,
  };

  const firstResponse = await fetch(`${baseUrl}/schedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert.equal(firstResponse.status, 201);
  const firstResult = (await firstResponse.json()) as {
    campaignId: string;
    acceptedTestRecipients: number;
    jobs: Array<{ id: string }>;
  };
  campaignId = firstResult.campaignId;
  emailJobId = firstResult.jobs[0]?.id;
  assert.equal(firstResult.acceptedTestRecipients, 1);
  assert.ok(emailJobId);

  await publishPendingOutboxBatch();

  const duplicateResponse = await fetch(`${baseUrl}/schedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert.equal(duplicateResponse.status, 200);
  const duplicateResult = (await duplicateResponse.json()) as {
    campaignId: string;
    schedulingStatus: string;
  };
  assert.equal(duplicateResult.campaignId, campaignId);
  assert.equal(duplicateResult.schedulingStatus, "already_scheduled");

  const conflictingResponse = await fetch(`${baseUrl}/schedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...payload, subject: "Changed subject" }),
  });
  assert.equal(conflictingResponse.status, 409);

  const unsafeRecipientResponse = await fetch(`${baseUrl}/schedule`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...payload,
      idempotencyKey: `${requestKey}-unsafe`,
      recipients: ["real-recipient@not-example.com"],
    }),
  });
  assert.equal(unsafeRecipientResponse.status, 400);

  const deadline = Date.now() + 15_000;
  let finalStatus: string | undefined;
  while (Date.now() < deadline) {
    const emailJob = await prisma.emailJob.findUnique({
      where: { id: emailJobId },
      select: { status: true },
    });
    finalStatus = emailJob?.status;
    if (finalStatus === "SENT") {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  assert.equal(finalStatus, "SENT", "Simulated delivery did not finish in time.");
  const attemptCount = await prisma.sendAttempt.count({
    where: { emailJobId },
  });
  assert.equal(attemptCount, 1);

  const sentResponse = await fetch(`${baseUrl}/emails/sent`);
  assert.equal(sentResponse.status, 200);
  const sentResult = (await sentResponse.json()) as {
    jobs: Array<{ id: string; recipientEmail: string }>;
  };
  assert.ok(
    sentResult.jobs.some((job) => job.id === emailJobId && job.recipientEmail === recipient),
  );

  console.info(
    "Scheduler verification passed: idempotency, recipient restrictions, outbox publishing, and simulated delivery.",
  );
}

verifyScheduler()
  .catch((error: unknown) => {
    console.error(`Scheduler verification failed: ${errorMessage(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    const cleanupTasks = [
      closeServer,
      async () => {
        if (worker) {
          await worker.close();
        }
      },
      removeTestRecords,
      () => emailQueue.close(),
      closeRedisConnections,
      disconnectDatabase,
    ];

    for (const cleanup of cleanupTasks) {
      try {
        await cleanup();
      } catch (error) {
        console.error(
          `Scheduler verification cleanup failed: ${errorMessage(error)}`,
        );
        process.exitCode = 1;
      }
    }
  });
