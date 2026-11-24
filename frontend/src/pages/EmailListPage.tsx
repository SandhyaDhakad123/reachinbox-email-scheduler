import { useCallback, useState } from "react";
import {
  Filter,
  FilterX,
  RefreshCw,
  Star,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "../components/ui/Button";
import { EmailStatusIndicator } from "../components/ui/EmailStatusIndicator";
import { EmptyState } from "../components/ui/EmptyState";
import { ErrorState } from "../components/ui/ErrorState";
import { Input } from "../components/ui/Input";
import { LoadingSkeleton } from "../components/ui/LoadingSkeleton";
import { Pagination } from "../components/ui/Pagination";
import { SearchField } from "../components/ui/SearchField";
import { Select, type SelectOption } from "../components/ui/Select";
import { useAsyncData } from "../hooks/useAsyncData";
import { searchEmailRecords } from "../services/emails.service";
import { getSenders } from "../services/senders.service";
import { EMAIL_DATA_CHANGED_EVENT } from "../utils/events";
import type {
  EmailRecord,
  EmailStatus,
  EmailView,
  SearchFilters,
  Sender,
} from "../types/api";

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
  { title: string; description: string; emptyTitle: string }
> = {
  scheduled: {
    title: "Scheduled",
    description: "Upcoming test emails and their planned send times.",
    emptyTitle: "No scheduled emails",
  },
  sent: {
    title: "Sent",
    description: "Completed test deliveries from the local scheduler.",
    emptyTitle: "No sent emails",
  },
  failed: {
    title: "Failed & needs review",
    description: "Definite test failures and outcomes that need manual review.",
    emptyTitle: "Nothing needs attention",
  },
};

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

function EmailRow({
  email,
  path,
  starred,
  onToggleStar,
}: {
  email: EmailRecord;
  path: string;
  starred: boolean;
  onToggleStar: (emailId: string) => void;
}) {
  const bodyPreview = email.body.replace(/\s+/g, " ").trim();
  return (
    <article className="email-row">
      <Link
        aria-label={`Open email: ${email.subject}`}
        className="email-row-main rounded-md"
        state={{ from: path }}
        to={`/emails/${encodeURIComponent(email.id)}`}
      >
        <span className="email-row-recipient">
          <span className="mr-1 text-slate-400">To:</span>
          <span>{email.recipientEmail}</span>
        </span>
        <EmailStatusIndicator email={email} />
        <span className="email-row-content">
          <span className="email-row-subject">{email.subject}</span>
          <span className="email-row-preview">
            {bodyPreview ? ` — ${bodyPreview}` : ""}
          </span>
        </span>
      </Link>
      <button
        aria-label={`Toggle local-only star for ${email.subject}`}
        aria-pressed={starred}
        className="email-star"
        onClick={() => onToggleStar(email.id)}
        title="Star state is stored in this page only"
        type="button"
      >
        <Star
          aria-hidden="true"
          className={`size-4 ${starred ? "fill-current" : ""}`}
        />
      </button>
    </article>
  );
}

export function EmailListPage({ view }: { view: EmailView }) {
  const copy = viewCopy[view];
  const location = useLocation();
  const [query, setQuery] = useState("");
  const [senderFilter, setSenderFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<EmailStatus | "">("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<SearchFilters["sortBy"]>(
    view === "sent" ? "sentAt" : "scheduledAt",
  );
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(
    view === "sent" ? "desc" : "asc",
  );
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [starredIds, setStarredIds] = useState<Set<string>>(() => new Set());

  const loader = useCallback(
    async (signal: AbortSignal) => {
      if (fromDate && toDate && fromDate > toDate) {
        throw new Error("The end date must be on or after the start date.");
      }
      const normalizedQuery = query.trim();
      const searchFilters: SearchFilters = {
        statuses: statusFilter ? [statusFilter] : viewStatuses[view],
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
  const statusOptions: SelectOption[] = [
    { value: "", label: "All statuses" },
    ...viewStatuses[view].map((status) => ({
      value: status,
      label: statusLabels[status],
    })),
  ];
  const hasFilters = Boolean(
    query || senderFilter || statusFilter || fromDate || toDate,
  );

  const resetFilters = () => {
    setQuery("");
    setSenderFilter("");
    setStatusFilter("");
    setFromDate("");
    setToDate("");
    setSortBy(view === "sent" ? "sentAt" : "scheduledAt");
    setSortOrder(view === "sent" ? "desc" : "asc");
    setPage(1);
  };

  const toggleStar = (emailId: string) => {
    setStarredIds((current) => {
      const next = new Set(current);
      if (next.has(emailId)) {
        next.delete(emailId);
      } else {
        next.add(emailId);
      }
      return next;
    });
  };

  const refresh = () => {
    reload();
    window.dispatchEvent(new Event(EMAIL_DATA_CHANGED_EVENT));
  };

  return (
    <section aria-labelledby="email-list-title" className="min-w-0">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#08a84f]">
            Email activity
          </p>
          <h2
            className="mt-1 text-[22px] font-semibold tracking-tight text-slate-900"
            id="email-list-title"
          >
            {copy.title}
          </h2>
          <p className="mt-1 text-sm text-slate-500">{copy.description}</p>
        </div>
        {view === "scheduled" && (
          <Link className="inline-flex" to="/compose">
            <Button className="min-h-9 rounded-lg px-3" variant="outline">
              New email
            </Button>
          </Link>
        )}
      </div>

      <div className="email-toolbar mb-4">
        <SearchField
          onChange={(value) => {
            setQuery(value);
            setPage(1);
          }}
          placeholder="Search by subject or @example.com recipient"
          value={query}
        />
        <Button
          aria-expanded={filtersOpen}
          aria-label="Toggle email filters"
          className="min-h-10 shrink-0 rounded-lg px-3"
          icon={<Filter aria-hidden="true" className="size-4" />}
          onClick={() => setFiltersOpen((open) => !open)}
          variant="secondary"
        >
          <span className="hidden sm:inline">Filters</span>
        </Button>
        <Button
          aria-label="Refresh email list"
          className="min-h-10 shrink-0 rounded-lg px-3"
          disabled={loading}
          icon={<RefreshCw aria-hidden="true" className="size-4" />}
          onClick={refresh}
          variant="secondary"
        >
          <span className="hidden sm:inline">Refresh</span>
        </Button>
      </div>

      {filtersOpen && (
        <div className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-2 xl:grid-cols-5">
          <Select
            aria-label="Filter by sender"
            label="Sender"
            onChange={(event) => {
              setSenderFilter(event.target.value);
              setPage(1);
            }}
            options={senderOptions}
            value={senderFilter}
          />
          <Select
            aria-label="Filter by status"
            label="Status"
            onChange={(event) => {
              setStatusFilter(event.target.value as EmailStatus | "");
              setPage(1);
            }}
            options={statusOptions}
            value={statusFilter}
          />
          <Input
            label="Scheduled from"
            onChange={(event) => {
              setFromDate(event.target.value);
              setPage(1);
            }}
            type="date"
            value={fromDate}
          />
          <Input
            label="Scheduled through"
            onChange={(event) => {
              setToDate(event.target.value);
              setPage(1);
            }}
            type="date"
            value={toDate}
          />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
            <Select
              aria-label="Sort by"
              label="Sort by"
              onChange={(event) =>
                setSortBy(event.target.value as SearchFilters["sortBy"])
              }
              options={dateOptions(view)}
              value={sortBy}
            />
            <Select
              aria-label="Sort order"
              label="Sort order"
              onChange={(event) =>
                setSortOrder(event.target.value as "asc" | "desc")
              }
              options={[
                { value: "asc", label: "Oldest first" },
                { value: "desc", label: "Newest first" },
              ]}
              value={sortOrder}
            />
          </div>
        </div>
      )}

      {loading ? (
        <div className="py-2">
          <LoadingSkeleton label="Loading email activity" rows={5} />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={refresh} />
      ) : emails.length === 0 ? (
        <EmptyState
          action={
            view === "scheduled" ? (
              <Link to="/compose">
                <Button variant="outline">Schedule a test email</Button>
              </Link>
            ) : undefined
          }
          description={
            hasFilters
              ? "No emails match the current filters. Clear a filter or try a different search."
              : "Fictional test email activity will appear here when available."
          }
          title={hasFilters ? "No matching emails" : copy.emptyTitle}
        />
      ) : (
        <>
          <div className="mb-2 flex min-h-8 items-center justify-between gap-3 text-xs text-slate-500">
            <span aria-live="polite">
              Showing {(page - 1) * pageSize + 1}–
              {Math.min(page * pageSize, total)} of {total} emails
            </span>
            {hasFilters && (
              <button
                className="inline-flex items-center gap-1 font-semibold text-[#078841] hover:text-[#056d34]"
                onClick={resetFilters}
                type="button"
              >
                <FilterX aria-hidden="true" className="size-3.5" />
                Clear filters
              </button>
            )}
          </div>
          <div aria-label={`${copy.title} emails`} className="email-list">
            {emails.map((email) => (
              <EmailRow
                email={email}
                key={email.id}
                onToggleStar={toggleStar}
                path={location.pathname}
                starred={starredIds.has(email.id)}
              />
            ))}
          </div>
          <Pagination
            onPageChange={setPage}
            page={Math.min(page, pageCount)}
            pageCount={pageCount}
          />
        </>
      )}
    </section>
  );
}
