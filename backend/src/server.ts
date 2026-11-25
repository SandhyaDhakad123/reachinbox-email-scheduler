import "dotenv/config";
import type { Server } from "node:http";
import app from "./app";
import {
  connectDatabase,
  disconnectDatabase,
} from "./config/prisma";
import {
  closeRedisConnections,
  connectRedis,
  redisConnection,
} from "./config/redis";
import {
  closeElasticsearchClient,
} from "./config/elasticsearch";
import {
  isLocalTestApiEnabled,
  shouldRunEmbeddedEmailWorker,
  getEmailDeliveryMode,
  getWorkerConcurrency,
} from "./config/runtime";
import { emailQueue } from "./queues/email.queue";
import {
  startEmailWorker,
  stopEmailWorker,
} from "./workers/email-worker-runtime";
import {
  ensureEmailSearchIndex,
  verifyElasticsearchConnection,
} from "./services/email-search.service";
import {
  startEmailSearchOutboxPublisher,
  stopEmailSearchOutboxPublisher,
} from "./services/email-search-outbox.service";
import {
  startOutboxPublisher,
  stopOutboxPublisher,
} from "./services/outbox.service";
import {
  startSlackNotificationPublisher,
  stopSlackNotificationPublisher,
} from "./services/slack-notification.service";
import { errorMessage } from "./utils/safe-error";

const port = Number(process.env.PORT) || 4000;
let server: Server | undefined;
let shutdownStarted = false;

async function closeDependencies(): Promise<void> {
  const errors: unknown[] = [];

  for (const close of [
    stopEmailSearchOutboxPublisher,
    stopSlackNotificationPublisher,
    stopOutboxPublisher,
    stopEmailWorker,
    () => emailQueue.close(),
    closeRedisConnections,
    disconnectDatabase,
    closeElasticsearchClient,
  ]) {
    try {
      await close();
    } catch (error) {
      errors.push(error);
    }
  }

  if (errors.length > 0) {
    throw new AggregateError(errors, "Backend dependencies did not all close cleanly.");
  }
}

const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
  if (shutdownStarted) {
    return;
  }

  shutdownStarted = true;
  console.log(`Received ${signal}. Shutting down gracefully...`);

  try {
    const activeServer = server;

    if (activeServer?.listening) {
      await new Promise<void>((resolve, reject) => {
        activeServer.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
    }

    await closeDependencies();
    console.log("Server, queue, Redis, and database connections closed.");
  } catch (error) {
    console.error(`Shutdown error: ${errorMessage(error)}`);
    process.exitCode = 1;
  }
};

const startServer = async (): Promise<void> => {
  try {
    const runEmbeddedWorker = shouldRunEmbeddedEmailWorker();
    await connectDatabase();
    await connectRedis(redisConnection);
    await startOutboxPublisher();
    await startEmailSearchOutboxPublisher();
    await startSlackNotificationPublisher();

    if (runEmbeddedWorker) {
      await startEmailWorker();
      console.info(
        `[email-worker] Embedded ${getEmailDeliveryMode()} worker is ready with concurrency ${getWorkerConcurrency()}.`,
      );
    }

    void verifyElasticsearchConnection()
      .then(() => ensureEmailSearchIndex())
      .then(() => {
        console.info("[elasticsearch] Email search index is ready.");
      })
      .catch((error: unknown) => {
        console.warn(
          `[elasticsearch] Search synchronization will retry: ${errorMessage(error)}`,
        );
      });

    const onListening = () => {
      console.log(`ReachInbox backend is running at http://localhost:${port}`);
    };
    server = isLocalTestApiEnabled()
      ? app.listen(port, "127.0.0.1", onListening)
      : app.listen(port, onListening);

    server.on("error", (error: NodeJS.ErrnoException) => {
      console.error(`Server startup error: ${errorMessage(error)}`);
      process.exitCode = 1;
      void closeDependencies().catch((closeError: unknown) => {
        console.error(`Dependency cleanup error: ${errorMessage(closeError)}`);
      });
    });
  } catch (error) {
    console.error(`Backend startup failed: ${errorMessage(error)}`);
    process.exitCode = 1;

    try {
      await closeDependencies();
    } catch (disconnectError) {
      console.error(
        `Dependency cleanup error: ${errorMessage(disconnectError)}`,
      );
    }
  }
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

void startServer();
