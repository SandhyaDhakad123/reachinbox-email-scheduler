# Verification and Test Results

The results below are from the latest local validation. All scheduler and browser-created verification messages used fictional `example.com` recipients. The browser delivery test used the simulated worker; it did not connect to SMTP.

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
| Scheduler verification | Passed: idempotency, recipient restrictions, outbox publication, and injected simulated delivery |
| Phase 5 | Passed: 1,000 synthetic simulated jobs; two concurrency-4 workers; observed peak 3; 5 next-hour jobs preserved; test-only 5 ms spacing met |
| Phase 6 | Passed: PostgreSQL/Redis non-destructive restart, AOF and delayed queue recovery, outbox recovery, interrupted-job reconciliation, and idempotency |
| Phase 7 | Passed: Elasticsearch indexing/search/recovery, owner isolation, queue monitoring, and dashboard verification |
| Phase 8 | Passed with mocked Google OAuth: session, ownership, authorization, and local-route restrictions |
| Phase 9 | Passed with mocked Slack OAuth/transport: encryption, ownership, notification idempotency, retries, and rate limits |
| Simulated transport regression | Passed: 3 tests for Ethereal-tagged test senders, simulated-tagged senders, and rejecting unrecognized sender references |
| Backend typecheck/build | Passed |
| Frontend typecheck | Passed |
| Frontend tests | Passed: 11 tests across 3 files |
| Frontend lint | Passed with no warnings after replacing incompatible React Hook Form watch/ref patterns |
| Frontend production build | Passed |
| npm audit | Passed: 0 advisories in backend and frontend dependency trees |
| Backend and Docker health | Passed: `/api/health` returned `OK`; PostgreSQL, Redis, Elasticsearch, queue, and search health reported healthy |
| Search reconciliation | Passed: 2 database-backed fictional jobs indexed; 0 stale local-test documents removed |

Phase 5's 5 ms interval is a verifier-only override; normal configured simulated pacing remains at least ten seconds. These load tests are not sent through SMTP.

## Browser end-to-end verification

The local UI was opened at `http://localhost:5173`, matching the configured CORS origin. The test scheduled one fictional email through the compose form; the API returned HTTP `201` and exactly one schedule POST was observed. After the simulated worker was restarted to load the updated source, the job reached `SENT` with one successful `SendAttempt`, ordered scheduled/sent timestamps, a synthetic `simulated-…` message ID, and no Ethereal preview URL.

The UI search, sender and status filters, desktop/tablet/mobile layout widths, local workspace exit, Slack-disabled state, and Google OAuth-not-configured state were checked. At viewport widths 1440, 768, and 390 CSS pixels, the document did not overflow horizontally.

The first two temporary browser jobs exposed a guard mismatch: the worker allowed an Ethereal-tagged sender in simulated mode, while the simulated transport rejected it. The transport guard was aligned with the worker's existing test-sender policy and covered by the focused regression tests. Those two pre-fix jobs and the successful post-fix job were each verified against their exact synthetic IDs, then removed with their associated campaigns, attempts, outbox events, queue jobs, and search documents. No pre-existing data was removed.

After cleanup, PostgreSQL contained the two original Phase 4.1 sent records, zero test failures, and no Phase 14 browser jobs. Reindexing found no stale local-test search documents. The queue was healthy and empty. The screenshot captured during verification shows only the local login/configuration state.

## Phase 16–17 UI verification

The redesign was checked against the seven static design-reference PNGs at a desktop 1440 × 900 CSS viewport. The browser was also checked at tablet and mobile widths; no horizontal overflow was observed. Actual application screenshots are retained under `docs/ui-screenshots/` for login, compose recipient, compose email, send-later, email details, Sent, and Scheduled states.

Final checks covered login/logout behavior, protected routes, sidebar navigation, dynamic counts, search/filter/refresh/pagination, send-later presets, recipient and schedule validation, plain-text details, disabled unsupported actions, and 11 focused Vitest regression tests. The two temporary UI fixture records were removed and the search projection was reconciled back to the two original Ethereal sent records.

The final frontend lint, typecheck, test, and build commands passed. The final backend typecheck/build and all requested database, scheduler, Phase 5–9, and simulated transport verifiers passed. The final security review found no actionable vulnerabilities in the reviewed UI/backend changes.

## Limitations

- Google and Slack OAuth credentials are not configured; real OAuth provider flows were not exercised.
- The final browser delivery used simulated delivery, not Ethereal SMTP. Existing Ethereal test records were preserved.
- No production deployment, real-recipient delivery, or public-network exposure was tested.
- Fonts and exact original assets may differ because no editable Figma source or downloadable font assets were supplied.
- Archive/delete controls are disabled rather than connected to destructive operations.
