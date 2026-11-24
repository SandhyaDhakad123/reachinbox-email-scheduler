ALTER TYPE "outbox_event_status" ADD VALUE 'RECONCILIATION_REQUIRED';
CREATE TYPE "slack_notification_type" AS ENUM (
  'SIMULATED_DELIVERY_SUCCESS',
  'SIMULATED_DELIVERY_FAILURE',
  'RECONCILIATION_REQUIRED',
  'TEST_CAMPAIGN_COMPLETED'
);

ALTER TABLE "outbox_events"
ADD COLUMN "idempotency_key" TEXT,
ADD COLUMN "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "outbox_events_idempotency_key_key"
ON "outbox_events"("idempotency_key");

CREATE INDEX "outbox_events_type_status_available_at_created_at_idx"
ON "outbox_events"("event_type", "status", "available_at", "created_at");
