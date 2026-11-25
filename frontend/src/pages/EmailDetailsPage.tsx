import { useCallback, useState } from "react";
import {
  Archive,
  ArrowLeft,
  Clock3,
  Paperclip,
  Star,
  Trash2,
} from "lucide-react";
import { Link, useLocation, useParams } from "react-router-dom";
import { EmailStatusIndicator } from "../components/ui/EmailStatusIndicator";
import { ErrorState } from "../components/ui/ErrorState";
import { LoadingSkeleton } from "../components/ui/LoadingSkeleton";
import { useAsyncData } from "../hooks/useAsyncData";
import { getEmailRecordById } from "../services/emails.service";
import { useAuth } from "../context/useAuth";
import { formatDateTime } from "../utils/format";
import type { EmailRecord } from "../types/api";

function listPath(email: EmailRecord, previousPath: string | undefined): string {
  if (previousPath === "/sent" || previousPath === "/scheduled" || previousPath === "/failed") {
    return previousPath;
  }
  return email.status === "SENT" ? "/sent" : "/scheduled";
}

export function EmailDetailsPage() {
  const { user } = useAuth();
  const { emailJobId } = useParams();
  const location = useLocation();
  const [starred, setStarred] = useState(false);
  const loadEmail = useCallback(
    (signal: AbortSignal) => {
      if (!emailJobId) {
        throw new Error("An email job ID is required.");
      }
      return getEmailRecordById(emailJobId, { signal }, Boolean(user));
    },
    [emailJobId, user],
  );
  const { data: email, loading, error, reload } = useAsyncData(loadEmail);
  const previousPath = (location.state as { from?: string } | null)?.from;

  if (loading) {
    return <LoadingSkeleton label="Loading email details" rows={4} />;
  }
  if (error) {
    return <ErrorState message={error} onRetry={reload} />;
  }
  if (!email) {
    return <ErrorState message="Email job was not found." onRetry={reload} />;
  }

  const isSent = email.status === "SENT";
  const timestampLabel = isSent ? "Sent" : "Scheduled";
  const timestamp = isSent ? email.sentAt : email.scheduledAt;

  return (
    <article className="details-page mx-auto w-full max-w-[1000px] px-4 sm:px-7">
      <div className="details-header flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            aria-label={`Back to ${isSent ? "Sent" : "Scheduled"}`}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#078841]"
            to={listPath(email, previousPath)}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
          </Link>
          <h1 className="min-w-0 break-words text-[18px] font-medium leading-6 text-slate-900">
            {email.subject}
          </h1>
        </div>
        <div aria-label="Email actions" className="flex items-center gap-1">
          <button
            aria-label={starred ? "Remove local-only star" : "Add local-only star"}
            aria-pressed={starred}
            className="grid size-9 place-items-center rounded-lg text-slate-500 hover:bg-amber-50 hover:text-amber-600"
            onClick={() => setStarred((current) => !current)}
            title="Star state is stored in this page only"
            type="button"
          >
            <Star
              aria-hidden="true"
              className={`size-4 ${starred ? "fill-current" : ""}`}
            />
          </button>
          <button
            aria-label="Archive unavailable"
            className="grid size-9 place-items-center rounded-lg text-slate-300"
            disabled
            title="Archive is not supported"
            type="button"
          >
            <Archive aria-hidden="true" className="size-4" />
          </button>
          <button
            aria-label="Delete unavailable"
            className="grid size-9 place-items-center rounded-lg text-slate-300"
            disabled
            title="Delete is not supported"
            type="button"
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="grid size-10 shrink-0 place-items-center rounded-full bg-[#eff9f1] text-sm font-bold text-[#078841]"
          >
            {email.senderName.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-800">
              {email.senderName}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              To: {email.recipientEmail}
            </p>
            <p className="text-[11px] text-slate-400">
              Sender address hidden for test-sender privacy
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <EmailStatusIndicator email={email} />
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <Clock3 aria-hidden="true" className="size-3.5" />
            {timestampLabel}: {formatDateTime(timestamp)}
          </span>
        </div>
      </div>

      <div className="mt-7 border-t border-slate-100 pt-6">
        <p className="whitespace-pre-wrap break-words text-sm leading-7 text-slate-700">
          {email.body}
        </p>
      </div>

      <section
        aria-label="Attachments"
        className="mt-8 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4"
      >
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white text-slate-500">
            <Paperclip aria-hidden="true" className="size-4" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-slate-700">
              Attachments are not supported
            </h3>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Local compose previews are not uploaded or stored with scheduled
              email records.
            </p>
          </div>
        </div>
      </section>
    </article>
  );
}
