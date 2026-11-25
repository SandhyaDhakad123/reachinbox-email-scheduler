import { useEffect } from "react";
import { ArrowRight } from "lucide-react";
import { Link, Navigate, useLocation } from "react-router-dom";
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
    hasLocalTestAccess,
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
    const defaultPath = hasLocalTestAccess ? "/scheduled" : "/";
    return <Navigate replace to={from && from !== "/" ? from : defaultPath} />;
  }

  return (
    <main className="grid min-h-screen place-items-center bg-white px-4 py-10">
      <section
        aria-labelledby="login-heading"
        className="w-full max-w-[384px] rounded-lg border border-[#e6ebe7] bg-white px-8 py-5 sm:px-9"
      >
        <h1
          className="text-center text-[30px] font-semibold tracking-tight text-[#222]"
          id="login-heading"
        >
          Login
        </h1>

        <div className="mt-3 grid gap-2.5">
          <Button
            className="min-h-[38px] w-full rounded-lg border-transparent bg-[#e5f5ec] text-[12px] font-normal text-[#252b27] shadow-none hover:bg-[#def1e3] disabled:cursor-not-allowed disabled:!bg-[#e5f5ec] disabled:!text-[#252b27] disabled:!opacity-100"
            disabled={!isGoogleOAuthEnabled}
            icon={<GoogleMark />}
            onClick={beginGoogleSignIn}
            variant="secondary"
          >
            Login with Google
          </Button>

          <div className="flex items-center gap-3 text-[10px] tracking-wide text-[#a2a8a4]">
            <span className="h-px flex-1 bg-slate-200" />
            <span>or sign up through email</span>
            <span className="h-px flex-1 bg-slate-200" />
          </div>

          <form
            className="grid gap-2.5"
            onSubmit={(event) => event.preventDefault()}
          >
            <input
              aria-label="Email ID"
              autoComplete="off"
              className="min-h-[43px] w-full rounded-lg border border-transparent bg-[#f3f6f4] px-4 text-[12px] text-slate-500 placeholder:text-slate-500"
              disabled
              placeholder="Email ID"
              type="email"
            />
            <input
              aria-label="Password"
              autoComplete="new-password"
              className="min-h-[43px] w-full rounded-lg border border-transparent bg-[#f3f6f4] px-4 text-[12px] text-slate-500 placeholder:text-slate-500"
              disabled
              placeholder="Password"
              type="password"
            />
            <Button
              className="mt-1 min-h-[38px] w-full rounded-lg text-[12px] font-normal disabled:!bg-[#08a84f] disabled:!opacity-100"
              disabled
              type="submit"
            >
              Login
            </Button>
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
            <section className="border-t border-slate-100 pt-2">
              <p className="mb-1 text-center text-[10px] font-semibold text-slate-600">
                Local test access
              </p>
              <Button
                className="min-h-[36px] w-full text-[12px]"
                icon={<ArrowRight aria-hidden="true" className="size-4" />}
                onClick={enterLocalTestMode}
                variant="outline"
              >
                Enter local test workspace
              </Button>
            </section>
          )}
        </div>

        {!isGoogleOAuthEnabled && !isMockMode && (
          <p className="mt-1 text-center text-[10px] leading-4 text-slate-500">
            Google sign-in unavailable (OAuth not configured).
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

        <div className="mt-2 border-t border-slate-100 pt-2 text-center text-[10px] leading-4 text-slate-500">
          <p>
            {isLocalTestMode && !isMockMode
              ? "Local-only access · fictional @example.com recipients"
              : "Test workspace · fictional @example.com recipients"}
          </p>
          <div className="mt-1 flex justify-center gap-3">
            <Link className="hover:text-emerald-700 hover:underline" to="/privacy">
              Privacy
            </Link>
            <Link className="hover:text-emerald-700 hover:underline" to="/terms">
              Terms
            </Link>
          </div>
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
