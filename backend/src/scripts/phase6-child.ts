import "dotenv/config";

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

async function closeDependencies(
  close: Array<() => Promise<unknown>>,
): Promise<void> {
  const results = await Promise.allSettled(close.map((dependency) => dependency()));
  const errors = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : [],
  );
  if (errors.length > 0) {
    throw new AggregateError(errors, "Phase 6 child resources did not close cleanly.");
  }
}

async function runPublisher(outboxIds: string[]): Promise<void> {
  const [
    { closeRedisConnections, connectRedis, redisConnection },
    { connectDatabase, disconnectDatabase, prisma },
    { emailQueue },
    { recoverStaleOutboxEvents, startOutboxPublisher, stopOutboxPublisher },
  ] = await Promise.all([
    import("../config/redis.js"),
    import("../config/prisma.js"),
    import("../queues/email.queue.js"),
    import("../services/outbox.service.js"),
  ]);

  try {
    await connectDatabase();
    await connectRedis(redisConnection);

    const recovered = await recoverStaleOutboxEvents();
    process.stdout.write(`PHASE6_RECOVERED_OUTBOX:${recovered}\n`);
    await startOutboxPublisher();

    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const remaining = await prisma.outboxEvent.count({
        where: {
          id: { in: outboxIds },
          status: { not: "PROCESSED" },
        },
      });
      if (remaining === 0) {
        process.stdout.write("PHASE6_OUTBOX_PROCESSED\n");
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    throw new Error("Phase 6 outbox publisher did not process its test events.");
  } finally {
    await closeDependencies([
      stopOutboxPublisher,
      () => emailQueue.close(),
      closeRedisConnections,
      disconnectDatabase,
    ]);
  }
}

async function runWorker(
  action: "normal" | "recover",
  targetJobId?: string,
): Promise<void> {
  const [
    { closeRedisConnections },
    { connectDatabase, disconnectDatabase },
    { emailQueue },
    { createEmailWorker },
  ] = await Promise.all([
    import("../config/redis.js"),
    import("../config/prisma.js"),
    import("../queues/email.queue.js"),
    import("../workers/email.worker.js"),
  ]);

  await connectDatabase();
  const worker = createEmailWorker({
    async send(emailJob, sender) {
      if (
        !sender.smtpCredentialRef.startsWith("simulated:") ||
        !/^[^\s@]+@example\.com$/i.test(emailJob.recipientEmail)
      ) {
        throw new Error("Phase 6 child refused a non-synthetic delivery.");
      }

      process.stdout.write(`PHASE6_DELIVERY_STARTED:${emailJob.id}\n`);
      process.stdout.write(`PHASE6_DELIVERY_FINISHED:${emailJob.id}\n`);
      return {
        messageId: `phase6-simulated-${emailJob.id}`,
        previewUrl: null,
      };
    },
  });
  worker.on("active", (job) => {
    process.stdout.write(`PHASE6_ACTIVE:${job.id}\n`);
  });
  worker.on("stalled", (jobId) => {
    process.stdout.write(`PHASE6_STALLED:${jobId}\n`);
  });
  await worker.waitUntilReady();
  process.stdout.write("PHASE6_WORKER_READY\n");

  let stopping = false;
  const shutdown = async (): Promise<void> => {
    if (stopping) {
      return;
    }
    stopping = true;
    await closeDependencies([
      () => worker.close(),
      () => emailQueue.close(),
      closeRedisConnections,
      disconnectDatabase,
    ]);
  };

  if (action === "recover") {
    if (!targetJobId) {
      throw new Error("Phase 6 recovery worker requires a target job ID.");
    }

    const { prisma } = await import("../config/prisma.js");
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const job = await prisma.emailJob.findUnique({
        where: { id: targetJobId },
        select: { status: true },
      });
      if (job?.status === "RECONCILIATION_REQUIRED") {
        process.stdout.write(`PHASE6_RECONCILED:${targetJobId}\n`);
        await shutdown();
        process.exit(0);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("Phase 6 recovery worker timed out waiting for reconciliation.");
  }

  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    if (chunk.trim() === "stop") {
      process.stdin.destroy();
      void shutdown().then(
        () => process.exit(0),
        () => process.exit(1),
      );
    }
  });
  process.stdin.resume();
}

async function main(): Promise<void> {
  configureSimulatedEnvironment();
  const [mode, ...args] = process.argv.slice(2);

  if (mode === "publisher") {
    await runPublisher(args);
    return;
  }

  if (mode === "worker" && (args[0] === "normal" || args[0] === "recover")) {
    await runWorker(args[0], args[1]);
    return;
  }

  throw new Error("Invalid Phase 6 child-process mode.");
}

void main().catch(async (error: unknown) => {
  const { errorMessage } = await import("../utils/safe-error.js");
  process.stderr.write(`Phase 6 child failed: ${errorMessage(error)}\n`);
  process.exitCode = 1;
});
