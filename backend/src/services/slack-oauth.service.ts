import { getSlackOAuthConfiguration } from "../config/slack";

const SLACK_AUTHORIZE_URL = "https://slack.com/oauth/v2/authorize";
const SLACK_ACCESS_URL = "https://slack.com/api/oauth.v2.access";
const SLACK_REVOKE_URL = "https://slack.com/api/auth.revoke";
const SLACK_REQUEST_TIMEOUT_MS = 8000;

export interface SlackWorkspaceGrant {
  accessToken: string;
  workspaceId: string;
  workspaceName: string | null;
}

export interface SlackOAuthProvider {
  isConfigured(): boolean;
  createAuthorizationUrl(state: string): string;
  exchangeAuthorizationCode(code: string): Promise<SlackWorkspaceGrant>;
  revokeToken(token: string): Promise<boolean>;
}

export class SlackOAuthError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
  ) {
    super("Slack authorization could not be completed.");
    this.name = "SlackOAuthError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export class SlackWebOAuthProvider implements SlackOAuthProvider {
  isConfigured(): boolean {
    return getSlackOAuthConfiguration() !== undefined;
  }

  createAuthorizationUrl(state: string): string {
    const configuration = getSlackOAuthConfiguration();
    if (!configuration) {
      throw new SlackOAuthError("configuration_missing");
    }

    const url = new URL(SLACK_AUTHORIZE_URL);
    url.searchParams.set("client_id", configuration.clientId);
    url.searchParams.set("scope", "chat:write");
    url.searchParams.set("redirect_uri", configuration.redirectUri.href);
    url.searchParams.set("state", state);
    return url.href;
  }

  async exchangeAuthorizationCode(code: string): Promise<SlackWorkspaceGrant> {
    const configuration = getSlackOAuthConfiguration();
    if (!configuration) {
      throw new SlackOAuthError("configuration_missing");
    }

    const body = new URLSearchParams({
      client_id: configuration.clientId,
      client_secret: configuration.clientSecret,
      code,
      redirect_uri: configuration.redirectUri.href,
    });

    let response: globalThis.Response;
    try {
      response = await fetch(SLACK_ACCESS_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(SLACK_REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new SlackOAuthError("oauth_transport_error", true);
    }

    const payload: unknown = await response.json().catch(() => undefined);
    if (!response.ok || !isRecord(payload) || payload.ok !== true) {
      const codeValue =
        isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : "oauth_response_invalid";
      throw new SlackOAuthError(codeValue, response.status >= 500);
    }

    const team = payload.team;
    if (
      typeof payload.access_token !== "string" ||
      !payload.access_token ||
      !isRecord(team) ||
      typeof team.id !== "string" ||
      !team.id ||
      typeof payload.scope !== "string" ||
      payload.scope.split(",").map((scope) => scope.trim()).join(",") !==
        "chat:write"
    ) {
      throw new SlackOAuthError("oauth_response_invalid");
    }

    return {
      accessToken: payload.access_token,
      workspaceId: team.id,
      workspaceName:
        typeof team.name === "string" && team.name.trim()
          ? team.name.trim()
          : null,
    };
  }

  async revokeToken(token: string): Promise<boolean> {
    let response: globalThis.Response;
    try {
      response = await fetch(SLACK_REVOKE_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(SLACK_REQUEST_TIMEOUT_MS),
      });
    } catch {
      return false;
    }
    const payload: unknown = await response.json().catch(() => undefined);
    return response.ok && isRecord(payload) && payload.ok === true;
  }
}

export const slackWebOAuthProvider = new SlackWebOAuthProvider();
