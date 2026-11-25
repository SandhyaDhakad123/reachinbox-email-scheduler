# API Reference

The API is a local-development assignment backend, not a public service. The examples below use `localhost`; the local scheduling API rejects non-loopback access and is enabled only when `NODE_ENV=development` and `LOCAL_TEST_API_ENABLED=true`.

Base URL: `http://localhost:4000`

## Health and root

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/` | Public | Backend running status |
| `GET` | `/api/health` | Public | Health response for the Email Scheduler API |

## Local test workspace

These endpoints are mounted under `/api/dev`. They use the seeded local test owner; callers cannot supply an owner ID.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/dev/senders` | List safe sender metadata |
| `POST` | `/api/dev/schedule` | Idempotently schedule up to the configured small batch limit |
| `GET` | `/api/dev/emails/scheduled` | List scheduled, deferred, processing, and reconciliation-required jobs |
| `GET` | `/api/dev/emails/sent` | List sent jobs |
| `GET` | `/api/dev/emails/search` | Search and filter local email metadata |
| `GET` | `/api/dev/emails/:emailJobId` | Read one owned job and its send-attempt history |
| `GET` | `/api/dev/queue/monitor` | Read-only BullMQ and database status counts |
| `GET` | `/api/dev/dashboard/summary` | Dashboard totals, sender breakdown, and dependency health |

### Schedule request

`POST /api/dev/schedule` accepts JSON:

```json
{
  "senderId": "local-sender-id",
  "subject": "Synthetic onboarding preview",
  "body": "Fictional test content only.",
  "recipients": ["reviewer@example.com"],
  "startAt": "2026-11-25T02:30:00.000Z",
  "delayBetweenEmailsSeconds": 10,
  "hourlyLimit": 1,
  "idempotencyKey": "unique-client-generated-key"
}
```

Only exact `example.com` recipients are accepted. The response includes `campaignId`, `acceptedTestRecipients`, `scheduledJobs`, `schedulingStatus`, and scheduled job summaries. A new schedule returns HTTP `201`; an identical idempotent request returns the existing schedule. Reusing the key with a different payload is rejected.

### Search query parameters

`GET /api/dev/emails/search` accepts validated filters; it does not accept Elasticsearch DSL.

| Parameter | Meaning |
| --- | --- |
| `subject` | Subject phrase |
| `body` | Body phrase |
| `recipientEmail` | Exact fictional `example.com` address |
| `senderId` | Sender filter |
| `status` / `statuses` | One status or comma-separated lifecycle statuses |
| `scheduledFrom` / `scheduledTo` | ISO-8601 scheduled-time bounds |
| `page` / `pageSize` | 1-based pagination; page size is capped at 100 |
| `sortBy` | `scheduledAt`, `sentAt`, `createdAt`, `updatedAt`, `subject`, or `status` |
| `sortOrder` | `asc` or `desc` |

The result contains `items`, `total`, `page`, and `pageSize`. Search results are an eventually consistent Elasticsearch projection of PostgreSQL records.

### Monitoring responses

`GET /api/dev/queue/monitor` returns:

- `queue`: queue name, `healthy`/`unavailable` health, and Redis/BullMQ waiting, active, delayed, completed, failed, and prioritized counts.
- `deliveryStatusCounts`: separate PostgreSQL counts by email lifecycle status.

`GET /api/dev/dashboard/summary` adds `totalScheduled`, `pending`, `processing`, `sent`, `failed`, `reconciliationRequired`, per-sender status summaries, queue health, and Elasticsearch health.

### PowerShell examples

```powershell
Invoke-RestMethod -Uri 'http://localhost:4000/api/health'

Invoke-RestMethod -Uri 'http://localhost:4000/api/dev/dashboard/summary'

Invoke-RestMethod -Uri 'http://localhost:4000/api/dev/emails/search?status=SENT&page=1&pageSize=10'
```

Do not use a real recipient, SMTP provider, credential, or non-loopback host with local scheduling.

## Authenticated account and OAuth routes

