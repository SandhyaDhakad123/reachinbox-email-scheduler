import type {
  EmailRecord,
  EmailSearchDocument,
  PaginatedEmailRecords,
  SearchFilters,
} from "../types/api";
import { getMockEmailRecords } from "../mocks/mock-data";
import { isMockModeEnabled } from "../utils/mode";
import { apiClient, ApiError, type RequestConfig } from "./api-client";
import { getSenders } from "./senders.service";
import { searchEmails } from "./search.service";
import { requireLocalTestApiMode } from "./local-test-api";

function searchDocumentToEmailRecord(
  job: EmailSearchDocument,
  sender?: Awaited<ReturnType<typeof getSenders>>[number],
): EmailRecord {
  return {
    id: job.emailJobId,
    campaignId: job.campaignId,
    senderId: job.senderId,
    senderName: sender?.displayName ?? "Test sender",
    senderEmail: job.senderEmail,
    recipientEmail: job.recipientEmail,
    subject: job.subject,
    body: job.body,
    originalScheduledAt: job.scheduledAt,
    scheduledAt: job.scheduledAt,
    sentAt: job.sentAt,
    status: job.status,
    attemptCount: 0,
    lastError: null,
    etherealPreviewUrl: null,
  };
}

function matchesSearchFilters(
  email: EmailRecord,
  filters: SearchFilters,
): boolean {
  const scheduledAt = new Date(email.scheduledAt);
  return (
    (!filters.status || email.status === filters.status) &&
    (!filters.statuses || filters.statuses.includes(email.status)) &&
    (!filters.senderId || email.senderId === filters.senderId) &&
    (!filters.subject || email.subject.toLowerCase().includes(filters.subject.toLowerCase())) &&
    (!filters.body || email.body.toLowerCase().includes(filters.body.toLowerCase())) &&
    (!filters.recipientEmail ||
      email.recipientEmail.toLowerCase() === filters.recipientEmail.toLowerCase()) &&
    (!filters.scheduledFrom ||
      scheduledAt >= new Date(filters.scheduledFrom)) &&
    (!filters.scheduledTo ||
      scheduledAt <= new Date(filters.scheduledTo))
  );
}

export async function searchEmailRecords(
  filters: SearchFilters,
  config?: RequestConfig,
  authenticated = false,
): Promise<PaginatedEmailRecords> {
  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 20;
  if (isMockModeEnabled) {
    const records = getMockEmailRecords()
      .filter((email) => matchesSearchFilters(email, filters))
      .sort((left, right) => {
        const leftValue =
          filters.sortBy === "subject"
            ? left.subject.toLowerCase()
            : filters.sortBy === "sentAt"
              ? left.sentAt ?? ""
              : left.scheduledAt;
        const rightValue =
          filters.sortBy === "subject"
            ? right.subject.toLowerCase()
            : filters.sortBy === "sentAt"
              ? right.sentAt ?? ""
              : right.scheduledAt;
        const order = filters.sortOrder === "asc" ? 1 : -1;
        return leftValue.localeCompare(rightValue) * order;
      });
    const start = (page - 1) * pageSize;
    return {
      items: records.slice(start, start + pageSize),
      total: records.length,
      page,
      pageSize,
    };
  }

  const [results, senders] = await Promise.all([
    searchEmails(filters, config, authenticated),
    getSenders(config, authenticated),
  ]);
  const senderById = new Map(senders.map((sender) => [sender.id, sender]));
  return {
    ...results,
    items: results.items.map((document) =>
      searchDocumentToEmailRecord(
        document,
        senderById.get(document.senderId),
      ),
    ),
  };
}

export async function getRecentEmailRecords(
  config?: RequestConfig,
  authenticated = false,
): Promise<EmailRecord[]> {
  const result = await searchEmailRecords(
    {
      page: 1,
      pageSize: 5,
      sortBy: "updatedAt",
      sortOrder: "desc",
    },
    config,
    authenticated,
  );
  return result.items;
}

interface LocalEmailJobResponse {
  job: {
    id: string;
    campaignId: string;
    senderId: string;
    recipientEmail: string;
    subject: string;
    body: string;
    originalScheduledAt: string;
    scheduledAt: string;
    sentAt: string | null;
    status: EmailRecord["status"];
    attemptCount: number;
    lastError: string | null;
    etherealPreviewUrl: string | null;
    sender: {
      displayName: string;
      emailAddress: string;
    };
  };
}

export async function getEmailRecordById(
  emailJobId: string,
  config?: RequestConfig,
  authenticated = false,
): Promise<EmailRecord> {
  if (isMockModeEnabled) {
    const record = getMockEmailRecords().find((email) => email.id === emailJobId);
    if (!record) {
      throw new ApiError("Email job was not found.", 404);
    }
    return record;
  }

  if (authenticated) {
    const response = await apiClient.get<LocalEmailJobResponse>(
      `/account/email-jobs/${encodeURIComponent(emailJobId)}`,
      config,
    );
    const { job } = response.data;
    return {
      ...job,
      senderName: job.sender.displayName,
      senderEmail: job.sender.emailAddress,
    };
  }

  requireLocalTestApiMode();
  const [response, senders] = await Promise.all([
    apiClient.get<LocalEmailJobResponse>(
      `/dev/emails/${encodeURIComponent(emailJobId)}`,
      config,
    ),
    getSenders(config),
  ]);
  const { job } = response.data;
  const sender = senders.find((candidate) => candidate.id === job.senderId);
  return {
    ...job,
    senderName: sender?.displayName ?? "Test sender",
    senderEmail: "",
  };
}
