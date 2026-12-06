import React from "react";
import { Check, FolderKanban, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";

export type ProcurementStepNumber = 1 | 2 | 3;

interface GuidedStepBarProps {
  activeStep: ProcurementStepNumber;
  hasProject: boolean;
  hasPlanData: boolean;
  isPrIssued: boolean;
  projectName?: string;
  spkNumber?: string | null;
  candidateCount: number;
  isLoading: boolean;
  onOpenProjectSwitcher: () => void;
  onJumpToGantt: () => void;
  onJumpToMasterPr: () => void;
  onRefresh: () => void;
}

export const GuidedStepBar: React.FC<GuidedStepBarProps> = ({
  activeStep,
  hasProject,
  hasPlanData,
  isPrIssued,
  projectName,
  spkNumber,
  candidateCount,
  isLoading,
  onOpenProjectSwitcher,
  onJumpToGantt,
  onJumpToMasterPr,
  onRefresh,
}) => {
  const steps: Array<{
    num: ProcurementStepNumber;
    title: string;
    subtitle: string;
    isDone: boolean;
    canClick: boolean;
    onClick: () => void;
  }> = [
    {
      num: 1,
      title: "Select Project",
      subtitle: hasProject
        ? spkNumber
          ? `${spkNumber} · ${projectName || "Active Project"}`
          : projectName || "Project Selected"
        : `${candidateCount} active project${candidateCount === 1 ? "" : "s"}`,
      isDone: hasProject && activeStep > 1,
      canClick: true,
      onClick: onOpenProjectSwitcher,
    },
    {
      num: 2,
      title: "Schedule Waves",
      subtitle: hasPlanData
        ? "Align order & floor dates"
        : "Waiting for project",
      isDone: isPrIssued || activeStep > 2,
      canClick: hasPlanData,
      onClick: onJumpToGantt,
    },
    {
      num: 3,
      title: "Issue Master PR",
      subtitle: isPrIssued
        ? "Master PR ready / drafted"
        : "Review items & issue PR",
      isDone: false,
      canClick: hasPlanData,
      onClick: onJumpToMasterPr,
    },
  ];

  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 flex-1 min-w-0">
        {steps.map((step) => {
          const isCurrent = activeStep === step.num;
          return (
            <button
              key={step.num}
              type="button"
              disabled={!step.canClick}
              onClick={step.onClick}
              className={`group text-left px-3 py-2 rounded-lg border transition-colors flex items-center gap-2.5 min-w-0 ${
                step.canClick ? "cursor-pointer" : "cursor-default opacity-60"
              } ${
                isCurrent
                  ? "bg-stone-50 dark:bg-stone-850 border-stone-300 dark:border-stone-700"
                  : step.isDone
                    ? "bg-white dark:bg-stone-900 border-stone-200/80 dark:border-stone-800 hover:bg-stone-50 dark:hover:bg-stone-850/60"
                    : "bg-white dark:bg-stone-900 border-transparent hover:border-stone-200 dark:hover:border-stone-800"
              }`}
            >
              <span
                className={`w-6 h-6 rounded-md text-xs font-mono font-bold tabular-nums flex items-center justify-center shrink-0 border transition-colors ${
                  step.isDone
                    ? "bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400"
                    : isCurrent
                      ? "bg-stone-900 dark:bg-stone-100 border-stone-900 dark:border-stone-100 text-white dark:text-stone-900"
                      : "bg-stone-100 dark:bg-stone-800 border-stone-200 dark:border-stone-700 text-stone-500 dark:text-stone-400"
                }`}
              >
                {step.isDone ? <Check className="w-3.5 h-3.5" /> : step.num}
              </span>
              <div className="min-w-0 flex-1">
                <div
                  className={`text-xs font-semibold truncate ${
                    isCurrent || step.isDone
                      ? "text-stone-900 dark:text-stone-100"
                      : "text-stone-600 dark:text-stone-400"
                  }`}
                >
                  {step.title}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
                  {step.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2 shrink-0 justify-end">
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={onOpenProjectSwitcher}
          leftIcon={<FolderKanban className="w-3.5 h-3.5" />}
          className="whitespace-nowrap shrink-0"
        >
          {hasProject ? "Switch Project" : "Choose Project"}
          {candidateCount > 0 ? ` (${candidateCount})` : ""}
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          onClick={onRefresh}
          disabled={isLoading}
          title="Refresh active projects & schedule"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-stone-500 ${isLoading ? "animate-spin" : ""}`}
          />
        </Button>
      </div>
    </div>
  );
};
