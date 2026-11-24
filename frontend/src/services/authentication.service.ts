import type { AuthUser } from "../types/api";
import { apiClient, type RequestConfig } from "./api-client";

interface CurrentUserResponse {
  user: AuthUser;
}

export const authenticationService = {
  async currentUser(config?: RequestConfig): Promise<AuthUser> {
    const response = await apiClient.get<CurrentUserResponse>(
      "/auth/me",
      config,
    );
    return response.data.user;
  },

  async logout(): Promise<void> {
    await apiClient.post("/auth/logout");
  },
};
