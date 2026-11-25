export type EmailStatus =
  | "SCHEDULED"
  | "DEFERRED"
  | "PROCESSING"
  | "SENT"
  | "FAILED"
  | "RECONCILIATION_REQUIRED"
  | "CANCELLED";

export type EmailView = "scheduled" | "sent" | "failed";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  hasGoogleAccount: boolean;
  hasPassword: boolean;
}

export interface Sender {
  id: string;
  displayName: string;
  emailAddress: string;
  hourlyLimit: number;
  minimumDelaySeconds: number;
  isConnected: boolean;
}

export interface EmailRecord {
  id: string;
  campaignId: string;
  senderId: string;
  senderName: string;
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  body: string;
  originalScheduledAt: string;
  scheduledAt: string;
  sentAt: string | null;
  status: EmailStatus;
  attemptCount: number;
  lastError: string | null;
  etherealPreviewUrl: string | null;
}

export interface DeliveryStatusCounts {
  SCHEDULED: number;
  PROCESSING: number;
  DEFERRED: number;
  SENT: number;
  FAILED: number;
  RECONCILIATION_REQUIRED: number;
  CANCELLED: number;
}

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  completed: number;
  failed: number;
  prioritized: number;
}

export interface QueueHealth {
  name: string;
  health: "healthy" | "unavailable";
  counts: QueueCounts | null;
}

export interface SenderStatusSummary {
  senderId: string;
  displayName: string;
  senderEmail: string;
  statuses: DeliveryStatusCounts;
}

export interface DashboardSummary {
  totalScheduled: number;
  pending: number;
  processing: number;
  sent: number;
  failed: number;
  reconciliationRequired: number;
  deliveryStatusCounts: DeliveryStatusCounts;
  senderStatuses: SenderStatusSummary[];
  queue: QueueHealth;
  elasticsearch: {
    status: "healthy" | "unavailable";
    clusterStatus?: string;
  };
}

export interface SearchFilters {
  subject?: string;
  recipientEmail?: string;
  body?: string;
  senderId?: string;
  status?: EmailStatus;
  statuses?: EmailStatus[];
  scheduledFrom?: string;
  scheduledTo?: string;
  page?: number;
  pageSize?: number;
  sortBy?: "scheduledAt" | "sentAt" | "createdAt" | "updatedAt" | "subject" | "status";
  sortOrder?: "asc" | "desc";
}

export interface PaginatedEmails {
  items: EmailSearchDocument[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PaginatedEmailRecords {
  items: EmailRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface EmailSearchDocument {
  emailJobId: string;
  campaignId: string;
  userId: string;
  senderId: string;
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  body: string;
  status: EmailStatus;
  scheduledAt: string;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleEmailInput {
  senderId: string;
  subject: string;
  body: string;
  recipients: string[];
  startAt: string;
  delayBetweenEmailsSeconds: number;
  hourlyLimit: number;
  idempotencyKey: string;
}

export interface ScheduleResult {
  campaignId: string;
  acceptedTestRecipients: number;
  scheduledJobs: number;
  schedulingStatus: "scheduled" | "already_scheduled";
  jobs: Array<{
    id: string;
    recipientEmail: string;
    originalScheduledAt: string;
    scheduledAt: string;
    status: string;
  }>;
}

export interface SlackConnectionState {
  connected: boolean;
  connection: {
    workspaceId: string;
    workspaceName: string | null;
    testChannelId: string;
    status: "CONNECTED" | "DISCONNECTED" | "ERROR";
    connectedAt: string | null;
  } | null;
}

export interface ApiErrorResponse {
  success?: false;
  message?: string;
}
