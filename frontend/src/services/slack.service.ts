import type { SlackConnectionState } from "../types/api";
import { apiClient, type RequestConfig } from "./api-client";

export async function getSlackConnection(
  config?: RequestConfig,
): Promise<SlackConnectionState> {
  const response = await apiClient.get<SlackConnectionState>(
    "/slack/status",
    config,
  );
  return response.data;
}

export async function disconnectSlack(): Promise<{
  disconnected: boolean;
  tokenRevoked: boolean;
}> {
  const response = await apiClient.post<{
    disconnected: boolean;
    tokenRevoked: boolean;
  }>("/slack/disconnect");
  return response.data;
}

export function startSlackConnection(channelId: string): void {
  const url = new URL(`${apiClient.defaults.baseURL}/slack/connect`);
  url.searchParams.set("channelId", channelId);
  window.location.assign(url.href);
}
