import React from "react";
import { Calendar, Lock, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { formatIDR } from "@/lib/utils";
import type {
  CandidateProject,
  ManufacturingStrategyMode,
} from "../ProcurementPlanWorkspace";
import { resolveQcBufferDays } from "@/utils/procurementCalcEngine";

interface ProcurementStandingRibbonProps {
  projectName?: string;
  spkNumber?: string | null;
  displayedSavedPlan?: {
    id: string;
    plan_code?: string;
  } | null;
  masterStartDate?: string | null;
  masterEndDate?: string | null;
  isHorizonDrifted: boolean;
  isSyncingMasterDates: boolean;
  onSyncWaveDatesToMaster: (planId: string) => void;
  strategyMode: ManufacturingStrategyMode;
  activeStrategyMode?: ManufacturingStrategyMode;
  formatStrategyLabel: (mode: ManufacturingStrategyMode) => string;
  targetOrderQty: number;
  totalWotLots: number;
  masterLotSize: number;
  criticalItemsTotal: number;
  coreItemsTotal: number;
  supportingItemsTotal: number;
  mrpSummary?: {
    gross_bom_total_qty?: number;
    warehouse_free_usable_qty?: number;
    project_allocated_qty?: number;
    safety_stock_floor_qty?: number;
    open_po_scheduled_qty?: number;
    contended_stock_items_count?: number;
    contended_items?: Array<{
      item_code: string;
      item_name: string;
      contended_by_earlier_projects_qty: number;
      earlier_projects: string[];
    }>;
  } | null;
  totalLotQty: number;
  computedWavesCount: number;
  totalEstimatedBudget: number;
  leadTimeBufferDays: number;
  canViewPrPrices?: boolean;
  taktSummary?: {
    takt_time_minutes: number | null;
    bottleneck_effective_ct_minutes: number;
    takt_utilization_pct: number;
    takt_status: "OPTIMAL" | "TIGHT" | "CAPACITY_DEFICIT";
    required_daily_output_units: number;
    line_capacity_units_per_day: number;
  } | null;
  productionLinkage?: CandidateProject["production_linkage"];
}

export const ProcurementStandingRibbon: React.FC<
  ProcurementStandingRibbonProps
> = ({
  projectName,
  spkNumber,
  displayedSavedPlan,
  masterStartDate,
  masterEndDate,
  isHorizonDrifted,
  isSyncingMasterDates,
  onSyncWaveDatesToMaster,
  strategyMode,
  activeStrategyMode,
  formatStrategyLabel,
  targetOrderQty,
  totalWotLots,
  masterLotSize,
  criticalItemsTotal,
  coreItemsTotal,
  supportingItemsTotal,
  mrpSummary,
  totalLotQty,
  computedWavesCount,
  totalEstimatedBudget,
  leadTimeBufferDays,
  canViewPrPrices = true,
  taktSummary,
  productionLinkage,
}) => {
  const safetyFloor = Number(mrpSummary?.safety_stock_floor_qty || 0);
  const openPoCredit = Number(mrpSummary?.open_po_scheduled_qty || 0);
  const contendedCount = Number(mrpSummary?.contended_stock_items_count || 0);
  const contendedTooltip =
    Array.isArray(mrpSummary?.contended_items) &&
    mrpSummary.contended_items.length > 0
      ? mrpSummary.contended_items
          .map(
            (ci) =>
              `${ci.item_code}: -${ci.contended_by_earlier_projects_qty} reserved by ${ci.earlier_projects.join(", ")}`,
          )
          .join("\n")
      : undefined;

  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 dark:divide-stone-800">
        {/* Col 1: Work Order & Master Horizon */}
        <div className="p-3 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-stone-500 dark:text-stone-400">
              Work Order Horizon
            </span>
            {displayedSavedPlan ? (
              <span className="font-mono text-[11px] text-stone-600 dark:text-stone-400 inline-flex items-center gap-1">
                <Lock className="w-3 h-3 text-stone-400" />
                {displayedSavedPlan.plan_code}
              </span>
            ) : (
              <span className="font-mono text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                Simulation
              </span>
            )}
          </div>
          <div className="text-xs font-bold text-stone-900 dark:text-stone-100 truncate">
            {projectName}
            {spkNumber && (
              <span className="font-mono text-stone-500 dark:text-stone-400 font-normal ml-1.5 tabular-nums">
                ({spkNumber})
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] font-mono tabular-nums text-stone-600 dark:text-stone-400">
            <span className="inline-flex items-center gap-1">
              <Calendar className="w-3 h-3 text-stone-400" />
              {masterStartDate
                ? `${String(masterStartDate).slice(0, 10)} → ${
                    masterEndDate
                      ? String(masterEndDate).slice(0, 10)
                      : "Open"
                  }`
                : "Unscheduled"}
            </span>
            {displayedSavedPlan && isHorizonDrifted && (
              <Button
                size="xs"
                variant="secondary"
                isLoading={isSyncingMasterDates}
                leftIcon={<RefreshCw className="w-3 h-3" />}
                onClick={() => onSyncWaveDatesToMaster(displayedSavedPlan.id)}
              >
                Sync T0
              </Button>
            )}
          </div>
        </div>

        {/* Col 2: Production WOT Lot & Cadence */}
        <div className="p-3 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-stone-500 dark:text-stone-400">
              WOT Lot Cadence
            </span>
            <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400 truncate">
              {formatStrategyLabel(activeStrategyMode || strategyMode)}
            </span>
          </div>
          <div className="text-xs font-bold font-mono tabular-nums text-stone-900 dark:text-stone-100">
            {targetOrderQty.toLocaleString("en-US")} pcs{" "}
            <span className="font-normal text-stone-500 dark:text-stone-400">
              ({totalWotLots} lots @ {masterLotSize} pcs)
            </span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-stone-600 dark:text-stone-400 pt-0.5">
            {productionLinkage ? (
              productionLinkage.schedule_source === "PRODUCTION_PLAN_SYNCED" ? (
                <>
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    Prod Plan Sync
                  </strong>{" "}
                  ({productionLinkage.synced_steps_count}/
                  {productionLinkage.total_bop_steps_count} Steps ·{" "}
                  {productionLinkage.active_wots_count} WOTs
                  {productionLinkage.active_ndps_count > 0
                    ? ` · ${productionLinkage.active_ndps_count} NDP`
                    : ""}
                  {productionLinkage.overtime_extra_hours > 0
                    ? ` · +${productionLinkage.overtime_extra_hours}h OT`
                    : ""}
                  )
                </>
              ) : (
                <>
                  BOP Baseline ({productionLinkage.total_bop_steps_count} Steps
                  {productionLinkage.production_lots_count > 0
                    ? ` · ${productionLinkage.production_lots_count} Lots`
                    : ""}
                  )
                </>
              )
            ) : (
              <>
                BOP:{" "}
                <strong className="text-stone-900 dark:text-stone-100">
                  {criticalItemsTotal} Critical
                </strong>{" "}
                · {coreItemsTotal} Core · {supportingItemsTotal} Supp
              </>
            )}
          </div>
          {taktSummary && (
            <div className="text-[11px] font-mono tabular-nums text-stone-600 dark:text-stone-400">
              Takt{" "}
              <strong
                className={
                  taktSummary.takt_status === "CAPACITY_DEFICIT"
                    ? "text-rose-700 dark:text-rose-400"
                    : taktSummary.takt_status === "TIGHT"
                      ? "text-amber-700 dark:text-amber-400"
                      : "text-emerald-700 dark:text-emerald-400"
                }
              >
                {taktSummary.takt_time_minutes !== null
                  ? `${taktSummary.takt_time_minutes}m`
                  : "Elapsed"}{" "}
                ({taktSummary.takt_utilization_pct}%)
              </strong>{" "}
              · Req {taktSummary.required_daily_output_units}/{taktSummary.line_capacity_units_per_day} u/d
            </div>
          )}
        </div>

        {/* Col 3: Plant-Wide MRP Stock Netting */}
        <div className="p-3 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-stone-500 dark:text-stone-400">
              MRP Stock Netting
            </span>
            <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
              Plant-Wide SSOT
            </span>
          </div>
          {mrpSummary ? (
            <>
              <div className="text-xs font-mono tabular-nums text-stone-900 dark:text-stone-100">
                Net Order Qty:{" "}
                <strong className="font-bold">
                  {Number(totalLotQty || 0).toLocaleString("en-US")} u
                </strong>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-stone-600 dark:text-stone-400 pt-0.5">
                Gross{" "}
                <strong className="text-stone-800 dark:text-stone-200">
                  {Number(mrpSummary.gross_bom_total_qty || 0).toLocaleString(
                    "en-US",
                  )}
                </strong>{" "}
                · Free{" "}
                <strong className="text-emerald-700 dark:text-emerald-400">
                  {Number(
                    (mrpSummary.warehouse_free_usable_qty || 0) +
                      (mrpSummary.project_allocated_qty || 0),
                  ).toLocaleString("en-US")}
                </strong>
              </div>
              {(safetyFloor > 0 || openPoCredit > 0 || contendedCount > 0) && (
                <div
                  className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400"
                  title={contendedTooltip}
                >
                  {safetyFloor > 0 && (
                    <>
                      <span>
                        Safety{" "}
                        <strong className="text-stone-700 dark:text-stone-300">
                          {safetyFloor.toLocaleString("en-US")}
                        </strong>
                      </span>
                      {(openPoCredit > 0 || contendedCount > 0) && (
                        <span aria-hidden="true"> · </span>
                      )}
                    </>
                  )}
                  {openPoCredit > 0 && (
                    <>
                      <span>
                        Open PO{" "}
                        <strong className="text-emerald-700 dark:text-emerald-400">
                          -{openPoCredit.toLocaleString("en-US")}
                        </strong>
                      </span>
                      {contendedCount > 0 && (
                        <span aria-hidden="true"> · </span>
                      )}
                    </>
                  )}
                  {contendedCount > 0 && (
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">
                      {contendedCount} Contended
                    </span>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="text-xs font-mono tabular-nums text-stone-700 dark:text-stone-300">
              Total Scheduled:{" "}
              <strong>{Number(totalLotQty || 0).toLocaleString("en-US")} u</strong>
            </div>
          )}
        </div>

        {/* Col 4: Wave Schedule & Budget */}
        <div className="p-3 space-y-1 bg-stone-50/60 dark:bg-stone-850/40">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-stone-500 dark:text-stone-400">
              Wave Budget
            </span>
            <span className="font-mono text-[11px] font-bold tabular-nums text-stone-900 dark:text-stone-100">
              {computedWavesCount} Wave{computedWavesCount > 1 ? "s" : ""}
            </span>
          </div>
          <div className="text-sm font-bold font-mono tabular-nums text-stone-900 dark:text-stone-100">
            {canViewPrPrices ? formatIDR(totalEstimatedBudget || 0) : "CONFIDENTIAL"}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400 pt-0.5">
            Prep Buffer: {leadTimeBufferDays}wd (incl.{" "}
            {resolveQcBufferDays(leadTimeBufferDays)}wd GRN/QC)
          </div>
        </div>
      </div>
    </div>
  );
};
