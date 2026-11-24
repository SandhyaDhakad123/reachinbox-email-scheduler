import type {
  DashboardSummary,
  DeliveryStatusCounts,
  EmailRecord,
  EmailStatus,
  Sender,
} from "../types/api";

const now = Date.now();

export const mockSenders: Sender[] = [
  {
    id: "mock-sender-primary",
    displayName: "Primary test sender",
    emailAddress: "primary-sandbox@example.com",
    hourlyLimit: 5,
    minimumDelaySeconds: 10,
    isConnected: true,
  },
  {
    id: "mock-sender-secondary",
    displayName: "Secondary test sender",
    emailAddress: "secondary-sandbox@example.com",
    hourlyLimit: 5,
    minimumDelaySeconds: 10,
    isConnected: true,
  },
];

const examples: Array<{
  status: EmailStatus;
  offsetHours: number;
  subject: string;
  senderIndex: number;
}> = [
  { status: "SCHEDULED", offsetHours: 3, subject: "Welcome to the sandbox", senderIndex: 0 },
  { status: "SCHEDULED", offsetHours: 7, subject: "Your onboarding checklist", senderIndex: 0 },
  { status: "SCHEDULED", offsetHours: 12, subject: "Product update preview", senderIndex: 1 },
  { status: "DEFERRED", offsetHours: 14, subject: "A quick follow-up", senderIndex: 1 },
  { status: "SCHEDULED", offsetHours: 20, subject: "April product notes", senderIndex: 0 },
  { status: "PROCESSING", offsetHours: 1, subject: "Your sample report", senderIndex: 1 },
  { status: "RECONCILIATION_REQUIRED", offsetHours: -1, subject: "Review delivery outcome", senderIndex: 0 },
  { status: "SENT", offsetHours: -2, subject: "Thanks for trying ReachInbox", senderIndex: 0 },
  { status: "SENT", offsetHours: -5, subject: "A sample campaign recap", senderIndex: 1 },
  { status: "SENT", offsetHours: -9, subject: "Your sandbox is ready", senderIndex: 0 },
  { status: "SENT", offsetHours: -18, subject: "Weekly activity summary", senderIndex: 1 },
  { status: "FAILED", offsetHours: -25, subject: "Sample address validation", senderIndex: 1 },
  { status: "DEFERRED", offsetHours: 28, subject: "A reminder for your demo", senderIndex: 0 },
  { status: "FAILED", offsetHours: -40, subject: "Test-only delivery notice", senderIndex: 0 },
  { status: "SCHEDULED", offsetHours: 36, subject: "Upcoming sandbox event", senderIndex: 1 },
  { status: "SENT", offsetHours: -50, subject: "ReachInbox getting started", senderIndex: 0 },
];

export const mockEmailRecords: EmailRecord[] = examples.map(
  (example, index) => {
    const sender = mockSenders[example.senderIndex]!;
    const scheduledAt = new Date(now + example.offsetHours * 3_600_000);
    const sentAt =
      example.status === "SENT"
        ? new Date(scheduledAt.getTime() + 2 * 60_000).toISOString()
        : null;

    return {
      id: `mock-email-${String(index + 1).padStart(3, "0")}`,
      campaignId: `mock-campaign-${String(Math.floor(index / 4) + 1).padStart(2, "0")}`,
      senderId: sender.id,
      senderName: sender.displayName,
      senderEmail: sender.emailAddress,
      recipientEmail: `contact${index + 1}@example.com`,
      subject: example.subject,
      body: `Hello,\n\nThis is fictional preview content for test email ${index + 1}. No message has been delivered.\n\nReachInbox demo`,
      originalScheduledAt: scheduledAt.toISOString(),
      scheduledAt: scheduledAt.toISOString(),
      sentAt,
      status: example.status,
      attemptCount: example.status === "FAILED" ? 2 : example.status === "SENT" ? 1 : 0,
      lastError:
        example.status === "FAILED"
          ? "Simulated delivery failed. No real email was sent."
          : example.status === "RECONCILIATION_REQUIRED"
            ? "Simulated outcome needs manual review."
            : null,
      etherealPreviewUrl: null,
    };
  },
);

