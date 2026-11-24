import { createContext } from "react";
import type { AuthUser } from "../types/api";

export interface AuthContextValue {
  user: AuthUser | null;
  displayUser: AuthUser | null;
  loading: boolean;
  error: string | null;
  isMockMode: boolean;
  isLocalTestMode: boolean;
  hasLocalTestAccess: boolean;
  canAccessWorkspace: boolean;
  beginGoogleSignIn: () => void;
  enterDemoMode: () => void;
  enterLocalTestMode: () => void;
  logout: () => Promise<void>;
  clearError: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
