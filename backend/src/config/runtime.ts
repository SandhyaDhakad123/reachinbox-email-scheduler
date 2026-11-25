import { redactSecrets } from "../utils/safe-error";

export const LOCAL_TEST_GOOGLE_ACCOUNT_ID = "reachinbox-local-test-user";

export type EmailDeliveryMode = "ethereal" | "simulated";

export function getEmailDeliveryMode(): EmailDeliveryMode {
  const mode = process.env.EMAIL_DELIVERY_MODE || "ethereal";
  if (mode !== "ethereal" && mode !== "simulated") {
    throw new Error("EMAIL_DELIVERY_MODE must be ethereal or simulated.");
  }

  return mode;
}

export function isLocalTestApiEnabled(
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    environment.NODE_ENV === "development" &&
    environment.LOCAL_TEST_API_ENABLED === "true"
  );
}

export function shouldRunEmbeddedEmailWorker(
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  const value = environment.RUN_EMAIL_WORKER;
  if (value === undefined || value === "false") {
    return false;
  }
  if (value === "true") {
    return true;
  }

  throw new Error("RUN_EMAIL_WORKER must be true or false.");
}

export function readPositiveInteger(
  name: string,
  defaultValue: number,
  maximum: number,
): number {
  const rawValue = process.env[name];

  if (rawValue === undefined || rawValue.trim() === "") {
    return defaultValue;
  }

  if (!/^\d+$/.test(rawValue.trim())) {
    throw new Error(`${name} must be a positive integer.`);
  }

  const value = Number(rawValue);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${name} must be between 1 and ${maximum}.`);
  }

  return value;
}

export function getLocalBatchLimit(): number {
  return readPositiveInteger("LOCAL_TEST_BATCH_LIMIT", 5, 5);
}

export function getMinimumTestSendDelaySeconds(): number {
  const delay = readPositiveInteger(
    "MIN_TEST_SEND_DELAY_SECONDS",
    10,
    3600,
  );
  if (delay < 10) {
    throw new Error("MIN_TEST_SEND_DELAY_SECONDS must be at least 10.");
  }

  return delay;
}

export function getBullMqAttempts(): number {
  return readPositiveInteger("BULLMQ_ATTEMPTS", 3, 5);
}

export function getBullMqRetryDelayMs(): number {
  return readPositiveInteger("BULLMQ_RETRY_DELAY_MS", 1000, 60_000);
}

export function getWorkerConcurrency(): number {
  const mode = getEmailDeliveryMode();
  const maximum = mode === "simulated" ? 16 : 1;
  return readPositiveInteger("EMAIL_WORKER_CONCURRENCY", 1, maximum);
}

export function getSimulatedMinimumDelayMs(): number {
  return readPositiveInteger(
    "SIMULATED_MIN_SEND_DELAY_MS",
    getMinimumTestSendDelaySeconds() * 1000,
    3_600_000,
  );
}

export function getSimulatedDeliveryLatencyMs(): number {
  return readPositiveInteger("SIMULATED_DELIVERY_LATENCY_MS", 25, 5000);
}

export function getOutboxPollIntervalMs(): number {
  return readPositiveInteger("OUTBOX_POLL_INTERVAL_MS", 30_000, 300_000);
}

export function getOutboxStaleAfterMs(): number {
  return readPositiveInteger("OUTBOX_STALE_AFTER_MS", 60_000, 3_600_000);
}

export { redactSecrets };
