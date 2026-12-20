import React, { memo } from "react";
import { cn } from "@/utils/format";

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  rounded?: "sm" | "md" | "lg" | "xl" | "2xl" | "full";
}

const roundedClasses = {
  sm: "rounded-sm",
  md: "rounded-md",
  lg: "rounded-lg",
  xl: "rounded-xl",
  "2xl": "rounded-2xl",
  full: "rounded-full",
};

export const Skeleton = memo(function Skeleton({
  className,
  rounded = "lg",
  ...props
}: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse bg-stone-200/75",
        roundedClasses[rounded],
        className,
      )}
      {...props}
    />
  );
});

export interface TableSkeletonRowsProps {
  colSpan: number;
  rows?: number;
  columns?: number;
}

export const TableSkeletonRows = memo(function TableSkeletonRows({
  colSpan,
  rows = 5,
  columns,
}: TableSkeletonRowsProps) {
  const colCount = columns ?? Math.max(1, Math.min(colSpan, 6));

  return (
    <>
      {Array.from({ length: rows }).map((_, rowIdx) => (
        <tr
          key={rowIdx}
          aria-hidden="true"
          className="border-b border-stone-100 last:border-b-0"
        >
          {columns && columns === colSpan ? (
            Array.from({ length: colCount }).map((__, cellIdx) => (
              <td key={cellIdx} className="px-3 py-3 sm:px-3.5">
                <Skeleton
                  className={cn(
                    "h-3.5",
                    cellIdx === 0
                      ? "w-28"
                      : cellIdx === colCount - 1
                        ? "w-16 ml-auto"
                        : "w-20",
                  )}
                />
              </td>
            ))
          ) : (
            <td colSpan={colSpan} className="px-3 py-3 sm:px-4">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <Skeleton className="h-4 w-24 shrink-0" />
                  <Skeleton className="h-3.5 w-40 max-w-full" />
                  <Skeleton className="h-3.5 w-20 hidden sm:block" />
                </div>
                <Skeleton className="h-4 w-16 shrink-0" />
              </div>
            </td>
          )}
        </tr>
      ))}
    </>
  );
});

export interface SectionLoaderProps {
  label?: string;
  className?: string;
}

export const SectionLoader = memo(function SectionLoader({
  label = "Loading...",
  className,
}: SectionLoaderProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex flex-col items-center justify-center gap-2.5 py-10 text-stone-500",
        className,
      )}
    >
      <div className="w-6 h-6 rounded-full border-2 border-stone-200 border-t-stone-800 animate-spin" />
      <span className="text-[10px] font-bold uppercase tracking-widest text-stone-400">
        {label}
      </span>
    </div>
  );
});
