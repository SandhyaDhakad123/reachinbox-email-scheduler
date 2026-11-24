import { useState, type KeyboardEvent, type Ref } from "react";
import { X } from "lucide-react";

interface RecipientChipInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  inputRef?: Ref<HTMLInputElement>;
  invalid?: boolean;
}

function splitEntries(value: string): string[] {
  return value.split(/[\s,;]+/).map((entry) => entry.trim()).filter(Boolean);
}

export function RecipientChipInput({
  id,
  value,
  onChange,
  onBlur,
  inputRef,
  invalid = false,
}: RecipientChipInputProps) {
  const [expanded, setExpanded] = useState(false);
  const entries = splitEntries(value);
  const hasTrailingSeparator = /[\s,;]$/.test(value);
  const committedEntries = hasTrailingSeparator ? entries : entries.slice(0, -1);
  const draft = hasTrailingSeparator ? "" : (entries.at(-1) ?? "");
  const visibleEntries = expanded
    ? committedEntries
    : committedEntries.slice(0, 3);
  const hiddenCount = committedEntries.length - visibleEntries.length;
  const committedPrefix = committedEntries.join("\n");

  const updateDraft = (nextDraft: string) => {
    onChange(
      [committedPrefix, nextDraft].filter(Boolean).join(committedPrefix ? "\n" : ""),
    );
  };

  const commitDraft = () => {
    if (draft) {
      onChange(`${value.trim()}\n`);
    }
    onBlur?.();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      if (draft) {
        onChange(`${value.trim()}\n`);
      }
    }
  };

  const removeEntry = (entryIndex: number) => {
    const remaining = committedEntries.filter((_, index) => index !== entryIndex);
    onChange([...remaining, draft].filter(Boolean).join("\n"));
  };

  return (
    <div
      className={`min-h-[46px] rounded-lg border bg-white px-2.5 py-2 ${
        invalid ? "border-rose-400" : "border-slate-200"
      }`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {visibleEntries.map((entry, index) => {
          const validTestAddress = /^[^\s@]+@example\.com$/i.test(entry);
          return (
            <span
              className={`recipient-chip ${
                !validTestAddress ? "recipient-chip-invalid" : ""
              }`}
              key={`${entry}-${index}`}
            >
              <span className="max-w-56 truncate">{entry}</span>
              <button
                aria-label={`Remove ${entry}`}
                className="grid size-5 shrink-0 place-items-center rounded-full hover:bg-black/5"
                onClick={() => removeEntry(index)}
                type="button"
              >
                <X aria-hidden="true" className="size-3" />
              </button>
            </span>
          );
        })}
        {hiddenCount > 0 && (
          <button
            aria-expanded={expanded}
            className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-200"
            onClick={() => setExpanded(true)}
            type="button"
          >
            +{hiddenCount}
          </button>
        )}
        {expanded && committedEntries.length > 3 && (
          <button
            className="rounded-full px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100"
            onClick={() => setExpanded(false)}
            type="button"
          >
            Show less
          </button>
        )}
        <input
          aria-label="Recipients"
          aria-invalid={invalid}
          className="min-w-40 flex-1 border-0 bg-transparent px-2 py-1 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:ring-0"
          id={id}
          onBlur={commitDraft}
          onChange={(event) => updateDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={committedEntries.length ? "Add recipient…" : "name@example.com"}
          ref={inputRef}
          type="text"
          value={draft}
        />
      </div>
    </div>
  );
}
