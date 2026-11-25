# Local Demo and Assignment Checklist

This five-minute walkthrough uses the real local UI/backend and simulated delivery only. It does not connect to SMTP, Google, or Slack and never sends real email. For provider setup values and human-only steps, see [Google OAuth setup](./GOOGLE_OAUTH_SETUP.md), [Slack OAuth setup](./SLACK_OAUTH_SETUP.md), and the [manual checklist](./MANUAL_SETUP_CHECKLIST.md).

## Prerequisites and safe first-time setup

- Node.js 24, npm, and Docker Desktop with Docker Compose.
- Existing local `.env` files are private and must not be overwritten, printed, or shared.
- For a fresh checkout only, copy each template if the destination does not exist. Set a local root `POSTGRES_PASSWORD` and match `DATABASE_URL` in `backend/.env`.
- Local test mode requires backend `NODE_ENV=development` and `LOCAL_TEST_API_ENABLED=true`; frontend `VITE_LOCAL_TEST_MODE=true`, `VITE_MOCK_MODE=false`, and `VITE_API_BASE_URL=http://localhost:4000/api`.
- OAuth UI switches should stay `false` unless the corresponding credentials are configured by the account owner.

```powershell
# From the project root. These guards never overwrite an existing environment file.
if (-not (Test-Path '.env')) { Copy-Item '.env.example' '.env' }
if (-not (Test-Path 'backend\.env')) { Copy-Item 'backend\.env.example' 'backend\.env' }
if (-not (Test-Path 'frontend\.env')) { Copy-Item 'frontend\.env.example' 'frontend\.env' }
docker compose up -d
docker compose ps
```

Wait for PostgreSQL, Redis, and Elasticsearch to show healthy. Install from lockfiles and apply migrations only when setting up a fresh checkout:

```powershell
Set-Location backend
npm ci
npm run db:deploy
npm run prisma:generate
# Run only if the fixed local test identity/senders are missing.
npm run seed:local
```

In another terminal, install frontend dependencies with `npm ci` from `frontend/`. The local seed creates test sender references without SMTP credentials; the demo worker below uses simulated mode.

## Start the application

Use separate PowerShell terminals. Check whether each service is already running and reuse it; do not start a duplicate backend or worker.

**Infrastructure, from the repository root, if not already running:**

```powershell
docker compose up -d
docker compose ps
```

**Backend, only if not already running:**

```powershell
Set-Location backend
npm run dev
```

**One simulated worker, only if no worker is already running:**

```powershell
Set-Location backend
$env:EMAIL_DELIVERY_MODE = 'simulated'
$env:EMAIL_WORKER_CONCURRENCY = '1'
npm run worker
```

These process-local overrides do not modify `.env`. Simulated delivery returns a synthetic message ID and no Ethereal preview.

**Frontend, only if not already running:**

```powershell
Set-Location frontend
npm run dev -- --host 127.0.0.1
```

Open `http://localhost:5173`. The configured backend health URL is `http://localhost:4000/api/health`. Keep the hostname consistent with the CORS origin.

## Five-minute walkthrough

1. **0:00–0:40 — Safety and readiness.** Open login, point out that Google is disabled unless configured, then enter the explicitly labeled local test workspace. Explain that this is not a Google session.
2. **0:40–1:20 — Monitoring.** Show Overview `/` and Settings > Queue monitoring. Explain that Redis/BullMQ queue counts and PostgreSQL email lifecycle totals are different. The read-only local endpoint is `/api/dev/queue/monitor`.
3. **1:20–2:10 — Email lists.** Open Scheduled and Sent. Demonstrate subject/fictional-recipient search, filters, refresh, sort, and pagination. Counts are backend data, not copied from the Figma references.
4. **2:10–3:35 — Compose.** Compose a message to one fictional `@example.com` address. Set a start time at least ten seconds in the future, keep sender limits, and use Send Later if useful. Show attachment previews only if desired; files remain local to the browser. Confirm the simulated schedule.
5. **3:35–4:25 — Lifecycle and details.** Observe the job in Scheduled, then Sent after simulated processing. Open its details and show that the body is plain text and no SMTP preview is expected.
6. **4:25–5:00 — Integrations and exit.** Show Settings and Slack integration readiness. Explain that live Slack publishing is production-gated and local test access cannot authorize Slack. Log out from the profile menu.

Use only fictional recipients. Do not run a mass SMTP test. The 1,000-job Phase 5 verifier is simulated-only; the ordinary API cap remains five recipients per scheduling request.

## Stop without deleting persisted data

- Press `Ctrl+C` only in the frontend/backend/worker terminals started for the demo.
- From the repository root, use `docker compose stop` to stop containers without deleting data.
- `docker compose start` starts the existing containers. Do not use `docker compose down -v` or Docker system prune for this project data.

## Assignment status

- [x] Express/TypeScript API, health endpoint, strict type checking, and graceful shutdown.
- [x] PostgreSQL, Redis/BullMQ, and Elasticsearch local infrastructure with persistent named volumes.
- [x] Owner-scoped Prisma data, idempotent scheduling, and transactional outbox.
- [x] Small-batch Ethereal fake-SMTP test path; exact fictional-recipient checks.
- [x] Simulated concurrency/rate limiting, deferred jobs, restart recovery, and duplicate prevention.
- [x] Search projection, retryable synchronization, reindexing, queue monitoring, and dashboard summary.
- [x] Google OIDC and Slack OAuth code paths with tested mocks and documented manual provider setup.
- [ ] Human verification of live Google OAuth consent/callback.
- [ ] Human verification of Slack OAuth and any intentionally authorized live test notification.
- [ ] Standalone Bull Board UI (the existing Overview, Settings, and read-only queue API are provided instead).
- [x] React/TypeScript dashboard, scheduled/sent/failed views, compose workflow, sender/settings pages, and Slack integration UI.
- [x] Repeatable backend/frontend verification commands and Phase 18–19 application screenshots.

This is a local-development assignment sandbox, not a production deployment. Real-recipient sending, rich-text editing, uploaded attachments, archive/delete, production hardening, and a standalone Bull Board are not implemented.

## Application screenshots

The Phase 18–19 browser captures are in [phase18-19-screenshots](./phase18-19-screenshots/). They show login, both compose states, Send Later, details, Sent, and Scheduled at 1440 × 900. The Scheduled capture used temporary fictional fixtures that were removed after capture; live counts remain backend-driven.
