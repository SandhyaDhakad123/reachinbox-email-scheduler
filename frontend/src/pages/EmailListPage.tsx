import { useCallback, useState } from "react";
import {
  ArrowDownUp,
  Eye,
  FilterX,
  Plus,
  RefreshCw,
} from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "../components/ui/Button";
import { DataTable, type DataTableColumn } from "../components/ui/DataTable";
import { EmptyState } from "../components/ui/EmptyState";
import { ErrorState } from "../components/ui/ErrorState";
import { Input } from "../components/ui/Input";
import { LoadingSkeleton } from "../components/ui/LoadingSkeleton";
import { Modal } from "../components/ui/Modal";
import { Pagination } from "../components/ui/Pagination";
import { SearchField } from "../components/ui/SearchField";
import { Select, type SelectOption } from "../components/ui/Select";
import { StatusBadge } from "../components/ui/StatusBadge";
import { useAsyncData } from "../hooks/useAsyncData";
import { searchEmailRecords } from "../services/emails.service";
import { getSenders } from "../services/senders.service";
import type {
  EmailRecord,
  EmailStatus,
  EmailView,
  SearchFilters,
  Sender,
} from "../types/api";
import { formatDateTime } from "../utils/format";

const pageSize = 5;

const statusLabels: Record<EmailStatus, string> = {
  SCHEDULED: "Scheduled",
  DEFERRED: "Deferred",
  PROCESSING: "Processing",
  SENT: "Sent",
  FAILED: "Failed",
  RECONCILIATION_REQUIRED: "Needs review",
  CANCELLED: "Cancelled",
};

const viewCopy: Record<
  EmailView,
  { title: string; description: string; dateLabel: string; emptyTitle: string }
> = {
  scheduled: {
    title: "Scheduled emails",
    description:
      "Review upcoming test messages, pacing, and jobs that need attention.",
    dateLabel: "Scheduled for",
    emptyTitle: "No scheduled emails yet",
  },
  sent: {
    title: "Sent emails",
    description:
      "A local preview of completed test deliveries and their message history.",
    dateLabel: "Sent at",
    emptyTitle: "No sent emails yet",
  },
  failed: {
    title: "Failed & needs review",
    description:
      "See definite simulated failures and ambiguous outcomes that need manual reconciliation.",
    dateLabel: "Last scheduled",
    emptyTitle: "Nothing needs attention",
  },
};

function dateOptions(view: EmailView): SelectOption[] {
  return view === "sent"
    ? [
        { value: "sentAt", label: "Sent date" },
        { value: "scheduledAt", label: "Scheduled date" },
        { value: "subject", label: "Subject" },
      ]
    : [
        { value: "scheduledAt", label: "Scheduled date" },
        { value: "subject", label: "Subject" },
      ];
}

