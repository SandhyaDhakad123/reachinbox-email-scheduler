import "dotenv/config";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import {
  CampaignStatus,
  EmailJobStatus,
  OutboxEventStatus,
  SendAttemptStatus,
} from "../generated/prisma/enums";
import { errorMessage } from "../utils/safe-error";

const RUN_ID = randomUUID().replaceAll("-", "").slice(0, 20);
const REDIS_PERSISTENCE_KEY = `phase6:${RUN_ID}:persistence`;
const HOUR_MS = 60 * 60 * 1000;

interface Fixture {
  label: string;
  campaignId: string;
  jobId: string;
  outboxId: string;
  queueJobId: string;
  scheduledAt: Date;
}

interface ChildHarness {
  child: ChildProcess;
  stdout: string;
  stderr: string;
}

interface Dependencies {
  prisma: (typeof import("../config/prisma"))["prisma"];
  connectDatabase: (typeof import("../config/prisma"))["connectDatabase"];
  disconnectDatabase: (typeof import("../config/prisma"))["disconnectDatabase"];
  redisConnection: (typeof import("../config/redis"))["redisConnection"];
  connectRedis: (typeof import("../config/redis"))["connectRedis"];
  emailQueue: (typeof import("../queues/email.queue"))["emailQueue"];
  stableQueueJobId: (typeof import("../queues/email.queue"))["stableQueueJobId"];
}

const fixtures: Fixture[] = [];
const children: ChildHarness[] = [];
const schedulingCampaigns: string[] = [];
let syntheticOwnerId: string | undefined;
let syntheticSenderId: string | undefined;
let etherealBaseline: Array<{ id: string; sentJobIds: string[] }> = [];
let dependencies: Dependencies | undefined;

