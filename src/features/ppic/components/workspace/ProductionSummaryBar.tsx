import React from "react";
import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Layers,
  Sliders,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import type {
  ActiveProjectItem,
  GanttPipelineItem,
} from "@/features/ppic/pages/PpicPlanningHubPage";

interface ProductionSummaryBarProps {
  project: ActiveProjectItem;
  pipeline?: GanttPipelineItem | null;
  onOpenSetupDetail: () => void;
  onOpenTelemetryModal: (
    initialTab?: "DIAGNOSTICS" | "WORKSTATION_LOAD" | "ORDER_QUEUE",
  ) => void;
}

export const ProductionSummaryBar: React.FC<ProductionSummaryBarProps> = ({
  project,
  pipeline,
  onOpenSetupDetail,
  onOpenTelemetryModal,
}) => {
  const isBopAuthorized = project.bop_status === "AUTHORIZED";
  const isCommitted = Boolean(project.is_master_set);
  const startStr =
    pipeline?.production_start ||
    (project.start_date ? String(project.start_date).slice(0, 10) : null);
  const endStr =
    pipeline?.production_end ||
    (project.due_date && project.due_date !== "2099-12-31"
      ? String(project.due_date).slice(0, 10)
      : null);

  const formattedDates = startStr
    ? `${startStr} → ${endStr || "Open"}`
    : endStr
      ? `Target Due ${endStr}`
      : "Schedule Pending";

  let statusLabel = "Ready for WOT Setup";
  let statusColor = "text-stone-700 dark:text-stone-300";
  let statusIcon = <Clock className="w-3.5 h-3.5 shrink-0" />;

  if (!isBopAuthorized) {
    statusLabel = "Awaiting Tech BOP Signoff";
    statusColor = "text-amber-700 dark:text-amber-400";
    statusIcon = <Clock className="w-3.5 h-3.5 shrink-0" />;
  } else if (project.risk_level === "CRITICAL_DELAY") {
    statusLabel = "Schedule Delay Risk";
    statusColor = "text-rose-700 dark:text-rose-400";
    statusIcon = <AlertTriangle className="w-3.5 h-3.5 shrink-0" />;
  } else if (project.risk_level === "AT_RISK") {
    statusLabel = "Tight Material Window";
    statusColor = "text-amber-700 dark:text-amber-400";
    statusIcon = <AlertTriangle className="w-3.5 h-3.5 shrink-0" />;
  } else if (isCommitted) {
    statusLabel = "Committed to Shop Floor";
    statusColor = "text-emerald-700 dark:text-emerald-400";
    statusIcon = <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />;
  }

  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl px-4 py-3.5 space-y-3">
      {/* Top Row: Project Identity + Primary Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2 className="text-base font-bold text-stone-900 dark:text-stone-100 truncate">
              {project.name}
            </h2>
            {project.spk_number && (
              <span className="font-mono text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                {project.spk_number}
              </span>
            )}
            {project.customer_name && (
              <span className="text-xs text-stone-400 dark:text-stone-500">
                · {project.customer_name}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 font-semibold ${statusColor}`}
            >
              {statusIcon}
              {statusLabel}
            </span>
            <span
              aria-hidden="true"
              className="text-stone-300 dark:text-stone-700"
            >
              ·
            </span>
            <button
              type="button"
              onClick={() => onOpenTelemetryModal("DIAGNOSTICS")}
              className="text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 underline underline-offset-2 cursor-pointer"
            >
              View Takt &amp; Station Telemetry
            </button>
          </div>
        </div>

        {/* Strictly 2 Calm Contextual Actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="outline"
            leftIcon={<Activity className="w-3.5 h-3.5" />}
            onClick={() => onOpenTelemetryModal("WORKSTATION_LOAD")}
          >
            Capacity &amp; Queue
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            leftIcon={<Sliders className="w-3.5 h-3.5" />}
            onClick={onOpenSetupDetail}
          >
            {isCommitted ? "Review WOT Setup" : "Setup & Commit WOT"}
          </Button>
        </div>
      </div>

      {/* Bottom Strip: Strictly Dates, WOT Batches, and Status */}
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 dark:divide-stone-800 border-t border-stone-200 dark:border-stone-800 pt-3">
        <div className="pb-2 sm:pb-0 sm:pr-4">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
            Production Window &amp; NTP Deadline
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
            <Calendar className="w-3.5 h-3.5 text-stone-400 shrink-0" />
            <span>{formattedDates}</span>
            {project.due_date && project.due_date !== "2099-12-31" && (
              <span className="text-stone-400 font-normal">
                · Due {String(project.due_date).slice(0, 10)}
              </span>
            )}
          </div>
        </div>

        <div className="py-2 sm:py-0 sm:px-4">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
            Target Output &amp; WOT Batches
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs font-mono font-bold tabular-nums text-stone-900 dark:text-stone-100">
            <Layers className="w-3.5 h-3.5 text-stone-400 shrink-0" />
            <span>
              {Number(project.qty || 0).toLocaleString()} {project.uom || "PCS"}
            </span>
            <span className="text-stone-400 dark:text-stone-500 font-normal">
              ·{" "}
              {isCommitted
                ? `${project.wot_count || 1} WOT (Lot ${project.lot_size || 1})`
                : "Lot setup pending"}
            </span>
          </div>
        </div>

        <div className="pt-2 sm:pt-0 sm:pl-4">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
            Execution Progress
          </div>
          <div className="mt-0.5 text-xs font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
            {project.overall_progress || 0}% Complete
            <span className="text-stone-400 dark:text-stone-500 font-normal ml-1.5">
              · {project.completed_wot_count || 0}/{project.wot_count || 0} WOT Done
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
