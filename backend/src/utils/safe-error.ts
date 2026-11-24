export function redactSecrets(message: string): string {
  const secrets = [
    process.env.DATABASE_URL,
    process.env.REDIS_URL,
    process.env.ELASTICSEARCH_URL,
    process.env.SESSION_SECRET,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.SLACK_CLIENT_SECRET,
    process.env.SLACK_TOKEN_ENCRYPTION_KEY,
    ...Object.entries(process.env)
      .filter(([name]) => name.endsWith("_PASSWORD"))
      .map(([, value]) => value),
  ].filter((value): value is string => Boolean(value));

  return secrets.reduce(
    (safeMessage, secret) => safeMessage.replaceAll(secret, "[redacted]"),
    message,
  );
}

export function errorMessage(error: unknown): string {
  return redactSecrets(
    error instanceof Error ? error.message : "An unexpected error occurred.",
  );
}
