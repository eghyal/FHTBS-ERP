import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  RefreshCw,
  AlertTriangle,
  FileText,
  Send,
  CheckCircle2,
  ShieldCheck,
  FolderKanban,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { canViewDocFinancials } from "@/utils/rbacFinancials";
import { Button } from "@/shared/ui/Button";
import { Select } from "@/shared/ui/Select";
import {
  addWorkingDaysIso,
  applyMoqRounding,
  evaluateProcurementReconciliation,
  evaluateWaveWorkingDaySchedule,
  resolveQcBufferDays,
  snapToWorkingDayIso,
} from "@/utils/procurementCalculator";
import { BlueprintZeroState } from "./BlueprintZeroState";
import {
  InteractiveWaveGanttCanvas,
  WaveGanttRow,
} from "./InteractiveWaveGanttCanvas";
import { WaveBottleneckMetric } from "./WaveBottleneckInsightPanel";
import {
  MasterPrOutputPreviewModal,
  MasterPrPreviewLine,
  ConsolidatedPrLine,
  ReconciliationRow,
} from "./MasterPrOutputPreviewModal";
import { ProjectSwitcherDrawer } from "@/features/procurement/components/workspace/ProjectSwitcherDrawer";
import { ProcurementSummaryBar } from "@/features/procurement/components/workspace/ProcurementSummaryBar";
import {
  MasterPrSummaryTable,
  type DetailDrawerTab,
} from "@/features/procurement/components/workspace/MasterPrSummaryTable";
import { ProcurementDetailDrawer } from "@/features/procurement/components/workspace/ProcurementDetailDrawer";
import {
  formatStrategyLabel,
  ProcurementRevisionReturnModal,
} from "@/features/procurement/components/workspace/ProcurementOutputTabs";

export type ManufacturingStrategyMode =
  | "BOP_STAGE_AND_WOT_LOT"
  | "BOP_PROCESS_SEQUENCE"
  | "WOT_BATCH_CADENCE";

export type ManufacturingPriorityTier =
  | "CRITICAL_MAIN"
  | "CORE_PROCESS"
  | "SUPPORTING";

export interface CandidateProject {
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
    safety_stock_floor_qty?: number;
    open_po_scheduled_qty?: number;
    contended_stock_items_count?: number;
    contended_items?: Array<{
      item_id: string;
      item_code: string;
      item_name: string;
      free_stock: number;
      safety_stock: number;
      contended_by_earlier_projects_qty: number;
      nettable_for_this_project_qty: number;
      earlier_projects: string[];
    }>;
    open_po_items?: Array<{
      item_id: string;
      item_code: string;
      item_name: string;
      open_po_qty: number;
      earliest_eta: string | null;
      po_numbers: string[];
    }>;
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
  takt_summary?: {
    takt_time_minutes: number | null;
    bottleneck_effective_ct_minutes: number;
    bottleneck_process_name?: string | null;
    bottleneck_station_name?: string | null;
    takt_utilization_pct: number;
    takt_status: "OPTIMAL" | "TIGHT" | "CAPACITY_DEFICIT";
    working_days_in_window: number;
    required_daily_output_units: number;
    line_capacity_units_per_day: number;
    min_required_shift_hours_per_day: number;
    recommended_mitigation?: string;
  } | null;
  production_linkage?: {
    schedule_source: "PRODUCTION_PLAN_SYNCED" | "BOP_CPM_FALLBACK";
    synced_steps_count: number;
    total_bop_steps_count: number;
    active_wots_count: number;
    production_lots_count: number;
    active_ndps_count: number;
    overtime_extra_hours: number;
    effective_shift_hours: number;
    earliest_live_task_date: string | null;
  } | null;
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

  // Workspace navigation & progressive-disclosure drawer state
  const [isGanttReadOnly, setIsGanttReadOnly] = useState<boolean>(false);
  const [isProjectSwitcherOpen, setIsProjectSwitcherOpen] =
    useState<boolean>(false);
  const [detailDrawerTab, setDetailDrawerTab] =
    useState<DetailDrawerTab | null>(null);
  const ganttSectionRef = useRef<HTMLDivElement>(null);
  const masterPrSectionRef = useRef<HTMLDivElement>(null);

  // Manufacturing Wave Parameters
  const [strategyMode, setStrategyMode] = useState<ManufacturingStrategyMode>(
    "BOP_STAGE_AND_WOT_LOT",
  );
  const [wotLotsPerWave, setWotLotsPerWave] = useState<number>(2);
  const [isManualWaveLotsOverride, setIsManualWaveLotsOverride] =
    useState<boolean>(false);
  const [leadTimeBufferDays, setLeadTimeBufferDays] = useState<number>(3);

