import React, { memo } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/utils/format";
import { Button } from "./Button";

export interface DataPaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  className?: string;
}

/**
 * Standardized client/server pagination bar with tabular-nums counters and mobile-safe layout.
 */
export const DataPagination = memo(function DataPagination({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50],
  itemLabel = "items",
  className,
}: DataPaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(totalItems, safePage * pageSize);

  return (
    <div
      className={cn(
        "flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-stone-600 dark:text-stone-400",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-[11px] sm:text-xs">
        <span>
          Showing{" "}
          <strong className="text-stone-900 dark:text-stone-100">
            {startIndex}–{endIndex}
          </strong>{" "}
          of{" "}
          <strong className="text-stone-900 dark:text-stone-100">
            {totalItems.toLocaleString()}
          </strong>{" "}
          <span className="font-sans">{itemLabel}</span>
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
        {onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5 text-[11px] text-stone-500 dark:text-stone-400">
            <span className="whitespace-nowrap">Rows:</span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              aria-label="Rows per page"
              className="h-7 px-2 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-200 font-mono text-[11px] font-semibold focus:outline-none focus:ring-2 focus:ring-stone-400"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="inline-flex items-center gap-1.5">
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            leftIcon={<ChevronLeft className="w-3.5 h-3.5" />}
          >
            Prev
          </Button>
          <span className="px-2 font-mono text-[11px] font-bold tabular-nums text-stone-700 dark:text-stone-300 whitespace-nowrap">
            {safePage} / {totalPages}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            rightIcon={<ChevronRight className="w-3.5 h-3.5" />}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
});
