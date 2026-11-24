import { EmailJobStatus } from "../generated/prisma/enums";
import type { Prisma } from "../generated/prisma/client";
import type { estypes } from "@elastic/elasticsearch";
import { getElasticsearchClient } from "../config/elasticsearch";
import { prisma } from "../config/prisma";
import { HttpError } from "./http-error";
import { errorMessage } from "../utils/safe-error";

export const EMAIL_SEARCH_INDEX = "reachinbox-email-jobs-v1";

export interface EmailSearchDocument {
  emailJobId: string;
  campaignId: string;
  userId: string;
  senderId: string;
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  body: string;
  status: EmailJobStatus;
  scheduledAt: string;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SearchFilters {
  subject?: string;
  recipientEmail?: string;
  body?: string;
  senderId?: string;
  status?: EmailJobStatus;
  scheduledFrom?: Date;
  scheduledTo?: Date;
  statuses?: EmailJobStatus[];
  page: number;
  pageSize: number;
  sortBy: "scheduledAt" | "sentAt" | "createdAt" | "updatedAt" | "subject" | "status";
  sortOrder: "asc" | "desc";
}

const mappings: estypes.MappingTypeMapping = {
  properties: {
    emailJobId: { type: "keyword" },
    campaignId: { type: "keyword" },
    userId: { type: "keyword" },
    senderId: { type: "keyword" },
    senderEmail: { type: "keyword" },
    recipientEmail: { type: "keyword" },
    subject: {
      type: "text",
      fields: { keyword: { type: "keyword", ignore_above: 256 } },
    },
    body: { type: "text" },
    status: { type: "keyword" },
    scheduledAt: { type: "date" },
    sentAt: { type: "date" },
    createdAt: { type: "date" },
    updatedAt: { type: "date" },
  },
};

type SearchableEmailJob = Prisma.EmailJobGetPayload<{
  include: { sender: true };
}>;

let indexReady = false;
let indexCreation: Promise<void> | undefined;

function isIndexAlreadyCreated(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("meta" in error)) {
    return false;
  }
  const meta = error.meta;
  if (typeof meta !== "object" || meta === null || !("body" in meta)) {
    return false;
  }
  const body = meta.body;
  if (typeof body !== "object" || body === null || !("error" in body)) {
    return false;
  }
  const responseError = body.error;
  return (
    typeof responseError === "object" &&
    responseError !== null &&
    "type" in responseError &&
    responseError.type === "resource_already_exists_exception"
  );
}

export async function ensureEmailSearchIndex(): Promise<void> {
  if (indexReady) {
    return;
  }
  if (indexCreation) {
    return indexCreation;
  }

  indexCreation = (async () => {
    const client = getElasticsearchClient();
    if (await client.indices.exists({ index: EMAIL_SEARCH_INDEX })) {
      indexReady = true;
      return;
    }

    try {
      await client.indices.create({
        index: EMAIL_SEARCH_INDEX,
        mappings,
      });
    } catch (error) {
      if (!isIndexAlreadyCreated(error)) {
        throw error;
      }
    }
    indexReady = true;
  })();

  try {
    await indexCreation;
  } finally {
    indexCreation = undefined;
  }
}

export function isFictionalExampleRecipient(address: string): boolean {
  return /^[^\s@]+@example\.com$/i.test(address);
}

