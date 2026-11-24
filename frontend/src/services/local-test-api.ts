import { isLocalTestModeEnabled } from "../utils/mode";
import { ApiError } from "./api-client";

export function requireLocalTestApiMode(): void {
  if (!isLocalTestModeEnabled) {
    throw new ApiError(
      "This API is available only in explicitly enabled local development mode.",
    );
  }
}
