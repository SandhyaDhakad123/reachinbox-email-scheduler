import { useEffect } from "react";
import { CalendarClock } from "lucide-react";
import { Button } from "./Button";
import { DateTimeInput } from "./DateTimeInput";
import { getTomorrowSchedule } from "../../utils/schedule-time";

interface SendLaterPopoverProps {
  value: string;
  min: string;
  error?: string;
  onChange: (value: string) => void;
  onDone: () => void;
  onCancel: () => void;
}

export function SendLaterPopover({
  value,
  min,
  error,
  onChange,
  onDone,
  onCancel,
}: SendLaterPopoverProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCancel();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onCancel]);

  const shortcuts = [
    { label: "Tomorrow", hour: undefined },
    { label: "Tomorrow, 10:00 AM", hour: 10 },
    { label: "Tomorrow, 11:00 AM", hour: 11 },
    { label: "Tomorrow, 3:00 PM", hour: 15 },
  ] satisfies Array<{ label: string; hour: number | undefined }>;

  return (
    <section
      aria-labelledby="send-later-title"
      aria-modal="false"
      className="schedule-popover"
      role="dialog"
    >
      <div className="flex items-center gap-2">
        <CalendarClock aria-hidden="true" className="size-4 text-[#08a84f]" />
        <h3 className="text-sm font-bold text-slate-900" id="send-later-title">
          Send Later
        </h3>
      </div>
      <div className="mt-4">
        <DateTimeInput
          error={error}
          label="Date and time"
          min={min}
          onChange={onChange}
          value={value}
        />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {shortcuts.map((shortcut) => (
          <button
            className="rounded-lg border border-slate-200 px-2.5 py-2 text-left text-xs font-medium text-slate-600 hover:border-emerald-300 hover:bg-emerald-50"
            key={shortcut.label}
            onClick={() => onChange(getTomorrowSchedule(value, shortcut.hour))}
            type="button"
          >
            {shortcut.label}
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-500">
        Times use your local timezone and are converted to UTC when scheduled.
      </p>
      <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3">
        <Button className="min-h-9 px-3" onClick={onCancel} variant="secondary">
          Cancel
        </Button>
        <Button className="min-h-9 px-4" onClick={onDone} variant="outline">
          Done
        </Button>
      </div>
    </section>
  );
}
