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
| `GET` | `/api/auth/google` | Start Google OpenID Connect |
| `GET` | `/api/auth/google/callback` | Handle the OAuth callback |
| `GET` | `/api/auth/me` | Read the authenticated user's public profile |
| `POST` | `/api/auth/logout` | End the authenticated session |
| `GET` | `/api/account/email-jobs` | List only the authenticated user's email jobs |
| `GET` | `/api/account/email-jobs/:emailJobId` | Read an owned email job |
| `GET` | `/api/slack/connect?channelId=...` | Start authenticated Slack OAuth |
| `GET` | `/api/slack/callback` | Handle the Slack OAuth callback |
| `GET` | `/api/slack/status` | Read the current user's Slack connection status |
| `POST` | `/api/slack/disconnect` | Revoke/remove the current user's connection |
| `POST` | `/api/slack/test-notification` | Queue an idempotent test notification when enabled |

Google and Slack OAuth credentials are not included in the repository. OAuth configuration and live provider flows must be configured and verified separately.

## Error behavior and limitations

Invalid input receives a client error; unavailable dependencies may yield a temporary service error while PostgreSQL data remains authoritative. Local test endpoints are deliberately unavailable in production. Do not expose this API or its Redis/Elasticsearch services to an untrusted network.
