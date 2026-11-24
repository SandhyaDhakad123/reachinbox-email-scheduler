import type { PaginatedEmails, SearchFilters } from "../types/api";
import { apiClient, type RequestConfig } from "./api-client";
import { requireLocalTestApiMode } from "./local-test-api";

export async function searchEmails(
  filters: SearchFilters,
  config?: RequestConfig,
): Promise<PaginatedEmails> {
  requireLocalTestApiMode();
  const { statuses, ...singleValueFilters } = filters;
  const response = await apiClient.get<PaginatedEmails>(
    "/dev/emails/search",
    {
      ...config,
      params: {
        ...singleValueFilters,
        ...(statuses?.length ? { statuses: statuses.join(",") } : {}),
      },
    },
  );
  return response.data;
}