  // Live bottleneck metrics from GANTT drag/resize interactions
  const [liveBottleneckMetrics, setLiveBottleneckMetrics] = useState<
    WaveBottleneckMetric[]
  >([]);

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

  const hasAutoSelectedRef = useRef<boolean>(false);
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
        hasAutoSelectedRef.current = true;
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
      } else if (!hasAutoSelectedRef.current && prList.length > 0) {
        hasAutoSelectedRef.current = true;
        const firstReady =
          prList.find((c) => c.existing_plan || c.is_ready_for_submit !== false) ||
          prList[0];
        if (firstReady) {
          const matchingPlan = plansList.find(
            (p: any) => p.project_id === firstReady.project_id,
          );
          setSelectedProjectId(firstReady.project_id);
          setActiveSavedPlanId(matchingPlan ? matchingPlan.id : null);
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
      overrideWotLotsPerWave?: number | null;
      overrideBufferDays?: number;
    }) => {
      const targetProj = options?.overrideProjectId || selectedProjectId;
      if (!targetProj) return;

      const effectiveWotLotsPerWave =
        options?.overrideWotLotsPerWave === null
          ? undefined
          : options?.overrideWotLotsPerWave !== undefined
            ? options.overrideWotLotsPerWave
            : isManualWaveLotsOverride
              ? wotLotsPerWave
              : undefined;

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
              ...(effectiveWotLotsPerWave !== undefined
                ? { wot_lots_per_wave: effectiveWotLotsPerWave }
                : {}),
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
          if (res.data.wot_lots_per_wave) {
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
      isManualWaveLotsOverride,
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
        const qcBuf = resolveQcBufferDays(leadTimeBufferDays, w.qc_buffer_days);
        const scheduleEval = evaluateWaveWorkingDaySchedule({
          orderDate: match.newOrderDate,
          arrivalDate: match.newArrivalDate,
          productionNeedDate: w.production_need_date || match.newArrivalDate,
          maxLeadTimeDays: maxLt,
          bufferWorkingDays: leadTimeBufferDays,
          qcBufferDays: qcBuf,
          todayIso,
        });

        return {
          ...w,
          target_order_date: scheduleEval.target_order_date,
          target_arrival_date: scheduleEval.target_arrival_date,
          qc_ready_date: scheduleEval.qc_ready_date,
          qc_buffer_days: scheduleEval.qc_buffer_days,
          feasible_order_date: scheduleEval.feasible_order_date,
          feasible_arrival_date: scheduleEval.feasible_arrival_date,
          feasible_qc_ready_date: scheduleEval.feasible_qc_ready_date,
          planned_slack_days: scheduleEval.planned_slack_days,
          feasible_slack_days: scheduleEval.feasible_slack_days,
          floor_slack_days: scheduleEval.floor_slack_days,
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
        const qcBuf = resolveQcBufferDays(leadTimeBufferDays, w.qc_buffer_days);
        const scheduleEval = evaluateWaveWorkingDaySchedule({
          orderDate: baseOrder,
          arrivalDate: slippedArrival,
          productionNeedDate: w.production_need_date || baseArrival,
          maxLeadTimeDays: maxLt + Math.max(0, slipDays),
          bufferWorkingDays: leadTimeBufferDays,
          qcBufferDays: qcBuf,
          todayIso,
        });

        return {
          ...w,
          target_order_date: scheduleEval.target_order_date,
          target_arrival_date: scheduleEval.target_arrival_date,
          qc_ready_date: scheduleEval.qc_ready_date,
          qc_buffer_days: scheduleEval.qc_buffer_days,
          feasible_order_date: scheduleEval.feasible_order_date,
          feasible_arrival_date: scheduleEval.feasible_arrival_date,
          feasible_qc_ready_date: scheduleEval.feasible_qc_ready_date,
          planned_slack_days: scheduleEval.planned_slack_days,
          feasible_slack_days: scheduleEval.feasible_slack_days,
          floor_slack_days: scheduleEval.floor_slack_days,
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

      const qcBuf = resolveQcBufferDays(leadTimeBufferDays, w.qc_buffer_days);
      const scheduleEval = evaluateWaveWorkingDaySchedule({
        orderDate: targetOrder,
        arrivalDate: targetArrival,
        productionNeedDate: effectiveProdNeed,
        maxLeadTimeDays: maxLt,
        bufferWorkingDays: leadTimeBufferDays,
        qcBufferDays: qcBuf,
        todayIso,
      });

      return {
        ...w,
        target_order_date: scheduleEval.target_order_date,
        target_arrival_date: scheduleEval.target_arrival_date,
        qc_ready_date: scheduleEval.qc_ready_date,
        qc_buffer_days: scheduleEval.qc_buffer_days,
        feasible_order_date: scheduleEval.feasible_order_date,
        feasible_arrival_date: scheduleEval.feasible_arrival_date,
        feasible_qc_ready_date: scheduleEval.feasible_qc_ready_date,
        production_need_date: scheduleEval.production_need_date,
        planned_slack_days: scheduleEval.planned_slack_days,
        feasible_slack_days: scheduleEval.feasible_slack_days,
        floor_slack_days: scheduleEval.floor_slack_days,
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
      setDetailDrawerTab("RECONCILIATION");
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
            wave_strategy: simulatedPlan.wave_strategy || "OPTIMAL_WAVE",
            auto_wave_snapshot_json: simulatedPlan.wave_optimizer
              ? JSON.stringify(simulatedPlan.wave_optimizer)
              : simulatedPlan.auto_wave_snapshot_json || null,
            order_deadline: simulatedPlan.order_deadline || null,
            schedule_source:
              simulatedPlan.schedule_source ||
              (isManualWaveLotsOverride ? "MANUAL_OVERRIDE" : "AUTO_OPTIMIZER"),
            wot_lots_per_wave:
              Number(simulatedPlan.wot_lots_per_wave) || wotLotsPerWave,
            master_lot_size: Number(simulatedPlan.master_lot_size) || 10,
            total_wot_lots: Number(simulatedPlan.total_wot_lots) || 1,
            shift_hours: Number(simulatedPlan.shift_hours) || 8,
            factory_factor: Number(simulatedPlan.factory_factor) || 85,
            lead_time_buffer_days: leadTimeBufferDays,
            wave_interval_days: Number(simulatedPlan.wave_interval_days || 0),
            expected_input_hash: simulatedPlan.input_hash || null,
            schedule_version_id: simulatedPlan.schedule_version_id || null,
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
      } else if (res.data?.stale_schedule_conflict) {
        showToast(
          res.data?.error ||
            "Engineering / Setup / Supplier inputs changed since simulation. Re-simulating now...",
          "error",
        );
        await runSimulation({ overrideProjectId: simulatedPlan.project_id });
      } else {
        showToast(res.error || res.data?.error || "Failed to submit strategy", "error");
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
    setIsGanttReadOnly(false);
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
        setIsGanttReadOnly(false);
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
        setDetailDrawerTab("RECONCILIATION");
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

  const totalWotLots = Number(
    activePlanView?.total_wot_lots ??
      selectedCandidate?.total_wot_lots ??
      1,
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

  const isHorizonDrifted = Boolean(
    displayedSavedPlan?.is_horizon_drifted ||
      (displayedSavedPlan &&
        masterStartDate &&
        wave1Obj &&
        wave1Obj.status === "PLANNED" &&
        String(wave1Obj.production_need_date).slice(0, 10) !==
          String(masterStartDate).slice(0, 10)),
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

        const clampedDelivery =
          matchedPrLine?.feasible_delivery_date ||
          matchedPrLine?.expected_delivery_date ||
          it.feasible_delivery_date ||
          w.feasible_arrival_date ||
          w.target_arrival_date ||
          "";

        lines.push({
          id: it.id || `${w.wave_number}-${it.item_code}`,
          wave_number: Number(w.wave_number),
          station_focus: w.station_focus || `Wave ${w.wave_number}`,
          lot_split_label:
            matchedPrLine?.lot_split_label ||
            `Wave ${w.wave_number} (${w.wot_lot_range || w.station_focus})`,
          item_id: it.item_id || it.item_code || "",
          item_code: it.item_code || "",
          item_name: it.item_name || "",
          spec: [it.dimension, it.spec].filter(Boolean).join(" · "),
          uom: it.uom || "PCS",
          product_node_name: it.product_node_name || null,
          preferred_supplier_id:
            it.preferred_supplier_id ||
            matchedPrLine?.preferred_supplier_id ||
            suppliers[0]?.id ||
            null,
          preferred_supplier_name:
            it.preferred_supplier_name ||
            matchedPrLine?.preferred_supplier_name ||
            suppliers[0]?.name ||
            null,
          order_release_date: w.feasible_order_date || w.target_order_date || null,
          expected_delivery_date: clampedDelivery,
          feasible_delivery_date: clampedDelivery,
          production_need_date: it.station_need_date || w.production_need_date || null,
          delay_gap_days: Number(
            it.delay_gap_days ?? w.bottleneck_delay_days ?? 0,
          ),
          is_expedite_required: Boolean(
            it.is_expedite_required ?? w.is_expedite_required,
          ),
          lot_sizing_policy:
            it.lot_sizing_policy || matchedPrLine?.lot_sizing_policy || "MOQ_MULTIPLE",
          lead_time_days: Number(it.lead_time_days || 4),
          open_po_credit_qty: Number(it.open_po_credit_qty || 0),
          safety_stock_qty: Number(it.safety_stock_qty || 0),
          contention_shortfall_qty: Number(it.contention_shortfall_qty || 0),
          allocated_wave_qty: Number(it.allocated_wave_qty || 0),
          baseline_required_qty: Number(
            it.total_project_qty || it.allocated_wave_qty || 0,
          ),
          unit_price: Number(it.unit_price || 0),
          subtotal_cost: Number(it.subtotal_cost || 0),
          is_rfq: Boolean(it.is_rfq) || Number(it.unit_price || 0) <= 0,
          price_source: it.price_source || undefined,
          price_as_of: it.price_as_of || null,
          line_status: lineStatus,
          po_number: it.po_number || matchedPrLine?.po_number || null,
        });
      }
    }

    const syncedWavesCount = waves.filter(
      (w: any) => w.status && w.status !== "PLANNED",
    ).length;

    let consolidatedLines: ConsolidatedPrLine[] = [];
    if (
      Array.isArray(backendSummary?.consolidated_pr_lines) &&
      backendSummary.consolidated_pr_lines.length > 0
    ) {
      consolidatedLines = backendSummary.consolidated_pr_lines;
    } else {
      const cMap = new Map<string, ConsolidatedPrLine>();
      for (const l of lines) {
        const key = `${l.item_id || l.item_code}__${l.expected_delivery_date || ""}`;
        const existing = cMap.get(key);
        if (!existing) {
          cMap.set(key, {
            consolidated_key: key,
            pr_item_id: null,
            item_id: l.item_id || l.item_code,
            item_code: l.item_code,
            item_name: l.item_name,
            spec: l.spec,
            uom: l.uom,
            total_qty: Number(l.allocated_wave_qty || 0),
            unit_price: Number(l.unit_price || 0),
            subtotal_cost: Number(l.subtotal_cost || 0),
            is_rfq: Boolean(l.is_rfq) || Number(l.unit_price || 0) <= 0,
            price_source: l.price_source,
            price_as_of: l.price_as_of || null,
            expected_delivery_date: l.expected_delivery_date,
            target_arrival_date: l.expected_delivery_date,
            station_need_date: l.production_need_date || null,
            delay_gap_days: Number(l.delay_gap_days || 0),
            is_expedite_required: Boolean(l.is_expedite_required),
            lot_sizing_policy: l.lot_sizing_policy,
            preferred_supplier_id: l.preferred_supplier_id || null,
            preferred_supplier_name: l.preferred_supplier_name || null,
            po_number: l.po_number || null,
            line_status: l.line_status,
            wave_numbers: [l.wave_number],
            source_allocations: [
              {
                plan_item_id: l.id,
                wave_number: l.wave_number,
                station_focus: l.station_focus,
                product_node_name: l.product_node_name,
                qty: l.allocated_wave_qty,
                station_need_date: l.production_need_date,
              },
            ],
          });
        } else {
          existing.total_qty = Number(
            (existing.total_qty + Number(l.allocated_wave_qty || 0)).toFixed(4),
          );
          existing.subtotal_cost = Number(
            (existing.subtotal_cost + Number(l.subtotal_cost || 0)).toFixed(2),
          );
          if (
            l.production_need_date &&
            (!existing.station_need_date ||
              l.production_need_date < existing.station_need_date)
          ) {
            existing.station_need_date = l.production_need_date;
          }
          existing.delay_gap_days = Math.max(
            existing.delay_gap_days,
            Number(l.delay_gap_days || 0),
          );
          existing.is_expedite_required =
            existing.is_expedite_required || Boolean(l.is_expedite_required);
          if (!existing.wave_numbers.includes(l.wave_number)) {
            existing.wave_numbers.push(l.wave_number);
          }
          existing.source_allocations.push({
            plan_item_id: l.id,
            wave_number: l.wave_number,
            station_focus: l.station_focus,
            product_node_name: l.product_node_name,
            qty: l.allocated_wave_qty,
            station_need_date: l.production_need_date,
          });
        }
      }
      consolidatedLines = Array.from(cMap.values());
    }

    return {
      masterPrId: backendSummary?.master_pr_id || displayedSavedPlan?.master_pr_id || null,
      masterPrNumber,
      masterPrStatus,
      syncedWavesCount,
      totalWavesCount: waves.length,
      lines,
      consolidatedLines,
      expediteLinesCount: consolidatedLines.filter(
        (cl) => cl.is_expedite_required || cl.delay_gap_days > 0,
      ).length,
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
      supplier_id: w.supplier_id || null,
      supplier_name: w.supplier_name || null,
      material_summary: w.material_summary || null,
      order_window_label: w.order_window_label || null,
      target_order_date: w.target_order_date || new Date().toISOString().split("T")[0],
      target_arrival_date: w.target_arrival_date || new Date().toISOString().split("T")[0],
      qc_ready_date: w.qc_ready_date || null,
      qc_buffer_days: w.qc_buffer_days,
      feasible_arrival_date: w.feasible_arrival_date,
      feasible_qc_ready_date: w.feasible_qc_ready_date || null,
      production_need_date: w.production_need_date || w.target_arrival_date,
      process_end_date: w.process_end_date,
      max_lead_time_days: Number(w.max_lead_time_days || 4),
      process_duration_days: Number(w.process_duration_days || 2),
      wot_lot_range: w.wot_lot_range,
      schedule_source: w.schedule_source || activePlanView.production_linkage?.schedule_source || null,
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
            target_order_date: it.target_order_date,
            qc_ready_date: it.qc_ready_date,
            feasible_delivery_date: it.feasible_delivery_date,
            lot_sizing_policy: it.lot_sizing_policy,
            is_rfq: Boolean(it.is_rfq) || Number(it.unit_price || 0) <= 0,
            price_source: it.price_source,
            price_as_of: it.price_as_of || null,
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

  const handleSelectProjectFromQueue = useCallback(
    (nextId: string) => {
      setSelectedProjectId(nextId);
      setSimulatedPlan(null);
      setSimError(null);
      setSelectedWaveNumbers([]);
      setVendorSlipSimDays(0);
      setIsManualWaveLotsOverride(false);
      setIsRevisionEditMode(false);
      setIsGanttReadOnly(false);
      if (nextId) {
        const matchingPlan = savedPlans.find((p) => p.project_id === nextId);
        setActiveSavedPlanId(matchingPlan ? matchingPlan.id : null);
      } else {
        setActiveSavedPlanId(null);
      }
    },
    [savedPlans],
  );

  const handleSelectFirstReadyProject = useCallback(() => {
    const firstReady = prCandidates.find(
      (c) => !c.integration_error && c.is_ready_for_submit !== false,
    );
    if (firstReady) {
      handleSelectProjectFromQueue(firstReady.project_id);
    }
  }, [prCandidates, handleSelectProjectFromQueue]);

  const lateWavesCount = liveBottleneckMetrics.filter(
    (m) => m.severity === "CRITICAL",
  ).length;
  const unbalancedItemsCount = computedReconciliationMatrix.filter(
    (r) => !r.is_balanced,
  ).length;
  const rfqItemsCount = useMemo(() => {
    if (typeof activePlanView?.rfq_items_count === "number") {
      return activePlanView.rfq_items_count;
    }
    return computedMasterPrSummary.consolidatedLines.filter(
      (l) => Boolean(l.is_rfq) || Number(l.unit_price || 0) <= 0,
    ).length;
  }, [activePlanView?.rfq_items_count, computedMasterPrSummary.consolidatedLines]);

  const orderWindowStart = useMemo(() => {
    const dates = ganttRows
      .map((w) => w.target_order_date)
      .filter(Boolean)
      .sort();
    return dates[0] || masterStartDate;
  }, [ganttRows, masterStartDate]);

  const floorWindowEnd = useMemo(() => {
    const dates = ganttRows
      .map((w) => w.process_end_date || w.production_need_date)
      .filter(Boolean)
      .sort();
    return dates[dates.length - 1] || masterEndDate;
  }, [ganttRows, masterEndDate]);

  return (
    <div className="space-y-4 pb-28">
      {/* Manufacturing Project Inline Selector (BOP Pattern) */}
      <div className="bg-white dark:bg-stone-900 rounded-2xl p-4 sm:p-5 border border-stone-200/80 dark:border-stone-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-xs font-bold uppercase tracking-wider text-stone-900 dark:text-stone-100">
                MANUFACTURING PROJECT
              </h3>
              {selectedCandidate && (
                <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                  · {selectedCandidate.spk_number || "NO-SPK"} · {selectedCandidate.total_wot_lots || 1} WOT lots
                </span>
              )}
              {activeSavedPlanId ? (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800/60">
                  Master PR Issued ({displayedSavedPlan?.plan_code || "ACTIVE"})
                </span>
              ) : isSubmitBlockedByReadiness ? (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200/60 dark:border-amber-800/60">
                  BOM/BOP Blocked
                </span>
              ) : selectedCandidate ? (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 border border-blue-200/60 dark:border-blue-800/60">
                  Ready to Simulate
                </span>
              ) : null}
            </div>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Select an active work order to schedule multi-tier procurement waves, simulate lead times, and issue Master PRs.
            </p>
          </div>

          <div className="w-full sm:w-88">
            <Select
              value={selectedProjectId}
              onChange={(e) => handleSelectProjectFromQueue(e.target.value)}
              leftIcon={<FolderKanban className="w-3.5 h-3.5" />}
              placeholder="Select manufacturing project..."
              searchPlaceholder="Search SPK or project..."
              options={prCandidates.map((c) => ({
                value: c.project_id,
                label: `${c.spk_number ? `${c.spk_number} · ` : ""}${c.project_name}`,
                description: `${c.total_wot_lots || 1} WOT lots · ${c.pending_item_count || c.mrp_summary?.total_bom_items || 0} BOM items`,
                badge: c.existing_plan
                  ? c.existing_plan.plan_code
                  : c.is_ready_for_submit === false
                    ? "Blocked"
                    : "Ready",
                badgeTone: c.existing_plan
                  ? "info"
                  : c.is_ready_for_submit === false
                    ? "warning"
                    : "success",
              }))}
            />
          </div>
        </div>
      </div>

      {/* Explicit API Error & Recovery Banner */}
      {(loadError || simError) && (
        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-rose-900 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold">
                {loadError
                  ? "Unable to load procurement data"
                  : "Unable to calculate wave schedule"}
              </div>
              <p className="text-[11px] opacity-90 font-mono">
                {loadError || simError}
              </p>
            </div>
          </div>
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
      )}

      {/* Workspace State Body */}
      {isLoading || (isSimulating && !hasActivePlanData) ? (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl py-16 flex flex-col items-center justify-center gap-3 text-stone-500 dark:text-stone-400">
          <div className="w-10 h-10 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 flex items-center justify-center border border-stone-200 dark:border-stone-700">
            <RefreshCw className="w-5 h-5 animate-spin" />
          </div>
          <div className="text-center space-y-1">
            <div className="text-xs font-bold text-stone-900 dark:text-stone-100">
              Preparing Material Schedule
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 max-w-sm">
              Aligning supplier lead times, Production Plan dates, and stock balance...
            </p>
          </div>
        </div>
      ) : !selectedProjectId ? (
        <BlueprintZeroState
          candidateCount={
            candidateDiagnostics?.total_active_projects ?? prCandidates.length
          }
          readyCount={candidateDiagnostics?.ready_projects_count ?? 0}
          blockedCount={candidateDiagnostics?.blocked_projects_count ?? 0}
          errorCount={candidateDiagnostics?.error_count ?? 0}
          apiError={loadError}
          onRetry={fetchCandidatesAndPlans}
          onSelectFirstReady={handleSelectFirstReadyProject}
          onOpenProjectSwitcher={() => setIsProjectSwitcherOpen(true)}
        />
      ) : !hasActivePlanData ? (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-mono text-stone-500 dark:text-stone-400">
                {selectedCandidate?.spk_number || "Project Status"}
              </div>
              <h3 className="text-base font-bold text-stone-900 dark:text-stone-100">
                {selectedCandidate?.project_name || selectedProjectId}
              </h3>
              <p className="text-xs text-stone-600 dark:text-stone-400 max-w-2xl leading-relaxed">
                {selectedCandidate?.integration_error
                  ? `Project integration notice: ${selectedCandidate.integration_error}`
                  : isSubmitBlockedByReadiness
                    ? "Engineering BOM/BOP setup must be completed before procurement waves can be scheduled."
                    : "All required materials for this project are already covered by available warehouse stock or open POs."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setIsProjectSwitcherOpen(true)}
              >
                Switch Project
              </Button>
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() => {
                  fetchCandidatesAndPlans();
                  runSimulation({ overrideProjectId: selectedProjectId });
                }}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Refresh Schedule
              </Button>
            </div>
          </div>

          {selectedReadinessBlockers.length > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 space-y-1.5 text-xs">
              <div className="font-semibold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>Setup Items Needed</span>
              </div>
              <ul className="list-disc pl-5 space-y-1 text-amber-900 dark:text-amber-300">
                {selectedReadinessBlockers.map((blocker, idx) => (
                  <li key={idx}>{blocker}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Calm Essential Summary Bar (Dates + Budget + Plain Status) */}
          <ProcurementSummaryBar
            projectName={activePlanView.project_name}
            spkNumber={activePlanView.spk_number}
            planCode={displayedSavedPlan?.plan_code || null}
            orderWindowStart={orderWindowStart}
            floorWindowEnd={floorWindowEnd}
            wavesCount={ganttRows.length}
            totalWotLots={Number(activePlanView.total_wot_lots || totalWotLots || 0)}
            releaseGroupsCount={Number(activePlanView.release_groups_count || activePlanView.release_groups?.length || 0)}
            isScheduleStale={Boolean(displayedSavedPlan?.is_schedule_stale)}
            totalEstimatedBudget={Number(
              activePlanView.total_estimated_budget || 0,
            )}
            rfqItemsCount={rfqItemsCount}
            canViewPrPrices={canViewPrPrices}
            masterPrNumber={computedMasterPrSummary.masterPrNumber}
            masterPrStatus={computedMasterPrSummary.masterPrStatus}
            activeSavedPlanId={activeSavedPlanId}
            isRevisionEditMode={isRevisionEditMode}
            canAuthorizeMasterPr={canAuthorizeMasterPr}
            hasAnySavedPlans={savedPlans.length > 0}
            isSaving={isSaving}
            isSyncingMasterDates={isSyncingMasterDates}
            isPushingAllPr={isPushingAllPr}
            isAuthorizingMasterPr={isAuthorizingMasterPr}
            isSubmitBlockedByReadiness={isSubmitBlockedByReadiness}
            selectedReadinessBlockers={selectedReadinessBlockers}
            lateWavesCount={lateWavesCount}
            unbalancedItemsCount={unbalancedItemsCount}
            isHorizonDrifted={isHorizonDrifted}
            onOpenMppDetailsDrawer={() => setDetailDrawerTab("MRP_DETAILS")}
            onOpenPreview={() => setIsPrPreviewOpen(true)}
            onSavePlan={handleSavePlan}
            onUnlockForRevisionEdit={handleUnlockForRevisionEdit}
            onSyncWaveDatesToMaster={handleSyncWaveDatesToMaster}
            onPushAllWavesToPr={handlePushAllWavesToPr}
            onOpenRevisionModal={() => setIsRevisionModalOpen(true)}
            onAuthorizeMasterPr={handleAuthorizeMasterPr}
            onResetAllPlans={handleResetAllPlansToZero}
          />

          {/* Primary Focal Anchor: Full-Width Interactive Wave Gantt Canvas */}
          <div ref={ganttSectionRef}>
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
              isLocked={Boolean(activeSavedPlanId) || isGanttReadOnly}
              unlockButtonLabel={
                activeSavedPlanId ? "Edit Waves" : "Unlock Editing"
              }
              onActivateStrategyPlanning={() => {
                if (activeSavedPlanId) {
                  handleUnlockForRevisionEdit();
                } else {
                  setIsGanttReadOnly(false);
                }
              }}
              onDeactivateStrategyPlanning={
                !activeSavedPlanId ? () => setIsGanttReadOnly(true) : undefined
              }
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
                setIsManualWaveLotsOverride(true);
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
                isRevisionEditMode ? "Resubmit Plan" : "Save & Draft PR"
              }
              isSyncingMasterDates={isSyncingMasterDates}
              onSyncWaveDatesToMaster={handleSyncWaveDatesToMaster}
              isPushingAllPr={isPushingAllPr}
              onPushAllWavesToPr={handlePushAllWavesToPr}
              waveOptimizer={activePlanView.wave_optimizer || null}
              scheduleSource={activePlanView.schedule_source || null}
              onRegenerateAuto={() => {
                setIsManualWaveLotsOverride(false);
                runSimulation({
                  overrideProjectId: selectedProjectId,
                  overrideWotLotsPerWave: null,
                });
              }}
            />
          </div>

          {/* Clean Consolidated Master PR Table Below Gantt */}
          <div ref={masterPrSectionRef}>
            <MasterPrSummaryTable
              masterPrNumber={computedMasterPrSummary.masterPrNumber}
              masterPrStatus={computedMasterPrSummary.masterPrStatus}
              consolidatedLines={computedMasterPrSummary.consolidatedLines}
              totalBudget={Number(activePlanView.total_estimated_budget || 0)}
              canViewPrPrices={canViewPrPrices}
              selectedWaveNumbers={selectedWaveNumbers}
              onClearWaveFilter={() => setSelectedWaveNumbers([])}
              unbalancedCount={unbalancedItemsCount}
              expediteLinesCount={computedMasterPrSummary.expediteLinesCount}
              isRebalancingQty={isRebalancingQty}
              onRebalanceQuantities={handleRebalanceQuantities}
              onOpenDetailDrawer={(tab) => setDetailDrawerTab(tab)}
            />
          </div>
        </div>
      )}

      {/* Slide-Over Project Switcher Drawer */}
      <ProjectSwitcherDrawer
        isOpen={isProjectSwitcherOpen}
        onClose={() => setIsProjectSwitcherOpen(false)}
        candidates={prCandidates}
        savedPlans={savedPlans}
        selectedProjectId={selectedProjectId}
        onSelectProject={handleSelectProjectFromQueue}
        onRefresh={() => {
          fetchCandidatesAndPlans();
          if (selectedProjectId && !activeSavedPlanId) {
            runSimulation({ overrideProjectId: selectedProjectId });
          }
        }}
        isLoading={isLoading}
        canViewPrices={canViewPrPrices}
      />

      {/* Floating Detail & Adjustment Window (Waves/Vendors, Reconciliation, MRP & WOT Chain) */}
      {hasActivePlanData && (
        <ProcurementDetailDrawer
          isOpen={Boolean(detailDrawerTab)}
          activeTab={detailDrawerTab || "WAVES_VENDORS"}
          onChangeTab={(tab) => setDetailDrawerTab(tab)}
          onClose={() => setDetailDrawerTab(null)}
          projectName={activePlanView.project_name}
          spkNumber={activePlanView.spk_number}
          waves={activePlanView.waves}
          selectedWaveNumbers={selectedWaveNumbers}
          canViewPrPrices={canViewPrPrices}
          displayedSavedPlan={displayedSavedPlan}
          pushingPrWaveId={pushingPrWaveId}
          onPushWaveToPr={handlePushWaveToPr}
          onWaveItemQtyChange={handleWaveItemQtyChange}
          computedReconciliationMatrix={computedReconciliationMatrix}
          isRebalancingQty={isRebalancingQty}
          onRebalanceQuantities={handleRebalanceQuantities}
          mrpSummary={mrpSummary}
          productionLinkage={
            activePlanView.production_linkage ||
            selectedCandidate?.production_linkage ||
            null
          }
          taktSummary={
            activePlanView.takt_summary ||
            selectedCandidate?.takt_summary ||
            null
          }
          liveBottleneckMetrics={liveBottleneckMetrics}
          masterStartDate={masterStartDate}
          masterEndDate={masterEndDate}
          earliestFeasibleStart={
            activePlanView.gantt_correlation?.recommended_project_start_date
          }
          onResetDatesToBaseline={() => {
            setVendorSlipSimDays(0);
            runSimulation({ overrideProjectId: selectedProjectId });
          }}
          onAutoRealignSchedule={handleAutoRealignSchedule}
          isSaving={isSaving}
          onSavePlan={handleSavePlan}
          onDataUpdated={() => {
            fetchCandidatesAndPlans();
            onRefreshProcurementData();
          }}
        />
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
          consolidatedLines={computedMasterPrSummary.consolidatedLines}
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

      {/* Floating Action Dock for Procurement Plan */}
      {selectedProjectId && hasActivePlanData && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border border-stone-200/90 dark:border-stone-800 rounded-2xl shadow-xl px-4 py-2.5 flex items-center gap-2 max-w-[92vw] overflow-x-auto">
          {/* Project Summary Chip */}
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-stone-100 dark:bg-stone-800 text-[11px] font-medium text-stone-600 dark:text-stone-300 shrink-0">
            <span className="font-semibold text-stone-900 dark:text-stone-100 truncate max-w-[140px]">
              {selectedCandidate?.spk_number || activePlanView?.project_name}
            </span>
            <span>·</span>
            <span>{activePlanView?.waves?.length || 0} Waves</span>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => runSimulation({ overrideProjectId: selectedProjectId })}
            isLoading={isSimulating}
            leftIcon={<RefreshCw className="w-3.5 h-3.5 text-stone-500" />}
            className="shrink-0 text-xs"
          >
            Simulate
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setIsPrPreviewOpen(true)}
            leftIcon={<FileText className="w-3.5 h-3.5 text-stone-500" />}
            className="shrink-0 text-xs"
          >
            Preview A4 PR
          </Button>

          {displayedSavedPlan && displayedSavedPlan.status === "AUTHORIZED" ? (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Master PR Authorized</span>
            </div>
          ) : displayedSavedPlan && canAuthorizeMasterPr ? (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => handleAuthorizeMasterPr(displayedSavedPlan.id)}
              isLoading={isAuthorizingMasterPr}
              leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
              className="shrink-0 text-xs bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              Authorize Master PR
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={isSubmitBlockedByReadiness || isSaving}
              onClick={handleSavePlan}
              isLoading={isSaving}
              leftIcon={<Send className="w-3.5 h-3.5" />}
              className="shrink-0 text-xs"
            >
              {isRevisionEditMode ? "Resubmit Plan" : "Save & Draft PR"}
            </Button>
          )}

          {/* Secondary Actions Menu */}
          {displayedSavedPlan && (
            <div className="flex items-center gap-1 border-l border-stone-200 dark:border-stone-800 pl-2 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => handleSyncWaveDatesToMaster(displayedSavedPlan.id)}
                isLoading={isSyncingMasterDates}
                title="Sync Wave Dates with Production Plan"
                className="p-1.5 text-stone-500 hover:text-stone-900 shrink-0 text-xs"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span className="hidden md:inline ml-1">Sync PPIC</span>
              </Button>

              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setIsRevisionModalOpen(true)}
                title="Request Revision / Return"
                className="p-1.5 text-stone-500 hover:text-amber-600 shrink-0 text-xs"
              >
                Revision
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
