import { useCallback } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Mail,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  Timer,
  UsersRound,
  Zap,
} from "lucide-react";
import { Link } from "react-router-dom";
import type { LucideIcon } from "lucide-react";
import { EmptyState } from "../components/ui/EmptyState";
import { ErrorState } from "../components/ui/ErrorState";
import { StatusBadge } from "../components/ui/StatusBadge";
import { useAsyncData } from "../hooks/useAsyncData";
import { getDashboardSummary } from "../services/dashboard.service";
import { getRecentEmailRecords } from "../services/emails.service";
import type { DashboardSummary, EmailRecord } from "../types/api";
import { formatDateTime } from "../utils/format";
import { isMockModeEnabled } from "../utils/mode";
import { Button } from "../components/ui/Button";
import { useAuth } from "../context/useAuth";

interface DashboardData {
  summary: DashboardSummary;
  recentEmails: EmailRecord[];
}

interface MetricCardProps {
  label: string;
  value: number;
  icon: LucideIcon;
  accent: string;
  detail: string;
}

function MetricCard({ label, value, icon: Icon, accent, detail }: MetricCardProps) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-slate-500">{label}</p>
          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-950">
            {value.toLocaleString()}
          </p>
        </div>
        <span className={`grid size-10 place-items-center rounded-xl ${accent}`}>
          <Icon aria-hidden="true" className="size-5" />
        </span>
      </div>
      <p className="mt-4 text-xs text-slate-400">{detail}</p>
    </article>
  );
}

const metrics: Array<{
  label: string;
  key: keyof Pick<
    DashboardSummary,
    | "totalScheduled"
    | "pending"
    | "processing"
    | "sent"
    | "failed"
    | "reconciliationRequired"
  >;
  icon: LucideIcon;
  accent: string;
  detail: string;
}> = [
  {
    label: "Total test emails",
    key: "totalScheduled",
    icon: Mail,
    accent: "bg-sky-50 text-sky-700",
    detail: "Across all lifecycle states",
  },
  {
    label: "Pending",
    key: "pending",
    icon: Clock3,
    accent: "bg-amber-50 text-amber-700",
    detail: "Scheduled or deferred",
  },
  {
    label: "Processing",
    key: "processing",
    icon: Timer,
    accent: "bg-violet-50 text-violet-700",
    detail: "Currently being handled",
  },
  {
    label: "Sent",
    key: "sent",
    icon: Send,
    accent: "bg-emerald-50 text-emerald-700",
    detail: "Completed test deliveries",
  },
  {
    label: "Failed",
    key: "failed",
    icon: CircleAlert,
    accent: "bg-rose-50 text-rose-700",
    detail: "Definite simulated failures",
  },
  {
    label: "Needs reconciliation",
    key: "reconciliationRequired",
    icon: ShieldAlert,
    accent: "bg-orange-50 text-orange-800",
    detail: "Manual review; no automatic retry",
  },
];

export function DashboardPage() {
  const { user } = useAuth();
  const loadDashboard = useCallback(
    async (signal: AbortSignal) => {
      const [summary, recentEmails] = await Promise.all([
        getDashboardSummary({ signal }, Boolean(user)),
        getRecentEmailRecords({ signal }, Boolean(user)),
      ]);
      return { summary, recentEmails };
    },
    [user],
  );

  const { data, loading, error, reload } = useAsyncData(loadDashboard);

  return (
    <div className="space-y-7">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-teal-700">OVERVIEW</p>
            {isMockModeEnabled && (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-800 ring-1 ring-amber-200">
                Mock data
              </span>
            )}
          </div>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
            Good morning
          </h2>
          <p className="mt-2 text-sm text-slate-500">
            Here’s what’s happening across your test email workspace.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-teal-100 bg-teal-50 px-3.5 py-2.5 text-xs font-semibold text-teal-800">
            <ShieldAlert aria-hidden="true" className="size-4" />
            Fictional test data only
          </div>
          <Button
            aria-label="Refresh dashboard"
            className="min-h-10 px-3"
            disabled={loading}
            icon={<RefreshCw aria-hidden="true" className="size-4" />}
            onClick={reload}
            variant="secondary"
          >
            Refresh
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => (
            <div className="h-36 animate-pulse rounded-2xl bg-white" key={index} />
          ))}
        </div>
      ) : error ? (
        <section className="rounded-2xl border border-slate-200 bg-white">
          <ErrorState message={error} onRetry={reload} />
        </section>
      ) : data ? (
        <DashboardContent data={data} />
      ) : (
        <section className="rounded-2xl border border-slate-200 bg-white">
          <EmptyState
            description="There is no dashboard summary available yet."
            title="Workspace is ready"
          />
        </section>
      )}
    </div>
  );
}

