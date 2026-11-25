import { Router } from "express";
import {
  createOwnCampaign,
  createOwnSimulatedSender,
  getOwnDashboardSummary,
  getOwnEmailJob,
  getOwnQueueMonitoring,
  listOwnEmailJobs,
  listOwnSenders,
  searchOwnEmailJobs,
} from "../controllers/account.controller";
import { requireAuthenticatedUser } from "../middleware/require-authenticated-user";

const accountRouter = Router();
accountRouter.use(requireAuthenticatedUser);
accountRouter.get("/dashboard/summary", getOwnDashboardSummary);
accountRouter.get("/queue/monitor", getOwnQueueMonitoring);
accountRouter.get("/senders", listOwnSenders);
accountRouter.post("/senders/simulated", createOwnSimulatedSender);
accountRouter.post("/campaigns", createOwnCampaign);
accountRouter.get("/email-jobs/search", searchOwnEmailJobs);
accountRouter.get("/email-jobs", listOwnEmailJobs);
accountRouter.get("/email-jobs/:emailJobId", getOwnEmailJob);

export default accountRouter;
