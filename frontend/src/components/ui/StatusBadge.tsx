import type { EmailStatus } from "../../types/api";

const statusDetails: Record<EmailStatus, { label: string; className: string }> = {
  SCHEDULED: { label: "Scheduled", className: "bg-sky-50 text-sky-700 ring-sky-200" },
  DEFERRED: { label: "Deferred", className: "bg-amber-50 text-amber-700 ring-amber-200" },
  PROCESSING: { label: "Processing", className: "bg-violet-50 text-violet-700 ring-violet-200" },
  SENT: { label: "Sent", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  FAILED: { label: "Failed", className: "bg-rose-50 text-rose-700 ring-rose-200" },
  RECONCILIATION_REQUIRED: {
    label: "Needs review",
    className: "bg-orange-50 text-orange-800 ring-orange-200",
  },
  CANCELLED: { label: "Cancelled", className: "bg-slate-100 text-slate-600 ring-slate-200" },
};

export function StatusBadge({ status }: { status: EmailStatus }) {
  const details = statusDetails[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${details.className}`}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {details.label}
    </span>
  );
}
