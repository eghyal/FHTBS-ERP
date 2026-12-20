import React, { memo } from "react";
import { cn } from "@/utils/format";

export interface StatusStateCardProps {
  tone?: "neutral" | "warning" | "danger" | "success";
  icon: React.ReactNode;
  metaItems?: Array<React.ReactNode>;
  title: React.ReactNode;
  description: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

const toneIconBox: Record<string, string> = {
  neutral:
    "bg-stone-100 border-stone-200/90 text-stone-700 dark:bg-stone-800 dark:border-stone-700 dark:text-stone-300",
  warning:
    "bg-amber-50 border-amber-200/90 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800/70 dark:text-amber-400",
  danger:
    "bg-rose-50 border-rose-200/90 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/70 dark:text-rose-400",
  success:
    "bg-emerald-50 border-emerald-200/90 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/70 dark:text-emerald-400",
};

const toneBorder: Record<string, string> = {
  neutral: "border-stone-200/90 dark:border-stone-800",
  warning: "border-amber-200/80 dark:border-amber-900/60",
  danger: "border-rose-200/80 dark:border-rose-900/60",
  success: "border-emerald-200/80 dark:border-emerald-900/60",
};

/**
 * Standardized Gate / Zero-State / Blocked-Workflow full-section card.
 * Enforces zero-pill metadata separation, balanced typography, and consistent spacing.
 */
export const StatusStateCard = memo(function StatusStateCard({
  tone = "neutral",
  icon,
  metaItems = [],
  title,
  description,
  actions,
  className,
}: StatusStateCardProps) {
  const validMeta = metaItems.filter(Boolean);

  return (
    <div className={cn("p-4 sm:p-6 max-w-3xl mx-auto", className)}>
      <div
        className={cn(
          "bg-white dark:bg-stone-900 border rounded-2xl p-6 sm:p-8 text-center shadow-2xs space-y-4",
          toneBorder[tone] || toneBorder.neutral,
        )}
      >
        <div
          className={cn(
            "w-12 h-12 rounded-2xl border flex items-center justify-center mx-auto [&>svg]:w-6 [&>svg]:h-6",
            toneIconBox[tone] || toneIconBox.neutral,
          )}
        >
          {icon}
        </div>

        <div className="space-y-1.5">
          {validMeta.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-mono font-semibold text-stone-500 dark:text-stone-400 tabular-nums">
              {validMeta.map((item, idx) => (
                <React.Fragment key={idx}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <span>{item}</span>
                </React.Fragment>
              ))}
            </div>
          )}

          <h2 className="text-lg sm:text-xl font-bold text-stone-900 dark:text-stone-100 tracking-tight text-balance">
            {title}
          </h2>

          <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 max-w-xl mx-auto leading-relaxed">
            {description}
          </p>
        </div>

        {actions && (
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
            {actions}
          </div>
        )}
      </div>
    </div>
  );
});
