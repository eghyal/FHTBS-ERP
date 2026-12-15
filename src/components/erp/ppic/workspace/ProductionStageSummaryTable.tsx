import React, { memo } from "react";
import {
  Activity,
  CheckCircle2,
  Clock,
  Cpu,
  Layers,
  ListChecks,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/Table";
import {
  useVirtualTableRows,
  VirtualSpacerRow,
} from "@/components/ui/VirtualizedTable";
import type {
  ActiveProjectItem,
  GanttPipelineItem,
} from "@/pages/erp/ppic/PpicPlanningHubPage";
import type { ProductionTelemetryTab } from "./ProductionTelemetryModal";

interface ProductionStageSummaryTableProps {
  project: ActiveProjectItem;
  pipeline?: GanttPipelineItem | null;
  onOpenTelemetryModal: (tab: ProductionTelemetryTab) => void;
  onOpenProjectSetup: () => void;
}

function renderStageStatus(status: string) {
  const upper = String(status || "").toUpperCase();
  if (upper === "COMPLETED" || upper === "FINISHED") {
    return (
      <span className="inline-flex items-center justify-end gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        Completed
      </span>
    );
  }
  if (upper === "IN_PROGRESS" || upper === "RUNNING") {
    return (
      <span className="inline-flex items-center justify-end gap-1 text-amber-700 dark:text-amber-400 font-semibold">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        In Progress
      </span>
    );
  }
  return (
    <span className="text-stone-500 dark:text-stone-400">
      {upper || "Scheduled"}
    </span>
  );
}

const StageSummaryRow = memo(function StageSummaryRow({
  bar,
  onOpenProjectSetup,
}: {
  bar: GanttPipelineItem["bop_bars"][number];
  onOpenProjectSetup: () => void;
}) {
  return (
    <TableRow
      onClick={onOpenProjectSetup}
      className="cursor-pointer hover:bg-stone-50/80 dark:hover:bg-stone-850/40"
    >
      <TableCell className="font-mono text-xs font-bold text-stone-600 dark:text-stone-300 tabular-nums">
        #{bar.step_sequence}
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900 dark:text-stone-100">
          {bar.is_qc_gate && (
            <ShieldCheck className="w-3.5 h-3.5 text-stone-700 dark:text-stone-300 shrink-0" />
          )}
          <span>{bar.process_name}</span>
        </div>
      </TableCell>
      <TableCell className="font-mono text-xs text-stone-700 dark:text-stone-300">
        {bar.station_name}
      </TableCell>
      <TableCell className="text-right font-mono text-xs text-stone-800 dark:text-stone-200 tabular-nums whitespace-nowrap">
        {bar.start_date} → {bar.end_date}
      </TableCell>
      <TableCell className="text-right text-xs">
        {renderStageStatus(bar.status)}
      </TableCell>
    </TableRow>
  );
});

export const ProductionStageSummaryTable: React.FC<
  ProductionStageSummaryTableProps
> = memo(function ProductionStageSummaryTable({
  project,
  pipeline,
  onOpenTelemetryModal,
  onOpenProjectSetup,
}) {
  const bopBars = pipeline?.bop_bars || [];
  const {
    scrollRef,
    isVirtualized,
    virtualItems,
    paddingTop,
    paddingBottom,
  } = useVirtualTableRows({
    count: bopBars.length,
    estimateSize: 48,
    overscan: 8,
    threshold: 40,
  });

  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden">
      {/* Clean Header */}
      <div className="px-4 py-3 border-b border-stone-200 dark:border-stone-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <Layers className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
              Routing Stages &amp; WOT Schedule
            </h3>
            <span className="font-mono text-xs text-stone-500 dark:text-stone-400 tabular-nums">
              · {project.spk_number || project.id}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-500 dark:text-stone-400 font-mono tabular-nums">
            <span>
              {bopBars.length} routing stage{bopBars.length === 1 ? "" : "s"}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {project.is_master_set
                ? `${project.wot_count || 1} WOT batches (Lot ${project.lot_size || 1})`
                : "WOT batches awaiting setup"}
            </span>
          </div>
        </div>

        {/* Clean Floating Modal Triggers (matching MasterPrSummaryTable) */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onOpenTelemetryModal("DIAGNOSTICS")}
            leftIcon={<Activity className="w-3.5 h-3.5" />}
          >
            Takt &amp; Slip Sim
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onOpenTelemetryModal("WORKSTATION_LOAD")}
            leftIcon={<Cpu className="w-3.5 h-3.5" />}
          >
            Workstation Load
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onOpenTelemetryModal("ORDER_QUEUE")}
            leftIcon={<ListChecks className="w-3.5 h-3.5" />}
          >
            All Orders Queue
          </Button>
        </div>
      </div>

      {/* Clean Dates & Stage Table */}
      <Table
        unbordered
        wrapperRef={isVirtualized ? scrollRef : undefined}
        wrapperClassName={isVirtualized ? "max-h-[65vh] overflow-y-auto" : undefined}
        preventLenis={isVirtualized}
      >
        <TableHeader>
          <TableRow hoverable={false}>
            <TableHead className="w-20">Step</TableHead>
            <TableHead>Process Stage</TableHead>
            <TableHead>Workstation</TableHead>
            <TableHead className="text-right">Planned Schedule</TableHead>
            <TableHead className="text-right">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody disableRowContainment={isVirtualized}>
          {bopBars.length === 0 ? (
            <TableEmpty
              colSpan={5}
              message={
                project.bop_status !== "AUTHORIZED"
                  ? "Engineering BOP routing must be authorized before production stages appear."
                  : "Open Setup & Commit WOT to generate stage dates for this manufacturing order."
              }
              action={
                project.bop_status === "AUTHORIZED" ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={onOpenProjectSetup}
                  >
                    Configure WOT &amp; Stages
                  </Button>
                ) : undefined
              }
            />
          ) : isVirtualized ? (
            <>
              <VirtualSpacerRow height={paddingTop} colSpan={5} />
              {virtualItems.map((vRow) => {
                const bar = bopBars[vRow.index];
                if (!bar) return null;
                return (
                  <StageSummaryRow
                    key={bar.id}
                    bar={bar}
                    onOpenProjectSetup={onOpenProjectSetup}
                  />
                );
              })}
              <VirtualSpacerRow height={paddingBottom} colSpan={5} />
            </>
          ) : (
            bopBars.map((bar) => (
              <StageSummaryRow
                key={bar.id}
                bar={bar}
                onOpenProjectSetup={onOpenProjectSetup}
              />
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
});
