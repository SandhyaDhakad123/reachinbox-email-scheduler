import { Router } from "express";
import { SlackController, type SlackRouterOptions } from "../controllers/slack.controller";
import { requireAuthenticatedUser } from "../middleware/require-authenticated-user";

export function createSlackRouter(options: SlackRouterOptions = {}): Router {
  const controller = new SlackController(options);
  const router = Router();

  router.use(requireAuthenticatedUser);
  router.get("/connect", controller.connect);
  router.get("/callback", controller.callback);
  router.get("/status", controller.status);
  router.post("/disconnect", controller.disconnect);
  router.post("/test-notification", controller.testNotification);

  return router;
}
