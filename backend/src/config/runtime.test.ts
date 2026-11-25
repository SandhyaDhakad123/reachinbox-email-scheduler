import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldRunEmbeddedEmailWorker } from "./runtime";

test("embedded worker is opt-in and accepts explicit boolean values", () => {
  assert.equal(shouldRunEmbeddedEmailWorker({}), false);
  assert.equal(
    shouldRunEmbeddedEmailWorker({ RUN_EMAIL_WORKER: "false" }),
    false,
  );
  assert.equal(
    shouldRunEmbeddedEmailWorker({ RUN_EMAIL_WORKER: "true" }),
    true,
  );
  assert.throws(
    () => shouldRunEmbeddedEmailWorker({ RUN_EMAIL_WORKER: "yes" }),
    /RUN_EMAIL_WORKER must be true or false/,
  );
});
