import React from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  PackageCheck,
  Scale,
  ArrowUpRight,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { ProcurementReconciliationSummary } from "@/utils/procurementCalcEngine";

interface ProcurementReconciliationGateBannerProps {
  summary: ProcurementReconciliationSummary;
  isRebalancingQty: boolean;
  onRebalanceQuantities: () => void;
  onOpenReconciliationTab: () => void;
}

export const ProcurementReconciliationGateBanner =
  React.memo<ProcurementReconciliationGateBannerProps>(
    ({
      summary,
      isRebalancingQty,
      onRebalanceQuantities,
      onOpenReconciliationTab,
    }) => {
      if (summary.rows.length === 0) return null;

      const {
        isFullyReconciled,
        unbalancedCount,
        shortfallCount,
        excessNonMoqCount,
        totalMoqSurplusQty,
        rows,
      } = summary;

      const moqConstrainedCount = rows.filter((r) => (r.moq || 1) > 1).length;

      return (
        <div
          className={`rounded-xl border px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs ${
            isFullyReconciled
              ? "bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/70"
              : "bg-rose-50/70 dark:bg-rose-950/35 border-rose-300 dark:border-rose-900/80"
          }`}
        >
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {isFullyReconciled ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              )}

              <span
                className={`font-bold ${
                  isFullyReconciled
                    ? "text-emerald-950 dark:text-emerald-200"
                    : "text-rose-950 dark:text-rose-200"
                }`}
              >
                {isFullyReconciled
                  ? "100% BOM/PR Reconciliation Gate Passed"
                  : `Strict 100% BOM/PR Gate Blocked — ${unbalancedCount} Material Variance(s)`}
              </span>

              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/90 dark:bg-stone-900/90 border border-stone-200 dark:border-stone-700 font-mono text-[11px] font-semibold text-stone-700 dark:text-stone-300">
                <CalendarClock className="w-3 h-3 text-stone-500 dark:text-stone-400" />
                Mon–Fri Working Days
              </span>

              {moqConstrainedCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 font-mono tabular-nums text-[11px] font-semibold text-stone-800 dark:text-stone-200">
                  <PackageCheck className="w-3 h-3 text-stone-600 dark:text-stone-300" />
                  {moqConstrainedCount} MOQ Item(s)
                  {totalMoqSurplusQty > 0
                    ? ` · +${totalMoqSurplusQty.toLocaleString("en-US")} MOQ buffer`
                    : ""}
                </span>
              )}
            </div>

            <p
              className={`leading-relaxed ${
                isFullyReconciled
                  ? "text-emerald-900/90 dark:text-emerald-300/90"
                  : "text-rose-900/95 dark:text-rose-300/95"
              }`}
            >
              {isFullyReconciled ? (
                <>
                  All{" "}
                  <strong className="font-mono tabular-nums">
                    {rows.length}
                  </strong>{" "}
                  material baseline quantities match 100% across waves using
                  Monday–Friday supplier lead times and deterministic MOQ
                  rounding. Strategy submission and Master PR authorization are
                  unlocked.
                </>
              ) : (
                <>
                  Detected{" "}
                  <strong className="font-mono tabular-nums">
                    {shortfallCount} shortfall(s)
                  </strong>{" "}
                  and{" "}
                  <strong className="font-mono tabular-nums">
                    {excessNonMoqCount} non-MOQ over-allocation(s)
                  </strong>
                  . Submit Strategy and Master PR Authorization are locked until
                  wave allocations match 100% of BOM/PR baseline requirements.
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isFullyReconciled && (
              <Button
                size="xs"
                variant="primary"
                isLoading={isRebalancingQty}
                leftIcon={<Scale className="w-3.5 h-3.5" />}
                onClick={onRebalanceQuantities}
              >
                Normalize to 100%
              </Button>
            )}
            <Button
              size="xs"
              variant="outline"
              rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
              onClick={onOpenReconciliationTab}
              className="bg-white dark:bg-stone-900"
            >
              {isFullyReconciled ? "View Reconciliation" : "Inspect Variances"}
            </Button>
          </div>
        </div>
      );
    },
  );

ProcurementReconciliationGateBanner.displayName =
  "ProcurementReconciliationGateBanner";
