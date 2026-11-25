# ReachInbox Email Job Scheduler

A full-stack email scheduling application built as part of the ReachInbox SDE Internship Assignment.

The main idea behind this project is to allow users to schedule emails for a future time, manage sender accounts, track email status, and control sending limits without keeping the application open.

I built this project using React, Express.js, PostgreSQL, Redis, BullMQ, and Elasticsearch, with a focus on reliable scheduling, data persistence, authentication, and background job processing.

## Project Links

- **Live Frontend:** https://reachinbox-email-scheduler-omega-amber.vercel.app
- **Live Backend:** https://reachinbox-api-8fkq.onrender.com
- **GitHub Repository:** https://github.com/SandhyaDhakad123/reachinbox-email-scheduler
- **Demo Video:** https://drive.google.com/file/d/1WPFKY00MDQH-p8rLY9DS2bn5FoWzosL7/view?usp=drive_link

The frontend is deployed on Vercel, and the backend is deployed on Render. Hosted API connectivity and Google authentication have been manually tested.

---

## Features

- Google OAuth and email/password authentication.
- User-specific dashboard and email history.
- Compose and schedule emails for a future date and time.
- Add recipients manually or through CSV upload.
- Manage simulated sender accounts.
- View scheduled, sent, and failed emails.
- Search, filter, sort, and paginate email records.
- Configure hourly email sending limits.
- Configure minimum delay between emails.
- Background job processing using BullMQ.
- Persistent email scheduling using PostgreSQL and Redis.
- Recovery of scheduled jobs after server restart.
- Elasticsearch-based email search.
- Slack OAuth integration.
- Responsive and user-friendly interface.

Email delivery is restricted to test and simulated workflows to avoid sending unwanted emails to real recipients.

---

## Technology Stack

| Component | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite |
| Styling | Tailwind CSS |
| Routing | React Router |
| Backend | Node.js 24, Express.js 5, TypeScript |
| Database | PostgreSQL 16 |
| ORM | Prisma 7 |
| Queue Management | BullMQ 6 |
| Queue Storage | Redis 7 |
| Search Engine | Elasticsearch 8.19 |
| Email Testing | Ethereal Email and Simulated Delivery |
| Authentication | Google OAuth and bcrypt-backed email/password |
| Integration | Slack OAuth |
| Local Infrastructure | Docker Compose |
| Frontend Hosting | Vercel |
| Backend Hosting | Render |
| Version Control | Git and GitHub |

---

## System Architecture

```mermaid
flowchart TD
    U[User] --> F[React Frontend]
    F --> A[Express Backend API]
    A --> P[(PostgreSQL)]
    P --> O[Outbox Publisher]
    O --> R[(Redis and BullMQ)]
    R --> W[Email Worker]
    W --> E[Simulated or Ethereal Delivery]
    W --> P
    O --> S[(Elasticsearch)]
    O --> N[Optional Slack Notifications]
    A --> G[Google OAuth]
```

The application follows a client-server architecture.

The React frontend handles user interaction, while the Express backend manages authentication, email scheduling, sender accounts, and database operations.

PostgreSQL stores application data permanently. Redis and BullMQ handle delayed jobs and background processing. Elasticsearch provides searchable email records.

---

## How Email Scheduling Works

1. The user signs in using Google OAuth or an email/password account.
2. The user selects a sender account.
3. Recipients are entered manually or imported through a CSV file.
4. The user enters the email subject and message.
5. A future sending date and time is selected.
6. The backend validates the scheduling request.
7. Campaign details, email jobs, and outbox events are saved in PostgreSQL.
8. The outbox publisher adds delayed jobs to BullMQ.
9. The email worker processes jobs when they become due.
10. The database is updated with the processing result.
11. The dashboard displays the latest email status.

This approach separates scheduling from email processing and avoids relying on browser-based timers.

---

## Job Persistence and Restart Recovery

One of the important requirements of this project is that scheduled emails should not disappear when the server restarts.

Instead of using in-memory timers, the application stores email jobs in PostgreSQL and uses Redis-backed BullMQ queues for delayed processing.

The application uses:

- Persistent database records.
- Redis-backed delayed jobs.
- Transactional outbox events.
- Stable queue job IDs.
- Idempotency keys.
- Job recovery mechanisms.

If the backend or worker restarts, pending jobs can be recovered and processed when the required services become available again.

