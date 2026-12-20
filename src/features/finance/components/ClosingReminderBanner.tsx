import React, { useEffect, useState, useCallback } from "react";
import {
  CalendarClock,
  CheckCircle2,
  Lock,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { cn } from "@/utils/format";

interface ClosingSummaryPayload {
  period_key: string;
  period_name: string;
  period_status: "OPEN" | "SOFT_LOCKED" | "HARD_CLOSED";
  window_status: {
    is_open: boolean;
    current_day: number;
    current_date: string;
    current_period_key: string;
    default_closing_period_key?: string;
    days_remaining: number;
    days_until_open: number;
    next_window_label: string;
    message: string;
  };
  checklist_summary: {
    total_items: number;
    required_total: number;
    required_verified: number;
    required_pending: number;
    completion_pct: number;
    all_required_satisfied: boolean;
  };
}

interface ClosingReminderBannerProps {
  periodKey?: string;
  compact?: boolean;
  refreshKey?: number;
  className?: string;
}

export const ClosingReminderBanner: React.FC<ClosingReminderBannerProps> = ({
  periodKey,
  compact = false,
  refreshKey = 0,
  className,
}) => {
  const { user } = useAuth();
  const [summary, setSummary] = useState<ClosingSummaryPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const loadSummary = useCallback(async () => {
    try {
      const qs = periodKey ? `?period_key=${encodeURIComponent(periodKey)}` : "";
      const res = await apiFetch(
        `/api/finance/closing-status/summary${qs}`,
        {},
        user?.username,
      );
      if (res.ok && res.data?.success) {
        setSummary(res.data as ClosingSummaryPayload);
      }
    } catch {
      // Silent fallback if user lacks access or transient network error
    } finally {
      setIsLoading(false);
    }
  }, [periodKey, user?.username]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, refreshKey]);

  if (isLoading || !summary) return null;

  const isWindowOpen = summary.window_status.is_open;
  const isHardClosed = summary.period_status === "HARD_CLOSED";
  const allSatisfied = summary.checklist_summary.all_required_satisfied;
  const pendingCount = summary.checklist_summary.required_pending;

  const statusText = isHardClosed
    ? "Period Sealed"
    : isWindowOpen
      ? `Active (${summary.window_status.days_remaining}d left)`
      : `Opens ${summary.window_status.next_window_label}`;

  const statusToneClass = isHardClosed
    ? "text-emerald-700 dark:text-emerald-400"
    : isWindowOpen
      ? allSatisfied
        ? "text-emerald-700 dark:text-emerald-400"
        : "text-amber-700 dark:text-amber-400"
      : "text-stone-500 dark:text-stone-400";

  const iconBoxClasses = isHardClosed
    ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200/80 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400"
    : isWindowOpen
      ? allSatisfied
        ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200/80 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400"
        : "bg-amber-50 dark:bg-amber-950/50 border-amber-200/80 dark:border-amber-800 text-amber-700 dark:text-amber-400"
      : "bg-stone-100 dark:bg-stone-800 border-stone-200/80 dark:border-stone-700 text-stone-600 dark:text-stone-400";

  if (compact) {
    return (
      <div
        className={cn(
          "bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5",
          className,
        )}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={cn(
              "w-7 h-7 rounded-lg border flex items-center justify-center shrink-0",
              iconBoxClasses,
            )}
          >
            {isHardClosed ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : isWindowOpen ? (
              <CalendarClock className="w-3.5 h-3.5" />
            ) : (
              <Lock className="w-3.5 h-3.5" />
            )}
          </div>
          <div className="min-w-0 text-xs flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-semibold text-stone-900 dark:text-stone-100">
              Book Closing · {summary.period_name || summary.period_key}
            </span>
            <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">
              ·
            </span>
            <span className={cn("font-semibold", statusToneClass)}>
              {statusText}
            </span>
            <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">
              ·
            </span>
            <span className="font-mono tabular-nums text-stone-600 dark:text-stone-300">
              {summary.checklist_summary.required_verified}/
              {summary.checklist_summary.required_total} verified
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-xl px-4 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3",
        className,
      )}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div
          className={cn(
            "w-8 h-8 rounded-lg border flex items-center justify-center shrink-0",
            iconBoxClasses,
          )}
        >
          {isHardClosed ? (
            <CheckCircle2 className="w-4 h-4" />
          ) : isWindowOpen ? (
            <CalendarClock className="w-4 h-4" />
          ) : (
            <Lock className="w-4 h-4" />
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
            <span className="font-semibold text-stone-900 dark:text-stone-100">
              Book Closing · {summary.period_name || summary.period_key}
            </span>
            <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">
              ·
            </span>
            <span className={cn("font-semibold", statusToneClass)}>
              {statusText}
            </span>
            <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">
              ·
            </span>
            <span className="text-stone-500 dark:text-stone-400 font-mono tabular-nums">
              {allSatisfied
                ? "All checks verified"
                : `${pendingCount} checklist ${pendingCount === 1 ? "item" : "items"} pending`}
            </span>
          </div>

          <div className="flex items-center gap-2.5 max-w-xs">
            <div className="flex-1 h-1.5 bg-stone-100 dark:bg-stone-800 rounded-full overflow-hidden">
              <div
                className={cn(
                  "h-full transition-all duration-300",
                  allSatisfied ? "bg-emerald-600" : "bg-amber-500",
                )}
                style={{ width: `${summary.checklist_summary.completion_pct}%` }}
              />
            </div>
            <span className="text-[11px] font-mono tabular-nums font-semibold text-stone-600 dark:text-stone-300 whitespace-nowrap">
              {summary.checklist_summary.required_verified}/
              {summary.checklist_summary.required_total} (
              {summary.checklist_summary.completion_pct}%)
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ClosingReminderBanner;
