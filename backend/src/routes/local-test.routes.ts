import { Router } from "express";
import {
  getLocalEmailJob,
  listLocalScheduledEmails,
  listLocalSenders,
  listLocalSentEmails,
  scheduleLocalEmails,
} from "../controllers/local-test.controller";
import {
  getLocalDashboardSummary,
  getLocalQueueMonitoring,
  searchLocalEmailJobs,
} from "../controllers/observability.controller";
import { requireLocalTestApi } from "../middleware/require-local-test-api";

const localTestRouter = Router();

localTestRouter.use(requireLocalTestApi);
localTestRouter.get("/senders", listLocalSenders);
localTestRouter.post("/schedule", scheduleLocalEmails);
localTestRouter.get("/emails/scheduled", listLocalScheduledEmails);
localTestRouter.get("/emails/sent", listLocalSentEmails);
localTestRouter.get("/emails/search", searchLocalEmailJobs);
localTestRouter.get("/queue/monitor", getLocalQueueMonitoring);
localTestRouter.get("/dashboard/summary", getLocalDashboardSummary);
localTestRouter.get("/emails/:emailJobId", getLocalEmailJob);

export default localTestRouter;
