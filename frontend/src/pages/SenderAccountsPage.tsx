import { useCallback, useState } from "react";
import {
  CheckCircle2,
  Clock3,
  KeyRound,
  Mail,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import { EmptyState } from "../components/ui/EmptyState";
import { Button } from "../components/ui/Button";
import { ErrorState } from "../components/ui/ErrorState";
import { LoadingSkeleton } from "../components/ui/LoadingSkeleton";
import { useAsyncData } from "../hooks/useAsyncData";
import { createSimulatedSender, getSenders } from "../services/senders.service";
import { isMockModeEnabled } from "../utils/mode";
import { useAuth } from "../context/useAuth";
import { useToast } from "../context/useToast";

export function SenderAccountsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [creating, setCreating] = useState(false);
  const loadSenders = useCallback(
    (signal: AbortSignal) => getSenders({ signal }, Boolean(user)),
    [user],
  );
  const { data: senders, loading, error, reload } = useAsyncData(loadSenders);
  const createSender = async () => {
    setCreating(true);
    try {
      await createSimulatedSender();
      await reload();
      showToast("Your simulated sender is ready.");
    } catch (cause) {
      showToast(
        cause instanceof Error ? cause.message : "Could not create a sender.",
        "error",
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-semibold text-teal-700">SENDER MANAGEMENT</p>
        <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
          Sender accounts
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
          Review the available local test senders. Credential values are never
          displayed in this interface.
        </p>
        {user && !isMockModeEnabled && (
          <Button
            className="mt-4"
            disabled={creating}
            onClick={() => void createSender()}
          >
            {creating ? "Creating sender…" : "Add simulated sender"}
          </Button>
        )}
      </div>

      <div className="rounded-2xl border border-teal-100 bg-teal-50 p-4 text-sm leading-6 text-teal-900">
        <div className="flex items-start gap-3">
          <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <p>
            <strong>Test-only senders.</strong> The cards show non-sensitive
            sender metadata. SMTP usernames, passwords, and secret references
            are intentionally omitted.
          </p>
        </div>
      </div>

      {loading ? (
        <LoadingSkeleton label="Loading sender accounts" rows={3} />
      ) : error ? (
        <section className="rounded-2xl border border-slate-200 bg-white">
          <ErrorState message={error} onRetry={reload} />
        </section>
      ) : senders?.length ? (
        <section aria-label="Sender accounts" className="grid gap-4 xl:grid-cols-2">
          {senders.map((sender, index) => (
            <article
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              key={sender.id}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-slate-100 text-slate-600">
                    <Mail aria-hidden="true" className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="truncate font-bold text-slate-900">
                      {sender.displayName}
                    </h3>
                    <p className="mt-1 truncate text-xs text-slate-500">
                      Sender address hidden for test-sender privacy
                    </p>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">
                  <CheckCircle2 aria-hidden="true" className="size-3.5" />
                  Available
                </span>
              </div>

              <div className="mt-5 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-8 place-items-center rounded-lg bg-teal-50 text-teal-700">
                    <UsersRound aria-hidden="true" className="size-4" />
                  </span>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      Hourly limit
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-700">
                      {sender.hourlyLimit} test emails
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="grid size-8 place-items-center rounded-lg bg-amber-50 text-amber-700">
                    <Clock3 aria-hidden="true" className="size-4" />
                  </span>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      Minimum delay
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-700">
                      {sender.minimumDelaySeconds}s between messages
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                  <KeyRound aria-hidden="true" className="size-3.5" />
                  Credentials protected
                </span>
                {isMockModeEnabled && (
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    Demo sender {index + 1}
                  </span>
                )}
              </div>
            </article>
          ))}
        </section>
      ) : (
        <section className="rounded-2xl border border-slate-200 bg-white">
          <EmptyState
            description="No active local test senders are available."
            title="No sender accounts"
          />
        </section>
      )}
    </div>
  );
}
