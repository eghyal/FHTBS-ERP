import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import {
  Layers,
  Check,
  RefreshCw,
  Trash2,
  ExternalLink,
  AlertTriangle,
  Send,
  FileText,
  ChevronDown,
  ChevronUp,
  X,
  Eye,
  ShieldCheck,
  Scale,
  CheckCircle2,
  Clock,
  Truck,
  RotateCcw,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { formatIDR } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { canViewDocFinancials, CONFIDENTIAL_PRICE_MASK } from "@/utils/rbacFinancials";
import { Button } from "@/components/ui/Button";
import { SegmentedTabs } from "@/components/ui/Tabs";
import {
  addWorkingDaysIso,
  applyMoqRounding,
  evaluateProcurementReconciliation,
  evaluateWaveWorkingDaySchedule,
  resolveEffectiveLeadTimeDays,
  snapToWorkingDayIso,
} from "@/utils/procurementCalcEngine";
import { BlueprintZeroState } from "./BlueprintZeroState";
import {
  InteractiveWaveGanttCanvas,
  WaveGanttRow,
} from "./InteractiveWaveGanttCanvas";
import { WaveBottleneckMetric } from "./WaveBottleneckInsightPanel";
import {
  MasterPrOutputPreviewModal,
  MasterPrPreviewLine,
  ReconciliationRow,
} from "./MasterPrOutputPreviewModal";
import { ProcurementStandingRibbon } from "./workspace/ProcurementStandingRibbon";
import { ProcurementBottleneckStrip } from "./workspace/ProcurementBottleneckStrip";
import { ProcurementReconciliationGateBanner } from "./workspace/ProcurementReconciliationGateBanner";
import {
  formatStrategyLabel,
  PrOutputScheduleTab,
  ReconciliationMatrixTab,
  WaveItemEditorTab,
  PartialDeliveryChainTab,
  ProcurementRevisionReturnModal,
} from "./workspace/ProcurementOutputTabs";

export type ManufacturingStrategyMode =
  | "BOP_STAGE_AND_WOT_LOT"
  | "BOP_PROCESS_SEQUENCE"
  | "WOT_BATCH_CADENCE";

export type ManufacturingPriorityTier =
  | "CRITICAL_MAIN"
  | "CORE_PROCESS"
  | "SUPPORTING";

interface CandidateProject {
  project_id: string;
  project_name: string;
  spk_number: string | null;
  wo_start_date: string | null;
  wo_end_date: string | null;
  is_master_set?: boolean;
  bom_status?: string | null;
  bop_status?: string | null;
  bom_to_bop_allocation_pct?: number;
  unallocated_bom_count?: number;
  is_ready_for_submit?: boolean;
  readiness_blockers?: string[];
  integration_error?: string | null;
  target_order_qty?: number;
  master_lot_size?: number;
  total_wot_lots?: number;
  shift_hours?: number;
  factory_factor?: number;
  wo_bop_steps_count: number;
  wo_stations_summary: string | null;
  source_type: "PR_QUEUE" | "BOM_MRP" | "HYBRID";
  mrp_summary?: {
    total_bom_items: number;
    gross_bom_total_qty: number;
    warehouse_free_usable_qty: number;
    project_allocated_qty: number;
    existing_pr_qty: number;
    net_shortage_qty: number;
    bom_to_bop_allocation_pct?: number;
    source_mode: "BOM_MRP" | "PR_QUEUE" | "HYBRID";
    unallocated_bom_items?: {
      bom_id: string;
      item_id: string;
      item_code: string;
      item_name: string;
      uom: string;
      required_qty: number;
      allocated_fraction: number;
      unallocated_qty: number;
    }[];
  };
  pending_item_count: number;
  pr_doc_count: number;
  pr_numbers: string[];
  total_lot_qty: number;
  total_estimated_budget: number;
  is_high_volume_recommended: boolean;
  existing_plan: {
    id: string;
    plan_code: string;
    status: string;
    total_waves: number;
  } | null;
}

interface CandidateDiagnostics {
  total_active_projects: number;
  ready_projects_count: number;
  blocked_projects_count: number;
  error_count: number;
  errors: { project_id: string; project_name: string; error: string }[];
}

interface ProcurementPlanWorkspaceProps {
  initialProjectId?: string | null;
  suppliers: any[];
  onRefreshProcurementData: () => void;
  onOpenPoDetails?: (poId: string) => void;
}

export const ProcurementPlanWorkspace: React.FC<
  ProcurementPlanWorkspaceProps
> = ({
  initialProjectId,
  suppliers,
  onRefreshProcurementData,
  onOpenPoDetails: _onOpenPoDetails,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [prCandidates, setPrCandidates] = useState<CandidateProject[]>([]);
  const [savedPlans, setSavedPlans] = useState<any[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    initialProjectId || "",
  );
  const [activeSavedPlanId, setActiveSavedPlanId] = useState<string | null>(
    null,
  );

  // Strategy Planning activation toggle:
  // When a project is selected, it defaults to false (locked gray baseline GANTT preview).
  // Clicking "Make a strategy planning" unlocks the full interactive Procurement Wave workspace.
  const [isStrategyPlanningActive, setIsStrategyPlanningActive] =
    useState<boolean>(false);

  // Manufacturing Wave Parameters
  const [strategyMode, setStrategyMode] = useState<ManufacturingStrategyMode>(
    "BOP_STAGE_AND_WOT_LOT",
  );
  const [wotLotsPerWave, setWotLotsPerWave] = useState<number>(2);
  const [leadTimeBufferDays, setLeadTimeBufferDays] = useState<number>(3);
  const [showItemsTable, setShowItemsTable] = useState<boolean>(true);

  // Live bottleneck metrics from GANTT drag/resize interactions
  const [liveBottleneckMetrics, setLiveBottleneckMetrics] = useState<
    WaveBottleneckMetric[]
  >([]);
  const [isBottleneckExpanded, setIsBottleneckExpanded] = useState<boolean>(false);

  // Simulation / Execution State
  const [simulatedPlan, setSimulatedPlan] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [candidateDiagnostics, setCandidateDiagnostics] =
    useState<CandidateDiagnostics | null>(null);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [pushingPrWaveId, setPushingPrWaveId] = useState<string | null>(null);
  const [isPushingAllPr, setIsPushingAllPr] = useState<boolean>(false);
  const [isAuthorizingMasterPr, setIsAuthorizingMasterPr] =
    useState<boolean>(false);
  const [isRebalancingQty, setIsRebalancingQty] = useState<boolean>(false);
  const [isPrPreviewOpen, setIsPrPreviewOpen] = useState<boolean>(false);
  const [activeOutputTab, setActiveOutputTab] = useState<
    | "PR_OUTPUT_SCHEDULE"
    | "RECONCILIATION_MATRIX"
    | "WAVE_ITEM_EDITOR"
    | "PARTIAL_DELIVERY_CHAIN"
  >("PR_OUTPUT_SCHEDULE");
  const [isSyncingMasterDates, setIsSyncingMasterDates] =
    useState<boolean>(false);
  const [vendorSlipSimDays, setVendorSlipSimDays] = useState<number>(0);

  // React Flow Selection State
  const [selectedWaveNumbers, setSelectedWaveNumbers] = useState<number[]>([]);

  // Revision Loop State
  const [isRevisionEditMode, setIsRevisionEditMode] = useState<boolean>(false);
  const [isRevisionModalOpen, setIsRevisionModalOpen] =
    useState<boolean>(false);
  const [revisionNoteInput, setRevisionNoteInput] = useState<string>("");
  const [isRequestingRevision, setIsRequestingRevision] =
    useState<boolean>(false);

  const projectSelectRef = useRef<HTMLSelectElement>(null);
  const simRequestIdRef = useRef<number>(0);

  const fetchCandidatesAndPlans = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [candRes, plansRes] = await Promise.all([
        apiFetch(
          "/api/purchasing/procurement-plans/candidates",
          {},
          user?.username,
        ),
        apiFetch("/api/purchasing/procurement-plans", {}, user?.username),
      ]);

      const errorParts: string[] = [];

      const plansList =
        plansRes.ok && Array.isArray(plansRes.data) ? plansRes.data : [];
      if (!plansRes.ok) {
        errorParts.push(
          `Saved Plans API (${plansRes.status || "ERR"}): ${plansRes.error || "Failed to load saved plans"}`,
        );
      }
      setSavedPlans(plansList);

      let prList: CandidateProject[] = [];
      if (candRes.ok && candRes.data) {
        prList = Array.isArray(candRes.data.pr_candidates)
          ? candRes.data.pr_candidates
          : [];
        setPrCandidates(prList);
        if (candRes.data.diagnostics) {
          setCandidateDiagnostics(candRes.data.diagnostics);
        }
      } else {
        errorParts.push(
          `Active Projects API (${candRes.status || "ERR"}): ${candRes.error || "Failed to integrate active manufacturing projects"}`,
        );
      }

      if (errorParts.length > 0) {
        const combined = errorParts.join(" · ");
        setLoadError(combined);
        showToast(combined, "error");
      }

      if (initialProjectId) {
        const matchingPlan = plansList.find(
          (p: any) =>
            p.project_id === initialProjectId ||
            p.spk_number === initialProjectId,
        );
        const matchingPr = prList.find(
          (c) =>
            c.project_id === initialProjectId ||
            c.spk_number === initialProjectId,
        );

        if (matchingPlan) {
          setActiveSavedPlanId(matchingPlan.id);
          setSelectedProjectId(matchingPlan.project_id);
          return;
        }
        if (matchingPr) {
          setSelectedProjectId(matchingPr.project_id);
          setActiveSavedPlanId(null);
          return;
        }
      }
    } catch (err: any) {
      console.error("Failed to load procurement plan candidates:", err);
      const errMsg = err?.message || "Failed to load procurement plan data";
      setLoadError(errMsg);
      showToast(errMsg, "error");
    } finally {
      setIsLoading(false);
    }
  }, [initialProjectId, showToast, user?.username]);

  useEffect(() => {
    fetchCandidatesAndPlans();
  }, [fetchCandidatesAndPlans]);

  const runSimulation = useCallback(
    async (options?: {
      overrideProjectId?: string;
      overrideStrategy?: ManufacturingStrategyMode;
      overrideWotLotsPerWave?: number;
      overrideBufferDays?: number;
    }) => {
      const targetProj = options?.overrideProjectId || selectedProjectId;
      if (!targetProj) return;

      const reqId = ++simRequestIdRef.current;
      setIsSimulating(true);
      setSimError(null);
      setActiveSavedPlanId(null);
      try {
        const res = await apiFetch(
          "/api/purchasing/procurement-plans/simulate",
          {
            method: "POST",
            body: JSON.stringify({
              project_id: targetProj,
              strategy_mode: options?.overrideStrategy || strategyMode,
              wot_lots_per_wave:
                options?.overrideWotLotsPerWave ?? wotLotsPerWave,
              lead_time_buffer_days:
                options?.overrideBufferDays ?? leadTimeBufferDays,
            }),
          },
          user?.username,
        );

        // Discard stale out-of-order responses when user changes strategy/buffer rapidly
        if (reqId !== simRequestIdRef.current) return;

        if (res.ok && res.data) {
          setSimulatedPlan(res.data);
          setSimError(null);
          if (
            options?.overrideWotLotsPerWave === undefined &&
            res.data.wot_lots_per_wave
          ) {
            setWotLotsPerWave(Number(res.data.wot_lots_per_wave));
          }
        } else {
          const errMsg =
            res.error ||
            `MRP Simulation failed (HTTP ${res.status || 500}) for project ${targetProj}`;
          setSimError(errMsg);
          showToast(errMsg, "error");
        }
      } catch (err: any) {
        if (reqId === simRequestIdRef.current) {
          console.error("Failed to calculate wave schedule:", err);
          const errMsg = err?.message || "Failed to calculate wave schedule";
          setSimError(errMsg);
          showToast(errMsg, "error");
        }
      } finally {
        if (reqId === simRequestIdRef.current) {
          setIsSimulating(false);
        }
      }
    },
    [
      selectedProjectId,
      strategyMode,
      wotLotsPerWave,
      leadTimeBufferDays,
      user?.username,
      showToast,
    ],
  );

  // Auto-simulate when project is selected so the locked GANTT is immediately ready
  useEffect(() => {
    if (
      selectedProjectId &&
      !activeSavedPlanId &&
      !simulatedPlan &&
      !isSimulating &&
      !simError
    ) {
      runSimulation({ overrideProjectId: selectedProjectId });
    }
  }, [
    selectedProjectId,
    activeSavedPlanId,
    simulatedPlan,
    isSimulating,
    simError,
    runSimulation,
  ]);

  const applyBatchWaveUpdatesToPlan = useCallback(
    (
      basePlan: any,
      updates: {
        waveNumber: number;
        newOrderDate: string;
        newArrivalDate: string;
      }[],
    ) => {
      if (!basePlan || !Array.isArray(basePlan.waves)) return basePlan;
      const todayIso = new Date().toISOString().split("T")[0];
      const updateMap = new Map(updates.map((u) => [u.waveNumber, u]));

      const updatedWaves = basePlan.waves.map((w: any) => {
        const match = updateMap.get(Number(w.wave_number));
        if (!match) return w;
        const maxLt = Math.max(1, Number(w.max_lead_time_days || 4));
        const scheduleEval = evaluateWaveWorkingDaySchedule({
          orderDate: match.newOrderDate,
          arrivalDate: match.newArrivalDate,
          productionNeedDate: w.production_need_date || match.newArrivalDate,
          maxLeadTimeDays: maxLt,
          bufferWorkingDays: leadTimeBufferDays,
          todayIso,
        });

        return {
          ...w,
          target_order_date: scheduleEval.target_order_date,
          target_arrival_date: scheduleEval.target_arrival_date,
          feasible_order_date: scheduleEval.feasible_order_date,
          feasible_arrival_date: scheduleEval.feasible_arrival_date,
          planned_slack_days: scheduleEval.planned_slack_days,
          feasible_slack_days: scheduleEval.feasible_slack_days,
          bottleneck_delay_days: scheduleEval.bottleneck_delay_days,
          is_expedite_required: scheduleEval.is_expedite_required,
          is_bottleneck: scheduleEval.is_bottleneck,
          bottleneck_severity: scheduleEval.bottleneck_severity,
        };
      });

      return {
        ...basePlan,
        waves: updatedWaves,
      };
    },
    [leadTimeBufferDays],
  );

  const handleBatchWaveDateChange = useCallback(
    (
      updates: {
        waveNumber: number;
        newOrderDate: string;
        newArrivalDate: string;
      }[],
    ) => {
      if (updates.length === 0) return;
      const savedPlanObj = savedPlans.find((p) => p.id === activeSavedPlanId);
      const sourcePlan = simulatedPlan || savedPlanObj;
      if (!sourcePlan) return;

      if (activeSavedPlanId) {
        setActiveSavedPlanId(null);
        setIsRevisionEditMode(true);
      }
      setSimulatedPlan(applyBatchWaveUpdatesToPlan(sourcePlan, updates));
    },
    [simulatedPlan, savedPlans, activeSavedPlanId, applyBatchWaveUpdatesToPlan],
  );

  const handleWaveDateChange = useCallback(
    (waveNumber: number, orderDate: string, arrivalDate: string) => {
      handleBatchWaveDateChange([
        {
          waveNumber,
          newOrderDate: orderDate,
          newArrivalDate: arrivalDate,
        },
      ]);
    },
    [handleBatchWaveDateChange],
  );

  const handleApplyVendorSlipSimulation = useCallback(
    (slipDays: number) => {
      setVendorSlipSimDays(slipDays);
      if (slipDays === 0) {
        runSimulation({ overrideProjectId: selectedProjectId });
        return;
      }
      const savedPlanObj = savedPlans.find((p) => p.id === activeSavedPlanId);
      const sourceWaves = (simulatedPlan?.waves || savedPlanObj?.waves || []) as any[];
      if (!sourceWaves.length) return;
      const todayIso = new Date().toISOString().split("T")[0];
      const basePlan = simulatedPlan || savedPlanObj;

      const updatedWaves = sourceWaves.map((w: any) => {
        if (w.status === "GRN_RECEIVED") return w;
        const baseOrder = w.target_order_date || todayIso;
        const baseArrival = w.target_arrival_date || todayIso;
        const slippedArrival = addWorkingDaysIso(baseArrival, slipDays);
        const maxLt = Math.max(1, Number(w.max_lead_time_days || 4));
        const scheduleEval = evaluateWaveWorkingDaySchedule({
          orderDate: baseOrder,
          arrivalDate: slippedArrival,
          productionNeedDate: w.production_need_date || baseArrival,
          maxLeadTimeDays: maxLt + Math.max(0, slipDays),
          bufferWorkingDays: leadTimeBufferDays,
          todayIso,
        });

        return {
          ...w,
          target_order_date: scheduleEval.target_order_date,
          target_arrival_date: scheduleEval.target_arrival_date,
          feasible_order_date: scheduleEval.feasible_order_date,
          feasible_arrival_date: scheduleEval.feasible_arrival_date,
          planned_slack_days: scheduleEval.planned_slack_days,
          feasible_slack_days: scheduleEval.feasible_slack_days,
          bottleneck_delay_days: scheduleEval.bottleneck_delay_days,
          is_expedite_required: scheduleEval.is_expedite_required,
          is_bottleneck: scheduleEval.is_bottleneck,
          bottleneck_severity: scheduleEval.bottleneck_severity,
        };
      });

      setActiveSavedPlanId(null);
      setSimulatedPlan({
        ...basePlan,
        waves: updatedWaves,
      });
    },
    [
      simulatedPlan,
      savedPlans,
      activeSavedPlanId,
      selectedProjectId,
      leadTimeBufferDays,
      runSimulation,
    ],
  );

  const handleAutoRealignSchedule = useCallback(() => {
    const savedPlanObj = savedPlans.find((p) => p.id === activeSavedPlanId);
    const sourceWaves = (simulatedPlan?.waves ||
      savedPlanObj?.waves ||
      []) as any[];
    if (!sourceWaves.length) return;

    const todayIso = snapToWorkingDayIso(
      new Date().toISOString().split("T")[0],
      "NEXT",
    );
    const basePlan = simulatedPlan || savedPlanObj;

    const realignedWaves = sourceWaves.map((w: any) => {
      if (w.status === "GRN_RECEIVED") return w;
      const maxLt = Math.max(1, Number(w.max_lead_time_days || 4));
      const baseProdNeed = snapToWorkingDayIso(
        w.production_need_date ||
          addWorkingDaysIso(todayIso, maxLt + leadTimeBufferDays),
        "NEXT",
      );

      // Desired arrival is leadTimeBufferDays working days prior to BOP station start
      let targetArrival = addWorkingDaysIso(baseProdNeed, -leadTimeBufferDays);
      let targetOrder = addWorkingDaysIso(targetArrival, -maxLt);
      let effectiveProdNeed = baseProdNeed;

      // If ideal order date is in the past, clamp order to today (working day) and push BOP need if needed
      if (targetOrder < todayIso) {
        targetOrder = todayIso;
        targetArrival = addWorkingDaysIso(todayIso, maxLt);
        if (targetArrival > effectiveProdNeed) {
          effectiveProdNeed = addWorkingDaysIso(
            targetArrival,
            leadTimeBufferDays,
          );
        }
      }

      const scheduleEval = evaluateWaveWorkingDaySchedule({
        orderDate: targetOrder,
        arrivalDate: targetArrival,
        productionNeedDate: effectiveProdNeed,
        maxLeadTimeDays: maxLt,
        bufferWorkingDays: leadTimeBufferDays,
        todayIso,
      });

      return {
        ...w,
        target_order_date: scheduleEval.target_order_date,
        target_arrival_date: scheduleEval.target_arrival_date,
        feasible_order_date: scheduleEval.feasible_order_date,
        feasible_arrival_date: scheduleEval.feasible_arrival_date,
        production_need_date: scheduleEval.production_need_date,
        planned_slack_days: scheduleEval.planned_slack_days,
        feasible_slack_days: scheduleEval.feasible_slack_days,
        bottleneck_delay_days: scheduleEval.bottleneck_delay_days,
        is_bottleneck: scheduleEval.is_bottleneck,
        is_expedite_required: scheduleEval.is_expedite_required,
        bottleneck_severity: scheduleEval.bottleneck_severity,
      };
    });

    setVendorSlipSimDays(0);
    setActiveSavedPlanId(null);
    setSimulatedPlan({
      ...basePlan,
      waves: realignedWaves,
    });
    showToast(
      `Schedule auto-realigned across ${realignedWaves.length} wave(s) on Mon–Fri working days (${leadTimeBufferDays}wd buffer)`,
      "success",
    );
  }, [
    simulatedPlan,
    savedPlans,
    activeSavedPlanId,
    leadTimeBufferDays,
    showToast,
  ]);

  const handleWaveItemQtyChange = useCallback(
    (waveNumber: number, itemIndex: number, newQty: number) => {
      const validQty = Number(Math.max(0.01, Number(newQty) || 0.01).toFixed(2));

      setSimulatedPlan((prev: any) => {
        if (!prev || !Array.isArray(prev.waves)) return prev;
        const updatedWaves = prev.waves.map((w: any) => {
          if (w.wave_number !== waveNumber) return w;
          const nextItems = w.items.map((it: any, idx: number) => {
            if (idx !== itemIndex) return it;
            const nextSubtotal = Math.round(
              validQty * Number(it.unit_price || 0),
            );
            const netBase = Number(it.net_required_qty ?? it.allocated_wave_qty ?? 0);
            const itemMoq = Math.max(1, Number(it.moq || 1));
            const nextSurplus =
              itemMoq > 1
                ? Number(Math.max(0, validQty - netBase).toFixed(2))
                : 0;
            return {
              ...it,
              allocated_wave_qty: validQty,
              moq_surplus_qty: nextSurplus,
              subtotal_cost: nextSubtotal,
            };
          });
          const nextWaveQty = Number(
            nextItems
              .reduce(
                (s: number, it: any) => s + Number(it.allocated_wave_qty || 0),
                0,
              )
              .toFixed(2),
          );
          const nextWaveCost = nextItems.reduce(
            (s: number, it: any) => s + Number(it.subtotal_cost || 0),
            0,
          );

          return {
            ...w,
            items: nextItems,
            total_qty_units: nextWaveQty,
            estimated_cost: nextWaveCost,
          };
        });

        const totalLot = Number(
          updatedWaves
            .reduce(
              (s: number, w: any) => s + Number(w.total_qty_units || 0),
              0,
            )
            .toFixed(2),
        );
        const totalBudget = updatedWaves.reduce(
          (s: number, w: any) => s + Number(w.estimated_cost || 0),
          0,
        );

        return {
          ...prev,
          total_lot_qty: totalLot,
          total_estimated_budget: totalBudget,
          waves: updatedWaves,
        };
      });
    },
    [],
  );

  const handleItemVendorChange = useCallback(
    async (
      waveNumber: number,
      itemIndex: number,
      item: any,
      newSupplierId: string,
    ) => {
      const supObj = suppliers.find((s) => s.id === newSupplierId);

      if (
        activeSavedPlanId &&
        item.id &&
        !String(item.id).startsWith("PPI-SIM")
      ) {
        try {
          const res = await apiFetch(
            `/api/purchasing/procurement-plans/${activeSavedPlanId}/items/${item.id}/supplier`,
            {
              method: "PATCH",
              body: JSON.stringify({ supplier_id: newSupplierId || null }),
            },
            user?.username,
          );
          if (res.ok) {
            await fetchCandidatesAndPlans();
            showToast(
              res.data?.recalculated_order_date
                ? `Supplier updated (${res.data.lead_time_days}wd LT · Order release ${res.data.recalculated_order_date})`
                : "Supplier & working-day lead time updated",
              "success",
            );
          } else {
            showToast(res.error || "Failed to update supplier", "error");
          }
        } catch (err) {
          console.error(err);
          showToast("Failed to update supplier", "error");
        }
        return;
      }

      const todayIso = new Date().toISOString().split("T")[0];
      setSimulatedPlan((prev: any) => {
        if (!prev || !Array.isArray(prev.waves)) return prev;
        return {
          ...prev,
          waves: prev.waves.map((w: any) => {
            if (w.wave_number !== waveNumber) return w;
            const nextItems = (w.items || []).map((it: any, idx: number) => {
              if (idx !== itemIndex) return it;
              const resolvedLt = resolveEffectiveLeadTimeDays(
                supObj?.lead_time_days,
                it.lead_time_days,
                4,
              );
              const resolvedMoq = Math.max(
                1,
                Number(supObj?.moq || it.moq || 1),
              );
              return {
                ...it,
                preferred_supplier_id: supObj?.id || null,
                preferred_supplier_name: supObj?.name || null,
                lead_time_days: resolvedLt,
                moq: resolvedMoq,
              };
            });

            const nextMaxLt = Math.max(
              1,
              ...nextItems.map((it: any) => Number(it.lead_time_days || 4)),
            );
            const arrivalIso = snapToWorkingDayIso(
              w.target_arrival_date || todayIso,
              "PREV",
            );
            const recalcOrderDate = addWorkingDaysIso(arrivalIso, -nextMaxLt);
            const scheduleEval = evaluateWaveWorkingDaySchedule({
              orderDate: recalcOrderDate,
              arrivalDate: arrivalIso,
              productionNeedDate: w.production_need_date || arrivalIso,
              maxLeadTimeDays: nextMaxLt,
              bufferWorkingDays: leadTimeBufferDays,
              todayIso,
            });

            return {
              ...w,
              max_lead_time_days: nextMaxLt,
              target_order_date: scheduleEval.target_order_date,
              target_arrival_date: scheduleEval.target_arrival_date,
              feasible_order_date: scheduleEval.feasible_order_date,
              feasible_arrival_date: scheduleEval.feasible_arrival_date,
              planned_slack_days: scheduleEval.planned_slack_days,
              feasible_slack_days: scheduleEval.feasible_slack_days,
              bottleneck_delay_days: scheduleEval.bottleneck_delay_days,
              is_expedite_required: scheduleEval.is_expedite_required,
              is_bottleneck: scheduleEval.is_bottleneck,
              bottleneck_severity: scheduleEval.bottleneck_severity,
              items: nextItems,
            };
          }),
        };
      });
    },
    [
      suppliers,
      activeSavedPlanId,
      user?.username,
      fetchCandidatesAndPlans,
      showToast,
      leadTimeBufferDays,
    ],
  );

  const handleSavePlan = async () => {
    if (!simulatedPlan || !simulatedPlan.waves?.length) return;

    // Strict ISA-95 Engineering Readiness Hard-Stop (BOM Authorized + BOP Authorized + 100% BOM→BOP Allocation)
    const activeCand = prCandidates.find(
      (c) => c.project_id === simulatedPlan.project_id,
    );
    const unallocList =
      simulatedPlan?.mrp_summary?.unallocated_bom_items ||
      activeCand?.mrp_summary?.unallocated_bom_items ||
      [];
    if (
      activeCand?.is_ready_for_submit === false ||
      unallocList.length > 0
    ) {
      const reason =
        activeCand?.readiness_blockers?.[0] ||
        `${unallocList.length} BOM material(s) not fully allocated to a BOP Product Card.`;
      showToast(`Submission blocked: ${reason}`, "error");
      return;
    }

    // Strict 100% BOM/PR Reconciliation Gate before submitting strategy
    const reconCheck = evaluateProcurementReconciliation(simulatedPlan.waves);
    if (!reconCheck.isFullyReconciled) {
      setShowItemsTable(true);
      setActiveOutputTab("RECONCILIATION_MATRIX");
      showToast(
        `Submit blocked: ${reconCheck.unbalancedCount} material(s) do not match 100% of BOM/PR baseline (${reconCheck.shortfallCount} shortfall, ${reconCheck.excessNonMoqCount} over-allocated). Normalize quantities first.`,
        "error",
      );
      return;
    }

    setIsSaving(true);
    try {
      const res = await apiFetch(
        "/api/purchasing/procurement-plans",
        {
          method: "POST",
          body: JSON.stringify({
            project_id: simulatedPlan.project_id,
            project_name: simulatedPlan.project_name,
            spk_number: simulatedPlan.spk_number,
            plan_name: `Manufacturing Wave Plan — ${simulatedPlan.project_name}`,
            strategy_mode: simulatedPlan.strategy_mode,
            wot_lots_per_wave:
              Number(simulatedPlan.wot_lots_per_wave) || wotLotsPerWave,
            master_lot_size: Number(simulatedPlan.master_lot_size) || 10,
            total_wot_lots: Number(simulatedPlan.total_wot_lots) || 1,
            shift_hours: Number(simulatedPlan.shift_hours) || 8,
            factory_factor: Number(simulatedPlan.factory_factor) || 85,
            lead_time_buffer_days: leadTimeBufferDays,
            wave_interval_days: Number(simulatedPlan.wave_interval_days || 0),
            waves: simulatedPlan.waves,
          }),
        },
        user?.username,
      );

      if (res.ok && res.data?.id) {
        showToast(
          res.data.message ||
            `Strategy submitted! Plan ${res.data.plan_code} & Master PR ${res.data.master_pr_number || ""} routed to PR Registry & MRP Netting for Manager Gate 2 authorization.`,
          "success",
        );
        setSimulatedPlan(null);
        setIsRevisionEditMode(false);
        await fetchCandidatesAndPlans();
        setActiveSavedPlanId(res.data.id);
        onRefreshProcurementData();
      } else {
        showToast(res.error || "Failed to submit strategy", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to submit strategy", "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleUnlockForRevisionEdit = useCallback(() => {
    const savedPlanObj = savedPlans.find((p) => p.id === activeSavedPlanId);
    if (!savedPlanObj) return;
    setSimulatedPlan({
      ...savedPlanObj,
      waves: (savedPlanObj.waves || []).map((w: any) => ({
        ...w,
        items: (w.items || []).map((it: any) => ({ ...it })),
      })),
    });
    setActiveSavedPlanId(null);
    setIsRevisionEditMode(true);
    setIsStrategyPlanningActive(true);
    showToast(
      `Plan ${savedPlanObj.plan_code} unlocked for revision. Adjust waves on the GANTT or table and click "Resubmit Strategy".`,
      "info",
    );
  }, [savedPlans, activeSavedPlanId, showToast]);

  const handleRequestRevision = async () => {
    if (!activeSavedPlanId || !revisionNoteInput.trim()) {
      showToast("Please enter a revision note for the Procurement Planner", "error");
      return;
    }
    setIsRequestingRevision(true);
    try {
      const res = await apiFetch(
        `/api/purchasing/procurement-plans/${activeSavedPlanId}/request-revision`,
        {
          method: "POST",
          body: JSON.stringify({ revision_note: revisionNoteInput.trim() }),
        },
        user?.username,
      );
      if (res.ok) {
        showToast(
          res.data?.message || "Strategy returned for revision",
          "success",
        );
        setIsRevisionModalOpen(false);
        setRevisionNoteInput("");
        await fetchCandidatesAndPlans();
        onRefreshProcurementData();
      } else {
        showToast(res.error || "Failed to return strategy for revision", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to return strategy for revision", "error");
    } finally {
      setIsRequestingRevision(false);
    }
  };

  const handlePushWaveToPr = async (planId: string, wave: any) => {
    setPushingPrWaveId(wave.id);
    try {
      const res = await apiFetch(
        `/api/purchasing/procurement-plans/${planId}/waves/${wave.id}/push-to-pr`,
        { method: "POST" },
        user?.username,
      );

      if (res.ok && res.data) {
        showToast(
          res.data.message ||
            `Wave ${wave.wave_number} synced to PR (${res.data.pr_number})`,
          "success",
        );
        await fetchCandidatesAndPlans();
        onRefreshProcurementData();
      } else {
        showToast(res.error || "Failed to push wave to PR", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to push wave to PR", "error");
    } finally {
      setPushingPrWaveId(null);
    }
  };

  const handlePushAllWavesToPr = async (planId: string) => {
    if (!planId || isPushingAllPr) return;
    setIsPushingAllPr(true);
    try {
      const res = await apiFetch(
        `/api/purchasing/procurement-plans/${planId}/push-all-to-pr`,
        { method: "POST" },
        user?.username,
      );

      if (res.ok && res.data) {
        showToast(
          res.data.message ||
            "All waves synced to PRs with planned delivery dates",
          "success",
        );
        await fetchCandidatesAndPlans();
        onRefreshProcurementData();
      } else {
        showToast(res.error || "Failed to sync waves to PRs", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to sync waves to PRs", "error");
    } finally {
      setIsPushingAllPr(false);
    }
  };

  const handleResetAllPlansToZero = async () => {
    try {
      const res = await apiFetch(
        "/api/purchasing/procurement-plans/reset-all",
        { method: "POST" },
        user?.username,
      );
      if (res.ok) {
        showToast(
          res.data?.message ||
            "All active plans reset and PR items returned to queue",
          "success",
        );
        setActiveSavedPlanId(null);
        setSimulatedPlan(null);
        setSelectedProjectId("");
        setIsStrategyPlanningActive(false);
        await fetchCandidatesAndPlans();
        onRefreshProcurementData();
      } else {
        showToast(res.error || "Failed to reset procurement plans", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to reset procurement plans", "error");
    }
  };

  const handleSyncWaveDatesToMaster = async (planId: string) => {
    if (!planId || isSyncingMasterDates) return;
    setIsSyncingMasterDates(true);
    try {
      const res = await apiFetch(
        `/api/purchasing/procurement-plans/${planId}/sync-master-dates`,
        { method: "POST" },
        user?.username,
      );
      if (res.ok) {
        showToast(
          res.data?.message || "Wave dates synchronized with Setup & Master",
          "success",
        );
        await fetchCandidatesAndPlans();
        onRefreshProcurementData();
      } else {
        showToast(res.error || "Failed to synchronize wave dates", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to synchronize wave dates", "error");
    } finally {
      setIsSyncingMasterDates(false);
    }
  };

  const handleAuthorizeMasterPr = async (planId: string) => {
    if (!planId || isAuthorizingMasterPr) return;

    const targetPlan = savedPlans.find((p) => p.id === planId);
    if (targetPlan && Array.isArray(targetPlan.waves)) {
      const reconCheck = evaluateProcurementReconciliation(targetPlan.waves);
      if (!reconCheck.isFullyReconciled) {
        setShowItemsTable(true);
        setActiveOutputTab("RECONCILIATION_MATRIX");
        showToast(
          `Authorization blocked: ${reconCheck.unbalancedCount} material(s) are unbalanced against 100% BOM/PR baseline. Normalize quantities before authorizing Master PR.`,
          "error",
        );
        return;
      }
    }

    setIsAuthorizingMasterPr(true);
    try {
      const res = await apiFetch(
        `/api/purchasing/procurement-plans/${planId}/authorize-master-pr`,
        { method: "POST" },
        user?.username,
      );
      if (res.ok) {
        showToast(
          res.data?.message ||
            `Master PR ${res.data?.master_pr_number || ""} authorized by Manager for PO release`,
          "success",
        );
        await fetchCandidatesAndPlans();
        onRefreshProcurementData();
      } else {
        showToast(res.error || "Failed to authorize Master PR", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to authorize Master PR", "error");
    } finally {
      setIsAuthorizingMasterPr(false);
    }
  };

  const handleRebalanceQuantities = async () => {
    if (activeSavedPlanId) {
      setIsRebalancingQty(true);
      try {
        const res = await apiFetch(
          `/api/purchasing/procurement-plans/${activeSavedPlanId}/rebalance-quantities`,
          { method: "POST" },
          user?.username,
        );
        if (res.ok) {
          showToast(
            res.data?.message ||
              "Wave quantities normalized to match 100% of baseline BOM/PR requirements",
            "success",
          );
          await fetchCandidatesAndPlans();
          onRefreshProcurementData();
        } else {
          showToast(res.error || "Failed to rebalance wave quantities", "error");
        }
      } catch (err) {
        console.error(err);
        showToast("Failed to rebalance wave quantities", "error");
      } finally {
        setIsRebalancingQty(false);
      }
      return;
    }

    // Client-side MOQ-aware rebalance for uncommitted simulatedPlan
    if (!simulatedPlan || !Array.isArray(simulatedPlan.waves)) return;
    setSimulatedPlan((prev: any) => {
      if (!prev || !Array.isArray(prev.waves)) return prev;
      const itemMap = new Map<
        string,
        {
          baselineQty: number;
          moq: number;
          entries: { waveIdx: number; itemIdx: number; qty: number }[];
        }
      >();

      prev.waves.forEach((w: any, wIdx: number) => {
        (w.items || []).forEach((it: any, iIdx: number) => {
          const code = String(it.item_code || it.item_name || "");
          const alloc = Number(it.allocated_wave_qty || 0);
          const base = Number(it.total_project_qty || alloc);
          const itemMoq = Math.max(1, Number(it.moq || 1));
          if (!itemMap.has(code)) {
            itemMap.set(code, { baselineQty: base, moq: itemMoq, entries: [] });
          }
          const grp = itemMap.get(code)!;
          if (base > grp.baselineQty) grp.baselineQty = base;
          if (itemMoq > grp.moq) grp.moq = itemMoq;
          grp.entries.push({ waveIdx: wIdx, itemIdx: iIdx, qty: alloc });
        });
      });

      const nextWaves = prev.waves.map((w: any) => ({
        ...w,
        items: (w.items || []).map((it: any) => ({ ...it })),
      }));

      for (const [, grp] of itemMap.entries()) {
        const currentSum = grp.entries.reduce((s, e) => s + e.qty, 0);
        let runningNet = 0;
        grp.entries.forEach((e, idx) => {
          let netTarget = 0;
          if (idx === grp.entries.length - 1) {
            netTarget = Number(
              Math.max(0.01, grp.baselineQty - runningNet).toFixed(2),
            );
          } else if (currentSum > 0) {
            netTarget = Number(
              Math.max(0.01, (e.qty / currentSum) * grp.baselineQty).toFixed(2),
            );
            runningNet += netTarget;
          } else {
            netTarget = Number(
              Math.max(0.01, grp.baselineQty / grp.entries.length).toFixed(2),
            );
            runningNet += netTarget;
          }

          const moqRounded = applyMoqRounding(netTarget, grp.moq);
          const targetItem = nextWaves[e.waveIdx].items[e.itemIdx];
          targetItem.net_required_qty = netTarget;
          targetItem.moq = moqRounded.moq;
          targetItem.moq_surplus_qty = moqRounded.surplusQty;
          targetItem.allocated_wave_qty = moqRounded.orderedQty;
          targetItem.subtotal_cost = Math.round(
            moqRounded.orderedQty * Number(targetItem.unit_price || 0),
          );
        });
      }

      const recomputedWaves = nextWaves.map((w: any) => {
        const nextWaveQty = Number(
          (w.items || [])
            .reduce(
              (s: number, it: any) => s + Number(it.allocated_wave_qty || 0),
              0,
            )
            .toFixed(2),
        );
        const nextWaveCost = (w.items || []).reduce(
          (s: number, it: any) => s + Number(it.subtotal_cost || 0),
          0,
        );
        return {
          ...w,
          total_qty_units: nextWaveQty,
          estimated_cost: nextWaveCost,
        };
      });

      return {
        ...prev,
        total_lot_qty: Number(
          recomputedWaves
            .reduce((s: number, w: any) => s + Number(w.total_qty_units || 0), 0)
            .toFixed(2),
        ),
        total_estimated_budget: recomputedWaves.reduce(
          (s: number, w: any) => s + Number(w.estimated_cost || 0),
          0,
        ),
        waves: recomputedWaves,
      };
    });
    showToast(
      "Simulated wave quantities normalized to 100% baseline with MOQ rounding",
      "success",
    );
  };

  const displayedSavedPlan = savedPlans.find(
    (p) => p.id === activeSavedPlanId,
  );
  const activePlanView = displayedSavedPlan || simulatedPlan;
  const selectedCandidate = prCandidates.find(
    (c) => c.project_id === selectedProjectId,
  );

  const canViewPrPrices = canViewDocFinancials(user, "PR");
  const canAuthorizeMasterPr = useMemo(() => {
    if (!user) return false;
    const role = String(user.role || "").toUpperCase();
    const level = String(user.level || "").toUpperCase();
    const dept = String(user.department || "").toUpperCase();
    if (
      role === "ADMIN" ||
      role === "SUPER_ADMIN" ||
      role === "SUPERADMIN" ||
      role === "DIRECTOR" ||
      role === "BOD" ||
      role === "FC" ||
      role === "FINANCIAL_CONTROLLER" ||
      dept.includes("FINANCE") ||
      dept === "FC"
    ) {
      return true;
    }
    if (
      level === "MANAGER" ||
      role.includes("MANAGER") ||
      role.includes("HEAD") ||
      role.includes("LEAD") ||
      dept.includes("PROCUREMENT") ||
      dept.includes("PURCHASING")
    ) {
      return true;
    }
    return false;
  }, [user]);

  const computedWavesCount = activePlanView?.waves?.length || 0;
  const totalWotLots = Number(
    activePlanView?.total_wot_lots ??
      selectedCandidate?.total_wot_lots ??
      1,
  );
  const masterLotSize = Number(
    activePlanView?.master_lot_size ??
      selectedCandidate?.master_lot_size ??
      10,
  );
  const targetOrderQty = Number(
    activePlanView?.target_order_qty ??
      selectedCandidate?.target_order_qty ??
      masterLotSize * totalWotLots,
  );

  const wave1Obj =
    activePlanView?.waves?.find((w: any) => Number(w.wave_number) === 1) ||
    activePlanView?.waves?.[0] ||
    null;
  const masterStartDate =
    displayedSavedPlan?.master_start_date ||
    activePlanView?.master_start_date ||
    activePlanView?.wo_start_date ||
    selectedCandidate?.wo_start_date ||
    null;
  const masterEndDate =
    displayedSavedPlan?.master_end_date ||
    activePlanView?.master_end_date ||
    activePlanView?.wo_end_date ||
    selectedCandidate?.wo_end_date ||
    null;

  const isMasterCommitted = Boolean(
    activePlanView?.is_master_set ?? selectedCandidate?.is_master_set,
  );
  const isHorizonDrifted = Boolean(
    displayedSavedPlan?.is_horizon_drifted ||
      (displayedSavedPlan &&
        masterStartDate &&
        wave1Obj &&
        wave1Obj.status === "PLANNED" &&
        String(wave1Obj.production_need_date).slice(0, 10) !==
          String(masterStartDate).slice(0, 10)),
  );

  const criticalItemsTotal = Number(
    activePlanView?.critical_items_count ?? 0,
  );
  const coreItemsTotal = Number(activePlanView?.core_items_count ?? 0);
  const supportingItemsTotal = Number(
    activePlanView?.supporting_items_count ?? 0,
  );

  const mrpSummary =
    activePlanView?.mrp_summary || selectedCandidate?.mrp_summary || null;

  // Compute Reconciliation Summary & Matrix via shared strict 100% + MOQ engine
  const computedReconciliationSummary = useMemo(() => {
    if (!activePlanView?.waves || !Array.isArray(activePlanView.waves)) {
      return evaluateProcurementReconciliation([]);
    }
    return evaluateProcurementReconciliation(activePlanView.waves);
  }, [activePlanView]);

  const computedReconciliationMatrix: ReconciliationRow[] =
    computedReconciliationSummary.rows;

  // Compute Consolidated Master PR Schedule Lines & Summary
  const computedMasterPrSummary = useMemo(() => {
    const backendSummary = displayedSavedPlan?.master_pr_summary;
    const waves = Array.isArray(activePlanView?.waves)
      ? activePlanView.waves
      : [];

    const masterPrNumber =
      backendSummary?.master_pr_number ||
      displayedSavedPlan?.master_pr_number ||
      (displayedSavedPlan?.plan_code
        ? `PR-${displayedSavedPlan.plan_code}`
        : `PR-WAVE-DRAFT-${String(activePlanView?.project_id || "SIM").slice(-4).toUpperCase()}`);

    const masterPrStatus: string =
      backendSummary?.master_pr_status ||
      (waves.some((w: any) => w.status === "PO_ISSUED" || w.status === "GRN_RECEIVED")
        ? "ORDERED"
        : waves.some((w: any) => w.status === "PR_AUTHORIZED")
          ? "AUTHORIZED"
          : waves.some((w: any) => w.status === "PR_DRAFTED" || w.status === "PR_PUSHED")
            ? "DRAFTED"
            : "UNSYNCED");

    const prLinesMap = new Map<string, any>();
    if (Array.isArray(backendSummary?.pr_lines)) {
      for (const pl of backendSummary.pr_lines) {
        if (pl.plan_wave_id && pl.item_code) {
          prLinesMap.set(`${pl.plan_wave_id}::${pl.item_code}`, pl);
        }
      }
    }

    const lines: MasterPrPreviewLine[] = [];
    for (const w of waves) {
      const wStatus = String(w.status || "PLANNED");
      for (const it of w.items || []) {
        const matchedPrLine = w.id
          ? prLinesMap.get(`${w.id}::${it.item_code}`)
          : null;
        let lineStatus: MasterPrPreviewLine["line_status"] = "UNSYNCED";
        if (wStatus === "GRN_RECEIVED" || matchedPrLine?.status === "RECEIVED") {
          lineStatus = "GRN_RECEIVED";
        } else if (
          wStatus === "PO_ISSUED" ||
          it.po_id ||
          matchedPrLine?.po_id
        ) {
          lineStatus = "PO_LINKED";
        } else if (
          wStatus === "PR_AUTHORIZED" ||
          masterPrStatus === "AUTHORIZED" ||
          matchedPrLine?.status === "AUTHORIZED"
        ) {
          lineStatus = "PR_AUTHORIZED";
        } else if (
          wStatus === "PR_DRAFTED" ||
          wStatus === "PR_PUSHED" ||
          Boolean(matchedPrLine)
        ) {
          lineStatus = "PR_DRAFTED";
        }

        lines.push({
          id: it.id || `${w.wave_number}-${it.item_code}`,
          wave_number: Number(w.wave_number),
          station_focus: w.station_focus || `Wave ${w.wave_number}`,
          lot_split_label:
            matchedPrLine?.lot_split_label ||
            `Wave ${w.wave_number} (${w.wot_lot_range || w.station_focus})`,
          item_code: it.item_code || "",
          item_name: it.item_name || "",
          spec: [it.dimension, it.spec].filter(Boolean).join(" · "),
          uom: it.uom || "PCS",
          product_node_name: it.product_node_name || null,
          preferred_supplier_name:
            it.preferred_supplier_name ||
            matchedPrLine?.preferred_supplier_name ||
            suppliers[0]?.name ||
            null,
          order_release_date: w.target_order_date || null,
          expected_delivery_date:
            matchedPrLine?.expected_delivery_date ||
            w.target_arrival_date ||
            "",
          production_need_date: w.production_need_date || null,
          allocated_wave_qty: Number(it.allocated_wave_qty || 0),
          baseline_required_qty: Number(
            it.total_project_qty || it.allocated_wave_qty || 0,
          ),
          unit_price: Number(it.unit_price || 0),
          subtotal_cost: Number(it.subtotal_cost || 0),
          line_status: lineStatus,
          po_number: it.po_number || matchedPrLine?.po_number || null,
        });
      }
    }

    const syncedWavesCount = waves.filter(
      (w: any) => w.status && w.status !== "PLANNED",
    ).length;

    return {
      masterPrId: backendSummary?.master_pr_id || displayedSavedPlan?.master_pr_id || null,
      masterPrNumber,
      masterPrStatus,
      syncedWavesCount,
      totalWavesCount: waves.length,
      lines,
      createdAt: backendSummary?.master_pr_created_at || displayedSavedPlan?.created_at || null,
      requesterName: backendSummary?.master_pr_requester || displayedSavedPlan?.created_by || null,
    };
  }, [displayedSavedPlan, activePlanView, suppliers]);

  const ganttRows: WaveGanttRow[] = useMemo(() => {
    if (!activePlanView?.waves || !Array.isArray(activePlanView.waves)) return [];
    return activePlanView.waves.map((w: any) => ({
      id: w.id || `wave-${w.wave_number}`,
      wave_number: Number(w.wave_number),
      station_focus: w.station_focus || `Stage ${w.wave_number}`,
      bop_process_summary: w.bop_process_summary || "",
      target_order_date: w.target_order_date || new Date().toISOString().split("T")[0],
      target_arrival_date: w.target_arrival_date || new Date().toISOString().split("T")[0],
      feasible_arrival_date: w.feasible_arrival_date,
      production_need_date: w.production_need_date || w.target_arrival_date,
      process_end_date: w.process_end_date,
      max_lead_time_days: Number(w.max_lead_time_days || 4),
      process_duration_days: Number(w.process_duration_days || 2),
      wot_lot_range: w.wot_lot_range,
      total_qty_units: Number(w.total_qty_units || 0),
      estimated_cost: Number(w.estimated_cost || 0),
      status: w.status,
      items: Array.isArray(w.items)
        ? w.items.map((it: any) => ({
            id: it.id || it.item_code,
            item_code: it.item_code || "",
            item_name: it.item_name || "",
            uom: it.uom || "PCS",
            allocated_wave_qty: Number(it.allocated_wave_qty || 0),
            unit_price: Number(it.unit_price || 0),
            subtotal_cost: Number(it.subtotal_cost || 0),
            lead_time_days: Number(it.lead_time_days || 4),
            station_code: it.station_code || "",
            station_need_date: it.station_need_date || w.production_need_date,
            process_step_name: it.process_step_name || "",
            product_node_name: it.product_node_name,
            priority_tier: it.priority_tier,
            preferred_supplier_name: it.preferred_supplier_name,
          }))
        : [],
    }));
  }, [activePlanView]);

  const hasActivePlanData =
    Boolean(activePlanView) &&
    Array.isArray(activePlanView?.waves) &&
    activePlanView.waves.length > 0;

  const selectedUnallocatedItems =
    mrpSummary?.unallocated_bom_items ||
    selectedCandidate?.mrp_summary?.unallocated_bom_items ||
    [];
  const selectedReadinessBlockers = selectedCandidate?.readiness_blockers || [];
  const isSubmitBlockedByReadiness = Boolean(
    selectedCandidate &&
      (selectedCandidate.is_ready_for_submit === false ||
        selectedUnallocatedItems.length > 0),
  );
  const selectedAllocationPct = Number(
    mrpSummary?.bom_to_bop_allocation_pct ??
      selectedCandidate?.bom_to_bop_allocation_pct ??
      100,
  );

  return (
    <div className="space-y-4">
      {/* 
        ========================================================================
        TOP HEAD BAR: Project Selector Dropdown + Readiness Diagnostics + Actions
        ========================================================================
      */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl p-4 shadow-2xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          {/* Left: Project Selector + Sync Button */}
          <div className="flex-1 min-w-[260px] max-w-xl">
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="project-selector"
                className="block text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400"
              >
                Manufacturing Project ({prCandidates.length} Active)
              </label>
              {candidateDiagnostics && (
                <span className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400">
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    {candidateDiagnostics.ready_projects_count} ready
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span
                    className={
                      candidateDiagnostics.blocked_projects_count > 0
                        ? "text-amber-700 dark:text-amber-400 font-semibold"
                        : ""
                    }
                  >
                    {candidateDiagnostics.blocked_projects_count} pending gate
                  </span>
                  {candidateDiagnostics.error_count > 0 && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span className="text-rose-700 dark:text-rose-400 font-semibold">
                        {candidateDiagnostics.error_count} error
                      </span>
                    </>
                  )}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <select
                id="project-selector"
                ref={projectSelectRef}
                value={selectedProjectId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedProjectId(nextId);
                  setSimulatedPlan(null);
                  setSimError(null);
                  setIsStrategyPlanningActive(false);
                  if (nextId) {
                    const matchingPlan = savedPlans.find(
                      (p) => p.project_id === nextId,
                    );
                    if (matchingPlan) {
                      setActiveSavedPlanId(matchingPlan.id);
                    } else {
                      setActiveSavedPlanId(null);
                    }
                  } else {
                    setActiveSavedPlanId(null);
                  }
                }}
                className="no-base-style flex-1 h-9 px-3 text-xs bg-white dark:bg-stone-850 border border-stone-300 dark:border-stone-700 rounded-lg font-semibold text-stone-900 dark:text-stone-100 focus:border-stone-500 focus:outline-none"
              >
                <option value="">-- Select Manufacturing Project --</option>
                {prCandidates.map((cand) => {
                  const readinessLabel = cand.integration_error
                    ? "[Integration Error]"
                    : cand.is_ready_for_submit === false
                      ? `[Gate Blocked · BOP ${cand.bom_to_bop_allocation_pct ?? 0}%]`
                      : cand.pending_item_count > 0
                        ? `[READY · ${cand.pending_item_count} items]`
                        : "[READY · Stock Covered]";
                  return (
                    <option key={cand.project_id} value={cand.project_id}>
                      {cand.spk_number ? `[${cand.spk_number}] ` : ""}
                      {cand.project_name} — {readinessLabel}
                    </option>
                  );
                })}
              </select>
              <Button
                type="button"
                variant="secondary"
                size="icon-sm"
                onClick={() => {
                  fetchCandidatesAndPlans();
                  if (selectedProjectId && !activeSavedPlanId) {
                    runSimulation({ overrideProjectId: selectedProjectId });
                  }
                }}
                disabled={isLoading || isSimulating}
                title="Refresh Active Projects & Re-run MRP Netting"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isLoading || isSimulating ? "animate-spin" : ""}`}
                />
              </Button>
            </div>
          </div>

          {/* Right: Strategy Actions (Active in Strategy Mode or locked shortcuts) */}
          <div className="flex flex-wrap items-center gap-2 sm:self-end">
            {hasActivePlanData && (
              <Button
                size="sm"
                variant="outline"
                leftIcon={<Eye className="w-3.5 h-3.5" />}
                onClick={() => setIsPrPreviewOpen(true)}
                className="text-xs font-semibold"
                title="Preview Printable A4 Procurement Plan Document"
              >
                Preview Document
              </Button>
            )}

            {hasActivePlanData && isStrategyPlanningActive && (
              <>
                {!activeSavedPlanId ? (
                  <Button
                    size="sm"
                    variant="primary"
                    isLoading={isSaving}
                    disabled={isSubmitBlockedByReadiness}
                    leftIcon={<Check className="w-3.5 h-3.5" />}
                    onClick={handleSavePlan}
                    className="text-xs font-semibold"
                    title={
                      isSubmitBlockedByReadiness
                        ? selectedReadinessBlockers[0] ||
                          "Submission blocked: BOM/BOP readiness incomplete."
                        : "Submit Procurement Wave Strategy"
                    }
                  >
                    {isRevisionEditMode
                      ? "Resubmit Strategy"
                      : "Submit Strategy"}
                  </Button>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                      onClick={handleUnlockForRevisionEdit}
                      className="text-xs font-semibold"
                      title="Unlock waves to revise schedule or quantities and resubmit strategy"
                    >
                      Revise Waves
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      isLoading={isSyncingMasterDates}
                      leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                      onClick={() => handleSyncWaveDatesToMaster(activeSavedPlanId)}
                      className="text-xs font-semibold"
                      title="Auto-sync Procurement Wave target dates with PPIC Setup & Master"
                    >
                      Auto-Sync PPIC Dates
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      isLoading={isPushingAllPr}
                      leftIcon={<Send className="w-3.5 h-3.5" />}
                      onClick={() => handlePushAllWavesToPr(activeSavedPlanId)}
                      className="text-xs font-semibold"
                    >
                      Re-Sync PR
                    </Button>
                    {computedMasterPrSummary.masterPrStatus === "DRAFTED" &&
                      canAuthorizeMasterPr && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setIsRevisionModalOpen(true)}
                            className="text-xs font-semibold border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300"
                          >
                            Return for Revision
                          </Button>
                          <Button
                            size="sm"
                            variant="dark"
                            isLoading={isAuthorizingMasterPr}
                            leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
                            onClick={() =>
                              handleAuthorizeMasterPr(activeSavedPlanId)
                            }
                            className="text-xs font-semibold"
                          >
                            Authorize Plan
                          </Button>
                        </>
                      )}
                  </>
                )}

                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<X className="w-3.5 h-3.5" />}
                  onClick={() => setIsStrategyPlanningActive(false)}
                  className="text-xs"
                  title="Return to read-only baseline view"
                >
                  Exit Planning
                </Button>
              </>
            )}

            {savedPlans.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                leftIcon={<Trash2 className="w-3.5 h-3.5 text-stone-500" />}
                onClick={handleResetAllPlansToZero}
                className="text-xs text-stone-600 dark:text-stone-400 hover:text-red-700 hover:border-red-300"
                title="Reset all active plans back to zero queue"
              >
                Reset
              </Button>
            )}
          </div>
        </div>

        {/* Active Project Integration & ISA-95 Readiness Diagnostic Strip */}
        {selectedCandidate && (
          <div className="pt-2.5 border-t border-stone-200/80 dark:border-stone-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono tabular-nums text-stone-600 dark:text-stone-300">
              <span>
                BOM:{" "}
                <strong
                  className={
                    String(selectedCandidate.bom_status || "").toUpperCase() ===
                    "AUTHORIZED"
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-amber-700 dark:text-amber-400"
                  }
                >
                  {selectedCandidate.bom_status || "DRAFT"}
                </strong>
              </span>
              <span aria-hidden="true" className="text-stone-400">·</span>
              <span>
                BOP:{" "}
                <strong
                  className={
                    String(selectedCandidate.bop_status || "").toUpperCase() ===
                    "AUTHORIZED"
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-amber-700 dark:text-amber-400"
                  }
                >
                  {selectedCandidate.bop_status || "DRAFT"}
                </strong>
              </span>
              <span aria-hidden="true" className="text-stone-400">·</span>
              <span>
                BOM→BOP Allocation:{" "}
                <strong
                  className={
                    selectedAllocationPct >= 100
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-amber-700 dark:text-amber-400"
                  }
                >
                  {selectedAllocationPct}%
                </strong>
              </span>
              <span aria-hidden="true" className="text-stone-400">·</span>
              <span>
                Net Shortage:{" "}
                <strong className="text-stone-900 dark:text-stone-100">
                  {Number(
                    mrpSummary?.net_shortage_qty ??
                      selectedCandidate.total_lot_qty ??
                      0,
                  )}{" "}
                  unit
                </strong>
              </span>
              <span aria-hidden="true" className="text-stone-400">·</span>
              <span>
                PPIC Schedule:{" "}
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
            </div>
            {isSubmitBlockedByReadiness && (
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                Complete BOM &amp; BOP readiness before submission
              </span>
            )}
          </div>
        )}
      </div>

      {/* Explicit API Error & Recovery Banner (Never Swallow Errors Silently) */}
      {(loadError || simError) && (
        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-rose-900 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold">
                {loadError
                  ? "Procurement API Integration Error"
                  : "MRP Simulation Engine Error"}
              </div>
              <p className="text-[11px] opacity-90 font-mono">
                {loadError || simError}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                if (loadError) fetchCandidatesAndPlans();
                if (simError && selectedProjectId) {
                  runSimulation({ overrideProjectId: selectedProjectId });
                }
              }}
              leftIcon={<RefreshCw className="w-3 h-3" />}
            >
              Retry
            </Button>
          </div>
        </div>
      )}

      {/* 
        ========================================================================
        BODY CONTENT: ZERO-STATE vs. LOADING vs. DIAGNOSTIC vs. GANTT WORKSPACE
        ========================================================================
      */}
      {isLoading || (isSimulating && !hasActivePlanData) ? (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl py-16 flex flex-col items-center justify-center gap-3 text-stone-500 dark:text-stone-400 shadow-2xs">
          <div className="w-10 h-10 rounded-xl bg-stone-100 dark:bg-stone-800 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-stone-200 dark:border-stone-700 shadow-2xs">
            <RefreshCw className="w-5 h-5 animate-spin" />
          </div>
          <div className="text-center space-y-1">
            <div className="text-xs font-bold text-stone-900 dark:text-stone-100">
              Loading Manufacturing Project Schedule
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 max-w-sm">
              Evaluating BOP routing, Product Card allocations, and inventory SSOT netting...
            </p>
          </div>
        </div>
      ) : !selectedProjectId ? (
        /* Zero-state blueprint when no project selected */
        <BlueprintZeroState
          candidateCount={
            candidateDiagnostics?.total_active_projects ?? prCandidates.length
          }
          readyCount={candidateDiagnostics?.ready_projects_count ?? 0}
          blockedCount={candidateDiagnostics?.blocked_projects_count ?? 0}
          errorCount={candidateDiagnostics?.error_count ?? 0}
          apiError={loadError}
          onRetry={fetchCandidatesAndPlans}
        />
      ) : !hasActivePlanData ? (
        /* Selected Active Project Diagnostic Panel (0-wave / Blocked / Fully Covered / Error) */
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[11px] font-mono uppercase tracking-wider text-stone-500 dark:text-stone-400">
                <span>Active Project MRP Diagnostic</span>
                {selectedCandidate?.spk_number && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span>{selectedCandidate.spk_number}</span>
                  </>
                )}
              </div>
              <h3 className="text-base font-bold text-stone-900 dark:text-stone-100">
                {selectedCandidate?.project_name || selectedProjectId}
              </h3>
              <p className="text-xs text-stone-600 dark:text-stone-400 max-w-2xl leading-relaxed">
                {selectedCandidate?.integration_error
                  ? `Project integration error: ${selectedCandidate.integration_error}`
                  : isSubmitBlockedByReadiness
                    ? "Procurement waves cannot be generated until BOM/BOP authorization and 100% BOP material allocation are complete."
                    : "All project material requirements are covered by warehouse free stock, reservations, or active Purchase Requests (Net Shortage = 0)."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  fetchCandidatesAndPlans();
                  runSimulation({ overrideProjectId: selectedProjectId });
                }}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Re-Evaluate MRP
              </Button>
            </div>
          </div>

          {/* MRP Netting SSOT Breakdown */}
          {mrpSummary && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-stone-200/80 dark:border-stone-800 font-mono tabular-nums">
              <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950/60 border border-stone-200/80 dark:border-stone-800">
                <div className="text-[11px] uppercase text-stone-500">Gross BOM</div>
                <div className="text-sm font-bold text-stone-900 dark:text-stone-100 mt-0.5">
                  {mrpSummary.gross_bom_total_qty}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950/60 border border-stone-200/80 dark:border-stone-800">
                <div className="text-[11px] uppercase text-stone-500">Free Stock</div>
                <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {mrpSummary.warehouse_free_usable_qty}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950/60 border border-stone-200/80 dark:border-stone-800">
                <div className="text-[11px] uppercase text-stone-500">Reserved</div>
                <div className="text-sm font-bold text-stone-800 dark:text-stone-200 mt-0.5">
                  {mrpSummary.project_allocated_qty}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950/60 border border-stone-200/80 dark:border-stone-800">
                <div className="text-[11px] uppercase text-stone-500">Active PR</div>
                <div className="text-sm font-bold text-stone-900 dark:text-stone-100 mt-0.5">
                  {mrpSummary.existing_pr_qty}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950/60 border border-stone-200/80 dark:border-stone-800">
                <div className="text-[11px] uppercase text-stone-500">Net Shortage</div>
                <div className="text-sm font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                  {mrpSummary.net_shortage_qty}
                </div>
              </div>
            </div>
          )}

          {/* Blockers & Unallocated BOM List */}
          {selectedReadinessBlockers.length > 0 && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 space-y-1.5 text-xs">
              <div className="font-semibold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>ISA-95 Readiness Blockers</span>
              </div>
              <ul className="list-disc pl-5 space-y-1 text-amber-900 dark:text-amber-300">
                {selectedReadinessBlockers.map((blocker, idx) => (
                  <li key={idx}>{blocker}</li>
                ))}
              </ul>
              {selectedUnallocatedItems.length > 0 && (
                <div className="pt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-amber-950 dark:text-amber-200">
                  {selectedUnallocatedItems.map((ub: any) => (
                    <span key={ub.bom_id}>
                      <strong>{ub.item_code}</strong> ({ub.item_name}):{" "}
                      <span className="text-rose-700 dark:text-rose-400">
                        {ub.unallocated_qty} {ub.uom} unallocated
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : !isStrategyPlanningActive ? (
        /* 
          ======================================================================
          STATE A: LOCKED BASELINE GANTT PREVIEW (Single Make Strategy Plan action in header)
          ======================================================================
        */
        <InteractiveWaveGanttCanvas
          waves={ganttRows}
          projectName={activePlanView.project_name}
          spkNumber={activePlanView.spk_number}
          planCode={displayedSavedPlan?.plan_code || null}
          masterStartDate={masterStartDate}
          masterEndDate={masterEndDate}
          earliestFeasibleStart={
            activePlanView.gantt_correlation?.recommended_project_start_date
          }
          isLocked={true}
          onActivateStrategyPlanning={() => setIsStrategyPlanningActive(true)}
          onWaveDateChange={handleWaveDateChange}
        />
      ) : (
        /* 
          ======================================================================
          STATE B: UNLOCKED INTERACTIVE PROCUREMENT WAVE STRATEGY WORKSPACE
          Full interactive GANTT (drag & resize), live bottleneck insight panel,
          KPI strip, and supplier allocation table.
          ======================================================================
        */
        <div className="space-y-4">
          {/* Structured 4-Column ERP Standing & MRP Netting Strip */}
          <ProcurementStandingRibbon
            projectName={activePlanView.project_name}
            spkNumber={activePlanView.spk_number}
            displayedSavedPlan={displayedSavedPlan}
            masterStartDate={masterStartDate}
            masterEndDate={masterEndDate}
            isHorizonDrifted={isHorizonDrifted}
            isSyncingMasterDates={isSyncingMasterDates}
            onSyncWaveDatesToMaster={handleSyncWaveDatesToMaster}
            strategyMode={strategyMode}
            activeStrategyMode={activePlanView.strategy_mode}
            formatStrategyLabel={formatStrategyLabel}
            targetOrderQty={targetOrderQty}
            totalWotLots={totalWotLots}
            masterLotSize={masterLotSize}
            criticalItemsTotal={criticalItemsTotal}
            coreItemsTotal={coreItemsTotal}
            supportingItemsTotal={supportingItemsTotal}
            mrpSummary={mrpSummary}
            totalLotQty={Number(activePlanView.total_lot_qty || 0)}
            computedWavesCount={computedWavesCount}
            totalEstimatedBudget={Number(
              activePlanView.total_estimated_budget || 0,
            )}
            leadTimeBufferDays={leadTimeBufferDays}
          />

          {/* Strict BOP Product Card Allocation Gate Alert */}
          {Array.isArray(mrpSummary?.unallocated_bom_items) &&
            mrpSummary.unallocated_bom_items.length > 0 && (
              <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-bold text-amber-950 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      BOP Product Card Allocation Gate:{" "}
                      {mrpSummary.unallocated_bom_items.length} BOM Material(s)
                      Held Back
                    </span>
                  </div>
                  <p className="text-amber-900/90 dark:text-amber-300/90 leading-relaxed">
                    Per manufacturing routing rules, BOM materials enter procurement waves once allocated to a{" "}
                    <strong className="font-mono">PRODUCT</strong> Card (e.g.{" "}
                    <strong className="font-mono">M-A</strong>,{" "}
                    <strong className="font-mono">M-B</strong>) linked to its consuming BOP process.
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {mrpSummary.unallocated_bom_items.map((ub: any) => (
                      <span
                        key={ub.bom_id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-stone-900 border border-amber-300 dark:border-amber-800 font-mono text-[11px] text-amber-950 dark:text-amber-200"
                      >
                        <strong>{ub.item_code}</strong> ({ub.item_name}):{" "}
                        <span className="text-rose-700 dark:text-rose-400 font-semibold">
                          {ub.unallocated_qty} {ub.uom} pending
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}

          {/* Manager Revision Loop Alert Banner */}
          {(displayedSavedPlan?.status === "REVISION" ||
            computedMasterPrSummary.masterPrStatus === "REVISION" ||
            isRevisionEditMode) && (
            <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-bold text-amber-950 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    {isRevisionEditMode
                      ? "Revision Editing Active — Adjust Waves & Click 'Resubmit Strategy'"
                      : `Strategy Returned for Revision by Manager (${displayedSavedPlan?.revised_by || "Manager"})`}
                  </span>
                </div>
                {displayedSavedPlan?.revision_note && (
                  <p className="text-amber-900 dark:text-amber-300 font-medium">
                    Revision Note:{" "}
                    <strong className="font-mono">
                      &ldquo;{displayedSavedPlan.revision_note}&rdquo;
                    </strong>
                  </p>
                )}
                <p className="text-[11px] text-amber-800/90 dark:text-amber-400">
                  Unlock the wave schedule below to adjust target delivery dates,
                  quantities, or suppliers, then click{" "}
                  <strong>Resubmit Strategy</strong> to route the updated Master
                  PR back to the <strong>PR Registry &amp; MRP Netting</strong> tab.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {displayedSavedPlan ? (
                  <Button
                    size="xs"
                    variant="primary"
                    leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                    onClick={handleUnlockForRevisionEdit}
                  >
                    Unlock &amp; Edit Waves for Revision
                  </Button>
                ) : (
                  <Button
                    size="xs"
                    variant="primary"
                    isLoading={isSaving}
                    leftIcon={<Check className="w-3.5 h-3.5" />}
                    onClick={handleSavePlan}
                  >
                    Resubmit Strategy to PR Queue
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Collapsible Bottleneck Diagnostic Strip */}
          <ProcurementBottleneckStrip
            liveBottleneckMetrics={liveBottleneckMetrics}
            computedWavesCount={computedWavesCount}
            masterStartDate={masterStartDate}
            masterEndDate={masterEndDate}
            earliestFeasibleStart={
              activePlanView.gantt_correlation?.recommended_project_start_date
            }
            isExpanded={isBottleneckExpanded}
            onToggleExpanded={() =>
              setIsBottleneckExpanded(!isBottleneckExpanded)
            }
            onAutoRealignFeasible={handleAutoRealignSchedule}
            onResetDatesToBaseline={() => {
              setVendorSlipSimDays(0);
              runSimulation({ overrideProjectId: selectedProjectId });
            }}
          />

          {/* ==================================================================
              UNIFIED WORKSPACE:
              Interactive GANTT Canvas + Master PR Output & Value Chain Center
             ================================================================== */}
          <div className="space-y-4">
            {/* Unlocked Interactive React Flow GANTT Canvas */}
            <div>
              <InteractiveWaveGanttCanvas
                waves={ganttRows}
                projectName={activePlanView.project_name}
                spkNumber={activePlanView.spk_number}
                planCode={displayedSavedPlan?.plan_code || null}
                masterStartDate={masterStartDate}
                masterEndDate={masterEndDate}
                earliestFeasibleStart={
                  activePlanView.gantt_correlation?.recommended_project_start_date
                }
                isLocked={false}
                onWaveDateChange={handleWaveDateChange}
                onBatchWaveDateChange={handleBatchWaveDateChange}
                onLiveBottleneckMetricsUpdate={setLiveBottleneckMetrics}
                selectedWaveNumbers={selectedWaveNumbers}
                onSelectedWavesChange={setSelectedWaveNumbers}
                strategyMode={strategyMode}
                onStrategyModeChange={(m) => {
                  setStrategyMode(m);
                  runSimulation({ overrideStrategy: m });
                }}
                wotLotsPerWave={wotLotsPerWave}
                totalWotLots={totalWotLots}
                onWotLotsPerWaveChange={(lots) => {
                  setWotLotsPerWave(lots);
                  runSimulation({ overrideWotLotsPerWave: lots });
                }}
                leadTimeBufferDays={leadTimeBufferDays}
                onLeadTimeBufferDaysChange={(buf) => {
                  setLeadTimeBufferDays(buf);
                  runSimulation({ overrideBufferDays: buf });
                }}
                vendorSlipSimDays={vendorSlipSimDays}
                onApplyVendorSlipSimulation={handleApplyVendorSlipSimulation}
                onAutoRealignSchedule={handleAutoRealignSchedule}
                onResetDatesToBaseline={() => {
                  setVendorSlipSimDays(0);
                  runSimulation({ overrideProjectId: selectedProjectId });
                }}
                activeSavedPlanId={activeSavedPlanId}
                isSaving={isSaving}
                onSavePlan={handleSavePlan}
                submitStrategyLabel={
                  isRevisionEditMode ? "Resubmit Strategy" : "Submit Strategy"
                }
                isSyncingMasterDates={isSyncingMasterDates}
                onSyncWaveDatesToMaster={handleSyncWaveDatesToMaster}
                isPushingAllPr={isPushingAllPr}
                onPushAllWavesToPr={handlePushAllWavesToPr}
              />
            </div>

            {/* Strict 100% BOM/PR Reconciliation & Working-Day/MOQ Gate Banner */}
            <ProcurementReconciliationGateBanner
              summary={computedReconciliationSummary}
              isRebalancingQty={isRebalancingQty}
              onRebalanceQuantities={handleRebalanceQuantities}
              onOpenReconciliationTab={() => {
                setShowItemsTable(true);
                setActiveOutputTab("RECONCILIATION_MATRIX");
              }}
            />

            {/* Master PR Output, Reconciliation, Wave Editor & WOT Partial Delivery Center */}
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden shadow-2xs">
            {/* Top Master PR Lifecycle & Governance Header (Streamlined) */}
            <div className="bg-stone-50 dark:bg-stone-850 px-4 py-2.5 border-b border-stone-200 dark:border-stone-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <FileText className="w-3.5 h-3.5 text-stone-600 dark:text-stone-400" />
                  <h3 className="text-xs font-bold text-stone-900 dark:text-stone-100">
                    Master PR Output
                  </h3>
                  <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100">
                    {computedMasterPrSummary.masterPrNumber}
                  </span>

                  {/* Status Indicator */}
                  {computedMasterPrSummary.masterPrStatus === "UNSYNCED" ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-stone-200/70 dark:bg-stone-800 text-stone-700 dark:text-stone-300 font-mono text-[10.5px]">
                      <Clock className="w-3 h-3" />
                      Unsynced
                    </span>
                  ) : computedMasterPrSummary.masterPrStatus === "DRAFTED" ? (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-mono text-[10.5px] font-semibold">
                      <Clock className="w-3 h-3" />
                      Draft PR (Pending Authorization)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-mono text-[10.5px] font-semibold">
                      <CheckCircle2 className="w-3 h-3" />
                      Authorized ({computedMasterPrSummary.masterPrStatus})
                    </span>
                  )}

                  {/* Reconciliation Variance Flag */}
                  {!computedReconciliationMatrix.every((r) => r.is_balanced) && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-mono text-[10.5px] font-bold">
                      <AlertTriangle className="w-3 h-3" />
                      {computedReconciliationMatrix.filter((r) => !r.is_balanced).length} Variance(s)
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-stone-500 dark:text-stone-400 font-mono">
                  {computedMasterPrSummary.lines.length} schedule lines · {computedMasterPrSummary.syncedWavesCount}/{computedMasterPrSummary.totalWavesCount} waves synced to PR · Consolidates wave-split procurement for Department Manager sign-off
                </p>
              </div>

              {/* Right Action Controls (Streamlined, non-redundant) */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {computedReconciliationMatrix.some((r) => !r.is_balanced) && (
                  <Button
                    size="xs"
                    variant="outline"
                    isLoading={isRebalancingQty}
                    leftIcon={<Scale className="w-3.5 h-3.5 text-amber-600" />}
                    onClick={handleRebalanceQuantities}
                    className="border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200"
                    title="Normalize wave split quantities back to 100% of baseline BOM/PR requirements"
                  >
                    Normalize Qty Variances
                  </Button>
                )}

                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setShowItemsTable((p) => !p)}
                  rightIcon={
                    showItemsTable ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )
                  }
                >
                  {showItemsTable ? "Hide" : "Show"}
                </Button>
              </div>
            </div>

                {/* Segmented Navigation Bar */}
                {showItemsTable && (
                  <>
                    <div className="px-4 py-2.5 bg-stone-50/80 dark:bg-stone-900 border-b border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-2.5">
                      <SegmentedTabs
                        size="sm"
                        activeId={activeOutputTab}
                        onChange={(val) =>
                          setActiveOutputTab(
                            val as
                              | "PR_OUTPUT_SCHEDULE"
                              | "RECONCILIATION_MATRIX"
                              | "WAVE_ITEM_EDITOR"
                              | "PARTIAL_DELIVERY_CHAIN",
                          )
                        }
                        items={[
                          {
                            id: "PR_OUTPUT_SCHEDULE",
                            label: "Master PR Schedule",
                            icon: <FileText className="w-3.5 h-3.5" />,
                            badge: computedMasterPrSummary.lines.length,
                          },
                          {
                            id: "RECONCILIATION_MATRIX",
                            label: "Reconciliation",
                            icon: <Scale className="w-3.5 h-3.5" />,
                            badge: computedReconciliationMatrix.length,
                          },
                          {
                            id: "WAVE_ITEM_EDITOR",
                            label: "Wave Editor",
                            icon: <Layers className="w-3.5 h-3.5" />,
                            badge: activePlanView.waves.length,
                          },
                          {
                            id: "PARTIAL_DELIVERY_CHAIN",
                            label: "WOT Partial Delivery & Invoicing",
                            icon: <Truck className="w-3.5 h-3.5" />,
                          },
                        ]}
                      />

                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-stone-600 dark:text-stone-400 tabular-nums">
                        {selectedWaveNumbers.length > 0 && (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-stone-200/80 dark:bg-stone-800 text-stone-900 dark:text-stone-100 border border-stone-300 dark:border-stone-700 font-bold">
                            <span>
                              Filtered: {selectedWaveNumbers.map((n) => `W${n}`).join(", ")}
                            </span>
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={() => setSelectedWaveNumbers([])}
                              className="h-5 px-1 text-[11px] underline"
                            >
                              Show All
                            </Button>
                          </span>
                        )}
                        <span>
                          Total Scheduled:{" "}
                          <strong className="text-stone-900 dark:text-stone-100">
                            {Number(activePlanView.total_lot_qty || 0).toLocaleString("en-US")} u
                          </strong>
                        </span>
                        <span>·</span>
                        <span>
                          Est. Master PR Value:{" "}
                          <strong className="text-stone-900 dark:text-stone-100">
                            {canViewPrPrices
                              ? formatIDR(activePlanView.total_estimated_budget || 0)
                              : CONFIDENTIAL_PRICE_MASK}
                          </strong>
                        </span>
                      </div>
                    </div>

                {activeOutputTab === "PR_OUTPUT_SCHEDULE" && (
                  <PrOutputScheduleTab
                    waves={activePlanView.waves}
                    selectedWaveNumbers={selectedWaveNumbers}
                    computedMasterPrSummary={computedMasterPrSummary}
                    canViewPrPrices={canViewPrPrices}
                    displayedSavedPlan={displayedSavedPlan}
                    pushingPrWaveId={pushingPrWaveId}
                    onPushWaveToPr={handlePushWaveToPr}
                  />
                )}

                {activeOutputTab === "RECONCILIATION_MATRIX" && (
                  <ReconciliationMatrixTab
                    computedReconciliationMatrix={computedReconciliationMatrix}
                    isRebalancingQty={isRebalancingQty}
                    onRebalanceQuantities={handleRebalanceQuantities}
                  />
                )}

                {activeOutputTab === "WAVE_ITEM_EDITOR" && (
                  <WaveItemEditorTab
                    waves={activePlanView.waves}
                    selectedWaveNumbers={selectedWaveNumbers}
                    suppliers={suppliers}
                    canViewPrPrices={canViewPrPrices}
                    displayedSavedPlan={displayedSavedPlan}
                    pushingPrWaveId={pushingPrWaveId}
                    onPushWaveToPr={handlePushWaveToPr}
                    onItemVendorChange={handleItemVendorChange}
                    onWaveItemQtyChange={handleWaveItemQtyChange}
                  />
                )}

                {activeOutputTab === "PARTIAL_DELIVERY_CHAIN" && (
                  <PartialDeliveryChainTab
                    displayedSavedPlan={displayedSavedPlan}
                    selectedWaveNumbers={selectedWaveNumbers}
                    isSaving={isSaving}
                    onSavePlan={handleSavePlan}
                    onDataUpdated={() => {
                      fetchCandidatesAndPlans();
                      onRefreshProcurementData();
                    }}
                  />
                )}
              </>
            )}
            </div>
          </div>
        </div>
      )}

      {/* Manager Return for Revision Modal */}
      <ProcurementRevisionReturnModal
        isOpen={isRevisionModalOpen}
        onClose={() => setIsRevisionModalOpen(false)}
        revisionNoteInput={revisionNoteInput}
        onChangeRevisionNote={setRevisionNoteInput}
        isRequestingRevision={isRequestingRevision}
        onConfirmRevision={handleRequestRevision}
      />

      {/* A4 Printable Master PR Document Preview Modal */}
      {hasActivePlanData && (
        <MasterPrOutputPreviewModal
          isOpen={isPrPreviewOpen}
          onClose={() => setIsPrPreviewOpen(false)}
          projectName={activePlanView.project_name}
          spkNumber={activePlanView.spk_number}
          planCode={displayedSavedPlan?.plan_code || null}
          strategyLabel={formatStrategyLabel(
            activePlanView.strategy_mode || strategyMode,
          )}
          masterPrNumber={computedMasterPrSummary.masterPrNumber}
          masterPrStatus={computedMasterPrSummary.masterPrStatus}
          createdAt={computedMasterPrSummary.createdAt}
          requesterName={computedMasterPrSummary.requesterName}
          lines={computedMasterPrSummary.lines}
          reconciliationMatrix={computedReconciliationMatrix}
          totalEstimatedBudget={Number(
            activePlanView.total_estimated_budget || 0,
          )}
          canAuthorizeMasterPr={canAuthorizeMasterPr}
          isAuthorizing={isAuthorizingMasterPr}
          onAuthorizeMasterPr={
            displayedSavedPlan
              ? () => handleAuthorizeMasterPr(displayedSavedPlan.id)
              : undefined
          }
          isPushingAllPr={isPushingAllPr}
          onSyncAllWavesToPr={
            displayedSavedPlan
              ? () => handlePushAllWavesToPr(displayedSavedPlan.id)
              : undefined
          }
          hasSavedPlan={Boolean(displayedSavedPlan)}
        />
      )}
    </div>
  );
};
