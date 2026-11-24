-- CreateEnum
CREATE TYPE "campaign_status" AS ENUM ('DRAFT', 'SCHEDULED', 'PROCESSING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "email_job_status" AS ENUM ('SCHEDULED', 'PROCESSING', 'DEFERRED', 'SENT', 'FAILED', 'RECONCILIATION_REQUIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "slack_connection_status" AS ENUM ('CONNECTED', 'DISCONNECTED', 'ERROR');

-- CreateEnum
CREATE TYPE "outbox_event_status" AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "send_attempt_status" AS ENUM ('PROCESSING', 'SUCCEEDED', 'FAILED', 'RECONCILIATION_REQUIRED');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "google_account_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "avatar_url" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "senders" (
    "id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "email_address" TEXT NOT NULL,
    "smtp_username" TEXT NOT NULL,
    "smtp_credential_ref" TEXT NOT NULL,
    "hourly_limit" INTEGER NOT NULL DEFAULT 100,
    "minimum_delay_seconds" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "senders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "start_at" TIMESTAMPTZ(3) NOT NULL,
    "delay_between_emails_seconds" INTEGER NOT NULL DEFAULT 0,
    "hourly_limit" INTEGER NOT NULL,
    "total_recipient_count" INTEGER NOT NULL,
    "status" "campaign_status" NOT NULL DEFAULT 'DRAFT',
    "idempotency_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_jobs" (
    "id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "recipient_email" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "original_scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "sent_at" TIMESTAMPTZ(3),
    "status" "email_job_status" NOT NULL DEFAULT 'SCHEDULED',
    "queue_job_id" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "sequence_number" INTEGER NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "smtp_message_id" TEXT,
    "ethereal_preview_url" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "slack_connections" (
    "id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "workspace_name" TEXT,
    "channel_id" TEXT NOT NULL,
    "oauth_token_ciphertext" TEXT NOT NULL,
    "status" "slack_connection_status" NOT NULL DEFAULT 'CONNECTED',
    "connected_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "slack_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "related_entity_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "outbox_event_status" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "send_attempts" (
    "id" TEXT NOT NULL,
    "email_job_id" TEXT NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "status" "send_attempt_status" NOT NULL DEFAULT 'PROCESSING',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "smtp_message_id" TEXT,
    "error_details" TEXT,

    CONSTRAINT "send_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_google_account_id_key" ON "users"("google_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "senders_owner_user_id_is_active_idx" ON "senders"("owner_user_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "senders_id_owner_user_id_key" ON "senders"("id", "owner_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "senders_owner_user_id_email_address_key" ON "senders"("owner_user_id", "email_address");

-- CreateIndex
CREATE INDEX "campaigns_owner_user_id_status_start_at_idx" ON "campaigns"("owner_user_id", "status", "start_at");

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_id_owner_user_id_key" ON "campaigns"("id", "owner_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_owner_user_id_idempotency_key_key" ON "campaigns"("owner_user_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "email_jobs_queue_job_id_key" ON "email_jobs"("queue_job_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_jobs_idempotency_key_key" ON "email_jobs"("idempotency_key");

-- CreateIndex
CREATE INDEX "email_jobs_owner_user_id_status_scheduled_at_idx" ON "email_jobs"("owner_user_id", "status", "scheduled_at");

-- CreateIndex
CREATE INDEX "email_jobs_owner_user_id_status_sent_at_idx" ON "email_jobs"("owner_user_id", "status", "sent_at");

-- CreateIndex
CREATE INDEX "email_jobs_status_scheduled_at_idx" ON "email_jobs"("status", "scheduled_at");

-- CreateIndex
CREATE INDEX "email_jobs_sender_id_status_scheduled_at_idx" ON "email_jobs"("sender_id", "status", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "email_jobs_campaign_id_sequence_number_key" ON "email_jobs"("campaign_id", "sequence_number");

-- CreateIndex
CREATE UNIQUE INDEX "slack_connections_owner_user_id_key" ON "slack_connections"("owner_user_id");

-- CreateIndex
CREATE INDEX "outbox_events_status_created_at_idx" ON "outbox_events"("status", "created_at");

-- CreateIndex
CREATE INDEX "outbox_events_related_entity_id_created_at_idx" ON "outbox_events"("related_entity_id", "created_at");

-- CreateIndex
CREATE INDEX "send_attempts_email_job_id_started_at_idx" ON "send_attempts"("email_job_id", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "send_attempts_email_job_id_attempt_number_key" ON "send_attempts"("email_job_id", "attempt_number");

-- AddForeignKey
ALTER TABLE "senders" ADD CONSTRAINT "senders_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_sender_id_owner_user_id_fkey" FOREIGN KEY ("sender_id", "owner_user_id") REFERENCES "senders"("id", "owner_user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_campaign_id_owner_user_id_fkey" FOREIGN KEY ("campaign_id", "owner_user_id") REFERENCES "campaigns"("id", "owner_user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_sender_id_owner_user_id_fkey" FOREIGN KEY ("sender_id", "owner_user_id") REFERENCES "senders"("id", "owner_user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "slack_connections" ADD CONSTRAINT "slack_connections_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "send_attempts" ADD CONSTRAINT "send_attempts_email_job_id_fkey" FOREIGN KEY ("email_job_id") REFERENCES "email_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep scheduler limits and counters within meaningful ranges.
ALTER TABLE "senders" ADD CONSTRAINT "senders_hourly_limit_positive_check" CHECK ("hourly_limit" > 0);
ALTER TABLE "senders" ADD CONSTRAINT "senders_minimum_delay_nonnegative_check" CHECK ("minimum_delay_seconds" >= 0);
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_delay_nonnegative_check" CHECK ("delay_between_emails_seconds" >= 0);
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_hourly_limit_positive_check" CHECK ("hourly_limit" > 0);
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_recipient_count_nonnegative_check" CHECK ("total_recipient_count" >= 0);
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_sequence_number_positive_check" CHECK ("sequence_number" > 0);
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_attempt_count_nonnegative_check" CHECK ("attempt_count" >= 0);
ALTER TABLE "email_jobs" ADD CONSTRAINT "email_jobs_sent_requires_sent_at_check" CHECK ("status" <> 'SENT' OR "sent_at" IS NOT NULL);
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_attempt_count_nonnegative_check" CHECK ("attempt_count" >= 0);
ALTER TABLE "send_attempts" ADD CONSTRAINT "send_attempts_attempt_number_positive_check" CHECK ("attempt_number" > 0);
