import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "./api-client";
import { scheduleEmails } from "./scheduling.service";
import { searchEmails } from "./search.service";
import type { ScheduleEmailInput } from "../types/api";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

describe("local test API adapters", () => {
  it("sends a schedule request with its stable idempotency key", async () => {
    const requests: Array<{
      url?: string;
      method?: string;
      data?: string;
    }> = [];
    const scheduleResult = {
      campaignId: "campaign-test",
      acceptedTestRecipients: 1,
      scheduledJobs: 1,
      schedulingStatus: "scheduled" as const,
      jobs: [],
    };

    apiClient.defaults.adapter = async (config) => {
      requests.push({
        url: config.url,
        method: config.method,
        data: config.data,
      });
      return {
        data: scheduleResult,
        status: 201,
        statusText: "Created",
        headers: new AxiosHeaders(),
        config,
      };
    };

    const input: ScheduleEmailInput = {
      senderId: "sender-test",
      subject: "Fictional test",
      body: "No SMTP delivery in this test.",
      recipients: ["recipient@example.com"],
      startAt: "2030-01-01T00:00:00.000Z",
      delayBetweenEmailsSeconds: 10,
      hourlyLimit: 1,
      idempotencyKey: "frontend-test-idempotency-key",
    };

    await expect(scheduleEmails(input)).resolves.toEqual(scheduleResult);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("/dev/schedule");
    expect(requests[0]?.method).toBe("post");
    expect(JSON.parse(requests[0]?.data ?? "{}")).toMatchObject({
      recipients: ["recipient@example.com"],
      idempotencyKey: input.idempotencyKey,
    });
  });

  it("serializes multi-status search filters as a bounded API request", async () => {
    let requestParams: Record<string, unknown> | undefined;
    apiClient.defaults.adapter = async (config) => {
      requestParams = config.params as Record<string, unknown> | undefined;
      return {
        data: { items: [], total: 0, page: 2, pageSize: 5 },
        status: 200,
        statusText: "OK",
        headers: new AxiosHeaders(),
        config,
      };
    };

    await expect(
      searchEmails({
        statuses: ["SCHEDULED", "DEFERRED"],
        page: 2,
        pageSize: 5,
        sortBy: "scheduledAt",
        sortOrder: "asc",
      }),
    ).resolves.toMatchObject({ total: 0, page: 2, pageSize: 5 });
    expect(requestParams).toMatchObject({
      statuses: "SCHEDULED,DEFERRED",
      page: 2,
      pageSize: 5,
    });
  });

  it("does not expire a session for the expected session probe 401", async () => {
    const dispatch = vi.spyOn(window, "dispatchEvent");
    apiClient.defaults.adapter = async (config) => {
      const response = {
        data: { message: "Unauthorized" },
        status: 401,
        statusText: "Unauthorized",
        headers: new AxiosHeaders(),
        config,
      };
      throw new AxiosError("Unauthorized", "ERR_BAD_REQUEST", config, undefined, response);
    };

    await expect(apiClient.get("/auth/me")).rejects.toMatchObject({
      status: 401,
    });
    expect(
      dispatch.mock.calls.some(
        ([event]) => event.type === "reachinbox:unauthorized",
      ),
    ).toBe(false);

    await expect(apiClient.get("/dev/emails/search")).rejects.toMatchObject({
      status: 401,
    });
    expect(
      dispatch.mock.calls.some(
        ([event]) => event.type === "reachinbox:unauthorized",
      ),
    ).toBe(true);
  });
});
