import { useCallback, useEffect, useState } from "react";
import {
  CalendarClock,
  ChevronDown,
  CircleAlert,
  LayoutDashboard,
  Mail,
  Menu,
  MessageSquareText,
  Plus,
  Send,
  Shield,
  Settings,
  UsersRound,
  X,
} from "lucide-react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/useAuth";
import { Button } from "../components/ui/Button";
import { useToast } from "../context/useToast";
import { useAsyncData } from "../hooks/useAsyncData";
import { getDashboardSummary } from "../services/dashboard.service";
import type { AuthUser, DashboardSummary } from "../types/api";
import { EMAIL_DATA_CHANGED_EVENT } from "../utils/events";

const navigation = [
  { label: "Scheduled", to: "/scheduled", icon: CalendarClock, countKey: "pending" },
  { label: "Sent", to: "/sent", icon: Send, countKey: "sent" },
];

const monitoringNavigation = [
  { label: "Overview", to: "/", icon: LayoutDashboard },
  { label: "Failed & needs review", to: "/failed", icon: CircleAlert },
];

const workspaceNavigation = [
  { label: "Sender accounts", to: "/senders", icon: UsersRound },
  { label: "Settings", to: "/settings", icon: Settings },
  { label: "Slack integration", to: "/slack", icon: MessageSquareText },
];

const pageTitles: Record<string, string> = {
  "/": "Overview",
  "/scheduled": "Scheduled",
  "/sent": "Sent",
  "/failed": "Failed & needs review",
  "/compose": "Compose New Email",
  "/senders": "Sender accounts",
  "/settings": "Settings",
  "/slack": "Slack integration",
};

function NavigationLink({
  to,
  label,
  icon: Icon,
  count,
  onNavigate,
}: {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  count?: number;
  onNavigate?: () => void;
}) {
  return (
    <NavLink
      aria-label={label}
      className={({ isActive }) =>
        `group flex min-h-8 items-center gap-2 rounded-lg px-2.5 text-[12px] font-medium transition-colors ${
          isActive
            ? "bg-[#eff9f1] text-[#078841]"
            : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
        }`
      }
      end={to === "/"}
      onClick={onNavigate}
      to={to}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && (
        <span className="min-w-5 rounded-full bg-white px-1.5 text-center text-[10px] font-semibold text-slate-500">
          {count.toLocaleString()}
        </span>
      )}
    </NavLink>
  );
}

