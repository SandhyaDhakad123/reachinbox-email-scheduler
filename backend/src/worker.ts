import "dotenv/config";
import {
  closeRedisConnections,
} from "./config/redis";
import {
  getEmailDeliveryMode,
  getWorkerConcurrency,
} from "./config/runtime";
import {
  connectDatabase,
  disconnectDatabase,
} from "./config/prisma";
import {
  startEmailWorker,
  stopEmailWorker,
} from "./workers/email-worker-runtime";
import { errorMessage } from "./utils/safe-error";

let shutdownStarted = false;

async function closeWorkerDependencies(): Promise<void> {
  const errors: unknown[] = [];

  for (const close of [
    stopEmailWorker,
    closeRedisConnections,
    disconnectDatabase,
  ]) {
    try {
      await close();
    } catch (error) {
      errors.push(error);
    }
  }

  if (errors.length > 0) {
    throw new AggregateError(errors, "Worker dependencies did not all close cleanly.");
  }
}

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shutdownStarted) {
    return;
  }
  shutdownStarted = true;
  console.info(`[email-worker] Received ${signal}; shutting down.`);

  try {
    await closeWorkerDependencies();
    console.info("[email-worker] Worker and database connections closed.");
  } catch (error) {
    console.error(`[email-worker] Shutdown failed: ${errorMessage(error)}`);
    process.exitCode = 1;
  }
}

async function startWorker(): Promise<void> {
  try {
    await connectDatabase();
    await startEmailWorker();
    console.info(
      `[email-worker] ${getEmailDeliveryMode()} worker is ready with concurrency ${getWorkerConcurrency()}.`,
    );
  } catch (error) {
    console.error(`[email-worker] Startup failed: ${errorMessage(error)}`);
    process.exitCode = 1;
    try {
      await closeWorkerDependencies();
    } catch (closeError) {
      console.error(
        `[email-worker] Startup cleanup failed: ${errorMessage(closeError)}`,
      );
    }
  }
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

void startWorker();
