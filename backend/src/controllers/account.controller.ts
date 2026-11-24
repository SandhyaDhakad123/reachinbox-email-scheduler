import type { Request, Response } from "express";
import { prisma } from "../config/prisma";
import type { AuthenticatedLocals } from "../middleware/require-authenticated-user";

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
      recipientEmail: true,
      subject: true,
      status: true,
      scheduledAt: true,
      sentAt: true,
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
      recipientEmail: true,
      subject: true,
      status: true,
      scheduledAt: true,
      sentAt: true,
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
