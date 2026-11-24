export interface SlackOAuthConfiguration {
  clientId: string;
  clientSecret: string;
  redirectUri: URL;
}

export function getSlackOAuthConfiguration():
  | SlackOAuthConfiguration
  | undefined {
  const clientId = process.env.SLACK_CLIENT_ID?.trim();
  const clientSecret = process.env.SLACK_CLIENT_SECRET?.trim();
  const redirectValue = process.env.SLACK_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectValue) {
    return undefined;
  }

  let redirectUri: URL;
  try {
    redirectUri = new URL(redirectValue);
  } catch {
    return undefined;
  }
  if (
    !["http:", "https:"].includes(redirectUri.protocol) ||
    (process.env.NODE_ENV === "production" && redirectUri.protocol !== "https:")
  ) {
    return undefined;
  }

  return { clientId, clientSecret, redirectUri };
}

export function areSlackNotificationsEnabled(): boolean {
  return process.env.SLACK_NOTIFICATIONS_ENABLED === "true";
}

export function canPublishSlackNotifications(): boolean {
  return process.env.NODE_ENV === "production" && areSlackNotificationsEnabled();
}

export function getSlackTokenEncryptionKey(): Buffer {
  const encoded = process.env.SLACK_TOKEN_ENCRYPTION_KEY?.trim();
  if (!encoded) {
    throw new Error("SLACK_TOKEN_ENCRYPTION_KEY is not configured.");
  }

  let key: Buffer;
  try {
    key = Buffer.from(encoded, "base64");
  } catch {
    throw new Error("SLACK_TOKEN_ENCRYPTION_KEY must be base64-encoded.");
  }
  if (key.length !== 32) {
    throw new Error("SLACK_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes.");
  }
  return key;
}
