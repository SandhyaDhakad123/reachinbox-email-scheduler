import "dotenv/config";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import {
  CampaignStatus,
  EmailJobStatus,
  OutboxEventStatus,
  SendAttemptStatus,
} from "../generated/prisma/enums";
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
import {
  getLocalBatchLimit,
  getSimulatedMinimumDelayMs,
  getWorkerConcurrency,
  LOCAL_TEST_GOOGLE_ACCOUNT_ID,
} from "../config/runtime";
import { simulatedEmailDelivery } from "../services/simulated-email.service";
import { deleteEmailSearchDocument } from "../services/email-search.service";
import type { EmailDeliveryService } from "../services/ethereal-email.service";
import { publishPendingOutboxBatch } from "../services/outbox.service";
import { errorMessage } from "../utils/safe-error";
import { createEmailWorker } from "../workers/email.worker";

const HOUR_MS = 60 * 60 * 1000;
const RATE_LIMIT = 3;
const RATE_JOB_COUNT = 8;
const LOAD_JOB_COUNT = 1000;
const SIMULATED_WORKERS = 2;
const RUN_ID = Date.now().toString(36);

interface SyntheticDataset {
  label: string;
  senderId: string;
  campaignIds: string[];
  jobIds: string[];
  queueJobIds: string[];
}

interface DeliveryMetric {
  at: number;
  jobId: string;
}

const datasets: SyntheticDataset[] = [];
const workers: ReturnType<typeof createEmailWorker>[] = [];
const startsBySender = new Map<string, DeliveryMetric[]>();
let currentDeliveries = 0;
let maximumConcurrentDeliveries = 0;
let restartedWorkerProcess: ChildProcess | undefined;
let etherealBaseline: Array<{
  id: string;
  reference: string;
  sentJobIds: string[];
}> = [];

const testDelivery: EmailDeliveryService = {
  async send(emailJob, sender) {
    assert.ok(sender.smtpCredentialRef.startsWith("simulated:"));
    assert.match(emailJob.recipientEmail, /^[^\s@]+@example\.com$/i);

    currentDeliveries += 1;
    maximumConcurrentDeliveries = Math.max(
      maximumConcurrentDeliveries,
      currentDeliveries,
    );
    const starts = startsBySender.get(sender.id) ?? [];
    starts.push({ at: Date.now(), jobId: emailJob.id });
    startsBySender.set(sender.id, starts);

    try {
      await simulatedEmailDelivery.send(emailJob, sender);
    } finally {
      currentDeliveries -= 1;
    }

    return {
      messageId: `simulated-phase5-${emailJob.id}`,
      previewUrl: null,
    };
  },
};

function configureSimulatedVerification(): void {
  process.env.EMAIL_DELIVERY_MODE = "simulated";
  process.env.EMAIL_WORKER_CONCURRENCY = "4";
  process.env.SIMULATED_MIN_SEND_DELAY_MS = "5";
  process.env.SIMULATED_DELIVERY_LATENCY_MS = "30";
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function startWorkers(): Promise<void> {
  for (let index = 0; index < SIMULATED_WORKERS; index += 1) {
    workers.push(createEmailWorker(testDelivery));
  }
  await Promise.all(workers.map((worker) => worker.waitUntilReady()));
}

async function stopWorkers(): Promise<void> {
  const activeWorkers = workers.splice(0, workers.length);
  await Promise.all(activeWorkers.map((worker) => worker.close()));
}

async function startRestartedWorkerProcess(): Promise<ChildProcess> {
  const childEnvironment: NodeJS.ProcessEnv = {
    ...process.env,
    EMAIL_DELIVERY_MODE: "simulated",
    EMAIL_WORKER_CONCURRENCY: "4",
    SIMULATED_MIN_SEND_DELAY_MS: "5",
    SIMULATED_DELIVERY_LATENCY_MS: "30",
    DOTENV_CONFIG_PATH: ".env.phase5-simulated-not-used",
  };
  for (const key of Object.keys(childEnvironment)) {
    if (key.startsWith("ETHEREAL_")) {
      delete childEnvironment[key];
    }
  }

  const child = spawn(
    process.execPath,
    ["--import", "tsx", "src/worker.ts"],
    {
      cwd: process.cwd(),
      env: childEnvironment,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );

  await new Promise<void>((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error("Restarted simulated worker did not become ready."));
    }, 30_000);

    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      if (
        output.includes(
          "[email-worker] simulated worker is ready with concurrency 4.",
        )
      ) {
        clearTimeout(timeout);
        resolve();
      }
    });
    child.once("error", () => {
      clearTimeout(timeout);
      reject(new Error("Could not start the restarted simulated worker."));
    });
    child.once("exit", () => {
      clearTimeout(timeout);
      reject(new Error("Restarted simulated worker exited before becoming ready."));
    });
  });

  restartedWorkerProcess = child;
  return child;
}

