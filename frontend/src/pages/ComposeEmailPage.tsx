import { useCallback, useEffect, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlignLeft,
  ArrowLeft,
  Bold,
  Clock3,
  Italic,
  Link2,
  List,
  Paperclip,
  ShieldCheck,
  Underline,
  X,
} from "lucide-react";
import { z } from "zod";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "../components/ui/Button";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { ErrorState } from "../components/ui/ErrorState";
import { Input } from "../components/ui/Input";
import { LoadingSkeleton } from "../components/ui/LoadingSkeleton";
import { RecipientChipInput } from "../components/ui/RecipientChipInput";
import { Select } from "../components/ui/Select";
import { SendLaterPopover } from "../components/ui/SendLaterPopover";
import { useToast } from "../context/useToast";
import { useAuth } from "../context/useAuth";
import { useAsyncData } from "../hooks/useAsyncData";
import { getSenders } from "../services/senders.service";
import { scheduleEmails } from "../services/scheduling.service";
import {
  isLocalTestModeEnabled,
  isMockModeEnabled,
} from "../utils/mode";
import { formatDateTime, toLocalDateTimeInput } from "../utils/format";
import { EMAIL_DATA_CHANGED_EVENT } from "../utils/events";
import type { ScheduleEmailInput } from "../types/api";

const MAX_RECIPIENTS = 5;
const MIN_DELAY_SECONDS = 10;
const MAX_LIST_BYTES = 32 * 1024;
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
const ALLOWED_ATTACHMENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "application/pdf",
  "text/plain",
]);

