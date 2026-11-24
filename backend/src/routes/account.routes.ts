import { Router } from "express";
import { getOwnEmailJob, listOwnEmailJobs } from "../controllers/account.controller";
import { requireAuthenticatedUser } from "../middleware/require-authenticated-user";

const accountRouter = Router();
accountRouter.use(requireAuthenticatedUser);
accountRouter.get("/email-jobs", listOwnEmailJobs);
accountRouter.get("/email-jobs/:emailJobId", getOwnEmailJob);

export default accountRouter;
