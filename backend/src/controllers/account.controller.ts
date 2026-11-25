import type { Request, Response } from "express";
import { prisma } from "../config/prisma";
import type { AuthenticatedLocals } from "../middleware/require-authenticated-user";
import { HttpError } from "../services/http-error";
import {
  parseEmailSearchFilters,
  searchEmailJobs,
} from "../services/email-search.service";
import {
  getDashboardSummary,
  getQueueMonitoring,
} from "../services/queue-monitoring.service";
import { scheduleOwnedTestEmails } from "../services/scheduling.service";

export async function getOwnDashboardSummary(
  _request: Request,
  response: Response<unknown, AuthenticatedLocals>,
): Promise<void> {
  const summary = await getDashboardSummary(response.locals.authUser.id);
  response.status(200).json(summary);
}

export async function getOwnQueueMonitoring(
  _request: Request,
  response: Response<unknown, AuthenticatedLocals>,
): Promise<void> {
  const summary = await getQueueMonitoring(response.locals.authUser.id);
  response.status(200).json(summary);
}

export async function searchOwnEmailJobs(
  request: Request,
  response: Response<unknown, AuthenticatedLocals>,
): Promise<void> {
  const filters = parseEmailSearchFilters(request.query);
  const result = await searchEmailJobs(
    response.locals.authUser.id,
    filters,
  );
  response.status(200).json(result);
}

export async function listOwnSenders(
  _request: Request,
  response: Response<unknown, AuthenticatedLocals>,
): Promise<void> {
  const senders = await prisma.sender.findMany({
    where: {
      ownerUserId: response.locals.authUser.id,
      isActive: true,
    },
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

export async function createOwnSimulatedSender(
  _request: Request,
  response: Response<unknown, AuthenticatedLocals>,
): Promise<void> {
  if (process.env.EMAIL_DELIVERY_MODE !== "simulated") {
    throw new HttpError(
      503,
      "A simulated sender requires EMAIL_DELIVERY_MODE=simulated.",
    );
  }

  const ownerUserId = response.locals.authUser.id;
  const emailAddress = `test-sender-${ownerUserId.slice(0, 12)}@example.com`;
  const sender = await prisma.sender.upsert({
    where: {
      ownerUserId_emailAddress: { ownerUserId, emailAddress },
    },
    update: { isActive: true },
    create: {
      ownerUserId,
      displayName: "ReachInbox simulated test sender",
      emailAddress,
      smtpUsername: "simulated",
      smtpCredentialRef: `simulated:${ownerUserId}`,
      hourlyLimit: 5,
      minimumDelaySeconds: 10,
    },
    select: {
      id: true,
      displayName: true,
      emailAddress: true,
      hourlyLimit: true,
      minimumDelaySeconds: true,
    },
  });
  response.status(201).json({ sender });
}

export async function createOwnCampaign(
  request: Request,
  response: Response<unknown, AuthenticatedLocals>,
): Promise<void> {
  const result = await scheduleOwnedTestEmails(
    request.body,
    response.locals.authUser.id,
  );
  response.status(result.schedulingStatus === "scheduled" ? 201 : 200).json(result);
}

export async function listOwnEmailJobs(
  _request: Request,
  response: Response<unknown, AuthenticatedLocals>,
): Promise<void> {
  const user = response.locals.authUser;
  const jobs = await prisma.emailJob.findMany({
    where: { ownerUserId: user.id },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 100,
    select: {
      id: true,
      senderId: true,
      body: true,
      recipientEmail: true,
      subject: true,
      status: true,
      originalScheduledAt: true,
      scheduledAt: true,
      sentAt: true,
      attemptCount: true,
      lastError: true,
      etherealPreviewUrl: true,
      sender: {
        select: {
          displayName: true,
          emailAddress: true,
        },
      },
      createdAt: true,
      updatedAt: true,
    },
  });
  response.status(200).json({ items: jobs });
}

export async function getOwnEmailJob(
  request: Request<{ emailJobId: string }>,
  response: Response<unknown, AuthenticatedLocals>,
): Promise<void> {
  const job = await prisma.emailJob.findFirst({
    where: {
      id: request.params.emailJobId,
      ownerUserId: response.locals.authUser.id,
    },
    select: {
      id: true,
      senderId: true,
      body: true,
      recipientEmail: true,
      subject: true,
      status: true,
      originalScheduledAt: true,
      scheduledAt: true,
      sentAt: true,
      attemptCount: true,
      lastError: true,
      etherealPreviewUrl: true,
      sender: {
        select: {
          displayName: true,
          emailAddress: true,
        },
      },
      createdAt: true,
      updatedAt: true,
    },
  });
  if (!job) {
    response.status(404).json({
      success: false,
      message: "Email job not found.",
    });
    return;
  }
  response.status(200).json({ job });
}
