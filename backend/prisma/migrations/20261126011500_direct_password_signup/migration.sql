DROP INDEX IF EXISTS "users_email_key";
DROP INDEX IF EXISTS "users_email_lower_key";

CREATE UNIQUE INDEX "users_password_email_lower_key"
ON "users" (LOWER("email"))
WHERE "password_hash" IS NOT NULL;