function dateBound(value: string, endOfDay: boolean): string | undefined {
  if (!value) {
    return undefined;
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = endOfDay
    ? new Date(year!, month! - 1, day!, 23, 59, 59, 999)
    : new Date(year!, month! - 1, day!, 0, 0, 0, 0);
  return date.toISOString();
}

const viewStatuses: Record<EmailView, EmailStatus[]> = {
  scheduled: [
    "SCHEDULED",
    "DEFERRED",
    "PROCESSING",
    "RECONCILIATION_REQUIRED",
  ],
  sent: ["SENT"],
  failed: ["FAILED", "RECONCILIATION_REQUIRED"],
};

export function EmailListPage({ view }: { view: EmailView }) {
  const copy = viewCopy[view];
  const [query, setQuery] = useState("");
  const [senderFilter, setSenderFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<SearchFilters["sortBy"]>(
    view === "sent" ? "sentAt" : "scheduledAt",
  );
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(
    view === "sent" ? "desc" : "asc",
  );
  const [page, setPage] = useState(1);
  const [selectedEmail, setSelectedEmail] = useState<EmailRecord | null>(null);

  const loader = useCallback(
    async (signal: AbortSignal) => {
      const normalizedQuery = query.trim();
      const searchFilters: SearchFilters = {
        statuses: statusFilter
          ? [statusFilter as EmailStatus]
          : viewStatuses[view],
        ...(normalizedQuery
          ? /^[^\s@]+@example\.com$/i.test(normalizedQuery)
            ? { recipientEmail: normalizedQuery }
            : { subject: normalizedQuery }
          : {}),
        ...(senderFilter ? { senderId: senderFilter } : {}),
        ...(dateBound(fromDate, false)
          ? { scheduledFrom: dateBound(fromDate, false) }
          : {}),
        ...(dateBound(toDate, true)
          ? { scheduledTo: dateBound(toDate, true) }
          : {}),
        page,
        pageSize,
        sortBy,
        sortOrder,
      };
      const [emailPage, senders] = await Promise.all([
        searchEmailRecords(searchFilters, { signal }),
        getSenders({ signal }),
      ]);
      return { emailPage, senders };
    },
    [
      fromDate,
      page,
      query,
      senderFilter,
      sortBy,
      sortOrder,
      statusFilter,
      toDate,
      view,
    ],
  );
  const { data, loading, error, reload } = useAsyncData(loader);
  const emails = data?.emailPage.items ?? [];
  const total = data?.emailPage.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const senderOptions: SelectOption[] = [
    { value: "", label: "All senders" },
    ...(data?.senders ?? []).map((sender: Sender) => ({
      value: sender.id,
      label: sender.displayName,
    })),
  ];
  const statusOptions = viewStatuses[view].map((status) => ({
    value: status,
    label: statusLabels[status],
  }));

  const updateFilter = (update: () => void) => {
    update();
    setPage(1);
    reload();
  };

  const columns: DataTableColumn<EmailRecord>[] = [
    {
      key: "recipient",
      header: "Recipient",
      render: (email) => (
        <div className="min-w-[150px]">
          <p className="font-semibold text-slate-800">{email.recipientEmail}</p>
          <p className="mt-1 text-xs text-slate-400">{email.id}</p>
        </div>
      ),
    },
    {
      key: "subject",
      header: "Subject",
      render: (email) => (
        <div className="max-w-[240px]">
          <p className="truncate font-semibold text-slate-800">{email.subject}</p>
          <p className="mt-1 truncate text-xs text-slate-400">
            {email.body.split("\n")[0]}
          </p>
        </div>
      ),
    },
    {
      key: "sender",
      header: "Sender",
      render: (email) => (
        <div className="min-w-[150px]">
          <p className="font-medium text-slate-700">{email.senderName}</p>
          <p className="mt-1 text-xs text-slate-400">{email.senderEmail}</p>
        </div>
      ),
    },
    {
      key: "date",
      header: copy.dateLabel,
      render: (email) => (
        <span className="whitespace-nowrap text-slate-600">
          {formatDateTime(view === "sent" ? email.sentAt : email.scheduledAt)}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (email) => <StatusBadge status={email.status} />,
    },
    {
      key: "action",
      header: "Details",
      className: "text-right",
      render: (email) => (
        <Button
          aria-label={`View ${email.subject}`}
          className="min-h-9 px-3"
          icon={<Eye aria-hidden="true" className="size-4" />}
          onClick={() => setSelectedEmail(email)}
          variant="ghost"
        >
          View
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-semibold text-teal-700">EMAIL ACTIVITY</p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
            {copy.title}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
            {copy.description}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            aria-label="Refresh email list"
            className="min-h-10 px-3"
            disabled={loading}
            icon={<RefreshCw aria-hidden="true" className="size-4" />}
            onClick={reload}
            variant="secondary"
          >
            Refresh
          </Button>
          {view === "scheduled" && (
            <Link className="inline-flex" to="/compose">
              <Button icon={<Plus aria-hidden="true" className="size-4" />}>
                Compose test email
              </Button>
            </Link>
          )}
        </div>
      </div>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 lg:flex-row">
          <SearchField
            onChange={(value) => updateFilter(() => setQuery(value))}
            value={query}
          />
          <div className="grid gap-3 sm:grid-cols-2 lg:flex">
            <Select
              aria-label="Filter by sender"
              label="Sender"
              onChange={(event) =>
                updateFilter(() => setSenderFilter(event.target.value))
              }
              options={senderOptions}
              value={senderFilter}
            />
            <Select
              aria-label="Filter by status"
              label="Status"
              onChange={(event) =>
                updateFilter(() => setStatusFilter(event.target.value))
              }
              options={statusOptions}
              value={statusFilter}
            />
            <Select
              aria-label="Sort by"
              label="Sort by"
              onChange={(event) =>
                updateFilter(() =>
                  setSortBy(event.target.value as SearchFilters["sortBy"]),
                )
              }
              options={dateOptions(view)}
              value={sortBy}
            />
          </div>
        </div>

        <details className="border-b border-slate-100 px-4 py-3">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-slate-600">
            <ArrowDownUp aria-hidden="true" className="size-4" />
            Date range and sort order
          </summary>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Input
              label="Scheduled from"
              onChange={(event) =>
                updateFilter(() => setFromDate(event.target.value))
              }
              type="date"
              value={fromDate}
            />
            <Input
              label="Scheduled through"
              onChange={(event) =>
                updateFilter(() => setToDate(event.target.value))
              }
              type="date"
              value={toDate}
            />
            <Select
              label="Sort order"
              onChange={(event) =>
                updateFilter(() =>
                  setSortOrder(event.target.value as "asc" | "desc"),
                )
              }
              options={[
                { value: "asc", label: "Oldest first" },
                { value: "desc", label: "Newest first" },
              ]}
              value={sortOrder}
            />
          </div>
        </details>

        {loading ? (
          <div className="p-5">
            <LoadingSkeleton label="Loading email activity" rows={5} />
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : emails.length === 0 ? (
          <EmptyState
            action={
              view === "scheduled" ? (
                <Link to="/compose">
                  <Button>Schedule a test email</Button>
                </Link>
              ) : undefined
            }
            description={
              query || senderFilter || statusFilter || fromDate || toDate
                ? "No emails match the current filters. Clear a filter or try a different search."
                : "This view will fill with fictional test activity when you create a preview campaign."
            }
            title={
              total === 0 &&
              (query || senderFilter || statusFilter || fromDate || toDate)
                ? "No matching emails"
                : copy.emptyTitle
            }
          />
        ) : (
          <>
            <div className="flex items-center justify-between px-5 py-3 text-xs text-slate-500">
              <span>
                Showing {(page - 1) * pageSize + 1}–
                {Math.min(page * pageSize, total)} of {total} emails
              </span>
              {(query || senderFilter || statusFilter || fromDate || toDate) && (
                <button
                  className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-900"
                  onClick={() => {
                    setQuery("");
                    setSenderFilter("");
                    setStatusFilter("");
                    setFromDate("");
                    setToDate("");
                    setPage(1);
                    reload();
                  }}
                  type="button"
                >
                  <FilterX aria-hidden="true" className="size-3.5" />
                  Clear filters
                </button>
              )}
            </div>
            <DataTable
              columns={columns}
              getRowKey={(email) => email.id}
              label={`${copy.title} table`}
              rows={emails}
            />
            <Pagination
              onPageChange={(nextPage) => {
                setPage(nextPage);
                reload();
              }}
              page={Math.min(page, pageCount)}
              pageCount={pageCount}
            />
          </>
        )}
      </section>

      <Modal
        description="Fictional test data only. This preview does not trigger a send."
        onClose={() => setSelectedEmail(null)}
        open={selectedEmail !== null}
        title="Email preview"
      >
        {selectedEmail && (
          <div className="space-y-4">
            <div className="grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
              <p>
                <span className="block text-xs font-semibold uppercase text-slate-400">
                  Recipient
                </span>
                <span className="mt-1 block font-medium text-slate-800">
                  {selectedEmail.recipientEmail}
                </span>
              </p>
              <p>
                <span className="block text-xs font-semibold uppercase text-slate-400">
                  Sender
                </span>
                <span className="mt-1 block font-medium text-slate-800">
                  {selectedEmail.senderName}
                </span>
              </p>
              <p className="sm:col-span-2">
                <span className="block text-xs font-semibold uppercase text-slate-400">
                  Subject
                </span>
                <span className="mt-1 block font-medium text-slate-800">
                  {selectedEmail.subject}
                </span>
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-4">
              <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700">
                {selectedEmail.body}
              </p>
            </div>
            <p className="text-xs text-slate-500">
              {view === "sent" && selectedEmail.sentAt
                ? `Sent ${formatDateTime(selectedEmail.sentAt)}`
                : `Scheduled ${formatDateTime(selectedEmail.scheduledAt)}`}
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