Completed jobs are not automatically sent again. Uncertain SMTP delivery outcomes are marked for reconciliation to reduce the risk of duplicate delivery.

Restart recovery has been covered by local verification. Hosted restart recovery requires separate end-to-end testing.

---

## Rate Limiting and Concurrency

The application supports sender-level rate limiting to prevent excessive email processing.

Each sender account can have:

- An hourly sending limit.
- A minimum delay between emails.
- Configurable worker concurrency.

For example, if a sender has an hourly limit of five emails and more jobs are scheduled, the remaining jobs are deferred according to the configured sending limits.

Database-backed sending reservations help prevent concurrent workers from exceeding the sender's configured limit.

Worker concurrency is configurable in simulated mode. Ethereal test delivery uses a single concurrent job.

---

## Email Delivery Modes

The application supports two email testing modes.

### Simulated Delivery

Simulated delivery processes email jobs without connecting to an SMTP server.

It is useful for testing:

- Email scheduling.
- Background job processing.
- Rate limiting.
- Concurrency.
- Restart recovery.
- Dashboard updates.

The hosted application uses simulated delivery.

### Ethereal Email

Ethereal is a fake SMTP service that captures test emails without delivering them to real inboxes.

It allows developers to test email generation and SMTP integration safely.

Website: https://ethereal.email/

Only fictional `@example.com` recipients are supported by the application's test workflows.

---

## Getting Started

### Prerequisites

Make sure the following tools are installed:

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

The repository is private, so an authorized GitHub account is required.

### 2. Create Environment Files

Run the following PowerShell commands from the project root:

```powershell
if (-not (Test-Path '.env')) {
    Copy-Item '.env.example' '.env'
}

if (-not (Test-Path 'backend\.env')) {
    Copy-Item 'backend\.env.example' 'backend\.env'
}

if (-not (Test-Path 'frontend\.env')) {
    Copy-Item 'frontend\.env.example' 'frontend\.env'
}
```

Configure the required credentials using the provided environment templates.

Do not overwrite existing environment files.

### 3. Start Local Infrastructure

Run the following commands from the project root:

```bash
docker compose up -d
docker compose ps
```

This starts the local infrastructure services:

- PostgreSQL
- Redis
- Elasticsearch

Wait until the required services are healthy.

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

The seed command is needed when the local test identity or sender accounts are missing.

The backend runs at:

http://localhost:4000

### 5. Start the Email Worker

Open a second terminal from the project root:

```powershell
cd backend

$env:EMAIL_DELIVERY_MODE = 'simulated'

$env:EMAIL_WORKER_CONCURRENCY = '1'

npm run worker
```

The worker processes scheduled email jobs through BullMQ.

### 6. Start the Frontend

Open a third terminal from the project root:

```bash
cd frontend

npm ci

npm run dev
```

Open the application:

http://localhost:5173

For local testing, use the local test workspace, configure Google OAuth, or sign up with email and password.

---

## Local Environment Configuration

### Backend Environment Variables

Configure `backend/.env` using the environment template.

```env
NODE_ENV=development
PORT=4000

DATABASE_URL=postgresql://<user>:<password>@localhost:5432/<database>

REDIS_URL=redis://localhost:6379

ELASTICSEARCH_URL=http://127.0.0.1:9200

FRONTEND_URL=http://localhost:5173

LOCAL_TEST_API_ENABLED=true
LOCAL_TEST_BATCH_LIMIT=5

EMAIL_DELIVERY_MODE=simulated
EMAIL_WORKER_CONCURRENCY=1

MIN_TEST_SEND_DELAY_SECONDS=10

SLACK_NOTIFICATIONS_ENABLED=false
```

Replace the database placeholders with the credentials configured in the local infrastructure environment file.

### Frontend Environment Variables

Configure `frontend/.env`:

```env
VITE_API_BASE_URL=http://localhost:4000/api

VITE_GOOGLE_OAUTH_ENABLED=false
VITE_SLACK_OAUTH_ENABLED=false

VITE_LOCAL_TEST_MODE=true
VITE_MOCK_MODE=false
```

Enable the OAuth flags only after configuring the corresponding provider credentials.

Actual passwords, tokens, API keys, and client secrets are not included in this repository.

---

## Ethereal Email Setup

To test the SMTP delivery workflow:

