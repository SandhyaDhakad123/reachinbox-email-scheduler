import type { EmailJob, Sender } from "../generated/prisma/client";
import type {
  EmailDeliveryService,
  EtherealDeliveryResult,
} from "./ethereal-email.service";
import { DeliveryError } from "./delivery-error";
import { getSimulatedDeliveryLatencyMs } from "../config/runtime";

export const simulatedEmailDelivery: EmailDeliveryService = {
  async send(
    emailJob: EmailJob,
    sender: Sender,
  ): Promise<EtherealDeliveryResult> {
    if (
      !sender.smtpCredentialRef.startsWith("simulated:") &&
      !sender.smtpCredentialRef.startsWith("ethereal:")
    ) {
      throw new DeliveryError(
        "permanent",
        "Simulated delivery requires a test sender record.",
      );
    }

    if (!/^[^\s@]+@example\.com$/i.test(emailJob.recipientEmail)) {
      throw new DeliveryError(
        "permanent",
        "Simulated delivery only accepts fictional example.com recipients.",
      );
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, getSimulatedDeliveryLatencyMs());
    });

    return {
      messageId: `simulated-${emailJob.id}`,
      previewUrl: null,
    };
  },
};
