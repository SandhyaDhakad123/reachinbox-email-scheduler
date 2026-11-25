import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { LoadingSkeleton } from "../components/ui/LoadingSkeleton";
import { DashboardLayout } from "../layouts/DashboardLayout";
import { LoginPage } from "../pages/LoginPage";
import { ProtectedRoute } from "./ProtectedRoute";

const ComposeEmailPage = lazy(() =>
  import("../pages/ComposeEmailPage").then((module) => ({
    default: module.ComposeEmailPage,
  })),
);
const DashboardPage = lazy(() =>
  import("../pages/DashboardPage").then((module) => ({
    default: module.DashboardPage,
  })),
);
const EmailListPage = lazy(() =>
  import("../pages/EmailListPage").then((module) => ({
    default: module.EmailListPage,
  })),
);
const EmailDetailsPage = lazy(() =>
  import("../pages/EmailDetailsPage").then((module) => ({
    default: module.EmailDetailsPage,
  })),
);
const LegalPage = lazy(() =>
  import("../pages/LegalPage").then((module) => ({
    default: module.LegalPage,
  })),
);
const NotFoundPage = lazy(() =>
  import("../pages/NotFoundPage").then((module) => ({
    default: module.NotFoundPage,
  })),
);
const SenderAccountsPage = lazy(() =>
  import("../pages/SenderAccountsPage").then((module) => ({
    default: module.SenderAccountsPage,
  })),
);
const SettingsPage = lazy(() =>
  import("../pages/SettingsPage").then((module) => ({
    default: module.SettingsPage,
  })),
);
const SlackIntegrationPage = lazy(() =>
  import("../pages/SlackIntegrationPage").then((module) => ({
    default: module.SlackIntegrationPage,
  })),
);

export function AppRoutes() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto min-h-screen max-w-3xl p-8">
          <LoadingSkeleton label="Loading workspace page" rows={4} />
        </main>
      }
    >
      <Routes>
        <Route element={<LoginPage />} path="/login" />
        <Route element={<LegalPage kind="privacy" />} path="/privacy" />
        <Route element={<LegalPage kind="terms" />} path="/terms" />
        <Route element={<ProtectedRoute />}>
          <Route element={<DashboardLayout />}>
            <Route element={<DashboardPage />} index />
            <Route
              element={<EmailListPage view="scheduled" />}
              path="/scheduled"
            />
            <Route element={<EmailListPage view="sent" />} path="/sent" />
            <Route element={<EmailListPage view="failed" />} path="/failed" />
            <Route element={<EmailDetailsPage />} path="/emails/:emailJobId" />
            <Route element={<ComposeEmailPage />} path="/compose" />
            <Route element={<SenderAccountsPage />} path="/senders" />
            <Route element={<SettingsPage />} path="/settings" />
            <Route element={<SlackIntegrationPage />} path="/slack" />
          </Route>
        </Route>
        <Route element={<NotFoundPage />} path="*" />
      </Routes>
    </Suspense>
  );
}
