# Verification and Test Results

The results below combine the latest focused checks for direct password signup with earlier scheduler and infrastructure validations. All scheduler and browser-created test messages used fictional `example.com` recipients. The browser delivery test used the simulated worker; it did not connect to SMTP.

## Repeatable commands

Run backend checks from `backend/`:

```powershell
npm run db:verify
npm run verify:scheduler
npm run verify:phase5
npm run verify:phase6
npm run verify:phase7
npm run verify:phase8
npm run verify:phase9
npm run test:simulated-email
npm run typecheck
npm run build
```

Run frontend checks from `frontend/`:

```powershell
npm run typecheck
npm run test
npm run lint
npm run build
```

The verification scripts use isolated synthetic fixtures and clean only their own data. Phase 5 and Phase 6 require the project queue and test infrastructure to be available; Phase 6 restarts PostgreSQL and Redis non-destructively without removing containers or volumes.

## Latest results

| Check | Result |
| --- | --- |
| PostgreSQL schema/relationship verification | Passed: constraints, ownership, idempotency, transactions, attempts, and outbox checks |
| Prisma migration | Passed: `20261126011500_direct_password_signup` applied locally; drops global email uniqueness and adds a case-insensitive unique index for password-enabled users. Existing user and legacy pending-registration rows are preserved. |
| Scheduler verification | Passed: idempotency, recipient restrictions, outbox publication, and injected simulated delivery |
| Phase 5 | Passed: 1,000 synthetic simulated jobs; two concurrency-4 workers; observed peak 3; 5 next-hour jobs preserved; test-only 5 ms spacing met |
| Phase 6 | Passed: PostgreSQL/Redis non-destructive restart, AOF and delayed queue recovery, outbox recovery, interrupted-job reconciliation, and idempotency |
| Phase 7 | Passed: Elasticsearch indexing/search/recovery, owner isolation, queue monitoring, and dashboard verification |
| Phase 8 | Passed with mocked Google OAuth: direct all-domain registration, bcrypt storage, duplicate handling, separate same-email Google/password identities, invalid credentials, session rotation/logout, ownership, rate limiting, and reauthenticated Google password setup |
| Phase 9 | Passed with mocked Slack OAuth/transport: encryption, ownership, notification idempotency, retries, and rate limits |
| Simulated transport regression | Passed: 3 tests for Ethereal-tagged test senders, simulated-tagged senders, and rejecting unrecognized sender references |
| Backend typecheck/build | Passed |
| Frontend typecheck | Passed |
| Frontend tests | Passed: 16 tests across 3 files |
| Frontend lint | Passed with no warnings |
| Frontend production build | Passed |
| Authentication email provider | Not required; signup does not send email. The address is not verified for ownership. |
| npm audit | Passed: 0 advisories in backend and frontend dependency trees |
| Backend and Docker health | Passed: `/api/health` returned `OK`; PostgreSQL, Redis, Elasticsearch, queue, and search health reported healthy |
| Search reconciliation | Passed: 2 database-backed fictional jobs indexed; 0 stale local-test documents removed |

Phase 5's 5 ms interval is a verifier-only override; normal configured simulated pacing remains at least ten seconds. These load tests are not sent through SMTP.

## Phases 18–19 browser and visual verification

The seven static references were individually compared with fresh captures from the running application at a 1440 × 900 CSS viewport. Captures are stored separately under [docs/phase18-19-screenshots/](./phase18-19-screenshots/) and do not overwrite or include the private design-reference files.

| Reference state | Observed application result and remaining difference |
| --- | --- |
| `01-login.png` | Centered bordered card, green actions, enabled email/password login and signup, and compact local access. Local-test/OAuth status copy makes the card taller than the static reference; Google sign-in remains disabled while unconfigured. |
| `02-compose-recipients.png` | Standalone horizontal From/To/Subject layout and green fictional-recipient chips. Sender and recipients are local test data, not the reference's identities. |
| `03-compose-email.png` | Full-width editor, compact toolbar, and browser-local image preview. Rich-text controls are explicitly unavailable and the preview is neither uploaded nor attached to the backend record. |
| `04-send-later.png` | Compact popover with a local-time field, vertical presets, and Cancel/Done actions. Timezone conversion and future-date validation remain unchanged. |
| `05-email-details.png` | Standalone subject, sender/avatar, recipient, time, and safely rendered plain-text body. Sender addresses remain privacy-protected; no attachment record is fabricated and unsupported archive/delete actions remain disabled. |
| `06-sent-emails.png` | Compact neutral status rows use backend data and show the two preserved Ethereal test sends. Static reference counts/content are not reused. |
| `07-scheduled-emails.png` | Compact recipient/status/subject/preview rows and orange schedule indicators use real backend responses. The screenshot contains two fictional, temporary visual fixtures, which were removed immediately afterward; current scheduled count is zero. |

