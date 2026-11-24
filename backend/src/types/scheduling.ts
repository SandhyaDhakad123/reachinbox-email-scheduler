export interface ScheduleEmailRequest {
  senderId: string;
  subject: string;
  body: string;
  recipients: string[];
  startAt: string;
  delayBetweenEmailsSeconds: number;
  hourlyLimit: number;
  idempotencyKey: string;
}

export interface ScheduledJobSummary {
  id: string;
  recipientEmail: string;
  originalScheduledAt: Date;
  scheduledAt: Date;
  status: string;
}

export interface ScheduleResult {
  campaignId: string;
  acceptedTestRecipients: number;
  scheduledJobs: number;
  schedulingStatus: "scheduled" | "already_scheduled";
  jobs: ScheduledJobSummary[];
}