These routes require the configured session/authentication flow:

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Register with `{ "email": "...", "password": "..." }`; creates a password account immediately, returns the same generic `202` response for new and duplicate password addresses, and does not start a session |
| `POST` | `/api/auth/login` | Authenticate with `{ "email": "...", "password": "..." }`; returns the public user profile and rotates the session |
| `GET` | `/api/auth/google` | Start Google OpenID Connect |
| `GET` | `/api/auth/google/callback` | Handle the OAuth callback |
| `GET` | `/api/auth/google/reauth` | Start fresh Google reauthentication for an authenticated Google user who wants to set or change a password |
| `POST` | `/api/auth/password` | Set/change `{ "password": "..." }` after recent Google reauthentication |
| `GET` | `/api/auth/me` | Read the authenticated user's public profile |
| `POST` | `/api/auth/logout` | End the authenticated session |
| `GET` | `/api/account/email-jobs` | List only the authenticated user's email jobs |
| `GET` | `/api/account/email-jobs/:emailJobId` | Read an owned email job |
| `GET` | `/api/slack/connect?channelId=...` | Start authenticated Slack OAuth |
| `GET` | `/api/slack/callback` | Handle the Slack OAuth callback |
| `GET` | `/api/slack/status` | Read the current user's Slack connection status |
| `POST` | `/api/slack/disconnect` | Revoke/remove the current user's connection |
| `POST` | `/api/slack/test-notification` | Queue an idempotent test notification when enabled |

The public profile returned by `/api/auth/me`, login, and password setup includes `hasGoogleAccount` and `hasPassword` booleans. It never includes password hashes. `GET /api/auth/google/reauth` requires an existing session for a Google-linked user, redirects through Google with fresh-auth parameters, and sets a five-minute, session-bound password-setup authorization only when `auth_time` is recent and the provider subject matches the current user's linked Google subject. `POST /api/auth/password` consumes that authorization once.

Google and Slack OAuth credentials are not included in the repository. OAuth configuration and live provider flows must be configured and verified separately.

Email addresses are normalized to lowercase and may use any valid domain, including consumer, education, organizational, and custom domains. This authentication policy is separate from the scheduler, which continues to accept fictional `example.com` recipients only. Registration passwords must be at least 12 characters and at most 72 UTF-8 bytes (bcrypt's input limit). Registration returns a generic `202` response, immediately creates a password-capable user when available, and does not start a session. Duplicate password registrations receive the same response. No email delivery provider is used.

Login failures return the same `401 Invalid email or password` response for unknown addresses, Google-only accounts, and wrong passwords. Redis tracks failed logins separately from signup attempts: 30 failed login attempts and 15 signup attempts are allowed per client IP, each with a five-minute cooldown after reaching its limit. Successful login clears only the failed-login counter. Google reauthentication start and password setting have a separate 15-attempt-per-IP auxiliary limit with the same cooldown. Requests over any limit receive `429`. Google-only users can add a password in Settings after fresh Google sign-in (`prompt=login`, `max_age=0`) and the exact Google subject must match the signed-in user. Accounts are never linked solely by a matching email. An existing Google-only account and a separate password account may share an address, but each has a different user ID and isolated data. If a password account already exists at that address, a Google account cannot set a password that would create a second password identity.

Password signup does not verify control of the supplied email address. A user can therefore create an independent password account using another person's email address, but matching addresses never grant access to or modify that person's Google identity or data. No password reset or email-ownership recovery flow is provided.

Both authentication methods use the existing Redis session store and cookie settings. The backend regenerates the session ID after password login; logout destroys the session for either method. Password hashes are never returned by APIs. The Prisma migration removes global email uniqueness and adds a case-insensitive unique index only for rows with a password hash. Existing rows and the legacy pending-registration table are preserved; the legacy table is no longer used for new signups.

The local integration verifier covers multiple email domains, immediate and duplicate registration, bcrypt storage, valid and invalid login, same-email Google/password separation, rate limiting, session rotation/persistence/logout, protected account routes, ownership checks, Google reauthentication/password setup, and mocked Google OAuth. Slack OAuth has separate mocked integration coverage; no hosted deployment or live provider flow is claimed as locally tested.

## Error behavior and limitations

Invalid input receives a client error; unavailable dependencies may yield a temporary service error while PostgreSQL data remains authoritative. Local test endpoints are deliberately unavailable in production. Do not expose this API or its Redis/Elasticsearch services to an untrusted network.