async function stopRestartedWorkerProcess(
  child: ChildProcess,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    restartedWorkerProcess = undefined;
    return;
  }

  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
  });
  child.kill("SIGTERM");

  const result = await Promise.race([
    exited.then(() => "exited" as const),
    delay(5000).then(() => "timeout" as const),
  ]);
  if (result === "timeout") {
    child.kill("SIGKILL");
    await exited;
  }

  restartedWorkerProcess = undefined;
}

async function captureEtherealBaseline(): Promise<void> {
  const senders = await prisma.sender.findMany({
    where: {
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
  assert.deepEqual(
    senders.map((sender) => sender.smtpCredentialRef),
    ["ethereal:primary", "ethereal:secondary"],
  );
  etherealBaseline = senders.map((sender) => ({
    id: sender.id,
    reference: sender.smtpCredentialRef,
    sentJobIds: sender.emailJobs.map((job) => job.id),
  }));
}

async function assertEtherealBaselineUnchanged(): Promise<void> {
  const senders = await prisma.sender.findMany({
    where: {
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

  assert.deepEqual(
    senders.map((sender) => ({
      id: sender.id,
      reference: sender.smtpCredentialRef,
      sentJobIds: sender.emailJobs.map((job) => job.id),
    })),
    etherealBaseline,
    "Existing Ethereal sender records or sent jobs changed during simulation.",
  );
}

async function createSyntheticDataset(
  ownerUserId: string,
  label: string,
  jobCount: number,
  hourlyLimit: number,
  originalStartAt = new Date(),
): Promise<SyntheticDataset> {
  const senderAddress = `phase5-${RUN_ID}-${label}@example.com`;

  const dataset = await prisma.$transaction(async (transaction) => {
    const sender = await transaction.sender.create({
      data: {
        ownerUserId,
        displayName: `Phase 5 simulated ${label}`,
        emailAddress: senderAddress,
        smtpUsername: "simulated-only",
        smtpCredentialRef: `simulated:${RUN_ID}:${label}`,
        hourlyLimit,
        minimumDelaySeconds: 0,
        isActive: true,
      },
      select: { id: true },
    });

    const campaign = await transaction.campaign.create({
      data: {
        ownerUserId,
        senderId: sender.id,
        subject: `Phase 5 synthetic ${label}`,
        body: "Synthetic delivery; no SMTP transport is used.",
        startAt: originalStartAt,
        delayBetweenEmailsSeconds: 0,
        hourlyLimit,
        totalRecipientCount: jobCount,
        status: CampaignStatus.SCHEDULED,
        idempotencyKey: `phase5-${RUN_ID}-${label}`,
      },
      select: { id: true },
    });

    const jobs = Array.from({ length: jobCount }, (_, index) => {
      const emailJobId = `p5_${RUN_ID}_${label}_${String(index + 1).padStart(4, "0")}`;
      const idempotencyKey = createHash("sha256")
        .update(`${RUN_ID}:${label}:${index + 1}`)
        .digest("hex");

      return {
        id: emailJobId,
        ownerUserId,
        campaignId: campaign.id,
        senderId: sender.id,
        recipientEmail: `phase5-${RUN_ID}-${label}-${index + 1}@example.com`,
        subject: `Phase 5 synthetic ${label}`,
        body: "Synthetic delivery; no SMTP transport is used.",
        originalScheduledAt: originalStartAt,
        scheduledAt: new Date(),
        queueJobId: stableQueueJobId(emailJobId),
        idempotencyKey,
        sequenceNumber: index + 1,
        status: EmailJobStatus.SCHEDULED,
      };
    });

    await transaction.emailJob.createMany({ data: jobs });
    await transaction.outboxEvent.createMany({
      data: jobs.map((job) => ({
        eventType: "EMAIL_JOB_SCHEDULED",
        relatedEntityId: job.id,
        payload: { emailJobId: job.id },
      })),
    });

    return {
      label,
      senderId: sender.id,
      campaignIds: [campaign.id],
      jobIds: jobs.map((job) => job.id),
      queueJobIds: jobs.map((job) => job.queueJobId),
    };
  });

  datasets.push(dataset);
  return dataset;
}

async function createProbeJob(
  ownerUserId: string,
  dataset: SyntheticDataset,
  originalStartAt: Date,
): Promise<string> {
  const emailJobId = `p5_${RUN_ID}_rate_probe`;
  const scheduledAt = new Date();
  const probe = await prisma.$transaction(async (transaction) => {
    const campaign = await transaction.campaign.create({
      data: {
        ownerUserId,
        senderId: dataset.senderId,
        subject: `Phase 5 synthetic ${dataset.label} probe`,
        body: "Synthetic restart rate-limit probe.",
        startAt: originalStartAt,
        delayBetweenEmailsSeconds: 0,
        hourlyLimit: RATE_LIMIT,
        totalRecipientCount: 1,
        status: CampaignStatus.SCHEDULED,
        idempotencyKey: `phase5-${RUN_ID}-rate-probe`,
      },
      select: { id: true },
    });

    await transaction.emailJob.create({
      data: {
        id: emailJobId,
        ownerUserId,
        campaignId: campaign.id,
        senderId: dataset.senderId,
        recipientEmail: `phase5-${RUN_ID}-rate-probe@example.com`,
        subject: `Phase 5 synthetic ${dataset.label} probe`,
        body: "Synthetic restart rate-limit probe.",
        originalScheduledAt: originalStartAt,
        scheduledAt,
        queueJobId: stableQueueJobId(emailJobId),
        idempotencyKey: createHash("sha256")
          .update(`${RUN_ID}:rate-probe`)
          .digest("hex"),
        sequenceNumber: 1,
        status: EmailJobStatus.SCHEDULED,
      },
    });
    await transaction.outboxEvent.create({
      data: {
        eventType: "EMAIL_JOB_SCHEDULED",
        relatedEntityId: emailJobId,
        payload: { emailJobId },
      },
    });

    return campaign.id;
  });

  dataset.campaignIds.push(probe);
  dataset.jobIds.push(emailJobId);
  dataset.queueJobIds.push(stableQueueJobId(emailJobId));
  return emailJobId;
}

async function publishDataset(dataset: SyntheticDataset): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    await publishPendingOutboxBatch();
    const remaining = await prisma.outboxEvent.count({
      where: {
        relatedEntityId: { in: dataset.jobIds },
        status: { not: OutboxEventStatus.PROCESSED },
      },
    });
    if (remaining === 0) {
      return;
    }
    await delay(10);
  }

  throw new Error(`Timed out publishing synthetic ${dataset.label} outbox events.`);
}

async function readJobs(dataset: SyntheticDataset) {
  return prisma.emailJob.findMany({
    where: { id: { in: dataset.jobIds } },
    select: {
      id: true,
      status: true,
      sequenceNumber: true,
      attemptCount: true,
      scheduledAt: true,
      deliverySlotAt: true,
      sentAt: true,
      senderId: true,
    },
    orderBy: [{ sequenceNumber: "asc" }, { id: "asc" }],
  });
}

async function waitForJobCondition(
  dataset: SyntheticDataset,
  condition: (jobs: Awaited<ReturnType<typeof readJobs>>) => boolean,
  timeoutMs: number,
): Promise<Awaited<ReturnType<typeof readJobs>>> {
  const deadline = Date.now() + timeoutMs;
  let jobs = await readJobs(dataset);
  while (!condition(jobs) && Date.now() < deadline) {
    await delay(25);
    jobs = await readJobs(dataset);
  }
  return jobs;
}

async function testConcurrentHourlyLimitAndRestart(
  ownerUserId: string,
): Promise<void> {
  const untilWindowBoundary = HOUR_MS - (Date.now() % HOUR_MS);
  if (untilWindowBoundary < 15_000) {
    await delay(untilWindowBoundary + 1000);
  }

  const windowStartMs = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
  const windowEnd = new Date(windowStartMs + HOUR_MS);
  const rateDataset = await createSyntheticDataset(
    ownerUserId,
    "rate",
    RATE_JOB_COUNT,
    RATE_LIMIT,
  );
  await publishDataset(rateDataset);

  let jobs = await waitForJobCondition(
    rateDataset,
    (current) =>
      current.filter((job) => job.status === EmailJobStatus.SENT).length ===
        RATE_LIMIT &&
      current.filter((job) => job.status === EmailJobStatus.DEFERRED).length ===
        RATE_JOB_COUNT - RATE_LIMIT,
    90_000,
  );

  const sent = jobs.filter((job) => job.status === EmailJobStatus.SENT);
  const deferred = jobs.filter((job) => job.status === EmailJobStatus.DEFERRED);
  assert.equal(sent.length, RATE_LIMIT);
  assert.equal(deferred.length, RATE_JOB_COUNT - RATE_LIMIT);
  assert.deepEqual(
    sent.map((job) => job.sequenceNumber),
    [1, 2, 3],
    "Rate-limited processing did not preserve sender sequence ordering.",
  );
  assert.ok(
    sent.every(
      (job) =>
        job.deliverySlotAt &&
        job.deliverySlotAt.getTime() >= windowStartMs &&
        job.deliverySlotAt.getTime() < windowEnd.getTime(),
    ),
  );
  assert.ok(
    deferred.every(
      (job) =>
        job.attemptCount === 0 &&
        job.scheduledAt.getTime() === windowEnd.getTime() &&
        job.deliverySlotAt === null,
    ),
    "Jobs over the hourly limit must remain pending at the next UTC hour.",
  );

  const attempts = await prisma.sendAttempt.findMany({
    where: { emailJobId: { in: sent.map((job) => job.id) } },
    select: { status: true },
  });
  assert.equal(attempts.length, RATE_LIMIT);
  assert.ok(attempts.every((attempt) => attempt.status === SendAttemptStatus.SUCCEEDED));

  const rateStarts = startsBySender.get(rateDataset.senderId) ?? [];
  assert.equal(rateStarts.length, RATE_LIMIT);
  const minimumDelayMs = getSimulatedMinimumDelayMs();
  const orderedStarts = [...rateStarts].sort((a, b) => a.at - b.at);
  for (let index = 1; index < orderedStarts.length; index += 1) {
    assert.ok(
      orderedStarts[index].at - orderedStarts[index - 1].at >= minimumDelayMs,
      "Simulated delivery starts violated the configured minimum delay.",
    );
  }

  const delayedBeforeRestart = await emailQueue.getJobCounts("delayed");
  assert.equal(delayedBeforeRestart.delayed, deferred.length);
  for (const job of deferred) {
    const queued = await emailQueue.getJob(stableQueueJobId(job.id));
    assert.ok(queued);
    assert.equal(await queued.getState(), "delayed");
  }

  await stopWorkers();
  const restartedWorker = await startRestartedWorkerProcess();
  await delay(100);

  jobs = await readJobs(rateDataset);
  assert.equal(
    jobs.filter((job) => job.status === EmailJobStatus.SENT).length,
    RATE_LIMIT,
    "Restart changed already reserved/sent rate slots.",
  );
  assert.equal(
    jobs.filter((job) => job.status === EmailJobStatus.DEFERRED).length,
    deferred.length,
    "Restart dropped or failed deferred jobs.",
  );
  const delayedAfterRestart = await emailQueue.getJobCounts("delayed");
  assert.equal(delayedAfterRestart.delayed, deferred.length);

  const probeId = await createProbeJob(
    ownerUserId,
    rateDataset,
    new Date(windowStartMs - HOUR_MS),
  );
  await publishDataset(rateDataset);
  const probeDeadline = Date.now() + 15_000;
  let probe = await prisma.emailJob.findUnique({
    where: { id: probeId },
    select: { status: true, scheduledAt: true, attemptCount: true },
  });
  while (
    probe?.status !== EmailJobStatus.DEFERRED &&
    Date.now() < probeDeadline
  ) {
    await delay(25);
    probe = await prisma.emailJob.findUnique({
      where: { id: probeId },
      select: { status: true, scheduledAt: true, attemptCount: true },
    });
  }

  assert.equal(probe?.status, EmailJobStatus.DEFERRED);
  assert.equal(probe?.scheduledAt.getTime(), windowEnd.getTime());
  assert.equal(probe?.attemptCount, 0);
  assert.equal(
    await prisma.sendAttempt.count({ where: { emailJobId: probeId } }),
    0,
    "Rate-limited rescheduling must not create a failed attempt.",
  );
  const probeQueueJob = await emailQueue.getJob(stableQueueJobId(probeId));
  assert.ok(probeQueueJob);
  assert.equal(await probeQueueJob.getState(), "delayed");

  console.info(
    `Rate-limit/restart verification passed: ${RATE_LIMIT} sends, ${deferred.length} preserved for the next UTC hour, minimum delay ${minimumDelayMs} ms.`,
  );

  await stopRestartedWorkerProcess(restartedWorker);
  await startWorkers();
}

async function testSyntheticLoad(ownerUserId: string): Promise<void> {
  const loadDataset = await createSyntheticDataset(
    ownerUserId,
    "load",
    LOAD_JOB_COUNT,
    LOAD_JOB_COUNT,
  );
  startsBySender.delete(loadDataset.senderId);
  currentDeliveries = 0;
  maximumConcurrentDeliveries = 0;
  await publishDataset(loadDataset);

  const jobs = await waitForJobCondition(
    loadDataset,
    (current) =>
      current.length === LOAD_JOB_COUNT &&
      current.every((job) => job.status === EmailJobStatus.SENT),
    180_000,
  );

  assert.equal(jobs.length, LOAD_JOB_COUNT);
  assert.ok(jobs.every((job) => job.deliverySlotAt && job.sentAt));
  assert.ok(
    jobs.every(
      (job) =>
        job.deliverySlotAt!.getTime() >= job.sentAt!.getTime() - 60_000,
    ),
  );
  assert.ok(
    maximumConcurrentDeliveries > 1,
    "Configured simulated concurrency did not produce concurrent deliveries.",
  );
  assert.ok(
    maximumConcurrentDeliveries <= SIMULATED_WORKERS * getWorkerConcurrency(),
    "Observed delivery concurrency exceeded the configured worker capacity.",
  );

  const starts = startsBySender.get(loadDataset.senderId) ?? [];
  assert.equal(starts.length, LOAD_JOB_COUNT);
  const orderedStarts = [...starts].sort((a, b) => a.at - b.at);
  const minimumDelayMs = getSimulatedMinimumDelayMs();
  for (let index = 1; index < orderedStarts.length; index += 1) {
    assert.ok(
      orderedStarts[index].at - orderedStarts[index - 1].at >= minimumDelayMs,
      "Synthetic delivery starts violated the configured minimum delay.",
    );
  }

  const attempts = await prisma.sendAttempt.count({
    where: {
      emailJobId: { in: loadDataset.jobIds },
      status: SendAttemptStatus.SUCCEEDED,
    },
  });
  assert.equal(attempts, LOAD_JOB_COUNT);

  const slotCountsByWindow = new Map<number, number>();
  for (const job of jobs) {
    assert.ok(job.deliverySlotAt);
    const window = Math.floor(job.deliverySlotAt.getTime() / HOUR_MS);
    slotCountsByWindow.set(window, (slotCountsByWindow.get(window) ?? 0) + 1);
  }
  assert.ok(
    [...slotCountsByWindow.values()].every((count) => count <= LOAD_JOB_COUNT),
  );

  console.info(
    `Load verification passed: ${LOAD_JOB_COUNT} synthetic jobs; configured worker concurrency ${getWorkerConcurrency()} x ${SIMULATED_WORKERS}; observed peak ${maximumConcurrentDeliveries}; minimum start interval ${minimumDelayMs} ms.`,
  );
}

async function cleanupSyntheticData(): Promise<void> {
  for (const dataset of datasets) {
    for (let offset = 0; offset < dataset.queueJobIds.length; offset += 40) {
      const batch = dataset.queueJobIds.slice(offset, offset + 40);
      await Promise.all(
        batch.map(async (queueJobId) => {
          const queued = await emailQueue.getJob(queueJobId);
          if (queued) {
            await queued.remove();
          }
        }),
      );
    }
  }

  for (const dataset of datasets) {
    await prisma.$transaction(async (transaction) => {
      await transaction.outboxEvent.deleteMany({
        where: { relatedEntityId: { in: dataset.jobIds } },
      });
      await transaction.sendAttempt.deleteMany({
        where: { emailJobId: { in: dataset.jobIds } },
      });
      await transaction.emailJob.deleteMany({
        where: { id: { in: dataset.jobIds } },
      });
      await transaction.campaign.deleteMany({
        where: { id: { in: dataset.campaignIds } },
      });
      await transaction.sender.deleteMany({
        where: { id: dataset.senderId },
      });
    });
  }

  for (const dataset of datasets) {
    for (let offset = 0; offset < dataset.jobIds.length; offset += 40) {
      await Promise.all(
        dataset.jobIds
          .slice(offset, offset + 40)
          .map((jobId) => deleteEmailSearchDocument(jobId)),
      );
    }
  }
}

async function runPhase5Verification(): Promise<void> {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.LOCAL_TEST_API_ENABLED !== "true"
  ) {
    throw new Error(
      "Phase 5 verification requires the development-only local test API to be enabled.",
    );
  }

  process.env.EMAIL_DELIVERY_MODE = "ethereal";
  process.env.EMAIL_WORKER_CONCURRENCY = "2";
  assert.throws(
    () => getWorkerConcurrency(),
    /EMAIL_WORKER_CONCURRENCY/,
    "Ethereal delivery must reject concurrency above one.",
  );
  assert.ok(getLocalBatchLimit() <= 5);
  console.info("Ethereal concurrency and local batch safety guards passed.");

  configureSimulatedVerification();
  assert.equal(getWorkerConcurrency(), 4);
  assert.equal(getSimulatedMinimumDelayMs(), 5);
  await connectDatabase();
  await connectRedis(redisConnection);

  const pendingOutbox = await prisma.outboxEvent.count({
    where: { status: OutboxEventStatus.PENDING, eventType: "EMAIL_JOB_SCHEDULED" },
  });
  const queueCounts = await emailQueue.getJobCounts(
    "waiting",
    "active",
    "delayed",
    "prioritized",
  );
  assert.equal(pendingOutbox, 0, "Refusing to mix this run with pending outbox jobs.");
  assert.equal(
    Object.values(queueCounts).reduce((sum, count) => sum + count, 0),
    0,
    "Refusing to mix this run with existing active or pending queue jobs.",
  );

  await captureEtherealBaseline();
  const owner = await prisma.user.findUnique({
    where: { googleAccountId: LOCAL_TEST_GOOGLE_ACCOUNT_ID },
    select: { id: true },
  });
  assert.ok(owner, "Run npm run seed:local before Phase 5 verification.");

  await startWorkers();
  try {
    await testConcurrentHourlyLimitAndRestart(owner.id);
    await testSyntheticLoad(owner.id);
    await assertEtherealBaselineUnchanged();
  } finally {
    await stopWorkers();
  }

  console.info(
    "Phase 5 verification passed. Synthetic jobs used simulated delivery only; Ethereal records were unchanged.",
  );
}

let verificationError: unknown;

runPhase5Verification()
  .catch((error: unknown) => {
    verificationError = error;
    console.error(`Phase 5 verification failed: ${errorMessage(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await stopWorkers();
      if (restartedWorkerProcess) {
        await stopRestartedWorkerProcess(restartedWorkerProcess);
      }
      await cleanupSyntheticData();
    } catch (error) {
      console.error(`Phase 5 cleanup failed: ${errorMessage(error)}`);
      verificationError ??= error;
      process.exitCode = 1;
    }

    for (const close of [
      () => emailQueue.close(),
      closeRedisConnections,
      disconnectDatabase,
    ]) {
      try {
        await close();
      } catch (error) {
        console.error(`Phase 5 connection cleanup failed: ${errorMessage(error)}`);
        verificationError ??= error;
        process.exitCode = 1;
      }
    }
  });
