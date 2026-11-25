import { createEmailWorker } from "./email.worker";

type EmailWorker = ReturnType<typeof createEmailWorker>;

let worker: EmailWorker | undefined;
let workerStartup: Promise<EmailWorker> | undefined;
let workerShutdown: Promise<void> | undefined;

export function startEmailWorker(): Promise<EmailWorker> {
  if (workerShutdown) {
    return workerShutdown.then(() => startEmailWorker());
  }
  if (worker) {
    return Promise.resolve(worker);
  }
  if (workerStartup) {
    return workerStartup;
  }

  const createdWorker = createEmailWorker();
  workerStartup = createdWorker
    .waitUntilReady()
    .then(() => {
      worker = createdWorker;
      return createdWorker;
    })
    .catch(async (error: unknown) => {
      try {
        await createdWorker.close();
      } catch (closeError) {
        throw new AggregateError(
          [error, closeError],
          "Email worker startup failed and cleanup was unsuccessful.",
        );
      }
      throw error;
    })
    .finally(() => {
      workerStartup = undefined;
    });

  return workerStartup;
}

export async function stopEmailWorker(): Promise<void> {
  if (workerShutdown) {
    return workerShutdown;
  }

  const activeWorker = workerStartup
    ? await workerStartup.catch(() => undefined)
    : worker;
  if (workerShutdown) {
    return workerShutdown;
  }
  if (!activeWorker) {
    return;
  }

  if (worker === activeWorker) {
    worker = undefined;
  }

  const shutdown = activeWorker.close();
  workerShutdown = shutdown.finally(() => {
    workerShutdown = undefined;
  });
  await workerShutdown;
}
