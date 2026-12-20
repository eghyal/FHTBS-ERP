import React, { memo } from "react";
import { cn } from "@/utils/format";

export interface SectionCardProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  /** Remove default inner body padding (ideal when wrapping <Table unbordered />) */
  flush?: boolean;
  disableContainment?: boolean;
  bodyClassName?: string;
  headerClassName?: string;
}

/**
 * Single-elevation structural surface card for ERP dashboards & tables.
 * Enforces uniform border, radius, typography, and prevents nested card-in-card borders.
 */
export const SectionCard = memo(function SectionCard({
  title,
  subtitle,
  icon,
  badge,
  actions,
  footer,
  flush = false,
  disableContainment = false,
  className,
  bodyClassName,
  headerClassName,
  children,
  ...props
}: SectionCardProps) {
  const hasHeader = Boolean(title || subtitle || icon || badge || actions);

  return (
    <section
      className={cn(
        "bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-2xl shadow-2xs overflow-hidden",
        !disableContainment && "cv-section",
        className,
      )}
      {...props}
    >
      {hasHeader && (
        <div
          className={cn(
            "px-4 py-3.5 sm:px-5 sm:py-4 border-b border-stone-200/80 dark:border-stone-800 flex flex-col md:flex-row md:items-center justify-between gap-3",
            headerClassName,
          )}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {icon && (
              <div className="w-8 h-8 rounded-xl bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700 flex items-center justify-center text-stone-700 dark:text-stone-300 shrink-0 [&>svg]:w-4 [&>svg]:h-4">
                {icon}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {title && (
                  <h2 className="text-sm sm:text-[15px] font-bold tracking-tight text-stone-900 dark:text-stone-100 leading-snug">
                    {title}
                  </h2>
                )}
                {badge}
              </div>
              {subtitle && (
                <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 leading-relaxed">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          {actions && (
            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-start md:justify-end shrink-0">
              {actions}
            </div>
          )}
        </div>
      )}

      <div className={cn(!flush && "p-4 sm:p-5", bodyClassName)}>{children}</div>

      {footer && (
        <div className="px-4 py-3 sm:px-5 border-t border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-900/80">
          {footer}
        </div>
      )}
    </section>
  );
});
