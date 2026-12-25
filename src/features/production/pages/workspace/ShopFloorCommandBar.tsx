import React from "react";
import { RefreshCw } from "lucide-react";
import { Badge, Button, Select, StatCard } from "@/shared/ui/index";
import { cn } from "@/utils/format";
import type {
  CommandCenterKpi,
  SelectOptionItem,
  ShopFloorMode,
  TerminalWot,
  UnifiedProject,
  WorkspaceSurface,
} from "./types";

interface ShopFloorCommandBarProps {
  workspaceMode: ShopFloorMode;
  activeSurface: WorkspaceSurface;
  onSelectSurface: (surface: WorkspaceSurface) => void;
  selectedProject: UnifiedProject | null;
  selectedWot: TerminalWot | null;
  onClearWot: () => void;
  terminalStationId: string;
  onStationChange: (stationId: string) => void;
  stationOptions: SelectOptionItem[];
  isOffline: boolean;
  syncQueueCount: number;
  isSyncing: boolean;
  isLoading: boolean;
  onManualSync: () => void;
  onRefresh: () => void;
  activeLineStops: any[];
  onResumeStopLine: (stopId: string, stationId: string) => void;
  // Adaptive KPI metrics
  kpi: CommandCenterKpi;
  activeCommittedCount: number;
  finishedCount: number;
  recordsToday: number;
  totalActiveWots: number;
  totalWots: number;
  openIssuesCount: number;
  activeNdpsCount: number;
  fleetAvailable: number;
  fleetTotal: number;
  fleetInUse: number;
  fleetBroken: number;
}

const SURFACE_LABELS: Record<WorkspaceSurface, string> = {
  DIRECTORY: "Production Directory",
  DOCUMENT: "Project Workspace",
  ISSUES_NDP: "Issues & NDP Control",
  FLOOR_REQUESTS: "Floor Requests",
  PLAN_VS_ACTUAL: "Plan vs Actual",
  WIP_LEDGER: "Station WIP Ledger",
  SPV_CHECKLISTS: "SPV Checklists",
  FLEET: "Machine Fleet",
  FINISHED_FGR: "Finished Orders & FGR",
};

