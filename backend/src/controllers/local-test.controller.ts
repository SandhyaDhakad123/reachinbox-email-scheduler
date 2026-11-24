import type { Request, Response } from "express";
import { EmailJobStatus } from "../generated/prisma/enums";
import { prisma } from "../config/prisma";
import { HttpError } from "../services/http-error";
import { getLocalTestOwner } from "../services/local-test-owner.service";
import { scheduleTestEmails } from "../services/scheduling.service";

export async function listLocalSenders(
  _request: Request,
  response: Response,
): Promise<void> {
  const { id: ownerUserId } = await getLocalTestOwner();
  const senders = await prisma.sender.findMany({
    where: { ownerUserId, isActive: true },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      displayName: true,
      emailAddress: true,
      hourlyLimit: true,
      minimumDelaySeconds: true,
    },
  });

  response.status(200).json({ senders });
}

export async function scheduleLocalEmails(
  request: Request,
  response: Response,
): Promise<void> {
  const result = await scheduleTestEmails(request.body);
  response.status(result.schedulingStatus === "scheduled" ? 201 : 200).json(result);
}

export async function listLocalScheduledEmails(
  _request: Request,
  response: Response,
): Promise<void> {
  const { id: ownerUserId } = await getLocalTestOwner();
  const jobs = await prisma.emailJob.findMany({
    where: {
      ownerUserId,
      status: {
        in: [
          EmailJobStatus.SCHEDULED,
          EmailJobStatus.DEFERRED,
          EmailJobStatus.PROCESSING,
          EmailJobStatus.RECONCILIATION_REQUIRED,
        ],
      },
    },
    orderBy: [{ scheduledAt: "asc" }, { sequenceNumber: "asc" }],
    take: 50,
    select: {
      id: true,
      campaignId: true,
      senderId: true,
      recipientEmail: true,
      subject: true,
      originalScheduledAt: true,
      scheduledAt: true,
      status: true,
      attemptCount: true,
      lastError: true,
    },
  });

  response.status(200).json({ jobs });
}

export async function listLocalSentEmails(
  _request: Request,
  response: Response,
): Promise<void> {
  const { id: ownerUserId } = await getLocalTestOwner();
  const jobs = await prisma.emailJob.findMany({
    where: { ownerUserId, status: EmailJobStatus.SENT },
    orderBy: [{ sentAt: "desc" }, { sequenceNumber: "asc" }],
    take: 50,
    select: {
      id: true,
      campaignId: true,
      recipientEmail: true,
      subject: true,
      scheduledAt: true,
      sentAt: true,
      smtpMessageId: true,
      etherealPreviewUrl: true,
    },
  });

  response.status(200).json({ jobs });
}

export async function getLocalEmailJob(
  request: Request,
  response: Response,
): Promise<void> {
  const { id: ownerUserId } = await getLocalTestOwner();
  const emailJobId = request.params.emailJobId;
  if (typeof emailJobId !== "string") {
    throw new HttpError(400, "A single email job ID is required.");
  }

  const job = await prisma.emailJob.findFirst({
    where: { id: emailJobId, ownerUserId },
    select: {
      id: true,
      campaignId: true,
      senderId: true,
      recipientEmail: true,
      subject: true,
      body: true,
      originalScheduledAt: true,
      scheduledAt: true,
      sentAt: true,
      status: true,
      attemptCount: true,
      lastError: true,
      smtpMessageId: true,
      etherealPreviewUrl: true,
      sendAttempts: {
        orderBy: { attemptNumber: "asc" },
        select: {
          attemptNumber: true,
          status: true,
          startedAt: true,
          completedAt: true,
          smtpMessageId: true,
          errorDetails: true,
        },
      },
    },
  });

  if (!job) {
    throw new HttpError(404, "Email job was not found.");
  }

  response.status(200).json({ job });
}
