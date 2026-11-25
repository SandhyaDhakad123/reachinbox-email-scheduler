# Local Demo and Assignment Checklist

This short demo uses simulated delivery only. It never connects to SMTP and never sends real email.

## Prerequisites

- Node.js 24 and npm.
- Docker Desktop with Docker Compose.
- Safe local values configured in the ignored root `.env`, `backend/.env`, and `frontend/.env`.
- `backend/.env` has `NODE_ENV=development` and `LOCAL_TEST_API_ENABLED=true`.
- `frontend/.env` has `VITE_LOCAL_TEST_MODE=true`, `VITE_MOCK_MODE=false`, and `VITE_API_BASE_URL=http://localhost:4000/api`.
- Do not print or share environment-file values. Do not overwrite an existing local `.env`.

For a fresh checkout only, create local environment files only when they are absent; never overwrite existing files. Set a local PostgreSQL password in the root `.env` and make `DATABASE_URL` match it in `backend/.env`. Enable the local test API in development. For a simulated-only demo, Ethereal credentials are not used; the idempotent seed can create local sender metadata without them. Run seeding only when the local test identity or senders are missing.

```powershell
if (-not (Test-Path '.env')) { Copy-Item '.env.example' '.env' }
if (-not (Test-Path 'backend\.env')) { Copy-Item 'backend\.env.example' 'backend\.env' }
if (-not (Test-Path 'frontend\.env')) { Copy-Item 'frontend\.env.example' 'frontend\.env' }
Set-Location backend
npm ci
npm run db:deploy
npm run prisma:generate
npm run seed:local
```

Install frontend dependencies separately with `npm ci` from `frontend/`. The backend/frontend `.env.example` files contain safe placeholders; configure the local values manually in ignored `.env` files before starting services.

## Start the application

Use separate PowerShell terminals. If the backend or Vite is already running, reuse it rather than starting a duplicate.

**Terminal 1 — infrastructure, from the project root:**

```powershell
docker compose up -d
docker compose ps
```

Wait for PostgreSQL, Redis, and Elasticsearch to show healthy.

**Terminal 2 — backend, only if not already running:**

```powershell
Set-Location backend
npm run dev
```

**Terminal 3 — one simulated worker:**

```powershell
Set-Location backend
$env:EMAIL_DELIVERY_MODE = 'simulated'
$env:EMAIL_WORKER_CONCURRENCY = '1'
npm run worker
```

Do not start a second worker. The environment overrides are set only in this PowerShell process. The worker uses simulated delivery, which returns synthetic message IDs and no Ethereal preview.

**Terminal 4 — frontend, only if not already running:**

```powershell
Set-Location frontend
npm run dev -- --host 127.0.0.1
```

Open `http://localhost:5173` (the hostname matches the backend's configured CORS origin). Enter the explicitly labeled local test workspace. The backend health endpoint is `http://localhost:4000/api/health`.

## Three-minute walkthrough

1. Show the dashboard's PostgreSQL delivery totals separately from BullMQ queue counts and Elasticsearch health.
2. Open **Scheduled emails** and show subject search, sender/status filters, date range, sorting, and pagination.
3. Compose a single synthetic message to an `@example.com` address. Review the confirmation and schedule it.
4. Show the job moving through the simulated lifecycle and appearing in the search/sent view. No SMTP connection or provider preview is expected in simulated mode.
5. Open **Settings** and **Slack integration**. Google/Slack credentials are intentionally not configured in the checked-in templates; local test access is not a Google-authenticated user and cannot authorize Slack.
6. Exit the local test workspace from the profile menu.

## Stop without deleting persisted data

- Press `Ctrl+C` in the frontend, backend, and worker terminals.
- From the project root, run `docker compose stop` to stop services without deleting containers or named volumes.
- `docker compose start` starts them again. Do not use `docker compose down -v` or Docker system prune for this project data.

## Assignment checklist

- [x] Express/TypeScript backend, health endpoint, strict type checking, and graceful shutdown.
- [x] Persistent PostgreSQL, Redis/BullMQ, and Elasticsearch local infrastructure.
- [x] Prisma data model, migrations, owner scoping, idempotent scheduling, and transactional outbox.
- [x] Small-batch Ethereal fake-SMTP test path with fictional-recipient checks.
- [x] Simulated concurrency/rate limiting, deferred jobs, restart recovery, and duplicate prevention.
- [x] Elasticsearch metadata search, retryable synchronization, reindexing, queue monitoring, and dashboard summary.
- [x] Google OAuth and Slack OAuth routes implemented; live provider credentials/flows are not configured in this workspace.
- [x] React/TypeScript dashboard, scheduled/sent/failed views, compose workflow, sender/settings pages, and Slack integration UI.
- [x] Repeatable backend and frontend verification scripts/tests.

The deliverable is a local-development assignment sandbox, not a production deployment. It does not send to real recipients, and its local API, OAuth configuration, Elasticsearch security, and secret-management posture are not production-ready.

## Latest application screenshots

The Phase 18–19 browser captures are in [phase18-19-screenshots](./phase18-19-screenshots/). They show login, both compose states, Send Later, details, Sent, and Scheduled at 1440 × 900. Scheduled shows temporary fictional fixtures that were removed after capture; the current live counts are backend-driven.
