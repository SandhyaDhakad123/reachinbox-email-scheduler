import type { AuthUser } from "../types/api";
import { apiClient, type RequestConfig } from "./api-client";

interface CurrentUserResponse {
  user: AuthUser;
}

interface AuthenticationResponse {
  user: AuthUser;
}

export const authenticationService = {
  async register(email: string, password: string): Promise<void> {
    await apiClient.post("/auth/register", { email, password });
  },

  async login(email: string, password: string): Promise<AuthUser> {
    const response = await apiClient.post<AuthenticationResponse>(
      "/auth/login",
      { email, password },
    );
    return response.data.user;
  },

  async currentUser(config?: RequestConfig): Promise<AuthUser> {
    const response = await apiClient.get<CurrentUserResponse>(
      "/auth/me",
      config,
    );
    return response.data.user;
  },

  async setPassword(password: string): Promise<AuthUser> {
    const response = await apiClient.post<AuthenticationResponse>(
      "/auth/password",
      { password },
    );
    return response.data.user;
  },

  async logout(): Promise<void> {
    await apiClient.post("/auth/logout");
  },
};
