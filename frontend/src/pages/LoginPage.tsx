import { useEffect } from "react";
import { ArrowRight, Check, Mail, ShieldCheck, Sparkles } from "lucide-react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/useAuth";
import { Button } from "../components/ui/Button";
import { isGoogleOAuthEnabled } from "../utils/mode";

export function LoginPage() {
  const {
    canAccessWorkspace,
    loading,
    error,
    isMockMode,
    isLocalTestMode,
    beginGoogleSignIn,
    enterDemoMode,
    enterLocalTestMode,
    clearError,
  } = useAuth();
  const location = useLocation();

  useEffect(() => {
    clearError();
  }, [clearError]);

  if (loading) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50">
        <p className="text-sm font-medium text-slate-500" role="status">
          Checking your session…
        </p>
      </main>
    );
  }
  if (canAccessWorkspace) {
    const from = (location.state as { from?: { pathname?: string } } | null)
      ?.from?.pathname;
    return <Navigate replace to={from ?? "/"} />;
  }

  return (
    <main className="min-h-screen bg-white lg:grid lg:grid-cols-[minmax(430px,0.92fr)_1.08fr]">
      <section className="flex min-h-screen flex-col px-6 py-7 sm:px-12 lg:px-16 xl:px-24">
        <a aria-label="ReachInbox home" className="flex items-center gap-3" href="/">
          <span className="grid size-10 place-items-center rounded-xl bg-teal-700 text-white shadow-lg shadow-teal-900/15">
            <Mail aria-hidden="true" className="size-5" />
          </span>
          <span className="text-lg font-extrabold tracking-tight text-slate-900">
            ReachInbox
          </span>
        </a>

        <div className="mx-auto my-auto w-full max-w-[420px] py-12">
          {(isMockMode || isLocalTestMode) && (
            <div className="mb-7 inline-flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 ring-1 ring-amber-200">
              <Sparkles aria-hidden="true" className="size-3.5" />
              {isMockMode
                ? "Local preview · mock data only"
                : "Local test API · backend data"}
            </div>
          )}
          <p className="text-sm font-semibold text-teal-700">
            EMAIL SCHEDULER WORKSPACE
          </p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl">
            Welcome back
          </h1>
          <p className="mt-3 text-base leading-7 text-slate-500">
            Sign in to manage your test campaigns, delivery activity, and sender
            connections.
          </p>

          <div className="mt-9 grid gap-3">
            <Button
              className="min-h-12 w-full"
              disabled={!isGoogleOAuthEnabled}
              icon={<GoogleMark />}
              onClick={beginGoogleSignIn}
              variant="secondary"
            >
              Sign in with Google
            </Button>
            {!isGoogleOAuthEnabled && !isMockMode && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                Google OAuth is not configured. Add the Google client ID,
                client secret, callback URL, and session secret to the backend
                before enabling sign-in.
              </p>
            )}
            {isMockMode && (
              <Button
                className="min-h-12 w-full"
                icon={<ArrowRight aria-hidden="true" className="size-4" />}
                onClick={enterDemoMode}
              >
                Explore the mock dashboard
              </Button>
            )}
            {!isMockMode && isLocalTestMode && (
              <Button
                className="min-h-12 w-full"
                icon={<ArrowRight aria-hidden="true" className="size-4" />}
                onClick={enterLocalTestMode}
              >
                Enter local test workspace
              </Button>
            )}
          </div>

          {error && (
            <p
              className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm leading-6 text-rose-800"
              role="alert"
            >
              {error}
            </p>
          )}

          <div className="mt-7 flex items-start gap-2.5 rounded-xl bg-slate-50 p-4 text-xs leading-5 text-slate-500">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-teal-700" />
            <p>
              {isLocalTestMode && !isMockMode
                ? "Local test access is not a Google session. It exposes only the backend's loopback-restricted development APIs. Email scheduling accepts fictional "
                : "This workspace is designed for local testing. Email previews use fictional "}
              <code className="font-semibold text-slate-700">@example.com</code>{" "}
              recipients and never deliver to real inboxes.
            </p>
          </div>
        </div>

        <p className="text-xs text-slate-400">
          ReachInbox Email Job Scheduler · Local development
        </p>
      </section>

      <section className="relative hidden min-h-screen overflow-hidden bg-[#101b2c] px-12 py-14 text-white lg:flex lg:flex-col lg:justify-between xl:px-20">
        <div
          aria-hidden="true"
          className="absolute -right-36 -top-32 size-[520px] rounded-full border border-white/10"
        />
        <div
          aria-hidden="true"
          className="absolute -right-16 -top-12 size-[360px] rounded-full border border-white/10"
        />
        <div className="relative z-10 flex items-center gap-2 text-sm font-semibold text-teal-200">
          <span className="size-2 rounded-full bg-teal-400" />
          Built for thoughtful outreach
        </div>
        <div className="relative z-10 max-w-2xl">
          <div className="mb-8 grid size-14 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/15">
            <Mail aria-hidden="true" className="size-7 text-teal-300" />
          </div>
          <h2 className="max-w-xl text-4xl font-bold leading-tight tracking-tight xl:text-5xl">
            Every message, right on time.
          </h2>
          <p className="mt-5 max-w-lg text-base leading-7 text-slate-300">
            Plan campaigns, keep an eye on delivery, and understand what needs
            attention from one calm, focused workspace.
          </p>
          <div className="mt-9 grid gap-3 text-sm text-slate-200">
            {[
              "Schedule test campaigns with clear pacing",
              "Track every job through its delivery lifecycle",
              "Review exceptions without automatic duplicate retries",
            ].map((item) => (
              <p className="flex items-center gap-3" key={item}>
                <span className="grid size-5 place-items-center rounded-full bg-teal-400/15 text-teal-200">
                  <Check aria-hidden="true" className="size-3.5" />
                </span>
                {item}
              </p>
            ))}
          </div>
        </div>
        <div className="relative z-10 flex items-center justify-between border-t border-white/10 pt-5 text-xs text-slate-400">
          <span>Local-first email scheduling</span>
          <span>ReachInbox · Outbox Labs assignment</span>
        </div>
      </section>
    </main>
  );
}

function GoogleMark() {
  return (
    <span aria-hidden="true" className="grid size-5 place-items-center rounded-full border border-slate-200 text-xs font-bold text-blue-600">
      G
    </span>
  );
}