1. Visit https://ethereal.email/
2. Create test email accounts.
3. Copy the generated SMTP credentials.
4. Configure the Ethereal sender credentials using the backend environment template.
5. Set the email delivery mode to Ethereal.
6. Restart the backend and worker.
7. Schedule emails using fictional recipients.
8. Check the captured email in the Ethereal dashboard.

Use the exact SMTP environment variable names provided in `backend/.env.example`.

Ethereal is intended only for testing and does not deliver messages to real inboxes.

---

## Google OAuth Authentication

Google OAuth allows users to securely sign in and access their own campaigns, sender accounts, and email history.

The application uses server-side authentication and Redis-backed sessions.

### Local Configuration

Authorized JavaScript origin:

```text
http://localhost:5173
```

Authorized redirect URI:

```text
http://localhost:4000/api/auth/google/callback
```

### Hosted Configuration

Authorized JavaScript origin:

```text
https://reachinbox-email-scheduler-omega-amber.vercel.app
```

Authorized redirect URI:

```text
https://reachinbox-email-scheduler-omega-amber.vercel.app/api/auth/google/callback
```

Required backend variables:

```env
GOOGLE_CLIENT_ID=<your-client-id>
GOOGLE_CLIENT_SECRET=<your-client-secret>
SESSION_SECRET=<your-secure-session-secret>
```

The application requests basic identity information using the `openid`, `email`, and `profile` scopes.

If the Google OAuth application is in testing mode, only authorized test users can sign in.

Detailed setup instructions:

[Google OAuth Setup](./docs/GOOGLE_OAUTH_SETUP.md)

---

## Email/Password Authentication

Users can register with any valid email domain and sign in immediately with email and password. Passwords must be at least 12 characters and no more than 72 UTF-8 bytes; the backend stores bcrypt hashes only. Registration does not send email or create a login session. Duplicate password registrations receive the same generic response as new registrations.

Email/password and Google identities are never linked by matching email alone. They can share an address while retaining separate user IDs, sessions, and data. A Google user can set a password after recent Google reauthentication if no separate password account already uses that address. Login and signup are rate-limited independently; failed login attempts reset after a successful login.

The per-IP limits allow 30 failed login attempts and 15 signup attempts, with a five-minute cooldown after reaching either limit.

Signup does not verify ownership of the supplied address. A separate password account using another person's email cannot access that person's Google identity or data, but may cause identity confusion. There is no password-reset flow. Authentication accepts any valid email domain; scheduled recipients remain restricted to fictional `@example.com` addresses. No additional authentication environment variables or transactional mail provider are required.

The local integration verifier covers signup, login, password hashing, rate limits, session rotation/logout, Google/password identity separation, and account ownership. Hosted manual signup has not been independently verified. See the [API documentation](./docs/API.md) and [testing results](./docs/TESTING.md).

---

## Slack Integration

The application supports connecting a Slack workspace through OAuth.

Slack notifications are optional and disabled by default.

### Local Redirect URL

```text
http://localhost:4000/api/slack/callback
```

### Hosted Redirect URL

```text
https://reachinbox-email-scheduler-omega-amber.vercel.app/api/slack/callback
```

Required backend variables:

```env
SLACK_CLIENT_ID=<your-client-id>
SLACK_CLIENT_SECRET=<your-client-secret>
SLACK_TOKEN_ENCRYPTION_KEY=<your-encryption-key>
SLACK_NOTIFICATIONS_ENABLED=false
```

Slack access tokens are stored in encrypted form.

The integration uses the `chat:write` permission for optional notifications.

Live Slack notification delivery has not been verified as part of the hosted deployment.

Detailed setup instructions:

[Slack OAuth Setup](./docs/SLACK_OAUTH_SETUP.md)

---

## Production Deployment

The application is deployed using Vercel for the frontend and Render for the backend.

### Live Frontend

https://reachinbox-email-scheduler-omega-amber.vercel.app

### Live Backend

https://reachinbox-api-8fkq.onrender.com

### Deployment Architecture

```mermaid
flowchart TD
    B[User Browser] --> V[Vercel Frontend]
    V -->|API Proxy| R[Render Web Service]
    R --> A[Express API]
    R --> W[BullMQ Worker]
    A --> P[(PostgreSQL)]
    A --> Q[(Redis)]
    A --> E[(Elasticsearch)]
    W --> Q
    W --> P
```

