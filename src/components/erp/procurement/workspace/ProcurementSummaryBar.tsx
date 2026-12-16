import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { formatIDR } from "@/utils/format";
import { CONFIDENTIAL_PRICE_MASK } from "@/utils/rbacFinancials";

interface ProcurementSummaryBarProps {
  projectName?: string;
  spkNumber?: string | null;
  planCode?: string | null;
  orderWindowStart?: string | null;
  floorWindowEnd?: string | null;
  wavesCount: number;
  totalWotLots?: number;
  releaseGroupsCount?: number;
  isScheduleStale?: boolean;
  totalEstimatedBudget: number;
  rfqItemsCount?: number;
  canViewPrPrices: boolean;
  masterPrNumber: string;
  masterPrStatus: string;
  activeSavedPlanId: string | null;
  isRevisionEditMode: boolean;
  canAuthorizeMasterPr: boolean;
  hasAnySavedPlans: boolean;
  isSaving: boolean;
  isSyncingMasterDates: boolean;
  isPushingAllPr: boolean;
  isAuthorizingMasterPr: boolean;
  isSubmitBlockedByReadiness: boolean;
  selectedReadinessBlockers: string[];
  lateWavesCount: number;
  unbalancedItemsCount: number;
  isHorizonDrifted: boolean;
  onOpenMppDetailsDrawer: () => void;
  onOpenPreview: () => void;
  onSavePlan: () => void;
  onUnlockForRevisionEdit: () => void;
  onSyncWaveDatesToMaster: (planId: string) => void;
  onPushAllWavesToPr: (planId: string) => void;
  onOpenRevisionModal: () => void;
  onAuthorizeMasterPr: (planId: string) => void;
  onResetAllPlans: () => void;
}

