import { Router } from "express";
import { AuthController, type AuthRouterOptions } from "../controllers/auth.controller";
import {
  createAuthenticationRateLimiter,
  createFailedLoginRateLimiter,
} from "../middleware/auth-rate-limit";
import { requireAuthenticatedUser } from "../middleware/require-authenticated-user";

export function createAuthRouter(options: AuthRouterOptions = {}): Router {
  const controller = new AuthController(options);
  const router = Router();
  const signupRateLimiter = createAuthenticationRateLimiter(
    "signup",
    options.rateLimit,
  );
  const auxiliaryRateLimiter = createAuthenticationRateLimiter(
    "auxiliary",
    options.rateLimit,
  );
  const failedLoginRateLimiter = createFailedLoginRateLimiter(options.rateLimit);

  router.post("/register", signupRateLimiter, controller.register);
  router.post("/login", failedLoginRateLimiter, controller.login);
  router.get("/google", controller.start);
  router.get(
    "/google/reauth",
    auxiliaryRateLimiter,
    controller.startPasswordSetup,
  );
  router.get("/google/callback", controller.callback);
  router.post(
    "/password",
    auxiliaryRateLimiter,
    requireAuthenticatedUser,
    controller.setPassword,
  );
  router.get("/me", controller.me);
  router.post("/logout", controller.logout);

  return router;
}
