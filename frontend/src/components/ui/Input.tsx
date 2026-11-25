import type { InputHTMLAttributes } from "react";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: string;
  labelHidden?: boolean;
}

export function Input({
  label,
  error,
  hint,
  id,
  className = "",
  labelHidden = false,
  ...props
}: InputProps) {
  const inputId = id ?? props.name;
  const hintId = hint && inputId ? `${inputId}-hint` : undefined;
  const errorId = error && inputId ? `${inputId}-error` : undefined;

  return (
    <div className="grid gap-1.5">
      <label
        className={labelHidden ? "sr-only" : "text-sm font-semibold text-slate-700"}
        aria-hidden={labelHidden || undefined}
        htmlFor={labelHidden ? undefined : inputId}
      >
        {label}
      </label>
      <input
        id={inputId}
        className={`min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#08a84f] focus:outline-none ${error ? "border-rose-400" : ""} ${className}`}
        aria-invalid={Boolean(error)}
        aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
        {...props}
      />
      {hint && (
        <p id={hintId} className="text-xs text-slate-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-xs font-medium text-rose-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
