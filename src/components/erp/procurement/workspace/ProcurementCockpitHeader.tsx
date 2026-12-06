import React from "react";
import {
  Check,
  Eye,
  PanelLeftOpen,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import type {
  CandidateProject,
  ManufacturingStrategyMode,
} from "../ProcurementPlanWorkspace";

interface ProcurementCockpitHeaderProps {
  projectName?: string;
  spkNumber?: string | null;
  planCode?: string | null;
  strategyLabel: string;
  strategyMode: ManufacturingStrategyMode;
  bomAllocationPct: number;
  isMasterCommitted: boolean;
  productionLinkage?: CandidateProject["production_linkage"];
  hasActivePlanData: boolean;
  isLoading: boolean;
  isSimulating: boolean;
  isSaving: boolean;
  isSyncingMasterDates: boolean;
  isPushingAllPr: boolean;
  isAuthorizingMasterPr: boolean;
  isSubmitBlockedByReadiness: boolean;
  selectedReadinessBlockers: string[];
  activeSavedPlanId: string | null;
  isRevisionEditMode: boolean;
  masterPrStatus: string;
  canAuthorizeMasterPr: boolean;
  hasAnySavedPlans: boolean;
  isSidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onOpenMobileQueue: () => void;
  onRefresh: () => void;
  onOpenPreview: () => void;
  onSavePlan: () => void;
  onUnlockForRevisionEdit: () => void;
  onSyncWaveDatesToMaster: (planId: string) => void;
  onPushAllWavesToPr: (planId: string) => void;
  onOpenRevisionModal: () => void;
  onAuthorizeMasterPr: (planId: string) => void;
  onResetAllPlans: () => void;
}

export const ProcurementCockpitHeader: React.FC<
  ProcurementCockpitHeaderProps
> = ({
  projectName,
  spkNumber,
  planCode,
  strategyLabel,
  bomAllocationPct,
  isMasterCommitted,
  productionLinkage,
  hasActivePlanData,
  isLoading,
  isSimulating,
  isSaving,
  isSyncingMasterDates,
  isPushingAllPr,
  isAuthorizingMasterPr,
  isSubmitBlockedByReadiness,
  selectedReadinessBlockers,
  activeSavedPlanId,
  isRevisionEditMode,
  masterPrStatus,
  canAuthorizeMasterPr,
  hasAnySavedPlans,
  isSidebarCollapsed,
  onExpandSidebar,
  onOpenMobileQueue,
  onRefresh,
  onOpenPreview,
  onSavePlan,
  onUnlockForRevisionEdit,
  onSyncWaveDatesToMaster,
  onPushAllWavesToPr,
  onOpenRevisionModal,
  onAuthorizeMasterPr,
  onResetAllPlans,
}) => {
  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl px-4 py-3 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
      {/* Left: Queue Toggle + Project Identity + Inline Readiness Breadcrumb */}
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        {/* Mobile Queue Drawer Trigger */}
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={onOpenMobileQueue}
          leftIcon={<PanelLeftOpen className="w-3.5 h-3.5" />}
          className="lg:hidden shrink-0"
        >
          Queue
        </Button>

        {/* Desktop Expand Trigger when Collapsed */}
        {isSidebarCollapsed && (
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            onClick={onExpandSidebar}
            title="Show Project Queue Sidebar"
            className="hidden lg:inline-flex shrink-0"
          >
            <PanelLeftOpen className="w-3.5 h-3.5" />
          </Button>
        )}

        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {spkNumber && (
              <span className="font-mono text-xs font-bold text-stone-500 dark:text-stone-400 tabular-nums">
                {spkNumber}
              </span>
            )}
            <h2 className="text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 truncate">
              {projectName || "Procurement Strategy Cockpit"}
            </h2>
            {planCode && (
              <span className="font-mono text-[11px] font-semibold text-stone-500 dark:text-stone-400 tabular-nums">
                · {planCode}
              </span>
            )}
          </div>

          {projectName && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
              <span>{strategyLabel}</span>
              <span aria-hidden="true">·</span>
              <span>
                BOP Allocation{" "}
                <strong
                  className={
                    bomAllocationPct >= 100
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-amber-700 dark:text-amber-400"
                  }
                >
                  {bomAllocationPct}%
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                PPIC{" "}
                <strong
                  className={
                    isMasterCommitted
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-stone-700 dark:text-stone-300"
                  }
                >
                  {isMasterCommitted ? "MASTER LOCKED" : "ESTIMATED"}
                </strong>
              </span>
              {productionLinkage && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    <strong
                      className={
                        productionLinkage.active_ndps_count > 0
                          ? "text-amber-700 dark:text-amber-400"
                          : productionLinkage.schedule_source ===
                              "PRODUCTION_PLAN_SYNCED"
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-stone-600 dark:text-stone-400"
                      }
                    >
                      {productionLinkage.schedule_source ===
                      "PRODUCTION_PLAN_SYNCED"
                        ? `PROD PLAN SYNC (${productionLinkage.synced_steps_count}/${productionLinkage.total_bop_steps_count} Steps · ${productionLinkage.active_wots_count} WOTs)`
                        : `BOP BASELINE (${productionLinkage.total_bop_steps_count} Steps)`}
                    </strong>
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right: Lifecycle Actions */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={onRefresh}
          disabled={isLoading || isSimulating}
          leftIcon={
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading || isSimulating ? "animate-spin" : ""}`}
            />
          }
          title="Refresh Active Projects & Re-run MRP Netting"
        >
          Refresh MRP
        </Button>

        {hasActivePlanData && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            leftIcon={<Eye className="w-3.5 h-3.5" />}
            onClick={onOpenPreview}
          >
            Preview A4
          </Button>
        )}

        {hasActivePlanData && !activeSavedPlanId && (
          <Button
            type="button"
            size="xs"
            variant="primary"
            isLoading={isSaving}
            disabled={isSubmitBlockedByReadiness}
            leftIcon={<Check className="w-3.5 h-3.5" />}
            onClick={onSavePlan}
            title={
              isSubmitBlockedByReadiness
                ? selectedReadinessBlockers[0] ||
                  "Submission blocked: BOM/BOP readiness incomplete."
                : "Submit Procurement Wave Strategy & Sync Master PR"
            }
          >
            {isRevisionEditMode ? "Resubmit Strategy" : "Submit Strategy"}
          </Button>
        )}

        {hasActivePlanData && activeSavedPlanId && (
          <>
            <Button
              type="button"
              size="xs"
              variant="outline"
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={onUnlockForRevisionEdit}
            >
              Revise Waves
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              isLoading={isSyncingMasterDates}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => onSyncWaveDatesToMaster(activeSavedPlanId)}
            >
              Sync T0
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              isLoading={isPushingAllPr}
              leftIcon={<Send className="w-3.5 h-3.5" />}
              onClick={() => onPushAllWavesToPr(activeSavedPlanId)}
            >
              Re-Sync PR
            </Button>

            {masterPrStatus === "DRAFTED" && canAuthorizeMasterPr && (
              <>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={onOpenRevisionModal}
                  className="border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300"
                >
                  Return Revision
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="dark"
                  isLoading={isAuthorizingMasterPr}
                  leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
                  onClick={() => onAuthorizeMasterPr(activeSavedPlanId)}
                >
                  Authorize Plan
                </Button>
              </>
            )}
          </>
        )}

        {hasAnySavedPlans && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            leftIcon={<Trash2 className="w-3.5 h-3.5 text-stone-400" />}
            onClick={onResetAllPlans}
            className="text-stone-500 hover:text-rose-700 dark:text-stone-400 dark:hover:text-rose-400"
            title="Reset all active plans back to zero queue"
          >
            Reset
          </Button>
        )}
      </div>
    </div>
  );
};
