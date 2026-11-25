# ReachInbox Email Job Scheduler

A full-stack email scheduling application developed as part of the ReachInbox SDE Internship Assignment.

The main purpose of this project is to allow users to schedule emails, manage sender accounts, track email status, and control sending limits. Emails are processed in the background without requiring the user to keep the application open.

## Project Links

- Live Website: https://reachinbox-email-scheduler-omega-amber.vercel.app
- Backend API: https://reachinbox-api-8fkq.onrender.com
- GitHub Repository: https://github.com/SandhyaDhakad123/reachinbox-email-scheduler
- Demo Video: https://drive.google.com/file/d/1WPFKY00MDQH-p8rLY9DS2bn5FoWzosL7/view?usp=drive_link

## Features

- Google OAuth login.
- Direct email and password signup and login.
- Registration using any valid email domain.
- Personal dashboard for each user.
- Compose and schedule emails.
- Manual recipient entry and CSV upload.
- Sender account management.
- Scheduled, sent, and failed email tracking.
- Hourly sending limits and minimum delay.
- Background email processing.
- Scheduled job recovery after server restart.
- Email search, filtering, and pagination.
- Slack OAuth integration.
- Responsive user interface.

## Tech Stack

| Component | Technology |
| --- | --- |
| Frontend | React, TypeScript, Vite |
| Styling | Tailwind CSS |
| Backend | Node.js, Express.js |
| Database | PostgreSQL |
| ORM | Prisma |
| Job Queue | BullMQ |
| Queue Storage | Redis |
| Search | Elasticsearch |
| Authentication | Google OAuth, bcrypt |
| Email Testing | Ethereal SMTP, Simulated Delivery |
| Integration | Slack OAuth |
| Infrastructure | Docker |
| Frontend Hosting | Vercel |
| Backend Hosting | Render |

## System Architecture

```mermaid
flowchart TD
    U[User] --> F[React Frontend]
    F --> A[Express API]
    A --> P[(PostgreSQL)]
    P --> O[Outbox Publisher]
    O --> R[Redis and BullMQ]
    R --> W[Email Worker]
    W --> E[Email Delivery]
    W --> P
    O --> S[Elasticsearch]
    O --> N[Slack Notifications]
```

The React frontend handles user interaction, while the Express backend manages authentication, scheduling, and database operations.

PostgreSQL stores user information, campaigns, and email jobs. Redis and BullMQ manage delayed jobs, and the background worker processes emails when their scheduled time arrives.

Elasticsearch is used for searching email records.

## How Email Scheduling Works

1. The user logs in and selects a sender account.
2. Recipients are entered manually or uploaded using a CSV file.
3. The user enters the subject, message, and scheduled time.
4. The backend saves the email jobs in PostgreSQL.
5. The outbox publisher adds delayed jobs to BullMQ.
6. The worker processes emails at the scheduled time.
7. The database and dashboard are updated with the latest status.

## Getting Started

### Prerequisites

- Node.js 24
- npm
- Git
- Docker Desktop
- Docker Compose

### 1. Clone the Repository

```bash
git clone https://github.com/SandhyaDhakad123/reachinbox-email-scheduler.git
cd reachinbox-email-scheduler
```

The repository is private and requires authorized GitHub access.

### 2. Environment Setup

Create `.env` files using the provided `.env.example` files in the root, backend, and frontend directories.

Configure the database credentials and other required environment variables.

Do not overwrite existing environment files or commit sensitive credentials to GitHub.

### 3. Start Docker Services

```bash
docker compose up -d
docker compose ps
```

This starts PostgreSQL, Redis, and Elasticsearch.

### 4. Start the Backend

Open the first terminal:

```bash
cd backend
npm ci
npm run db:deploy
npm run prisma:generate
npm run seed:local
npm run dev
```

The seed command is needed if the local test identity or sender accounts are missing.

Backend URL: http://localhost:4000

### 5. Start the Email Worker

Open a second terminal from the project root:

```powershell
cd backend
$env:EMAIL_DELIVERY_MODE = 'simulated'
$env:EMAIL_WORKER_CONCURRENCY = '1'
npm run worker
```