The current hosted configuration uses a combined API and BullMQ worker service on Render to avoid requiring a separate paid background worker.

---

## Vercel Configuration

| Setting | Value |
| --- | --- |
| Framework | Vite |
| Root Directory | frontend |
| Install Command | npm ci |
| Build Command | npm run build |
| Output Directory | dist |
| Production Branch | main |

### Production Environment Variables

```env
VITE_API_BASE_URL=/api
VITE_GOOGLE_OAUTH_ENABLED=true
VITE_SLACK_OAUTH_ENABLED=true
VITE_LOCAL_TEST_MODE=false
VITE_MOCK_MODE=false
```

The frontend uses a same-origin API proxy to communicate with the Render backend.

### API Proxy

The `frontend/vercel.json` file forwards API requests to the deployed backend.

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "installCommand": "npm ci",
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "rewrites": [
    {
      "source": "/api/:path*",
      "destination": "https://reachinbox-api-8fkq.onrender.com/api/:path*"
    },
    {
      "source": "/(.*)",
      "destination": "/index.html"
    }
  ],
  "headers": [
    {
      "source": "/api/:path*",
      "headers": [
        {
          "key": "Cache-Control",
          "value": "no-store, max-age=0"
        }
      ]
    }
  ]
}
```

This configuration allows the frontend and backend to communicate through the Vercel origin while preserving session cookies and OAuth callback routing.

---

## Render Configuration

| Setting | Value |
| --- | --- |
| Service Type | Web Service |
| Runtime | Node.js |
| Root Directory | backend |
| Branch | main |
| Delivery Mode | Simulated |
| Worker | Combined with API |

### Build Command

```bash
npm ci --include=dev && npm run prisma:generate && npm run build
```

### Start Command

```bash
npm run db:deploy && npm start
```

### Production Environment Variables

```env
NODE_ENV=production
PORT=10000

FRONTEND_URL=https://reachinbox-email-scheduler-omega-amber.vercel.app

GOOGLE_CALLBACK_URL=https://reachinbox-email-scheduler-omega-amber.vercel.app/api/auth/google/callback

SLACK_REDIRECT_URI=https://reachinbox-email-scheduler-omega-amber.vercel.app/api/slack/callback

RUN_EMAIL_WORKER=true
EMAIL_WORKER_CONCURRENCY=1

EMAIL_DELIVERY_MODE=simulated

LOCAL_TEST_API_ENABLED=false
SLACK_NOTIFICATIONS_ENABLED=false

NODE_OPTIONS=--max-old-space-size=320
```

The following credentials must also be configured securely:

```env
DATABASE_URL=<database-url>
REDIS_URL=<redis-url>

ELASTICSEARCH_URL=<elasticsearch-url>
ELASTICSEARCH_API_KEY=<api-key>

GOOGLE_CLIENT_ID=<client-id>
GOOGLE_CLIENT_SECRET=<client-secret>

SESSION_SECRET=<session-secret>

