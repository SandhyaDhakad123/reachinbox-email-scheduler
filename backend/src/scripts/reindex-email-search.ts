import "dotenv/config";
import {
  connectDatabase,
  disconnectDatabase,
  prisma,
} from "../config/prisma";
import {
  closeElasticsearchClient,
  getElasticsearchClient,
} from "../config/elasticsearch";
import type { estypes } from "@elastic/elasticsearch";
import {
  EMAIL_SEARCH_INDEX,
  ensureEmailSearchIndex,
  isFictionalExampleRecipient,
  toEmailSearchDocument,
  verifyElasticsearchConnection,
} from "../services/email-search.service";
import { getLocalTestOwner } from "../services/local-test-owner.service";
import { isLocalTestApiEnabled } from "../config/runtime";
import { errorMessage } from "../utils/safe-error";

const BATCH_SIZE = 200;

interface ReindexResult {
  indexedCount: number;
  staleDocumentCount: number;
}

async function reconcileLocalIndex(
  ownerUserId: string,
  validDocumentIds: Set<string>,
): Promise<number> {
  let searchAfter: estypes.SortResults | undefined;
  let staleDocumentCount = 0;

  while (true) {
    const result = await getElasticsearchClient().search({
      index: EMAIL_SEARCH_INDEX,
      size: BATCH_SIZE,
      query: { term: { userId: ownerUserId } },
      sort: [{ emailJobId: { order: "asc" } }],
      ...(searchAfter ? { search_after: searchAfter } : {}),
      _source: false,
    });
    const staleDocumentIds = result.hits.hits.flatMap((hit) =>
      hit._id && !validDocumentIds.has(hit._id) ? [hit._id] : [],
    );
    if (staleDocumentIds.length > 0) {
      const deleteResult = await getElasticsearchClient().bulk({
        operations: staleDocumentIds.map((id) => ({
          delete: { _index: EMAIL_SEARCH_INDEX, _id: id },
        })),
        refresh: false,
      });
      if (deleteResult.errors) {
        const failures = deleteResult.items.filter(
          (item) => item.delete?.error,
        ).length;
        throw new Error(
          `Elasticsearch rejected ${failures} stale document deletion(s).`,
        );
      }
      staleDocumentCount += staleDocumentIds.length;
    }

    const lastHit = result.hits.hits[result.hits.hits.length - 1];
    if (!lastHit?.sort || result.hits.hits.length < BATCH_SIZE) {
      break;
    }
    searchAfter = lastHit.sort;
  }

  return staleDocumentCount;
}

async function reindexLocalTestEmails(): Promise<ReindexResult> {
  if (!isLocalTestApiEnabled()) {
    throw new Error(
      "Search reindexing is available only when the development local-test API is enabled.",
    );
  }

  await connectDatabase();
  await verifyElasticsearchConnection();
  await ensureEmailSearchIndex();
  const owner = await getLocalTestOwner();
  let cursor: string | undefined;
  let indexedCount = 0;
  const validDocumentIds = new Set<string>();

  while (true) {
    const jobs = await prisma.emailJob.findMany({
      where: { ownerUserId: owner.id },
      include: { sender: true },
      orderBy: { id: "asc" },
      take: BATCH_SIZE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (jobs.length === 0) {
      break;
    }

    const documents = jobs
      .filter((job) => isFictionalExampleRecipient(job.recipientEmail))
      .map(toEmailSearchDocument);
    for (const document of documents) {
      validDocumentIds.add(document.emailJobId);
    }
    if (documents.length > 0) {
      const operations = documents.flatMap((document) => [
        {
          index: {
            _index: EMAIL_SEARCH_INDEX,
            _id: document.emailJobId,
          },
        },
        document,
      ]);
      const result = await getElasticsearchClient().bulk({
        operations,
        refresh: false,
      });
      if (result.errors) {
        const failures = result.items.filter((item) => item.index?.error).length;
        throw new Error(
          `Elasticsearch rejected ${failures} email search document(s).`,
        );
      }
      indexedCount += documents.length;
    }

    cursor = jobs[jobs.length - 1]?.id;
    if (jobs.length < BATCH_SIZE) {
      break;
    }
  }

  const staleDocumentCount = await reconcileLocalIndex(owner.id, validDocumentIds);
  await getElasticsearchClient().indices.refresh({
    index: EMAIL_SEARCH_INDEX,
  });
  return { indexedCount, staleDocumentCount };
}

async function main(): Promise<void> {
  try {
    const { indexedCount, staleDocumentCount } = await reindexLocalTestEmails();
    console.info(
      `Reindexed ${indexedCount} fictional local test email job(s) into ${EMAIL_SEARCH_INDEX}; removed ${staleDocumentCount} stale local-test document(s).`,
    );
  } catch (error) {
    console.error(`Email search reindex failed: ${errorMessage(error)}`);
    process.exitCode = 1;
  } finally {
    const cleanupResults = await Promise.allSettled([
      closeElasticsearchClient(),
      disconnectDatabase(),
    ]);
    const cleanupFailures = cleanupResults.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (cleanupFailures.length > 0) {
      console.error(
        `Email search reindex cleanup failed for ${cleanupFailures.length} resource(s).`,
      );
      process.exitCode = 1;
    }
  }
}

void main();
