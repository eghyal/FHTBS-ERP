import React from "react";
import { AlertTriangle, Layers, Scale, SlidersHorizontal } from "lucide-react";
import { Modal } from "@/shared/ui/Modal";
import type { CandidateProject } from "@/features/procurement/components/ProcurementPlanWorkspace";
import type { ReconciliationRow } from "@/features/procurement/components/MasterPrOutputPreviewModal";
import {
  WaveBottleneckInsightPanel,
  type WaveBottleneckMetric,
} from "@/features/procurement/components/WaveBottleneckInsightPanel";
import {
  PartialDeliveryChainTab,
  ReconciliationMatrixTab,
  WaveItemEditorTab,
} from "./ProcurementOutputTabs";
import type { DetailDrawerTab } from "./MasterPrSummaryTable";

interface ProcurementDetailDrawerProps {
  isOpen: boolean;
  activeTab: DetailDrawerTab;
  onChangeTab: (tab: DetailDrawerTab) => void;
  onClose: () => void;
  projectName?: string;
  spkNumber?: string | null;
  waves: any[];
  selectedWaveNumbers: number[];
  canViewPrPrices: boolean;
  displayedSavedPlan: any;
  pushingPrWaveId: string | null;
  onPushWaveToPr: (planId: string, wave: any) => void;
  onWaveItemQtyChange: (
    waveNumber: number,
    itemIndex: number,
    newQty: number,
  ) => void;
  computedReconciliationMatrix: ReconciliationRow[];
  isRebalancingQty: boolean;
  onRebalanceQuantities: () => void;
  mrpSummary?: CandidateProject["mrp_summary"] | null;
  productionLinkage?: CandidateProject["production_linkage"] | null;
  taktSummary?: CandidateProject["takt_summary"] | null;
  liveBottleneckMetrics: WaveBottleneckMetric[];
  masterStartDate?: string | null;
  masterEndDate?: string | null;
  earliestFeasibleStart?: string | null;
  onResetDatesToBaseline: () => void;
  onAutoRealignSchedule: () => void;
  isSaving: boolean;
  onSavePlan: () => void;
  onDataUpdated: () => void;
}