function splitRecipients(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[\s,;]+/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

const composeSchema = z
  .object({
    senderId: z.string().min(1, "Choose a sender."),
    recipientsText: z.string().min(1, "Add at least one recipient."),
    subject: z
      .string()
      .trim()
      .min(1, "Enter a subject.")
      .max(200, "Subject must be 200 characters or fewer."),
    body: z
      .string()
      .trim()
      .min(1, "Write a message body.")
      .max(10_000, "Body must be 10,000 characters or fewer."),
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

interface LocalAttachment {
  id: string;
  name: string;
  size: number;
  previewUrl: string | null;
}

export function ComposeEmailPage() {
  const { user } = useAuth();
  const loadSenders = useCallback(
    (signal: AbortSignal) => getSenders({ signal }, Boolean(user)),
    [user],
  );
  const { data: senders, loading, error, reload } = useAsyncData(loadSenders);
  const [confirmation, setConfirmation] = useState<ComposeFormValues | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [schedulePopoverOpen, setSchedulePopoverOpen] = useState(false);
  const [recipientUploadError, setRecipientUploadError] = useState<string | null>(
    null,
  );
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<LocalAttachment[]>([]);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const listInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlsRef = useRef(new Map<string, string>());
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [initialScheduledAt] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 15 * 60_000)),
  );
  const [minimumDateTime] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + MIN_DELAY_SECONDS * 1000)),
  );

  const {
    register,
    handleSubmit,
    control,
    setValue,
    setError,
    clearErrors,
    getValues,
    formState: { errors },
  } = useForm<ComposeFormValues>({
    resolver: zodResolver(composeSchema),
    defaultValues: {
      senderId: "",
      recipientsText: "",
      subject: "",
      body: "",
      scheduledAt: initialScheduledAt,
      delayBetweenEmailsSeconds: MIN_DELAY_SECONDS,
      hourlyLimit: 1,
    },
  });

  const selectedSenderId = useWatch({ control, name: "senderId" });
  const selectedSchedule = useWatch({ control, name: "scheduledAt" });
  const selectedSender = senders?.find((sender) => sender.id === selectedSenderId);

  useEffect(() => {
    if (senders?.[0] && !selectedSenderId) {
      setValue("senderId", senders[0].id);
      setValue("hourlyLimit", Math.min(1, senders[0].hourlyLimit));
    }
  }, [selectedSenderId, senders, setValue]);

  useEffect(
    () => () => {
      for (const url of previewUrlsRef.current.values()) {
        URL.revokeObjectURL(url);
      }
      previewUrlsRef.current.clear();
    },
    [],
  );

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
    setIdempotencyKey(`frontend-${crypto.randomUUID()}`);
    setConfirmation(values);
  };

  const confirmSchedule = async () => {
    if (!confirmation || submitting) {
      return;
    }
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
      idempotencyKey: idempotencyKey ?? `frontend-${crypto.randomUUID()}`,
    };

    try {
      const result = await scheduleEmails(input, Boolean(user));
      setConfirmation(null);
      setIdempotencyKey(null);
      window.dispatchEvent(new Event(EMAIL_DATA_CHANGED_EVENT));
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
      setSubmitting(false);
    }
  };

  const validateScheduleSelection = () => {
    const scheduleTime = new Date(selectedSchedule).getTime();
    if (
      Number.isNaN(scheduleTime) ||
      scheduleTime < Date.now() + MIN_DELAY_SECONDS * 1000
    ) {
      setError("scheduledAt", {
        type: "validate",
        message: "Choose a time at least 10 seconds in the future.",
      });
      return;
    }
    clearErrors("scheduledAt");
    setSchedulePopoverOpen(false);
  };

  const importRecipientList = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    setRecipientUploadError(null);
    if (file.size > MAX_LIST_BYTES) {
      setRecipientUploadError("Recipient lists must be 32 KB or smaller.");
      return;
    }
    let uploaded: string[];
    try {
      uploaded = (await file.text())
        .split(/[\s,;]+/)
        .map((entry) => entry.trim())
        .filter(Boolean);
    } catch {
      setRecipientUploadError("The selected recipient list could not be read.");
      return;
    }
    const existing = getValues("recipientsText")
      .split(/[\s,;]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
    const allRecipients = [...existing, ...uploaded];
    const normalized = allRecipients.map((entry) => entry.toLowerCase());

    if (uploaded.length === 0) {
      setRecipientUploadError("The selected file does not contain any addresses.");
    } else if (
      allRecipients.some((entry) => !/^[^\s@]+@example\.com$/i.test(entry))
    ) {
      setRecipientUploadError(
        "Lists may contain fictional @example.com addresses only, with no headers.",
      );
    } else if (new Set(normalized).size !== normalized.length) {
      setRecipientUploadError("Remove duplicate addresses before importing.");
    } else if (allRecipients.length > MAX_RECIPIENTS) {
      setRecipientUploadError(
        `A test batch can include at most ${MAX_RECIPIENTS} recipients.`,
      );
    } else {
      setValue("recipientsText", `${allRecipients.join("\n")}\n`, {
        shouldDirty: true,
        shouldValidate: true,
      });
      clearErrors("recipientsText");
    }
  };

  const addAttachment = (file: File | undefined) => {
    if (!file) {
      return;
    }
    setAttachmentError(null);
    const extension = file.name.split(".").at(-1)?.toLowerCase();
    const allowedExtensions = new Set(["jpg", "jpeg", "png", "pdf", "txt"]);
    if (
      !ALLOWED_ATTACHMENT_TYPES.has(file.type) &&
      (!extension || !allowedExtensions.has(extension))
    ) {
      setAttachmentError("Choose a PNG, JPEG, PDF, or plain-text file.");
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setAttachmentError("Local previews are limited to 3 MB per file.");
      return;
    }
    if (attachments.length >= 3) {
      setAttachmentError("A maximum of three local preview files is supported.");
      return;
    }
    const id = crypto.randomUUID();
    let previewUrl: string | null = null;
    if (file.type.startsWith("image/")) {
      try {
        previewUrl = URL.createObjectURL(file);
      } catch {
        setAttachmentError("A local image preview could not be created.");
        return;
      }
    }
    if (previewUrl) {
      previewUrlsRef.current.set(id, previewUrl);
    }
    setAttachments((current) => [
      ...current,
      { id, name: file.name, size: file.size, previewUrl },
    ]);
  };

  const removeAttachment = (id: string) => {
    const url = previewUrlsRef.current.get(id);
    if (url) {
      URL.revokeObjectURL(url);
      previewUrlsRef.current.delete(id);
    }
    setAttachments((current) => current.filter((attachment) => attachment.id !== id));
  };

  if (loading) {
    return <LoadingSkeleton label="Loading sender options" rows={4} />;
  }
  if (error) {
    return <ErrorState message={error} onRetry={reload} />;
  }

  const scheduleAllowed =
    (Boolean(user) || isMockModeEnabled || isLocalTestModeEnabled) &&
    Boolean(senders?.length);

  return (
    <div className="compose-page mx-auto w-full max-w-[1090px] px-4 sm:px-6">
      <form
        noValidate
        onSubmit={handleSubmit(submitForConfirmation, (validationErrors) => {
          if (validationErrors.scheduledAt) {
            setSchedulePopoverOpen(true);
          }
        })}
      >
        <div className="compose-header flex min-h-10 flex-wrap items-center justify-between gap-3 border-b border-slate-100">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              aria-label="Back to scheduled emails"
              className="grid size-8 shrink-0 place-items-center rounded-md text-slate-600 hover:bg-slate-50"
              to="/scheduled"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
            </Link>
            <h1 className="truncate text-[18px] font-medium tracking-tight text-slate-900">
              Compose New Email
            </h1>
          </div>
          <div className="relative flex items-center gap-2">
            <input
              accept=".jpg,.jpeg,.png,.pdf,.txt,image/jpeg,image/png,application/pdf,text/plain"
              aria-hidden="true"
              className="hidden"
              onChange={(event) => {
                addAttachment(event.target.files?.[0]);
                event.target.value = "";
              }}
              ref={attachmentInputRef}
              tabIndex={-1}
              type="file"
            />
            <button
              aria-label="Add local attachment preview"
              className="grid size-8 place-items-center rounded-md text-slate-500 hover:bg-slate-100"
              onClick={() => attachmentInputRef.current?.click()}
              title="Select a local preview file. It will not be sent or stored."
              type="button"
            >
              <Paperclip aria-hidden="true" className="size-4" />
            </button>
            <Button
              aria-expanded={schedulePopoverOpen}
              className="min-h-8 rounded-full px-3 text-xs font-normal"
              icon={<Clock3 aria-hidden="true" className="size-4" />}
              onClick={() => setSchedulePopoverOpen((open) => !open)}
              type="button"
              variant="outline"
            >
              Send Later
            </Button>
            {schedulePopoverOpen && (
              <SendLaterPopover
                error={errors.scheduledAt?.message}
                min={minimumDateTime}
                onCancel={() => setSchedulePopoverOpen(false)}
                onChange={(value) =>
                  setValue("scheduledAt", value, { shouldDirty: true })
                }
                onDone={validateScheduleSelection}
                value={selectedSchedule}
              />
            )}
            <Button
              className="min-h-8 rounded-full px-4 text-xs font-normal"
              disabled={!scheduleAllowed || submitting}
              type="submit"
              variant="outline"
            >
              Schedule
            </Button>
          </div>
        </div>

        <p className="compose-schedule-summary text-[11px] text-slate-500">
          Scheduled for {formatDateTime(selectedSchedule)} · Local timezone
        </p>

        <section className="compose-fields">
          <div className="compose-field-row compose-from-row">
            <label className="compose-field-label" htmlFor="senderId">From</label>
            <Controller
              control={control}
              name="senderId"
              render={({ field }) => (
                <>
                  <Select
                    className="compose-inline-select"
                    id="senderId"
                    label="From"
                    labelHidden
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
                      label: sender.displayName,
                    }))}
                    value={field.value}
                  />
                  {user && senders?.length === 0 && (
                    <p className="mt-1 text-xs text-amber-700">
                      Add a test-only sender in{" "}
                      <Link className="font-semibold underline" to="/senders">
                        Sender Accounts
                      </Link>{" "}
                      before scheduling.
                    </p>
                  )}
                </>
              )}
            />
          </div>

          <div className="compose-field-row compose-to-row">
            <label className="compose-field-label" htmlFor="recipientsText">To</label>
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Controller
                    control={control}
                    name="recipientsText"
                    render={({ field }) => (
                      <RecipientChipInput
                        id="recipientsText"
                        inputRef={field.ref}
                        invalid={Boolean(errors.recipientsText)}
                        onBlur={field.onBlur}
                        onChange={field.onChange}
                        value={field.value}
                      />
                    )}
                  />
                </div>
                <input
                  accept=".txt,.csv,text/plain,text/csv"
                  aria-hidden="true"
                  className="hidden"
                  onChange={(event) => {
                    void importRecipientList(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                  ref={listInputRef}
                  tabIndex={-1}
                  type="file"
                />
                <button
                  className="shrink-0 text-xs font-medium text-[#078841] hover:text-[#056d34]"
                  onClick={() => listInputRef.current?.click()}
                  type="button"
                >
                  Upload List
                </button>
              </div>
              <p className="mt-1 text-[10px] leading-4 text-slate-500">
                Up to 5 unique fictional @example.com recipients; list files stay local.
              </p>
              {errors.recipientsText?.message && (
                <p className="mt-1 text-xs font-medium text-rose-700" role="alert">
                  {errors.recipientsText.message}
                </p>
              )}
              {recipientUploadError && (
                <p className="mt-1 text-xs font-medium text-rose-700" role="alert">
                  {recipientUploadError}
                </p>
              )}
            </div>
          </div>

          <div className="compose-field-row">
            <label className="compose-field-label" htmlFor="subject">Subject</label>
            <Input
              className="compose-subject-input"
              error={errors.subject?.message}
              label="Subject"
              labelHidden
              maxLength={200}
              placeholder="Subject"
              {...register("subject")}
            />
          </div>

          <div className="compose-limits-row">
            <div className="compose-limit-field">
              <label htmlFor="delayBetweenEmailsSeconds">
                Delay between 2 emails
              </label>
              <Input
                className="compose-limit-input"
                label="Delay between 2 emails"
                labelHidden
                max={3600}
                min={MIN_DELAY_SECONDS}
                type="number"
                {...register("delayBetweenEmailsSeconds", { valueAsNumber: true })}
              />
              <span className="compose-limit-unit">seconds</span>
              <span className="compose-limit-note">
                Minimum {Math.max(MIN_DELAY_SECONDS, selectedSender?.minimumDelaySeconds ?? 0)}s
              </span>
              {errors.delayBetweenEmailsSeconds?.message && (
                <p className="compose-limit-error" role="alert">
                  {errors.delayBetweenEmailsSeconds.message}
                </p>
              )}
            </div>
            <div className="compose-limit-field">
              <label htmlFor="hourlyLimit">Hourly Limit</label>
              <Input
                className="compose-limit-input"
                label="Hourly Limit"
                labelHidden
                max={selectedSender?.hourlyLimit ?? 10}
                min={1}
                type="number"
                {...register("hourlyLimit", { valueAsNumber: true })}
              />
              <span className="compose-limit-note">
                Sender cap {selectedSender?.hourlyLimit ?? 10}/hr
              </span>
              {errors.hourlyLimit?.message && (
                <p className="compose-limit-error" role="alert">
                  {errors.hourlyLimit.message}
                </p>
              )}
            </div>
          </div>

          <div className="compose-editor-wrap">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm font-semibold text-slate-700" htmlFor="body">
                Email body
              </label>
              <span className="text-[11px] text-slate-400">
                Plain text · up to 10,000 characters
              </span>
            </div>
            <div
              aria-label="Formatting toolbar unavailable for plain-text messages"
              className="mb-2 inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white p-1"
            >
              {[
                { Icon: Bold, label: "Bold" },
                { Icon: Italic, label: "Italic" },
                { Icon: Underline, label: "Underline" },
                { Icon: AlignLeft, label: "Text alignment" },
                { Icon: List, label: "List" },
                { Icon: Link2, label: "Insert link" },
              ].map(({ Icon, label }) => (
                  <button
                    aria-label={`${label} formatting unavailable`}
                    className="grid size-8 place-items-center rounded-md text-slate-400"
                    disabled
                    key={label}
                    title="Rich formatting is not supported; the message is sent as plain text."
                    type="button"
                  >
                    <Icon aria-hidden="true" className="size-4" />
                  </button>
              ))}
            </div>
            <textarea
              aria-describedby="body-hint body-error"
              aria-invalid={Boolean(errors.body)}
              className={`compose-editor min-h-[220px] w-full rounded-lg text-sm text-slate-800 placeholder:text-slate-400 ${
                errors.body ? "ring-1 ring-rose-400" : ""
              }`}
              id="body"
              maxLength={10_000}
              placeholder="Write your message…"
              {...register("body")}
            />
            <p className="mt-1.5 text-[11px] leading-4 text-slate-500" id="body-hint">
              This scheduler stores plain text only. Rich formatting is unavailable.
            </p>
            {errors.body?.message && (
              <p className="mt-1 text-xs font-medium text-rose-700" id="body-error" role="alert">
                {errors.body.message}
              </p>
            )}
          </div>

          {(attachments.length > 0 || attachmentError) && (
            <div className="border-t border-slate-100 px-4 py-3">
              {attachmentError && (
                <p className="mb-2 text-xs font-medium text-rose-700" role="alert">
                  {attachmentError}
                </p>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {attachments.map((attachment) => (
                  <div
                    className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2"
                    key={attachment.id}
                  >
                    {attachment.previewUrl ? (
                      <img
                        alt={`Local preview of ${attachment.name}`}
                        className="size-12 rounded-md object-cover"
                        src={attachment.previewUrl}
                      />
                    ) : (
                      <span className="grid size-12 shrink-0 place-items-center rounded-md bg-white text-slate-500">
                        <Paperclip aria-hidden="true" className="size-4" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-slate-700">
                        {attachment.name}
                      </p>
                      <p className="mt-0.5 text-[10px] text-amber-700">
                        Preview only · not attached
                      </p>
                    </div>
                    <button
                      aria-label={`Remove local preview ${attachment.name}`}
                      className="grid size-7 shrink-0 place-items-center rounded-md text-slate-500 hover:bg-white"
                      onClick={() => removeAttachment(attachment.id)}
                      type="button"
                    >
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                Attachments are local previews only; they are not sent or stored.
              </p>
            </div>
          )}

        </section>

        {!scheduleAllowed && (
          <p className="mt-3 text-sm text-amber-800" role="status">
            Scheduling requires explicit local mock or local test mode.
          </p>
        )}
        {scheduleAllowed && (
          <p className="mt-3 flex items-start gap-2 text-xs leading-5 text-slate-500">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[#08a84f]" />
            Local scheduling only. The worker controls delivery; this page
            never connects to SMTP. Recipient lists and attachment previews stay
            in this browser.
          </p>
        )}
      </form>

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
          setIdempotencyKey(null);
        }}
        onConfirm={() => void confirmSchedule()}
        open={confirmation !== null}
        title="Confirm test schedule"
      />
    </div>
  );
}
