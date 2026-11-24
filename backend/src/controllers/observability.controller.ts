import type { Request, Response } from "express";
import { parseEmailSearchFilters, searchEmailJobs } from "../services/email-search.service";
import { getLocalTestOwner } from "../services/local-test-owner.service";
import {
  getDashboardSummary,
  getQueueMonitoring,
} from "../services/queue-monitoring.service";

export async function searchLocalEmailJobs(
  request: Request,
  response: Response,
): Promise<void> {
  const owner = await getLocalTestOwner();
  const filters = parseEmailSearchFilters(request.query);
  const result = await searchEmailJobs(owner.id, filters);
  response.status(200).json(result);
}

export async function getLocalQueueMonitoring(
  _request: Request,
  response: Response,
): Promise<void> {
  const owner = await getLocalTestOwner();
  const result = await getQueueMonitoring(owner.id);
  response.status(200).json(result);
}

export async function getLocalDashboardSummary(
  _request: Request,
  response: Response,
): Promise<void> {
  const owner = await getLocalTestOwner();
  const result = await getDashboardSummary(owner.id);
  response.status(200).json(result);
}
