import React from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  RefreshCw,
  RotateCcw,
  Scale,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { ProcurementReconciliationSummary } from "@/utils/procurementCalcEngine";
import {
  WaveBottleneckInsightPanel,
  WaveBottleneckMetric,
} from "../WaveBottleneckInsightPanel";

interface UnallocatedBomItem {
  bom_id: string;
  item_code: string;
  item_name: string;
  uom: string;
  unallocated_qty: number;
}

interface ContendedItemInfo {
  item_id: string;
  item_code: string;
  item_name: string;
  contended_by_earlier_projects_qty: number;
  nettable_for_this_project_qty: number;
  earlier_projects: string[];
}

interface ExceptionTriageStripProps {
  liveBottleneckMetrics: WaveBottleneckMetric[];
  computedWavesCount: number;
  masterStartDate?: string | null;
  masterEndDate?: string | null;
  earliestFeasibleStart?: string | null;
  taktSummary?: {
    takt_time_minutes: number | null;
    takt_utilization_pct: number;
    takt_status: "OPTIMAL" | "TIGHT" | "CAPACITY_DEFICIT";
    required_daily_output_units: number;
    line_capacity_units_per_day: number;
    recommended_mitigation?: string;
  } | null;
  reconciliationSummary: ProcurementReconciliationSummary;
  unallocatedBomItems: UnallocatedBomItem[];
  contendedItems?: ContendedItemInfo[];
  expediteLinesCount: number;
  isHorizonDrifted: boolean;
  isSyncingMasterDates: boolean;
  displayedSavedPlan: any;
  masterPrStatus: string;
  isRevisionEditMode: boolean;
  isSaving: boolean;
  isRebalancingQty: boolean;
  isExpanded: boolean;
  onToggleExpanded: () => void;
  onAutoRealignFeasible: () => void;
  onResetDatesToBaseline: () => void;
  onRebalanceQuantities: () => void;
  onOpenReconciliationTab: () => void;
  onSyncWaveDatesToMaster: (planId: string) => void;
  onUnlockForRevisionEdit: () => void;
  onResubmitRevision: () => void;
}

