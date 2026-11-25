import axios, {
  AxiosError,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
} from "axios";
import type { ApiErrorResponse } from "../types/api";

export class ApiError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const configuredBaseUrl =
  import.meta.env.VITE_API_BASE_URL?.trim() ||
  (import.meta.env.PROD ? "/api" : "http://localhost:4000/api");

export const apiBaseUrl = configuredBaseUrl.replace(/\/+$/, "");

export const apiClient = axios.create({
  baseURL: apiBaseUrl,
  withCredentials: true,
  timeout: 12_000,
  headers: { Accept: "application/json" },
});

function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  return typeof value === "object" && value !== null;
}

export function getApiError(error: unknown): ApiError {
  if (axios.isCancel(error)) {
    return new ApiError("Request was cancelled.");
  }
  if (error instanceof AxiosError) {
    const data: unknown = error.response?.data;
    const message =
      isApiErrorResponse(data) && typeof data.message === "string"
        ? data.message
        : error.response
          ? `Request failed with status ${error.response.status}.`
          : "The backend could not be reached.";
    return new ApiError(message, error.response?.status);
  }
  if (error instanceof Error) {
    return new ApiError(error.message);
  }
  return new ApiError("An unexpected API error occurred.");
}

apiClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    const requestUrl =
      error instanceof AxiosError ? error.config?.url ?? "" : "";
    const isSessionProbe = /\/auth\/me(?:$|[?#])/.test(requestUrl);
    if (
      error instanceof AxiosError &&
      error.response?.status === 401 &&
      !isSessionProbe
    ) {
      window.dispatchEvent(new CustomEvent("reachinbox:unauthorized"));
    }
    return Promise.reject(getApiError(error));
  },
);

export type RequestConfig = Pick<AxiosRequestConfig, "signal">;
export type ApiRequestConfig = InternalAxiosRequestConfig;
