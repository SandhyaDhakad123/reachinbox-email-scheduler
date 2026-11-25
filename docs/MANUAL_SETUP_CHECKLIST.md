# Human-Only Setup Checklist

This checklist is for the project owner. Do not send OAuth secrets, session secrets, Slack tokens, encryption keys, `.env` files, or browser cookies in chat or commit them to Git. The repository templates contain placeholders; this document does not request credential values.

## Before provider setup

- [ ] Confirm the local API and frontend processes already running; reuse them rather than starting duplicates.
- [ ] Confirm Docker Compose services are healthy and `/api/health` returns `OK`.
- [ ] Confirm root, backend, and frontend `.env` files are ignored by Git. Never overwrite an existing file from an example template.
- [ ] Use local test access only for the simulated demo. It is not a Google-authenticated account.

## Google OAuth

- [ ] Create/configure a Google Cloud OAuth consent screen and add manual test users if the app remains in Testing.
- [ ] Create a **Web application** OAuth client.
- [ ] Register redirect URI exactly: `http://localhost:4000/api/auth/google/callback`.
- [ ] Put `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `SESSION_SECRET` (32+ characters), and `FRONTEND_URL` in ignored `backend/.env`.
- [ ] Keep Google scopes at `openid email profile`.
- [ ] Set `VITE_GOOGLE_OAUTH_ENABLED=true` in ignored `frontend/.env`; restart the existing backend/Vite processes.
- [ ] Complete an authorized browser login, verify the authenticated profile, then logout and verify protected-route behavior.
- [ ] For deployment, use HTTPS callback/frontend URLs and register the exact HTTPS callback with Google.

## Slack OAuth

- [ ] Create a Slack app in a workspace authorized for testing.
- [ ] Add only the bot scope `chat:write` and the redirect URL `http://localhost:4000/api/slack/callback`; install/reinstall the app.
- [ ] Choose an approved private test channel and record its `C...`/`G...` channel ID.
- [ ] Put `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_REDIRECT_URI`, and a locally generated base64 32-byte `SLACK_TOKEN_ENCRYPTION_KEY` in ignored `backend/.env`.
- [ ] Preserve the encryption key while encrypted tokens exist. Never share it.
- [ ] Keep `SLACK_NOTIFICATIONS_ENABLED=false` for local setup and set `VITE_SLACK_OAUTH_ENABLED=true` only after backend settings are ready.
- [ ] Sign in with Google (not local test access), connect the selected test workspace/channel, and verify status/disconnect behavior.
- [ ] Treat live messages as pending until an explicitly authorized production-like environment is available. The publisher requires both `NODE_ENV=production` and `SLACK_NOTIFICATIONS_ENABLED=true`.
- [ ] Do not claim a live test notification succeeded unless a human intentionally sends and observes one in the approved test channel.

## Final submission review

- [ ] Keep the local demo in simulated mode; use only fictional `@example.com` recipients.
- [ ] Do not run mass SMTP tests or configure real-recipient delivery.
- [ ] Preserve the two existing Ethereal Sent records and Docker volumes.
- [ ] Confirm screenshots are stored under `docs/phase18-19-screenshots/`, not over the private design references.
- [ ] Confirm only intended source/docs are staged; no `.env`, `node_modules`, temporary files, or private reference images.
- [ ] Run `git diff --check`, review the diff, and create a local commit only after required checks pass.
- [ ] Do not push to GitHub.