export const ExceptionTriageStrip: React.FC<ExceptionTriageStripProps> = ({
  liveBottleneckMetrics,
  computedWavesCount,
  masterStartDate,
  masterEndDate,
  earliestFeasibleStart,
  taktSummary,
  reconciliationSummary,
  unallocatedBomItems,
  contendedItems = [],
  expediteLinesCount,
  isHorizonDrifted,
  isSyncingMasterDates,
  displayedSavedPlan,
  masterPrStatus,
  isRevisionEditMode,
  isSaving,
  isRebalancingQty,
  isExpanded,
  onToggleExpanded,
  onAutoRealignFeasible,
  onResetDatesToBaseline,
  onRebalanceQuantities,
  onOpenReconciliationTab,
  onSyncWaveDatesToMaster,
  onUnlockForRevisionEdit,
  onResubmitRevision,
}) => {
  const criticalMetrics = liveBottleneckMetrics.filter(
    (m) => m.severity === "CRITICAL",
  );
  const warningMetrics = liveBottleneckMetrics.filter(
    (m) => m.severity === "WARNING",
  );

  const isRevisionFlagged =
    displayedSavedPlan?.status === "REVISION" ||
    masterPrStatus === "REVISION" ||
    isRevisionEditMode;

  const isUnreconciled =
    reconciliationSummary.rows.length > 0 &&
    !reconciliationSummary.isFullyReconciled;

  const hasGateBlock = unallocatedBomItems.length > 0;
  const hasLateStarvation = criticalMetrics.length > 0;
  const hasCompressedBuffer = !hasLateStarvation && warningMetrics.length > 0;
  const hasTaktDeficit = taktSummary?.takt_status === "CAPACITY_DEFICIT";
  const hasContention = contendedItems.length > 0;

  const hasCritical = hasLateStarvation || isUnreconciled;
  const hasAttention =
    hasGateBlock ||
    isRevisionFlagged ||
    expediteLinesCount > 0 ||
    hasCompressedBuffer ||
    hasTaktDeficit ||
    hasContention ||
    isHorizonDrifted;

  const containerTone = hasCritical
    ? "border-rose-300 dark:border-rose-900 bg-rose-50/60 dark:bg-rose-950/25"
    : hasAttention
      ? "border-amber-300 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20"
      : "border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900";

  return (
    <div className={`rounded-xl border overflow-hidden transition-colors ${containerTone}`}>
      {/* Primary Single-Row Triage Header */}
      <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div
          onClick={onToggleExpanded}
          className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0 cursor-pointer select-none flex-1"
        >
          {hasCritical ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-rose-800 dark:text-rose-300 whitespace-nowrap">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
              Action Required
            </span>
          ) : hasAttention ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-amber-800 dark:text-amber-300 whitespace-nowrap">
              <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              MRP Exceptions
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-emerald-800 dark:text-emerald-400 whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              Schedule &amp; Reconciliation Nominal ({computedWavesCount} Waves)
            </span>
          )}

          {/* Inline Exception Tokens (Unboxed Carbon Typography with · separators) */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums text-[11px] text-stone-700 dark:text-stone-300">
            {isRevisionFlagged && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="text-amber-800 dark:text-amber-300 font-bold">
                  {isRevisionEditMode
                    ? "Revision Edit Active"
                    : "Returned for Revision"}
                </span>
              </>
            )}

            {hasGateBlock && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="text-amber-800 dark:text-amber-300 font-semibold">
                  {unallocatedBomItems.length} Unallocated BOM Item(s)
                </span>
              </>
            )}

            {isUnreconciled && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="text-rose-700 dark:text-rose-400 font-bold">
                  {reconciliationSummary.unbalancedCount} Qty Variance(s) (
                  {reconciliationSummary.shortfallCount} shortfall)
                </span>
              </>
            )}

            {hasLateStarvation && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="text-rose-700 dark:text-rose-400 font-bold">
                  {criticalMetrics.length} Late Wave(s)
                </span>
              </>
            )}

            {expediteLinesCount > 0 && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="text-amber-800 dark:text-amber-300 font-semibold">
                  {expediteLinesCount} Expedite PR Line(s)
                </span>
              </>
            )}

            {hasCompressedBuffer && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="text-amber-800 dark:text-amber-300">
                  {warningMetrics.length} Thin Buffer
                </span>
              </>
            )}

            {hasContention && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="text-amber-800 dark:text-amber-300">
                  {contendedItems.length} Contended SKU(s)
                </span>
              </>
            )}

            {hasTaktDeficit && taktSummary && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="text-rose-700 dark:text-rose-400">
                  Takt Deficit ({taktSummary.takt_utilization_pct}%)
                </span>
              </>
            )}

            {isHorizonDrifted && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="text-amber-800 dark:text-amber-300">
                  PPIC T0 Horizon Drifted
                </span>
              </>
            )}

            {!hasCritical && !hasAttention && (
              <>
                <span aria-hidden="true" className="text-stone-400">·</span>
                <span className="text-stone-500 dark:text-stone-400">
                  100% BOM/PR Reconciled · Mon–Fri Working Days
                </span>
              </>
            )}
          </div>
        </div>

        {/* Inline 1-Click Remediations & Diagnostics Toggle */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {isRevisionFlagged && displayedSavedPlan && !isRevisionEditMode && (
            <Button
              type="button"
              size="xs"
              variant="primary"
              leftIcon={<RotateCcw className="w-3 h-3" />}
              onClick={onUnlockForRevisionEdit}
            >
              Unlock Revision
            </Button>
          )}
          {isRevisionEditMode && !displayedSavedPlan && (
            <Button
              type="button"
              size="xs"
              variant="primary"
              isLoading={isSaving}
              onClick={onResubmitRevision}
            >
              Resubmit Strategy
            </Button>
          )}

          {isUnreconciled && (
            <>
              <Button
                type="button"
                size="xs"
                variant="primary"
                isLoading={isRebalancingQty}
                leftIcon={<Scale className="w-3 h-3" />}
                onClick={onRebalanceQuantities}
              >
                Normalize 100%
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                rightIcon={<ArrowUpRight className="w-3 h-3" />}
                onClick={onOpenReconciliationTab}
              >
                Inspect Variances
              </Button>
            </>
          )}

          {(hasLateStarvation || hasCompressedBuffer) && (
            <Button
              type="button"
              size="xs"
              variant={hasLateStarvation ? "danger" : "outline"}
              leftIcon={<Wand2 className="w-3 h-3" />}
              onClick={onAutoRealignFeasible}
            >
              Auto-Realign
            </Button>
          )}

          {displayedSavedPlan && isHorizonDrifted && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              isLoading={isSyncingMasterDates}
              leftIcon={<RefreshCw className="w-3 h-3" />}
              onClick={() => onSyncWaveDatesToMaster(displayedSavedPlan.id)}
            >
              Sync T0
            </Button>
          )}

          <button
            type="button"
            onClick={onToggleExpanded}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-stone-600 dark:text-stone-300 hover:text-stone-950 dark:hover:text-white hover:bg-stone-200/60 dark:hover:bg-stone-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>{isExpanded ? "Hide Details" : "Diagnostics"}</span>
            {isExpanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Expandable Diagnostic Details */}
      {isExpanded && (
        <div className="border-t border-stone-200/80 dark:border-stone-800 bg-white dark:bg-stone-900 p-4 space-y-3">
          {/* Revision Note + Gate Blockers + Contention Details */}
          {(isRevisionFlagged || hasGateBlock || hasContention || hasTaktDeficit) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
              {isRevisionFlagged && (
                <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/30 space-y-1">
                  <div className="font-bold text-amber-950 dark:text-amber-200">
                    Manager Revision Loop (
                    {displayedSavedPlan?.revised_by || "Manager"})
                  </div>
                  <p className="text-[11px] text-amber-900 dark:text-amber-300 font-mono">
                    {displayedSavedPlan?.revision_note
                      ? `“${displayedSavedPlan.revision_note}”`
                      : "Adjust wave dates, quantities, or suppliers on the Gantt or editor, then click Resubmit Strategy."}
                  </p>
                </div>
              )}

              {hasGateBlock && (
                <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/30 space-y-1.5">
                  <div className="font-bold text-amber-950 dark:text-amber-200">
                    BOP Product Card Allocation Hold ({unallocatedBomItems.length} items)
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-amber-900 dark:text-amber-300">
                    {unallocatedBomItems.map((ub) => (
                      <span key={ub.bom_id}>
                        <strong>{ub.item_code}</strong> ({ub.unallocated_qty}{" "}
                        {ub.uom} pending)
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {hasContention && (
                <div className="p-3 rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950/50 space-y-1.5">
                  <div className="font-bold text-stone-900 dark:text-stone-100">
                    Cross-Project Stock Contention ({contendedItems.length} SKUs)
                  </div>
                  <div className="space-y-1 font-mono text-[11px] text-stone-600 dark:text-stone-300">
                    {contendedItems.slice(0, 4).map((ci) => (
                      <div key={ci.item_id} className="flex justify-between gap-2">
                        <span className="truncate">
                          <strong>{ci.item_code}</strong> · claimed by{" "}
                          {ci.earlier_projects.join(", ")}
                        </span>
                        <span className="shrink-0 font-bold text-amber-700 dark:text-amber-400">
                          -{ci.contended_by_earlier_projects_qty} u
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {hasTaktDeficit && taktSummary && (
                <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/30 space-y-1">
                  <div className="font-bold text-rose-950 dark:text-rose-200">
                    PPIC Takt Capacity Deficit ({taktSummary.takt_utilization_pct}% util)
                  </div>
                  <p className="text-[11px] font-mono text-rose-800 dark:text-rose-300">
                    Required {taktSummary.required_daily_output_units} u/d vs Line Cap{" "}
                    {taktSummary.line_capacity_units_per_day} u/d
                    {taktSummary.recommended_mitigation
                      ? ` · ${taktSummary.recommended_mitigation}`
                      : ""}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Full Gantt Wave Bottleneck Insight Matrix */}
          <WaveBottleneckInsightPanel
            metrics={liveBottleneckMetrics}
            masterStartDate={masterStartDate}
            masterEndDate={masterEndDate}
            earliestFeasibleStart={earliestFeasibleStart}
            onAutoRealignFeasible={onAutoRealignFeasible}
            onResetDatesToBaseline={onResetDatesToBaseline}
          />
        </div>
      )}
    </div>
  );
};
