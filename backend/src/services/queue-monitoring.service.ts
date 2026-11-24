import { EmailJobStatus } from "../generated/prisma/enums";
import { prisma } from "../config/prisma";
import { redisConnection } from "../config/redis";
import { emailQueue, EMAIL_QUEUE_NAME } from "../queues/email.queue";
import { getElasticsearchHealth } from "./email-search.service";
import { errorMessage } from "../utils/safe-error";

interface DeliveryStatusCounts {
  SCHEDULED: number;
  PROCESSING: number;
  DEFERRED: number;
  SENT: number;
  FAILED: number;
  RECONCILIATION_REQUIRED: number;
  CANCELLED: number;
}

interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  completed: number;
  failed: number;
  prioritized: number;
}

function emptyStatusCounts(): DeliveryStatusCounts {
  return {
    SCHEDULED: 0,
    PROCESSING: 0,
    DEFERRED: 0,
    SENT: 0,
    FAILED: 0,
    RECONCILIATION_REQUIRED: 0,
    CANCELLED: 0,
  };
}

async function getDeliveryStatusCounts(
  ownerUserId: string,
): Promise<DeliveryStatusCounts> {
  const rows = await prisma.emailJob.groupBy({
    by: ["status"],
    where: { ownerUserId },
    _count: { _all: true },
  });
  const counts = emptyStatusCounts();
  for (const row of rows) {
    counts[row.status] = row._count._all;
  }
  return counts;
}

async function getQueueState(): Promise<{
  name: string;
  health: "healthy" | "unavailable";
  counts: QueueCounts | null;
}> {
  try {
    const [redisPing, queueCounts] = await Promise.all([
      redisConnection.ping(),
      emailQueue.getJobCounts(
        "waiting",
        "active",
        "delayed",
        "completed",
        "failed",
        "prioritized",
      ),
    ]);
    if (redisPing !== "PONG") {
      throw new Error("Redis health check returned an unexpected response.");
    }

    return {
      name: EMAIL_QUEUE_NAME,
      health: "healthy",
      counts: {
        waiting: queueCounts.waiting ?? 0,
        active: queueCounts.active ?? 0,
        delayed: queueCounts.delayed ?? 0,
        completed: queueCounts.completed ?? 0,
        failed: queueCounts.failed ?? 0,
        prioritized: queueCounts.prioritized ?? 0,
      },
    };
  } catch (error) {
    console.warn(`[queue-monitor] Redis/BullMQ check failed: ${errorMessage(error)}`);
    return { name: EMAIL_QUEUE_NAME, health: "unavailable", counts: null };
  }
}

async function getSenderStatusSummaries(ownerUserId: string) {
  const [senders, rows] = await Promise.all([
    prisma.sender.findMany({
      where: { ownerUserId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, displayName: true, emailAddress: true },
    }),
    prisma.emailJob.groupBy({
      by: ["senderId", "status"],
      where: { ownerUserId },
      _count: { _all: true },
    }),
  ]);
  const counts = new Map<string, DeliveryStatusCounts>();
  for (const sender of senders) {
    counts.set(sender.id, emptyStatusCounts());
  }
  for (const row of rows) {
    const senderCounts = counts.get(row.senderId);
    if (senderCounts) {
      senderCounts[row.status] = row._count._all;
    }
  }

  return senders.map((sender) => ({
    senderId: sender.id,
    displayName: sender.displayName,
    senderEmail: sender.emailAddress,
    statuses: counts.get(sender.id) ?? emptyStatusCounts(),
  }));
}

export async function getQueueMonitoring(ownerUserId: string) {
  const [queue, deliveryStatusCounts] = await Promise.all([
    getQueueState(),
    getDeliveryStatusCounts(ownerUserId),
  ]);
  return { queue, deliveryStatusCounts };
}

export async function getDashboardSummary(ownerUserId: string) {
  const [queue, deliveryStatusCounts, senderStatuses, elasticsearch] =
    await Promise.all([
      getQueueState(),
      getDeliveryStatusCounts(ownerUserId),
      getSenderStatusSummaries(ownerUserId),
      getElasticsearchHealth(),
    ]);

  const totalScheduled = Object.values(deliveryStatusCounts).reduce(
    (total, count) => total + count,
    0,
  );
  const pending =
    deliveryStatusCounts[EmailJobStatus.SCHEDULED] +
    deliveryStatusCounts[EmailJobStatus.DEFERRED];

  return {
    totalScheduled,
    pending,
    processing: deliveryStatusCounts[EmailJobStatus.PROCESSING],
    sent: deliveryStatusCounts[EmailJobStatus.SENT],
    failed: deliveryStatusCounts[EmailJobStatus.FAILED],
    reconciliationRequired:
      deliveryStatusCounts[EmailJobStatus.RECONCILIATION_REQUIRED],
    deliveryStatusCounts,
    senderStatuses,
    queue,
    elasticsearch,
  };
}
