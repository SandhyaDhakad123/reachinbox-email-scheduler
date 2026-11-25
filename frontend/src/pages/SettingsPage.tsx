import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Activity, Globe2, KeyRound, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "../components/ui/Button";
import { ErrorState } from "../components/ui/ErrorState";
import { LoadingSkeleton } from "../components/ui/LoadingSkeleton";
import { ApiError, apiBaseUrl } from "../services/api-client";
import { getQueueMonitoring } from "../services/queue.service";
import { useAsyncData } from "../hooks/useAsyncData";
import { useAuth } from "../context/useAuth";
import {
  isGoogleOAuthEnabled,
  isLocalTestModeEnabled,
  isMockModeEnabled,
  isSlackOAuthEnabled,
} from "../utils/mode";

function SettingRow({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="flex flex-col gap-1 border-b border-slate-100 py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div>
        <p className="text-sm font-semibold text-slate-800">{label}</p>
        <p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>
      </div>
      <span className="mt-1 max-w-full break-all rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-600 sm:mt-0">
        {value}
      </span>
    </div>
  );
}

export function SettingsPage() {
  const { user, setPassword } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [reauthenticated, setReauthenticated] = useState(
    () => searchParams.get("passwordSetup") === "verified",
  );
  const [password, setPasswordValue] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordStatus, setPasswordStatus] = useState<string | null>(null);

  useEffect(() => {
    if (searchParams.get("passwordSetup") === "verified") {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("passwordSetup");
      setSearchParams(nextParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError(null);
    setPasswordStatus(null);
    if (password.length < 12) {
      setPasswordError("Your password must be at least 12 characters.");
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setPasswordError("Your password must be no more than 72 UTF-8 bytes.");
      return;
    }

    setPasswordBusy(true);
    try {
      await setPassword(password);
      setPasswordValue("");
      setReauthenticated(false);
      setPasswordStatus("Your password has been saved.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        setReauthenticated(false);
      }
      setPasswordError(
        error instanceof Error ? error.message : "Unable to save your password.",
      );
    } finally {
      setPasswordBusy(false);
    }
  }

  const loadQueue = useCallback(
    (signal: AbortSignal) => getQueueMonitoring({ signal }, Boolean(user)),
    [user],
  );
  const { data: monitoring, loading, error, reload } = useAsyncData(loadQueue);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-semibold text-teal-700">WORKSPACE</p>
        <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
          Settings
        </h2>
        <p className="mt-2 text-sm text-slate-500">
          Local development configuration and integration readiness.
        </p>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-teal-50 text-teal-700">
            <Globe2 aria-hidden="true" className="size-5" />
          </span>
          <div>
            <h3 className="font-bold text-slate-900">Application</h3>
            <p className="mt-1 text-xs text-slate-500">
              Public frontend settings only
            </p>
          </div>
        </div>
        <div className="mt-4">
          <SettingRow
            detail="Backend API origin configured for this frontend"
            label="API base URL"
            value={apiBaseUrl}
          />
          <SettingRow
            detail="Mock fixtures are available only in explicitly enabled Vite development mode"
            label="Mock mode"
            value={isMockModeEnabled ? "Enabled · local development" : "Disabled"}
          />
          <SettingRow
            detail="Local test access is separate from Google authentication and unavailable in production builds"
            label="Local test API mode"
            value={
              isLocalTestModeEnabled
                ? "Enabled · loopback-only backend routes"
                : "Disabled"
            }
          />
          <SettingRow
            detail="Live Google authorization redirects to the backend OAuth route"
            label="Google OAuth"
            value={isGoogleOAuthEnabled ? "Enabled" : "Not configured"}
          />
          <SettingRow
            detail="Slack connection state and permissions are owned by the backend"
            label="Slack OAuth"
            value={isSlackOAuthEnabled ? "Enabled" : "Not configured"}
          />
        </div>
      </section>

      {user?.hasGoogleAccount ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-teal-50 text-teal-700">
              <KeyRound aria-hidden="true" className="size-5" />
            </span>
            <div>
              <h3 className="font-bold text-slate-900">Password sign-in</h3>
              <p className="mt-1 text-xs text-slate-500">
                Google accounts can add or change a password after fresh Google
                reauthentication.
              </p>
            </div>
          </div>
          {!reauthenticated ? (
            <Button
              className="mt-5"
              onClick={() =>
                window.location.assign(`${apiBaseUrl}/auth/google/reauth`)
              }
              type="button"
              variant="outline"
            >
              Reauthenticate with Google
            </Button>
          ) : (
            <form className="mt-5 max-w-md space-y-3" onSubmit={(event) => void submitPassword(event)}>
              <label className="block text-sm font-medium text-slate-700" htmlFor="account-password">
                New password
              </label>
              <input
                autoComplete="new-password"
                className="min-h-[43px] w-full rounded-lg border border-slate-200 bg-white px-4 text-sm text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                disabled={passwordBusy}
                id="account-password"
                onChange={(event) => setPasswordValue(event.target.value)}
                type="password"
                value={password}
              />
              <p className="text-xs text-slate-500">
                Use at least 12 characters and no more than 72 UTF-8 bytes.
              </p>
              <Button loading={passwordBusy} type="submit">
                Save password
              </Button>
              {passwordError ? (
                <p className="text-sm text-rose-700" role="alert">
                  {passwordError}
                </p>
              ) : null}
              {passwordStatus ? (
                <p className="text-sm text-emerald-700" role="status">
                  {passwordStatus}
                </p>
              ) : null}
            </form>
          )}
        </section>
      ) : null}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="font-bold text-slate-900">Queue monitoring</h3>
            <p className="mt-1 text-xs text-slate-500">
              Redis queue counts and PostgreSQL delivery statuses are separate.
            </p>
          </div>
          <button
            className="rounded-lg px-3 py-2 text-sm font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-50"
            disabled={loading}
            onClick={reload}
            type="button"
          >
            Refresh
          </button>
        </div>
        {loading ? (
          <div className="mt-4">
            <LoadingSkeleton label="Loading queue monitoring" rows={2} />
          </div>
        ) : error ? (
          <div className="mt-4">
            <ErrorState message={error} onRetry={reload} />
          </div>
        ) : monitoring ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-sm font-bold text-slate-800">
                BullMQ · {monitoring.queue.name}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Queue status: {monitoring.queue.health}
              </p>
              {monitoring.queue.counts && (
                <p className="mt-3 text-xs leading-5 text-slate-600">
                  {monitoring.queue.counts.waiting} waiting ·{" "}
                  {monitoring.queue.counts.active} active ·{" "}
                  {monitoring.queue.counts.delayed} delayed ·{" "}
                  {monitoring.queue.counts.completed} completed ·{" "}
                  {monitoring.queue.counts.failed} failed
                </p>
              )}
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-sm font-bold text-slate-800">
                PostgreSQL delivery statuses
              </p>
              <p className="mt-3 text-xs leading-5 text-slate-600">
                {monitoring.deliveryStatusCounts.SCHEDULED} scheduled ·{" "}
                {monitoring.deliveryStatusCounts.PROCESSING} processing ·{" "}
                {monitoring.deliveryStatusCounts.SENT} sent ·{" "}
                {monitoring.deliveryStatusCounts.FAILED} failed ·{" "}
                {monitoring.deliveryStatusCounts.RECONCILIATION_REQUIRED} need
                reconciliation
              </p>
            </div>
          </div>
        ) : null}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-indigo-50 text-indigo-700">
            <ShieldCheck aria-hidden="true" className="size-5" />
          </span>
          <div>
            <h3 className="font-bold text-slate-900">Safety and privacy</h3>
            <p className="mt-1 text-xs text-slate-500">
              Local testing guardrails
            </p>
          </div>
        </div>
        <div className="mt-5 grid gap-3 md:grid-cols-3">
          <SafetyCard
            icon={<ShieldCheck aria-hidden="true" className="size-4" />}
            title="Fictional recipients"
            description="The compose preview accepts only example.com addresses."
          />
          <SafetyCard
            icon={<KeyRound aria-hidden="true" className="size-4" />}
            title="Secrets stay server-side"
            description="No SMTP credentials, OAuth secrets, or session secrets are exposed to the UI."
          />
          <SafetyCard
            icon={<Activity aria-hidden="true" className="size-4" />}
            title="No automatic ambiguous retries"
            description="Uncertain delivery outcomes remain flagged for manual review."
          />
        </div>
        <p className="mt-5 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">
          Changing frontend flags does not configure backend credentials or
          authorize an API request. Keep backend authorization enabled.
        </p>
      </section>
    </div>
  );
}

function SafetyCard({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-xl bg-slate-50 p-4">
      <span className="grid size-8 place-items-center rounded-lg bg-white text-slate-600 shadow-sm">
        {icon}
      </span>
      <h4 className="mt-3 text-sm font-bold text-slate-800">{title}</h4>
      <p className="mt-1 text-xs leading-5 text-slate-500">{description}</p>
    </div>
  );
}
