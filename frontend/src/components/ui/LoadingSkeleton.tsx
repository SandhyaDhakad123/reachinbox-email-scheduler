interface LoadingSkeletonProps {
  rows?: number;
  label?: string;
}

export function LoadingSkeleton({
  rows = 4,
  label = "Loading",
}: LoadingSkeletonProps) {
  return (
    <div aria-label={label} aria-busy="true" className="space-y-3" role="status">
      {Array.from({ length: rows }, (_, index) => (
        <div
          className="h-14 animate-pulse rounded-xl bg-slate-100"
          key={index}
        />
      ))}
      <span className="sr-only">{label}…</span>
    </div>
  );
}
