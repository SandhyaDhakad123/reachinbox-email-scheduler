import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "./Button";

interface PaginationProps {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
}

export function Pagination({ page, pageCount, onPageChange }: PaginationProps) {
  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-between border-t border-slate-100 px-4 py-3"
    >
      <p className="text-xs text-slate-500" aria-live="polite">
        Page {page} of {pageCount}
      </p>
      <div className="flex gap-2">
        <Button
          aria-label="Previous page"
          className="min-h-9 px-3"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          variant="secondary"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          <span className="sr-only">Previous</span>
        </Button>
        <Button
          aria-label="Next page"
          className="min-h-9 px-3"
          disabled={page >= pageCount}
          onClick={() => onPageChange(page + 1)}
          variant="secondary"
        >
          <ChevronRight aria-hidden="true" className="size-4" />
          <span className="sr-only">Next</span>
        </Button>
      </div>
    </nav>
  );
}
