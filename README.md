# ReachInbox Email Job Scheduler

## Project Links

- **Repository:** https://github.com/SandhyaDhakad123/reachinbox-email-scheduler.git
- **Live Frontend:** https://reachinbox-email-scheduler-omega-amber.vercel.app
- **Live Backend:** https://reachinbox-api-8fkq.onrender.com
- **Local frontend:** http://localhost:5173
- **Local API:** http://localhost:4000

The hosted API operation and OAuth flows still require verification against the deployed services.

## Project overview

ReachInbox is a local-development email scheduling sandbox. PostgreSQL is the source of truth; an Express API coordinates durable scheduling, Redis/BullMQ handles background work, and Elasticsearch provides a rebuildable search projection. The React interface supports local test workflows without enabling public access or sending to real recipients.

### Technology stack

- Frontend: React 19, TypeScript, Vite, Tailwind CSS, and React Router.
- Backend: Node.js 24, Express 5, and TypeScript.
- Data and jobs: PostgreSQL 16 with Prisma 7, Redis 7 with BullMQ 6, and Elasticsearch 8.19.
- Local infrastructure: Docker Compose; browser and backend verification use fictional `example.com` recipients.

### Feature status

| Capability | Status |
| --- | --- |
| Dashboard, search, filters, pagination, compose, details, and local attachment previews | Implemented |
| Local test workspace and protected frontend routes | Implemented; local browser access is not a Google-authenticated session |
| Google-authenticated account-owned campaigns, senders, email jobs, search, and dashboard data | Implemented for simulated/test-only delivery; records are scoped to the signed-in user |
| Simulated delivery | Implemented; produces synthetic results and never connects to SMTP |
| Ethereal fake-SMTP test path | Implemented for fictional recipients only; it is not real-inbox delivery |
| Google and Slack OAuth integrations | Backend code implemented; provider credentials and callback URLs must be configured for each deployment |
| Slack notifications | Durable outbox and production-only publisher implemented; live posting is opt-in and was not exercised |
| OAuth/provider behavior in integration verifiers | Mocked; no external provider requests are made by the verification suite |
| Rich-text formatting, uploaded attachments, archive/delete, production deployment, and real-recipient delivery | Unsupported |

The checked-in environment templates contain placeholders only. Live `.env` files are intentionally ignored and must be configured locally. OAuth setup guides, the requirement-by-requirement audit, manual actions, and final report are linked below.

### Architecture at a glance

```mermaid
flowchart LR
  Browser[React + Vite UI] -->|HTTP| API[Express API]
  API --> PG[(PostgreSQL source of truth)]
  API -->|Transactional outbox| PG
  PG --> Publisher[Backend outbox publishers]
  Publisher -->|Stable job IDs| Redis[(Redis + BullMQ)]
  Worker[BullMQ worker; standalone locally or co-hosted on Render] --> Redis
  Worker --> PG
  Worker -->|Simulated mode| Fake[Simulated delivery]
  Worker -->|Opt-in test mode only| SMTP[Ethereal fake SMTP]
  PG -->|Search projection outbox| Publisher
  Publisher --> ES[(Elasticsearch)]
  Publisher -->|Production + explicit flag only| Slack[Slack test channel]
```

PostgreSQL is authoritative. BullMQ carries work, while Elasticsearch is a rebuildable search projection. The local UI and local test API are for development; the simulated worker never connects to SMTP. See [Architecture](./docs/ARCHITECTURE.md) for consistency and security details.

### Repository map

| Path | Contents |
| --- | --- |
| `backend/src/` | Express API, OAuth, scheduling services, queue worker, and verification scripts |
| `backend/prisma/` | PostgreSQL schema and additive migrations |
| `frontend/src/` | React routes, pages, UI components, and API clients |
| `docs/` | Architecture, API, tests, demo, screenshots, audit, and manual setup guides |
| `docker-compose.yml` | Local PostgreSQL, Redis, and Elasticsearch services |
| `.env.example`, `backend/.env.example`, `frontend/.env.example` | Safe configuration templates; no live credentials |

### Quick start (local simulated workflow)

Use Node.js 24, npm, and Docker Desktop with Docker Compose. Create a local file from each template only if the corresponding `.env` does not already exist. Set a local PostgreSQL password in the root `.env`, and make `DATABASE_URL` in `backend/.env` match it. Do not replace existing local environment files.

For the local browser test workflow, set `NODE_ENV=development` and `LOCAL_TEST_API_ENABLED=true` in `backend/.env`. In `frontend/.env`, use `VITE_LOCAL_TEST_MODE=true`, `VITE_MOCK_MODE=false`, and keep `VITE_GOOGLE_OAUTH_ENABLED=false` and `VITE_SLACK_OAUTH_ENABLED=false` unless the corresponding provider is configured manually.

```powershell
# From the repository root; only copy files that do not already exist.
if (-not (Test-Path '.env')) { Copy-Item '.env.example' '.env' }
if (-not (Test-Path 'backend\.env')) { Copy-Item 'backend\.env.example' 'backend\.env' }
if (-not (Test-Path 'frontend\.env')) { Copy-Item 'frontend\.env.example' 'frontend\.env' }
docker compose up -d
docker compose ps
```

After the three infrastructure services are healthy, use separate terminals. Reuse an existing process rather than starting a duplicate:

```powershell
# Terminal 1
Set-Location backend
npm ci
npm run db:deploy
npm run prisma:generate
# Only if the fixed local identity/senders are missing; see docs/DEMO.md.
npm run seed:local
npm run dev
```

```powershell
# Terminal 2 - simulated delivery only
Set-Location backend
$env:EMAIL_DELIVERY_MODE = 'simulated'
$env:EMAIL_WORKER_CONCURRENCY = '1'
npm run worker
```

```powershell
# Terminal 3
Set-Location frontend
npm ci
npm run dev
```

Open `http://localhost:5173`, choose **Enter local test workspace**, and use only fictional `@example.com` recipients. This local browser flag is not an authenticated Google session. See [Local Demo](./docs/DEMO.md) for complete startup, verification, and shutdown instructions.

### Environment variable reference

Keep actual values in ignored environment files. Never put backend secrets in `frontend/.env`; Vite `VITE_*` values are public in the browser bundle.

