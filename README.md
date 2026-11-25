# ReachInbox Email Job Scheduler

A full-stack email scheduling application built for the ReachInbox SDE Intern assignment. The idea behind this project is to let users schedule emails for a future time, track their delivery status, and manage sending limits without having to keep the application open.

I used BullMQ and Redis to handle background jobs and PostgreSQL to keep scheduling data persistent. The application supports simulated email delivery and Ethereal test email delivery, so the scheduling workflow can be tested without sending emails to real inboxes.

## Project Links

- **Live Frontend:** https://reachinbox-email-scheduler-omega-amber.vercel.app
- **Live Backend:** https://reachinbox-api-8fkq.onrender.com
- **Demo Video:** [Add demo video URL here]

The local application is available at `http://localhost:5173`, with the API running at `http://localhost:4000`. Full hosted backend operation and hosted OAuth still need to be verified.

## Features

- Google sign-in and user-specific campaigns, senders and email history.
- Compose emails and enter recipients manually or import a recipient list.
- Schedule emails for a selected date and time.
- View scheduled, sent and failed emails, including email details.
- Search, filter, sort and paginate email records.
- Manage test sender accounts, hourly sending limits and minimum sending delays.
- Process email jobs in the background using BullMQ.
- Preserve scheduled jobs and recover interrupted work after a restart.
- Monitor queue health and delivery statistics from the dashboard.
- Connect a Slack workspace through OAuth. Live notifications are optional and disabled by default.

## Tech Stack

| Area | Technologies |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, React Router |
| Backend | Node.js 24, Express 5, TypeScript |
| Database | PostgreSQL 16, Prisma 7 |
| Job queue | Redis 7, BullMQ 6 |
| Search | Elasticsearch 8.19 |
| Email testing | Ethereal Email, simulated delivery |
| Authentication | Google OAuth, Redis-backed sessions |
| Infrastructure | Docker Compose |
| Deployment configuration | Vercel, Render |

## How It Works

```mermaid
flowchart LR
    UI[React Frontend] --> API[Express API]
    API --> DB[(PostgreSQL)]
    DB --> OUT[Outbox Publisher]
    OUT --> Q[(Redis / BullMQ)]
    Q --> W[Email Worker]
    W --> DB
    W --> E[Simulated or Ethereal Delivery]
    OUT --> S[(Elasticsearch)]
    OUT --> SL[Optional Slack Notifications]
```

When a user schedules a campaign, the backend saves the campaign, individual email jobs and outbox events in a single database transaction. The outbox publisher then adds the jobs to BullMQ using stable job IDs. A separate worker processes each job when it becomes due and updates its status in PostgreSQL.

PostgreSQL is the source of truth. Redis handles background scheduling, while Elasticsearch provides a searchable projection of email records. If search becomes unavailable, scheduling and delivery can continue independently.

### Restart and persistence

I wanted scheduled emails to survive a server restart rather than depend on an in-memory timer. Job records and sending reservations are stored in PostgreSQL, and Redis uses AOF persistence. Pending outbox events can be recovered by a fresh publisher, while delayed jobs remain available to the worker.

Idempotency keys prevent duplicate scheduling requests, and stable queue IDs prevent duplicate queue publication. Completed jobs are not automatically sent again. If an SMTP delivery outcome is uncertain, the job is marked `RECONCILIATION_REQUIRED` for manual review instead of risking a duplicate email.

### Rate limiting and concurrency

Each sender has an hourly limit and a minimum interval between sends. In simulated mode, the worker locks the sender record in PostgreSQL before reserving a delivery slot. This keeps concurrent workers from exceeding the sender's limit. When the hourly limit is reached, remaining jobs are deferred to the next UTC hour rather than marked as failed.

Worker concurrency is configurable from 1 to 16 in simulated mode. Ethereal mode is restricted to one concurrent job. Normal test operation uses a minimum delay of 10 seconds.

## Running the Project Locally

### Prerequisites

- Node.js 24 and npm
- Git
- Docker Desktop with Docker Compose

### 1. Clone the repository

```bash
git clone https://github.com/SandhyaDhakad123/reachinbox-email-scheduler.git
cd reachinbox-email-scheduler
```

The repository is private, so an authorized GitHub account is required.

### 2. Set up environment files

Run the following PowerShell commands from the repository root. Existing environment files are preserved.

```powershell
if (-not (Test-Path '.env')) { Copy-Item '.env.example' '.env' }
if (-not (Test-Path 'backend\.env')) { Copy-Item 'backend\.env.example' 'backend\.env' }
if (-not (Test-Path 'frontend\.env')) { Copy-Item 'frontend\.env.example' 'frontend\.env' }
```

Set a local PostgreSQL password in the root `.env` and make sure the backend database URL uses the same credentials. The templates contain the remaining configuration options.

For a local simulated demo, configure `backend/.env`:

