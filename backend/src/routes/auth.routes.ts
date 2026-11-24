import { Router } from "express";
import { GoogleAuthController, type AuthRouterOptions } from "../controllers/auth.controller";

export function createAuthRouter(options: AuthRouterOptions = {}): Router {
  const controller = new GoogleAuthController(options);
  const router = Router();

  router.get("/google", controller.start);
  router.get("/google/callback", controller.callback);
  router.get("/me", controller.me);
  router.post("/logout", controller.logout);

  return router;
}
