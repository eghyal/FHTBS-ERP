import React, { memo } from "react";
import { cn } from "@/utils/format";

export interface StatCardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  title?: React.ReactNode;
  label?: React.ReactNode;
  value: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode | React.ComponentType<any>;
  iconBgColor?: string;
  variant?: "default" | "success" | "warning" | "danger" | "info" | "amber" | string;
  accentColor?: string;
  iconVariant?: string;
  trend?: {
    value: string | number;
    isPositive?: boolean;
    label?: string;
  };
  isLoading?: boolean;
}

export const StatCard = memo(function StatCard({
  title,
  label,
  value,
  subtitle,
  icon: _icon,
  iconBgColor: _iconBgColor,
  variant: _variant,
  accentColor: _accentColor,
  iconVariant: _iconVariant,
  trend,
  isLoading,
  className,
  ...props
}: StatCardProps) {
  const heading = title ?? label;

  return (
    <div
      className={cn(
        "cv-card rounded-xl sm:rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-stone-900 p-3 sm:p-3.5 shadow-2xs transition-[transform,opacity,background-color,border-color,box-shadow] hover:shadow-xs flex flex-col justify-between",
        className,
      )}
      {...props}
    >
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400 truncate">
          {heading}
        </p>
        <div className="mt-1 flex items-baseline gap-1.5">
          {isLoading ? (
            <div className="h-5 w-16 animate-pulse rounded-md bg-stone-200 dark:bg-stone-800" />
          ) : (
            <h4 className="text-base sm:text-lg font-bold tracking-tight text-stone-900 dark:text-stone-100 font-mono tabular-nums truncate">
              {value}
            </h4>
          )}
        </div>
        {subtitle && (
          <p className="mt-0.5 text-[11px] text-stone-500 dark:text-stone-400 font-medium truncate">
            {subtitle}
          </p>
        )}
        {trend && (
          <div className="mt-1 flex items-center gap-1 text-[11px] font-semibold">
            <span
              className={cn(
                "tabular-nums",
                trend.isPositive
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-rose-600 dark:text-rose-400",
              )}
            >
              {trend.isPositive ? "+" : ""}
              {trend.value}
            </span>
            {trend.label && (
              <span className="text-stone-400 dark:text-stone-500 font-normal truncate">{trend.label}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

