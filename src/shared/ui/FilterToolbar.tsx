import React, { memo } from "react";
import { Search, RefreshCw, X } from "lucide-react";
import { cn } from "@/utils/format";
import { Input } from "./Input";
import { Select, type SelectOption } from "./Select";
import { Button } from "./Button";

export interface FilterToolbarSelectConfig {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  ariaLabel?: string;
  className?: string;
}

export interface FilterToolbarProps {
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  selects?: FilterToolbarSelectConfig[];
  hasActiveFilters?: boolean;
  onReset?: () => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  refreshTitle?: string;
  extraActions?: React.ReactNode;
  className?: string;
}

/**
 * Standardized responsive search, select, reset, and refresh toolbar.
 * Stacks full-width on narrow screens and aligns inline on sm+/desktop.
 */
export const FilterToolbar = memo(function FilterToolbar({
  searchValue,
  onSearchChange,
  searchPlaceholder = "Search...",
  selects = [],
  hasActiveFilters = false,
  onReset,
  onRefresh,
  isRefreshing = false,
  refreshTitle = "Refresh data",
  extraActions,
  className,
}: FilterToolbarProps) {
  return (
    <div
      className={cn(
        "flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full sm:w-auto",
        className,
      )}
    >
      {onSearchChange && (
        <div className="w-full sm:w-56 md:w-60">
          <Input
            type="text"
            value={searchValue ?? ""}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            leftIcon={<Search className="w-3.5 h-3.5" />}
          />
        </div>
      )}

      {selects.map((sel) => (
        <div key={sel.id} className={cn("w-full sm:w-44", sel.className)}>
          <Select
            aria-label={sel.ariaLabel}
            value={sel.value}
            onChange={(e) => sel.onChange(e.target.value)}
            options={sel.options}
          />
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-2">
        {hasActiveFilters && onReset && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onReset}
            leftIcon={<X className="w-3.5 h-3.5" />}
          >
            Reset
          </Button>
        )}

        {extraActions}

        {onRefresh && (
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            onClick={onRefresh}
            disabled={isRefreshing}
            title={refreshTitle}
            aria-label={refreshTitle}
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isRefreshing && "animate-spin")} />
          </Button>
        )}
      </div>
    </div>
  );
});