function DashboardContent({ data }: { data: DashboardData }) {
  const { summary, recentEmails } = data;
  return (
    <>
      <section
        aria-label="Email status summary"
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
      >
        {metrics.map((metric) => (
          <MetricCard
            accent={metric.accent}
            detail={metric.detail}
            icon={metric.icon}
            key={metric.key}
            label={metric.label}
            value={summary[metric.key]}
          />
        ))}
      </section>

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.8fr)]">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h3 className="font-bold text-slate-900">Recent activity</h3>
              <p className="mt-1 text-xs text-slate-500">
                Latest scheduled and simulated delivery events
              </p>
            </div>
            <Link
              className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:text-teal-900"
              to="/scheduled"
            >
              View emails
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </Link>
          </div>
          {recentEmails.length === 0 ? (
            <EmptyState
              action={
                <Link to="/compose">
                  <span className="text-sm font-semibold text-teal-700">
                    Create a test campaign
                  </span>
                </Link>
              }
              description="Your activity will appear here after you create a preview campaign."
              title="No activity yet"
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {recentEmails.map((email) => (
                <div
                  className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                  key={email.id}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-slate-50 text-slate-500">
                      {email.status === "SENT" ? (
                        <CheckCircle2 aria-hidden="true" className="size-4 text-emerald-600" />
                      ) : (
                        <Mail aria-hidden="true" className="size-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-800">
                        {email.subject}
                      </p>
                      <p className="mt-1 truncate text-xs text-slate-400">
                        To {email.recipientEmail} · {email.senderName}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                    <span className="text-xs text-slate-400">
                      {formatDateTime(email.sentAt ?? email.scheduledAt)}
                    </span>
                    <StatusBadge status={email.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-bold text-slate-900">Sender overview</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Test-only sender activity
                </p>
              </div>
              <UsersIcon />
            </div>
            <div className="mt-4 space-y-4">
              {summary.senderStatuses.map((sender) => (
                <div className="rounded-xl bg-slate-50 p-3.5" key={sender.senderId}>
                  <p className="text-sm font-semibold text-slate-800">
                    {sender.displayName}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Sender address hidden for test-sender privacy
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-slate-500">
                    <span>{sender.statuses.SENT} sent</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {sender.statuses.SCHEDULED + sender.statuses.DEFERRED} pending
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {sender.statuses.FAILED +
                        sender.statuses.RECONCILIATION_REQUIRED}{" "}
                      need review
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <Link
              className="mt-4 inline-flex text-xs font-bold text-teal-700 hover:text-teal-900"
              to="/senders"
            >
              Manage senders
            </Link>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900">Infrastructure</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Queue and search service health
                </p>
              </div>
              <Zap aria-hidden="true" className="size-5 text-amber-500" />
            </div>
            <HealthLine
              label="BullMQ queue"
              status={summary.queue.health}
              detail={
                summary.queue.counts
                  ? `${summary.queue.counts.waiting} waiting · ${summary.queue.counts.active} active · ${summary.queue.counts.delayed} delayed`
                  : "Queue counts unavailable"
              }
            />
            <HealthLine
              label="Elasticsearch"
              status={summary.elasticsearch.status}
              detail={
                summary.elasticsearch.clusterStatus
                  ? `Cluster ${summary.elasticsearch.clusterStatus}`
                  : "Search service status"
              }
            />
            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4 text-xs text-slate-500">
              <span>Queue counts are separate from email status totals.</span>
              <Link
                aria-label="Open queue settings"
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                to="/settings"
              >
                <Settings2 aria-hidden="true" className="size-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function HealthLine({
  label,
  status,
  detail,
}: {
  label: string;
  status: "healthy" | "unavailable";
  detail: string;
}) {
  const healthy = status === "healthy";
  return (
    <div className="mt-4 flex items-start justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-slate-700">{label}</p>
        <p className="mt-1 text-xs text-slate-500">{detail}</p>
      </div>
      <span
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
          healthy
            ? "bg-emerald-50 text-emerald-700"
            : "bg-rose-50 text-rose-700"
        }`}
      >
        <span className={`size-1.5 rounded-full ${healthy ? "bg-emerald-500" : "bg-rose-500"}`} />
        {healthy ? "Healthy" : "Unavailable"}
      </span>
    </div>
  );
}

function UsersIcon() {
  return (
    <span className="grid size-9 place-items-center rounded-xl bg-teal-50 text-teal-700">
      <UsersRound aria-hidden="true" className="size-4" />
    </span>
  );
}
