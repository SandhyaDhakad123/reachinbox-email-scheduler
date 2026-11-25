import type { DeliveryStatusCounts, QueueHealth } from "../types/api";
import { isMockModeEnabled } from "../utils/mode";
import { apiClient, type RequestConfig } from "./api-client";
import { getMockDashboardSummary } from "../mocks/mock-data";
import { requireLocalTestApiMode } from "./local-test-api";

export interface QueueMonitoring {
  queue: QueueHealth;
  deliveryStatusCounts: DeliveryStatusCounts;
}

export async function getQueueMonitoring(
  config?: RequestConfig,
  authenticated = false,
): Promise<QueueMonitoring> {
  if (isMockModeEnabled) {
    const summary = getMockDashboardSummary();
    return {
      queue: summary.queue,
      deliveryStatusCounts: summary.deliveryStatusCounts,
    };
  }
  if (authenticated) {
    const response = await apiClient.get<QueueMonitoring>(
      "/account/queue/monitor",
      config,
    );
    return response.data;
  }
  requireLocalTestApiMode();
  const response = await apiClient.get<QueueMonitoring>(
    "/dev/queue/monitor",
    config,
  );
  return response.data;
}