```dotenv
NODE_ENV=development
PORT=4000
DATABASE_URL=postgresql://<user>:<password>@localhost:5432/<database>
REDIS_URL=redis://localhost:6379
ELASTICSEARCH_URL=http://127.0.0.1:9200
FRONTEND_URL=http://localhost:5173
LOCAL_TEST_API_ENABLED=true
LOCAL_TEST_BATCH_LIMIT=5
MIN_TEST_SEND_DELAY_SECONDS=10
EMAIL_DELIVERY_MODE=simulated
EMAIL_WORKER_CONCURRENCY=1
SLACK_NOTIFICATIONS_ENABLED=false
```

Configure `frontend/.env`:

```dotenv
VITE_API_BASE_URL=http://localhost:4000/api
VITE_LOCAL_TEST_MODE=true
VITE_MOCK_MODE=false
VITE_GOOGLE_OAUTH_ENABLED=false
VITE_SLACK_OAUTH_ENABLED=false
```

Keep actual credentials in ignored `.env` files. Never put backend secrets in `VITE_*` variables because those values are exposed to the browser.

### 3. Start PostgreSQL, Redis and Elasticsearch

```bash
docker compose up -d
docker compose ps
```

Wait for all three services to become healthy before starting the backend.

### 4. Start the backend (Terminal 1)

```bash
cd backend
npm ci
npm run db:deploy
npm run prisma:generate
npm run seed:local
npm run dev
```

The seed command is needed if the local test identity or senders are missing. See the [demo guide](./docs/DEMO.md) for details.

### 5. Start the email worker (Terminal 2)

From the repository root:

```powershell
cd backend
$env:EMAIL_DELIVERY_MODE = 'simulated'
$env:EMAIL_WORKER_CONCURRENCY = '1'
npm run worker
```

### 6. Start the frontend (Terminal 3)

From the repository root:

```bash
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173` and select **Enter local test workspace**. This option is intended for local development and is separate from Google authentication.

## Ethereal Email Setup

Ethereal is a fake SMTP service that captures test messages and provides previews without delivering them to real inboxes.

