import { Queue } from "bullmq";
import { redisConnection } from "../config/redis";
import { getBullMqAttempts, getBullMqRetryDelayMs } from "../config/runtime";

export const EMAIL_QUEUE_NAME = "reachinbox-test-emails";

export interface EmailQueuePayload {
  emailJobId: string;
}

export function stableQueueJobId(emailJobId: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(emailJobId)) {
    throw new Error("Email job ID contains characters unsupported by BullMQ.");
  }

  return `emailjob_${emailJobId}`;
}

const attempts = getBullMqAttempts();
const retryDelay = getBullMqRetryDelayMs();

export const emailQueue = new Queue<EmailQueuePayload>(EMAIL_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: {
    attempts,
    backoff: {
      type: "exponential",
      delay: retryDelay,
    },
    removeOnComplete: {
      age: 7 * 24 * 60 * 60,
      count: 1000,
    },
    removeOnFail: {
      age: 30 * 24 * 60 * 60,
      count: 5000,
    },
  },
});
