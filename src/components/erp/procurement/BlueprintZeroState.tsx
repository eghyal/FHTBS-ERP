import React from "react";
import {
  GitBranch,
  Calendar,
  Sparkles,
  Package,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/Button";

interface BlueprintZeroStateProps {
  candidateCount?: number;
  readyCount?: number;
  blockedCount?: number;
  errorCount?: number;
  apiError?: string | null;
  onRetry?: () => void;
}

export const BlueprintZeroState: React.FC<BlueprintZeroStateProps> = ({
  candidateCount = 0,
  readyCount = 0,
  blockedCount = 0,
  errorCount = 0,
  apiError = null,
  onRetry,
}) => {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-dashed border-stone-300 dark:border-stone-700 bg-stone-50/50 dark:bg-stone-900/60 p-8 sm:p-10">
      <div className="relative z-10 max-w-2xl mx-auto text-center space-y-5">
        <div className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-stone-100 dark:bg-stone-800 text-emerald-600 dark:text-emerald-400 border border-stone-200 dark:border-stone-700">
          <GitBranch className="w-5 h-5" />
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-mono uppercase tracking-wider text-stone-500 dark:text-stone-400">
            <span>Procurement Wave Engine</span>
            <span aria-hidden="true"> · </span>
            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
              ISA-95 MRP Netting
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-stone-900 dark:text-stone-100 tracking-tight">
            Procurement Wave Strategy Canvas
          </h2>
          <p className="text-xs text-stone-600 dark:text-stone-400 max-w-lg mx-auto leading-relaxed">
            Select an active project above to review BOM/BOP readiness, calculate MRP netting, and plan procurement waves.
          </p>
        </div>

        {/* Live Project Integration Telemetry Strip */}
        <div className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums text-stone-600 dark:text-stone-300 border-y border-stone-200 dark:border-stone-800 py-2 px-4">
          <span>
            Active Projects:{" "}
            <strong className="text-stone-900 dark:text-stone-100">
              {candidateCount}
            </strong>
          </span>
          <span aria-hidden="true" className="text-stone-400">·</span>
          <span className="text-emerald-700 dark:text-emerald-400">
            Ready to Plan: <strong>{readyCount}</strong>
          </span>
          <span aria-hidden="true" className="text-stone-400">·</span>
          <span className={blockedCount > 0 ? "text-amber-700 dark:text-amber-400" : ""}>
            Pending Gate: <strong>{blockedCount}</strong>
          </span>
          {errorCount > 0 && (
            <>
              <span aria-hidden="true" className="text-stone-400">·</span>
              <span className="text-rose-700 dark:text-rose-400">
                Integration Errors: <strong>{errorCount}</strong>
              </span>
            </>
          )}
        </div>

        {apiError && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-start gap-2 text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Failed to load active projects from server</div>
                <div className="text-[11px] opacity-90 mt-0.5">{apiError}</div>
              </div>
            </div>
            {onRetry && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={onRetry}
                leftIcon={<RefreshCw className="w-3 h-3" />}
              >
                Retry
              </Button>
            )}
          </div>
        )}

        {/* 3 Step Workflow Summary */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1 text-left">
          <div className="p-3.5 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold font-mono text-stone-500 dark:text-stone-400">
                01
              </span>
              <Package className="w-3.5 h-3.5 text-stone-400" />
            </div>
            <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
              Select Active Project
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-snug">
              Select a project to inspect BOM, BOP, and material allocation status.
            </p>
          </div>

          <div className="p-3.5 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold font-mono text-stone-500 dark:text-stone-400">
                02
              </span>
              <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
              Verify MRP Netting
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-snug">
              Net Gross BOM against free stock, project reservations, and active PRs.
            </p>
          </div>

          <div className="p-3.5 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold font-mono text-stone-500 dark:text-stone-400">
                03
              </span>
              <Calendar className="w-3.5 h-3.5 text-stone-600 dark:text-stone-300" />
            </div>
            <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
              Submit Wave &amp; Master PR
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-snug">
              Activate Strategy Planning to schedule waves and issue Master PRs.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
