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
      <div className="schedule-shortcuts mt-2 grid gap-0.5">
        {shortcuts.map((shortcut) => (
          <button
            className="rounded px-2.5 py-1.5 text-left text-[11px] font-medium text-slate-600 hover:bg-emerald-50 hover:text-[#078841]"
            key={shortcut.label}
            onClick={() => onChange(getTomorrowSchedule(value, shortcut.hour))}
            type="button"
          >
            {shortcut.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[10px] leading-4 text-slate-500">
        Times use your local timezone and are converted to UTC when scheduled.
      </p>
      <div className="mt-3 flex justify-end gap-2 border-t border-slate-100 pt-2">
        <Button className="min-h-8 px-3 text-xs" onClick={onCancel} variant="ghost">
          Cancel
        </Button>
        <Button className="min-h-8 rounded-full px-4 text-xs" onClick={onDone} variant="outline">
          Done
        </Button>
      </div>
    </section>
  );
}
