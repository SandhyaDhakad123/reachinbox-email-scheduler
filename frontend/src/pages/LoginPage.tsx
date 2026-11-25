import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Button } from "../components/ui/Button";
import { useAuth } from "../context/useAuth";
import { isGoogleOAuthEnabled } from "../utils/mode";

export function LoginPage() {
  const {
    canAccessWorkspace,
    error,
    isMockMode,
    isLocalTestMode,
    hasLocalTestAccess,
    beginGoogleSignIn,
    login,
    register,
    enterDemoMode,
    enterLocalTestMode,
    clearError,
  } = useAuth();
  const location = useLocation();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    clearError();
  }, [clearError]);

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setStatusMessage(null);
    clearError();

    const normalizedEmail = email.trim();
    if (
      normalizedEmail.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
    ) {
      setFormError("Enter a valid email address.");
      return;
    }
    if (!password) {
      setFormError("Enter your password.");
      return;
    }
    if (mode === "signup" && password.length < 12) {
      setFormError("Your password must be at least 12 characters.");
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setFormError("Your password must be no more than 72 UTF-8 bytes.");
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === "signup") {
        const registered = await register(normalizedEmail, password);
        if (!registered) {
          return;
        }
        setMode("login");
        setPassword("");
        setStatusMessage(
          "If registration succeeded, sign in with your email and password. Google sign-in remains a separate account.",
        );
      } else {
        await login(normalizedEmail, password);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  function switchMode() {
    setMode((currentMode) =>
      currentMode === "login" ? "signup" : "login",
    );
    setFormError(null);
    setStatusMessage(null);
    clearError();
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
          {mode === "login" ? "Login" : "Sign Up"}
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
            <span>or continue with email</span>
            <span className="h-px flex-1 bg-slate-200" />
          </div>

          <form
            className="grid gap-2.5"
            noValidate
            onSubmit={(event) => void submitCredentials(event)}
          >
            <input
              aria-label="Email ID"
              autoComplete="email"
              className="min-h-[43px] w-full rounded-lg border border-transparent bg-[#f3f6f4] px-4 text-[12px] text-slate-800 placeholder:text-slate-500 focus:border-[#08a84f] focus:outline-none focus:ring-2 focus:ring-[#08a84f]/20"
              disabled={isSubmitting}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="Email ID"
              type="email"
              value={email}
            />
            <div className="relative">
              <input
                aria-label="Password"
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                className="min-h-[43px] w-full rounded-lg border border-transparent bg-[#f3f6f4] px-4 pr-11 text-[12px] text-slate-800 placeholder:text-slate-500 focus:border-[#08a84f] focus:outline-none focus:ring-2 focus:ring-[#08a84f]/20"
                disabled={isSubmitting}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Password"
                type={isPasswordVisible ? "text" : "password"}
                value={password}
              />
              <button
                aria-label={
                  isPasswordVisible ? "Hide password" : "Show password"
                }
                className="absolute inset-y-0 right-0 grid w-11 place-items-center text-slate-500 hover:text-slate-800"
                disabled={isSubmitting}
                onClick={() => setIsPasswordVisible((visible) => !visible)}
                type="button"
              >
                {isPasswordVisible ? (
                  <EyeOff aria-hidden="true" className="size-4" />
                ) : (
                  <Eye aria-hidden="true" className="size-4" />
                )}
              </button>
            </div>
            <Button
              className="mt-1 min-h-[38px] w-full rounded-lg text-[12px] font-normal disabled:!bg-[#08a84f] disabled:!opacity-100"
              loading={isSubmitting}
              type="submit"
            >
              {mode === "login" ? "Login" : "Create account"}
            </Button>
          </form>

          <p className="text-center text-[11px] text-slate-600">
            {mode === "login" ? "New to ReachInbox?" : "Already have an account?"}{" "}
            <button
              className="font-medium text-[#078841] hover:underline"
              disabled={isSubmitting}
              onClick={switchMode}
              type="button"
            >
              {mode === "login" ? "Sign up" : "Log in"}
            </button>
          </p>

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
        {(formError || error) && (
          <p
            className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm leading-5 text-rose-800"
            role="alert"
          >
            {formError || error}
          </p>
        )}
        {statusMessage && (
          <p
            className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm leading-5 text-emerald-800"
            role="status"
          >
            {statusMessage}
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
