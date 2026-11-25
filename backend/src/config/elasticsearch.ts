import { Client } from "@elastic/elasticsearch";
import { readFileSync } from "node:fs";

const REQUEST_TIMEOUT_MS = 2000;
let client: Client | undefined;

export function getElasticsearchClient(): Client {
  const node = process.env.ELASTICSEARCH_URL;
  if (!node) {
    throw new Error("ELASTICSEARCH_URL must be configured.");
  }

  if (!client) {
    const url = new URL(node);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("ELASTICSEARCH_URL must use HTTP or HTTPS.");
    }
    if (url.username || url.password) {
      throw new Error(
        "Configure Elasticsearch credentials with environment variables, not URL user information.",
      );
    }

    const apiKey = process.env.ELASTICSEARCH_API_KEY?.trim();
    const username = process.env.ELASTICSEARCH_USERNAME?.trim();
    const password = process.env.ELASTICSEARCH_PASSWORD;
    const hasBasicUsername = Boolean(username);
    const hasBasicPassword = Boolean(password);
    if (hasBasicUsername !== hasBasicPassword) {
      throw new Error(
        "ELASTICSEARCH_USERNAME and ELASTICSEARCH_PASSWORD must be configured together.",
      );
    }
    if (apiKey && hasBasicUsername) {
      throw new Error(
        "Configure either Elasticsearch API key or basic authentication, not both.",
      );
    }

    if (process.env.NODE_ENV === "production") {
      if (url.protocol !== "https:") {
        throw new Error("Production Elasticsearch must use HTTPS.");
      }
      if (!apiKey && !hasBasicUsername) {
        throw new Error(
          "Production Elasticsearch requires API key or basic authentication.",
        );
      }
    }

    const caPath = process.env.ELASTICSEARCH_CA_CERT_PATH?.trim();
    if (caPath && url.protocol !== "https:") {
      throw new Error("ELASTICSEARCH_CA_CERT_PATH requires an HTTPS URL.");
    }

    const auth = apiKey
      ? { apiKey }
      : username && password
        ? { username, password }
        : undefined;

    client = new Client({
      node: url.toString(),
      ...(auth ? { auth } : {}),
      ...(caPath
        ? {
            tls: {
              ca: readFileSync(caPath),
              rejectUnauthorized: true,
            },
          }
        : {}),
      maxRetries: 0,
      requestTimeout: REQUEST_TIMEOUT_MS,
    });
  }

  return client;
}

export async function closeElasticsearchClient(): Promise<void> {
  if (!client) {
    return;
  }

  const currentClient = client;
  client = undefined;
  await currentClient.close();
}