| File / variable | Purpose and constraints |
| --- | --- |
| Root `.env`: `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Local PostgreSQL database identity; set a strong local password. Compose requires the password. |
| Root `.env`: `POSTGRES_PORT`, `REDIS_PORT`, `ELASTICSEARCH_PORT` | Host ports for the local Compose services; defaults are `5432`, `6379`, and `9200`. |
| `backend/.env`: `PORT`, `NODE_ENV` | API port (default `4000`) and runtime environment. Local test routes require `development`. |
| `backend/.env`: `DATABASE_URL` | PostgreSQL connection string; keep it consistent with root Compose credentials/port. |
| `backend/.env`: `REDIS_URL` or `REDIS_HOST`, `REDIS_PORT` | Redis connection. `REDIS_URL`, when present, takes precedence over host/port. |
| `backend/.env`: `ELASTICSEARCH_URL` | Elasticsearch HTTP(S) endpoint; local default is `http://127.0.0.1:9200`. |
| `backend/.env`: `ELASTICSEARCH_API_KEY` or `ELASTICSEARCH_USERNAME`, `ELASTICSEARCH_PASSWORD` | Production authentication; use one method only. Production requires HTTPS and one authentication method. |
| `backend/.env`: `ELASTICSEARCH_CA_CERT_PATH` | Optional path to a private CA certificate for HTTPS Elasticsearch. Certificate verification remains enabled. |
| `backend/.env`: `LOCAL_TEST_API_ENABLED` | Must be `true` together with `NODE_ENV=development` to expose loopback-only test routes; template defaults to `false`. |
| `backend/.env`: `LOCAL_TEST_BATCH_LIMIT` | Maximum local test recipients; hard-capped at five. |
| `backend/.env`: `MIN_TEST_SEND_DELAY_SECONDS` | Minimum simulated/Ethereal pacing; at least 10 seconds. |
| `backend/.env`: `EMAIL_DELIVERY_MODE` | `ethereal` or `simulated`; default is `ethereal`. Use `simulated` for safe local runs. |
| `backend/.env`: `EMAIL_WORKER_CONCURRENCY` | Defaults to one; Ethereal mode is limited to one and simulated mode allows at most 16. |
| `RUN_EMAIL_WORKER` | Optional `true`/`false`; starts the BullMQ worker inside the API process only when explicitly enabled. Defaults to `false`; standalone `npm run worker` remains available. |
| `NODE_OPTIONS` | Optional Node.js runtime flags. Render's combined 512 MB service uses `--max-old-space-size=320` to leave memory for native/runtime overhead. |
| `backend/.env`: `SIMULATED_MIN_SEND_DELAY_MS`, `SIMULATED_DELIVERY_LATENCY_MS` | Simulated-mode pacing and fake delivery latency; these do not change SMTP behavior. |
| `backend/.env`: `BULLMQ_ATTEMPTS`, `BULLMQ_RETRY_DELAY_MS` | Bounded queue retry count/backoff; defaults are 3 attempts and 1000 ms. |
| `backend/.env`: `OUTBOX_POLL_INTERVAL_MS`, `OUTBOX_STALE_AFTER_MS` | Durable outbox polling and interrupted-claim recovery; defaults are 30000 ms and 60000 ms. |
| `backend/.env`: `ETHEREAL_TEST_ACCOUNTS`, `ETHEREAL_PRIMARY_EMAIL`, `ETHEREAL_PRIMARY_USERNAME`, `ETHEREAL_PRIMARY_PASSWORD`, and `ETHEREAL_SECONDARY_EMAIL`, `ETHEREAL_SECONDARY_USERNAME`, `ETHEREAL_SECONDARY_PASSWORD` | Optional fake-SMTP test accounts only. Keep credentials private; transport is fixed to Ethereal and recipients remain fictional. |
| `backend/.env`: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Web OAuth client credentials; server-side only. |
| `backend/.env`: `GOOGLE_CALLBACK_URL` | Exact OAuth redirect URI; local default: `http://localhost:4000/api/auth/google/callback`. |
| `backend/.env`: `SESSION_SECRET`, `FRONTEND_URL` | Use a session secret of at least 32 characters and the exact frontend origin (`http://localhost:5173` locally). |
| `backend/.env`: `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | Slack app credentials; server-side only. |
| `backend/.env`: `SLACK_REDIRECT_URI` | Exact Slack callback; local default: `http://localhost:4000/api/slack/callback`. |
| `backend/.env`: `SLACK_TOKEN_ENCRYPTION_KEY` | Base64-encoded 32-byte key used for AES-256-GCM token encryption; preserve it while ciphertext exists. |
| `backend/.env`: `SLACK_NOTIFICATIONS_ENABLED` | Defaults to `false`. Live publisher additionally requires `NODE_ENV=production`; enabling it can send real Slack messages. |
| `frontend/.env`: `VITE_API_BASE_URL` | Backend API base URL; local default: `http://localhost:4000/api`. |
| `frontend/.env`: `VITE_MOCK_MODE`, `VITE_LOCAL_TEST_MODE` | Development-only UI modes; local test access defaults on in the template, mock mode off. |
| `frontend/.env`: `VITE_GOOGLE_OAUTH_ENABLED`, `VITE_SLACK_OAUTH_ENABLED` | Public UI feature switches, both default to `false`; they do not configure backend credentials or security. |

For OAuth setup and the exact scopes, see [Google OAuth setup](./docs/GOOGLE_OAUTH_SETUP.md) and [Slack OAuth setup](./docs/SLACK_OAUTH_SETUP.md). Live provider flows and Slack posting require a human to configure and authorize a test account; no credentials are checked in.

### Authenticated scheduling and deployment

Google-authenticated users can create owner-scoped campaigns and email jobs through `/api/account/campaigns`. The application can provision a test-only simulated sender for that account; recipients are still restricted to fictional `@example.com` addresses, and no SMTP delivery is enabled by the deployment blueprint. Existing local-test routes remain separate and disabled in production. The OAuth flow requests only `openid email profile`.

The original company assignment brief was not present in the repository, so no additional undocumented requirements are asserted here. The project still requires operator review before production use.

#### Vercel frontend

Create a Vercel project with the repository's `frontend` directory as its Root Directory. [frontend/vercel.json](./frontend/vercel.json) proxies `/api/*` to `https://reachinbox-api-8fkq.onrender.com/api/*` before the SPA fallback and marks API responses `no-store`. The browser uses the Vercel project origin for both the UI and API, so the existing `HttpOnly`, `SameSite=Lax`, `Secure` production cookie remains first-party; OAuth callbacks also return to this origin and are proxied to Render. The rewrite target must match the actual Render service hostname if Render assigns a different one.

| Variable | Value |
| --- | --- |
| `VITE_API_BASE_URL` | `/api` |
| `VITE_GOOGLE_OAUTH_ENABLED` | `true` |
| `VITE_SLACK_OAUTH_ENABLED` | `true` only if Slack OAuth is configured |
| `VITE_LOCAL_TEST_MODE` | `false` |
| `VITE_MOCK_MODE` | `false` |

Vercel's default `https://<VERCEL_PROJECT>.vercel.app` production domain is sufficient; no custom domain is needed. Build command: `npm run build`; output directory: `dist`. Redeploy after setting environment variables.

#### Render Web Service (API + BullMQ worker)

The root [render.yaml](./render.yaml) defines one Free Web Service that runs the Express API and one BullMQ worker in the same Node.js process, plus PostgreSQL and a Redis-compatible Key Value service. `RUN_EMAIL_WORKER=true` enables the embedded worker at API startup; a singleton startup guard prevents duplicate worker construction within that process. The normal `npm start` behavior remains API-only when the variable is absent or `false`, and `npm run worker` remains available for standalone/local use. The Web Service runs database migrations once before startup. Do not configure a second worker service when using this deployment mode.

