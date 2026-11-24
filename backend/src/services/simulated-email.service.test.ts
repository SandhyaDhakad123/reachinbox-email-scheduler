import assert from "node:assert/strict";
import { test } from "node:test";
import { EmailJobStatus } from "../generated/prisma/enums";
import type { EmailJob, Sender } from "../generated/prisma/client";
import { DeliveryError } from "./delivery-error";
import { simulatedEmailDelivery } from "./simulated-email.service";

function createEmailJob(recipientEmail = "phase14-unit@example.com"): EmailJob {
  const now = new Date();
  return {
    id: "phase14-simulated-email-test",
    ownerUserId: "phase14-test-owner",
    campaignId: "phase14-test-campaign",
    senderId: "phase14-test-sender",
    recipientEmail,
    subject: "Simulated transport test",
    body: "Synthetic body for the simulated transport test.",
    originalScheduledAt: now,
    scheduledAt: now,
    sentAt: null,
    deliverySlotAt: null,
    status: EmailJobStatus.SCHEDULED,
    queueJobId: null,
    idempotencyKey: "phase14-simulated-email-idempotency",
    sequenceNumber: 1,
    attemptCount: 0,
    lastError: null,
    smtpMessageId: null,
    etherealPreviewUrl: null,
    createdAt: now,
    updatedAt: now,
  };
}

function createSender(smtpCredentialRef: string): Sender {
  const now = new Date();
  return {
    id: "phase14-test-sender",
    ownerUserId: "phase14-test-owner",
    displayName: "Synthetic test sender",
    emailAddress: "sender@example.com",
    smtpUsername: "synthetic-test-account",
    smtpCredentialRef,
    hourlyLimit: 1,
    minimumDelaySeconds: 0,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

test("simulated delivery accepts an Ethereal test sender without SMTP", async () => {
  const result = await simulatedEmailDelivery.send(
    createEmailJob(),
    createSender("ethereal:synthetic-test-account"),
  );

  assert.equal(result.messageId, "simulated-phase14-simulated-email-test");
  assert.equal(result.previewUrl, null);
});

test("simulated delivery continues to accept a simulated sender", async () => {
  const result = await simulatedEmailDelivery.send(
    createEmailJob(),
    createSender("simulated:synthetic-test-account"),
  );

  assert.equal(result.messageId, "simulated-phase14-simulated-email-test");
});

test("simulated delivery rejects non-test sender references", async () => {
  await assert.rejects(
    simulatedEmailDelivery.send(
      createEmailJob(),
      createSender("unrecognized:synthetic-test-account"),
    ),
    (error: unknown) =>
      error instanceof DeliveryError && error.kind === "permanent",
  );
});