function Sidebar({
  onNavigate,
  summary,
  summaryError,
  onCompose,
  displayUser,
  hasLocalTestAccess,
  profileMenuOpen,
  onProfileMenuToggle,
  onLogout,
}: {
  onNavigate?: () => void;
  summary: DashboardSummary | null;
  summaryError: string | null;
  onCompose: () => void;
  displayUser: AuthUser | null;
  hasLocalTestAccess: boolean;
  profileMenuOpen: boolean;
  onProfileMenuToggle: () => void;
  onLogout: () => void;
}) {
  const scheduledCount = summary
    ? summary.deliveryStatusCounts.SCHEDULED +
      summary.deliveryStatusCounts.DEFERRED +
      summary.deliveryStatusCounts.PROCESSING +
      summary.deliveryStatusCounts.RECONCILIATION_REQUIRED
    : undefined;
  const sentCount = summary?.deliveryStatusCounts.SENT;

  return (
    <div className="flex h-full flex-col border-r border-slate-200 bg-white px-2.5 py-3 text-slate-800">
      <Link
        aria-label="ReachInbox dashboard home"
        className="mb-2 flex min-h-8 items-center gap-2.5 px-2"
        onClick={onNavigate}
        to="/"
      >
        <span className="grid size-7 place-items-center rounded-md bg-[#eff9f1] text-[#08a84f]">
          <Mail aria-hidden="true" className="size-3.5" />
        </span>
        <span className="text-[15px] font-bold tracking-tight text-slate-900">
          ReachInbox
        </span>
      </Link>

      <div className="relative mb-2">
        <button
          aria-expanded={profileMenuOpen}
          aria-haspopup="menu"
          aria-label="Open profile menu"
          className="flex min-h-10 w-full items-center gap-2 rounded-lg bg-[#f4f7f5] px-2 py-1 text-left hover:bg-[#edf3ef]"
          onClick={onProfileMenuToggle}
          type="button"
        >
          {displayUser?.avatarUrl ? (
            <img
              alt=""
              className="size-7 shrink-0 rounded-full object-cover"
              src={displayUser.avatarUrl}
            />
          ) : (
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#dff2e7] text-[11px] font-bold text-[#078841]">
              {displayUser?.name.slice(0, 1).toUpperCase() ??
                (hasLocalTestAccess ? "T" : "R")}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[11px] font-medium text-slate-800">
              {displayUser?.name ?? "Local test workspace"}
            </span>
            <span className="block truncate text-[9px] text-slate-500">
              {displayUser?.email ?? "Loopback-only access"}
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className="size-3.5 shrink-0 text-slate-400"
          />
        </button>
        {profileMenuOpen && (
          <div
            className="absolute left-0 top-full z-40 mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 shadow-lg"
            role="menu"
          >
            <p className="truncate px-2 py-1 text-[11px] font-semibold text-slate-700">
              {displayUser?.name ?? "Local test workspace"}
            </p>
            <p className="truncate px-2 pb-2 text-[10px] text-slate-500">
              {displayUser?.email ??
                (hasLocalTestAccess
                  ? "Local-only access · not a Google session"
                  : "Test workspace")}
            </p>
            <button
              className="w-full rounded-md px-2 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
              onClick={onLogout}
              role="menuitem"
              type="button"
            >
              {hasLocalTestAccess && !displayUser
                ? "Exit local test workspace"
                : "Sign out"}
            </button>
          </div>
        )}
      </div>

      <Button
        className="mb-4 min-h-[30px] w-full justify-center rounded-full px-3 text-[12px] font-normal"
        icon={<Plus aria-hidden="true" className="size-3.5" />}
        onClick={() => {
          onNavigate?.();
          onCompose();
        }}
        variant="outline"
      >
        Compose
      </Button>

      <p className="mb-1 px-2.5 text-[9px] font-medium uppercase tracking-wide text-slate-400">
        Core
      </p>
      <nav aria-label="Main navigation" className="grid gap-1">
        {navigation.map((item) => (
          <NavigationLink
            {...item}
            count={item.countKey === "pending" ? scheduledCount : sentCount}
            key={item.to}
            onNavigate={onNavigate}
          />
        ))}
      </nav>

      <p className="mb-1 mt-4 px-2.5 text-[9px] font-medium uppercase tracking-wide text-slate-400">
        Monitor
      </p>
      <nav aria-label="Monitoring" className="grid gap-1">
        {monitoringNavigation.map((item) => (
          <NavigationLink {...item} key={item.to} onNavigate={onNavigate} />
        ))}
      </nav>

      <p className="mb-1 mt-4 px-2.5 text-[9px] font-medium uppercase tracking-wide text-slate-400">
        More
      </p>
      <nav aria-label="Workspace settings" className="grid gap-1">
        {workspaceNavigation.map((item) => (
          <NavigationLink {...item} key={item.to} onNavigate={onNavigate} />
        ))}
      </nav>

      <div className="mt-auto border-t border-slate-100 pt-4">
        {summaryError && (
          <p
            className="mb-3 rounded-lg bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800"
            role="status"
            title={summaryError}
          >
            Live counts unavailable
          </p>
        )}
        <div className="flex items-center gap-2 text-xs font-semibold text-[#078841]">
          <Shield aria-hidden="true" className="size-4" />
          Test workspace
        </div>
        <p className="mt-1 text-[10px] leading-4 text-slate-500">
          Fictional recipients only.
        </p>
      </div>
    </div>
  );
}

export function DashboardLayout() {
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const {
    displayUser,
    logout,
    isMockMode,
    isLocalTestMode,
    hasLocalTestAccess,
  } = useAuth();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const isCompactListPage = ["/scheduled", "/sent", "/failed"].includes(
    location.pathname,
  );
  const isStandalonePage =
    location.pathname === "/compose" ||
    location.pathname.startsWith("/emails/");
  const loadSummary = useCallback(
    (signal: AbortSignal) =>
      isMockMode || (isLocalTestMode && hasLocalTestAccess)
        ? getDashboardSummary({ signal })
        : Promise.resolve(null),
    [hasLocalTestAccess, isLocalTestMode, isMockMode],
  );
  const {
    data: summary,
    error: summaryError,
    reload: reloadSummary,
  } = useAsyncData(loadSummary);

  useEffect(() => {
    window.addEventListener(EMAIL_DATA_CHANGED_EVENT, reloadSummary);
    return () =>
      window.removeEventListener(EMAIL_DATA_CHANGED_EVENT, reloadSummary);
  }, [reloadSummary]);

  const handleLogout = async () => {
    try {
      await logout();
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Could not end the session.",
        "error",
      );
    }
  };

  if (isStandalonePage) {
    return (
      <main className="standalone-page min-h-screen bg-white">
        <Outlet />
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-white">
      <aside className="app-sidebar fixed inset-y-0 left-0 z-30 hidden lg:block">
        <Sidebar
          displayUser={displayUser}
          hasLocalTestAccess={hasLocalTestAccess}
          onCompose={() => navigate("/compose")}
          onLogout={() => {
            setProfileMenuOpen(false);
            void handleLogout();
          }}
          onProfileMenuToggle={() => setProfileMenuOpen((open) => !open)}
          profileMenuOpen={profileMenuOpen}
          summary={summary}
          summaryError={summaryError}
        />
      </aside>

      {mobileNavigationOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            aria-label="Close navigation"
            className="absolute inset-0 bg-slate-950/45"
            onClick={() => setMobileNavigationOpen(false)}
            type="button"
          />
          <aside className="app-sidebar relative h-full w-[min(84vw,300px)] shadow-2xl">
            <button
              aria-label="Close navigation menu"
              className="absolute right-3 top-3 z-10 rounded-lg p-2 text-slate-300 hover:bg-white/10"
              onClick={() => setMobileNavigationOpen(false)}
              type="button"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
            <Sidebar
              displayUser={displayUser}
              hasLocalTestAccess={hasLocalTestAccess}
              onNavigate={() => setMobileNavigationOpen(false)}
              onCompose={() => navigate("/compose")}
              onLogout={() => {
                setProfileMenuOpen(false);
                void handleLogout();
              }}
              onProfileMenuToggle={() => setProfileMenuOpen((open) => !open)}
              profileMenuOpen={profileMenuOpen}
              summary={summary}
              summaryError={summaryError}
            />
          </aside>
        </div>
      )}

      <div className="app-main min-h-screen">
        <header
          className={`sticky top-0 z-20 border-b border-slate-100 bg-white/95 backdrop-blur ${isCompactListPage ? "lg:hidden" : ""}`}
        >
          <div
            className={`mx-auto flex ${isCompactListPage ? "h-[48px]" : "h-[62px]"} max-w-[1600px] items-center justify-between gap-3 px-3 sm:px-5`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <button
                aria-expanded={mobileNavigationOpen}
                aria-label="Open navigation"
                className="grid size-9 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-600 lg:hidden"
                onClick={() => setMobileNavigationOpen(true)}
                type="button"
              >
                <Menu aria-hidden="true" className="size-5" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-[15px] font-semibold text-slate-800">
                  {pageTitles[location.pathname] ??
                    (location.pathname.startsWith("/emails/")
                      ? "Email details"
                      : "Workspace")}
                </h1>
              </div>
            </div>

          </div>
        </header>

        <main
          className={`mx-auto max-w-[1600px] ${isCompactListPage ? "px-3 py-3 sm:px-5 sm:py-3" : "px-4 py-5 sm:px-7 sm:py-7"}`}
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