SLACK_CLIENT_ID=<client-id>
SLACK_CLIENT_SECRET=<client-secret>
SLACK_TOKEN_ENCRYPTION_KEY=<encryption-key>
```

Production Elasticsearch requires HTTPS and authentication.

The actual credentials are stored in Render environment variables and are not committed to GitHub.

---

## API Connectivity

The backend can be accessed directly at:

https://reachinbox-api-8fkq.onrender.com

The backend root endpoint returns a response indicating that the API is running.

The frontend API proxy is available at:

https://reachinbox-email-scheduler-omega-amber.vercel.app/api

The authentication status endpoint is:

https://reachinbox-email-scheduler-omega-amber.vercel.app/api/auth/me

An unauthenticated request should return an authentication-required JSON response rather than the frontend HTML page.

Hosted frontend-backend connectivity has been manually confirmed.

---

## Application Walkthrough

### 1. Login

Open the hosted application and sign in using an authorized Google account.

### 2. Dashboard

The dashboard displays email activity, scheduled jobs, sent emails, and other available statistics.

### 3. Sender Accounts

Create or select a simulated sender account.

Configure the hourly sending limit and minimum delay.

### 4. Compose Email

Enter the recipient email addresses, subject, and message.

Recipients can also be imported using a CSV file.

Example recipients:

```csv
alice@example.com
bob@example.com
charlie@example.com
```

### 5. Schedule Email

Select a future date and time and submit the scheduling request.

### 6. Scheduled Emails

Open the Scheduled page to view pending email jobs.

### 7. Sent Emails

Once the worker processes the jobs, the email status is updated and can be viewed in the Sent section.

### 8. Slack Integration

Connect a configured Slack workspace through the integration settings.

Live notifications remain disabled by default.

---

## Demonstrating Restart Persistence

The restart scenario can be demonstrated using the local environment.

1. Start PostgreSQL, Redis, Elasticsearch, the backend, and the worker.
2. Schedule emails for a future time.
3. Confirm that the jobs appear on the Scheduled page.
4. Stop the backend and worker using Ctrl+C.
5. Keep the database and Redis services running.
6. Restart the backend using `npm run dev`.
7. Restart the worker using `npm run worker`.
8. Refresh the Scheduled page.
9. Confirm that pending jobs remain available.
10. Check the Sent page after the jobs become due and are processed.

This demonstrates that scheduling does not depend on temporary application memory.

---

## Testing and Verification

The project includes backend and frontend verification for scheduling, persistence, authentication, and user interface behavior.

Recorded local verification covers:

- Database constraints.
- Email scheduling.
- Queue processing.
- User ownership isolation.
- Rate limiting.
- Worker concurrency.
- Restart recovery.
- Retry handling.
- Elasticsearch search.
- Mocked OAuth flows.
- Frontend component testing.
- TypeScript validation.
- Production builds.

### Backend Tests

Run from the backend directory:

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

### Frontend Tests

Run from the frontend directory:

```bash
npm run typecheck

npm run lint

npm run test