export const ProcurementSummaryBar: React.FC<ProcurementSummaryBarProps> = ({
  projectName,
  spkNumber,
  planCode,
  orderWindowStart,
  floorWindowEnd,
  wavesCount,
  totalWotLots,
  releaseGroupsCount,
  isScheduleStale = false,
  totalEstimatedBudget,
  rfqItemsCount = 0,
  canViewPrPrices,
  masterPrNumber,
  masterPrStatus,
  activeSavedPlanId,
  isRevisionEditMode,
  canAuthorizeMasterPr,
  hasAnySavedPlans,
  isSaving,
  isSyncingMasterDates,
  isPushingAllPr,
  isAuthorizingMasterPr,
  isSubmitBlockedByReadiness,
  selectedReadinessBlockers,
  lateWavesCount,
  unbalancedItemsCount,
  isHorizonDrifted,
  onOpenMppDetailsDrawer,
  onOpenPreview,
  onSavePlan,
  onUnlockForRevisionEdit,
  onSyncWaveDatesToMaster,
  onPushAllWavesToPr,
  onOpenRevisionModal,
  onAuthorizeMasterPr,
  onResetAllPlans,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", handleClick);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleClick);
      window.removeEventListener("keydown", handleKey);
    };
  }, [menuOpen]);

  const formattedDates = orderWindowStart
    ? `${String(orderWindowStart).slice(0, 10)} → ${
        floorWindowEnd ? String(floorWindowEnd).slice(0, 10) : "Open"
      }`
    : "Dates pending";

  const hasCritical = lateWavesCount > 0 || unbalancedItemsCount > 0;
  const hasAttention =
    isSubmitBlockedByReadiness || isHorizonDrifted || isRevisionEditMode;

  let statusLabel = "Ready to Schedule";
  let statusColor = "text-emerald-700 dark:text-emerald-400";
  let statusIcon = <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />;

  if (lateWavesCount > 0) {
    statusLabel = `${lateWavesCount} Wave${lateWavesCount > 1 ? "s" : ""} Need Earlier Order`;
    statusColor = "text-rose-700 dark:text-rose-400";
    statusIcon = <AlertTriangle className="w-3.5 h-3.5 shrink-0" />;
  } else if (unbalancedItemsCount > 0) {
    statusLabel = `${unbalancedItemsCount} Item Quantity Variance`;
    statusColor = "text-rose-700 dark:text-rose-400";
    statusIcon = <AlertTriangle className="w-3.5 h-3.5 shrink-0" />;
  } else if (isSubmitBlockedByReadiness) {
    statusLabel = "Needs BOM/BOP Setup";
    statusColor = "text-amber-700 dark:text-amber-400";
    statusIcon = <Clock className="w-3.5 h-3.5 shrink-0" />;
  } else if (isScheduleStale) {
    statusLabel = "Engineering / Setup Changed · Re-Simulate";
    statusColor = "text-amber-700 dark:text-amber-400";
    statusIcon = <AlertTriangle className="w-3.5 h-3.5 shrink-0" />;
  } else if (isRevisionEditMode) {
    statusLabel = "Revision Mode";
    statusColor = "text-amber-700 dark:text-amber-400";
    statusIcon = <Clock className="w-3.5 h-3.5 shrink-0" />;
  } else if (masterPrStatus === "AUTHORIZED" || masterPrStatus === "ORDERED") {
    statusLabel = "Master PR Authorized";
    statusColor = "text-emerald-700 dark:text-emerald-400";
    statusIcon = <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />;
  } else if (masterPrStatus === "DRAFTED") {
    statusLabel = "PR Drafted · Pending Approval";
    statusColor = "text-amber-700 dark:text-amber-400";
    statusIcon = <Clock className="w-3.5 h-3.5 shrink-0" />;
  }

  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl px-4 py-3.5 space-y-3">
      {/* Top Row: Project Name + Primary Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2 className="text-base font-bold text-stone-900 dark:text-stone-100 truncate">
              {projectName || "Procurement Plan"}
            </h2>
            {spkNumber && (
              <span className="font-mono text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                {spkNumber}
              </span>
            )}
            {planCode && (
              <span className="font-mono text-xs text-stone-400 dark:text-stone-500 tabular-nums">
                · {planCode}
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
            <span aria-hidden="true" className="text-stone-300 dark:text-stone-700">
              ·
            </span>
            <button
              type="button"
              onClick={onOpenMppDetailsDrawer}
              className="text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 underline underline-offset-2 cursor-pointer"
            >
              {hasCritical || hasAttention
                ? "Inspect schedule & MRP notes"
                : "View MRP notes"}
            </button>
          </div>
        </div>

        {/* Clean Contextual Actions (Max 2 primary buttons + compact overflow menu) */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!activeSavedPlanId ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                leftIcon={<Eye className="w-3.5 h-3.5" />}
                onClick={onOpenPreview}
              >
                Preview PR
              </Button>
              <Button
                type="button"
                size="sm"
                variant="primary"
                isLoading={isSaving}
                disabled={isSubmitBlockedByReadiness}
                leftIcon={<Check className="w-3.5 h-3.5" />}
                onClick={onSavePlan}
                title={
                  isSubmitBlockedByReadiness
                    ? selectedReadinessBlockers[0] ||
                      "Finish BOM/BOP setup before issuing Master PR"
                    : "Save wave schedule and draft Master PR"
                }
              >
                {isRevisionEditMode ? "Resubmit Plan" : "Save & Draft PR"}
              </Button>
            </>
          ) : masterPrStatus === "DRAFTED" && canAuthorizeMasterPr ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={onUnlockForRevisionEdit}
              >
                Edit Waves
              </Button>
              <Button
                type="button"
                size="sm"
                variant="primary"
                isLoading={isAuthorizingMasterPr}
                leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
                onClick={() => onAuthorizeMasterPr(activeSavedPlanId)}
              >
                Authorize Master PR
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={onUnlockForRevisionEdit}
              >
                Edit Waves
              </Button>
              <Button
                type="button"
                size="sm"
                variant="primary"
                leftIcon={<Eye className="w-3.5 h-3.5" />}
                onClick={onOpenPreview}
              >
                Preview A4 PR
              </Button>
            </>
          )}

          {/* Overflow Menu for Secondary Governance Actions */}
          <div className="relative" ref={menuRef}>
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              onClick={() => setMenuOpen((p) => !p)}
              title="More schedule & PR actions"
            >
              <MoreHorizontal className="w-4 h-4" />
            </Button>

            {menuOpen && (
              <div className="absolute right-0 mt-1.5 w-56 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl shadow-lg py-1.5 z-40 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenPreview();
                  }}
                  className="w-full px-3.5 py-2 text-left text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center gap-2 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-stone-400" />
                  <span>Open A4 Master PR Preview</span>
                </button>

                {activeSavedPlanId && (
                  <>
                    <button
                      type="button"
                      disabled={isSyncingMasterDates}
                      onClick={() => {
                        setMenuOpen(false);
                        onSyncWaveDatesToMaster(activeSavedPlanId);
                      }}
                      className="w-full px-3.5 py-2 text-left text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-stone-400" />
                      <span>Sync to Production Plan Dates</span>
                    </button>

                    <button
                      type="button"
                      disabled={isPushingAllPr}
                      onClick={() => {
                        setMenuOpen(false);
                        onPushAllWavesToPr(activeSavedPlanId);
                      }}
                      className="w-full px-3.5 py-2 text-left text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5 text-stone-400" />
                      <span>Push All Waves to Master PR</span>
                    </button>

                    {masterPrStatus === "DRAFTED" && canAuthorizeMasterPr && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenRevisionModal();
                        }}
                        className="w-full px-3.5 py-2 text-left text-amber-700 dark:text-amber-400 hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center gap-2 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Return Plan for Revision</span>
                      </button>
                    )}
                  </>
                )}

                {hasAnySavedPlans && (
                  <>
                    <div className="my-1 border-t border-stone-200 dark:border-stone-800" />
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onResetAllPlans();
                      }}
                      className="w-full px-3.5 py-2 text-left text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Reset All Saved Plans</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Strip: Strictly Essential Dates & Budget */}
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 dark:divide-stone-800 border-t border-stone-200 dark:border-stone-800 pt-3">
        <div className="pb-2 sm:pb-0 sm:pr-4">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
            Schedule Horizon
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
            <Calendar className="w-3.5 h-3.5 text-stone-400 shrink-0" />
            <span>{formattedDates}</span>
            <span className="text-stone-400 font-normal">
              · {wavesCount} PO Wave{wavesCount === 1 ? "" : "s"}
              {typeof releaseGroupsCount === "number" && releaseGroupsCount > 0
                ? ` · ${releaseGroupsCount} Rel Group${releaseGroupsCount === 1 ? "" : "s"}`
                : ""}
              {typeof totalWotLots === "number" && totalWotLots > 0
                ? ` · ${totalWotLots} WOT Lot${totalWotLots === 1 ? "" : "s"}`
                : ""}
            </span>
          </div>
        </div>

        <div className="py-2 sm:py-0 sm:px-4">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
            Planned Procurement Budget
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-sm font-mono font-bold tabular-nums text-stone-900 dark:text-stone-100">
            <span>
              {canViewPrPrices
                ? formatIDR(totalEstimatedBudget || 0)
                : CONFIDENTIAL_PRICE_MASK}
            </span>
            {rfqItemsCount > 0 && (
              <span className="font-sans text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300">
                Terdapat {rfqItemsCount} item RFQ — total belum final
              </span>
            )}
          </div>
        </div>

        <div className="pt-2 sm:pt-0 sm:pl-4">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
            Master PR Reference
          </div>
          <div className="mt-0.5 text-xs font-mono font-semibold tabular-nums text-stone-900 dark:text-stone-100">
            {masterPrNumber}
            <span className="text-stone-400 dark:text-stone-500 font-normal ml-1.5">
              ·{" "}
              {masterPrStatus === "UNSYNCED"
                ? "Not Saved Yet"
                : masterPrStatus === "DRAFTED"
                  ? "Draft PR"
                  : masterPrStatus}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
