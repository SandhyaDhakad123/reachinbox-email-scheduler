import { useState } from "react";
import {
  Activity,
  CalendarClock,
  ChevronDown,
  CircleAlert,
  LayoutDashboard,
  Mail,
  Menu,
  MessageSquareText,
  Plus,
  Send,
  Settings,
  UsersRound,
  X,
} from "lucide-react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/useAuth";
import { Button } from "../components/ui/Button";
import { useToast } from "../context/useToast";

const navigation = [
  { label: "Dashboard", to: "/", icon: LayoutDashboard },
  { label: "Scheduled emails", to: "/scheduled", icon: CalendarClock },
  { label: "Sent emails", to: "/sent", icon: Send },
  { label: "Failed emails", to: "/failed", icon: CircleAlert },
];

const workspaceNavigation = [
  { label: "Sender accounts", to: "/senders", icon: UsersRound },
  { label: "Settings", to: "/settings", icon: Settings },
  { label: "Slack integration", to: "/slack", icon: MessageSquareText },
];

const pageTitles: Record<string, string> = {
  "/": "Dashboard",
  "/scheduled": "Scheduled emails",
  "/sent": "Sent emails",
  "/failed": "Failed & needs review",
  "/compose": "Compose email",
  "/senders": "Sender accounts",
  "/settings": "Settings",
  "/slack": "Slack integration",
};

function NavigationLink({
  to,
  label,
  icon: Icon,
  onNavigate,
}: {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  onNavigate?: () => void;
}) {
  return (
    <NavLink
      aria-label={label}
      className={({ isActive }) =>
        `group flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors ${
          isActive
            ? "bg-white/12 text-white shadow-sm"
            : "text-slate-300 hover:bg-white/8 hover:text-white"
        }`
      }
      end={to === "/"}
      onClick={onNavigate}
      to={to}
    >
      <Icon aria-hidden="true" className="size-[18px] shrink-0" />
      <span>{label}</span>
    </NavLink>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col bg-[#101b2c] px-4 py-5 text-white">
      <Link
        aria-label="ReachInbox dashboard home"
        className="mb-9 flex items-center gap-3 px-2"
        onClick={onNavigate}
        to="/"
      >
        <span className="grid size-10 place-items-center rounded-xl bg-teal-500 text-white shadow-lg shadow-teal-950/30">
          <Mail aria-hidden="true" className="size-5" />
        </span>
        <span>
          <span className="block text-base font-bold tracking-tight">ReachInbox</span>
          <span className="block text-[11px] font-medium text-slate-400">
            EMAIL WORKSPACE
          </span>
        </span>
      </Link>

      <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
        Workspace
      </p>
      <nav aria-label="Main navigation" className="grid gap-1">
        {navigation.map((item) => (
          <NavigationLink {...item} key={item.to} onNavigate={onNavigate} />
        ))}
      </nav>

      <p className="mb-2 mt-8 px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">
        Manage
      </p>
      <nav aria-label="Workspace settings" className="grid gap-1">
        {workspaceNavigation.map((item) => (
          <NavigationLink {...item} key={item.to} onNavigate={onNavigate} />
        ))}
      </nav>

      <div className="mt-auto rounded-2xl border border-white/10 bg-white/5 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-teal-200">
          <Activity aria-hidden="true" className="size-4" />
          Local test workspace
        </div>
        <p className="mt-2 text-xs leading-5 text-slate-400">
          Fictional recipients only. This workspace never sends to real inboxes.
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

  return (
    <div className="min-h-screen bg-[#f5f7fb]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] lg:block">
        <Sidebar />
      </aside>

      {mobileNavigationOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            aria-label="Close navigation"
            className="absolute inset-0 bg-slate-950/45"
            onClick={() => setMobileNavigationOpen(false)}
            type="button"
          />
          <aside className="relative h-full w-[min(84vw,300px)] shadow-2xl">
            <button
              aria-label="Close navigation menu"
              className="absolute right-3 top-3 z-10 rounded-lg p-2 text-slate-300 hover:bg-white/10"
              onClick={() => setMobileNavigationOpen(false)}
              type="button"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
            <Sidebar onNavigate={() => setMobileNavigationOpen(false)} />
          </aside>
        </div>
      )}

      <div className="min-h-screen lg:pl-[248px]">
        <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/90 backdrop-blur-xl">
          <div className="mx-auto flex h-[76px] max-w-[1600px] items-center justify-between gap-3 px-4 sm:px-7 lg:px-9">
            <div className="flex min-w-0 items-center gap-3">
              <button
                aria-expanded={mobileNavigationOpen}
                aria-label="Open navigation"
                className="grid size-10 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 lg:hidden"
                onClick={() => setMobileNavigationOpen(true)}
                type="button"
              >
                <Menu aria-hidden="true" className="size-5" />
              </button>
              <div className="min-w-0">
                <p className="truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                  ReachInbox / Workspace
                </p>
                <h1 className="truncate text-lg font-bold text-slate-900">
                  {pageTitles[location.pathname] ?? "Workspace"}
                </h1>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 sm:gap-4">
              {(isMockMode || (isLocalTestMode && hasLocalTestAccess)) && (
                <span className="hidden items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200 sm:inline-flex">
                  <span className="size-1.5 rounded-full bg-amber-500" />
                  {isMockMode ? "Mock preview" : "Local test API"}
                </span>
              )}
              <Button
                className="min-h-10 px-3 sm:px-4"
                onClick={() => navigate("/compose")}
                icon={<Plus aria-hidden="true" className="size-4" />}
              >
                <span className="hidden sm:inline">Compose email</span>
                <span className="sm:hidden">Compose</span>
              </Button>
              <div className="relative">
                <button
                  aria-expanded={profileMenuOpen}
                  aria-haspopup="menu"
                  aria-label="Open profile menu"
                  className="flex items-center gap-2 rounded-xl p-1.5 pr-2 hover:bg-slate-50"
                  onClick={() => setProfileMenuOpen((open) => !open)}
                  type="button"
                >
                  <span className="grid size-9 place-items-center rounded-full bg-teal-100 text-sm font-bold text-teal-800">
                    {displayUser?.name.slice(0, 1).toUpperCase() ??
                      (hasLocalTestAccess ? "T" : "R")}
                  </span>
                  <span className="hidden max-w-28 truncate text-left text-xs font-semibold text-slate-700 xl:block">
                    {displayUser?.name ?? "Local test access"}
                  </span>
                  <ChevronDown aria-hidden="true" className="hidden size-4 text-slate-400 xl:block" />
                </button>
                {profileMenuOpen && (
                  <div
                    className="absolute right-0 top-full mt-2 w-52 rounded-xl border border-slate-200 bg-white p-2 shadow-xl"
                    role="menu"
                  >
                    <p className="truncate px-3 py-2 text-xs text-slate-500">
                      {displayUser?.email ??
                        (hasLocalTestAccess
                          ? "Not a Google-authenticated session"
                          : "No active session")}
                    </p>
                    <button
                      className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void handleLogout();
                      }}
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
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-7 sm:py-8 lg:px-9">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