To use it, create two test accounts at [Ethereal Email](https://ethereal.email/) and configure the following in `backend/.env`:

```dotenv
EMAIL_DELIVERY_MODE=ethereal
EMAIL_WORKER_CONCURRENCY=1
ETHEREAL_TEST_ACCOUNTS=primary,secondary
ETHEREAL_PRIMARY_EMAIL=
ETHEREAL_PRIMARY_USERNAME=
ETHEREAL_PRIMARY_PASSWORD=
ETHEREAL_SECONDARY_EMAIL=
ETHEREAL_SECONDARY_USERNAME=
ETHEREAL_SECONDARY_PASSWORD=
```

Run `npm run seed:local` from the backend directory to synchronize the test sender records, then restart the worker with Ethereal mode selected (remove any simulated-mode terminal override). The SMTP transport uses `smtp.ethereal.email:587` with STARTTLS. Only fictional `@example.com` recipients are supported.

For a demo that does not require SMTP credentials, keep simulated mode enabled instead.

## Google and Slack Setup

Google sign-in requires a Web OAuth client configured with the `openid email profile` scopes. Add these values to `backend/.env`:

```dotenv
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CALLBACK_URL=http://localhost:4000/api/auth/google/callback
SESSION_SECRET=
FRONTEND_URL=http://localhost:5173
```

Use a random session secret of at least 32 characters, register the exact callback URL with Google, and enable `VITE_GOOGLE_OAUTH_ENABLED=true` in the frontend environment.

Slack OAuth uses the `chat:write` bot scope. Its backend configuration is:

```dotenv
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=
SLACK_REDIRECT_URI=http://localhost:4000/api/slack/callback
SLACK_TOKEN_ENCRYPTION_KEY=
SLACK_NOTIFICATIONS_ENABLED=false
```

The encryption key must be a base64-encoded 32-byte key and must remain stable while encrypted tokens exist. Register the callback with Slack and enable `VITE_SLACK_OAUTH_ENABLED=true` after configuring the provider. Live Slack posting is disabled in development and requires explicit production configuration.

See the [Google setup guide](./docs/GOOGLE_OAUTH_SETUP.md) and [Slack setup guide](./docs/SLACK_OAUTH_SETUP.md) for the full steps.

## Demo Walkthrough

1. Open the application and sign in using a configured Google test account, or enter the local test workspace.
2. Select a test sender and open Compose.
3. Add fictional recipients such as `alice@example.com` and `bob@example.com`, a subject and a message.
4. Choose a future sending time, an hourly limit and a sending delay, then schedule the campaign.
5. Open Scheduled to view the pending jobs.
6. Before the scheduled time arrives, stop the backend and worker with `Ctrl+C`. Keep Docker services running.
7. Restart the backend with `npm run dev` and the worker with `npm run worker`, using the same delivery mode as before.
8. Refresh Scheduled to check that the jobs remain available. Once they are processed, open Sent to check their final status.

To demonstrate rate limiting, schedule more test jobs than the selected sender's hourly limit and observe the deferred jobs. Keep the local batch limit of five in mind.

## Assignment Feature Mapping

| Requirement | Implementation |
| --- | --- |
| Backend scheduling | Express API, PostgreSQL transactional outbox and BullMQ delayed jobs |
| Background processing | Separate email worker |
| Email delivery testing | Ethereal fake SMTP and simulated transport |
| Restart persistence | PostgreSQL records, Redis AOF and outbox recovery |
| Rate limiting and concurrency | Sender-level reservations, minimum delay and configurable simulated workers |
| Scheduled and Sent dashboard | React pages connected to backend APIs |
| Compose and schedule | Recipient input/import, sender selection and future-time scheduling |
| Authentication | Google OAuth and owner-scoped account APIs |
| Search and monitoring | Elasticsearch, queue health and dashboard summaries |
| Slack integration | OAuth connection and optional notification outbox |

## Testing

The recorded verification runs include database constraints, scheduling, ownership isolation, retry handling, restart recovery, search and mocked OAuth flows. The simulated load test processed 1,000 synthetic jobs and checked rate limiting under concurrent workers. The restart verifier checked persistence across worker, publisher, PostgreSQL and Redis restarts. The frontend test suite recorded 11 passing tests.

Run the backend checks from `backend`:

```bash
npm run db:verify
npm run verify:scheduler
npm run verify:phase5
npm run verify:phase6
npm run verify:phase7
npm run verify:phase8
npm run verify:phase9
npm run typecheck
npm run build
```

Run the frontend checks from `frontend`:

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

Use a clean test queue and stop the normal worker before running scheduler/load/restart verifiers. The restart verifier restarts local PostgreSQL and Redis containers. See [Testing](./docs/TESTING.md) for prerequisites and recorded results. Automated OAuth checks use mocked providers; they do not establish live provider availability.

## Deployment

The frontend is configured for Vercel with `frontend` as its root directory, `npm run build` as the build command and `dist` as the output directory.

The `render.yaml` blueprint defines the backend API, separate worker, PostgreSQL and Redis-compatible service. Elasticsearch must be provisioned separately with HTTPS and authentication. Some Render services require paid plans.

For hosted operation, set `VITE_API_BASE_URL=/api`, disable local test and mock modes, and enable OAuth UI flags only for configured providers. Update `frontend/vercel.json` to proxy `/api/*` to the actual verified backend hostname. Configure the backend's `FRONTEND_URL`, Google and Slack callback URLs using the Vercel origin, along with database, Redis, Elasticsearch and provider credentials. Keep `NODE_ENV=production`, `LOCAL_TEST_API_ENABLED=false`, `EMAIL_DELIVERY_MODE=simulated` and Slack notifications disabled by default.

Backend build command:

```bash
npm ci && npm run prisma:generate && npm run build
```

API start command:

```bash
npm run db:deploy && npm start
```

Worker start command:

```bash
npm run db:deploy && npm run worker
```

The deployment configuration is prepared, but full hosted backend operation, search, queue processing and OAuth require live verification before being considered complete.

## Assumptions and Limitations

- The project is a test email scheduler, not a production bulk-email service. Only fictional `@example.com` recipients are accepted.
- Simulated delivery does not connect to SMTP. Ethereal captures test messages rather than delivering to real inboxes.
- Attachment previews are browser-only; actual attachment uploads, rich-text editing and archive/delete actions are not implemented.
- The interface follows the supplied static design references but is not claimed to be pixel-perfect.
- Exactly-once SMTP delivery cannot be guaranteed when the remote server's response is uncertain; those cases require reconciliation.
- Local infrastructure is intended for loopback development only. Do not expose its unauthenticated Redis or Elasticsearch services publicly.
- The original full assignment brief is not included in the repository, so the feature mapping describes the implemented functionality rather than certifying complete compliance.

## Repository Structure

```text
reachinbox-email-scheduler/
├── backend/             # API, worker, Prisma schema and migrations
├── frontend/            # React application and API clients
├── docs/                # Setup, architecture, testing and screenshots
├── .env.example         # Infrastructure environment template
├── .gitignore
├── docker-compose.yml
├── render.yaml
└── README.md
```

## Additional Documentation

- [Architecture](./docs/ARCHITECTURE.md)
- [API Reference](./docs/API.md)
- [Testing and Verification](./docs/TESTING.md)
- [Local Demo](./docs/DEMO.md)
- [Manual Setup Checklist](./docs/MANUAL_SETUP_CHECKLIST.md)
- [Assignment Audit](./docs/PHASE20_ASSIGNMENT_AUDIT.md)
- [Implementation Report](./docs/FINAL_IMPLEMENTATION_REPORT.md)
- [Application Screenshots](./docs/phase18-19-screenshots/)
