import type { PaginatedEmails, SearchFilters } from "../types/api";
import { apiClient, type RequestConfig } from "./api-client";
import { requireLocalTestApiMode } from "./local-test-api";

export async function searchEmails(
  filters: SearchFilters,
  config?: RequestConfig,
  authenticated = false,
): Promise<PaginatedEmails> {
  const { statuses, ...singleValueFilters } = filters;
  const requestConfig = {
    ...config,
    params: {
      ...singleValueFilters,
      ...(statuses?.length ? { statuses: statuses.join(",") } : {}),
    },
  };
  if (authenticated) {
    const response = await apiClient.get<PaginatedEmails>(
      "/account/email-jobs/search",
      requestConfig,
    );
    return response.data;
  }
  requireLocalTestApiMode();
  const response = await apiClient.get<PaginatedEmails>(
    "/dev/emails/search",
    requestConfig,
  );
  return response.data;
}