This visual comparison is not a claim of pixel-perfect matching. The reference screenshots contain different example content and exact fonts/assets that are not available as editable Figma resources.

Browser flows verified against the real local UI/backend:

- Local test login, Scheduled landing page, profile-menu logout, and protected-route redirect.
- Search by fictional recipient, status filtering, refresh, and details navigation. Pagination is also covered by the frontend regression test and Phase 7 backend verifier.
- Fictional-recipient rejection, local image-preview behavior, and Send Later presets; Escape closes the picker. The final screenshot capture did not submit another schedule.
- Google and Slack OAuth disabled/unconfigured states. No external OAuth request was made.
- No horizontal overflow at 768px and 390px on login, Scheduled, Sent, compose, and details routes; desktop captures use 1440 × 900 CSS pixels.
- After screenshot capture, the exact two `SCHEDULED` jobs were checked against their fixture subject, body, recipients, owner, campaign, zero attempts, and delayed BullMQ payloads. Only those two jobs, their one campaign, four related outbox events, queue entries, and search documents were removed. The database then had zero scheduled jobs and still had the two original Sent records; the queue had zero waiting/active/delayed/prioritized jobs.
- `/api/health` returned `OK`; the local database and Redis/BullMQ queue were healthy, and Elasticsearch reported healthy with its expected single-node `yellow` cluster status. No worker was started for the screenshot pass, and no delivery occurred.

## Functional, dependency, and security checks

The requested database, scheduler, Phase 5–9, simulated-email, typecheck, build, frontend test, lint, and npm audit commands passed. Backend and frontend dependency audits each reported zero known advisories. The actual command list is recorded above.

The repository review confirmed that real `.env` files remain ignored, the seven private reference images are excluded by `/design-reference/`, and generated application captures contain fictional test content. No OAuth, SMTP, or Slack credentials were added to source. Existing owner isolation, exact `example.com` recipient restrictions, five-recipient cap, minimum delays, sender hourly limits, loopback-only local test API, and disabled unconfigured Google OAuth were preserved.

No separate exploitability audit was performed for this visual pass; the checks above cover the requested repository hygiene, existing security safeguards, and dependency advisories.

## Limitations

- Google and Slack OAuth credentials are not configured; live provider flows were not exercised.
- Password signup does not prove email ownership, and no password reset/recovery flow is provided. Password and Google identities with the same address remain separate and have isolated user data.
- Screenshots use two temporary fictional schedule records and two existing Ethereal Sent records; the temporary schedule data was removed after capture.
- Simulated delivery does not use SMTP. The Ethereal path is a fake-SMTP test integration and does not send to real inboxes.
- No production deployment, public-network exposure, or real-recipient delivery was tested.
- Fonts and exact assets differ because no editable Figma source or downloadable font assets were supplied.
- Rich-text editing, attachment upload, and archive/delete actions remain unsupported.

## Phase 20 submission readiness check

This phase made documentation-only changes; application code, dependency manifests, database schema, and screenshots were not changed. To avoid repeating the already-recorded Phase 18–19 integration suite, no backend/frontend test or dependency-audit command was rerun for these documentation edits.

Read-only checks performed:

- The existing backend returned `OK` at `http://localhost:4000/api/health`; the existing Vite and backend listeners were reused, not duplicated.
- `docker ps` showed the existing PostgreSQL, Redis, and Elasticsearch containers healthy.
- `GET /api/dev/queue/monitor` returned healthy BullMQ/Redis with 0 waiting, 0 active, and 0 delayed jobs. PostgreSQL lifecycle counts were 0 scheduled, 0 processing, 0 deferred, and 2 sent; the two preserved Sent records were not modified.
- `git check-ignore -v .env backend/.env frontend/.env` confirmed all three real environment files remain ignored. Their contents were not read.
- Google and Slack implementation was reviewed in source. Provider operations were not initiated. The checked-in templates retain empty credential placeholders, and the OAuth verification remains mocked as recorded above.

The local Slack publisher is intentionally production-gated: it requires both `NODE_ENV=production` and `SLACK_NOTIFICATIONS_ENABLED=true`. Local test scheduling is owned by a fixed development identity rather than a Google-authenticated Slack user, so the local sandbox cannot demonstrate a live user-owned lifecycle notification. Human setup and the exact limitation are documented in `GOOGLE_OAUTH_SETUP.md`, `SLACK_OAUTH_SETUP.md`, `PHASE20_ASSIGNMENT_AUDIT.md`, and `MANUAL_SETUP_CHECKLIST.md`.
