# Slack OAuth and Notification Setup

Slack is an optional per-Google-user integration. The app stores the bot token only as AES-256-GCM ciphertext. Do not share client credentials, bot tokens, encryption keys, session cookies, or environment-file contents.

## Values and scopes

| Setting | Local value / purpose |
| --- | --- |
| `SLACK_CLIENT_ID` | Slack app client ID |
| `SLACK_CLIENT_SECRET` | Slack app client secret; backend only |
| `SLACK_REDIRECT_URI` | `http://localhost:4000/api/slack/callback` |
| `SLACK_TOKEN_ENCRYPTION_KEY` | Base64 encoding of exactly 32 random bytes |
| `SLACK_NOTIFICATIONS_ENABLED` | Keep `false` for local OAuth setup; live publisher requires explicit `true` **and** `NODE_ENV=production` |
| `VITE_SLACK_OAUTH_ENABLED` | Set to `true` in ignored `frontend/.env` to enable the connection action |

The app requests only the Slack **bot token** scope `chat:write`. It does not request history, user profile, or file permissions.

## Create and configure a Slack app

1. Create a Slack app in a workspace you are authorized to use for testing.
2. Under **OAuth & Permissions**, add the bot token scope `chat:write`.
3. Add this exact local redirect URL under **Redirect URLs**:

   ```text
   http://localhost:4000/api/slack/callback
   ```

4. Install/reinstall the app in the intended test workspace so Slack grants the updated scope.
5. Choose a private test channel where the bot is permitted to post. Record the channel ID; the UI expects an uppercase `C...` or `G...` ID, not a channel name.
6. Add the values to the ignored `backend/.env`:

   ```dotenv
   SLACK_CLIENT_ID=<your Slack app client id>
   SLACK_CLIENT_SECRET=<your Slack app client secret>
   SLACK_REDIRECT_URI=http://localhost:4000/api/slack/callback
   SLACK_TOKEN_ENCRYPTION_KEY=<base64 for 32 random bytes>
   SLACK_NOTIFICATIONS_ENABLED=false
   ```

7. Generate an encryption key locally in PowerShell and paste it into `backend/.env`; do not send or commit it:

   ```powershell
   $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
   $bytes = New-Object byte[] 32
   $rng.GetBytes($bytes)
   [Convert]::ToBase64String($bytes)
   $rng.Dispose()
   ```

   Preserve this key while encrypted Slack tokens exist in PostgreSQL. Losing or rotating it without re-encrypting the stored token means the app can no longer decrypt that token; reconnect the workspace only after following a deliberate recovery plan.

8. In ignored `frontend/.env`, set `VITE_SLACK_OAUTH_ENABLED=true`, then restart the existing backend and Vite processes.
9. Sign in through Google (local test access is not a Google session), open `/slack`, enter the authorized test channel ID, and choose **Connect to Slack**. Confirm that the status shows only the intended workspace/channel.

## Notification behavior and live-readiness boundary

The notification outbox is durable, idempotent, owner-scoped, rate-limited, and limited to safe fictional test metadata. A manual notification request requires an eligible record owned by the authenticated Google user and a unique `Idempotency-Key`. The per-user manual request limit is three per minute. Tokens are not returned by the status API.

### Production callback through Vercel

The deployed Vercel frontend proxies `/api/*` to Render, so Slack OAuth uses the Vercel Production domain for its callback. If Vercel assigns `https://<VERCEL_PROJECT>.vercel.app`, add this exact URL to Slack **Redirect URLs** and set it as `SLACK_REDIRECT_URI` in Render:

```text
https://<VERCEL_PROJECT>.vercel.app/api/slack/callback
```

Set Render `FRONTEND_URL` to `https://<VERCEL_PROJECT>.vercel.app` and Vercel `VITE_API_BASE_URL=/api`. The actual project hostname is assigned by Vercel and must be copied exactly; no custom domain is required. The callback remains a top-level GET through the same origin, preserving the existing secure Lax session cookie, authenticated-user check, and state validation. Keep `SLACK_NOTIFICATIONS_ENABLED=false`.

**Local development does not publish Slack messages.** `startSlackNotificationPublisher()` runs only when `NODE_ENV=production` and `SLACK_NOTIFICATIONS_ENABLED=true`. Setting only the flag in development does not enable posting. Keep the flag `false` while completing OAuth setup. Live posting requires an explicitly authorized production-like environment, HTTPS callback URLs, a Google-authenticated user, and an approved test workspace/channel.

The authenticated account flow can create campaigns for the signed-in user, but delivery remains simulated/test-only and Slack publishing remains disabled by default. Do not create production test jobs by editing the database directly or enable live notifications without explicit approval.

There is no UI control that sends a live Slack test message. The backend's `POST /api/slack/test-notification` endpoint can queue a notification only for an eligible owned fictional email/campaign record, and only the production-configured publisher delivers it. The mocked Phase 9 verifier tests the behavior without contacting Slack.

## Disconnect and troubleshooting

- `503 Slack OAuth is not configured` indicates missing/invalid client ID, secret, or redirect URL.
- `503 Slack token encryption is not configured` indicates a missing/non-32-byte decoded key.
- A callback state error means the session changed/expired, the browser did not retain the session cookie, or the OAuth attempt was not initiated from the signed-in user session.
- Slack's redirect URL must exactly match `SLACK_REDIRECT_URI`.
- `chat:write` must be the granted bot scope. The bot must be in the selected channel or otherwise authorized to post there.
- Disconnect attempts provider revocation and removes only the authenticated user's stored connection. The app reports when token revocation was not confirmed; that result must not be presented as a confirmed revoke.
- Do not set `SLACK_NOTIFICATIONS_ENABLED=true` in an environment that can reach a real Slack workspace unless you intentionally authorize live messages.
