CREATE TABLE "pending_password_registrations" (
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pending_password_registrations_pkey" PRIMARY KEY ("email")
);

CREATE UNIQUE INDEX "pending_password_registrations_token_hash_key"
ON "pending_password_registrations"("token_hash");

CREATE UNIQUE INDEX "pending_password_registrations_email_lower_key"
ON "pending_password_registrations"(LOWER("email"));

CREATE INDEX "pending_password_registrations_expires_at_idx"
ON "pending_password_registrations"("expires_at");