export function ShopFloorCommandBar({
  workspaceMode,
  activeSurface,
  onSelectSurface,
  selectedProject,
  selectedWot,
  onClearWot,
  terminalStationId,
  onStationChange,
  stationOptions,
  isOffline,
  syncQueueCount,
  isSyncing,
  isLoading,
  onManualSync,
  onRefresh,
  activeLineStops,
  onResumeStopLine,
  kpi,
  activeCommittedCount,
  finishedCount,
  recordsToday,
  totalActiveWots,
  totalWots,
  openIssuesCount,
  activeNdpsCount,
  fleetAvailable,
  fleetTotal,
  fleetInUse,
  fleetBroken,
}: ShopFloorCommandBarProps) {
  return (
    <div className="space-y-3">
      {/* Minimalist Light Stone ERP Command Bar */}
      <div className="bg-white border border-stone-200 rounded-xl px-4 py-2.5 shadow-2xs flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        {/* Left: Workspace Breadcrumb */}
        <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => onSelectSurface("DIRECTORY")}
            className="font-bold text-stone-900 hover:text-stone-600 cursor-pointer"
          >
            Shop Floor
          </button>

          <span className="text-stone-300">/</span>

          {activeSurface === "DOCUMENT" && selectedProject ? (
            <>
              <button
                type="button"
                onClick={onClearWot}
                className={cn(
                  "truncate max-w-[220px] sm:max-w-[320px] font-semibold cursor-pointer",
                  selectedWot
                    ? "text-stone-600 hover:text-stone-900"
                    : "text-stone-900 font-bold",
                )}
              >
                {selectedProject.spk_number
                  ? `[${selectedProject.spk_number}] ${selectedProject.name}`
                  : selectedProject.name}
              </button>
              {selectedWot && (
                <>
                  <span className="text-stone-300">/</span>
                  <span className="font-mono font-bold text-stone-900 bg-stone-100 px-2 py-0.5 rounded-md border border-stone-200">
                    {selectedWot.display_wot_number}
                  </span>
                </>
              )}
            </>
          ) : (
            <span className="font-semibold text-stone-700">
              {SURFACE_LABELS[activeSurface]}
            </span>
          )}
        </div>

        {/* Right: Station Scope + Sync Status + Refresh */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Workstation Filter */}
          <div className="w-48 sm:w-56">
            <Select
              value={terminalStationId}
              onChange={(e) => onStationChange(e.target.value)}
              options={stationOptions}
              aria-label="Filter Active Workstation"
            />
          </div>

          {/* Offline Queue / Sync Pill */}
          {isOffline ? (
            <Badge variant="danger" size="md">
              Offline ({syncQueueCount})
            </Badge>
          ) : syncQueueCount > 0 ? (
            <Button
              variant="warning_soft"
              size="sm"
              isLoading={isSyncing}
              onClick={onManualSync}
            >
              Sync {syncQueueCount}
            </Button>
          ) : (
            <Badge variant="success" size="md" dot>
              Synced
            </Badge>
          )}

          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            onClick={onRefresh}
            disabled={isLoading}
            title="Refresh Shop Floor Workspace"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* Conditional Active Stop-Line Alert Banner */}
      {activeLineStops.length > 0 && (
        <div className="px-4 py-3 bg-rose-50 border border-rose-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-rose-900 shadow-2xs">
          <div>
            <strong className="font-bold text-rose-900 block">
              Interruption Alert: {activeLineStops.length} Station(s) Currently on STOP LINE
            </strong>
            <div className="text-xs text-rose-700 mt-0.5">
              {activeLineStops
                .map((s) => `${s.station_id} (${s.reason_code})`)
                .join(" · ")}{" "}
              — Productive station hours are currently paused.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {activeLineStops.map((s) => (
              <Button
                key={s.id}
                type="button"
                variant="danger"
                size="xs"
                onClick={() => onResumeStopLine(String(s.id), String(s.station_id))}
              >
                Resume {s.station_id}
              </Button>
            ))}
          </div>
        </div>
      )}

      {/* Adaptive 4-Column KPI Strip */}
      {workspaceMode === "OPERATOR" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <StatCard
            label="Records Today"
            value={recordsToday}
            subtitle={
              selectedWot
                ? selectedWot.display_wot_number
                : selectedProject
                  ? selectedProject.name
                  : "All active floor projects"
            }
            variant="emerald"
            isLoading={isLoading}
            onClick={() =>
              selectedProject
                ? onSelectSurface("DOCUMENT")
                : onSelectSurface("DIRECTORY")
            }
          />
          <StatCard
            label="Active WOTs"
            value={`${totalActiveWots} / ${totalWots}`}
            subtitle={`${activeCommittedCount} committed floor orders`}
            variant="info"
            isLoading={isLoading}
            onClick={() => onSelectSurface("DIRECTORY")}
          />
          <StatCard
            label="Open Issues / NDP"
            value={`${openIssuesCount} / ${activeNdpsCount}`}
            subtitle={`${openIssuesCount} open issues · ${activeNdpsCount} active NDP`}
            variant={
              activeNdpsCount > 0
                ? "danger"
                : openIssuesCount > 0
                  ? "warning"
                  : "emerald"
            }
            isLoading={isLoading}
            onClick={() => onSelectSurface("ISSUES_NDP")}
          />
          <StatCard
            label="Fleet Ready"
            value={`${fleetAvailable} / ${fleetTotal}`}
            subtitle={`${fleetInUse} in use · ${fleetBroken} halted`}
            variant={fleetBroken > 0 ? "warning" : "default"}
            isLoading={isLoading}
            onClick={() => onSelectSurface("FLEET")}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <StatCard
            label="Committed Floor Orders"
            value={activeCommittedCount}
            subtitle={`${recordsToday} daily records logged today`}
            isLoading={isLoading}
            onClick={() => onSelectSurface("DIRECTORY")}
          />
          <StatCard
            label="Running WOT Sub-Lots"
            value={kpi.running_wots_count || 0}
            subtitle={`${kpi.queued_wots_count || 0} sub-lots queued at stations`}
            isLoading={isLoading}
            onClick={() => onSelectSurface("DIRECTORY")}
          />
          <StatCard
            label="In-Process WIP Units"
            value={`${Number(kpi.total_active_wip_units || 0).toLocaleString()} PCS`}
            subtitle={`${openIssuesCount} open issues · ${activeNdpsCount} active NDP`}
            isLoading={isLoading}
            onClick={() => onSelectSurface("WIP_LEDGER")}
          />
          <StatCard
            label="Completed & FGR"
            value={finishedCount}
            subtitle="Finished runs ready for warehouse"
            isLoading={isLoading}
            onClick={() => onSelectSurface("FINISHED_FGR")}
          />
        </div>
      )}
    </div>
  );
}
