import { Navigate, Outlet, useLocation } from "react-router-dom";
import { LoginPage } from "../pages/LoginPage";
import { useAuth } from "../context/useAuth";
import { LoadingSkeleton } from "../components/ui/LoadingSkeleton";

export function ProtectedRoute() {
  const { loading, canAccessWorkspace } = useAuth();
  const location = useLocation();

  if (loading && location.pathname === "/") {
    return <LoginPage />;
  }
  if (loading) {
    return (
      <main className="mx-auto min-h-screen max-w-3xl p-8">
        <LoadingSkeleton label="Checking your session" rows={3} />
      </main>
    );
  }
  if (!canAccessWorkspace) {
    return <Navigate replace state={{ from: location }} to="/login" />;
  }
  return <Outlet />;
}