npm run build
```

The scheduler, load, and restart verifiers should be run against a dedicated local test environment with the normal worker stopped.

Some restart verifiers restart local PostgreSQL and Redis containers.

Automated OAuth tests use mocked providers and do not replace manual testing of live OAuth services.

For detailed test results:

[Testing Documentation](./docs/TESTING.md)

---

## Assignment Feature Mapping

| Requirement | Implementation |
| --- | --- |
| Express backend | Express.js REST APIs |
| Persistent database | PostgreSQL and Prisma |
| Email scheduling | BullMQ delayed jobs |
| Background processing | BullMQ email worker |
| Queue storage | Redis |
| Test email delivery | Ethereal and simulated delivery |
| Restart persistence | Database records, Redis persistence and outbox recovery |
| Rate limiting | Sender-level limits and authentication attempt limits |
| Concurrency | Configurable worker concurrency |
| Minimum sending delay | Sender-level scheduling delay |
| Email composition | React compose interface |
| CSV recipient upload | Recipient import workflow |
| Scheduled email dashboard | Scheduled email page |
| Sent email dashboard | Sent email page |
| Authentication | Google OAuth and email/password |
| Search | Elasticsearch |
| Slack integration | Slack OAuth |
| Frontend deployment | Vercel |
| Backend deployment | Render |

---

## Current Project Status

| Feature | Status |
| --- | --- |
| Frontend application | Implemented |
| Backend API | Implemented |
| PostgreSQL integration | Implemented |
| Redis and BullMQ | Implemented |
| Email scheduling | Implemented |
| CSV recipient import | Implemented |
| Simulated email delivery | Implemented |
| Ethereal test delivery | Implemented |
| Rate limiting | Implemented |
| Restart recovery | Locally verified |
| Elasticsearch search | Implemented |
| Google authentication | Implemented |
| Email/password authentication | Implemented; locally tested, email ownership is not verified |
| Slack integration | Implemented |
| Vercel deployment | Successful |
| Render deployment | Successful |
| Hosted API connectivity | Manually verified |
| Hosted Google login | Manually verified with configured account |
| Hosted worker processing | Further verification required |
| Hosted restart recovery | Further verification required |
| Hosted Elasticsearch search | Further verification required |
| Live Slack notifications | Disabled by default |

---

## Security Considerations

The application includes the following security measures:

- Google OAuth authentication.
- Bcrypt password hashing and generic invalid-credential responses.
- Separate Google and password identities; no automatic email-based linking.
- Owner-scoped campaigns and email records.
- Server-side session management.
- HttpOnly session cookies.
- Secure cookies in production.
- OAuth state validation.
- Encrypted Slack access tokens.
- Environment-based credential management.
- Input validation.
- Restricted test email recipients.
- Disabled local test routes in production.

Sensitive information such as database passwords, API keys, OAuth secrets, and access tokens is not committed to the repository.

---

## Deployment Challenges

During deployment, I encountered a frontend-backend connectivity issue even though the application was working correctly on localhost.

The issue involved an outdated Render backend URL and a Vercel deployment that was blocked because of an incorrect Git commit author email.

I resolved the issue by correcting the API proxy destination, configuring the correct Git identity, and deploying the updated code.

The frontend and backend were subsequently able to communicate successfully.

This helped me understand the importance of environment configuration, deployment verification, API routing, and debugging production applications.

---

## Assumptions and Limitations

- The application is intended for demonstrating email scheduling rather than sending real bulk emails.
- Only fictional `@example.com` recipients are supported in the test workflows.
- Simulated delivery does not connect to an SMTP server.
- Ethereal captures test messages without delivering them to real inboxes.
- Render Free hosting may suspend the backend after a period of inactivity.
- The first API request after inactivity may take additional time because of a cold start.
- Since the API and worker share the same Render service, scheduled jobs may be delayed while the service is sleeping.
- The hosted service is not an always-running production email scheduler.
- Google OAuth testing mode may restrict access to authorized test accounts.
- Email/password signup does not verify email ownership, and password recovery is not available.
- Slack notifications are optional and disabled by default.
- Actual attachment uploads, rich-text editing, and archive/delete actions are not implemented.
- The interface follows the provided design references but is not claimed to be pixel-perfect.
- Hosted worker processing, restart recovery, Elasticsearch search, and live Slack notifications require separate end-to-end verification.
- Exactly-once SMTP delivery cannot be guaranteed when the remote delivery result is uncertain.

---

## Future Improvements

Some possible improvements for a production-ready version include:

- Always-running background worker infrastructure.
- Improved monitoring and alerting.
- Production email provider integration with appropriate safeguards.
- Advanced campaign analytics.
- Attachment storage and management.
- Additional automated deployment checks.
- Improved scalability for larger workloads.

These improvements are outside the current assignment implementation.

---

## Project Structure

```text
reachinbox-email-scheduler/
|
|-- backend/
|   |-- src/
|   |-- prisma/
|   |-- package.json
|   |-- .env.example
|
|-- frontend/
|   |-- src/
|   |-- public/
|   |-- package.json
|   |-- vercel.json
|   |-- .env.example
|
|-- docs/
|
|-- docker-compose.yml
|-- render.yaml
|-- .env.example
|-- .gitignore
|-- README.md
```

---

## Additional Documentation

- [System Architecture](./docs/ARCHITECTURE.md)
- [API Reference](./docs/API.md)
- [Testing Documentation](./docs/TESTING.md)
- [Local Demo Guide](./docs/DEMO.md)
- [Google OAuth Setup](./docs/GOOGLE_OAUTH_SETUP.md)
- [Slack OAuth Setup](./docs/SLACK_OAUTH_SETUP.md)
- [Manual Setup Checklist](./docs/MANUAL_SETUP_CHECKLIST.md)
- [Assignment Audit](./docs/PHASE20_ASSIGNMENT_AUDIT.md)
- [Final Implementation Report](./docs/FINAL_IMPLEMENTATION_REPORT.md)
- [Application Screenshots](./docs/phase18-19-screenshots/)

---

## What I Learned

While building this project, I gained practical experience with:

- Full-stack application development.
- REST API design and integration.
- Background job processing.
- Redis and BullMQ queues.
- PostgreSQL database management.
- Persistent email scheduling.
- Rate limiting and concurrency.
- OAuth authentication.
- Elasticsearch integration.
- Docker-based local development.
- Git and GitHub workflows.
- Frontend and backend deployment.
- Production debugging and environment configuration.

This project helped me understand how different backend services work together to build a reliable full-stack application.

---

## Conclusion

ReachInbox Email Job Scheduler demonstrates a full-stack approach to email scheduling using persistent storage, background queues, authentication, and a user-friendly dashboard.

The application is deployed on Vercel and Render and provides a hosted demonstration of the implemented functionality.

The project focuses on reliable scheduling, controlled email processing, and safe testing using simulated and Ethereal email delivery.

---

**Developed as part of the ReachInbox SDE Internship Assignment.**
