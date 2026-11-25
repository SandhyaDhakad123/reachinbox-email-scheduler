import type { Sender } from "../types/api";
import { isMockModeEnabled } from "../utils/mode";
import { apiClient, type RequestConfig } from "./api-client";
import { mockSenders } from "../mocks/mock-data";
import { requireLocalTestApiMode } from "./local-test-api";

interface LocalSenderResponse {
  senders: Array<Omit<Sender, "isConnected">>;
}

export async function getSenders(
  config?: RequestConfig,
  authenticated = false,
): Promise<Sender[]> {
  if (isMockModeEnabled) {
    return mockSenders.map((sender) => ({ ...sender }));
  }
  if (authenticated) {
    const response = await apiClient.get<LocalSenderResponse>(
      "/account/senders",
      config,
    );
    return response.data.senders.map((sender) => ({
      ...sender,
      isConnected: true,
    }));
  }
  requireLocalTestApiMode();
  const response = await apiClient.get<LocalSenderResponse>(
    "/dev/senders",
    config,
  );
  return response.data.senders.map((sender) => ({
    ...sender,
    isConnected: true,
  }));
}

export async function createSimulatedSender(
  config?: RequestConfig,
): Promise<Sender> {
  const response = await apiClient.post<{ sender: Omit<Sender, "isConnected"> }>(
    "/account/senders/simulated",
    undefined,
    config,
  );
  return { ...response.data.sender, isConnected: true };
}