### 6. Start the Frontend

Open a third terminal from the project root:

```bash
cd frontend
npm ci
npm run dev
```

Frontend URL: http://localhost:5173

## Environment Variables

### Backend

Example configuration for `backend/.env`:

```env
NODE_ENV=development
PORT=4000

DATABASE_URL=postgresql://<user>:<password>@localhost:5432/<database>
REDIS_URL=redis://localhost:6379
ELASTICSEARCH_URL=http://127.0.0.1:9200

FRONTEND_URL=http://localhost:5173
SESSION_SECRET=<your-session-secret>

LOCAL_TEST_API_ENABLED=true
LOCAL_TEST_BATCH_LIMIT=5

EMAIL_DELIVERY_MODE=simulated
EMAIL_WORKER_CONCURRENCY=1
MIN_TEST_SEND_DELAY_SECONDS=10

SLACK_NOTIFICATIONS_ENABLED=false
```

Replace the database placeholders with the credentials configured in the root environment file.

### Frontend

Example configuration for `frontend/.env`:

```env
VITE_API_BASE_URL=http://localhost:4000/api
VITE_GOOGLE_OAUTH_ENABLED=false
VITE_SLACK_OAUTH_ENABLED=false
VITE_LOCAL_TEST_MODE=true
VITE_MOCK_MODE=false
```

Enable the OAuth flags after configuring the respective provider credentials.

## SMTP and Email Delivery

The application supports two email testing modes.

### Simulated Delivery

Processes scheduled email jobs without sending actual emails. This mode is used in the hosted application to demonstrate scheduling, rate limiting, and background processing.

### Ethereal SMTP

Ethereal is a test SMTP service that captures emails without delivering them to real inboxes.

To configure Ethereal:

1. Visit https://ethereal.email/
2. Create a test email account.
3. Copy the generated SMTP credentials.
4. Configure the credentials using `backend/.env.example`.
5. Set the email delivery mode to Ethereal.
6. Restart the backend and worker.
7. Schedule a test email and check the Ethereal dashboard.

Only fictional `@example.com` recipients are supported in the email testing workflows.

SMTP is used for testing email delivery, not for user registration or login.

## Authentication

The application supports two authentication methods:

- Google OAuth.
- Email and password authentication.

Users can create an account using any valid email domain and log in directly without OTP or email verification.

Passwords are hashed using bcrypt and must contain at least 12 characters, with a maximum of 72 UTF-8 bytes.

Authentication uses Redis-backed sessions and independent rate limits for login and signup requests.

Google and password accounts are not automatically linked based on matching email addresses.

### Google OAuth Setup

Configure the following backend variables:

```env
GOOGLE_CLIENT_ID=<your-client-id>
GOOGLE_CLIENT_SECRET=<your-client-secret>
GOOGLE_CALLBACK_URL=http://localhost:4000/api/auth/google/callback
```

Local authorized origin:

```text
http://localhost:5173
```

For hosted deployment, use the Vercel origin and its `/api/auth/google/callback` URL.

Detailed instructions: [Google OAuth Setup](./docs/GOOGLE_OAUTH_SETUP.md)

## Job Persistence and Restart Recovery

Scheduled emails are stored in PostgreSQL and managed through Redis-backed BullMQ queues instead of temporary in-memory timers.

The application uses transactional outbox events, stable job IDs, and idempotency keys to support job recovery and reduce duplicate processing.

If the backend or worker restarts, pending jobs can be recovered when the required services become available again.

Completed jobs are not automatically sent again. Uncertain SMTP delivery results are marked for reconciliation.

### Testing Restart Recovery

1. Schedule emails for a future time.
2. Confirm that they appear on the Scheduled page.
3. Stop the backend and worker.
4. Keep PostgreSQL and Redis running.
5. Restart the backend and worker.
6. Check the Scheduled page again.
7. Check the Sent page after the jobs are processed.

Restart recovery has been verified locally.

## Rate Limiting and Concurrency

Each sender account supports an hourly sending limit and a minimum delay between emails.

For example, if the hourly limit is five emails, additional jobs are deferred according to the configured sending limits.

