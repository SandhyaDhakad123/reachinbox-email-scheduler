import cors from "cors";
import dotenv from "dotenv";
import express, {
  type Express,
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { createSessionMiddleware, type SessionMiddlewareOptions } from "./config/session";
import localTestRouter from "./routes/local-test.routes";
import accountRouter from "./routes/account.routes";
import { createAuthRouter } from "./routes/auth.routes";
import { createSlackRouter } from "./routes/slack.routes";
import type { AuthRouterOptions } from "./controllers/auth.controller";
import type { SlackRouterOptions } from "./controllers/slack.controller";
import { HttpError } from "./services/http-error";
import { errorMessage } from "./utils/safe-error";

dotenv.config();

export interface AppOptions {
  session?: SessionMiddlewareOptions;
  auth?: AuthRouterOptions;
  slack?: SlackRouterOptions;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const frontendOrigin =
    process.env.FRONTEND_URL?.trim() || "http://localhost:5173";

  if (process.env.NODE_ENV === "production") {
    app.set("trust proxy", 1);
  }

  app.use(
    cors({
      origin: frontendOrigin,
      credentials: true,
    }),
  );
  app.use("/api", (_request: Request, response: Response, next: NextFunction) => {
    response.setHeader("Cache-Control", "no-store, max-age=0");
    next();
  });
  app.use(express.json());
  app.use(createSessionMiddleware(options.session));

  app.get("/", (_request: Request, response: Response) => {
    response.status(200).json({
      success: true,
      message: "ReachInbox Backend is Running",
    });
  });

  app.get("/api/health", (_request: Request, response: Response) => {
    response.status(200).json({
      status: "OK",
      service: "Email Scheduler API",
    });
  });

  app.use("/api/auth", createAuthRouter(options.auth));
  app.use("/api/account", accountRouter);
  app.use("/api/slack", createSlackRouter(options.slack));
  app.use("/api/dev", localTestRouter);

  app.use((_request: Request, response: Response) => {
    response.status(404).json({
      success: false,
      message: "Route not found",
    });
  });

  const errorHandler: ErrorRequestHandler = (
    error: unknown,
    _request: Request,
    response: Response,
    _next: NextFunction,
  ) => {
    const parserStatus =
      typeof error === "object" && error !== null && "status" in error
        ? error.status
        : undefined;
    const statusCode =
      error instanceof HttpError
        ? error.statusCode
        : typeof parserStatus === "number" &&
            (parserStatus === 400 || parserStatus === 413)
          ? parserStatus
          : 500;
    const message =
      error instanceof HttpError
        ? error.message
        : statusCode === 400
          ? "Invalid request body."
          : statusCode === 413
            ? "Request body is too large."
            : "An unexpected error occurred.";

    if (statusCode === 500) {
      console.error(`[api] ${errorMessage(error)}`);
    }

    response.status(statusCode).json({
      success: false,
      message,
    });
  };

  app.use(errorHandler);
  return app;
}

const app = createApp();

export default app;
