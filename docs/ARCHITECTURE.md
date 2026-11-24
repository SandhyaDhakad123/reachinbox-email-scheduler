# Architecture

ReachInbox is a local-first email scheduling sandbox. PostgreSQL is authoritative for application state; Redis/BullMQ handles delivery work; Elasticsearch is a rebuildable search projection. The local test API and worker accept only fictional `example.com` recipients.

## Runtime shape

```mermaid
flowchart LR
  Browser[React + Vite UI] -->|HTTP, loopback| API[Express API]
  API --> PG[(PostgreSQL)]
  API -->|Transactional outbox| PG
  API -->|Search requests| ES[(Elasticsearch)]
  PG -->|Scheduled outbox events| Publisher[Backend outbox publishers]
  Publisher -->|Stable job ID| Redis[(Redis + BullMQ)]
  Worker[Separate BullMQ worker] --> Redis
  Worker --> PG
  Worker -->|Simulated mode| Fake[Simulated delivery]
  Worker -->|Ethereal mode only| SMTP[Ethereal fake SMTP]
  PG -->|Search sync outbox| Publisher
  Publisher --> ES
```

The HTTP backend and queue worker are separate processes. The backend runs durable publishers for queue scheduling, search synchronization, and (when enabled for production) Slack notifications. A worker consumes the `reachinbox-test-emails` BullMQ queue. The API does not send SMTP directly.

## Data flow and consistency

1. The scheduler validates the request, fixed local owner, selected sender, batch limit, delay, rate limit, fictional recipients, and idempotency key.
2. One PostgreSQL transaction creates the campaign, scheduled email jobs, and outbox events. The database transaction is the source of truth.
3. The outbox publisher publishes only the email-job ID using a stable BullMQ job ID. Retries and recovery do not create a second logical queue job.
4. The worker claims a due job transactionally, records a `SendAttempt`, and enforces pacing and hourly reservations. Simulated mode uses fake delivery; Ethereal mode is limited to the small test configuration and single-worker concurrency.
5. Delivery lifecycle changes and their search-sync outbox events are committed together. Elasticsearch indexes the latest database state using the email-job ID as its document ID.
6. If Elasticsearch is unavailable, the pending sync event is retried and scheduling continues. Reindexing can rebuild the search projection from PostgreSQL.

Redis queue counts and PostgreSQL delivery statuses are intentionally reported separately. Queue state is operational state; the relational job status is the business record.

## Lifecycle and failure policy

Email jobs use the Prisma lifecycle values `SCHEDULED`, `DEFERRED`, `PROCESSING`, `SENT`, `FAILED`, `RECONCILIATION_REQUIRED`, and `CANCELLED`.

- A duplicate scheduling request with the same idempotency key and same request returns the original schedule; a different request with the same key is rejected.
- A simulated worker locks the sender row before reserving a delivery slot. The database reservation enforces the hourly limit across concurrent workers and survives restarts.
- Definite failures follow bounded retry settings. An ambiguous delivery outcome or interrupted in-flight job becomes `RECONCILIATION_REQUIRED`; it is not automatically resent.
- SMTP cannot provide an end-to-end exactly-once transaction with PostgreSQL. Reconciliation may require a human to inspect the provider.

## Security boundaries

- The local scheduling API requires development mode, an explicit enable flag, and loopback request checks. It is not a production authentication mechanism.
- Google-authenticated routes are separately protected by the session middleware. Slack routes require an authenticated user.
- The worker checks the exact fictional recipient domain before delivery. Simulated delivery never uses SMTP; Ethereal delivery is pinned to the fake SMTP service.
- SMTP passwords stay in ignored environment files and are not stored in `Sender` records. Slack tokens are stored encrypted when that integration is configured.
- Docker ports bind to loopback. Local Redis authentication and Elasticsearch TLS/security are disabled; the Compose configuration is not production-ready.

## Main code areas

| Area | Location |
| --- | --- |
| Express startup and routing | `backend/src/app.ts`, `backend/src/server.ts`, `backend/src/routes/` |
| Prisma schema and migrations | `backend/prisma/` |
| Scheduling and transactional outbox | `backend/src/services/scheduling.service.ts`, `backend/src/services/outbox.service.ts` |
| BullMQ queue and delivery worker | `backend/src/queues/email.queue.ts`, `backend/src/workers/email.worker.ts` |
| Search index and synchronization | `backend/src/services/email-search.service.ts`, `backend/src/services/email-search-outbox.service.ts` |
| OAuth and Slack integration | `backend/src/controllers/`, `backend/src/services/`, `backend/src/config/` |
| React UI | `frontend/src/pages/`, `frontend/src/services/` |
| Repeatable verifiers | `backend/src/scripts/`, `frontend/src/` |

Seven static PNG design references are present in the local workspace, but are not part of the source commit because they display sample sender/recipient content. There is no editable Figma source in the workspace.
