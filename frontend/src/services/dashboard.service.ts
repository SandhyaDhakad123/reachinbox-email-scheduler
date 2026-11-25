import type { DashboardSummary } from "../types/api";
import { isMockModeEnabled } from "../utils/mode";
import { apiClient, type RequestConfig } from "./api-client";
import { getMockDashboardSummary } from "../mocks/mock-data";
import { requireLocalTestApiMode } from "./local-test-api";

export async function getDashboardSummary(
  config?: RequestConfig,
  authenticated = false,
): Promise<DashboardSummary> {
  if (isMockModeEnabled) {
    return getMockDashboardSummary();
  }
  if (authenticated) {
    const response = await apiClient.get<DashboardSummary>(
      "/account/dashboard/summary",
      config,
    );
    return response.data;
  }
  requireLocalTestApiMode();
  const response = await apiClient.get<DashboardSummary>(
    "/dev/dashboard/summary",
    config,
  );
  return response.data;
}
