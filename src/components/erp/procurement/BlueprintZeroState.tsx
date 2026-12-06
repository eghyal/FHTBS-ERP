import React from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  FileText,
  FolderKanban,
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
  onSelectFirstReady?: () => void;
  onOpenProjectSwitcher?: () => void;
}

export const BlueprintZeroState: React.FC<BlueprintZeroStateProps> = ({
  candidateCount = 0,
  readyCount = 0,
  apiError = null,
  onRetry,
  onSelectFirstReady,
  onOpenProjectSwitcher,
}) => {
  return (
    <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-8 sm:p-10">
      <div className="max-w-xl mx-auto text-center space-y-5">
        <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 border border-stone-200 dark:border-stone-700">
          <FolderKanban className="w-5 h-5" />
        </div>

        <div className="space-y-1.5">
          <h2 className="text-lg sm:text-xl font-bold text-stone-900 dark:text-stone-100 tracking-tight">
            Choose a Manufacturing Project
          </h2>
          <p className="text-xs text-stone-600 dark:text-stone-400 max-w-md mx-auto leading-relaxed">
            Pick an active project to align material order dates with the Production Plan and issue a consolidated Master PR.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {onOpenProjectSwitcher && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={onOpenProjectSwitcher}
              leftIcon={<FolderKanban className="w-3.5 h-3.5" />}
            >
              Browse Projects ({candidateCount})
            </Button>
          )}
          {onSelectFirstReady && readyCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onSelectFirstReady}
              rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
            >
              Open Next Ready Project
            </Button>
          )}
        </div>

        {apiError && (
          <div className="rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-start gap-2 text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Unable to load projects</div>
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

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 text-left">
          <div className="p-3.5 rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-950/40 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold font-mono text-stone-500">01</span>
              <FolderKanban className="w-3.5 h-3.5 text-stone-400" />
            </div>
            <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
              Select Project
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-snug">
              View project target dates and estimated material budget.
            </p>
          </div>

          <div className="p-3.5 rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-950/40 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold font-mono text-stone-500">02</span>
              <Calendar className="w-3.5 h-3.5 text-stone-400" />
            </div>
            <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
              Schedule Waves
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-snug">
              Adjust PO release and delivery dates directly on the timeline.
            </p>
          </div>

          <div className="p-3.5 rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-950/40 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold font-mono text-stone-500">03</span>
              <FileText className="w-3.5 h-3.5 text-stone-400" />
            </div>
            <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
              Issue Master PR
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-snug">
              Verify quantities and authorize the consolidated requisition.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
