import type { ScheduleEmailInput, ScheduleResult } from "../types/api";
import { addMockScheduledEmails } from "../mocks/mock-data";
import {
  isLocalTestModeEnabled,
  isMockModeEnabled,
} from "../utils/mode";
import { apiClient, ApiError } from "./api-client";

export async function scheduleEmails(
  input: ScheduleEmailInput,
  authenticated = false,
): Promise<ScheduleResult> {
  if (authenticated) {
    const response = await apiClient.post<ScheduleResult>(
      "/account/campaigns",
      input,
    );
    return response.data;
  }
  if (!isMockModeEnabled && !isLocalTestModeEnabled) {
    throw new ApiError(
      "Test scheduling is available only in explicitly enabled local development mode.",
    );
  }

  if (isMockModeEnabled) {
    const jobs = addMockScheduledEmails(input);
    return {
      campaignId: jobs[0]?.campaignId ?? `mock-campaign-${crypto.randomUUID()}`,
      acceptedTestRecipients: jobs.length,
      scheduledJobs: jobs.length,
      schedulingStatus: "scheduled",
      jobs: jobs.map((job) => ({
        id: job.id,
        recipientEmail: job.recipientEmail,
        originalScheduledAt: job.originalScheduledAt,
        scheduledAt: job.scheduledAt,
        status: job.status,
      })),
    };
  }

  const response = await apiClient.post<ScheduleResult>(
    "/dev/schedule",
    input,
  );
  return response.data;
}
