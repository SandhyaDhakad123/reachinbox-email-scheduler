import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import {
  OutboxEventStatus,
  SlackConnectionStatus,
  SlackNotificationType,
} from "../generated/prisma/enums";
import { prisma } from "../config/prisma";
import { areSlackNotificationsEnabled, getSlackTokenEncryptionKey } from "../config/slack";
import type { AuthenticatedLocals } from "../middleware/require-authenticated-user";
import {
  buildSlackNotificationText,
  enqueueManualSlackNotification,
  enforceSlackTestNotificationRateLimit,
  getSlackNotificationIdempotencyKey,
  SlackNotificationValidationError,
} from "../services/slack-notification.service";
import {
  slackWebOAuthProvider,
  type SlackOAuthProvider,
} from "../services/slack-oauth.service";
import { encryptSlackToken, decryptSlackToken } from "../utils/slack-token-crypto";

const SLACK_STATE_TTL_MS = 10 * 60 * 1000;

export interface SlackRouterOptions {
  provider?: SlackOAuthProvider;
  stateTtlMs?: number;
}

function randomState(): string {
  return randomBytes(32).toString("base64url");
}

function stateMatches(expected: string, actual: string): boolean {
  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(actual);
  return (
    expectedBuffer.length === actualBuffer.length &&
    timingSafeEqual(expectedBuffer, actualBuffer)
  );
}

function queryString(request: Request, name: string): string | undefined {
  const value = request.query[name];
  return typeof value === "string" ? value : undefined;
}

function saveSession(request: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    request.session.save((error) => (error ? reject(error) : resolve()));
  });
}

function clearSlackTransaction(request: Request): Promise<void> {
  delete request.session.slackOAuth;
  return saveSession(request);
}

function frontendUrl(): URL {
  const url = new URL(
    process.env.FRONTEND_URL?.trim() || "http://localhost:5173",
  );
  if (
    !["http:", "https:"].includes(url.protocol) ||
    (process.env.NODE_ENV === "production" && url.protocol !== "https:")
  ) {
    throw new Error("Frontend redirect configuration is invalid.");
  }
  return url;
}

function isSlackNotificationType(
  value: unknown,
): value is SlackNotificationType {
  return (
    typeof value === "string" &&
    Object.values(SlackNotificationType).includes(
      value as SlackNotificationType,
    )
  );
}

function singleHeader(
  request: Request,
  name: string,
): string | undefined {
  const value = request.get(name);
  return value?.trim();
}

export class SlackController {
  private readonly provider: SlackOAuthProvider;
  private readonly stateTtlMs: number;

  constructor(options: SlackRouterOptions = {}) {
    this.provider = options.provider ?? slackWebOAuthProvider;
    this.stateTtlMs = options.stateTtlMs ?? SLACK_STATE_TTL_MS;
  }

  connect = async (
    request: Request,
    response: Response<unknown, AuthenticatedLocals>,
  ): Promise<void> => {
    if (!this.provider.isConfigured()) {
      response.status(503).json({
        success: false,
        message: "Slack OAuth is not configured.",
      });
      return;
    }

    try {
      getSlackTokenEncryptionKey();
    } catch {
      response.status(503).json({
        success: false,
        message: "Slack token encryption is not configured.",
      });
      return;
    }

    const channelId = queryString(request, "channelId");
    if (!channelId || !/^([CG])[A-Z0-9]{2,30}$/.test(channelId)) {
      response.status(400).json({
        success: false,
        message: "Select a valid Slack test channel ID.",
      });
      return;
    }

    const state = randomState();
    request.session.slackOAuth = {
      state,
      ownerUserId: response.locals.authUser.id,
      channelId,
      createdAt: Date.now(),
    };
    await saveSession(request);
    response.redirect(302, this.provider.createAuthorizationUrl(state));
  };

  callback = async (
    request: Request,
    response: Response<unknown, AuthenticatedLocals>,
  ): Promise<void> => {
    if (!this.provider.isConfigured()) {
      response.status(503).json({
        success: false,
        message: "Slack OAuth is not configured.",
      });
      return;
    }

    const transaction = request.session.slackOAuth;
    const state = queryString(request, "state");
    if (
      !transaction ||
      transaction.ownerUserId !== response.locals.authUser.id ||
      !state ||
      Date.now() - transaction.createdAt > this.stateTtlMs ||
      !stateMatches(transaction.state, state)
    ) {
      await clearSlackTransaction(request);
      response.status(400).json({
        success: false,
        message: "The Slack authorization request is invalid or expired.",
      });
      return;
    }

    if (queryString(request, "error")) {
      await clearSlackTransaction(request);
      response.status(401).json({
        success: false,
        message: "Slack connection was not authorized.",
      });
      return;
    }

    const code = queryString(request, "code");
    if (!code) {
      await clearSlackTransaction(request);
      response.status(400).json({
        success: false,
        message: "The Slack authorization callback is missing a code.",
      });
      return;
    }

    await clearSlackTransaction(request);
    let grant;
    try {
      grant = await this.provider.exchangeAuthorizationCode(code);
    } catch {
      console.warn("[slack:oauth] Authorization callback rejected.");
      response.status(401).json({
        success: false,
        message: "Slack connection could not be verified.",
      });
      return;
    }

    const oauthTokenCiphertext = encryptSlackToken(
      grant.accessToken,
      response.locals.authUser.id,
    );
    await prisma.slackConnection.upsert({
      where: { ownerUserId: response.locals.authUser.id },
      create: {
        ownerUserId: response.locals.authUser.id,
        workspaceId: grant.workspaceId,
        workspaceName: grant.workspaceName,
        channelId: transaction.channelId,
        oauthTokenCiphertext,
        status: SlackConnectionStatus.CONNECTED,
        connectedAt: new Date(),
      },
      update: {
        workspaceId: grant.workspaceId,
        workspaceName: grant.workspaceName,
        channelId: transaction.channelId,
        oauthTokenCiphertext,
        status: SlackConnectionStatus.CONNECTED,
        connectedAt: new Date(),
      },
    });

    const destination = frontendUrl();
    destination.searchParams.set("slack", "connected");
    response.redirect(303, destination.href);
  };

