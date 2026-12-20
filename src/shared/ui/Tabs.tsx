import React, { memo, startTransition } from "react";
import { cn } from "@/utils/format";

export interface TabItem<T extends string = string> {
  id: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  count?: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentedTabsProps<T extends string = string> {
  items?: TabItem<T>[];
  tabs?: TabItem<T>[];
  activeId?: T;
  activeTab?: T;
  onChange: (id: any) => void;
  className?: string;
  mobileColumns?: 2 | 3 | 4;
  size?: "sm" | "md";
}

export const SegmentedTabs = memo(function SegmentedTabs<T extends string = string>({
  items,
  tabs,
  activeId,
  activeTab,
  onChange,
  className,
  mobileColumns = 2,
  size = "md",
}: SegmentedTabsProps<T>) {
  const resolvedItems = items || tabs || [];
  const currentActiveId = activeId ?? activeTab;

  const mobileGridClass =
    mobileColumns === 4
      ? "grid-cols-2 sm:grid-cols-4"
      : mobileColumns === 3
        ? "grid-cols-2 sm:grid-cols-3"
        : "grid-cols-2";

  return (
    <div
      role="tablist"
      className={cn(
        "grid md:inline-flex md:flex-nowrap shrink-0 items-center gap-1 p-1 bg-stone-100/90 dark:bg-stone-800/90 border border-stone-200/80 dark:border-stone-700/80 rounded-xl w-full md:w-auto",
        mobileGridClass,
        className,
      )}
    >
      {resolvedItems.map((item) => {
        const isActive = item.id === currentActiveId;
        const displayBadge =
          item.badge !== undefined && item.badge !== null
            ? item.badge
            : item.count !== undefined && item.count !== null
              ? item.count
              : null;

        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={item.disabled}
            onClick={() => {
              if (!item.disabled) {
                startTransition(() => onChange(item.id));
              }
            }}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-lg font-bold uppercase tracking-wider transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer select-none whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stone-400 disabled:opacity-50 disabled:cursor-not-allowed",
              size === "sm"
                ? "h-7 px-2.5 text-[11px]"
                : "h-8 px-3 text-xs",
              isActive
                ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 border border-stone-200/90 dark:border-stone-700 shadow-2xs"
                : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-200/50 dark:hover:bg-stone-700/50 border border-transparent",
            )}
          >
            {item.icon && (
              <span
                className={cn(
                  "shrink-0 flex items-center justify-center [&>svg]:w-3.5 [&>svg]:h-3.5",
                  isActive ? "text-stone-900 dark:text-stone-100" : "text-stone-400 dark:text-stone-500",
                )}
              >
                {item.icon}
              </span>
            )}
            <span className="truncate uppercase tracking-wider">
              {typeof item.label === "string" ? item.label.toUpperCase() : item.label}
            </span>
            {displayBadge !== null && (
              <span
                className={cn(
                  "ml-0.5 px-1.5 py-0.2 rounded text-[10.5px] font-mono tabular-nums font-bold",
                  isActive
                    ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800"
                    : "bg-stone-200/70 dark:bg-stone-700 text-stone-600 dark:text-stone-300",
                )}
              >
                {displayBadge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
});

export const Tabs = SegmentedTabs;
