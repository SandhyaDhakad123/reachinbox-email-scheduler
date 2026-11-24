import { AlertTriangle } from "lucide-react";
import { Button } from "./Button";

interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
}

export function ErrorState({ message, onRetry }: ErrorStateProps) {
  return (
    <div
      className="flex flex-col items-center px-6 py-12 text-center"
      role="alert"
    >
      <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-rose-50 text-rose-700">
        <AlertTriangle aria-hidden="true" className="size-5" />
      </span>
      <h3 className="text-base font-bold text-slate-900">
        We couldn’t load this view
      </h3>
      <p className="mt-1 max-w-sm text-sm leading-6 text-slate-600">{message}</p>
      {onRetry && (
        <Button className="mt-5" onClick={onRetry} variant="secondary">
          Try again
        </Button>
      )}
    </div>
  );
}
