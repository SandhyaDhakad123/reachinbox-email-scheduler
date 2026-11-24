-- Persist each simulated delivery's reserved hourly-rate and minimum-delay slot.
ALTER TABLE "email_jobs" ADD COLUMN "delivery_slot_at" TIMESTAMPTZ(3);

CREATE INDEX "email_jobs_sender_id_status_delivery_slot_at_idx"
ON "email_jobs"("sender_id", "status", "delivery_slot_at");
