import { Client } from "@elastic/elasticsearch";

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

    client = new Client({
      node: url.toString(),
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