export const ProcurementDetailDrawer: React.FC<ProcurementDetailDrawerProps> = ({
  isOpen,
  activeTab,
  onChangeTab,
  onClose,
  projectName,
  spkNumber,
  waves,
  selectedWaveNumbers,
  canViewPrPrices,
  displayedSavedPlan,
  pushingPrWaveId,
  onPushWaveToPr,
  onWaveItemQtyChange,
  computedReconciliationMatrix,
  isRebalancingQty,
  onRebalanceQuantities,
  mrpSummary,
  productionLinkage,
  taktSummary,
  liveBottleneckMetrics,
  masterStartDate,
  masterEndDate,
  earliestFeasibleStart,
  onResetDatesToBaseline,
  onAutoRealignSchedule,
  isSaving,
  onSavePlan,
  onDataUpdated,
}) => {
  const unbalancedCount = computedReconciliationMatrix.filter(
    (r) => !r.is_balanced,
  ).length;
  const unallocatedItems = mrpSummary?.unallocated_bom_items || [];
  const contendedItems = mrpSummary?.contended_items || [];

  const tabs: Array<{
    id: DetailDrawerTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: "WAVES_VENDORS",
      label: "Wave Items & Quantities",
      icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
      badge: waves.length,
    },
    {
      id: "RECONCILIATION",
      label: "Balance Check",
      icon: <Scale className="w-3.5 h-3.5" />,
      badge: unbalancedCount > 0 ? unbalancedCount : undefined,
    },
    {
      id: "MRP_DETAILS",
      label: "MRP & Delivery Chain",
      icon: <Layers className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="5xl"
      className="sm:rounded-2xl overflow-hidden border border-stone-200/90 dark:border-stone-800 shadow-2xl"
      contentClassName="p-0 flex flex-col min-h-0 overflow-hidden"
      title={
        <div>
          <div className="text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 truncate">
            {projectName || "Procurement Details"}
            {spkNumber ? (
              <span className="font-mono text-xs font-normal text-stone-500 dark:text-stone-400 ml-2">
                {spkNumber}
              </span>
            ) : null}
          </div>
          <p className="text-xs font-normal text-stone-500 dark:text-stone-400 mt-0.5">
            Adjust wave item quantities, verify 100% quantity balance, or inspect MRP notes. Purchasing assigns suppliers on PO release.
          </p>
        </div>
      }
    >
      {/* Floating Window Navigation Tabs */}
      <div className="px-5 py-2.5 border-b border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-900/70 flex flex-wrap items-center gap-1.5 shrink-0">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? "bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900"
                  : "text-stone-600 dark:text-stone-400 hover:bg-stone-200/70 dark:hover:bg-stone-800 hover:text-stone-900 dark:hover:text-stone-100"
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span
                  className={`font-mono text-[10px] px-1.5 py-0.2 rounded ${
                    active
                      ? "bg-white/20 dark:bg-stone-900/15"
                      : "bg-stone-200 dark:bg-stone-800 text-stone-700 dark:text-stone-300"
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Scrollable Floating Window Content */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar max-h-[68vh]">
        {activeTab === "WAVES_VENDORS" && (
          <WaveItemEditorTab
            waves={waves}
            selectedWaveNumbers={selectedWaveNumbers}
            canViewPrPrices={canViewPrPrices}
            displayedSavedPlan={displayedSavedPlan}
            pushingPrWaveId={pushingPrWaveId}
            onPushWaveToPr={onPushWaveToPr}
            onWaveItemQtyChange={onWaveItemQtyChange}
          />
        )}

        {activeTab === "RECONCILIATION" && (
          <ReconciliationMatrixTab
            computedReconciliationMatrix={computedReconciliationMatrix}
            isRebalancingQty={isRebalancingQty}
            onRebalanceQuantities={onRebalanceQuantities}
          />
        )}

        {activeTab === "MRP_DETAILS" && (
          <div className="p-5 space-y-5">
            {/* Stock Netting Breakdown */}
            {mrpSummary && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-stone-900 dark:text-stone-100">
                  MRP Stock Netting Summary
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 dark:divide-stone-800 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden font-mono tabular-nums">
                  <div className="p-3 bg-stone-50/50 dark:bg-stone-950/40">
                    <div className="text-[11px] font-sans text-stone-500">
                      Gross BOM
                    </div>
                    <div className="text-sm font-bold text-stone-900 dark:text-stone-100 mt-0.5">
                      {Number(mrpSummary.gross_bom_total_qty || 0).toLocaleString("en-US")}
                    </div>
                  </div>
                  <div className="p-3 bg-stone-50/50 dark:bg-stone-950/40">
                    <div className="text-[11px] font-sans text-stone-500">
                      Free Stock
                    </div>
                    <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                      {Number(
                        (mrpSummary.warehouse_free_usable_qty || 0) +
                          (mrpSummary.project_allocated_qty || 0),
                      ).toLocaleString("en-US")}
                    </div>
                  </div>
                  <div className="p-3 bg-stone-50/50 dark:bg-stone-950/40">
                    <div className="text-[11px] font-sans text-stone-500">
                      Open PO Credit
                    </div>
                    <div className="text-sm font-bold text-stone-800 dark:text-stone-200 mt-0.5">
                      {Number(mrpSummary.open_po_scheduled_qty || 0).toLocaleString("en-US")}
                    </div>
                  </div>
                  <div className="p-3 bg-stone-50/50 dark:bg-stone-950/40">
                    <div className="text-[11px] font-sans text-stone-500">
                      Safety Floor
                    </div>
                    <div className="text-sm font-bold text-stone-800 dark:text-stone-200 mt-0.5">
                      {Number(mrpSummary.safety_stock_floor_qty || 0).toLocaleString("en-US")}
                    </div>
                  </div>
                  <div className="p-3 bg-stone-50/50 dark:bg-stone-950/40">
                    <div className="text-[11px] font-sans text-stone-500">
                      Net to Procure
                    </div>
                    <div className="text-sm font-bold text-stone-900 dark:text-stone-100 mt-0.5">
                      {Number(mrpSummary.net_shortage_qty || 0).toLocaleString("en-US")}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Production Plan Linkage & Takt Info */}
            {(productionLinkage || taktSummary) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {productionLinkage && (
                  <div className="p-3.5 rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-950/30 space-y-1">
                    <div className="font-semibold text-stone-900 dark:text-stone-100">
                      Production Plan Sync
                    </div>
                    <div className="text-stone-600 dark:text-stone-400 font-mono text-[11px] tabular-nums">
                      {productionLinkage.schedule_source ===
                      "PRODUCTION_PLAN_SYNCED"
                        ? `Live synced (${productionLinkage.synced_steps_count}/${productionLinkage.total_bop_steps_count} steps · ${productionLinkage.active_wots_count} WOT lots)`
                        : `BOP Baseline (${productionLinkage.total_bop_steps_count} steps)`}
                    </div>
                  </div>
                )}
                {taktSummary && (
                  <div className="p-3.5 rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-950/30 space-y-1">
                    <div className="font-semibold text-stone-900 dark:text-stone-100">
                      Line Capacity &amp; Takt Pace
                    </div>
                    <div className="text-stone-600 dark:text-stone-400 font-mono text-[11px] tabular-nums">
                      {taktSummary.takt_utilization_pct}% utilization · Req{" "}
                      {taktSummary.required_daily_output_units}/
                      {taktSummary.line_capacity_units_per_day} u/day
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Unallocated BOM or Contended Stock Alerts */}
            {(unallocatedItems.length > 0 || contendedItems.length > 0) && (
              <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/25 space-y-2 text-xs">
                <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>Material Readiness &amp; Stock Contention Notes</span>
                </div>
                {unallocatedItems.length > 0 && (
                  <div className="text-amber-900 dark:text-amber-300 space-y-1">
                    <div className="font-medium">
                      Unallocated BOM items in Engineering BOP:
                    </div>
                    <ul className="list-disc pl-5 font-mono text-[11px]">
                      {unallocatedItems.map((ub) => (
                        <li key={ub.bom_id}>
                          {ub.item_code} ({ub.item_name}): {ub.unallocated_qty}{" "}
                          {ub.uom} unallocated
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {contendedItems.length > 0 && (
                  <div className="text-amber-900 dark:text-amber-300 space-y-1">
                    <div className="font-medium">
                      Shared warehouse stock reserved by earlier projects:
                    </div>
                    <ul className="list-disc pl-5 font-mono text-[11px]">
                      {contendedItems.map((ci) => (
                        <li key={ci.item_id}>
                          {ci.item_code} ({ci.item_name}):{" "}
                          {ci.contended_by_earlier_projects_qty} reserved by{" "}
                          {ci.earlier_projects.join(", ")}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* Live Bottleneck Lead-Time Panel */}
            {liveBottleneckMetrics.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-stone-900 dark:text-stone-100">
                  Wave Delivery &amp; Lead-Time Analysis
                </h3>
                <WaveBottleneckInsightPanel
                  metrics={liveBottleneckMetrics}
                  masterStartDate={masterStartDate}
                  masterEndDate={masterEndDate}
                  earliestFeasibleStart={earliestFeasibleStart}
                  onResetDatesToBaseline={onResetDatesToBaseline}
                  onAutoRealignFeasible={onAutoRealignSchedule}
                />
              </div>
            )}

            {/* WOT Partial Delivery Value Chain */}
            <div className="space-y-2 pt-2 border-t border-stone-200 dark:border-stone-800">
              <h3 className="text-xs font-bold text-stone-900 dark:text-stone-100 px-1">
                WOT Partial Delivery &amp; Invoicing Chain
              </h3>
              <PartialDeliveryChainTab
                displayedSavedPlan={displayedSavedPlan}
                selectedWaveNumbers={selectedWaveNumbers}
                isSaving={isSaving}
                onSavePlan={onSavePlan}
                onDataUpdated={onDataUpdated}
              />
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
