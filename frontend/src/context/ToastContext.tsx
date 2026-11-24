import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { CheckCircle2, X, XCircle } from "lucide-react";
import { ToastContext, type ToastKind } from "./toast-context";

interface ToastMessage {
  id: number;
  kind: ToastKind;
  message: string;
}
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const showToast = useCallback((message: string, kind: ToastKind = "success") => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, kind, message }]);
  }, []);

  useEffect(() => {
    if (toasts.length === 0) {
      return;
    }
    const timers = toasts.map((toast) =>
      window.setTimeout(
        () => setToasts((current) => current.filter((item) => item.id !== toast.id)),
        4500,
      ),
    );
    return () => timers.forEach(window.clearTimeout);
  }, [toasts]);

  const value = useMemo(() => ({ showToast }), [showToast]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-label="Notifications"
        aria-live="polite"
        className="fixed right-4 top-4 z-[70] flex w-[min(92vw,24rem)] flex-col gap-2"
        role="status"
      >
        {toasts.map((toast) => (
          <div
            className={`flex items-start gap-3 rounded-xl border bg-white p-4 shadow-lg ${
              toast.kind === "error" ? "border-rose-200" : "border-emerald-200"
            }`}
            key={toast.id}
          >
            {toast.kind === "error" ? (
              <XCircle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-rose-600" />
            ) : (
              <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-emerald-600" />
            )}
            <p className="flex-1 text-sm font-medium text-slate-800">{toast.message}</p>
            <button
              aria-label="Dismiss notification"
              className="rounded p-1 text-slate-400 hover:bg-slate-100"
              onClick={() =>
                setToasts((current) => current.filter((item) => item.id !== toast.id))
              }
              type="button"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
