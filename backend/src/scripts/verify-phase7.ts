import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import {
  CampaignStatus,
  EmailJobStatus,
  OutboxEventStatus,
} from "../generated/prisma/enums";
import app from "../app";
import {
  closeElasticsearchClient,
  getElasticsearchClient,
} from "../config/elasticsearch";
import {
  connectDatabase,
  disconnectDatabase,
  prisma,
} from "../config/prisma";
import {
  closeRedisConnections,
  connectRedis,
  redisConnection,
} from "../config/redis";
import { emailQueue } from "../queues/email.queue";
import {
  deleteEmailSearchDocument,
  EMAIL_SEARCH_INDEX,
  ensureEmailSearchIndex,
  indexEmailJob,
} from "../services/email-search.service";
import {
  enqueueEmailSearchSync,
  EMAIL_SEARCH_SYNC_EVENT,
  publishEmailSearchOutboxEvent,
} from "../services/email-search-outbox.service";
import { getLocalTestOwner } from "../services/local-test-owner.service";
import { errorMessage } from "../utils/safe-error";

const RUN_ID = randomUUID().replaceAll("-", "").slice(0, 16);
const TEST_SUBJECT = `Phase7 ${RUN_ID}`;
const TEST_BODY = `Synthetic search body ${RUN_ID}`;
const FIXTURE_JOB_IDS: string[] = [];
const FIXTURE_CAMPAIGN_IDS: string[] = [];
const FIXTURE_USER_IDS: string[] = [];
let server: Server | undefined;
let elasticsearchUrl: string | undefined;

interface SearchResponse {
  items: Array<{
    emailJobId: string;
    userId: string;
    senderId: string;
    recipientEmail: string;
    subject: string;
    body: string;
    status: EmailJobStatus;
    scheduledAt: string;
  }>;
  page: number;
  pageSize: number;
  total: number;
}

interface FixtureJob {
  id: string;
  eventId: string;
  scheduledAt: Date;
}

function assertNoEtherealCredentials(): void {
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("ETHEREAL_")) {
      delete process.env[name];
    }
  }
  process.env.EMAIL_DELIVERY_MODE = "simulated";
}

async function requestJson<T>(
  path: string,
  expectedStatus = 200,
): Promise<T> {
  const address = server?.address();
  if (!address || typeof address === "string") {
    throw new Error("Phase 7 verification API server is not listening.");
  }
  const response = await fetch(`http://127.0.0.1:${address.port}${path}`);
  const body: unknown = await response.json();
  assert.equal(response.status, expectedStatus, `Unexpected response for ${path}.`);
  return body as T;
}

async function startTestApi(): Promise<void> {
  process.env.NODE_ENV = "development";
  process.env.LOCAL_TEST_API_ENABLED = "true";
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server?.once("listening", resolve);
    server?.once("error", reject);
  });
}

