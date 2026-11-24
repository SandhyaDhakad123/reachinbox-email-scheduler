import { useEffect } from "react";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { Navigate, useLocation } from "react-router-dom";
import { Button } from "../components/ui/Button";
import { useAuth } from "../context/useAuth";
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
      <main className="grid min-h-screen place-items-center bg-white">
        <p className="text-sm text-slate-500" role="status">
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
    <main className="grid min-h-screen place-items-center bg-white px-4 py-10">
      <section
        aria-labelledby="login-heading"
        className="w-full max-w-[410px] rounded-2xl border border-[#e6ebe7] bg-white px-7 py-8 shadow-[0_12px_42px_rgba(27,45,34,0.06)] sm:px-9 sm:py-9"
      >
        <div className="mb-7 flex items-center justify-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-lg bg-[#eff9f1] text-[#08a84f]">
            <span aria-hidden="true" className="text-lg font-extrabold">R</span>
          </span>
          <span className="text-base font-bold tracking-tight text-slate-900">
            ReachInbox
          </span>
        </div>

        <h1
          className="text-center text-[25px] font-semibold tracking-tight text-slate-900"
          id="login-heading"
        >
          Login
        </h1>
        <p className="mt-2 text-center text-sm text-slate-500">
          Sign in to your email scheduling workspace
        </p>

        <div className="mt-7 grid gap-5">
          <Button
            className="min-h-11 w-full rounded-lg border-transparent bg-[#eaf7ed] font-semibold text-[#168447] shadow-none hover:bg-[#def1e3] disabled:cursor-not-allowed disabled:opacity-70"
            disabled={!isGoogleOAuthEnabled}
            icon={<GoogleMark />}
            onClick={beginGoogleSignIn}
            variant="secondary"
          >
            Continue with Google
          </Button>

          <div className="flex items-center gap-3 text-xs text-slate-400">
            <span className="h-px flex-1 bg-slate-200" />
            <span>or continue with email</span>
            <span className="h-px flex-1 bg-slate-200" />
          </div>

          <form
            className="grid gap-3"
            onSubmit={(event) => event.preventDefault()}
          >
            <label className="grid gap-1.5 text-sm font-medium text-slate-600">
              Email address
              <input
                autoComplete="off"
                className="min-h-11 rounded-lg border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-500"
                disabled
                placeholder="Email address"
                type="email"
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium text-slate-600">
              Password
              <input
                autoComplete="new-password"
                className="min-h-11 rounded-lg border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-500"
                disabled
                placeholder="Password"
                type="password"
              />
            </label>
            <Button
              className="mt-1 min-h-11 w-full rounded-lg"
              disabled
              type="submit"
            >
              Login
            </Button>
            <p className="text-center text-xs leading-5 text-slate-500">
              Email and password sign-in is not configured. These fields are
              disabled; no credentials are accepted.
            </p>
          </form>

          {isMockMode && (
            <Button
              className="w-full"
              icon={<ArrowRight aria-hidden="true" className="size-4" />}
              onClick={enterDemoMode}
              variant="outline"
            >
              Explore the mock dashboard
            </Button>
          )}
          {!isMockMode && isLocalTestMode && (
            <Button
              className="w-full"
              icon={<ArrowRight aria-hidden="true" className="size-4" />}
              onClick={enterLocalTestMode}
              variant="outline"
            >
              Enter local test workspace
            </Button>
          )}
        </div>

        {!isGoogleOAuthEnabled && !isMockMode && (
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
            Google OAuth is not configured. OAuth sign-in stays disabled until
            the backend is configured.
          </p>
        )}
        {error && (
          <p
            className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm leading-5 text-rose-800"
            role="alert"
          >
            {error}
          </p>
        )}

        <div className="mt-6 flex items-start gap-2.5 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">
          <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[#08a84f]" />
          <p>
            {isLocalTestMode && !isMockMode
              ? "Local test access is separate from Google sign-in and reaches only loopback-restricted development APIs. "
              : "This is a local testing workspace. "}
            Test schedules accept fictional{" "}
            <code className="font-semibold text-slate-700">@example.com</code>{" "}
            recipients only.
          </p>
        </div>
      </section>
    </main>
  );
}

function GoogleMark() {
  return (
    <span
      aria-hidden="true"
      className="grid size-5 place-items-center rounded-full border border-emerald-100 bg-white text-xs font-bold text-blue-600"
    >
      G
    </span>
  );
}
