import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AuthUser } from "../types/api";
import { ApiError, apiBaseUrl, getApiError } from "../services/api-client";
import { authenticationService } from "../services/authentication.service";
import {
  isGoogleOAuthEnabled,
  isLocalTestModeEnabled,
  isMockModeEnabled,
} from "../utils/mode";
import { AuthContext } from "./auth-context";

const DEMO_AUTH_KEY = "reachinbox.mock-auth.v1";
const LOCAL_TEST_ACCESS_KEY = "reachinbox.local-test-access.v1";
const demoUser: AuthUser = {
  id: "local-demo-user",
  email: "demo@reachinbox.local",
  name: "Demo Workspace",
  avatarUrl: null,
  hasGoogleAccount: false,
  hasPassword: false,
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [hasDemoAccess, setHasDemoAccess] = useState(() =>
    isMockModeEnabled &&
    window.localStorage.getItem(DEMO_AUTH_KEY) === "true"
  );
  const [hasLocalTestAccess, setHasLocalTestAccess] = useState(() =>
    isLocalTestModeEnabled &&
    window.localStorage.getItem(LOCAL_TEST_ACCESS_KEY) === "true",
  );
  const [loading, setLoading] = useState(!isMockModeEnabled);
  const [error, setError] = useState<string | null>(null);
  const clearError = useCallback(() => setError(null), []);

  useEffect(() => {
    if (isMockModeEnabled) {
      return;
    }

    const controller = new AbortController();
    void authenticationService
      .currentUser({ signal: controller.signal })
      .then((currentUser) => setUser(currentUser))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (!(cause instanceof ApiError && cause.status === 401)) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to check your sign-in status.",
          );
        }
        setUser(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    const handleUnauthorized = () => {
      setError("Your session expired. Sign in again to continue.");
      setUser(null);
    };
    window.addEventListener("reachinbox:unauthorized", handleUnauthorized);
    return () => {
      controller.abort();
      window.removeEventListener(
        "reachinbox:unauthorized",
        handleUnauthorized,
      );
    };
  }, []);

  const beginGoogleSignIn = useCallback(() => {
    setError(null);
    if (!isGoogleOAuthEnabled) {
      setError(
        "Google sign-in is not configured. Add the OAuth client settings to the backend before enabling it.",
      );
      return;
    }
    window.location.assign(`${apiBaseUrl}/auth/google`);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    setError(null);
    try {
      setUser(await authenticationService.login(email, password));
    } catch (cause) {
      setError(getApiError(cause).message);
    }
  }, []);

  const setPassword = useCallback(async (password: string) => {
    setError(null);
    try {
      setUser(await authenticationService.setPassword(password));
    } catch (cause) {
      setError(getApiError(cause).message);
      throw cause;
    }
  }, []);

  const register = useCallback(async (email: string, password: string) => {
    setError(null);
    try {
      await authenticationService.register(email, password);
      return true;
    } catch (cause) {
      setError(getApiError(cause).message);
      return false;
    }
  }, []);

  const enterDemoMode = useCallback(() => {
    if (!isMockModeEnabled) {
      setError("Demo sign-in is available only in explicitly enabled local development mode.");
      return;
    }
    window.localStorage.setItem(DEMO_AUTH_KEY, "true");
    setHasDemoAccess(true);
    setError(null);
  }, []);

  const enterLocalTestMode = useCallback(() => {
    if (!isLocalTestModeEnabled) {
      setError("Local test access is available only in explicitly enabled Vite development mode.");
      return;
    }
    window.localStorage.setItem(LOCAL_TEST_ACCESS_KEY, "true");
    setHasLocalTestAccess(true);
    setError(null);
  }, []);

  const logout = useCallback(async () => {
    try {
      if (user && !isMockModeEnabled) {
        await authenticationService.logout();
      }
    } finally {
      window.localStorage.removeItem(DEMO_AUTH_KEY);
      window.localStorage.removeItem(LOCAL_TEST_ACCESS_KEY);
      setHasDemoAccess(false);
      setHasLocalTestAccess(false);
      setUser(null);
    }
  }, [user]);

  const displayUser = user ?? (hasDemoAccess ? demoUser : null);
  const canAccessWorkspace =
    Boolean(user) || hasDemoAccess || hasLocalTestAccess;
  const value = useMemo(
    () => ({
      user,
      displayUser,
      loading,
      error,
      isMockMode: isMockModeEnabled,
      isLocalTestMode: isLocalTestModeEnabled,
      hasLocalTestAccess,
      canAccessWorkspace,
      beginGoogleSignIn,
      login,
      setPassword,
      register,
      enterDemoMode,
      enterLocalTestMode,
      logout,
      clearError,
    }),
    [
      beginGoogleSignIn,
      canAccessWorkspace,
      clearError,
      displayUser,
      enterDemoMode,
      enterLocalTestMode,
      error,
      hasLocalTestAccess,
      loading,
      login,
      logout,
      register,
      setPassword,
      user,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
