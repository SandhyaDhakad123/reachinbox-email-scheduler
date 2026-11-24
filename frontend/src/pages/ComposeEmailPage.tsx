import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowLeft, CalendarClock, ShieldCheck } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "../components/ui/Button";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { DateTimeInput } from "../components/ui/DateTimeInput";
import { ErrorState } from "../components/ui/ErrorState";
import { Input } from "../components/ui/Input";
import { LoadingSkeleton } from "../components/ui/LoadingSkeleton";
import { Select } from "../components/ui/Select";
import { useToast } from "../context/useToast";
import { useAsyncData } from "../hooks/useAsyncData";
import { getSenders } from "../services/senders.service";
import { scheduleEmails } from "../services/scheduling.service";
import {
  isLocalTestModeEnabled,
  isMockModeEnabled,
} from "../utils/mode";
import { toLocalDateTimeInput } from "../utils/format";
import type { ScheduleEmailInput } from "../types/api";

const MAX_RECIPIENTS = 5;
const MIN_DELAY_SECONDS = 10;

function splitRecipients(value: string): string[] {
  return [...new Set(value.split(/[\s,;]+/).map((item) => item.trim().toLowerCase()).filter(Boolean))];
}

const composeSchema = z
  .object({
    senderId: z.string().min(1, "Choose a sender."),
    recipientsText: z.string().min(1, "Add at least one recipient."),
    subject: z.string().trim().min(1, "Enter a subject.").max(200, "Subject must be 200 characters or fewer."),
    body: z.string().trim().min(1, "Write a message body.").max(10_000, "Body must be 10,000 characters or fewer."),
    scheduledAt: z.string().min(1, "Choose a scheduled date and time."),
    delayBetweenEmailsSeconds: z.number().int().min(MIN_DELAY_SECONDS).max(3600),
    hourlyLimit: z.number().int().min(1).max(10),
  })
  .superRefine((values, context) => {
    const rawRecipients = values.recipientsText
      .split(/[\s,;]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const recipients = splitRecipients(values.recipientsText);

    if (rawRecipients.length === 0) {
      context.addIssue({
        code: "custom",
        message: "Add at least one recipient.",
        path: ["recipientsText"],
      });
    } else if (rawRecipients.length > MAX_RECIPIENTS) {
      context.addIssue({
        code: "custom",
        message: `A test batch can include at most ${MAX_RECIPIENTS} recipients.`,
        path: ["recipientsText"],
      });
    }
    if (recipients.length !== rawRecipients.length) {
      context.addIssue({
        code: "custom",
        message: "Remove duplicate recipient addresses.",
        path: ["recipientsText"],
      });
    }
    for (const recipient of rawRecipients) {
      if (!/^[^\s@]+@example\.com$/i.test(recipient)) {
        context.addIssue({
          code: "custom",
          message: "Use fictional addresses at example.com only.",
          path: ["recipientsText"],
        });
        break;
      }
    }

    const start = new Date(values.scheduledAt).getTime();
    if (
      Number.isNaN(start) ||
      start < Date.now() + MIN_DELAY_SECONDS * 1000
    ) {
      context.addIssue({
        code: "custom",
        message: "Schedule at least 10 seconds in the future.",
        path: ["scheduledAt"],
      });
    }
  });

type ComposeFormValues = z.infer<typeof composeSchema>;

export function ComposeEmailPage() {
  const loadSenders = useCallback(
    (signal: AbortSignal) => getSenders({ signal }),
    [],
  );
  const { data: senders, loading, error, reload } = useAsyncData(loadSenders);
  const [confirmation, setConfirmation] = useState<ComposeFormValues | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const idempotencyKeyRef = useRef<string | null>(null);
  const navigate = useNavigate();
  const { showToast } = useToast();
  const minimumDateTime = useMemo(
    () => toLocalDateTimeInput(new Date(Date.now() + MIN_DELAY_SECONDS * 1000)),
    [],
  );

  const {
    register,
    handleSubmit,
    control,
    setValue,
    setError,
    watch,
    formState: { errors },
  } = useForm<ComposeFormValues>({
    resolver: zodResolver(composeSchema),
    defaultValues: {
      senderId: "",
      recipientsText: "",
      subject: "",
      body: "",
      scheduledAt: toLocalDateTimeInput(new Date(Date.now() + 15 * 60_000)),
      delayBetweenEmailsSeconds: MIN_DELAY_SECONDS,
      hourlyLimit: 1,
    },
  });

  const selectedSenderId = watch("senderId");
  const selectedSender = senders?.find((sender) => sender.id === selectedSenderId);

  useEffect(() => {
    if (senders?.[0] && !selectedSenderId) {
      setValue("senderId", senders[0].id);
      setValue("hourlyLimit", Math.min(1, senders[0].hourlyLimit));
    }
  }, [selectedSenderId, senders, setValue]);

  const submitForConfirmation = (values: ComposeFormValues) => {
    if (
      selectedSender &&
      values.delayBetweenEmailsSeconds <
        Math.max(MIN_DELAY_SECONDS, selectedSender.minimumDelaySeconds)
    ) {
      setError("delayBetweenEmailsSeconds", {
        type: "validate",
        message: `This sender requires at least ${Math.max(
          MIN_DELAY_SECONDS,
          selectedSender.minimumDelaySeconds,
        )} seconds between emails.`,
      });
      return;
    }
    if (selectedSender && values.hourlyLimit > selectedSender.hourlyLimit) {
      setError("hourlyLimit", {
        type: "validate",
        message: `This sender is limited to ${selectedSender.hourlyLimit} emails per hour.`,
      });
      return;
    }
    idempotencyKeyRef.current = `frontend-${crypto.randomUUID()}`;
    setConfirmation(values);
  };

  const confirmSchedule = async () => {
    if (!confirmation || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    const recipients = splitRecipients(confirmation.recipientsText);
    const input: ScheduleEmailInput = {
      senderId: confirmation.senderId,
      subject: confirmation.subject.trim(),
      body: confirmation.body.trim(),
      recipients,
      startAt: new Date(confirmation.scheduledAt).toISOString(),
      delayBetweenEmailsSeconds: confirmation.delayBetweenEmailsSeconds,
      hourlyLimit: confirmation.hourlyLimit,
      idempotencyKey:
        idempotencyKeyRef.current ?? `frontend-${crypto.randomUUID()}`,
    };

    try {
      const result = await scheduleEmails(input);
      setConfirmation(null);
      idempotencyKeyRef.current = null;
      showToast(
        `${result.scheduledJobs} fictional test email${result.scheduledJobs === 1 ? "" : "s"} accepted by the local scheduler.`,
      );
      navigate("/scheduled");
    } catch (cause) {
      showToast(
        cause instanceof Error ? cause.message : "Could not preview this schedule.",
        "error",
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (loading) {
    return <LoadingSkeleton label="Loading sender options" rows={4} />;
  }
  if (error) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white">
        <ErrorState message={error} onRetry={reload} />
      </section>
    );
  }

  const scheduleAllowed =
    (isMockModeEnabled || isLocalTestModeEnabled) && Boolean(senders?.length);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <Link
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-teal-700"
          to="/scheduled"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to scheduled emails
        </Link>
        <p className="mt-5 text-sm font-semibold text-teal-700">NEW CAMPAIGN</p>
        <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
          Compose a test email
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          Build a fictional test campaign within the local scheduler's safety
          limits.
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
        <p>
          <strong>{isMockModeEnabled ? "Preview only." : "Local API only."}</strong>{" "}
          {isMockModeEnabled
            ? "This form stores in-memory preview data and never calls the backend or SMTP."
            : "This form calls only the loopback-restricted development scheduler. Delivery is controlled by the local worker; the UI never connects to SMTP."}{" "}
          Use fictional{" "}
          <code className="font-semibold">example.com</code> recipients only.
        </p>
      </div>

      {!scheduleAllowed && (
        <div
          className="rounded-2xl border border-slate-200 bg-white p-4 text-sm leading-6 text-slate-600"
          role="status"
        >
          Scheduling is disabled. Enable an explicit local mock or local test
          mode to use the development-only scheduler.
        </div>
      )}

      {senders?.length === 0 ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          Add an active local test sender before composing a schedule.
        </section>
      ) : (
        <form
          className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]"
          noValidate
          onSubmit={handleSubmit(submitForConfirmation)}
        >
          <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="grid gap-5 sm:grid-cols-2">
              <Controller
                control={control}
                name="senderId"
                render={({ field }) => (
                  <Select
                    label="Sender account"
                    onChange={(event) => {
                      field.onChange(event);
                      const sender = senders?.find(
                        (candidate) => candidate.id === event.target.value,
                      );
                      if (sender) {
                        setValue("hourlyLimit", Math.min(1, sender.hourlyLimit));
                      }
                    }}
                    options={(senders ?? []).map((sender) => ({
                      value: sender.id,
                      label: `${sender.displayName} · ${sender.emailAddress}`,
                    }))}
                    value={field.value}
                  />
                )}
              />
              <Input
                error={errors.subject?.message}
                label="Subject"
                maxLength={200}
                placeholder="A short, clear subject"
                {...register("subject")}
              />
            </div>

            <div className="grid gap-1.5">
              <label
                className="text-sm font-semibold text-slate-700"
                htmlFor="recipientsText"
              >
                Recipients
              </label>
              <textarea
                aria-describedby="recipients-hint recipients-error"
                aria-invalid={Boolean(errors.recipientsText)}
                className={`min-h-28 w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm shadow-sm placeholder:text-slate-400 focus:border-teal-600 focus:outline-none ${
                  errors.recipientsText ? "border-rose-400" : ""
                }`}
                id="recipientsText"
                placeholder={"alex@example.com\njamie@example.com"}
                {...register("recipientsText")}
              />
              <p className="text-xs text-slate-500" id="recipients-hint">
                Separate addresses with commas or new lines. Up to 5 unique
                recipients per preview batch.
              </p>
              {errors.recipientsText?.message && (
                <p className="text-xs font-medium text-rose-700" id="recipients-error" role="alert">
                  {errors.recipientsText.message}
                </p>
              )}
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <Controller
                control={control}
                name="scheduledAt"
                render={({ field }) => (
                  <DateTimeInput
                    error={errors.scheduledAt?.message}
                    label="Schedule date and time"
                    min={minimumDateTime}
                    onChange={field.onChange}
                    value={field.value}
                  />
                )}
              />
              <Input
                error={errors.delayBetweenEmailsSeconds?.message}
                label="Delay between emails (seconds)"
                max={3600}
                min={MIN_DELAY_SECONDS}
                type="number"
                {...register("delayBetweenEmailsSeconds", { valueAsNumber: true })}
              />
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <Input
                error={errors.hourlyLimit?.message}
                hint={
                  selectedSender
                    ? `Sender limit: ${selectedSender.hourlyLimit} emails per hour`
                    : undefined
                }
                label="Hourly test limit"
                max={selectedSender?.hourlyLimit ?? 10}
                min={1}
                type="number"
                {...register("hourlyLimit", { valueAsNumber: true })}
              />
              <div className="flex items-end rounded-xl bg-slate-50 p-3.5 text-xs leading-5 text-slate-500">
                <span className="flex gap-2">
                  <CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-teal-700" />
                  Timestamps display in your local timezone and are converted to
                  UTC for the preview.
                </span>
              </div>
            </div>

            <div className="grid gap-1.5">
              <label className="text-sm font-semibold text-slate-700" htmlFor="body">
                Email body
              </label>
              <textarea
                aria-describedby="body-hint body-error"
                aria-invalid={Boolean(errors.body)}
                className={`min-h-48 w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm leading-6 shadow-sm placeholder:text-slate-400 focus:border-teal-600 focus:outline-none ${
                  errors.body ? "border-rose-400" : ""
                }`}
                id="body"
                maxLength={10_000}
                placeholder="Write fictional preview content…"
                {...register("body")}
              />
              <p className="text-xs text-slate-500" id="body-hint">
                Test content only. Maximum 10,000 characters.
              </p>
              {errors.body?.message && (
                <p className="text-xs font-medium text-rose-700" id="body-error" role="alert">
                  {errors.body.message}
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse justify-end gap-2 border-t border-slate-100 pt-5 sm:flex-row">
              <Link className="inline-flex" to="/scheduled">
                <Button type="button" variant="secondary">
                  Cancel
                </Button>
              </Link>
              <Button disabled={!scheduleAllowed || submitting} type="submit">
                Review test schedule
              </Button>
            </div>
          </section>

          <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="font-bold text-slate-900">Safety checklist</h3>
            <ul className="mt-4 grid gap-3 text-sm leading-5 text-slate-600">
              <SafetyItem text="Only @example.com recipients" />
              <SafetyItem text="Maximum 5 unique recipients" />
              <SafetyItem text="At least 10 seconds between sends" />
              <SafetyItem
                text={
                  isMockModeEnabled
                    ? "No SMTP or backend scheduling calls"
                    : "Only the loopback-restricted backend test route"
                }
              />
              <SafetyItem text="Ambiguous outcomes are never auto-retried" />
            </ul>
            <p className="mt-5 rounded-xl bg-teal-50 p-3 text-xs leading-5 text-teal-900">
              {isMockModeEnabled
                ? "This form updates only in-memory demo data. Reloading clears preview schedules."
                : "This form creates durable local test records. The backend enforces the batch limit, delay, idempotency, and fictional-recipient rules."}
            </p>
          </aside>
        </form>
      )}

      <ConfirmDialog
        confirmLabel={submitting ? "Scheduling…" : "Schedule test emails"}
        confirmDisabled={submitting}
        message={
          confirmation
            ? isMockModeEnabled
              ? `Add ${splitRecipients(confirmation.recipientsText).length} fictional message(s) to this browser preview? No backend job or email will be created.`
              : `Create ${splitRecipients(confirmation.recipientsText).length} fictional test job(s) through the local backend? The local worker controls delivery; only example.com recipients are accepted.`
            : ""
        }
        onCancel={() => {
          setConfirmation(null);
          idempotencyKeyRef.current = null;
        }}
        onConfirm={() => void confirmSchedule()}
        open={confirmation !== null}
        title="Confirm preview schedule"
      />
    </div>
  );
}

function SafetyItem({ text }: { text: string }) {
  return (
    <li className="flex items-start gap-2">
      <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-emerald-600" />
      <span>{text}</span>
    </li>
  );
}
