# ReachInbox frontend

The frontend is a React 19, TypeScript, Vite, Tailwind CSS, and React Router application. It connects to the local backend and keeps test-only recipient lists and attachment previews in the browser.

## Local development

From this directory, install dependencies and create the frontend environment file only if it does not already exist:

```powershell
npm ci
if (-not (Test-Path '.env')) { Copy-Item .env.example .env }
npm run dev -- --host 127.0.0.1
```

Open `http://localhost:5173`. Configure `VITE_API_BASE_URL`, `VITE_MOCK_MODE`, `VITE_LOCAL_TEST_MODE`, `VITE_GOOGLE_OAUTH_ENABLED`, and `VITE_SLACK_OAUTH_ENABLED` in the ignored `.env`; see the root [README](../README.md) for backend, Docker, and local-test setup. Google and Slack OAuth remain disabled unless configured.

## Verification

```powershell
npm run typecheck
npm run test
npm run lint
npm run build
```

Fresh application screenshots are in [../docs/phase18-19-screenshots/](../docs/phase18-19-screenshots/). The private Figma reference images are not required to run this app.
