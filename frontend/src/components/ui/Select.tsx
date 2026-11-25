import type { SelectHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";

export interface SelectOption {
  label: string;
  value: string;
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: SelectOption[];
  labelHidden?: boolean;
}

export function Select({
  label,
  options,
  id,
  className = "",
  labelHidden = false,
  ...props
}: SelectProps) {
  const selectId = id ?? props.name;
  return (
    <div className="grid gap-1.5">
      <label
        className={labelHidden ? "sr-only" : "text-sm font-semibold text-slate-700"}
        aria-hidden={labelHidden || undefined}
        htmlFor={labelHidden ? undefined : selectId}
      >
        {label}
      </label>
      <div className="relative">
        <select
          id={selectId}
          className={`min-h-11 w-full appearance-none rounded-xl border border-slate-200 bg-white px-3.5 pr-10 text-sm text-slate-800 shadow-sm focus:border-teal-600 focus:outline-none ${className}`}
          {...props}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-slate-500"
        />
      </div>
    </div>
  );
}
