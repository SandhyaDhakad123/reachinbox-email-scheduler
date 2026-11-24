import type { Sender } from "../types/api";
import { isMockModeEnabled } from "../utils/mode";
import { apiClient, type RequestConfig } from "./api-client";
import { mockSenders } from "../mocks/mock-data";
import { requireLocalTestApiMode } from "./local-test-api";

interface LocalSenderResponse {
  senders: Array<Omit<Sender, "isConnected">>;
}

export async function getSenders(config?: RequestConfig): Promise<Sender[]> {
  if (isMockModeEnabled) {
    return mockSenders.map((sender) => ({ ...sender }));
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