function getStatusCounts(records: EmailRecord[]): DeliveryStatusCounts {
  const counts: DeliveryStatusCounts = {
    SCHEDULED: 0,
    PROCESSING: 0,
    DEFERRED: 0,
    SENT: 0,
    FAILED: 0,
    RECONCILIATION_REQUIRED: 0,
    CANCELLED: 0,
  };
  for (const record of records) {
    counts[record.status] += 1;
  }
  return counts;
}

function buildDashboardSummary(): DashboardSummary {
  const deliveryStatusCounts = getStatusCounts(mockEmailRecords);
  const senderStatuses = mockSenders.map((sender) => {
    const senderRecords = mockEmailRecords.filter(
      (record) => record.senderId === sender.id,
    );
    return {
      senderId: sender.id,
      displayName: sender.displayName,
      senderEmail: sender.emailAddress,
      statuses: getStatusCounts(senderRecords),
    };
  });

  return {
    totalScheduled: mockEmailRecords.length,
    pending: deliveryStatusCounts.SCHEDULED + deliveryStatusCounts.DEFERRED,
    processing: deliveryStatusCounts.PROCESSING,
    sent: deliveryStatusCounts.SENT,
    failed: deliveryStatusCounts.FAILED,
    reconciliationRequired: deliveryStatusCounts.RECONCILIATION_REQUIRED,
    deliveryStatusCounts,
    senderStatuses,
    queue: {
      name: "reachinbox-test-emails",
      health: "healthy",
      counts: {
        waiting: 5,
        active: 1,
        delayed: 2,
        completed: 4,
        failed: 1,
        prioritized: 0,
      },
    },
    elasticsearch: { status: "healthy", clusterStatus: "green" },
  };
}

export const mockDashboardSummary = buildDashboardSummary();

export function getMockDashboardSummary(): DashboardSummary {
  return buildDashboardSummary();
}

export function getMockEmailRecords(): EmailRecord[] {
  return mockEmailRecords.map((record) => ({ ...record }));
}

export function getMockEmailsByView(view: "scheduled" | "sent" | "failed"): EmailRecord[] {
  const statuses: Record<typeof view, EmailStatus[]> = {
    scheduled: [
      "SCHEDULED",
      "DEFERRED",
      "PROCESSING",
      "RECONCILIATION_REQUIRED",
    ],
    sent: ["SENT"],
    failed: ["FAILED", "RECONCILIATION_REQUIRED"],
  };
  return getMockEmailRecords().filter((record) => statuses[view].includes(record.status));
}

export function addMockScheduledEmails(input: {
  senderId: string;
  subject: string;
  body: string;
  recipients: string[];
  startAt: string;
}): EmailRecord[] {
  const sender = mockSenders.find((item) => item.id === input.senderId);
  if (!sender) {
    throw new Error("Choose an available test sender.");
  }

  const campaignId = `mock-campaign-${crypto.randomUUID()}`;
  const created = input.recipients.map((recipientEmail, index) => {
    const scheduledAt = new Date(
      new Date(input.startAt).getTime() + index * 10_000,
    ).toISOString();
    return {
      id: `mock-email-${crypto.randomUUID()}`,
      campaignId,
      senderId: sender.id,
      senderName: sender.displayName,
      senderEmail: sender.emailAddress,
      recipientEmail,
      subject: input.subject,
      body: input.body,
      originalScheduledAt: scheduledAt,
      scheduledAt,
      sentAt: null,
      status: "SCHEDULED" as const,
      attemptCount: 0,
      lastError: null,
      etherealPreviewUrl: null,
    };
  });
  mockEmailRecords.unshift(...created);
  return created;
}