  status = async (
    _request: Request,
    response: Response<unknown, AuthenticatedLocals>,
  ): Promise<void> => {
    const connection = await prisma.slackConnection.findUnique({
      where: { ownerUserId: response.locals.authUser.id },
      select: {
        workspaceId: true,
        workspaceName: true,
        channelId: true,
        status: true,
        connectedAt: true,
      },
    });
    response.status(200).json({
      connected: connection?.status === SlackConnectionStatus.CONNECTED,
      connection: connection
        ? {
            workspaceId: connection.workspaceId,
            workspaceName: connection.workspaceName,
            testChannelId: connection.channelId,
            status: connection.status,
            connectedAt: connection.connectedAt,
          }
        : null,
    });
  };

  disconnect = async (
    _request: Request,
    response: Response<unknown, AuthenticatedLocals>,
  ): Promise<void> => {
    const ownerUserId = response.locals.authUser.id;
    const connection = await prisma.slackConnection.findUnique({
      where: { ownerUserId },
      select: { oauthTokenCiphertext: true },
    });
    if (!connection) {
      response.status(200).json({
        success: true,
        disconnected: true,
        tokenRevoked: false,
      });
      return;
    }

    let tokenRevoked = false;
    try {
      tokenRevoked = await this.provider.revokeToken(
        decryptSlackToken(connection.oauthTokenCiphertext, ownerUserId),
      );
    } catch {
      tokenRevoked = false;
    }

    await prisma.slackConnection.deleteMany({
      where: { ownerUserId },
    });
    response.status(200).json({
      success: true,
      disconnected: true,
      tokenRevoked,
    });
  };

  testNotification = async (
    request: Request,
    response: Response<unknown, AuthenticatedLocals>,
  ): Promise<void> => {
    if (!areSlackNotificationsEnabled()) {
      response.status(503).json({
        success: false,
        message: "Slack test notifications are disabled.",
      });
      return;
    }

    const ownerUserId = response.locals.authUser.id;
    const connection = await prisma.slackConnection.findUnique({
      where: { ownerUserId },
      select: {
        status: true,
        channelId: true,
      },
    });
    if (
      !connection ||
      connection.status !== SlackConnectionStatus.CONNECTED
    ) {
      response.status(409).json({
        success: false,
        message: "Connect a Slack workspace before queuing a notification.",
      });
      return;
    }

    const body: unknown = request.body;
    const type =
      typeof body === "object" && body !== null && "type" in body
        ? body.type
        : undefined;
    const relatedEntityId =
      typeof body === "object" &&
      body !== null &&
      "relatedEntityId" in body
        ? body.relatedEntityId
        : undefined;
    if (
      !isSlackNotificationType(type) ||
      typeof relatedEntityId !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(relatedEntityId)
    ) {
      response.status(400).json({
        success: false,
        message: "A valid notification type and test record ID are required.",
      });
      return;
    }

    const idempotencyKey = singleHeader(request, "Idempotency-Key");
    if (
      !idempotencyKey ||
      idempotencyKey.length < 8 ||
      idempotencyKey.length > 128 ||
      !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey)
    ) {
      response.status(400).json({
        success: false,
        message: "A valid Idempotency-Key header is required.",
      });
      return;
    }

    try {
      await buildSlackNotificationText({
        ownerUserId,
        type,
        relatedEntityId,
        channelId: connection.channelId,
      });
    } catch (error) {
      if (!(error instanceof SlackNotificationValidationError)) {
        throw error;
      }
      response.status(404).json({
        success: false,
        message: "A matching fictional test record was not found.",
      });
      return;
    }

    const eventIdempotencyKey = getSlackNotificationIdempotencyKey({
      ownerUserId,
      type,
      relatedEntityId,
      idempotencyDiscriminator: idempotencyKey,
    });
    const existingEvent = await prisma.outboxEvent.findUnique({
      where: { idempotencyKey: eventIdempotencyKey },
      select: { id: true, status: true },
    });
    if (existingEvent) {
      response.status(202).json({
        success: true,
        status: existingEvent.status,
        notificationId: existingEvent.id,
        duplicate: true,
      });
      return;
    }

    const rateLimitAllowed =
      await enforceSlackTestNotificationRateLimit(ownerUserId);
    if (!rateLimitAllowed) {
      response.status(429).json({
        success: false,
        message: "Slack test notification rate limit exceeded.",
      });
      return;
    }

    const result = await prisma.$transaction((transaction) =>
      enqueueManualSlackNotification(transaction, {
        ownerUserId,
        type,
        relatedEntityId,
        idempotencyDiscriminator: idempotencyKey,
      }),
    );
    response.status(202).json({
      success: true,
      status: OutboxEventStatus.PENDING,
      notificationId: result.id,
      duplicate: !result.created,
    });
  };
}
