ALTER TABLE "users"
ALTER COLUMN "google_account_id" DROP NOT NULL;

ALTER TABLE "users"
ADD COLUMN "password_hash" TEXT;

CREATE UNIQUE INDEX "users_email_lower_key"
ON "users" (LOWER("email"));