export function toEmailSearchDocument(
  job: SearchableEmailJob,
): EmailSearchDocument {
  if (!isFictionalExampleRecipient(job.recipientEmail)) {
    throw new Error("Only fictional example.com recipients can be indexed.");
  }

  return {
    emailJobId: job.id,
    campaignId: job.campaignId,
    userId: job.ownerUserId,
    senderId: job.senderId,
    senderEmail: job.sender.emailAddress,
    recipientEmail: job.recipientEmail.toLowerCase(),
    subject: job.subject,
    body: job.body,
    status: job.status,
    scheduledAt: job.scheduledAt.toISOString(),
    sentAt: job.sentAt?.toISOString() ?? null,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

export async function indexEmailJob(emailJobId: string): Promise<void> {
  const job = await prisma.emailJob.findUnique({
    where: { id: emailJobId },
    include: { sender: true },
  });
  if (!job) {
    return;
  }

  const document = toEmailSearchDocument(job);
  await ensureEmailSearchIndex();
  await getElasticsearchClient().index({
    index: EMAIL_SEARCH_INDEX,
    id: job.id,
    document,
  });
}

export async function deleteEmailSearchDocument(emailJobId: string): Promise<void> {
  try {
    await getElasticsearchClient().delete({
      index: EMAIL_SEARCH_INDEX,
      id: emailJobId,
      refresh: "wait_for",
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "meta" in error &&
      typeof error.meta === "object" &&
      error.meta !== null &&
      "statusCode" in error.meta &&
      error.meta.statusCode === 404
    ) {
      return;
    }
    throw error;
  }
}

function queryString(
  query: Record<string, unknown>,
  name: string,
  maximumLength: number,
): string | undefined {
  const value = query[name];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new HttpError(400, `${name} must be a single string value.`);
  }

  const normalized = value.trim();
  if (!normalized || normalized.length > maximumLength) {
    throw new HttpError(400, `${name} must be between 1 and ${maximumLength} characters.`);
  }
  return normalized;
}

function queryDate(
  query: Record<string, unknown>,
  name: string,
): Date | undefined {
  const value = queryString(query, name, 40);
  if (value === undefined) {
    return undefined;
  }
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(
      value,
    )
  ) {
    throw new HttpError(400, `${name} must be an ISO 8601 timestamp with a timezone.`);
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new HttpError(400, `${name} is not a valid date.`);
  }
  return date;
}

function queryInteger(
  query: Record<string, unknown>,
  name: string,
  defaultValue: number,
  maximum: number,
): number {
  const value = queryString(query, name, 10);
  if (value === undefined) {
    return defaultValue;
  }
  if (!/^\d+$/.test(value)) {
    throw new HttpError(400, `${name} must be a positive integer.`);
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new HttpError(400, `${name} must be between 1 and ${maximum}.`);
  }
  return parsed;
}

export function parseEmailSearchFilters(
  query: Record<string, unknown>,
): SearchFilters {
  const allowedParameters = new Set([
    "subject",
    "recipientEmail",
    "body",
    "senderId",
    "status",
    "statuses",
    "scheduledFrom",
    "scheduledTo",
    "page",
    "pageSize",
    "sortBy",
    "sortOrder",
  ]);
  if (Object.keys(query).some((name) => !allowedParameters.has(name))) {
    throw new HttpError(400, "The request contains an unsupported search parameter.");
  }

  const subject = queryString(query, "subject", 200);
  const body = queryString(query, "body", 500);
  const recipientEmail = queryString(query, "recipientEmail", 254)?.toLowerCase();
  if (recipientEmail && !isFictionalExampleRecipient(recipientEmail)) {
    throw new HttpError(400, "recipientEmail must use the fictional example.com domain.");
  }

  const senderId = queryString(query, "senderId", 128);
  const requestedStatus = queryString(query, "status", 40);
  if (
    requestedStatus &&
    !Object.values(EmailJobStatus).includes(requestedStatus as EmailJobStatus)
  ) {
    throw new HttpError(400, "status is not a supported email delivery status.");
  }
  const requestedStatuses = queryString(query, "statuses", 320)?.split(",");
  const statuses = requestedStatuses?.map((status) => status.trim());
  if (
    statuses?.some(
      (status) =>
        !status ||
        !Object.values(EmailJobStatus).includes(status as EmailJobStatus),
    )
  ) {
    throw new HttpError(400, "statuses contains an unsupported email delivery status.");
  }
  if (requestedStatus && statuses) {
    throw new HttpError(400, "Use either status or statuses, not both.");
  }

  const scheduledFrom = queryDate(query, "scheduledFrom");
  const scheduledTo = queryDate(query, "scheduledTo");
  if (
    scheduledFrom &&
    scheduledTo &&
    scheduledFrom.getTime() > scheduledTo.getTime()
  ) {
    throw new HttpError(400, "scheduledFrom must be earlier than scheduledTo.");
  }

  const sortBy =
    queryString(query, "sortBy", 32) ?? "scheduledAt";
  const sortFields = [
    "scheduledAt",
    "sentAt",
    "createdAt",
    "updatedAt",
    "subject",
    "status",
  ] as const;
  if (!sortFields.includes(sortBy as (typeof sortFields)[number])) {
    throw new HttpError(400, "sortBy is not a supported email search field.");
  }

  const sortOrder = queryString(query, "sortOrder", 4) ?? "desc";
  if (sortOrder !== "asc" && sortOrder !== "desc") {
    throw new HttpError(400, "sortOrder must be asc or desc.");
  }

  const page = queryInteger(query, "page", 1, 1000);
  const pageSize = queryInteger(query, "pageSize", 20, 100);
  if ((page - 1) * pageSize > 10_000) {
    throw new HttpError(400, "Requested page is too far into the result set.");
  }

  return {
    subject,
    body,
    recipientEmail,
    senderId,
    status: requestedStatus as EmailJobStatus | undefined,
    statuses: statuses as EmailJobStatus[] | undefined,
    scheduledFrom,
    scheduledTo,
    page,
    pageSize,
    sortBy: sortBy as SearchFilters["sortBy"],
    sortOrder,
  };
}

export async function searchEmailJobs(
  ownerUserId: string,
  filters: SearchFilters,
): Promise<{
  items: EmailSearchDocument[];
  page: number;
  pageSize: number;
  total: number;
}> {
  const filter: estypes.QueryDslQueryContainer[] = [
    { term: { userId: ownerUserId } },
  ];
  if (filters.recipientEmail) {
    filter.push({ term: { recipientEmail: filters.recipientEmail } });
  }
  if (filters.senderId) {
    filter.push({ term: { senderId: filters.senderId } });
  }
  if (filters.status) {
    filter.push({ term: { status: filters.status } });
  }
  if (filters.statuses) {
    filter.push({ terms: { status: filters.statuses } });
  }
  if (filters.scheduledFrom || filters.scheduledTo) {
    filter.push({
      range: {
        scheduledAt: {
          ...(filters.scheduledFrom
            ? { gte: filters.scheduledFrom.toISOString() }
            : {}),
          ...(filters.scheduledTo
            ? { lte: filters.scheduledTo.toISOString() }
            : {}),
        },
      },
    });
  }

  const must: estypes.QueryDslQueryContainer[] = [];
  if (filters.subject) {
    must.push({ match_phrase: { subject: filters.subject } });
  }
  if (filters.body) {
    must.push({ match_phrase: { body: filters.body } });
  }

  const sortField =
    filters.sortBy === "subject" ? "subject.keyword" : filters.sortBy;
  const sort = [
    { [sortField]: { order: filters.sortOrder, missing: "_last" } },
    { emailJobId: { order: "asc" as const } },
  ];

  try {
    const result = await getElasticsearchClient().search<EmailSearchDocument>({
      index: EMAIL_SEARCH_INDEX,
      from: (filters.page - 1) * filters.pageSize,
      size: filters.pageSize,
      query: { bool: { filter, must } },
      sort,
    });

    const total =
      typeof result.hits.total === "number"
        ? result.hits.total
        : result.hits.total?.value ?? 0;
    const items = result.hits.hits.flatMap((hit) =>
      hit._source?.userId === ownerUserId ? [hit._source] : [],
    );

    return {
      items,
      page: filters.page,
      pageSize: filters.pageSize,
      total,
    };
  } catch (error) {
    console.error(`[email-search] Search failed: ${errorMessage(error)}`);
    throw new HttpError(503, "Email search is temporarily unavailable.");
  }
}

export async function verifyElasticsearchConnection(): Promise<void> {
  await getElasticsearchClient().ping();
}

export async function getElasticsearchHealth(): Promise<{
  status: "healthy" | "unavailable";
  clusterStatus?: string;
}> {
  try {
    const health = await getElasticsearchClient().cluster.health();
    return { status: "healthy", clusterStatus: health.status };
  } catch (error) {
    console.warn(`[elasticsearch] Health check failed: ${errorMessage(error)}`);
    return { status: "unavailable" };
  }
}
