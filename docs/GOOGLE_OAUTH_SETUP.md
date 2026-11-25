# Google OAuth Setup

This guide configures the existing server-side Google OpenID Connect flow. It does not require sharing credentials in chat. Keep all client secrets and session secrets in the ignored `backend/.env`; do not put them in the frontend.

## Values and scopes

| Setting | Local value / purpose |
| --- | --- |
| `GOOGLE_CLIENT_ID` | OAuth client ID for a Google **Web application** client |
| `GOOGLE_CLIENT_SECRET` | Matching client secret; backend only |
| `GOOGLE_CALLBACK_URL` | `http://localhost:4000/api/auth/google/callback` |
| `SESSION_SECRET` | Random secret of at least 32 characters; keep stable between backend restarts |
| `FRONTEND_URL` | `http://localhost:5173` |
| `VITE_GOOGLE_OAUTH_ENABLED` | Set to `true` in ignored `frontend/.env` to enable the sign-in button |

The requested scopes are exactly `openid email profile`. The callback URI must match the Google Cloud Console URI byte-for-byte, including scheme, host, port, path, and trailing slash policy.

## Configure a Google Web OAuth client

1. In a Google Cloud project, configure the OAuth consent screen / Google Auth Platform. If the app is in Testing, add the Google accounts that will perform the manual test as test users.
2. Create an OAuth client ID with application type **Web application**.
3. Add this exact local URI under **Authorized redirect URIs**:

   ```text
   http://localhost:4000/api/auth/google/callback
   ```

4. Copy the client ID and secret directly into the ignored `backend/.env`. Do not commit the file or send the values to anyone.
5. Set the backend values:

   ```dotenv
   GOOGLE_CLIENT_ID=<your web client id>
   GOOGLE_CLIENT_SECRET=<your web client secret>
   GOOGLE_CALLBACK_URL=http://localhost:4000/api/auth/google/callback
   SESSION_SECRET=<at least 32 random characters>
   FRONTEND_URL=http://localhost:5173
   ```

6. In ignored `frontend/.env`, set:

   ```dotenv
   VITE_GOOGLE_OAUTH_ENABLED=true
   ```

   This flag is only a UI switch. It does not contain or secure OAuth credentials.

7. Restart the already-running backend and Vite processes so each loads the new environment. Do not start duplicate listeners. Keep `NODE_ENV=development` for the local test API.

## Manual verification

1. Confirm `http://localhost:4000/api/health` returns `OK`.
2. Open `http://localhost:5173/login` and use **Login with Google**.
3. Complete consent with an authorized test account. The browser should return to the frontend after the backend validates the callback.
4. Confirm the authenticated profile through the app/session UI. `GET /api/auth/me` returns the public profile only; `POST /api/auth/logout` destroys the session.
5. Sign out and confirm a protected route redirects back to login.

The OAuth callback uses a ten-minute session-bound state transaction, nonce and PKCE S256. ID tokens are validated for Google issuer, configured audience, expiry, subject, and verified email. A matching email alone does not link a different Google subject. Successful login rotates the session ID. Redis stores server-side session data; the cookie is HttpOnly and SameSite=Lax, and Secure for production/HTTPS.

## Production and troubleshooting

- The deployed Vercel frontend proxies `/api/*` to Render. Set Vercel's `VITE_API_BASE_URL=/api`; do not point browser requests directly at the Render hostname.
- Use the stable Production domain assigned to the Vercel project. If it is `https://<VERCEL_PROJECT>.vercel.app`, register this exact Google redirect URI and set the same value for `GOOGLE_CALLBACK_URL`:

  ```text
  https://<VERCEL_PROJECT>.vercel.app/api/auth/google/callback
  ```

- Set backend `FRONTEND_URL` to the origin only: `https://<VERCEL_PROJECT>.vercel.app`. There is no Render-domain OAuth callback in this proxy setup. The project-specific Vercel hostname is not known until Vercel creates the project.
- Vercel external rewrites proxy the callback request and response while keeping the browser URL on the Vercel origin. The existing production `Secure`, `HttpOnly`, `SameSite=Lax` cookie is first-party on that origin; OAuth state, nonce, PKCE, and session rotation remain enabled.
- Production callback and frontend URLs must use HTTPS. Never change the callback URI without updating the Google Cloud Console and `GOOGLE_CALLBACK_URL` together.
- Use a stable, unpredictable `SESSION_SECRET` of at least 32 characters. Never reuse the Google client secret as the session secret.
- Keep OAuth secrets out of `VITE_*` variables, screenshots, logs, source control, and support messages.
- A disabled sign-in button means `VITE_GOOGLE_OAUTH_ENABLED` is false or the build was not restarted. A backend `503` means the backend client values or session secret are missing/invalid.
- `redirect_uri_mismatch` means the configured `GOOGLE_CALLBACK_URL` does not exactly match the registered URI.
- This repository's OAuth verifier uses a mocked provider. It does not contact Google; a real browser consent/callback must be verified manually by the credential owner.