The Free Web Service has 512 MB of RAM. The blueprint sets `EMAIL_WORKER_CONCURRENCY=1` and `NODE_OPTIONS=--max-old-space-size=320` to keep the workload conservative; the heap cap is not a guarantee against total process memory exhaustion. The API and worker share CPU and memory. Render Free services can restart, have ephemeral local filesystems, and spin down after 15 minutes without inbound traffic; waking takes about a minute. While spun down, the worker cannot process scheduled jobs. The service has 750 free instance-hours per workspace per month. Simulated delivery requires no SMTP access. See [Render's Free instance limitations](https://render.com/docs/free).

Only the Web Service is configured as Free here. The blueprint's PostgreSQL and Key Value plans are separate resources and may incur charges; review their plans before applying it. The blueprint does not create Elasticsearch. For the existing Elasticsearch API compatibility, use a separately provisioned HTTPS service and credentials. Without Elasticsearch, authenticated email search returns unavailable; the original assignment brief is absent, so whether search infrastructure may be omitted cannot be determined.

The Render API's default `https://reachinbox-api-8fkq.onrender.com` hostname is the Vercel proxy target. Verify the actual Render hostname and update [frontend/vercel.json](./frontend/vercel.json) if it differs.

Set these Render values using the stable Vercel production domain. Keep secrets in Render's environment settings:

| Variable | Required value |
| --- | --- |
| `FRONTEND_URL` | Exact Vercel origin, e.g. `https://<VERCEL_PROJECT>.vercel.app` (no path) |
| `GOOGLE_CALLBACK_URL` | `https://<VERCEL_PROJECT>.vercel.app/api/auth/google/callback` |
| `SLACK_REDIRECT_URI` | `https://<VERCEL_PROJECT>.vercel.app/api/slack/callback` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Web OAuth credentials |
| `SESSION_SECRET` | New random secret of at least 32 characters |
| `ELASTICSEARCH_URL` | `https://<ELASTICSEARCH_HOST>` |
| `ELASTICSEARCH_API_KEY` **or** `ELASTICSEARCH_USERNAME` and `ELASTICSEARCH_PASSWORD` | Credentials for that Elasticsearch deployment; configure only one method |
| `ELASTICSEARCH_CA_CERT_PATH` | Optional filesystem path when Elasticsearch uses a private CA; the cert must be provisioned securely on both Render services |
| `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_TOKEN_ENCRYPTION_KEY` | Required only when enabling Slack OAuth; preserve the encryption key for existing encrypted tokens |
| `SLACK_NOTIFICATIONS_ENABLED` | Keep `false` unless live Slack notifications are specifically approved and configured |

Add the two Vercel callback URLs to the Google and Slack app configurations, and set `VITE_API_BASE_URL=/api`. The frontend starts OAuth through the same `/api` proxy; the browser's first-party Lax session cookie is sent on the provider's top-level callback GET. OAuth state validation and authenticated Slack callback checks remain enabled. Do not change cookie or CSRF behavior. Set `DATABASE_URL` and `REDIS_URL` through the Render blueprint's linked services. Production must use `NODE_ENV=production`, `EMAIL_DELIVERY_MODE=simulated`, and `LOCAL_TEST_API_ENABLED=false`; do not replace these with real-email delivery settings.

Render Build Command (service root directory `backend`):

```text
npm ci && npm run prisma:generate && npm run build
```

Render Start Command:

```text
npm run db:deploy && npm start
```

The blueprint sets `RUN_EMAIL_WORKER=true`, `EMAIL_WORKER_CONCURRENCY=1`, `EMAIL_DELIVERY_MODE=simulated`, and `NODE_OPTIONS=--max-old-space-size=320`. No separate `worker` service or worker start command is needed. The frontend build remains `npm ci && npm run build` in the Vercel `frontend` root. This configuration is prepared but has not been deployed or validated against live Vercel, Render, or Elasticsearch accounts. A production rollout also needs an operator to configure services and secrets, apply provider callback settings, and verify database migrations, OAuth, proxy cookie forwarding, queue processing, and TLS without enabling real external notifications.

### Submission documentation

- [Assignment compliance audit](./docs/PHASE20_ASSIGNMENT_AUDIT.md)
- [Google OAuth setup](./docs/GOOGLE_OAUTH_SETUP.md)
- [Slack OAuth and notification setup](./docs/SLACK_OAUTH_SETUP.md)
- [Manual setup checklist](./docs/MANUAL_SETUP_CHECKLIST.md)
- [Final implementation report](./docs/FINAL_IMPLEMENTATION_REPORT.md)
- [API reference](./docs/API.md), [Verification results](./docs/TESTING.md), and [Demo walkthrough](./docs/DEMO.md)
- [Phase 18–19 application screenshots](./docs/phase18-19-screenshots/)

The implementation history below records earlier phase-specific decisions; the current overall status and limitations above take precedence where later phases supersede an earlier phase's state.

## Infrastructure Setup

### Prerequisites

- Docker Desktop with the Docker Engine and Docker Compose plugin available.
- The Compose services use approximately 512 MB of JVM heap for Elasticsearch, in addition to container overhead.

### Environment configuration

The root `.env` file is used by Docker Compose and must not be committed. Copy `.env.example` to `.env` and set `POSTGRES_PASSWORD` to a strong local development password before starting the services. Host port variables default to PostgreSQL `5432`, Redis `6379`, and Elasticsearch `9200`; change them in `.env` if those ports are occupied.

The backend's `backend/.env` contains local connection settings for these services. Update its database URL if you change the PostgreSQL password or host port.

### Start and check services

Run these commands from the project root:

```powershell
docker compose config --quiet
docker compose up -d
docker compose ps
```

Wait until PostgreSQL, Redis, and Elasticsearch report `healthy` in `docker compose ps`. The Compose health checks use `pg_isready`, `redis-cli ping`, and the Elasticsearch cluster-health HTTP endpoint.

### Stop, restart, and persistence

Stop the containers without deleting data:

```powershell
docker compose stop
```

Start them again:

```powershell
docker compose start
```

Or restart the project services:

```powershell
docker compose restart
```

Data is stored in the named volumes `reachinbox-postgres-data`, `reachinbox-redis-data`, and `reachinbox-elasticsearch-data`. Do not use `docker compose down -v` if you want to retain the data.

### Ports and local-development security

All host ports are bound to `127.0.0.1` only: PostgreSQL `5432`, Redis `6379`, and Elasticsearch `9200` by default. Redis AOF persistence is enabled, with `noeviction` configured for future BullMQ compatibility. Elasticsearch is configured as a single-node cluster with a 512 MB minimum and maximum JVM heap.

These settings are for local development only. Elasticsearch security and TLS are disabled, and Redis has no authentication configured. The loopback bindings limit host exposure but do not make these configurations suitable for production or for an untrusted shared machine.

### Pinned image versions

- PostgreSQL `16.11-alpine`
- Redis `7.4.7-alpine`
- Elasticsearch `8.19.8`

Image tags are explicitly pinned to make local infrastructure behavior reproducible.

## Database and Prisma Setup

### Prisma configuration

The backend uses Prisma ORM `7.10.1` with PostgreSQL through `@prisma/adapter-pg` and the `pg` driver. Prisma 7 reads its datasource URL from `backend/prisma.config.ts`; the config loads `backend/.env`. The generated client is written to `backend/src/generated/prisma` and is ignored by Git, so generate it after installing dependencies.

```powershell
Set-Location backend
npm run prisma:generate
```

The backend creates one shared Prisma client with the PostgreSQL driver adapter. Startup verifies the database connection before listening on port 4000; SIGINT and SIGTERM close the HTTP server and database client. Development logs warnings and errors, without logging the database URL.

### Schema and relationships

`backend/prisma/schema.prisma` defines:

- `User`, `Sender`, `Campaign`, and `EmailJob` for ownership and scheduling data.
- `SlackConnection` for a future per-user Slack connection.
- `OutboxEvent` for durable PostgreSQL-to-queue/search synchronization.
- `SendAttempt` for each send lifecycle attempt.

A user can own multiple senders, campaigns, and email jobs, and at most one Slack connection. Campaigns and jobs reference their sender and owner with composite foreign keys, preventing a campaign or job from using another user's sender. Jobs also reference a campaign owned by the same user. Deleting users, senders, or campaigns that still have dependent records is restricted; deleting an email job cascades only to its send-attempt records.

All scheduling and lifecycle timestamps use PostgreSQL `TIMESTAMPTZ(3)`. JavaScript `Date` values represent UTC instants; keep API and queue timestamps in UTC and convert only for display. Indexes support user/status/scheduled-time and user/status/sent-time lookups, global status/schedule scans, sender job queries, campaign listing, outbox polling, and attempt history. The unique campaign/sequence index also supports campaign ordering.

PostgreSQL check constraints in the initial migration enforce positive hourly limits and sequence/attempt numbers, nonnegative delay/count values, and a sent timestamp for jobs in `SENT` state. These checks are handwritten in `prisma/migrations/20261124133435_init/migration.sql` because Prisma schema syntax does not express check constraints.

### Migrations and verification

Run commands from `backend`:

```powershell
npm run db:migrate -- --name descriptive_change
npm run db:deploy
npm run prisma:generate
npm run db:studio
npm run db:verify
```

`db:migrate` creates and applies a development migration; `db:deploy` applies existing migrations without resetting data. The initial migration is tracked under `backend/prisma/migrations`. Never use `prisma migrate reset` for this project database.

The repeatable `db:verify` script uses temporary `example.com` records to exercise relationships, foreign keys, uniqueness, idempotency, ownership isolation, updates, transactions, outbox events, and send attempts. It sends no email and removes only records it created.

### Ownership, idempotency, and credential handling

Email-job idempotency keys and non-null queue-job IDs are unique. Campaign request idempotency keys are unique per owner; sequence numbers are unique within each campaign. Composite ownership foreign keys are enforced by PostgreSQL, not only by application validation.

`Sender.smtpCredentialRef` stores a locator for a future secret manager entry, never an SMTP password. `SlackConnection.oauthTokenCiphertext` is reserved for application-encrypted ciphertext; no plaintext credential should be written to it. Phase 3 did not implement a secret manager, credential encryption/key management, Google or Slack OAuth, BullMQ workers, Elasticsearch indexing, or SMTP sending. Phase 4 adds a local-only BullMQ worker and Ethereal test SMTP delivery; the restrictions below still apply.

`OutboxEvent` stores non-secret JSON payloads in the same database as application changes, allowing later workers to reliably publish queue and search updates. It deliberately has no polymorphic foreign key; event creation should be in the same transaction as the entity change, and consumers should be idempotent.

## Phase 4: Local Email Scheduling

Phase 4 implements the first local-only scheduling and delivery lifecycle. It is intentionally not an authenticated or production email service.

### Local configuration and startup

Keep all actual settings in the ignored `backend/.env`; `backend/.env.example` contains placeholders only. Preserve the existing database and Redis URLs, then configure:

- `NODE_ENV=development` and `LOCAL_TEST_API_ENABLED=true` to enable local test routes. Routes are hidden unless both settings match and requests arrive over loopback.
- `LOCAL_TEST_BATCH_LIMIT` (capped at 5), `MIN_TEST_SEND_DELAY_SECONDS` (at least 10 seconds), `EMAIL_WORKER_CONCURRENCY=1`, and the bounded BullMQ/outbox retry settings.
- `ETHEREAL_TEST_ACCOUNTS=primary,secondary` and the six account settings: `ETHEREAL_PRIMARY_EMAIL`, `ETHEREAL_PRIMARY_USERNAME`, `ETHEREAL_PRIMARY_PASSWORD`, `ETHEREAL_SECONDARY_EMAIL`, `ETHEREAL_SECONDARY_USERNAME`, and `ETHEREAL_SECONDARY_PASSWORD`. Obtain each set from a separate Ethereal test account. Never commit or print these values.

The transport is pinned to `smtp.ethereal.email:587` with `secure: false` and STARTTLS required. After editing credentials, rerun `npm run seed:local` to sync each sender record's email and username. Start or restart `npm run worker` after changing `.env` so the worker loads the updated process environment.

Start the local infrastructure as described above, then use separate backend terminals:

```powershell
Set-Location backend
npm run seed:local
npm run dev
```

In another backend terminal, start the queue worker:

```powershell
Set-Location backend
npm run worker
```

The repeatable seed upserts one fixed local test identity and two Ethereal sender references; it does not store SMTP passwords in PostgreSQL. The API selects this identity internally and does not accept a client-supplied user ID.

### Local API and delivery safety

The local API is mounted at `/api/dev`:

- `GET /api/dev/senders` returns safe sender metadata, without credential references or usernames.
- `POST /api/dev/schedule` creates a campaign, email jobs, and outbox events atomically.
- `GET /api/dev/emails/scheduled` and `GET /api/dev/emails/sent` list the local test jobs.
- `GET /api/dev/emails/:emailJobId` returns a job and its attempt history.

Only fictional recipients at the exact `example.com` domain are accepted. The worker checks that restriction again before delivery. The SMTP transport host and port are fixed to `smtp.ethereal.email:587`; sender references must be `ethereal:primary` or `ethereal:secondary` and match the corresponding local environment settings. No real-recipient or arbitrary SMTP sending path is implemented. Review delivery previews through Ethereal; messages are not delivered to real inboxes.

An idempotency key can only be reused with the same scheduling request. Past start times are shifted to the current time, while original and effective schedule timestamps are both retained. Batches are limited to five unique recipients, send concurrency is one, and sender/global minimum delays are enforced.

PostgreSQL is the source of truth. The transactional outbox publishes only `{ emailJobId }` payloads to the `reachinbox-test-emails` BullMQ queue, using a stable job ID. The worker atomically claims jobs and records `SendAttempt` rows. Definite pre-acceptance failures receive bounded retries; ambiguous SMTP outcomes transition to `RECONCILIATION_REQUIRED` rather than risking duplicate delivery. A job interrupted while processing is also reconciled instead of automatically resent.

### Verification

Run the local scheduling verification after seeding and with the live worker stopped. It checks API validation, idempotency, outbox publishing, and worker/database lifecycle using an injected simulated delivery implementation; it does not contact SMTP. The script shares the production test queue, so do not run it concurrently with the live worker.

```powershell
Set-Location backend
npm run verify:scheduler
npm run typecheck
npm run build
```

Live Ethereal delivery requires valid account credentials in the ignored `backend/.env`. Both configured accounts have been independently verified for SMTP connectivity/authentication, and one fictional `example.com` message from each sender was accepted by Ethereal. Their jobs reached `SENT`, each has a successful `SendAttempt`, a stored SMTP message ID, ordered scheduled/sent timestamps, and an Ethereal preview. These checks do not enable delivery to real inboxes.

## Phase 5: Simulated Concurrency and Rate Limits

Phase 5 adds concurrency and sender pacing only to the explicit simulated delivery mode. `EMAIL_DELIVERY_MODE` accepts `ethereal` or `simulated` and defaults to `ethereal`. Ethereal mode rejects `EMAIL_WORKER_CONCURRENCY` values above 1; the existing five-recipient API cap and ten-second minimum remain in force. Simulated mode permits concurrency from 1 through 16. Do not run a high-concurrency simulated worker against the live test queue.

`Sender.hourlyLimit` controls each sender's simulated per-hour cap. `SIMULATED_MIN_SEND_DELAY_MS` sets start-to-start pacing in simulation and defaults to `MIN_TEST_SEND_DELAY_SECONDS * 1000`; `SIMULATED_DELIVERY_LATENCY_MS` controls fake delivery latency and defaults to 25 ms. These settings never change the Ethereal transport or send synthetic jobs through SMTP.

In simulated mode, workers lock the sender row in PostgreSQL before reserving a delivery slot. The `email_jobs.delivery_slot_at` timestamp persists reservations used for both UTC-hour counting and minimum-delay pacing. Processing, sent, and ambiguous/reconciliation-required jobs hold their reservation; definite failures release it. When a sender reaches its hourly cap, the job remains `DEFERRED`, its BullMQ job is moved to the next UTC hour, and no send attempt is created. The queue's stable job ID is retained. Pending work is considered by original schedule, creation time, sequence, and ID to preserve order as much as possible. PostgreSQL reservations and Redis delayed jobs survive worker-process restarts.

Run the repeatable synthetic verification from `backend`:

```powershell
npm run verify:phase5
```

The verifier requires a clean waiting/active/delayed queue and no pending scheduling outbox events. It uses two simulated workers at concurrency 4 each, a test-only 5 ms minimum interval, and 30 ms fake delivery latency. It verifies a three-per-hour sender limit under concurrency, next-UTC-hour deferral without failed attempts, delayed-job and rate-reservation recovery in a fresh worker process, and 1,000 synthetic `example.com` jobs. It also checks that the two Ethereal sender records and their previously sent job IDs remain unchanged. The script removes only its own synthetic queue jobs and database records. It makes no SMTP connections.

The recorded Phase 5 run passed: 3 rate-limited test sends completed, 5 jobs were preserved for the next hour, all 1,000 load jobs completed through simulated delivery, observed peak simulated concurrency was 3 (within the configured capacity of 8), and measured start intervals met the configured 5 ms minimum. The shorter interval is a test-only override inside the verifier; normal simulated operation defaults to the existing ten-second minimum. The hourly reservation is based on delivery start time, so an ambiguous send conservatively consumes a slot rather than risking a duplicate or quota overrun.

## Phase 6: Restart Recovery, Persistence, and Idempotency

Run the repeatable Phase 6 verification from `backend` while PostgreSQL and Redis are healthy, the local test configuration is enabled, and the test queue has no unrelated waiting, active, delayed, or pending outbox work:

```powershell
Set-Location backend
npm run verify:phase6
```

The verifier uses fictional `example.com` recipients and simulated sender records only. Its child processes remove all Ethereal environment variables and use an injected simulated delivery service. It never connects to SMTP. It starts and stops isolated worker and outbox-publisher processes without binding another HTTP listener. It also restarts only the PostgreSQL and Redis containers with `docker compose restart`; it does not remove containers or named volumes. The currently running HTTP backend is left untouched, so this check exercises the fresh outbox-publisher startup path rather than stopping the existing HTTP listener.

The test verifies that:

- A stale, interrupted outbox claim is recovered and published with the stable BullMQ job ID. A separate outbox event survives the PostgreSQL restart, is returned to `PENDING`, and is published by a fresh publisher process.
- Future synthetic jobs remain `SCHEDULED` in PostgreSQL and delayed in BullMQ after worker restarts and the Redis AOF restart. Their scheduled timestamps and empty delivery reservations remain unchanged.
- A completed simulated job stays `SENT` after worker restarts with one successful `SendAttempt`; it is not delivered again.
- The persisted state representing an interrupted delivery (`PROCESSING`, one in-flight `SendAttempt`, and a reserved delivery slot) is reconciled by a fresh worker to `RECONCILIATION_REQUIRED`. The attempt count and rate reservation remain intact, and no second simulated delivery begins.
- Repeating an identical scheduling request with its idempotency key returns the original campaign and job. Reusing the key with a different request returns HTTP 409 and creates no second campaign.
- An isolated Redis key survives the restart with AOF enabled, and PostgreSQL synthetic rows, job states, timestamps, attempts, and rate reservations remain consistent.
- Both existing Ethereal sender records and their previously sent job IDs remain unchanged.

The script removes only its own synthetic database records, queue jobs, and temporary Redis key. It refuses to run when unrelated queue or scheduling-outbox work is present. The completed Phase 6 verification passed all of these checks; PostgreSQL and Redis were healthy again after restart.

## Phase 7: Email Search and Queue Monitoring

PostgreSQL remains authoritative for email jobs. Elasticsearch is a rebuildable search projection, not a second source of truth. The pinned `@elastic/elasticsearch` client is version `8.19.1`, compatible with the local Elasticsearch `8.19.8` service. The client reads `ELASTICSEARCH_URL`, uses a two-second request timeout, and does not retry each request internally. Elasticsearch connectivity and index initialization happen asynchronously at backend startup; an Elasticsearch outage does not prevent the HTTP server or delivery scheduler from starting.

### Index and synchronization

The versioned index is `reachinbox-email-jobs-v1`. Initialization creates it only when absent and does not overwrite existing mappings. The mapping is explicit:

| Fields | Elasticsearch mapping |
| --- | --- |
| `emailJobId`, `campaignId`, `userId`, `senderId`, `senderEmail`, `recipientEmail`, `status` | `keyword` |
| `subject` | `text` with a `keyword` subfield for sorting |
| `body` | `text` |
| `scheduledAt`, `sentAt`, `createdAt`, `updatedAt` | `date` |

Documents contain only email-job metadata and the fictional test message body. SMTP usernames/passwords, credential references, OAuth tokens, message-attempt errors, and other secrets are excluded. Documents use the PostgreSQL email-job ID as their Elasticsearch `_id`, making repeated indexing an upsert rather than a duplicate.

Creating a job and changing a job's lifecycle status writes an `EMAIL_SEARCH_SYNC` outbox event in the same PostgreSQL transaction as the change. A separate publisher processes these events, reloads the current database record, and indexes its latest state. This publisher is independent of BullMQ queue publication: Elasticsearch outages keep sync events pending with a redacted error and bounded exponential retry delay, rather than blocking scheduling or delivery. Interrupted publisher claims are recovered on startup. Repeated events are safe because indexing uses the stable document ID. Indexing is restricted to the fixed local test identity and `example.com` recipients.

### Development-only APIs

These APIs are mounted under `/api/dev`. They require `NODE_ENV=development`, `LOCAL_TEST_API_ENABLED=true`, and a loopback connection; they always scope data to the seeded local test owner.

- `GET /api/dev/emails/search` — search the subject or body as a phrase, or filter by exact fictional `recipientEmail`, `senderId`, Prisma delivery `status`, and `scheduledFrom`/`scheduledTo` ISO-8601 timestamps. Results include `items`, `total`, `page`, and `pageSize`. `pageSize` is capped at 100 and deep offsets are bounded. Supported `sortBy` values are `scheduledAt`, `sentAt`, `createdAt`, `updatedAt`, `subject`, and `status`; `sortOrder` is `asc` or `desc`.
- `GET /api/dev/queue/monitor` — reports BullMQ waiting, active, delayed, completed, failed, and prioritized counts plus Redis/queue health. Its PostgreSQL delivery-status counts are a separate response field; Redis counts are not presented as delivery status.
- `GET /api/dev/dashboard/summary` — reports total local test jobs, pending, processing, sent, failed, and reconciliation-required counts, all lifecycle status totals, sender-wise status totals, queue health/counts, and Elasticsearch health.

For example, URL-encode query values and timestamps:

```text
GET http://localhost:4000/api/dev/emails/search?subject=follow%20up&status=SCHEDULED&page=1&pageSize=20&sortBy=scheduledAt&sortOrder=asc
GET http://localhost:4000/api/dev/emails/search?recipientEmail=test%40example.com&scheduledFrom=2026-01-01T00%3A00%3A00Z
GET http://localhost:4000/api/dev/queue/monitor
GET http://localhost:4000/api/dev/dashboard/summary
```

The APIs accept filters, not raw Elasticsearch DSL or BullMQ operations. They return no queue payloads or credentials. These development endpoints are not a substitute for production authentication and authorization.

### Reindex and verification

Run the safe, repeatable reindex/reconciliation command from `backend` when rebuilding the projection or recovering records that predate Phase 7:

```powershell
Set-Location backend
npm run search:reindex
```

It requires the local-test API development flag, verifies the database and Elasticsearch connections, pages through the fixed local test owner's records, indexes only fictional `example.com` recipients, and refreshes the index. It also removes only Elasticsearch documents in that local owner's namespace that have no matching current fictional-recipient database job. PostgreSQL records, including sent-email records, are never removed by reindexing; documents for other owners are untouched.

Run the isolated Phase 7 integration verification with PostgreSQL, Redis, and Elasticsearch running:

```powershell
npm run verify:phase7
```

The verification uses a temporary in-process loopback HTTP listener (not port 4000), synthetic records, and no worker or SMTP connection. It checks index initialization, subject/body/recipient search, sender and status filters, scheduled-date filtering, pagination and sorting, status-update synchronization, stable-ID duplicate prevention, retry after a simulated Elasticsearch outage, owner isolation, queue monitoring, dashboard totals, and preservation of both Ethereal sender records and their previously sent job IDs. It removes only the records and search documents created by that run.

The Phase 7 verification passed after the Phase 6 PostgreSQL/Redis restart checks. The database, existing scheduler, Phase 5 simulated concurrency/load (including 1,000 jobs), and Phase 6 restart/idempotency verifications also passed in the same validation run. That Phase 7 reconciliation synchronized the two existing sent test jobs and removed 1,009 orphaned local-test search documents; PostgreSQL sent records were not changed, and a repeat reconciliation removed zero documents. During the later Phase 14 review, reconciliation removed another 2,018 stale local-test documents left by accumulated synthetic runs. After Phase 14 fixture cleanup, the final reconciliation indexed the two current database-backed jobs and removed zero stale documents. The existing backend returned HTTP 200 from `/api/health`; the queue, Elasticsearch, and all three Compose services were healthy.

### Limitations and local security

The index is a local development projection, not an authenticated public search service. Elasticsearch security remains disabled in the local Compose configuration; do not expose its port publicly. Search synchronization retries pending events with increasing delays but has no automatic dead-letter cap; inspect the outbox and logs if Elasticsearch remains unavailable. A failed search API request returns a temporary-unavailable response while PostgreSQL records remain intact. The verifier uses simulated data only and does not increase SMTP throughput or use real recipients.

### SMTP delivery guarantees

Idempotency prevents duplicate scheduling requests from creating another campaign or email job, and stable queue IDs prevent duplicate outbox publication from creating a second queue entry. These guarantees do not make SMTP exactly-once: a remote SMTP server can accept a message while the connection or local database write fails before acceptance is recorded. The system therefore records ambiguous outcomes as `RECONCILIATION_REQUIRED` and does not automatically retry them. Such cases require manual reconciliation; the SMTP protocol and Ethereal message IDs do not provide a transactional, end-to-end idempotency guarantee.

### Scope and production warning

Phases 8 and 9 add Google sign-in and optional per-user Slack notifications, but do not add a frontend, sender credential vault, real-recipient email delivery, or production-ready authorization for the local scheduling APIs. Local scheduling routes must remain disabled outside development. Ethereal credentials are local test credentials only; SMTP failures and message previews are test-only. Do not expose this backend or its local APIs to an untrusted network.

## Phase 8: Google OAuth and User Sessions

Google sign-in uses the OpenID Connect authorization-code flow with state, nonce, and PKCE (`S256`). ID tokens are validated for issuer, audience, expiry, subject, and verified email. An existing account is not linked to a different Google subject merely because the email address matches.

Configure these values in the ignored `backend/.env`:

```dotenv
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CALLBACK_URL=http://localhost:4000/api/auth/google/callback
SESSION_SECRET=
FRONTEND_URL=http://localhost:5173
```

In Google Cloud Console, create a Web application OAuth client and add the callback URL above as an authorized redirect URI. The requested OpenID Connect scopes are `openid email profile`. Set `SESSION_SECRET` to at least 32 random characters; do not reuse the OAuth client secret. The callback URL must exactly match the Google Console value. Use HTTPS URLs in production.

Sessions are stored in the existing Redis service. The browser cookie is `HttpOnly`, `SameSite=Lax`, and `Secure` under production/HTTPS configuration. The session ID is rotated after successful sign-in; provider tokens are not stored in session data.

- `GET /api/auth/google` starts sign-in.
- `GET /api/auth/google/callback` validates the provider response and establishes a session.
- `GET /api/auth/me` returns the authenticated user's public profile.
- `POST /api/auth/logout` destroys the session.
- `GET /api/account/email-jobs` and `GET /api/account/email-jobs/:emailJobId` return only records owned by the authenticated session user.

The repeatable `npm run verify:phase8` command uses a mocked OIDC provider and isolated temporary users. It validates state/nonce/PKCE flow handling, session rotation and expiry, logout, email-link conflict rejection, ownership isolation, development-only route restrictions, and preservation of the existing Ethereal records. No real Google authorization request is made by this verification. Configure a Google OAuth client to test real sign-in; credentials are intentionally not included in this repository.

## Phase 9: Slack OAuth and Test Notifications

Slack connections are per authenticated user. OAuth state is session-bound, expires after ten minutes, and is one-use. The integration requests only the `chat:write` bot scope and requires the provider's granted scope to be exactly that value. Choose a test channel ID when starting the connection; the bot must be permitted to post in that channel.

Configure the following in the ignored `backend/.env`:

```dotenv
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=
SLACK_REDIRECT_URI=http://localhost:4000/api/slack/callback
SLACK_TOKEN_ENCRYPTION_KEY=
SLACK_NOTIFICATIONS_ENABLED=false
```

Create a Slack app, add `chat:write` under Bot Token Scopes, add the callback URL above under OAuth & Permissions, then install the app to the intended workspace. Set the client ID/secret and authorize the app through the authenticated connection route. Generate a 32-byte AES key for `SLACK_TOKEN_ENCRYPTION_KEY` and paste it into the ignored environment file without sharing it:

```powershell
$key = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
Set-Clipboard $key
"A fresh 32-byte key is on the clipboard; paste it into backend/.env."
```

The encryption key must remain stable while ciphertext exists in PostgreSQL; rotating it requires a deliberate token re-encryption procedure. Slack tokens are stored only as AES-256-GCM ciphertext with the owning user ID bound as authenticated data. The status API never returns ciphertext. Disconnect attempts token revocation and removes only the authenticated user's connection.

- `GET /api/slack/connect?channelId=C...` starts the authenticated OAuth flow for the explicitly selected channel.
- `GET /api/slack/callback` validates state, exchanges the code, and stores the encrypted token.
- `GET /api/slack/status` returns the current user's workspace/channel connection state.
- `POST /api/slack/disconnect` revokes and removes only the current user's connection.
- `POST /api/slack/test-notification` accepts an allowed notification `type` and a fictional test record ID; send a unique `Idempotency-Key` header. The endpoint is disabled unless `SLACK_NOTIFICATIONS_ENABLED=true` and is limited to three new manual notifications per user per minute.

Only simulated `example.com` test-job lifecycle events are eligible for automatic notifications. Notification text contains a lifecycle label and job ID only; it excludes recipients, subjects, email bodies, and SMTP data. The PostgreSQL outbox makes notifications durable and deduplicated. Rate-limit responses are retried at most three times with a bounded delay; an ambiguous network outcome is marked `RECONCILIATION_REQUIRED` and is never automatically resent. Definite invalid/revoked-token responses mark the connection as needing attention without changing email-job status.

**Live Slack posting is deliberately disabled in development and tests.** Setting `SLACK_NOTIFICATIONS_ENABLED=true` in development may enqueue outbox rows but does not start the live publisher. The publisher can send only when both `NODE_ENV=production` and `SLACK_NOTIFICATIONS_ENABLED=true`; use a separately controlled production deployment to exercise real Slack delivery. The Phase 9 verifier injects mocked Google/Slack OAuth providers and a mocked Slack transport, and makes no external Slack requests or posts. It verifies OAuth denial/state replay, token encryption and owner binding, ownership boundaries, idempotency, rate limits, retries, ambiguous-outcome handling, revoked-token handling, and preservation of the Ethereal senders and sent jobs.

Run the mocked integration checks from `backend`:

```powershell
npm run db:deploy
npm run prisma:generate
npm run verify:phase8
npm run verify:phase9
npm run typecheck
npm run build
```

The additive Phase 9 migration adds notification outbox idempotency/availability fields and the reconciliation status; it does not reset or delete existing data. The Phase 9 migration and mocked verification have been applied and passed. No Google or Slack client credentials have been configured or used, so live OAuth consent and production Slack delivery remain unverified.

## Phases 10–11: Frontend Foundation and Dashboard UI

The React 19, TypeScript, Vite, Tailwind CSS, and React Router frontend lives in `frontend/`. It provides a responsive, keyboard-accessible dashboard shell and pages for overview, scheduled/sent/failed email views, test composition, sender accounts, settings, and Slack integration. Route-level page chunks are loaded on demand.

### Local setup and development

Use Node.js 24 and npm. From `frontend`, install the pinned dependencies, copy the safe environment template, and start Vite:

```powershell
Set-Location frontend
npm install
Copy-Item .env.example .env
npm run dev
```

Open `http://localhost:5173`. Vite binds to loopback port 5173; the existing backend is expected at `http://localhost:4000`. The ignored `frontend/.env` uses:

```dotenv
VITE_API_BASE_URL=http://localhost:4000/api
VITE_MOCK_MODE=false
VITE_LOCAL_TEST_MODE=true
VITE_GOOGLE_OAUTH_ENABLED=false
VITE_SLACK_OAUTH_ENABLED=false
```

The local test workspace is available only in Vite development mode with `VITE_LOCAL_TEST_MODE=true`. Its browser-local access flag is not a Google-authenticated session. Backend test routes remain separately guarded by development configuration, loopback socket/Host checks, and rejection of proxy-forwarding headers. In this mode, dashboard, sender, search, queue, and scheduling data come from the backend; the frontend does not connect to SMTP. Scheduling accepts only fictional `example.com` recipients and retains the backend's small batch limits. Mock mode can instead be enabled explicitly with `VITE_MOCK_MODE=true`; mock data is in-memory and never calls the backend. Google and Slack OAuth remain disabled in the checked-in example configuration.

### Routes and behavior

- `/login` — Google sign-in entry and explicitly gated local demo access.
- `/` — backend dashboard metrics, recent activity, sender summaries, and queue/search health in local test mode.
- `/scheduled`, `/sent`, `/failed` — server-side searchable, filterable, sortable, paginated email views with detail previews.
- `/compose` — validates sender, dates, rate/delay settings, maximum batch size, duplicate addresses, and `example.com`-only recipients before creating a local test schedule with a stable idempotency key.
- `/senders`, `/settings`, `/slack` — sender overview, runtime/API settings, and test-only Slack integration status.

The local workspace contains seven static PNG design references under `design-reference/`; there is no editable Figma source. These images are not required to run the application and are excluded from the source commit because they display sample sender/recipient content. The UI was reviewed for responsive behavior but is not claimed to be a pixel-matched implementation of an approved design.

### Frontend verification

Run these commands from `frontend`:

```powershell
npm run typecheck
npm run lint
npm run test
npm run build
```

The frontend suite covers protected-route redirection, local test access, scheduled-list pagination and recipient search, fictional-recipient validation, scheduling request/idempotency serialization, multi-status search serialization, and session-expiration handling. Current verification results are recorded in the Phase 12–13 section below.

## Phases 12–13: Frontend Integration and Application Verification

The local-test UI now consumes the existing backend APIs rather than mock fixtures:

- `GET /api/dev/senders`
- `POST /api/dev/schedule`
- `GET /api/dev/emails/search`
- `GET /api/dev/queue/monitor`
- `GET /api/dev/dashboard/summary`

Email search uses server-side filtering and pagination. The schedule adapter forwards the idempotency key, while the compose flow blocks duplicate submissions and validates the fictional recipient domain and sender pacing limits. Local test access remains separate from authenticated Google identity; Slack OAuth and notification posting are not enabled by this frontend mode. When local test mode is disabled or the app is built for production, the frontend adapters reject development-only requests rather than attempting to call them.

Verification performed against the existing local services:

- Backend database, scheduler, and Phase 5–9 verification scripts passed. Synthetic delivery checks used simulated delivery; Phase 8–9 used mocked OAuth/provider behavior.
- Backend typecheck and build passed; frontend typecheck and production build passed.
- All 7 frontend tests passed. `npm run lint` exited successfully with one non-fatal React Hook Form/React Compiler compatibility warning in `ComposeEmailPage.tsx`.
- The existing backend health endpoint returned `OK`; PostgreSQL, Redis, and Elasticsearch containers were healthy.
- Direct local API checks returned two configured sender records, a healthy queue, a dashboard summary, and paginated email search results. A non-loopback `Host` request to a development-only API was rejected with HTTP 403.
- No additional backend or email worker process was started for these checks. The regression scripts created and cleaned their isolated synthetic fixtures. No SMTP delivery, live Google OAuth, or live Slack operation was performed.

The security review of the integration changes found no vulnerabilities. The frontend remains a local-development interface; it does not add production authentication or authorize access to local test APIs.

## Phases 14–15: Final Application Verification and Submission Preparation

The final review added repeatable architecture, API, test, and demo documentation:

- [Architecture](./docs/ARCHITECTURE.md)
- [API reference](./docs/API.md)
- [Verification results](./docs/TESTING.md)
- [Local demo and assignment checklist](./docs/DEMO.md)

The browser end-to-end pass scheduled one fictional email through the compose UI. The schedule endpoint returned HTTP 201 with exactly one POST; after the simulated worker processed it, PostgreSQL showed `SENT`, one successful `SendAttempt`, and both scheduled and sent timestamps. Its message ID was synthetic and no Ethereal preview was created. No SMTP connection was made.

That end-to-end run exposed a mismatch: worker eligibility already permitted Ethereal-tagged test senders in simulated mode, but the simulated transport rejected them. The transport guard now accepts only `ethereal:` or `simulated:` test sender references and continues to reject unknown references. Three focused transport tests pass. The two pre-fix jobs and successful post-fix job were removed as isolated synthetic fixtures; the two existing Phase 4.1 Ethereal sent records remain intact.

Final regression checks passed for database, scheduler, Phases 5–9, backend/frontend typechecks, builds, frontend tests, simulated transport tests, and npm audits (zero advisories). The final local backend health endpoint and PostgreSQL, Redis, Elasticsearch, queue, and search health checks were healthy. The final reindex found two current database-backed jobs and zero stale local-test documents. `npm run lint` exited successfully with one pre-existing, non-fatal React Hook Form/React Compiler compatibility warning in `ComposeEmailPage.tsx`; see [Verification results](./docs/TESTING.md).

Google and Slack OAuth credentials remain unconfigured, so live provider flows are not claimed as tested. The checked-in environment templates contain placeholders only; local credentials remain in ignored `.env` files. This project remains a local testing assignment sandbox and is not production-ready.

## Phases 16–17: Figma-Based UI Redesign and Verification

The frontend is restyled around the seven static PNG references in `design-reference/`:

- `01-login.png` — centered local-sign-in card, light-green Google option, and disabled email/password fields.
- `02-compose-recipients.png` and `03-compose-email.png` — recipient, sender, subject, scheduling, editor, and attachment-preview states.
- `04-send-later.png` — top-right send-later popover with timezone-aware tomorrow presets.
- `05-email-details.png` — plain-text email details with sender/recipient metadata and unsupported actions clearly disabled.
- `06-sent-emails.png` — compact neutral Sent rows.
- `07-scheduled-emails.png` — compact scheduled rows with orange schedule indicators.

The redesign uses the existing React/Vite/Tailwind application rather than a replacement dashboard. It preserves protected routes, local-loopback test restrictions, five-recipient batching, `@example.com` validation, sender pacing/hourly limits, stable idempotency keys, and simulated delivery. Recipient-list files and attachment previews remain local browser previews only; neither is uploaded or attached to backend email records.

Actual 1440 × 900 application captures are stored in [docs/ui-screenshots/](./docs/ui-screenshots):

- [01-login.png](./docs/ui-screenshots/01-login.png)
- [02-compose-recipients.png](./docs/ui-screenshots/02-compose-recipients.png)
- [03-compose-email.png](./docs/ui-screenshots/03-compose-email.png)
- [04-send-later.png](./docs/ui-screenshots/04-send-later.png)
- [05-email-details.png](./docs/ui-screenshots/05-email-details.png)
- [06-sent-emails.png](./docs/ui-screenshots/06-sent-emails.png)
- [07-scheduled-emails.png](./docs/ui-screenshots/07-scheduled-emails.png)

Final verification for this phase:

- Backend `db:verify`, scheduler, Phase 5–9, and simulated-email verifiers passed with isolated synthetic data.
- Backend typecheck/build, frontend typecheck/test/lint/build passed.
- Frontend tests passed 11/11; the final frontend lint run passed without warnings.
- `/api/health` returned `OK`; PostgreSQL, Redis, and Elasticsearch were healthy.
- Two synthetic UI fixture records and their queue/outbox/Elasticsearch projection entries were removed as temporary test artifacts. The two existing Phase 4.1 Ethereal sent records remain intact.
- Elasticsearch reindex reconciliation indexed the two remaining fictional database jobs and removed stale local-test documents.
- Sent and detail browser captures show only fictional recipients and hide sender credential addresses.
- The final security review found no actionable vulnerabilities in the reviewed UI/backend changes.

Font-family and exact asset differences may remain because the static Figma references do not provide a downloadable font or original project assets. The implementation is responsive rather than pixel-perfect, and archive/delete controls are deliberately disabled because destructive email actions are unsupported.

## Phases 18–19: Final Figma Corrections and Submission Verification

The final UI pass compacts the login card, sidebar, and email lists; keeps Scheduled as the local-test landing page; and presents compose and email details as standalone screens. The Send Later picker uses compact, vertically arranged presets. Existing authentication boundaries, fictional-recipient checks, pacing limits, local-only attachment previews, and simulated-only scheduling behavior remain in place. Filter and refresh controls are icon-only with accessible names.

Seven new application captures are stored separately from the private design references in [docs/phase18-19-screenshots/](./docs/phase18-19-screenshots/). Each was captured from the running app at a 1440 × 900 CSS viewport:

| Screen | Application capture | Comparison note |
| --- | --- | --- |
| Login | [01-login.png](./docs/phase18-19-screenshots/01-login.png) | Centered bordered card and green controls; local-test and OAuth-disabled messaging makes the card taller than the reference. |
| Compose recipients | [02-compose-recipients.png](./docs/phase18-19-screenshots/02-compose-recipients.png) | Compact horizontal sender, recipient, and subject fields with fictional recipient chips. |
| Compose email | [03-compose-email.png](./docs/phase18-19-screenshots/03-compose-email.png) | Standalone editor with a local-only image preview; rich-text toolbar actions remain unavailable. |
| Send Later | [04-send-later.png](./docs/phase18-19-screenshots/04-send-later.png) | Compact popover, local-time field, vertical presets, and Cancel/Done actions. |
| Email details | [05-email-details.png](./docs/phase18-19-screenshots/05-email-details.png) | Standalone subject/header and plain-text body; sender privacy is retained and unsupported attachment/actions are not fabricated. |
| Sent | [06-sent-emails.png](./docs/phase18-19-screenshots/06-sent-emails.png) | Compact neutral rows show the two preserved backend Sent records, not the reference's static count. |
| Scheduled | [07-scheduled-emails.png](./docs/phase18-19-screenshots/07-scheduled-emails.png) | Compact rows and orange schedule indicators; the two fictional screenshot fixtures shown were removed after capture. |

These are actual application screenshots, but they are not claimed to be pixel-perfect matches. Content and counts are backend-driven; fonts and static reference imagery differ. Browser checks covered local login/logout, protected navigation, search, filters, refresh, detail navigation, local attachment previews, Send Later presets and Escape handling, OAuth-disabled states, and 1440/768/390-pixel layouts without horizontal overflow. The screenshot-only scheduled jobs and their campaign, queue, outbox, and search records were cleaned up afterward; the two pre-existing Ethereal Sent records remain.

The requested backend verifiers, frontend checks, and dependency audits passed; the exact results and limitations are recorded in [docs/TESTING.md](./docs/TESTING.md). Google/Slack credentials remain unconfigured. No real-recipient delivery, live OAuth operation, archive/delete behavior, or rich-text editing was enabled.