Database-backed sending reservations help prevent concurrent workers from exceeding the sender's limit.

Worker concurrency is configurable in simulated mode. Ethereal delivery uses a single concurrent job.

## Slack Integration

Users can connect their Slack workspace through OAuth.

Slack access tokens are encrypted, and the integration uses the `chat:write` permission for optional notifications.

Notifications are disabled by default.

Detailed instructions: [Slack OAuth Setup](./docs/SLACK_OAUTH_SETUP.md)

## Deployment

The frontend is deployed on Vercel, and the backend is deployed on Render.

The frontend communicates with the backend through a same-origin API proxy configured in `frontend/vercel.json`.

The hosted backend runs the Express API and BullMQ worker within the same Render service.

### Render Build Command

```bash
npm ci --include=dev && npm run prisma:generate && npm run build
```

### Render Start Command

```bash
npm run db:deploy && npm start
```

The hosted configuration uses simulated email delivery and worker concurrency of one.

Database credentials, OAuth secrets, and other sensitive values are configured through environment variables.

## Assignment Feature Mapping

| Requirement | Implementation |
| --- | --- |
| Backend API | Express.js REST API |
| Persistent Database | PostgreSQL and Prisma |
| Email Scheduling | BullMQ delayed jobs |
| Queue Management | Redis |
| Background Processing | BullMQ worker |
| SMTP Testing | Ethereal Email |
| Restart Persistence | Database and outbox recovery |
| Rate Limiting | Sender-level sending limits |
| Concurrency | Configurable worker concurrency |
| CSV Upload | Recipient import |
| Scheduled Dashboard | Scheduled email page |
| Sent Dashboard | Sent email page |
| Authentication | Google OAuth and email/password |
| Email Search | Elasticsearch |
| Deployment | Vercel and Render |

## Testing

Local verification covers email scheduling, database persistence, restart recovery, rate limiting, authentication, ownership isolation, and frontend functionality.

### Backend

```bash
npm run db:verify
npm run verify:scheduler
npm run verify:phase8
npm run typecheck
npm run build
```

### Frontend

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

Run scheduler and restart tests in a dedicated local test environment with the normal worker stopped.

Hosted API connectivity and Google login have been manually verified with a configured account. Hosted manual signup, worker processing, and restart recovery require further verification.

Detailed results: [Testing Documentation](./docs/TESTING.md)

## Project Structure

```text
reachinbox-email-scheduler/
├── backend/
│   ├── src/
│   ├── prisma/
│   └── .env.example
├── frontend/
│   ├── src/
│   ├── public/
│   ├── vercel.json
│   └── .env.example
├── docs/
├── docker-compose.yml
├── render.yaml
├── .env.example
├── .gitignore
└── README.md
```

## Assumptions and Limitations

- The project is designed for safe email scheduling demonstrations, not real bulk email delivery.
- Scheduled recipients are restricted to fictional `@example.com` addresses.
- Render Free hosting may cause cold starts and delay scheduled jobs while the service is inactive.
- Google OAuth testing mode may restrict login to authorized test users.
- Manual signup does not verify email ownership.
- Password recovery is not implemented.
- Slack notifications are optional and disabled by default.
- Hosted worker processing, restart recovery, Elasticsearch search, and live Slack notifications require further verification.
- Attachment uploads, rich-text editing, and archive/delete actions are not implemented.
- Exactly-once SMTP delivery cannot be guaranteed when the delivery result is uncertain.

## Additional Documentation

- [System Architecture](./docs/ARCHITECTURE.md)
- [API Reference](./docs/API.md)
- [Testing Documentation](./docs/TESTING.md)
- [Local Demo Guide](./docs/DEMO.md)
- [Final Implementation Report](./docs/FINAL_IMPLEMENTATION_REPORT.md)

## What I Learned

Working on this project helped me understand full-stack development, REST APIs, database management, background job processing, Redis queues, authentication, and cloud deployment.

I also gained practical experience in debugging deployment issues and understanding how different backend services work together.

---

Developed as part of the ReachInbox SDE Internship Assignment.