async function stopTestApi(): Promise<void> {
  const activeServer = server;
  server = undefined;
  if (!activeServer?.listening) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    activeServer.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

async function captureEtherealBaseline(ownerUserId: string) {
  const senders = await prisma.sender.findMany({
    where: {
      ownerUserId,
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
  assert.equal(senders.length, 2, "Both Ethereal sender records must remain present.");
  assert.deepEqual(
    senders.map((sender) => sender.smtpCredentialRef),
    ["ethereal:primary", "ethereal:secondary"],
  );
  return senders.map((sender) => ({
    id: sender.id,
    reference: sender.smtpCredentialRef,
    sentJobIds: sender.emailJobs.map((job) => job.id),
  }));
}

async function createFixtureJob(
  ownerUserId: string,
  campaignId: string,
  senderId: string,
  index: number,
  scheduledAt: Date,
): Promise<FixtureJob> {
  return prisma.$transaction(async (transaction) => {
    const job = await transaction.emailJob.create({
      data: {
        ownerUserId,
        campaignId,
        senderId,
        recipientEmail: `phase7-${RUN_ID}-${index}@example.com`,
        subject: `${TEST_SUBJECT} ${index}`,
        body: `${TEST_BODY} ${index}`,
        originalScheduledAt: scheduledAt,
        scheduledAt,
        sequenceNumber: index,
        idempotencyKey: `phase7:${RUN_ID}:${ownerUserId}:job:${index}`,
      },
    });
    const eventId = await enqueueEmailSearchSync(transaction, job.id);
    return { id: job.id, eventId, scheduledAt };
  });
}

async function createIsolationFixture(): Promise<void> {
  const owner = await prisma.user.create({
    data: {
      googleAccountId: `phase7-${RUN_ID}-owner`,
      email: `phase7-${RUN_ID}@example.com`,
      name: "Phase 7 Search Isolation",
    },
  });
  FIXTURE_USER_IDS.push(owner.id);
  const sender = await prisma.sender.create({
    data: {
      ownerUserId: owner.id,
      displayName: "Phase 7 Isolated Sender",
      emailAddress: `phase7-sender-${RUN_ID}@example.com`,
      smtpUsername: `phase7-${RUN_ID}`,
      smtpCredentialRef: `simulated:phase7:${RUN_ID}`,
      hourlyLimit: 5,
      minimumDelaySeconds: 0,
    },
  });
  const campaign = await prisma.campaign.create({
    data: {
      ownerUserId: owner.id,
      senderId: sender.id,
      subject: `${TEST_SUBJECT} isolated`,
      body: TEST_BODY,
      startAt: new Date(Date.now() + 60_000),
      hourlyLimit: 5,
      totalRecipientCount: 1,
      status: CampaignStatus.SCHEDULED,
      idempotencyKey: `phase7:${RUN_ID}:isolated-campaign`,
    },
  });
  FIXTURE_CAMPAIGN_IDS.push(campaign.id);
  const scheduledAt = new Date(Date.now() + 60_000);
  const job = await createFixtureJob(owner.id, campaign.id, sender.id, 1, scheduledAt);
  FIXTURE_JOB_IDS.push(job.id);
  await indexEmailJob(job.id);
}

async function verifySearchEndpoints(
  ownerUserId: string,
  senderId: string,
  jobs: FixtureJob[],
): Promise<void> {
  const subjectSearch = await requestJson<SearchResponse>(
    `/api/dev/emails/search?subject=${encodeURIComponent(TEST_SUBJECT)}`,
  );
  assert.equal(subjectSearch.total, 3);
  assert.ok(subjectSearch.items.every((item) => item.userId === ownerUserId));

  const bodySearch = await requestJson<SearchResponse>(
    `/api/dev/emails/search?body=${encodeURIComponent(TEST_BODY)}`,
  );
  assert.equal(bodySearch.total, 3);

  const recipientSearch = await requestJson<SearchResponse>(
    `/api/dev/emails/search?recipientEmail=phase7-${RUN_ID}-1%40example.com`,
  );
  assert.equal(recipientSearch.total, 1);
  assert.equal(recipientSearch.items[0]?.emailJobId, jobs[0]?.id);

  const senderSearch = await requestJson<SearchResponse>(
    `/api/dev/emails/search?subject=${encodeURIComponent(TEST_SUBJECT)}&senderId=${encodeURIComponent(senderId)}`,
  );
  assert.equal(senderSearch.total, 3);

  const statusSearch = await requestJson<SearchResponse>(
    `/api/dev/emails/search?subject=${encodeURIComponent(TEST_SUBJECT)}&status=DEFERRED`,
  );
  assert.equal(statusSearch.total, 1);
  assert.equal(statusSearch.items[0]?.emailJobId, jobs[1]?.id);

  const statusesSearch = await requestJson<SearchResponse>(
    `/api/dev/emails/search?subject=${encodeURIComponent(TEST_SUBJECT)}&statuses=SCHEDULED,DEFERRED`,
  );
  assert.equal(statusesSearch.total, 3);

  const from = new Date(jobs[0]!.scheduledAt.getTime() - 1000).toISOString();
  const through = new Date(jobs[2]!.scheduledAt.getTime() + 1000).toISOString();
  const dateSearch = await requestJson<SearchResponse>(
    `/api/dev/emails/search?subject=${encodeURIComponent(TEST_SUBJECT)}&scheduledFrom=${encodeURIComponent(from)}&scheduledTo=${encodeURIComponent(through)}`,
  );
  assert.equal(dateSearch.total, 3);

  const firstPage = await requestJson<SearchResponse>(
    `/api/dev/emails/search?subject=${encodeURIComponent(TEST_SUBJECT)}&pageSize=1&page=1&sortBy=scheduledAt&sortOrder=asc`,
  );
  const secondPage = await requestJson<SearchResponse>(
    `/api/dev/emails/search?subject=${encodeURIComponent(TEST_SUBJECT)}&pageSize=1&page=2&sortBy=scheduledAt&sortOrder=asc`,
  );
  assert.equal(firstPage.total, 3);
  assert.equal(firstPage.items[0]?.emailJobId, jobs[0]?.id);
  assert.equal(secondPage.items[0]?.emailJobId, jobs[1]?.id);

  await requestJson<SearchResponse>(
    "/api/dev/emails/search?recipientEmail=someone%40gmail.com",
    400,
  );
  await requestJson<SearchResponse>("/api/dev/emails/search?query=%7B%7D", 400);
  await requestJson<SearchResponse>(
    `/api/dev/emails/search?status=SCHEDULED&statuses=SCHEDULED`,
    400,
  );
}

async function verifyObservabilityEndpoints(ownerUserId: string): Promise<void> {
  const monitoring = await requestJson<{
    queue: { health: string; counts: Record<string, number> | null };
    deliveryStatusCounts: Record<string, number>;
  }>("/api/dev/queue/monitor");
  assert.equal(monitoring.queue.health, "healthy");
  assert.ok(monitoring.queue.counts);

  const summary = await requestJson<{
    totalScheduled: number;
    pending: number;
    processing: number;
    sent: number;
    failed: number;
    reconciliationRequired: number;
    deliveryStatusCounts: Record<string, number>;
    senderStatuses: Array<{ senderId: string; statuses: Record<string, number> }>;
    queue: { health: string };
    elasticsearch: { status: string };
  }>("/api/dev/dashboard/summary");
  const rows = await prisma.emailJob.groupBy({
    by: ["status"],
    where: { ownerUserId },
    _count: { _all: true },
  });
  const actualCount = rows.reduce((total, row) => total + row._count._all, 0);
  const actualStatusCounts = new Map(
    rows.map((row) => [row.status, row._count._all]),
  );
  const scheduled = actualStatusCounts.get(EmailJobStatus.SCHEDULED) ?? 0;
  const deferred = actualStatusCounts.get(EmailJobStatus.DEFERRED) ?? 0;
  assert.equal(summary.totalScheduled, actualCount);
  assert.equal(summary.pending, scheduled + deferred);
  assert.equal(
    summary.processing,
    actualStatusCounts.get(EmailJobStatus.PROCESSING) ?? 0,
  );
  assert.equal(summary.sent, actualStatusCounts.get(EmailJobStatus.SENT) ?? 0);
  assert.equal(summary.failed, actualStatusCounts.get(EmailJobStatus.FAILED) ?? 0);
  assert.equal(
    summary.reconciliationRequired,
    actualStatusCounts.get(EmailJobStatus.RECONCILIATION_REQUIRED) ?? 0,
  );
  assert.equal(
    summary.deliveryStatusCounts[EmailJobStatus.DEFERRED],
    deferred,
  );
  assert.equal(summary.queue.health, "healthy");
  assert.equal(summary.elasticsearch.status, "healthy");
  assert.ok(summary.senderStatuses.length > 0);
}

async function verifyOutageRecovery(job: FixtureJob): Promise<void> {
  const originalUrl = process.env.ELASTICSEARCH_URL;
  assert.ok(originalUrl, "ELASTICSEARCH_URL must be configured.");
  const unavailableUrl = "http://127.0.0.1:1";
  await closeElasticsearchClient();
  process.env.ELASTICSEARCH_URL = unavailableUrl;

  let outageObserved = false;
  try {
    await publishEmailSearchOutboxEvent(job.eventId);
  } catch {
    outageObserved = true;
  }
  assert.ok(outageObserved, "The simulated Elasticsearch outage must be observed.");
  const pendingEvent = await prisma.outboxEvent.findUnique({
    where: { id: job.eventId },
    select: { status: true },
  });
  assert.equal(pendingEvent?.status, OutboxEventStatus.PENDING);

  await closeElasticsearchClient();
  process.env.ELASTICSEARCH_URL = originalUrl;
  const recovered = await publishEmailSearchOutboxEvent(job.eventId);
  assert.equal(recovered, true);
  const recoveredEvent = await prisma.outboxEvent.findUnique({
    where: { id: job.eventId },
    select: { status: true },
  });
  assert.equal(recoveredEvent?.status, OutboxEventStatus.PROCESSED);
}

async function verifyDuplicateIndexing(jobId: string): Promise<void> {
  await Promise.all([indexEmailJob(jobId), indexEmailJob(jobId)]);
  await getElasticsearchClient().indices.refresh({
    index: EMAIL_SEARCH_INDEX,
  });
  const count = await getElasticsearchClient().count({
    index: EMAIL_SEARCH_INDEX,
    query: { term: { emailJobId: jobId } },
  });
  assert.equal(count.count, 1);
}

async function cleanupFixtures(): Promise<void> {
  await closeElasticsearchClient();
  for (const id of FIXTURE_JOB_IDS) {
    await deleteEmailSearchDocument(id);
  }
  await prisma.$transaction(async (transaction) => {
    if (FIXTURE_JOB_IDS.length > 0) {
      await transaction.outboxEvent.deleteMany({
        where: {
          eventType: EMAIL_SEARCH_SYNC_EVENT,
          relatedEntityId: { in: FIXTURE_JOB_IDS },
        },
      });
      await transaction.sendAttempt.deleteMany({
        where: { emailJobId: { in: FIXTURE_JOB_IDS } },
      });
      await transaction.emailJob.deleteMany({
        where: { id: { in: FIXTURE_JOB_IDS } },
      });
    }
    if (FIXTURE_CAMPAIGN_IDS.length > 0) {
      await transaction.campaign.deleteMany({
        where: { id: { in: FIXTURE_CAMPAIGN_IDS } },
      });
    }
    if (FIXTURE_USER_IDS.length > 0) {
      await transaction.sender.deleteMany({
        where: { ownerUserId: { in: FIXTURE_USER_IDS } },
      });
      await transaction.user.deleteMany({
        where: { id: { in: FIXTURE_USER_IDS } },
      });
    }
  });
}

async function main(): Promise<void> {
  assertNoEtherealCredentials();
  elasticsearchUrl = process.env.ELASTICSEARCH_URL;
  let failure: unknown;

  try {
    await connectDatabase();
    await connectRedis(redisConnection);
    assert.equal(await redisConnection.ping(), "PONG");
    await ensureEmailSearchIndex();
    const owner = await getLocalTestOwner();
    const baseline = await captureEtherealBaseline(owner.id);
    const sender = await prisma.sender.findFirst({
      where: {
        ownerUserId: owner.id,
        smtpCredentialRef: "ethereal:primary",
      },
      select: { id: true },
    });
    assert.ok(sender, "Primary Ethereal sender must exist.");

    const campaign = await prisma.campaign.create({
      data: {
        ownerUserId: owner.id,
        senderId: sender.id,
        subject: TEST_SUBJECT,
        body: TEST_BODY,
        startAt: new Date(Date.now() + 60_000),
        hourlyLimit: 5,
        totalRecipientCount: 3,
        status: CampaignStatus.SCHEDULED,
        idempotencyKey: `phase7:${RUN_ID}:campaign`,
      },
    });
    FIXTURE_CAMPAIGN_IDS.push(campaign.id);

    const jobs: FixtureJob[] = [];
    for (let index = 1; index <= 3; index += 1) {
      const scheduledAt = new Date(Date.now() + index * 60_000);
      const job = await createFixtureJob(
        owner.id,
        campaign.id,
        sender.id,
        index,
        scheduledAt,
      );
      jobs.push(job);
      FIXTURE_JOB_IDS.push(job.id);
    }
    for (const job of jobs) {
      assert.equal(await publishEmailSearchOutboxEvent(job.eventId), true);
    }
    await getElasticsearchClient().indices.refresh({
      index: EMAIL_SEARCH_INDEX,
    });

    const deferredEventId = await prisma.$transaction(async (transaction) => {
      await transaction.emailJob.update({
        where: { id: jobs[1]?.id },
        data: { status: EmailJobStatus.DEFERRED },
      });
      return enqueueEmailSearchSync(transaction, jobs[1]!.id);
    });
    jobs[1]!.eventId = deferredEventId;
    assert.equal(await publishEmailSearchOutboxEvent(deferredEventId), true);
    await getElasticsearchClient().indices.refresh({
      index: EMAIL_SEARCH_INDEX,
    });

    await startTestApi();
    await verifySearchEndpoints(owner.id, sender.id, jobs);
    await verifyDuplicateIndexing(jobs[0]!.id);
    await createIsolationFixture();
    const isolatedSearch = await requestJson<SearchResponse>(
      `/api/dev/emails/search?subject=${encodeURIComponent(TEST_SUBJECT)}`,
    );
    assert.equal(isolatedSearch.total, 3);
    assert.ok(isolatedSearch.items.every((item) => item.userId === owner.id));

    await verifyObservabilityEndpoints(owner.id);
    const cancellationEventId = await prisma.$transaction(async (transaction) => {
      await transaction.emailJob.update({
        where: { id: jobs[2]?.id },
        data: { status: EmailJobStatus.CANCELLED },
      });
      return enqueueEmailSearchSync(transaction, jobs[2]!.id);
    });
    jobs[2]!.eventId = cancellationEventId;
    await verifyOutageRecovery(jobs[2]!);
    await getElasticsearchClient().indices.refresh({
      index: EMAIL_SEARCH_INDEX,
    });
    const refreshedSearch = await requestJson<SearchResponse>(
      `/api/dev/emails/search?recipientEmail=phase7-${RUN_ID}-3%40example.com`,
    );
    assert.equal(refreshedSearch.items[0]?.status, EmailJobStatus.CANCELLED);

    const currentBaseline = await captureEtherealBaseline(owner.id);
    assert.deepEqual(currentBaseline, baseline);
    console.info("Phase 7 search, ownership, synchronization, monitoring, and dashboard verification passed.");
  } catch (error) {
    failure = error;
  } finally {
    try {
      await stopTestApi();
      await closeElasticsearchClient();
      if (process.env.ELASTICSEARCH_URL !== elasticsearchUrl) {
        if (elasticsearchUrl) {
          process.env.ELASTICSEARCH_URL = elasticsearchUrl;
        } else {
          delete process.env.ELASTICSEARCH_URL;
        }
      }
      await cleanupFixtures();
    } catch (cleanupError) {
      failure = failure
        ? new AggregateError(
            [failure, cleanupError],
            "Phase 7 verification and cleanup both failed.",
          )
        : cleanupError;
    }
    const closeResults = await Promise.allSettled([
      emailQueue.close(),
      closeRedisConnections(),
      disconnectDatabase(),
      closeElasticsearchClient(),
    ]);
    const closeErrors = closeResults.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (closeErrors.length > 0) {
      failure = failure
        ? new AggregateError(
            [failure, ...closeErrors],
            "Phase 7 verification cleanup failed.",
          )
        : new AggregateError(closeErrors, "Phase 7 resource shutdown failed.");
    }
  }

  if (failure) {
    console.error(`Phase 7 verification failed: ${errorMessage(failure)}`);
    process.exitCode = 1;
    return;
  }
  console.info("Phase 7 verification cleanup completed.");
}

void main();
