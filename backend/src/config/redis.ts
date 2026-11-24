import Redis, { type RedisOptions } from "ioredis";
import { errorMessage } from "../utils/safe-error";

type RedisRole = "producer" | "worker";

const connections = new Set<Redis>();

function createRedisConnection(role: RedisRole): Redis {
  const options: RedisOptions = {
    maxRetriesPerRequest: role === "worker" ? null : 1,
    connectTimeout: 5000,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5000),
  };
  const redisUrl = process.env.REDIS_URL;
  const connection = redisUrl
    ? new Redis(redisUrl, options)
    : new Redis({
        ...options,
        host: process.env.REDIS_HOST || "127.0.0.1",
        port: Number(process.env.REDIS_PORT) || 6379,
      });

  connection.on("error", (error: Error) => {
    console.error(`[redis:${role}] ${errorMessage(error)}`);
  });
  connection.on("end", () => {
    connections.delete(connection);
  });
  connections.add(connection);

  return connection;
}

export const redisConnection = createRedisConnection("producer");

export function createWorkerRedisConnection(): Redis {
  return createRedisConnection("worker");
}

export async function connectRedis(connection: Redis): Promise<void> {
  if (connection.status === "wait") {
    await connection.connect();
    return;
  }

  await connection.ping();
}

export async function closeRedisConnections(): Promise<void> {
  const openConnections = [...connections];
  const results = await Promise.allSettled(
    openConnections.map((connection) => connection.quit()),
  );
  connections.clear();

  const errors = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : [],
  );
  if (errors.length > 0) {
    throw new AggregateError(errors, "One or more Redis connections failed to close.");
  }
}