function configureSimulatedEnvironment(): void {
  process.env.EMAIL_DELIVERY_MODE = "simulated";
  process.env.EMAIL_WORKER_CONCURRENCY = "1";
  process.env.SIMULATED_MIN_SEND_DELAY_MS = "5";
  process.env.SIMULATED_DELIVERY_LATENCY_MS = "25";
  process.env.OUTBOX_POLL_INTERVAL_MS = "10";

  for (const name of Object.keys(process.env)) {
    if (name.startsWith("ETHEREAL_")) {
      delete process.env[name];
    }
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

async function loadDependencies(): Promise<Dependencies> {
  const [database, redis, queue] = await Promise.all([
    import("../config/prisma.js"),
    import("../config/redis.js"),
    import("../queues/email.queue.js"),
  ]);
  return {
    prisma: database.prisma,
    connectDatabase: database.connectDatabase,
    disconnectDatabase: database.disconnectDatabase,
    redisConnection: redis.redisConnection,
    connectRedis: redis.connectRedis,
    emailQueue: queue.emailQueue,
    stableQueueJobId: queue.stableQueueJobId,
  };
}

function spawnChild(args: string[]): ChildHarness {
  const childEnvironment: NodeJS.ProcessEnv = {
    ...process.env,
    EMAIL_DELIVERY_MODE: "simulated",
    EMAIL_WORKER_CONCURRENCY: "1",
    SIMULATED_MIN_SEND_DELAY_MS: "5",
    SIMULATED_DELIVERY_LATENCY_MS: "25",
    OUTBOX_POLL_INTERVAL_MS: "10",
    DOTENV_CONFIG_PATH: ".env.phase6-simulated-not-used",
  };
  for (const name of Object.keys(childEnvironment)) {
    if (name.startsWith("ETHEREAL_")) {
      delete childEnvironment[name];
    }
  }

  const child = spawn(
    process.execPath,
    ["--import", "tsx", "src/scripts/phase6-child.ts", ...args],
    {
      cwd: process.cwd(),
      env: childEnvironment,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  const harness: ChildHarness = { child, stdout: "", stderr: "" };
  child.stdout?.on("data", (chunk: Buffer) => {
    harness.stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    harness.stderr += chunk.toString();
  });
  children.push(harness);
  return harness;
}

async function waitForOutput(
  harness: ChildHarness,
  expected: string,
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (harness.stdout.includes(expected)) {
      return;
    }
    if (harness.child.exitCode !== null || harness.child.signalCode !== null) {
      throw new Error(
        `Phase 6 child exited before ${expected}. ${errorMessage(
          new Error(harness.stderr),
        )}`,
      );
    }
    await delay(20);
  }

  throw new Error(
    `Timed out waiting for ${expected}. Child output: ${errorMessage(
      new Error(`${harness.stdout}\n${harness.stderr}`),
    )}`,
  );
}

async function waitForChildExit(
  harness: ChildHarness,
  timeoutMs = 5_000,
): Promise<void> {
  if (harness.child.exitCode !== null || harness.child.signalCode !== null) {
    return;
  }

  const exited = new Promise<void>((resolveExit) => {
    harness.child.once("exit", () => resolveExit());
  });
  const result = await Promise.race([
    exited.then(() => "exited" as const),
    delay(timeoutMs).then(() => "timeout" as const),
  ]);
  if (result === "timeout") {
    throw new Error("Phase 6 child did not exit after its shutdown request.");
  }
}

async function stopChild(harness: ChildHarness): Promise<void> {
  if (harness.child.exitCode === null && harness.child.signalCode === null) {
    harness.child.stdin?.write("stop\n");
    try {
      await waitForChildExit(harness);
    } catch {
      harness.child.kill();
      await waitForChildExit(harness);
      throw new Error("Phase 6 child required forced cleanup.");
    }
  }
  removeChild(harness);
}

async function killChild(harness: ChildHarness): Promise<void> {
  if (harness.child.exitCode === null && harness.child.signalCode === null) {
    harness.child.kill();
    await waitForChildExit(harness);
  }
  removeChild(harness);
}

function removeChild(harness: ChildHarness): void {
  const index = children.indexOf(harness);
  if (index >= 0) {
    children.splice(index, 1);
  }
}

async function startWorker(
  action: "normal" | "recover",
  targetJobId?: string,
): Promise<ChildHarness> {
  const harness = spawnChild([
    "worker",
    action,
    ...(targetJobId ? [targetJobId] : []),
  ]);
  await waitForOutput(harness, "PHASE6_WORKER_READY");
  if (action === "recover") {
    assert.ok(targetJobId);
    await waitForOutput(harness, `PHASE6_RECONCILED:${targetJobId}`);
    await waitForChildExit(harness);
    removeChild(harness);
  }
  return harness;
}

async function startPublisher(outboxIds: string[]): Promise<void> {
  const harness = spawnChild(["publisher", ...outboxIds]);
  try {
    await waitForOutput(harness, "PHASE6_OUTBOX_PROCESSED");
    await waitForChildExit(harness);
    const recovered = harness.stdout.match(/PHASE6_RECOVERED_OUTBOX:(\d+)/);
    assert.ok(recovered, "Restarted publisher did not report outbox recovery.");
  } catch (error) {
    await killChild(harness);
    throw error;
  } finally {
    removeChild(harness);
  }
}

async function captureEtherealBaseline(
  prisma: Dependencies["prisma"],
): Promise<void> {
  const senders = await prisma.sender.findMany({
    where: {
      smtpCredentialRef: { in: ["ethereal:primary", "ethereal:secondary"] },
    },
    select: {
      id: true,
      emailJobs: {
        where: { status: EmailJobStatus.SENT },
        select: { id: true },
        orderBy: { id: "asc" },
      },
    },
    orderBy: { smtpCredentialRef: "asc" },
  });
  assert.equal(senders.length, 2, "Both Ethereal sender records must exist.");
  etherealBaseline = senders.map((sender) => ({
    id: sender.id,
    sentJobIds: sender.emailJobs.map((job) => job.id),
  }));
}

async function assertEtherealBaselineUnchanged(
  prisma: Dependencies["prisma"],
): Promise<void> {
  const current = await prisma.sender.findMany({
    where: {
      smtpCredentialRef: { in: ["ethereal:primary", "ethereal:secondary"] },
    },
    select: {
      id: true,
      emailJobs: {
        where: { status: EmailJobStatus.SENT },
        select: { id: true },
        orderBy: { id: "asc" },
      },
    },
    orderBy: { smtpCredentialRef: "asc" },
  });
  assert.deepEqual(
    current.map((sender) => ({
      id: sender.id,
      sentJobIds: sender.emailJobs.map((job) => job.id),
    })),
    etherealBaseline,
    "Existing Ethereal sender records or sent jobs changed during Phase 6.",
  );
}

async function createSyntheticOwnerAndSender(
  prisma: Dependencies["prisma"],
): Promise<void> {
  const user = await prisma.user.create({
    data: {
      googleAccountId: `phase6-${RUN_ID}`,
      email: `phase6-${RUN_ID}@example.com`,
      name: "Phase 6 Synthetic Owner",
    },
    select: { id: true },
  });
  syntheticOwnerId = user.id;

  const sender = await prisma.sender.create({
    data: {
      ownerUserId: user.id,
      displayName: "Phase 6 Simulated Sender",
      emailAddress: `phase6-sender-${RUN_ID}@example.com`,
      smtpUsername: "simulated-only",
      smtpCredentialRef: `simulated:phase6:${RUN_ID}`,
      hourlyLimit: 10,
      minimumDelaySeconds: 0,
    },
    select: { id: true },
  });
  syntheticSenderId = sender.id;
}

async function createFixture(
  prisma: Dependencies["prisma"],
  stableQueueJobId: Dependencies["stableQueueJobId"],
  label: string,
  scheduledAt: Date,
  outboxStatus: OutboxEventStatus,
  processingStartedAt?: Date,
): Promise<Fixture> {
  assert.ok(syntheticOwnerId && syntheticSenderId);
  const jobId = `p6_${RUN_ID}_${label}`;
  const fixture = await prisma.$transaction(async (transaction) => {
    const campaign = await transaction.campaign.create({
      data: {
        ownerUserId: syntheticOwnerId!,
        senderId: syntheticSenderId!,
        subject: `Phase 6 synthetic ${label}`,
        body: "Synthetic recovery test; no SMTP transport is used.",
        startAt: scheduledAt,
        delayBetweenEmailsSeconds: 0,
        hourlyLimit: 10,
        totalRecipientCount: 1,
        status: CampaignStatus.SCHEDULED,
        idempotencyKey: `phase6-${RUN_ID}-${label}`,
      },
      select: { id: true },
    });

    await transaction.emailJob.create({
      data: {
        id: jobId,
        ownerUserId: syntheticOwnerId!,
        campaignId: campaign.id,
        senderId: syntheticSenderId!,
        recipientEmail: `${label}-${RUN_ID}@example.com`,
        subject: `Phase 6 synthetic ${label}`,
        body: "Synthetic recovery test; no SMTP transport is used.",
        originalScheduledAt: scheduledAt,
        scheduledAt,
        queueJobId: stableQueueJobId(jobId),
        idempotencyKey: createHash("sha256")
          .update(`${RUN_ID}:${label}`)
          .digest("hex"),
        sequenceNumber: 1,
        status: EmailJobStatus.SCHEDULED,
      },
    });

    const outboxEvent = await transaction.outboxEvent.create({
      data: {
        eventType: "EMAIL_JOB_SCHEDULED",
        relatedEntityId: jobId,
        payload: { emailJobId: jobId },
        status: outboxStatus,
        processingStartedAt:
          outboxStatus === OutboxEventStatus.PROCESSING
            ? processingStartedAt ?? new Date()
            : null,
      },
      select: { id: true },
    });

    return {
      label,
      campaignId: campaign.id,
      jobId,
      outboxId: outboxEvent.id,
      queueJobId: stableQueueJobId(jobId),
      scheduledAt,
    };
  });

  fixtures.push(fixture);
  return fixture;
}

async function waitForJobStatus(
  prisma: Dependencies["prisma"],
  jobId: string,
  statuses: EmailJobStatus[],
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = await prisma.emailJob.findUnique({
      where: { id: jobId },
      include: { sendAttempts: true },
    });
    if (job && statuses.includes(job.status)) {
      return;
    }
    await delay(25);
  }

  throw new Error(`Synthetic job ${jobId} did not reach its expected state.`);
}

async function runIdempotencyVerification(
  prisma: Dependencies["prisma"],
): Promise<void> {
  const [
    { scheduleTestEmails },
    { HttpError },
    { LOCAL_TEST_GOOGLE_ACCOUNT_ID },
  ] = await Promise.all([
    import("../services/scheduling.service.js"),
    import("../services/http-error.js"),
    import("../config/runtime.js"),
  ]);

  const sender = await prisma.sender.findFirst({
    where: {
      owner: { googleAccountId: LOCAL_TEST_GOOGLE_ACCOUNT_ID },
      isActive: true,
      smtpCredentialRef: { in: ["ethereal:primary", "ethereal:secondary"] },
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  assert.ok(sender, "Seeded Ethereal senders are required for request idempotency.");

  const request = {
    senderId: sender.id,
    subject: "Phase 6 idempotency verification",
    body: "Future-dated local record; no delivery is started.",
    recipients: [`phase6-idempotency-${RUN_ID}@example.com`],
    startAt: new Date(Date.now() + 24 * HOUR_MS).toISOString(),
    delayBetweenEmailsSeconds: 10,
    hourlyLimit: 1,
    idempotencyKey: `phase6-${RUN_ID}`,
  };

  const first = await scheduleTestEmails(request);
  schedulingCampaigns.push(first.campaignId);
  const duplicate = await scheduleTestEmails(request);
  assert.equal(duplicate.campaignId, first.campaignId);
  assert.equal(duplicate.schedulingStatus, "already_scheduled");
  assert.equal(duplicate.scheduledJobs, 1);

  let conflict: unknown;
  try {
    await scheduleTestEmails({ ...request, subject: "Conflicting Phase 6 request" });
  } catch (error) {
    conflict = error;
  }
  if (!(conflict instanceof HttpError)) {
    throw new Error("Conflicting idempotency key was not rejected.");
  }
  assert.equal(conflict.statusCode, 409);

  const persistedCount = await prisma.campaign.count({
    where: {
      id: first.campaignId,
      idempotencyKey: request.idempotencyKey,
      emailJobs: { some: {} },
    },
  });
  assert.equal(persistedCount, 1);
  const jobCount = await prisma.emailJob.count({
    where: { campaignId: first.campaignId },
  });
  assert.equal(jobCount, 1);
  console.info("Request idempotency passed: duplicate returned the original campaign; conflicting reuse returned HTTP 409.");
}

async function waitForDockerHealth(container: string): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const result = spawnSync(
      "docker",
      ["inspect", "--format", "{{.State.Health.Status}}", container],
      { cwd: resolve(process.cwd(), ".."), encoding: "utf8", timeout: 10_000 },
    );
    if (result.status === 0 && result.stdout.trim() === "healthy") {
      return;
    }
    await delay(1000);
  }

  throw new Error(`${container} did not become healthy after its restart.`);
}

async function restartPersistentServices(): Promise<void> {
  const root = resolve(process.cwd(), "..");
  const result = spawnSync(
    "docker",
    ["compose", "restart", "postgres", "redis"],
    { cwd: root, encoding: "utf8", timeout: 120_000, windowsHide: true },
  );
  if (result.error || result.status !== 0) {
    throw new Error("Non-destructive PostgreSQL/Redis restart failed.");
  }

  await Promise.all([
    waitForDockerHealth("reachinbox-postgres"),
    waitForDockerHealth("reachinbox-redis"),
  ]);
  console.info("PostgreSQL and Redis restarted without removing containers or volumes.");
}

async function removeTestData(): Promise<void> {
  if (!dependencies) {
    return;
  }
  const { prisma, emailQueue, redisConnection, stableQueueJobId } = dependencies;
  const allJobIds = [
    ...fixtures.map((fixture) => fixture.jobId),
    ...(await Promise.all(
      schedulingCampaigns.map(async (campaignId) => {
        const jobs = await prisma.emailJob.findMany({
          where: { campaignId },
          select: { id: true },
        });
        return jobs.map((job) => job.id);
      }),
    )).flat(),
  ];

  for (const jobId of allJobIds) {
    const queueJob = await emailQueue.getJob(stableQueueJobId(jobId));
    if (queueJob) {
      let state = await queueJob.getState();
      if (state === "active") {
        throw new Error("Refusing to delete an active Phase 6 queue job.");
      }
      await queueJob.remove();
    }
  }

  await redisConnection.del(REDIS_PERSISTENCE_KEY);
  await prisma.$transaction(async (transaction) => {
    if (allJobIds.length > 0) {
      await transaction.outboxEvent.deleteMany({
        where: { relatedEntityId: { in: allJobIds } },
      });
      await transaction.sendAttempt.deleteMany({
        where: { emailJobId: { in: allJobIds } },
      });
      await transaction.emailJob.deleteMany({
        where: { id: { in: allJobIds } },
      });
    }

    if (schedulingCampaigns.length > 0) {
      await transaction.campaign.deleteMany({
        where: { id: { in: schedulingCampaigns } },
      });
    }
    await transaction.campaign.deleteMany({
      where: { id: { in: fixtures.map((fixture) => fixture.campaignId) } },
    });
    if (syntheticSenderId) {
      await transaction.sender.deleteMany({ where: { id: syntheticSenderId } });
    }
    if (syntheticOwnerId) {
      await transaction.user.deleteMany({ where: { id: syntheticOwnerId } });
    }
  });

  const { deleteEmailSearchDocument } = await import(
    "../services/email-search.service.js"
  );
  await Promise.all(allJobIds.map((jobId) => deleteEmailSearchDocument(jobId)));
}

async function assertNoUnrelatedWork(
  prisma: Dependencies["prisma"],
  emailQueue: Dependencies["emailQueue"],
): Promise<void> {
  const activeOutbox = await prisma.outboxEvent.count({
    where: {
      eventType: "EMAIL_JOB_SCHEDULED",
      status: {
        in: [OutboxEventStatus.PENDING, OutboxEventStatus.PROCESSING],
      },
    },
  });
  const queueCounts = await emailQueue.getJobCounts(
    "waiting",
    "active",
    "delayed",
    "prioritized",
  );
  assert.equal(activeOutbox, 0, "Refusing to mix this run with existing pending or processing outbox events.");
  assert.equal(
    Object.values(queueCounts).reduce((total, count) => total + count, 0),
    0,
    "Refusing to mix this run with existing pending email queue jobs.",
  );
}

async function verifyPhase6(): Promise<void> {
  configureSimulatedEnvironment();
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.LOCAL_TEST_API_ENABLED !== "true"
  ) {
    throw new Error("Phase 6 verification requires the development local-test configuration.");
  }

  dependencies = await loadDependencies();
  const {
    prisma,
    connectDatabase,
    disconnectDatabase,
    redisConnection,
    connectRedis,
    emailQueue,
    stableQueueJobId,
  } = dependencies;

  await connectDatabase();
  await connectRedis(redisConnection);
  await assertNoUnrelatedWork(prisma, emailQueue);
  await captureEtherealBaseline(prisma);
  await createSyntheticOwnerAndSender(prisma);

  const futureA = await createFixture(
    prisma,
    stableQueueJobId,
    "future-a",
    new Date(Date.now() + 30 * 60_000),
    OutboxEventStatus.PROCESSING,
    new Date(Date.now() - 2 * 60_000),
  );
  const futureB = await createFixture(
    prisma,
    stableQueueJobId,
    "future-b",
    new Date(Date.now() + 35 * 60_000),
    OutboxEventStatus.PROCESSING,
    new Date(),
  );

  const publisher = spawnChild(["publisher", futureA.outboxId]);
  await waitForOutput(publisher, "PHASE6_OUTBOX_PROCESSED");
  await waitForChildExit(publisher);
  removeChild(publisher);
  const recoveredCount = Number(
    publisher.stdout.match(/PHASE6_RECOVERED_OUTBOX:(\d+)/)?.[1],
  );
  assert.equal(recoveredCount, 1);
  const futureAQueueJob = await emailQueue.getJob(futureA.queueJobId);
  assert.ok(futureAQueueJob);
  assert.equal(await futureAQueueJob.getState(), "delayed");
  console.info("Restarted outbox publisher recovered one stale event and queued its future job.");

  const stoppedWorker = await startWorker("normal");
  await stopChild(stoppedWorker);
  assert.equal(await futureAQueueJob.getState(), "delayed");

  const completed = await createFixture(
    prisma,
    stableQueueJobId,
    "completed",
    new Date(Date.now() - 1000),
    OutboxEventStatus.PENDING,
  );
  await (await import("../services/outbox.service.js")).publishPendingOutboxBatch();
  const firstDeliveryWorker = await startWorker("normal");
  try {
    await waitForJobStatus(prisma, completed.jobId, [EmailJobStatus.SENT]);
    await waitForOutput(
      firstDeliveryWorker,
      `PHASE6_DELIVERY_FINISHED:${completed.jobId}`,
    );
  } finally {
    await stopChild(firstDeliveryWorker);
  }
  const completedBeforeRestart = await prisma.emailJob.findUniqueOrThrow({
    where: { id: completed.jobId },
    include: { sendAttempts: true },
  });
  assert.equal(completedBeforeRestart.attemptCount, 1);
  assert.equal(completedBeforeRestart.sendAttempts.length, 1);
  assert.equal(completedBeforeRestart.sendAttempts[0]?.status, SendAttemptStatus.SUCCEEDED);

  const completedRestartWorker = await startWorker("normal");
  await delay(1500);
  await stopChild(completedRestartWorker);
  assert.equal(
    await prisma.sendAttempt.count({ where: { emailJobId: completed.jobId } }),
    1,
    "Completed simulated job was processed again after worker restart.",
  );
  assert.equal(
    await (await emailQueue.getJob(completed.queueJobId))?.getState(),
    "completed",
  );
  console.info("Completed simulated job remained completed with one SendAttempt after worker restart.");

  const interrupted = await createFixture(
    prisma,
    stableQueueJobId,
    "interrupted",
    new Date(Date.now() - 1000),
    OutboxEventStatus.PENDING,
  );
  await (await import("../services/outbox.service.js")).publishPendingOutboxBatch();
  const processingBeforeCrash = new Date();
  await prisma.$transaction(async (transaction) => {
    const claimed = await transaction.emailJob.updateMany({
      where: {
        id: interrupted.jobId,
        status: EmailJobStatus.SCHEDULED,
        attemptCount: 0,
      },
      data: {
        status: EmailJobStatus.PROCESSING,
        attemptCount: 1,
        deliverySlotAt: processingBeforeCrash,
      },
    });
    assert.equal(claimed.count, 1);
    await transaction.sendAttempt.create({
      data: {
        emailJobId: interrupted.jobId,
        attemptNumber: 1,
        status: SendAttemptStatus.PROCESSING,
        startedAt: processingBeforeCrash,
      },
    });
  });

  const recoveryWorker = await startWorker("recover", interrupted.jobId);
  const reconciled = await prisma.emailJob.findUniqueOrThrow({
    where: { id: interrupted.jobId },
    include: { sendAttempts: true },
  });
  assert.equal(reconciled.attemptCount, 1);
  assert.ok(reconciled.deliverySlotAt);
  assert.equal(reconciled.sendAttempts.length, 1);
  assert.equal(
    reconciled.sendAttempts[0]?.status,
    SendAttemptStatus.RECONCILIATION_REQUIRED,
  );
  assert.equal(
    recoveryWorker.stdout.includes(
      `PHASE6_DELIVERY_STARTED:${interrupted.jobId}`,
    ),
    false,
    "Interrupted ambiguous simulated delivery was automatically retried.",
  );
  console.info("Persisted interrupted simulated job was reconciled by a fresh worker; no delivery was retried.");

  const persistenceToken = `phase6-${RUN_ID}`;
  await redisConnection.set(REDIS_PERSISTENCE_KEY, persistenceToken);
  const appendOnly = await redisConnection.config("GET", "appendonly");
  assert.equal(appendOnly[1]?.toLowerCase(), "yes");
  await delay(1200);

  const persistedScheduledAt = new Map(
    [futureA, futureB].map((fixture) => [
      fixture.jobId,
      fixture.scheduledAt.toISOString(),
    ]),
  );
  await disconnectDatabase();
  await restartPersistentServices();
  await connectDatabase();
  await connectRedis(redisConnection);
  assert.equal(await redisConnection.get(REDIS_PERSISTENCE_KEY), persistenceToken);

  for (const fixture of [futureA, futureB]) {
    const job = await prisma.emailJob.findUniqueOrThrow({
      where: { id: fixture.jobId },
    });
    assert.equal(job.status, EmailJobStatus.SCHEDULED);
    assert.equal(job.scheduledAt.toISOString(), persistedScheduledAt.get(fixture.jobId));
    assert.equal(job.attemptCount, 0);
    assert.equal(job.deliverySlotAt, null);
  }
  assert.equal(
    await prisma.outboxEvent.findUniqueOrThrow({ where: { id: futureB.outboxId } }).then(
      (event) => event.status,
    ),
    OutboxEventStatus.PROCESSING,
  );
  assert.equal(await futureAQueueJob.getState(), "delayed");

  const completedAfterRestart = await prisma.emailJob.findUniqueOrThrow({
    where: { id: completed.jobId },
    include: { sendAttempts: true },
  });
  assert.equal(completedAfterRestart.status, EmailJobStatus.SENT);
  assert.equal(completedAfterRestart.attemptCount, 1);
  assert.equal(completedAfterRestart.sentAt?.toISOString(), completedBeforeRestart.sentAt?.toISOString());
  assert.equal(completedAfterRestart.deliverySlotAt?.toISOString(), completedBeforeRestart.deliverySlotAt?.toISOString());
  assert.equal(completedAfterRestart.sendAttempts.length, 1);

  const interruptedAfterRestart = await prisma.emailJob.findUniqueOrThrow({
    where: { id: interrupted.jobId },
    include: { sendAttempts: true },
  });
  assert.equal(interruptedAfterRestart.status, EmailJobStatus.RECONCILIATION_REQUIRED);
  assert.equal(interruptedAfterRestart.attemptCount, 1);
  assert.equal(
    interruptedAfterRestart.deliverySlotAt?.toISOString(),
    processingBeforeCrash.toISOString(),
  );
  assert.equal(interruptedAfterRestart.sendAttempts.length, 1);

  const reservationRows = await prisma.emailJob.findMany({
    where: {
      senderId: syntheticSenderId,
      deliverySlotAt: { not: null },
      status: {
        in: [
          EmailJobStatus.SENT,
          EmailJobStatus.RECONCILIATION_REQUIRED,
          EmailJobStatus.PROCESSING,
        ],
      },
    },
    select: { deliverySlotAt: true },
  });
  assert.equal(reservationRows.length, 2);
  const reservationCountsByHour = new Map<number, number>();
  for (const reservation of reservationRows) {
    assert.ok(reservation.deliverySlotAt);
    const hour = Math.floor(reservation.deliverySlotAt.getTime() / HOUR_MS);
    reservationCountsByHour.set(hour, (reservationCountsByHour.get(hour) ?? 0) + 1);
  }
  assert.ok([...reservationCountsByHour.values()].every((count) => count <= 10));

  await prisma.outboxEvent.update({
    where: { id: futureB.outboxId },
    data: {
      status: OutboxEventStatus.PENDING,
      processingStartedAt: null,
    },
  });
  await startPublisher([futureB.outboxId]);
  const futureBQueueJob = await emailQueue.getJob(futureB.queueJobId);
  assert.ok(futureBQueueJob);
  assert.equal(await futureBQueueJob.getState(), "delayed");
  assert.equal(
    (await prisma.outboxEvent.findUniqueOrThrow({ where: { id: futureB.outboxId } })).status,
    OutboxEventStatus.PROCESSED,
  );

  const restartedWorker = await startWorker("normal");
  await stopChild(restartedWorker);
  assert.equal(await futureAQueueJob.getState(), "delayed");
  assert.equal(await futureBQueueJob.getState(), "delayed");
  assert.equal(
    await prisma.sendAttempt.count({ where: { emailJobId: completed.jobId } }),
    1,
  );
  assert.equal(
    await prisma.sendAttempt.count({ where: { emailJobId: interrupted.jobId } }),
    1,
  );
  console.info("PostgreSQL rows, Redis AOF marker, delayed BullMQ jobs, timestamps, attempts, and rate reservations survived non-destructive restarts.");

  await runIdempotencyVerification(prisma);
  await assertEtherealBaselineUnchanged(prisma);
  console.info("Both Ethereal senders and their pre-existing sent jobs remained unchanged.");
}

async function main(): Promise<void> {
  let verificationError: unknown;
  try {
    await verifyPhase6();
    console.info("Phase 6 verification passed using simulated delivery only.");
  } catch (error) {
    verificationError = error;
    console.error(`Phase 6 verification failed: ${errorMessage(error)}`);
    process.exitCode = 1;
  } finally {
    for (const child of [...children]) {
      try {
        await killChild(child);
      } catch {
        verificationError ??= new Error("Could not stop a Phase 6 child process.");
        process.exitCode = 1;
      }
    }

    try {
      await removeTestData();
    } catch (error) {
      verificationError ??= error;
      console.error(`Phase 6 cleanup failed: ${errorMessage(error)}`);
      process.exitCode = 1;
    }

    if (dependencies) {
      for (const close of [
        () => dependencies!.emailQueue.close(),
        async () => {
          const { closeRedisConnections } = await import("../config/redis.js");
          await closeRedisConnections();
        },
        () => dependencies!.disconnectDatabase(),
      ]) {
        try {
          await close();
        } catch (error) {
          verificationError ??= error;
          console.error(`Phase 6 connection cleanup failed: ${errorMessage(error)}`);
          process.exitCode = 1;
        }
      }
    }
  }

  if (verificationError) {
    process.exitCode = 1;
  }
}

void main();
