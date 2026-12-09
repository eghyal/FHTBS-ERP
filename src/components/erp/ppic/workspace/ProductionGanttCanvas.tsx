import React from "react";
import {
  Activity,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  Factory,
  Flag,
  Layers,
  ShieldCheck,
  ShoppingCart,
  Sliders,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { cn } from "@/utils/format";
import type { GanttPipelineItem } from "@/pages/erp/ppic/PpicPlanningHubPage";

interface DayColumn {
  dateStr: string;
  label: string;
  dayNum: string;
  isToday: boolean;
  isWeekend: boolean;
}

interface ProductionGanttCanvasProps {
  items: GanttPipelineItem[];
  days: DayColumn[];
  todayPct: number;
  toPct: (dateStr?: string) => number;
  toBarStyle: (
    startStr?: string,
    endStr?: string,
  ) => { left: string; width: string };
  ganttTrackFilter: "ALL" | "PRODUCTION" | "PROCUREMENT";
  onChangeTrackFilter: (next: "ALL" | "PRODUCTION" | "PROCUREMENT") => void;
  ganttHorizonDays: number;
  onChangeHorizonDays: (days: number) => void;
  showAllProjects: boolean;
  onToggleShowAllProjects: () => void;
  allProjectsCount: number;
  vendorDelaySimDays: number;
  expandedGanttProjects: Record<string, boolean>;
  onToggleExpandProject: (projectId: string) => void;
  onSelectProjectSetup: (projectId: string) => void;
  onOpenTelemetryModal: () => void;
}

export const ProductionGanttCanvas: React.FC<ProductionGanttCanvasProps> = ({
  items,
  days,
  todayPct,
  toPct,
  toBarStyle,
  ganttTrackFilter,
  onChangeTrackFilter,
  ganttHorizonDays,
  onChangeHorizonDays,
  showAllProjects,
  onToggleShowAllProjects,
  allProjectsCount,
  vendorDelaySimDays,
  expandedGanttProjects,
  onToggleExpandProject,
  onSelectProjectSetup,
  onOpenTelemetryModal,
}) => {
  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden">
      {/* Calm Command Toolbar */}
      <div className="px-4 py-3 border-b border-stone-200 dark:border-stone-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarRange className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
              Schedule Timeline
            </h3>
            <span className="font-mono text-xs text-stone-500 dark:text-stone-400 tabular-nums">
              · {items.length} pipeline{items.length === 1 ? "" : "s"}
            </span>
            {vendorDelaySimDays > 0 && (
              <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                · Slip Sim +{vendorDelaySimDays}d active
              </span>
            )}
          </div>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
            Align production BOP workstation stages and WOT batches with material delivery waves.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Track Filter Segmented Bar */}
          <div className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-stone-100 dark:bg-stone-800">
            {(
              [
                { id: "ALL", label: "Dual Track" },
                { id: "PRODUCTION", label: "Production" },
                { id: "PROCUREMENT", label: "Materials" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeTrackFilter(opt.id)}
                className={cn(
                  "px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer",
                  ganttTrackFilter === opt.id
                    ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-2xs"
                    : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Horizon Selector */}
          <div className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-stone-100 dark:bg-stone-800">
            {[14, 21, 30].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => onChangeHorizonDays(d)}
                className={cn(
                  "px-2 py-1 rounded-md font-mono text-xs font-semibold tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer",
                  ganttHorizonDays === d
                    ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-2xs"
                    : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100",
                )}
              >
                {d}D
              </button>
            ))}
          </div>

          {allProjectsCount > 1 && (
            <Button
              type="button"
              size="xs"
              variant={showAllProjects ? "secondary" : "outline"}
              onClick={onToggleShowAllProjects}
              className="whitespace-nowrap shrink-0"
            >
              {showAllProjects ? "Selected Only" : `All Orders (${allProjectsCount})`}
            </Button>
          )}

          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={onOpenTelemetryModal}
            leftIcon={<Activity className="w-3.5 h-3.5" />}
            className="whitespace-nowrap shrink-0"
          >
            Telemetry &amp; Slip Sim
          </Button>
        </div>
      </div>

      {/* Quiet Color Legend Strip */}
      <div className="px-4 py-2 bg-stone-50/70 dark:bg-stone-900/60 border-b border-stone-200/80 dark:border-stone-800 flex flex-wrap items-center justify-between gap-3 text-[11px] text-stone-500 dark:text-stone-400">
        <span>
          Click a row chevron to expand BOP workstation stages and material wave windows.
        </span>
        <div className="flex flex-wrap items-center gap-3 font-medium text-stone-600 dark:text-stone-300">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block shrink-0" />
            <span>Production</span>
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-600 inline-block shrink-0" />
            <span>Material Wave</span>
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-xs bg-stone-800 dark:bg-stone-300 inline-block shrink-0" />
            <span>QC Gate</span>
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Flag className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span>Deadline</span>
          </span>
        </div>
      </div>

      {/* Gantt Timeline Body */}
      {items.length === 0 ? (
        <div className="p-8 sm:p-10">
          <EmptyState
            icon={<CalendarRange className="w-6 h-6 text-stone-400" />}
            title="No Authorized Schedule Pipeline"
            description="Authorize Engineering BOP for this order first, then configure its WOT batches and dates."
          />
        </div>
      ) : (
        <div className="overflow-x-auto custom-scrollbar">
          <div className="min-w-[920px]">
            {/* Calendar Header Row */}
            <div className="grid grid-cols-12 border-b border-stone-200 dark:border-stone-800 bg-stone-50/90 dark:bg-stone-900 text-[11px] font-mono font-bold text-stone-500 dark:text-stone-400">
              <div className="col-span-4 px-4 py-2.5 border-r border-stone-200 dark:border-stone-800 flex items-center justify-between uppercase tracking-wider">
                <span>Order &amp; Process Track</span>
                <span>Batch / Dates</span>
              </div>
              <div
                className="col-span-8 relative grid"
                style={{
                  gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
                }}
              >
                {days.map((d) => (
                  <div
                    key={d.dateStr}
                    className={cn(
                      "py-1.5 text-center border-r border-stone-200/60 dark:border-stone-800 last:border-r-0 select-none tabular-nums",
                      d.isToday
                        ? "bg-amber-100/80 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 font-bold"
                        : d.isWeekend
                          ? "bg-stone-200/40 dark:bg-stone-800/50 text-stone-400"
                          : "text-stone-600 dark:text-stone-300",
                    )}
                  >
                    <div className="text-[10px] uppercase leading-tight">
                      {d.label}
                    </div>
                    <div className="text-[11px] leading-tight">{d.dayNum}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Project Pipeline Rows */}
            <div className="divide-y divide-stone-200 dark:divide-stone-800">
              {items.map((item) => {
                const isExpanded =
                  items.length === 1
                    ? expandedGanttProjects[item.project_id] !== false
                    : Boolean(expandedGanttProjects[item.project_id]);
                const prodBarStyle = toBarStyle(
                  item.production_start,
                  item.production_end,
                );
                const deadlinePct = toPct(item.due_date);

                return (
                  <div
                    key={item.project_id}
                    className="cv-row bg-white dark:bg-stone-900"
                  >
                    {/* Parent Project Summary Row */}
                    <div className="grid grid-cols-12 hover:bg-stone-50/70 dark:hover:bg-stone-800/40 transition-colors">
                      {/* Left Info Pane */}
                      <div className="col-span-4 px-4 py-3 border-r border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() =>
                              onToggleExpandProject(item.project_id)
                            }
                            className="mt-0.5 shrink-0"
                            title="Expand/Collapse BOP stages & material waves"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                          </Button>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="font-mono font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                                {item.spk_number}
                              </span>
                              <span className="text-stone-300 dark:text-stone-700">
                                ·
                              </span>
                              <span
                                className={cn(
                                  "font-semibold",
                                  item.is_master_set
                                    ? "text-emerald-700 dark:text-emerald-400"
                                    : "text-amber-700 dark:text-amber-400",
                                )}
                              >
                                {item.is_master_set ? "Committed" : "Draft Setup"}
                              </span>
                            </div>
                            <div
                              onClick={() =>
                                onSelectProjectSetup(item.project_id)
                              }
                              className="text-xs font-semibold text-stone-800 dark:text-stone-200 hover:underline truncate cursor-pointer mt-0.5"
                            >
                              {item.project_name}
                            </div>
                            <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums mt-0.5">
                              {Number(item.qty || 0).toLocaleString()} {item.uom} ·{" "}
                              {item.wot_count || 1} WOT (Lot {item.lot_size})
                            </div>
                          </div>
                        </div>

                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => onSelectProjectSetup(item.project_id)}
                          leftIcon={<Sliders className="w-3 h-3" />}
                          className="shrink-0"
                        >
                          Setup
                        </Button>
                      </div>

                      {/* Right Timeline Pane */}
                      <div className="col-span-8 relative py-2.5 px-0 flex flex-col justify-center gap-2">
                        {/* Grid Lines */}
                        <div
                          className="absolute inset-0 grid pointer-events-none"
                          style={{
                            gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
                          }}
                        >
                          {days.map((d) => (
                            <div
                              key={d.dateStr}
                              className={cn(
                                "border-r border-stone-100 dark:border-stone-800/70 last:border-r-0 h-full",
                                d.isWeekend &&
                                  "bg-stone-50/70 dark:bg-stone-800/30",
                              )}
                            />
                          ))}
                        </div>

                        {/* Live TODAY Marker */}
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-amber-500/80 z-10 pointer-events-none"
                          style={{ left: `${todayPct}%` }}
                        />

                        {/* Deadline Marker */}
                        <div
                          className="absolute top-1 bottom-1 w-0.5 bg-rose-500/70 z-10 pointer-events-none"
                          style={{ left: `${deadlinePct}%` }}
                          title={`Deadline: ${item.due_date}`}
                        >
                          <Flag className="w-3.5 h-3.5 text-rose-600 -ml-0.5 -mt-0.5" />
                        </div>

                        {/* Track 1: Material Delivery Waves */}
                        {(ganttTrackFilter === "ALL" ||
                          ganttTrackFilter === "PROCUREMENT") &&
                          item.procurement_bars.length > 0 && (
                            <div className="relative h-6 w-full">
                              {item.procurement_bars.map((pBar) => {
                                const st = toBarStyle(
                                  pBar.start_date,
                                  pBar.end_date,
                                );
                                return (
                                  <div
                                    key={pBar.id}
                                    style={st}
                                    title={`Materials: ${pBar.label} (${pBar.start_date} → ${pBar.end_date})`}
                                    className="absolute top-0 h-6 rounded-md bg-amber-600 text-white px-2 flex items-center justify-between text-[11px] font-medium shadow-2xs overflow-hidden whitespace-nowrap z-20"
                                  >
                                    <span className="inline-flex items-center gap-1.5 truncate">
                                      <ShoppingCart className="w-3.5 h-3.5 shrink-0" />
                                      <span className="font-mono font-bold">
                                        {pBar.doc_ref}
                                      </span>
                                      <span className="opacity-90 truncate">
                                        · {pBar.label}
                                      </span>
                                    </span>
                                    <span className="font-mono text-[10px] bg-black/15 px-1.5 rounded ml-1 shrink-0 tabular-nums">
                                      {pBar.status}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                        {/* Track 2: Production Window */}
                        {(ganttTrackFilter === "ALL" ||
                          ganttTrackFilter === "PRODUCTION") && (
                          <div className="relative h-6 w-full">
                            <div
                              onClick={() =>
                                onSelectProjectSetup(item.project_id)
                              }
                              style={prodBarStyle}
                              title={`Production: ${item.production_start} → ${item.production_end} (${item.overall_progress}% Complete)`}
                              className={cn(
                                "absolute top-0 h-6 rounded-md text-white px-2 flex items-center justify-between text-[11px] font-medium shadow-2xs cursor-pointer overflow-hidden whitespace-nowrap z-20 transition-colors",
                                item.risk_level === "CRITICAL_DELAY"
                                  ? "bg-rose-600 hover:bg-rose-700"
                                  : item.is_master_set
                                    ? "bg-emerald-600 hover:bg-emerald-700"
                                    : "bg-stone-700 hover:bg-stone-800",
                              )}
                            >
                              <span className="inline-flex items-center gap-1.5 truncate">
                                <Factory className="w-3.5 h-3.5 shrink-0" />
                                <span className="font-semibold">
                                  Production ({item.wot_count || 1} WOT · Lot{" "}
                                  {item.lot_size})
                                </span>
                              </span>
                              <span className="font-mono text-[10px] bg-black/15 px-1.5 rounded ml-1 shrink-0 tabular-nums">
                                {item.overall_progress}%
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Calm Expanded Sub-Tracks: BOP Workstation Stages & Material Waves */}
                    {isExpanded && (
                      <div className="bg-stone-50/70 dark:bg-stone-900/50 border-t border-stone-200/70 dark:border-stone-800 divide-y divide-stone-200/50 dark:divide-stone-800/70">
                        {(ganttTrackFilter === "ALL" ||
                          ganttTrackFilter === "PROCUREMENT") &&
                          item.procurement_bars.map((pBar) => {
                            const st = toBarStyle(
                              pBar.start_date,
                              pBar.end_date,
                            );
                            return (
                              <div
                                key={`sub-proc-${pBar.id}`}
                                className="grid grid-cols-12 text-xs"
                              >
                                <div className="col-span-4 pl-10 pr-4 py-2 border-r border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2 text-stone-800 dark:text-stone-200">
                                  <span className="truncate flex items-center gap-1.5">
                                    <ShoppingCart className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                    <span className="truncate font-medium">
                                      {pBar.label}
                                    </span>
                                  </span>
                                  <span className="font-mono text-[11px] text-amber-800 dark:text-amber-300 shrink-0 tabular-nums">
                                    {pBar.wot_lot_range}
                                  </span>
                                </div>
                                <div className="col-span-8 relative py-2">
                                  <div
                                    style={st}
                                    className="relative h-5 rounded bg-amber-50 dark:bg-amber-950/50 border border-amber-300/90 dark:border-amber-800 text-amber-900 dark:text-amber-200 px-2 flex items-center justify-between text-[11px] font-mono tabular-nums overflow-hidden whitespace-nowrap"
                                  >
                                    <span>
                                      {pBar.start_date} → {pBar.end_date}
                                    </span>
                                    <span className="font-bold">
                                      {pBar.doc_ref}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}

                        {(ganttTrackFilter === "ALL" ||
                          ganttTrackFilter === "PRODUCTION") &&
                          item.bop_bars.map((bBar) => {
                            const st = toBarStyle(
                              bBar.start_date,
                              bBar.end_date,
                            );
                            const isQcGate = Boolean(bBar.is_qc_gate);
                            return (
                              <div
                                key={`sub-bop-${bBar.id}`}
                                className={cn(
                                  "grid grid-cols-12 text-xs",
                                  isQcGate &&
                                    "bg-stone-100/70 dark:bg-stone-800/40",
                                )}
                              >
                                <div className="col-span-4 pl-10 pr-4 py-2 border-r border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2 text-stone-700 dark:text-stone-300">
                                  <span className="truncate flex items-center gap-1.5">
                                    {isQcGate ? (
                                      <ShieldCheck className="w-3.5 h-3.5 text-stone-800 dark:text-stone-200 shrink-0" />
                                    ) : (
                                      <Layers className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    )}
                                    <span className="font-mono text-[11px] font-bold tabular-nums">
                                      #{bBar.step_sequence}
                                    </span>
                                    <span className="truncate font-medium">
                                      {bBar.process_name}
                                    </span>
                                  </span>
                                  <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400 shrink-0">
                                    {bBar.station_name}
                                  </span>
                                </div>
                                <div className="col-span-8 relative py-2">
                                  <div
                                    style={st}
                                    className={cn(
                                      "relative h-5 rounded px-2 flex items-center justify-between text-[11px] font-mono tabular-nums overflow-hidden whitespace-nowrap border",
                                      bBar.status === "COMPLETED"
                                        ? "bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200"
                                        : isQcGate
                                          ? "bg-stone-900 dark:bg-stone-200 border-stone-900 dark:border-stone-300 text-white dark:text-stone-900"
                                          : "bg-stone-100 dark:bg-stone-800 border-stone-300 dark:border-stone-700 text-stone-800 dark:text-stone-200",
                                    )}
                                  >
                                    <span>
                                      {bBar.start_date} → {bBar.end_date}
                                    </span>
                                    <span className="font-bold">
                                      {isQcGate
                                        ? `QC GATE (${bBar.status})`
                                        : bBar.status}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
