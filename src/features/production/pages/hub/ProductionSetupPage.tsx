import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  Calendar,
  Clock,
  Boxes,
  CheckCircle2,
  ArrowRight,
  Activity,
  Lock,
  ExternalLink,
  CalendarClock,
  Zap,
  AlertTriangle,
  Sliders,
  GitMerge,
  GitFork,
  X,
  Plus,
  ShieldCheck,
  RefreshCw,
  History,
  FileDiff,
  RotateCcw,
  Send,
  Unlock,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useToast } from "@/shared/contexts/ToastContext";
import { useLanguage } from "@/shared/contexts/LanguageContext";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Select } from "@/shared/ui/Select";
import { SegmentedTabs } from "@/shared/ui/Tabs";
import { ConcurrentScheduleMatrix } from "@/features/production/components/setup/ScheduleMatrix";
import {
  ProcessRouteConfigTable,
  ProcessConfigRow,
} from "@/features/production/components/setup/ProcessRouteConfigTable";
import { SetupPlanModals } from "@/features/production/components/setup/SetupPlanModals";
import {
  PlanningChangeOrderModal,
  type PcoDiffItem,
} from "@/features/production/components/setup/PlanningChangeOrderModal";
import {
  PcoHistoryPanel,
  type PcoHistoryRecord,
} from "@/features/production/components/setup/PcoHistoryPanel";
import { OvertimeWorkOrderPanel } from "@/features/production/components/setup/OvertimeWorkOrderPanel";
import { AuthorizeDocModal } from "@/shared/erp/AuthorizeDocModal";
import { ReviseDocModal } from "@/shared/erp/ReviseDocModal";
import {
  type BopQcParameter,
  isBopQcGateStep,
  parseLegacyQcCriteriaToParameters,
  calculateQcGateCycleTime,
} from "@/features/production/components/bopTypes";
import { cn } from "@/utils/format";
import { SPEED_FACTOR_OPTIONS } from "@/constants/production";
import { DEFAULT_FACTORY_HOLIDAYS, type ShiftConfig } from "@/utils/calendarHelpers";
import { addWorkingHoursToDate } from "@/utils/scheduleCalculator";
import {
  evaluatePpicTaktAndCapacity,
  signedWorkingDaysDeltaIso,
  countInclusiveWorkingDays,
  formatLocalDateIso,
} from "@/utils/taktTimeCalculator";

interface ProductionSetupAndMasterProps {
  projectId: string;
  project: any;
  spkData: any;
  processSteps: any[];
  stations: any[];
  itemsCatalog: any[];
  wots: any[];
  factoryFactor: number;
  setFactoryFactor: (val: number) => void;
  onOpenFfHistory?: () => void;
  onRefresh: (silent?: boolean) => void;
  onNavigateToShopFloor: () => void;
  user: any;
}

export const ProductionSetupAndMaster: React.FC<ProductionSetupAndMasterProps> = ({
  projectId,
  project,
  spkData,
  processSteps,
  stations,
  itemsCatalog,
  wots,
  factoryFactor,
  setFactoryFactor,
  onRefresh,
  onNavigateToShopFloor,
  user,
}) => {
  const { showToast } = useToast();
  const { language } = useLanguage();

  // Global Setup Parameters
  const [startDate, setStartDate] = useState<string>(() => {
    if (project?.start_date) return String(project.start_date).slice(0, 10);
    return new Date().toISOString().slice(0, 10);
  });
  const [lotSize, setLotSize] = useState<number>(() => Number(project?.lot_size) || 10);
  const [shiftHours, setShiftHours] = useState<number>(() => Number(project?.shift_hours) || 8);
  const interStationBufferMins = 15;
  const orchestrationEngineMode = "AUTO_3_PHASE";

  // Per-Process Route Configuration State
  const [processConfigs, setProcessConfigs] = useState<ProcessConfigRow[]>([]);

  // Cross-Project Schedule & Contention State
  const [concurrentProjects, setConcurrentProjects] = useState<any[]>([]);
  const [isLoadingSchedule, setIsLoadingSchedule] = useState<boolean>(false);

  // Commit, Approval Lifecycle & PCO State
  const [isCommitting, setIsCommitting] = useState<boolean>(false);
  const [showBopEditorModal, setShowBopEditorModal] = useState<boolean>(false);
  const [showPreviewPlanModal, setShowPreviewPlanModal] = useState<boolean>(false);
  const [committedWots, setCommittedWots] = useState<any[]>([]);
  const [procSyncStatus, setProcSyncStatus] = useState<any | null>(null);
  const [isSyncingProcDates, setIsSyncingProcDates] = useState<boolean>(false);
  const [scheduleV2, setScheduleV2] = useState<any | null>(null);
  const [isSimulatingV2, setIsSimulatingV2] = useState<boolean>(false);
  const [isCommittingV2, setIsCommittingV2] = useState<boolean>(false);
  const [scheduleConflictV2, setScheduleConflictV2] = useState<{
    message: string;
    lockWindowHours: number;
    conflicts: Array<{
      reservation_id: string;
      bop_id?: string;
      wot_number?: string;
      resource_id?: string;
      locked_start_wib?: string;
      locked_end_wib?: string;
      proposed_start_wib?: string | null;
      proposed_end_wib?: string | null;
    }>;
  } | null>(null);

  const [activeSubView, setActiveSubView] = useState<"SETUP" | "PCO_HISTORY">("SETUP");
  const [pcoMeta, setPcoMeta] = useState<{
    master_status?: "DRAFT" | "PENDING" | "REVISION" | "AUTHORIZED";
    is_master_set?: number;
    master_revision?: number;
    master_submitted_by?: string | null;
    master_submitted_at?: string | null;
    master_authorized_by?: string | null;
    master_authorized_at?: string | null;
    master_locked_by?: string | null;
    master_revision_note?: string | null;
    last_pco_number?: string | null;
    last_pco_at?: string | null;
  } | null>(null);
  const [pcoHistory, setPcoHistory] = useState<PcoHistoryRecord[]>([]);
  const [isLoadingPcoHistory, setIsLoadingPcoHistory] = useState<boolean>(false);
  const [pcoHistoryError, setPcoHistoryError] = useState<string | null>(null);

  const [isPcoEditMode, setIsPcoEditMode] = useState<boolean>(false);
  const [pcoBaseline, setPcoBaseline] = useState<{
    startDate: string;
    lotSize: number;
    shiftHours: number;
    factoryFactor: number;
    plannedCompletionDate: string;
    processConfigs: ProcessConfigRow[];
  } | null>(null);

  const [showAuthorizeModal, setShowAuthorizeModal] = useState<boolean>(false);
  const [showReviseModal, setShowReviseModal] = useState<boolean>(false);
  const [showPcoModal, setShowPcoModal] = useState<boolean>(false);
  const [pcoModalError, setPcoModalError] = useState<string | null>(null);

  // SPV Up Authority Check (exact mirror of BOM ECO)
  const isSpvUp = useMemo(() => {
    const userRole = String(user?.role || "").toUpperCase();
    const userLevel = String(user?.level || "").toUpperCase();
    return (
      ["FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR", "GOD_MODE"].includes(userRole) ||
      ["SUPERVISOR", "SPV", "MANAGER", "HEAD", "DIRECTOR", "VP", "EXECUTIVE"].includes(userLevel) ||
      userRole.includes("MANAGER") ||
      userRole.includes("SUPERVISOR") ||
      userRole.includes("HEAD")
    );
  }, [user?.role, user?.level]);

  // Effective Master Plan Lifecycle State
  const masterStatus: "DRAFT" | "PENDING" | "REVISION" | "AUTHORIZED" = useMemo(() => {
    const raw = String(pcoMeta?.master_status || project?.master_status || "").toUpperCase();
    if (
      Number(pcoMeta?.is_master_set ?? project?.is_master_set) === 1 ||
      raw === "AUTHORIZED"
    ) {
      return "AUTHORIZED";
    }
    if (raw === "PENDING") return "PENDING";
    if (raw === "REVISION") return "REVISION";
    return "DRAFT";
  }, [pcoMeta?.master_status, pcoMeta?.is_master_set, project?.master_status, project?.is_master_set]);

  const masterRevision = useMemo(() => {
    const rev = Number(pcoMeta?.master_revision ?? project?.master_revision ?? 0);
    if (masterStatus === "AUTHORIZED") return Math.max(1, rev);
    return rev;
  }, [pcoMeta?.master_revision, project?.master_revision, masterStatus]);

  const masterSubmittedBy = pcoMeta?.master_submitted_by ?? project?.master_submitted_by ?? null;
  const masterAuthorizedBy = pcoMeta?.master_authorized_by ?? project?.master_authorized_by ?? null;
  const masterAuthorizedAt = pcoMeta?.master_authorized_at ?? project?.master_authorized_at ?? null;
  const masterRevisionNote = pcoMeta?.master_revision_note ?? project?.master_revision_note ?? null;
  const lastPcoNumber = pcoMeta?.last_pco_number ?? project?.last_pco_number ?? null;

  const isMasterLocked = masterStatus === "AUTHORIZED";
  const isPendingApproval = masterStatus === "PENDING";
  const isRevisionStatus = masterStatus === "REVISION";
  const isInputsDisabled = isPendingApproval || (isMasterLocked && !isPcoEditMode);

  // Filter ACTIVE machines from itemsCatalog (must have assigned operator or ACTIVE status)
  const activeMachines = useMemo(() => {
    if (!Array.isArray(itemsCatalog)) return [];
    return itemsCatalog.filter((item: any) => {
      const t = String(item.type || item.item_type || "").toUpperCase();
      const c = String(item.category || "").toUpperCase();
      const isMachine =
        t === "MACHINE" ||
        c.includes("MACHINE") ||
        c.includes("EQUIPMENT") ||
        Boolean(item.machine_category) ||
        Boolean(item.item_code && String(item.item_code).toUpperCase().startsWith("MC"));
      if (!isMachine) return false;
      const mStatus = String(item.machine_status || "").toUpperCase();
      if (mStatus === "BROKEN" || mStatus === "MAINTENANCE" || mStatus === "RETIRED") {
        return false;
      }
      const hasOperator = Boolean(item.assigned_operator && String(item.assigned_operator).trim());
      const opStatus = String(item.operational_status || "").toUpperCase();
      return hasOperator || opStatus === "ACTIVE";
    });
  }, [itemsCatalog]);

  // Sync initial project values when project loads
  useEffect(() => {
    if (project?.start_date) {
      setStartDate(String(project.start_date).slice(0, 10));
    }
    if (project?.lot_size) {
      setLotSize(Math.max(1, Number(project.lot_size)));
    }
    if (project?.shift_hours) {
      setShiftHours(Math.max(1, Number(project.shift_hours)));
    }
  }, [project?.id, project?.start_date, project?.lot_size, project?.shift_hours]);

  // Sync processSteps into editable processConfigs (Station ID is authoritative from BOP)
  useEffect(() => {
    if (!Array.isArray(processSteps)) return;
    setProcessConfigs((prev) => {
      return processSteps.map((s: any, idx: number) => {
        const existing = prev.find((p) => p.id === s.id);
        let preds: string[] = [];
        try {
          preds =
            typeof s.predecessor_ids === "string"
              ? JSON.parse(s.predecessor_ids)
              : Array.isArray(s.predecessor_ids)
              ? s.predecessor_ids
              : [];
        } catch (e) {}

        let parsedMachineIds: string[] = [];
        try {
          if (Array.isArray(s.assigned_machine_ids)) {
            parsedMachineIds = s.assigned_machine_ids.filter(Boolean);
          } else if (typeof s.assigned_machine_ids_json === "string" && s.assigned_machine_ids_json.trim()) {
            const arr = JSON.parse(s.assigned_machine_ids_json);
            if (Array.isArray(arr)) parsedMachineIds = arr.filter(Boolean);
          }
        } catch (e) {}

        if (parsedMachineIds.length === 0 && (s.assigned_machine_id || s.machine_id)) {
          parsedMachineIds = [String(s.assigned_machine_id || s.machine_id)];
        }

        // Keep only valid active machine IDs
        const validMachineIds = (existing?.assigned_machine_ids ?? parsedMachineIds).filter((mId) =>
          activeMachines.some((am: any) => am.id === mId)
        );

        const bopStationId =
          s.station_id ||
          existing?.station_id ||
          (stations.length > 0 ? stations[idx % stations.length]?.id : "UNASSIGNED");

        const rawSpeedFactor =
          existing?.machine_efficiency_multiplier !== undefined
            ? existing.machine_efficiency_multiplier
            : Number(s.machine_efficiency_multiplier) > 1
            ? Number(s.machine_efficiency_multiplier)
            : 1.5;

        const effectiveSpeedFactor = validMachineIds.length > 1 ? rawSpeedFactor : 1.0;

        const derivedOperators = validMachineIds
          .map((mId) => activeMachines.find((am: any) => am.id === mId)?.assigned_operator)
          .filter(Boolean) as string[];

        const isQcGate = Boolean(s.is_qc_gate || isBopQcGateStep(s));
        let parsedQcParams: BopQcParameter[] =
          existing?.qc_parameters && existing.qc_parameters.length > 0
            ? existing.qc_parameters
            : parseLegacyQcCriteriaToParameters(
                s.qc_parameters || s.qc_parameters_json,
                s.qc_criteria,
              );

        if (isQcGate && parsedQcParams.length === 0) {
          parsedQcParams = [
            {
              id: `qcp_default_${s.id || idx}_1`,
              parameter_name: "Dimensional & Visual Tolerance",
              specification: "Per Engineering Drawing ±0.05mm",
              measurement_method: "Digital Caliper / CMM",
              is_mandatory_gate: true,
              cycle_time_minutes: Math.max(2, Number(s.cycle_time_minutes) || 6),
            },
          ];
        }

        const resolvedCycleTime =
          parsedQcParams.length > 0
            ? calculateQcGateCycleTime(parsedQcParams, s.cycle_time_minutes)
            : existing?.cycle_time_minutes !== undefined
              ? existing.cycle_time_minutes
              : Number(s.cycle_time_minutes) || 20;

        return {
          id: s.id,
          step_sequence: s.step_sequence || idx + 1,
          process_name: s.process_name || `Process ${idx + 1}`,
          node_type: s.node_type || "PROCESS",
          product_role: s.product_role || null,
          is_qc_gate: isQcGate,
          qc_parameters: parsedQcParams,
          station_id: bopStationId || "UNASSIGNED",
          assigned_machine_id: validMachineIds[0] || "",
          assigned_machine_ids: validMachineIds,
          machine_efficiency_multiplier: effectiveSpeedFactor,
          cycle_time_minutes: resolvedCycleTime,
          manpower_count: Math.max(1, validMachineIds.length || 1),
          eligible_operators: derivedOperators,
          predecessor_ids: preds,
          transfer_mode:
            isQcGate
              ? "INTER_STATION"
              : existing?.transfer_mode ||
                (s.transfer_mode === "INTRA_STATION" || s.transfer_mode === "INTER_STATION"
                  ? s.transfer_mode
                  : undefined),
          status: s.status || "PENDING",
        };
      });
    });
  }, [processSteps, stations, activeMachines]);

  // Fetch PCO History & Master Plan Lock Metadata
  const fetchPcoHistory = useCallback(async () => {
    if (!projectId) return;
    setIsLoadingPcoHistory(true);
    setPcoHistoryError(null);
    try {
      const res = await apiFetch(`/api/production/projects/${projectId}/pco-history`, {}, user?.username);
      if (res.ok && res.data?.ok) {
        setPcoMeta({
          master_status: res.data.master_status,
          is_master_set: res.data.is_master_set,
          master_revision: res.data.master_revision,
          master_submitted_by: res.data.master_submitted_by,
          master_submitted_at: res.data.master_submitted_at,
          master_authorized_by: res.data.master_authorized_by,
          master_authorized_at: res.data.master_authorized_at,
          master_locked_by: res.data.master_locked_by,
          master_revision_note: res.data.master_revision_note,
          last_pco_number: res.data.last_pco_number,
          last_pco_at: res.data.last_pco_at,
        });
        setPcoHistory(Array.isArray(res.data.history) ? res.data.history : []);
      } else {
        setPcoHistoryError(res.error || res.data?.error || "Failed to load PCO history");
      }
    } catch (err: any) {
      setPcoHistoryError(err?.message || "Failed to load PCO history");
    } finally {
      setIsLoadingPcoHistory(false);
    }
  }, [projectId, user?.username]);

  // Fetch Cross-Project Schedule, WMA Factory Factor & Procurement Plan Readiness
  const fetchScheduleAndWma = useCallback(async () => {
    setIsLoadingSchedule(true);
    try {
      const [schedRes, wmaRes, procRes, v2Res] = await Promise.all([
        apiFetch(`/api/production/cross-project-schedule?exclude_project_id=${projectId}`, {}, user?.username),
        apiFetch(`/api/production/factory-factor-wma`, {}, user?.username),
        apiFetch(`/api/purchasing/procurement-plans/project-status/${projectId}`, {}, user?.username),
        apiFetch(`/api/production/projects/${projectId}/schedule-v2`, {}, user?.username).catch(() => ({ ok: false, data: null })),
      ]);
      if (schedRes.ok && schedRes.data) {
        setConcurrentProjects(
          Array.isArray(schedRes.data.concurrent_projects) ? schedRes.data.concurrent_projects : []
        );
      }
      if (
        wmaRes.ok &&
        wmaRes.data &&
        wmaRes.data.current_wma_ff &&
        !isMasterLocked &&
        !isPendingApproval
      ) {
        setFactoryFactor(Math.round(Number(wmaRes.data.current_wma_ff)));
      }
      if (procRes.ok && procRes.data) {
        setProcSyncStatus(procRes.data);
      }
      if (v2Res?.ok && v2Res.data?.schedule) {
        setScheduleV2(v2Res.data.schedule);
      }
    } catch (e) {
      console.error("Failed to fetch cross-project schedule:", e);
    } finally {
      setIsLoadingSchedule(false);
    }
  }, [projectId, user?.username, setFactoryFactor, isMasterLocked, isPendingApproval]);

  useEffect(() => {
    if (projectId) {
      fetchScheduleAndWma();
      fetchPcoHistory();
    }
  }, [projectId, fetchScheduleAndWma, fetchPcoHistory]);

  const handleSimulateScheduleV2 = useCallback(async () => {
    if (!projectId) return;
    setIsSimulatingV2(true);
    setScheduleConflictV2(null);
    try {
      const res = await apiFetch(
        `/api/production/projects/${projectId}/schedule-v2/simulate`,
        {
          method: "POST",
          body: JSON.stringify({
            start_date: startDate,
            lot_size: lotSize,
            shift_hours: shiftHours,
            factory_factor: factoryFactor,
            persist: false,
          }),
        },
        user?.username
      );
      if (res.ok && res.data?.schedule) {
        setScheduleV2(res.data.schedule);
        showToast(
          `Scheduler V2 simulated (${res.data.schedule.total_wots} WOTs, makespan ${res.data.schedule.makespan_working_hours}h WIB)`,
          "success"
        );
      } else {
        showToast(res.error || res.data?.error || "Scheduler V2 simulation failed", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Scheduler V2 simulation error", "error");
    } finally {
      setIsSimulatingV2(false);
    }
  }, [projectId, startDate, lotSize, shiftHours, factoryFactor, user?.username, showToast]);

  const handleCommitScheduleV2 = useCallback(async () => {
    if (!projectId) return;
    setIsCommittingV2(true);
    setScheduleConflictV2(null);
    try {
      const res = await apiFetch(
        `/api/production/projects/${projectId}/schedule-v2/commit`,
        {
          method: "POST",
          body: JSON.stringify({
            start_date: startDate,
            lot_size: lotSize,
            shift_hours: shiftHours,
            factory_factor: factoryFactor,
            expected_input_hash: scheduleV2?.input_hash || undefined,
          }),
        },
        user?.username
      );
      if (res.ok && res.data?.schedule) {
        setScheduleV2(res.data.schedule);
        setScheduleConflictV2(null);
        showToast(
          `Scheduler V2 v${res.data.schedule.version_number} committed with resource reservations`,
          "success"
        );
        onRefresh(true);
      } else if (res.code === "FROZEN_COMMITMENT_CONFLICT") {
        const detailsObj =
          typeof res.details === "object" && res.details ? (res.details as any) : null;
        const lockWindowHours = Number(detailsObj?.lockWindowHours) || 48;
        const conflicts = Array.isArray(detailsObj?.conflicts) ? detailsObj.conflicts : [];
        const errMsg =
          res.error ||
          `Cannot shift frozen or within-${lockWindowHours}h locked machine reservation(s).`;
        setScheduleConflictV2({
          message: errMsg,
          lockWindowHours,
          conflicts,
        });
        showToast(errMsg, "error");
      } else if (
        res.data?.stale_schedule_conflict ||
        (res.status === 409 &&
          String(res.error || "").toLowerCase().includes("changed since simulation"))
      ) {
        showToast(
          res.error || res.data?.error || "Input hash changed since last simulation. Re-simulating...",
          "error"
        );
        await handleSimulateScheduleV2();
      } else {
        showToast(res.error || res.data?.error || "Failed to commit Scheduler V2", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Error committing Scheduler V2", "error");
    } finally {
      setIsCommittingV2(false);
    }
  }, [projectId, startDate, lotSize, shiftHours, factoryFactor, scheduleV2?.input_hash, user?.username, showToast, onRefresh, handleSimulateScheduleV2]);

  // Add or clear machines on a process row
  const handleAddMachineToProcess = (stepId: string, machineId: string) => {
    if (isInputsDisabled) return;
    setProcessConfigs((prev) =>
      prev.map((row) => {
        if (row.id !== stepId) return row;
        if (!machineId || machineId === "GENERAL_WORKSTATION") {
          return {
            ...row,
            assigned_machine_id: "",
            assigned_machine_ids: [],
            machine_efficiency_multiplier: 1.0,
            manpower_count: 1,
            eligible_operators: [],
          };
        }
        const nextIds = row.assigned_machine_ids.includes(machineId)
          ? row.assigned_machine_ids
          : [...row.assigned_machine_ids, machineId];
        const nextSpeedFactor =
          nextIds.length > 1
            ? row.machine_efficiency_multiplier > 1.0
              ? row.machine_efficiency_multiplier
              : 1.5
            : 1.0;
        const ops = nextIds
          .map((id) => activeMachines.find((m: any) => m.id === id)?.assigned_operator)
          .filter(Boolean) as string[];
        return {
          ...row,
          assigned_machine_id: nextIds[0] || "",
          assigned_machine_ids: nextIds,
          machine_efficiency_multiplier: nextSpeedFactor,
          manpower_count: Math.max(1, nextIds.length),
          eligible_operators: ops,
        };
      })
    );
  };

  const handleRemoveMachineFromProcess = (stepId: string, machineId: string) => {
    if (isInputsDisabled) return;
    setProcessConfigs((prev) =>
      prev.map((row) => {
        if (row.id !== stepId) return row;
        const nextIds = row.assigned_machine_ids.filter((id) => id !== machineId);
        const nextSpeedFactor =
          nextIds.length > 1
            ? row.machine_efficiency_multiplier > 1.0
              ? row.machine_efficiency_multiplier
              : 1.5
            : 1.0;
        const ops = nextIds
          .map((id) => activeMachines.find((m: any) => m.id === id)?.assigned_operator)
          .filter(Boolean) as string[];
        return {
          ...row,
          assigned_machine_id: nextIds[0] || "",
          assigned_machine_ids: nextIds,
          machine_efficiency_multiplier: nextSpeedFactor,
          manpower_count: Math.max(1, nextIds.length),
          eligible_operators: ops,
        };
      })
    );
  };

  const handleUpdateConfig = (
    stepId: string,
    field: keyof ProcessConfigRow,
    value: any
  ) => {
    if (isInputsDisabled) return;
    setProcessConfigs((prev) =>
      prev.map((row) => {
        if (row.id !== stepId) return row;
        return { ...row, [field]: value };
      })
    );
  };

  const handleUpdateQcParamCycleTime = (
    stepId: string,
    paramId: string,
    cycleTimeMins: number
  ) => {
    if (isInputsDisabled) return;
    const safeVal = Math.max(0.5, Number(cycleTimeMins) || 0.5);
    setProcessConfigs((prev) =>
      prev.map((row) => {
        if (row.id !== stepId) return row;
        const currentParams = Array.isArray(row.qc_parameters) ? row.qc_parameters : [];
        const nextParams = currentParams.map((qp) =>
          qp.id === paramId ? { ...qp, cycle_time_minutes: safeVal } : qp
        );
        const nextTotalCt = calculateQcGateCycleTime(nextParams, row.cycle_time_minutes);
        return {
          ...row,
          qc_parameters: nextParams,
          cycle_time_minutes: nextTotalCt,
        };
      })
    );
  };

  // Group BOP processes into Station Clusters
  const stationClusters = useMemo(() => {
    const map = new Map<
      string,
      {
        station_id: string;
        station_code: string;
        station_name: string;
        cluster_sequence: number;
        processes: ProcessConfigRow[];
      }
    >();
    let seq = 1;
    processConfigs.forEach((cfg) => {
      const stId = cfg.station_id || "STN-01";
      const stObj = stations.find((s: any) => s.id === stId);
      if (!map.has(stId)) {
        map.set(stId, {
          station_id: stId,
          station_code: stObj?.station_code || stId,
          station_name: stObj?.station_name || `Workstation ${seq}`,
          cluster_sequence: seq++,
          processes: [],
        });
      }
      map.get(stId)!.processes.push(cfg);
    });
    return Array.from(map.values());
  }, [processConfigs, stations]);

  // Sequential Compounding Speed Factor & Per-WOT CPM Calculation
  const scheduleInsight = useMemo(() => {
    const targetQty = Math.max(1, Number(project?.qty) || 100);
    const effectiveLotSize = Math.max(1, Number(lotSize) || 10);
    const totalLots = Math.max(1, Math.ceil(targetQty / effectiveLotSize));
    const ffRatio = Math.max(0.2, (Number(factoryFactor) || 85) / 100);
    const dailyShiftHrs = Math.max(1, Number(shiftHours) || 8);

    const recommendedLotSize = Math.max(
      1,
      Math.min(targetQty, Math.round(targetQty / Math.max(4, Math.min(10, stationClusters.length * 2))))
    );

    const stepCompoundDivisor: Record<string, number> = {};
    const stepMachineCtMins: Record<string, number> = {};
    const stepEffectiveCtMins: Record<string, number> = {};
    const stepWotHours: Record<string, number> = {};
    const stepTotalHours: Record<string, number> = {};
    const stepTransferModeMap: Record<string, "ROOT" | "INTRA_STATION" | "INTER_STATION"> = {};
    let totalSequentialWotHours = 0;
    let intraStationTransitionsCount = 0;
    let interStationTransitionsCount = 0;
    let mergeGatesCount = 0;

    processConfigs.forEach((cfg, idx) => {
      const preds = cfg.predecessor_ids || [];
      const predRows = preds
        .map((pid) => processConfigs.find((p) => p.id === pid))
        .filter(Boolean) as ProcessConfigRow[];
      const effectivePreds =
        predRows.length > 0
          ? predRows
          : idx > 0
          ? [processConfigs[idx - 1]]
          : [];

      if (effectivePreds.length > 1) {
        mergeGatesCount += 1;
      }

      let resolvedTransferMode: "ROOT" | "INTRA_STATION" | "INTER_STATION" = "ROOT";
      if (effectivePreds.length > 0) {
        const autoIntra = effectivePreds.every((p) => p.station_id === cfg.station_id);
        const hasQcGateLock =
          Boolean(cfg.is_qc_gate) || effectivePreds.some((p) => Boolean(p.is_qc_gate));
        if (hasQcGateLock) {
          resolvedTransferMode = "INTER_STATION";
        } else if (cfg.transfer_mode === "INTRA_STATION" || cfg.transfer_mode === "INTER_STATION") {
          resolvedTransferMode = cfg.transfer_mode;
        } else {
          resolvedTransferMode = autoIntra ? "INTRA_STATION" : "INTER_STATION";
        }
        if (resolvedTransferMode === "INTRA_STATION") {
          intraStationTransitionsCount += 1;
        } else {
          interStationTransitionsCount += 1;
        }
      }
      stepTransferModeMap[cfg.id] = resolvedTransferMode;

      const baseCt = Math.max(0.5, Number(cfg.cycle_time_minutes) || 15);
      const machineCount = cfg.assigned_machine_ids.length;
      const speedFactor =
        machineCount > 1 ? Math.max(1.0, Number(cfg.machine_efficiency_multiplier) || 1.5) : 1.0;
      // Sequential compounding division: Base CT / S^(M - 1)
      const compoundDivisor = machineCount > 1 ? Math.pow(speedFactor, machineCount - 1) : 1.0;
      const machineCt = baseCt / compoundDivisor;
      // 3-Phase Orchestration Engine efficiency factor:
      // Intra-Station 1-Piece Flow + Operator Work-Stealing eliminates inter-step queue starved time (~8% CT reduction),
      // while Priority Merge Gates synchronize branch arrivals.
      const orchEfficiencyBoost =
        orchestrationEngineMode === "AUTO_3_PHASE" && resolvedTransferMode === "INTRA_STATION"
          ? 1.08
          : 1.0;
      const effectiveCt = machineCt / (ffRatio * orchEfficiencyBoost);

      // Inter-station WOT handover buffer (in hours per WOT) when crossing station boundaries (Rule 11.2)
      const stepHandoverBufferHrs =
        resolvedTransferMode === "INTER_STATION"
          ? Math.max(0, Number(interStationBufferMins) || 0) / 60
          : 0;

      const wotHrs = (effectiveCt * effectiveLotSize) / 60 + stepHandoverBufferHrs;
      const totalOrderHrs = (effectiveCt * targetQty) / 60 + stepHandoverBufferHrs * totalLots;

      stepCompoundDivisor[cfg.id] = Number(compoundDivisor.toFixed(2));
      stepMachineCtMins[cfg.id] = Number(machineCt.toFixed(2));
      stepEffectiveCtMins[cfg.id] = Number(effectiveCt.toFixed(2));
      stepWotHours[cfg.id] = Number(wotHrs.toFixed(2));
      stepTotalHours[cfg.id] = Number(totalOrderHrs.toFixed(2));
      totalSequentialWotHours += wotHrs;
    });

    // Forward & Backward Pass CPM for 1 WOT Sub-Lot (incorporating 1-Piece Intra-Station Overlap)
    const esWotHrs: Record<string, number> = {};
    const efWotHrs: Record<string, number> = {};
    let intraStationOverlapPerWotHrs = 0;

    processConfigs.forEach((cfg, idx) => {
      const preds = cfg.predecessor_ids || [];
      const effectivePredIds =
        preds.length > 0 ? preds : idx > 0 ? [processConfigs[idx - 1].id] : [];
      const maxPredEf =
        effectivePredIds.length > 0
          ? Math.max(...effectivePredIds.map((pid) => efWotHrs[pid] || 0))
          : 0;

      // Under Rule 11.1 (Intra-Station 1-Piece Continuous Flow) with 3-Phase Orchestration,
      // downstream step inside the same station unlocks as soon as 1 unit is finished on predecessor,
      // overlapping up to 35% of predecessor WOT duration inside the station cluster.
      let overlapDiscountHrs = 0;
      if (
        orchestrationEngineMode === "AUTO_3_PHASE" &&
        stepTransferModeMap[cfg.id] === "INTRA_STATION" &&
        effectivePredIds.length > 0 &&
        effectiveLotSize > 1
      ) {
        const predDur = Math.max(...effectivePredIds.map((pid) => stepWotHours[pid] || 0));
        overlapDiscountHrs = Math.min(maxPredEf, predDur * 0.35);
        intraStationOverlapPerWotHrs += overlapDiscountHrs;
      }

      const effectiveStart = Math.max(0, maxPredEf - overlapDiscountHrs);
      esWotHrs[cfg.id] = Number(effectiveStart.toFixed(2));
      efWotHrs[cfg.id] = Number((effectiveStart + (stepWotHours[cfg.id] || 0)).toFixed(2));
    });

    const singleWotCriticalHours =
      Object.values(efWotHrs).length > 0
        ? Math.max(...Object.values(efWotHrs))
        : totalSequentialWotHours;

    const lfWotHrs: Record<string, number> = {};
    const lsWotHrs: Record<string, number> = {};
    const floatWotHrs: Record<string, number> = {};
    const isCriticalMap: Record<string, boolean> = {};

    [...processConfigs].reverse().forEach((cfg) => {
      const successors = processConfigs.filter((s) =>
        (s.predecessor_ids || []).includes(cfg.id)
      );
      const minSuccLs =
        successors.length > 0
          ? Math.min(...successors.map((s) => lsWotHrs[s.id] ?? singleWotCriticalHours))
          : singleWotCriticalHours;
      lfWotHrs[cfg.id] = Number(minSuccLs.toFixed(2));
      lsWotHrs[cfg.id] = Number(Math.max(0, minSuccLs - (stepWotHours[cfg.id] || 0)).toFixed(2));
      const flt = Math.max(0, Number((lsWotHrs[cfg.id] - esWotHrs[cfg.id]).toFixed(2)));
      floatWotHrs[cfg.id] = flt;
      isCriticalMap[cfg.id] = flt <= 0.05;
    });

    const stationWotLoads: Array<{ station_id: string; station_name: string; wot_hours: number }> =
      stationClusters.map((cl) => {
        const hrs = cl.processes.reduce((sum, p) => sum + (stepWotHours[p.id] || 0), 0);
        return {
          station_id: cl.station_id,
          station_name: `${cl.station_code} — ${cl.station_name}`,
          wot_hours: Number(hrs.toFixed(2)),
        };
      });

    const bottleneckStation =
      [...stationWotLoads].sort((a, b) => b.wot_hours - a.wot_hours)[0] || null;
    const bottleneckWotHours = bottleneckStation
      ? bottleneckStation.wot_hours
      : singleWotCriticalHours;

    const unpipelinedBatchHours = Number((totalSequentialWotHours * totalLots).toFixed(1));
    const baseNetHours =
      orchestrationEngineMode === "AUTO_3_PHASE" && stationClusters.length > 1 && totalLots > 1
        ? singleWotCriticalHours + (totalLots - 1) * bottleneckWotHours
        : singleWotCriticalHours * totalLots;

    const intraStationOverlapSavedHours = Number(
      (intraStationOverlapPerWotHrs * totalLots).toFixed(1)
    );
    const interStationTransferOverheadHours = Number(
      (interStationTransitionsCount * (Math.max(0, Number(interStationBufferMins) || 0) / 60) * totalLots).toFixed(1)
    );

    const pipeliningHoursSaved = Math.max(0, Number((unpipelinedBatchHours - baseNetHours).toFixed(1)));

    const shiftConfig: ShiftConfig = {
      hoursPerDay: dailyShiftHrs,
      shiftStartHour: 8,
      shiftEndHour: 17,
      lunchStartHour: 12,
      lunchEndHour: 13,
      workOnSaturday: false,
      holidays: DEFAULT_FACTORY_HOLIDAYS,
    };

    const normalizedStartIso = /^\d{4}-\d{2}-\d{2}/.test(String(startDate || ""))
      ? String(startDate).slice(0, 10)
      : formatLocalDateIso(new Date());
    const [sy, sm, sd] = normalizedStartIso.split("-").map((n) => parseInt(n, 10));
    const plannedStartLocal = new Date(sy, (sm || 1) - 1, sd || 1, 8, 0, 0, 0);
    const plannedStartMs = plannedStartLocal.getTime();
    const preliminaryEndMs = addWorkingHoursToDate(plannedStartLocal, baseNetHours, shiftConfig).getTime();

    const selectedMachineIds = Array.from(
      new Set(processConfigs.flatMap((c) => c.assigned_machine_ids).filter(Boolean))
    );
    const selectedStationIds = processConfigs
      .map((c) => c.station_id)
      .filter(Boolean);

    const stepContentionMinsMap: Record<string, number> = {};
    processConfigs.forEach((c) => {
      stepContentionMinsMap[c.id] = 0;
    });

    let contentionHours = 0;
    const conflictingProjects: Array<{
      id: string;
      name: string;
      spk_number: string;
      overlap_days: number;
      shared_machines: string[];
      shared_stations: string[];
      affected_steps_count: number;
      wot_queue_mins: number;
      queued_hours: number;
    }> = [];

    concurrentProjects.forEach((otherProj) => {
      const otherStartMs = new Date(
        otherProj.start_date || new Date().toISOString().slice(0, 10)
      ).getTime();
      const otherEndMs = new Date(
        otherProj.estimated_end_date || otherProj.due_date || new Date().toISOString().slice(0, 10)
      ).getTime();

      const overlapStart = Math.max(plannedStartMs, otherStartMs);
      const overlapEnd = Math.min(preliminaryEndMs, otherEndMs);
      const overlapDays = Math.max(0, Math.ceil((overlapEnd - overlapStart) / 86400000));

      if (overlapDays > 0) {
        const otherMachines: string[] = Array.isArray(otherProj.assigned_machines)
          ? otherProj.assigned_machines
          : [];
        const otherStations: string[] = Array.isArray(otherProj.assigned_stations)
          ? otherProj.assigned_stations
          : [];
        const hasRunningSteps =
          Array.isArray(otherProj.running_steps) && otherProj.running_steps.length > 0;

        const sharedMachines = selectedMachineIds.filter((m) => otherMachines.includes(m));
        const sharedStations = selectedStationIds.filter((s) => otherStations.includes(s));

        if (sharedMachines.length > 0 || sharedStations.length > 0) {
          let projAffectedSteps = 0;
          let projWotQueueMins = 0;

          processConfigs.forEach((cfg) => {
            const stObj = stations.find(
              (st: any) => st.id === cfg.station_id || st.station_code === cfg.station_id
            );
            const stepSharedMachines = (cfg.assigned_machine_ids || []).filter((m) =>
              otherMachines.includes(m)
            );
            const stepSharesStation =
              otherStations.includes(cfg.station_id) ||
              (stObj &&
                (otherStations.includes(stObj.station_code) ||
                  otherStations.includes(stObj.station_name)));

            if (stepSharedMachines.length > 0 || stepSharesStation) {
              projAffectedSteps += 1;
              const machineQueueMins =
                stepSharedMachines.length * (hasRunningSteps ? 25 : 18);
              const stationQueueMins = stepSharesStation ? (hasRunningSteps ? 15 : 10) : 0;
              const stepQueueMins = machineQueueMins + stationQueueMins;
              stepContentionMinsMap[cfg.id] =
                (stepContentionMinsMap[cfg.id] || 0) + stepQueueMins;
              projWotQueueMins += stepQueueMins;
            }
          });

          // Macro pipeline contention across overlapping days and WOT sub-lots
          const stepDrivenContentionHrs = (projWotQueueMins / 60) * Math.max(1, Math.min(totalLots, overlapDays * 2));
          const baselineContentionHrs =
            sharedMachines.length * overlapDays * 1.5 +
            sharedStations.length * overlapDays * 0.75;
          const addedQueueHrs = Number(
            Math.max(stepDrivenContentionHrs, baselineContentionHrs).toFixed(1)
          );

          contentionHours += addedQueueHrs;
          conflictingProjects.push({
            id: otherProj.id,
            name: otherProj.name,
            spk_number: otherProj.spk_number,
            overlap_days: overlapDays,
            shared_machines: sharedMachines,
            shared_stations: sharedStations,
            affected_steps_count: Math.max(1, projAffectedSteps),
            wot_queue_mins: Math.max(10, projWotQueueMins),
            queued_hours: addedQueueHrs,
          });
        }
      }
    });

    const totalStepWotContentionHrs = Object.values(stepContentionMinsMap).reduce(
      (sum, m) => sum + m / 60,
      0
    );
    const effectiveSingleWotCriticalHours = Number(
      (singleWotCriticalHours + totalStepWotContentionHrs).toFixed(2)
    );

    const totalEstimatedHours = Number((baseNetHours + contentionHours).toFixed(1));
    const estimatedFinishLocal = addWorkingHoursToDate(
      plannedStartLocal,
      totalEstimatedHours,
      shiftConfig
    );
    const estimatedFinishDate = formatLocalDateIso(estimatedFinishLocal);
    const totalEstimatedDays = Math.max(
      1,
      countInclusiveWorkingDays(normalizedStartIso, estimatedFinishDate, shiftConfig)
    );

    const rawDeadline =
      project?.ntp_deadline ||
      spkData?.due_date ||
      spkData?.target_completion_date ||
      (project?.due_date && String(project.due_date) !== "2099-12-31" ? project.due_date : null) ||
      project?.end_date ||
      project?.deadline;

    let ntpDeadlineDate = "";
    if (rawDeadline && String(rawDeadline) !== "2099-12-31") {
      ntpDeadlineDate = String(rawDeadline).slice(0, 10);
    } else {
      const fixedAnchorStr =
        spkData?.created_at ||
        project?.created_at ||
        "2026-03-01";
      const fixedAnchorDate = new Date(String(fixedAnchorStr).slice(0, 10));
      const baseAnchorMs = isNaN(fixedAnchorDate.getTime())
        ? new Date("2026-03-01").getTime()
        : fixedAnchorDate.getTime();
      const fixedDeadlineObj = new Date(baseAnchorMs + 21 * 86400000);
      ntpDeadlineDate = formatLocalDateIso(fixedDeadlineObj);
    }

    const varianceDays = signedWorkingDaysDeltaIso(
      estimatedFinishDate,
      ntpDeadlineDate,
      shiftConfig
    );
    const isDelayed = varianceDays < 0 || estimatedFinishDate > ntpDeadlineDate;

    // Evaluate True Net Shift Time PPIC Takt Time vs Bottleneck Effective Cycle Time
    const taktSummary = evaluatePpicTaktAndCapacity({
      startDate: normalizedStartIso,
      dueDate: ntpDeadlineDate,
      targetOrderQty: targetQty,
      shiftHours: dailyShiftHrs,
      workOnSaturday: false,
      holidays: DEFAULT_FACTORY_HOLIDAYS,
      processes: processConfigs.map((cfg) => {
        const stObj = stations.find(
          (st: any) => st.id === cfg.station_id || st.station_code === cfg.station_id
        );
        return {
          id: cfg.id,
          processName: cfg.process_name,
          stationName: stObj ? `${stObj.station_code} — ${stObj.station_name}` : cfg.station_id,
          effectiveCtMinutes: stepEffectiveCtMins[cfg.id] || 15,
        };
      }),
    });

    // IPQC / QC Workload & Bottleneck Calculation
    const qcGateSteps = processConfigs.filter(
      (c) => Boolean(c.is_qc_gate) || (Array.isArray(c.qc_parameters) && c.qc_parameters.length > 0)
    );
    const ipqcGatesCount = qcGateSteps.length;
    const totalIpqcParamsCount = qcGateSteps.reduce(
      (sum, c) => sum + (Array.isArray(c.qc_parameters) ? c.qc_parameters.length : 0),
      0
    );
    const singleWotIpqcHours = Number(
      qcGateSteps.reduce((sum, c) => sum + (stepWotHours[c.id] || 0), 0).toFixed(2)
    );
    const totalOrderIpqcHours = Number(
      qcGateSteps.reduce((sum, c) => sum + (stepTotalHours[c.id] || 0), 0).toFixed(1)
    );
    const ipqcCriticalSharePct =
      effectiveSingleWotCriticalHours > 0
        ? Math.min(
            100,
            Math.round((singleWotIpqcHours / effectiveSingleWotCriticalHours) * 100)
          )
        : 0;
    const bottleneckIpqcStep =
      [...qcGateSteps].sort(
        (a, b) => (stepWotHours[b.id] || 0) - (stepWotHours[a.id] || 0)
      )[0] || null;
    const isIpqcBottleneckAlert =
      ipqcGatesCount > 0 && (ipqcCriticalSharePct >= 18 || singleWotIpqcHours >= 2.5);

    return {
      targetQty,
      totalLots,
      recommendedLotSize,
      singleWotCriticalHours: effectiveSingleWotCriticalHours,
      ipqcGatesCount,
      totalIpqcParamsCount,
      singleWotIpqcHours,
      totalOrderIpqcHours,
      ipqcCriticalSharePct,
      bottleneckIpqcStep: bottleneckIpqcStep
        ? {
            id: bottleneckIpqcStep.id,
            name: bottleneckIpqcStep.process_name,
            wotHours: stepWotHours[bottleneckIpqcStep.id] || 0,
            cycleTimeMins: bottleneckIpqcStep.cycle_time_minutes,
          }
        : null,
      isIpqcBottleneckAlert,
      stationWotLoads,
      bottleneckStation,
      unpipelinedBatchHours,
      pipeliningHoursSaved,
      intraStationTransitionsCount,
      interStationTransitionsCount,
      mergeGatesCount,
      intraStationOverlapSavedHours,
      interStationTransferOverheadHours,
      stepTransferModeMap,
      baseNetHours: Number(baseNetHours.toFixed(1)),
      contentionHours: Number(contentionHours.toFixed(1)),
      totalEstimatedHours,
      totalEstimatedDays,
      estimatedFinishDate,
      ntpDeadlineDate,
      varianceDays,
      isDelayed,
      conflictingProjects,
      stepContentionMinsMap,
      stepCompoundDivisor,
      stepMachineCtMins,
      stepEffectiveCtMins,
      stepWotHours,
      stepDurations: stepTotalHours,
      esWotHrs,
      efWotHrs,
      lsWotHrs,
      lfWotHrs,
      floatWotHrs,
      isCriticalMap,
      taktSummary,
    };
  }, [
    project,
    spkData,
    startDate,
    lotSize,
    shiftHours,
    interStationBufferMins,
    orchestrationEngineMode,
    factoryFactor,
    processConfigs,
    stationClusters,
    stations,
    concurrentProjects,
  ]);

  // Live PCO Parameter Diff calculation (only active during SPV Up PCO Draft Mode)
  const pcoChangesDiff: PcoDiffItem[] = useMemo(() => {
    if (!isPcoEditMode || !pcoBaseline) return [];
    const diffs: PcoDiffItem[] = [];

    if (pcoBaseline.startDate !== startDate) {
      diffs.push({
        field: "start_date",
        label: "Production Start Date",
        scope: "GLOBAL",
        before: pcoBaseline.startDate || "-",
        after: startDate || "-",
      });
    }
    if (pcoBaseline.plannedCompletionDate !== scheduleInsight.estimatedFinishDate) {
      diffs.push({
        field: "planned_completion_date",
        label: "Planned Completion Date",
        scope: "GLOBAL",
        before: pcoBaseline.plannedCompletionDate || "-",
        after: scheduleInsight.estimatedFinishDate || "-",
      });
    }
    if (Number(pcoBaseline.lotSize) !== Number(lotSize)) {
      diffs.push({
        field: "lot_size",
        label: "WOT Sub-Lot Size",
        scope: "GLOBAL",
        before: `${pcoBaseline.lotSize} pcs/WOT`,
        after: `${lotSize} pcs/WOT`,
      });
    }
    if (Number(pcoBaseline.shiftHours) !== Number(shiftHours)) {
      diffs.push({
        field: "shift_hours",
        label: "Daily Shift Hours",
        scope: "GLOBAL",
        before: `${pcoBaseline.shiftHours} h/day`,
        after: `${shiftHours} h/day`,
      });
    }
    if (Number(pcoBaseline.factoryFactor) !== Number(factoryFactor)) {
      diffs.push({
        field: "factory_factor",
        label: "Factory Factor",
        scope: "GLOBAL",
        before: `${pcoBaseline.factoryFactor}%`,
        after: `${factoryFactor}%`,
      });
    }

    const machineCodeOf = (mId: string) => {
      const m = activeMachines.find((am: any) => am.id === mId);
      return m?.item_code || m?.name || mId;
    };

    const baseMap = new Map(pcoBaseline.processConfigs.map((p) => [p.id, p]));
    for (const row of processConfigs) {
      const prev = baseMap.get(row.id);
      if (!prev) continue;
      const stepTag = `#${String(row.step_sequence).padStart(2, "0")} ${row.process_name}`;

      const prevMach = [...(prev.assigned_machine_ids || [])].sort();
      const nextMach = [...(row.assigned_machine_ids || [])].sort();
      if (prevMach.join(",") !== nextMach.join(",")) {
        diffs.push({
          field: "assigned_machine_ids",
          label: `${stepTag} — Assigned Machine(s)`,
          scope: "PROCESS",
          process_id: row.id,
          process_name: row.process_name,
          before: prevMach.length > 0 ? prevMach.map(machineCodeOf).join(", ") : "General WS",
          after: nextMach.length > 0 ? nextMach.map(machineCodeOf).join(", ") : "General WS",
        });
      }

      if (Number(prev.machine_efficiency_multiplier).toFixed(2) !== Number(row.machine_efficiency_multiplier).toFixed(2)) {
        diffs.push({
          field: "machine_efficiency_multiplier",
          label: `${stepTag} — Speed Factor`,
          scope: "PROCESS",
          process_id: row.id,
          process_name: row.process_name,
          before: `${Number(prev.machine_efficiency_multiplier).toFixed(2)}x`,
          after: `${Number(row.machine_efficiency_multiplier).toFixed(2)}x`,
        });
      }

      if (Number(prev.cycle_time_minutes) !== Number(row.cycle_time_minutes)) {
        diffs.push({
          field: "cycle_time_minutes",
          label: `${stepTag} — Cycle Time`,
          scope: "PROCESS",
          process_id: row.id,
          process_name: row.process_name,
          before: `${prev.cycle_time_minutes} min`,
          after: `${row.cycle_time_minutes} min`,
        });
      }

      const prevTransfer = prev.transfer_mode || "INTER_STATION";
      const nextTransfer = row.transfer_mode || "INTER_STATION";
      if (prevTransfer !== nextTransfer) {
        diffs.push({
          field: "transfer_mode",
          label: `${stepTag} — Handover Mode`,
          scope: "PROCESS",
          process_id: row.id,
          process_name: row.process_name,
          before: prevTransfer === "INTRA_STATION" ? "1-Pc Flow" : "1-WOT Gate",
          after: nextTransfer === "INTRA_STATION" ? "1-Pc Flow" : "1-WOT Gate",
        });
      }
    }

    return diffs;
  }, [
    isPcoEditMode,
    pcoBaseline,
    startDate,
    lotSize,
    shiftHours,
    factoryFactor,
    scheduleInsight.estimatedFinishDate,
    processConfigs,
    activeMachines,
  ]);

  // Enter SPV Up PCO Revision Draft Mode
  const handleEnterPcoDraftMode = useCallback(() => {
    if (!isSpvUp) {
      showToast(
        "Access denied: Planning Change Orders (PCO) require Supervisor (SPV) level or above.",
        "error"
      );
      return;
    }
    setPcoBaseline({
      startDate,
      lotSize,
      shiftHours,
      factoryFactor,
      plannedCompletionDate: scheduleInsight.estimatedFinishDate,
      processConfigs: JSON.parse(JSON.stringify(processConfigs)),
    });
    setIsPcoEditMode(true);
    setActiveSubView("SETUP");
    showToast(
      "PCO Revision Draft mode active. Adjust parameters, then click Authorize & Commit PCO.",
      "info"
    );
  }, [
    isSpvUp,
    startDate,
    lotSize,
    shiftHours,
    factoryFactor,
    scheduleInsight.estimatedFinishDate,
    processConfigs,
    showToast,
  ]);

  // Discard SPV Up PCO Revision Draft Mode
  const handleDiscardPcoDraft = useCallback(() => {
    if (pcoBaseline) {
      setStartDate(pcoBaseline.startDate);
      setLotSize(pcoBaseline.lotSize);
      setShiftHours(pcoBaseline.shiftHours);
      setFactoryFactor(pcoBaseline.factoryFactor);
      setProcessConfigs(pcoBaseline.processConfigs);
    }
    setPcoBaseline(null);
    setIsPcoEditMode(false);
    setPcoModalError(null);
    showToast("PCO draft discarded. Master Plan remains locked.", "info");
  }, [pcoBaseline, setFactoryFactor, showToast]);

  // Step 1: Initial Submit Plan for SPV Up Authorization (DRAFT / REVISION -> PENDING)
  const handleSubmitForAuthorization = useCallback(async () => {
    if (project?.bop_status !== "AUTHORIZED") {
      showToast(
        "BOP route is not yet authorized by Engineering. Complete technical BOP authorization first.",
        "error"
      );
      return;
    }
    if (processConfigs.length === 0) {
      showToast(
        "No BOP process steps found. Declare the process route in Engineering BOP first.",
        "error"
      );
      return;
    }

    setIsCommitting(true);
    try {
      const res = await apiFetch(
        `/api/production/projects/${projectId}/submit-plan`,
        {
          method: "POST",
          body: JSON.stringify({
            start_date: startDate,
            lot_size: lotSize,
            factory_factor: factoryFactor,
            shift_hours: shiftHours,
            planned_completion_date: scheduleInsight.estimatedFinishDate,
            planned_total_hours: scheduleInsight.totalEstimatedHours,
            process_configs: processConfigs,
          }),
        },
        user?.username
      );

      if (res.ok && res.data?.ok) {
        showToast(
          res.data.message || "Master Plan submitted for SPV Up authorization.",
          "success"
        );
        await fetchPcoHistory();
        onRefresh(true);
      } else {
        showToast(res.error || res.data?.error || "Failed to submit Master Plan", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Failed to submit Master Plan", "error");
    } finally {
      setIsCommitting(false);
    }
  }, [
    project?.bop_status,
    processConfigs,
    projectId,
    startDate,
    lotSize,
    factoryFactor,
    shiftHours,
    scheduleInsight.estimatedFinishDate,
    scheduleInsight.totalEstimatedHours,
    user?.username,
    showToast,
    fetchPcoHistory,
    onRefresh,
  ]);

  // Step 2a: SPV Up Return Plan for Revision (PENDING -> REVISION)
  const handleRevisePlan = useCallback(
    async (note: string) => {
      setIsCommitting(true);
      try {
        const res = await apiFetch(
          `/api/production/projects/${projectId}/revise-plan`,
          {
            method: "POST",
            body: JSON.stringify({ revision_note: note }),
          },
          user?.username
        );
        if (res.ok && res.data?.ok) {
          setShowReviseModal(false);
          showToast(
            res.data.message || "Master Plan returned for revision.",
            "success"
          );
          await fetchPcoHistory();
          onRefresh(true);
        } else {
          showToast(res.error || res.data?.error || "Failed to return plan for revision", "error");
        }
      } catch (err: any) {
        showToast(err.message || "Failed to return plan for revision", "error");
      } finally {
        setIsCommitting(false);
      }
    },
    [projectId, user?.username, showToast, fetchPcoHistory, onRefresh]
  );

  // Step 2b: SPV Up Authorize & Lock Master Plan (PENDING -> AUTHORIZED, Rev 1)
  const handleAuthorizePlan = useCallback(
    async (pin: string) => {
      setIsCommitting(true);
      try {
        const res = await apiFetch(
          `/api/production/projects/${projectId}/authorize-plan`,
          {
            method: "POST",
            body: JSON.stringify({ auth_pin: pin }),
          },
          user?.username
        );
        if (res.ok && res.data?.ok) {
          setShowAuthorizeModal(false);
          try {
            localStorage.removeItem(`bop_draft_${projectId}`);
            localStorage.setItem(`bop_unsaved_${projectId}`, "false");
          } catch {}
          const generated = Array.isArray(res.data.wots) ? res.data.wots : wots;
          setCommittedWots(generated);
          showToast(
            res.data.message || `Master Plan Rev 1 authorized & locked (${generated.length} WOTs released).`,
            "success"
          );
          await Promise.all([fetchScheduleAndWma(), fetchPcoHistory()]);
          onRefresh(true);
        } else {
          showToast(res.error || res.data?.error || "Master Plan authorization failed", "error");
        }
      } catch (err: any) {
        showToast(err.message || "Master Plan authorization failed", "error");
      } finally {
        setIsCommitting(false);
      }
    },
    [projectId, user?.username, wots, showToast, fetchScheduleAndWma, fetchPcoHistory, onRefresh]
  );

  // Step 3: SPV Up Commit Planning Change Order (PCO) on Locked Plan
  const handleCommitPco = useCallback(
    async (payload: { pco_category: string; pco_reason: string; auth_pin: string }) => {
      setIsCommitting(true);
      setPcoModalError(null);
      try {
        const res = await apiFetch(
          `/api/production/projects/${projectId}/commit-plan`,
          {
            method: "POST",
            body: JSON.stringify({
              start_date: startDate,
              lot_size: lotSize,
              factory_factor: factoryFactor,
              shift_hours: shiftHours,
              planned_completion_date: scheduleInsight.estimatedFinishDate,
              planned_total_hours: scheduleInsight.totalEstimatedHours,
              process_configs: processConfigs,
              is_pco: true,
              pco_category: payload.pco_category,
              pco_reason: payload.pco_reason,
              auth_pin: payload.auth_pin,
            }),
          },
          user?.username
        );

        if (res.ok && res.data?.ok) {
          const generated = Array.isArray(res.data.wots) ? res.data.wots : wots;
          setCommittedWots(generated);
          setShowPcoModal(false);
          setIsPcoEditMode(false);
          setPcoBaseline(null);
          setPcoModalError(null);
          showToast(
            res.data.message || `${res.data.pco_number || "PCO"} authorized & Master Plan re-locked.`,
            "success"
          );
          await Promise.all([fetchScheduleAndWma(), fetchPcoHistory()]);
          onRefresh(true);
        } else {
          const msg = res.error || res.data?.error || "Failed to authorize PCO";
          setPcoModalError(msg);
          showToast(msg, "error");
        }
      } catch (err: any) {
        const msg = err.message || "Failed to authorize PCO";
        setPcoModalError(msg);
        showToast(msg, "error");
      } finally {
        setIsCommitting(false);
      }
    },
    [
      projectId,
      startDate,
      lotSize,
      factoryFactor,
      shiftHours,
      scheduleInsight.estimatedFinishDate,
      scheduleInsight.totalEstimatedHours,
      processConfigs,
      user?.username,
      wots,
      showToast,
      fetchScheduleAndWma,
      fetchPcoHistory,
      onRefresh,
    ]
  );

  const materialReadinessTelemetry = useMemo(() => {
    if (!procSyncStatus) return null;
    const wave1 = procSyncStatus.wave1 || null;
    const wave1Status = String(wave1?.status || "PLANNED").toUpperCase();
    const isWave1GrnReceived = Boolean(
      procSyncStatus.is_wave1_grn_received || wave1Status === "GRN_RECEIVED"
    );
    const effectiveArrivalDate: string | null = wave1?.target_arrival_date
      ? String(wave1.target_arrival_date).slice(0, 10)
      : procSyncStatus.pending_pr_items_count > 0 && procSyncStatus.earliest_feasible_arrival_date
        ? String(procSyncStatus.earliest_feasible_arrival_date).slice(0, 10)
        : null;

    if (!effectiveArrivalDate || !startDate) {
      return {
        effectiveArrivalDate,
        isArrivalLate: false,
        delayDays: 0,
        isHorizonDrifted: Boolean(procSyncStatus.is_horizon_drifted),
        isWave1GrnReceived,
        wave1Status,
      };
    }

    const startMs = new Date(`${startDate}T00:00:00`).getTime();
    const arrMs = new Date(`${effectiveArrivalDate}T00:00:00`).getTime();
    const delayDays = Math.round((arrMs - startMs) / 86400000);
    const isArrivalLate = !isWave1GrnReceived && delayDays > 0;
    const isHorizonDrifted = Boolean(
      procSyncStatus.has_active_plan &&
        wave1 &&
        wave1.status === "PLANNED" &&
        wave1.production_need_date !== startDate,
    );

    return {
      effectiveArrivalDate,
      isArrivalLate,
      delayDays: Math.max(0, delayDays),
      isHorizonDrifted,
      isWave1GrnReceived,
      wave1Status,
    };
  }, [procSyncStatus, startDate]);

  const handleSyncStartDateToWave1 = useCallback(() => {
    const targetDate = materialReadinessTelemetry?.effectiveArrivalDate;
    if (!targetDate) return;
    setStartDate(targetDate);
    showToast(
      `Production Start Date synchronized to Wave 1 GRN arrival (${targetDate}). Click Commit/Update Plan to persist.`,
      "success"
    );
  }, [materialReadinessTelemetry?.effectiveArrivalDate, showToast]);

  const handleReSyncWaveTimeline = useCallback(async () => {
    if (!procSyncStatus?.plan_id) return;
    setIsSyncingProcDates(true);
    try {
      const res = await apiFetch(
        `/api/purchasing/procurement-plans/${procSyncStatus.plan_id}/sync-master-dates`,
        { method: "POST" },
        user?.username
      );
      if (res.ok) {
        showToast(
          res.data?.message || "Procurement wave dates synchronized with Master Schedule",
          "success"
        );
        await fetchScheduleAndWma();
      } else {
        showToast(res.error || "Failed to sync procurement wave dates", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to sync procurement wave dates", "error");
    } finally {
      setIsSyncingProcDates(false);
    }
  }, [procSyncStatus?.plan_id, user?.username, showToast, fetchScheduleAndWma]);

  const activeWotsList = committedWots.length > 0 ? committedWots : wots;
  const protectedWotsCount = useMemo(
    () =>
      activeWotsList.filter((w: any) =>
        ["IN_PROGRESS", "COMPLETED"].includes(String(w?.status || "").toUpperCase())
      ).length,
    [activeWotsList]
  );
  const unstartedWotsCount = Math.max(0, activeWotsList.length - protectedWotsCount);
  const projectDisplayCode = project?.spk_number || projectId;
  const projectDisplayName = project?.name || project?.project_name || spkData?.title || "Manufacturing Project";

  return (
    <div className="space-y-5">
      {/* MASTER PLAN GOVERNANCE & LIFECYCLE BANNER */}
      <div
        className={cn(
          "rounded-2xl border p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors",
          isPcoEditMode
            ? "bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800"
            : isMasterLocked
            ? "bg-stone-50 dark:bg-stone-900 border-stone-300 dark:border-stone-700"
            : isPendingApproval
            ? "bg-amber-50/60 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800"
            : isRevisionStatus
            ? "bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800"
            : "bg-white dark:bg-stone-900 border-stone-200 dark:border-stone-800"
        )}
      >
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={cn(
              "w-10 h-10 rounded-xl border flex items-center justify-center shrink-0",
              isPcoEditMode
                ? "bg-amber-100 dark:bg-amber-950 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300"
                : isMasterLocked
                ? "bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300"
                : isPendingApproval
                ? "bg-amber-100 dark:bg-amber-950 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300"
                : isRevisionStatus
                ? "bg-rose-100 dark:bg-rose-950 border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300"
                : "bg-stone-100 dark:bg-stone-800 border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300"
            )}
          >
            {isPcoEditMode ? (
              <FileDiff className="w-5 h-5" />
            ) : isMasterLocked ? (
              <Lock className="w-5 h-5" />
            ) : isPendingApproval ? (
              <Clock className="w-5 h-5" />
            ) : isRevisionStatus ? (
              <RotateCcw className="w-5 h-5" />
            ) : (
              <Sliders className="w-5 h-5" />
            )}
          </div>

          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span className="font-bold text-stone-900 dark:text-stone-100">
                {isPcoEditMode
                  ? `PCO Revision Draft (Rev ${masterRevision} → Rev ${masterRevision + 1})`
                  : isMasterLocked
                  ? `Master Plan Authorized & Locked`
                  : isPendingApproval
                  ? "Pending SPV Up Authorization"
                  : isRevisionStatus
                  ? "Revision Required by SPV Up"
                  : "Master Plan Draft"}
              </span>
              <span className="text-stone-300 dark:text-stone-700">·</span>
              <span className="font-mono font-bold tabular-nums text-stone-700 dark:text-stone-300">
                {isMasterLocked ? `Rev ${masterRevision}` : masterStatus}
              </span>
              {isMasterLocked && masterAuthorizedBy && (
                <>
                  <span className="text-stone-300 dark:text-stone-700">·</span>
                  <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400">
                    Authorized by {masterAuthorizedBy}
                  </span>
                </>
              )}
              {isMasterLocked && lastPcoNumber && (
                <>
                  <span className="text-stone-300 dark:text-stone-700">·</span>
                  <span className="font-mono text-[11px] text-amber-800 dark:text-amber-300 font-semibold">
                    Latest: {lastPcoNumber}
                  </span>
                </>
              )}
              {isPendingApproval && masterSubmittedBy && (
                <>
                  <span className="text-stone-300 dark:text-stone-700">·</span>
                  <span className="font-mono text-[11px] text-amber-800 dark:text-amber-300">
                    Submitted by {masterSubmittedBy}
                  </span>
                </>
              )}
            </div>

            <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
              {isPcoEditMode
                ? `${pcoChangesDiff.length} parameter(s) modified from Rev ${masterRevision}. Changes are saved only after SPV Up PCO PIN authorization.`
                : isMasterLocked
                ? isSpvUp
                  ? "Schedule, WOT lot size, shift, machine, and cycle time inputs are locked. Use Planning Change Order (PCO) for controlled revisions."
                  : "All Master Plan parameters are locked (Read-Only). Post-authorization edits require a PCO by Supervisor (SPV) or above."
                : isPendingApproval
                ? isSpvUp
                  ? "Awaiting SPV Up review. Verify parameters and choose Authorize & Lock Plan or Return for Revision."
                  : "Inputs are locked while awaiting SPV Up authorization. WOTs and stock reservations release upon approval."
                : isRevisionStatus
                ? `Revision Note: "${masterRevisionNote || "Please review schedule and machine capacity."}" — Inputs unlocked for revision and resubmission.`
                : "Configure Start Date, WOT Sub-Lot Size, Shift, and machine allocation, then submit to SPV Up for authorization."}
            </p>
          </div>
        </div>

        {/* Governance Action Controls */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isPcoEditMode ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleDiscardPcoDraft}
                disabled={isCommitting}
                className="h-9 px-3.5 text-xs font-semibold"
              >
                Discard Draft
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setPcoModalError(null);
                  setShowPcoModal(true);
                }}
                disabled={isCommitting || pcoChangesDiff.length === 0}
                className="h-9 px-4 bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Authorize &amp; Commit PCO ({pcoChangesDiff.length})</span>
              </Button>
            </>
          ) : isMasterLocked ? (
            isSpvUp ? (
              <Button
                type="button"
                size="sm"
                onClick={handleEnterPcoDraftMode}
                className="h-9 px-4 bg-stone-900 hover:bg-stone-800 dark:bg-stone-100 dark:hover:bg-stone-200 text-white dark:text-stone-900 text-xs font-bold rounded-xl inline-flex items-center gap-1.5"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Request Planning Change (PCO)</span>
              </Button>
            ) : (
              <span className="text-[11px] font-mono font-semibold text-stone-500 dark:text-stone-400 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800">
                <Lock className="w-3.5 h-3.5 text-stone-400" />
                SPV Up Required for PCO
              </span>
            )
          ) : isPendingApproval ? (
            isSpvUp ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setShowReviseModal(true)}
                  disabled={isCommitting}
                  className="h-9 px-3.5 border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold rounded-xl inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Return for Revision</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setShowAuthorizeModal(true)}
                  disabled={isCommitting}
                  className="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Authorize &amp; Lock Plan</span>
                </Button>
              </>
            ) : (
              <span className="text-[11px] font-mono font-semibold text-amber-800 dark:text-amber-300 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-stone-950 border border-amber-200 dark:border-amber-800">
                <Clock className="w-3.5 h-3.5" />
                Awaiting SPV Up Review
              </span>
            )
          ) : (
            <Button
              type="button"
              size="sm"
              onClick={handleSubmitForAuthorization}
              disabled={isCommitting || processConfigs.length === 0 || project?.bop_status !== "AUTHORIZED"}
              isLoading={isCommitting}
              className="h-9 px-4 bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isRevisionStatus ? "Resubmit for Authorization" : "Submit Plan for Authorization"}</span>
            </Button>
          )}
        </div>
      </div>

      {/* COMPACT SUB-VIEW SWITCHER: MASTER SETUP vs PCO REVISION HISTORY */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <SegmentedTabs
          activeId={activeSubView}
          onChange={(val) => {
            const next = val as "SETUP" | "PCO_HISTORY";
            setActiveSubView(next);
            if (next === "PCO_HISTORY") fetchPcoHistory();
          }}
          items={[
            {
              id: "SETUP",
              label: "Master Setup & Schedule",
              icon: <Sliders className="w-3.5 h-3.5" />,
            },
            {
              id: "PCO_HISTORY",
              label: "PCO Revision History",
              icon: <History className="w-3.5 h-3.5" />,
              badge: pcoHistory.length,
            },
          ]}
        />

        <div className="text-[11px] font-mono text-stone-500 dark:text-stone-400 tabular-nums">
          {protectedWotsCount > 0
            ? `${protectedWotsCount} WOT Running/Done (Protected) · ${unstartedWotsCount} WOT Pending`
            : `${activeWotsList.length} WOT Lot(s)`}
        </div>
      </div>

      {activeSubView === "PCO_HISTORY" ? (
        <PcoHistoryPanel
          masterStatus={masterStatus}
          masterRevision={masterRevision}
          masterAuthorizedBy={masterAuthorizedBy}
          masterAuthorizedAt={masterAuthorizedAt}
          lastPcoNumber={lastPcoNumber}
          history={pcoHistory}
          isLoading={isLoadingPcoHistory}
          error={pcoHistoryError}
          onRetry={fetchPcoHistory}
        />
      ) : (
      <div className="space-y-6">
      {/* SECTION 1: PROJECT & MASTER PARAMETER SETUP */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 dark:border-stone-800 pb-4">
          <div>
            <h2 className="text-base font-bold text-stone-900 dark:text-stone-100 flex items-center gap-2">
              <span>Setup &amp; Master Parameters</span>
              {isInputsDisabled && (
                <Lock className="w-3.5 h-3.5 text-stone-400" />
              )}
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
              Assign active machines and process speed factors. Workstations are synced from BOP.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <div
              className={cn(
                "h-9 px-3 rounded-xl border text-xs font-mono font-bold inline-flex items-center gap-1.5",
                project?.bop_status === "AUTHORIZED"
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : "bg-amber-50 text-amber-800 border-amber-200"
              )}
              title={
                project?.bop_authorized_by
                  ? `Authorized by ${project.bop_authorized_by}`
                  : "Requires Engineering BOP Authorization"
              }
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                BOP: {project?.bop_status === "AUTHORIZED" ? "AUTHORIZED" : "PENDING"}
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowBopEditorModal(true)}
              leftIcon={<GitFork className="w-3.5 h-3.5 text-stone-600 dark:text-stone-300" />}
            >
              View BOP Route &amp; Stations
            </Button>
            {activeWotsList.length > 0 && (
              <span className="h-9 px-3 border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-stone-700 dark:text-stone-300 rounded-xl font-mono font-bold text-xs inline-flex items-center gap-1.5 tabular-nums">
                <Boxes className="w-3.5 h-3.5 text-stone-500" />
                <span>{activeWotsList.length} WOT Lots</span>
              </span>
            )}
          </div>
        </div>

        {/* Global Project Parameters Grid (3 Cards) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Parameter 1: Production Start Date */}
          <div className="p-4 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 space-y-1.5">
            <label className="text-xs font-semibold text-stone-700 dark:text-stone-300 flex items-center justify-between">
              <span>Start Date</span>
              <Calendar className="w-3.5 h-3.5 text-stone-400" />
            </label>
            <Input
              type="date"
              disabled={isInputsDisabled}
              value={startDate}
              onChange={(e) => {
                if (isInputsDisabled) return;
                setStartDate(e.target.value);
              }}
              className={cn(
                "font-mono font-bold text-xs",
                isInputsDisabled && "opacity-65 cursor-not-allowed"
              )}
            />
            <div className="text-[11px] text-stone-500 font-mono tabular-nums flex items-center justify-between">
              <span>
                NTP Deadline: <strong className="text-stone-900 dark:text-stone-100">{scheduleInsight.ntpDeadlineDate}</strong>
              </span>
              <Lock className="w-3 h-3 text-stone-400" />
            </div>
          </div>

          {/* Parameter 2: Smart WOT Sub-Lot Size */}
          <div className="p-4 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 space-y-2">
            <label className="text-xs font-semibold text-stone-700 dark:text-stone-300 flex items-center justify-between">
              <span>WOT Sub-Lot Size (Units / WOT)</span>
              <Boxes className="w-3.5 h-3.5 text-stone-400" />
            </label>
            <div className="flex items-center gap-2">
              <div className="w-20 shrink-0">
                <Input
                  type="number"
                  min={1}
                  max={Math.max(1, Number(project?.qty) || 1000)}
                  disabled={isInputsDisabled}
                  value={lotSize}
                  onChange={(e) => {
                    if (isInputsDisabled) return;
                    setLotSize(Math.max(1, parseInt(e.target.value, 10) || 1));
                  }}
                  className={cn(
                    "font-mono font-bold text-xs tabular-nums",
                    isInputsDisabled && "opacity-65 cursor-not-allowed"
                  )}
                />
              </div>
              <input
                type="range"
                min={1}
                max={Math.max(1, Number(project?.qty) || 100)}
                disabled={isInputsDisabled}
                value={Math.min(lotSize, Math.max(1, Number(project?.qty) || 100))}
                onChange={(e) => {
                  if (isInputsDisabled) return;
                  setLotSize(Math.max(1, parseInt(e.target.value, 10) || 1));
                }}
                className={cn(
                  "flex-1 accent-stone-900 dark:accent-stone-200",
                  isInputsDisabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                )}
              />
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={isInputsDisabled}
                onClick={() => {
                  if (isInputsDisabled) return;
                  setLotSize(scheduleInsight.recommendedLotSize);
                }}
                className="font-mono text-[11px] bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800"
              >
                Opt: {scheduleInsight.recommendedLotSize}
              </Button>
            </div>
            <div className="text-[11px] text-stone-500 font-mono tabular-nums flex items-center justify-between">
              <span>
                <strong className="text-stone-900 dark:text-stone-100">{scheduleInsight.totalLots} WOTs</strong> ({scheduleInsight.targetQty} {project?.uom || "PCS"})
              </span>
              {scheduleInsight.pipeliningHoursSaved > 0 && (
                <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                  -{scheduleInsight.pipeliningHoursSaved}h overlap
                </span>
              )}
            </div>
          </div>

          {/* Parameter 3: Shift Hours / Day */}
          <div className="p-4 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800 space-y-1.5">
            <label className="text-xs font-semibold text-stone-700 dark:text-stone-300 flex items-center justify-between">
              <span>Daily Shift Hours</span>
              <Clock className="w-3.5 h-3.5 text-stone-400" />
            </label>
            <Select
              disabled={isInputsDisabled}
              value={String(shiftHours)}
              onChange={(e) => {
                if (isInputsDisabled) return;
                setShiftHours(Number(e.target.value) || 8);
              }}
              className={cn(
                "font-mono font-bold",
                isInputsDisabled && "opacity-65 cursor-not-allowed"
              )}
            >
              <option value={8}>8 Hours / Day (1 Shift)</option>
              <option value={10}>10 Hours / Day (+2h OT)</option>
              <option value={12}>12 Hours / Day (+4h OT)</option>
              <option value={16}>16 Hours / Day (2 Shifts)</option>
              <option value={24}>24 Hours / Day (3 Shifts)</option>
            </Select>
            <div className="text-[11px] text-stone-500 font-mono tabular-nums flex items-center justify-between">
              <span>
                Capacity: <strong className="text-stone-800 dark:text-stone-200">{shiftHours}h/day</strong>
              </span>
              {shiftHours < 12 && !isInputsDisabled && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setShiftHours((prev) => Math.min(24, prev + 2))}
                  className="h-6 px-1.5 text-[11px]"
                >
                  +2h Overtime
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Concise Material Wave Readiness Strip */}
        {procSyncStatus && (
          <div
            className={cn(
              "px-4 py-3 rounded-xl border transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3",
              materialReadinessTelemetry?.isArrivalLate
                ? "bg-amber-50/70 border-amber-300"
                : procSyncStatus.has_active_plan
                  ? "bg-emerald-50/40 border-emerald-200"
                  : "bg-stone-50 border-stone-200"
            )}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
              <span className="font-bold text-stone-900">
                Material Readiness
              </span>
              <span aria-hidden="true" className="text-stone-300">|</span>
              {procSyncStatus.has_active_plan ? (
                <span className="font-mono font-semibold text-stone-900">
                  {procSyncStatus.plan_code} ({procSyncStatus.total_waves} Waves)
                </span>
              ) : procSyncStatus.pending_pr_items_count > 0 ? (
                <span className="font-mono font-semibold text-amber-800">
                  {procSyncStatus.pending_pr_items_count} PR items pending wave plan
                </span>
              ) : (
                <span className="font-mono text-stone-500">
                  All BOM/PR materials fulfilled
                </span>
              )}

              {procSyncStatus.wave1 && (
                <>
                  <span aria-hidden="true" className="text-stone-300">|</span>
                  <span className="font-mono tabular-nums text-stone-600">
                    Wave 1 GRN:{" "}
                    <strong
                      className={
                        materialReadinessTelemetry?.isArrivalLate
                          ? "text-amber-900"
                          : "text-emerald-800"
                      }
                    >
                      {procSyncStatus.wave1.target_arrival_date}
                    </strong>
                  </span>
                </>
              )}

              {materialReadinessTelemetry?.isWave1GrnReceived ? (
                <span className="inline-flex items-center gap-1 font-mono font-bold text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  Wave 1 Received
                </span>
              ) : materialReadinessTelemetry?.isArrivalLate ? (
                <span className="inline-flex items-center gap-1 font-mono font-bold text-amber-800">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  +{materialReadinessTelemetry.delayDays}d After Start Date
                </span>
              ) : procSyncStatus.has_active_plan ? (
                <span className="inline-flex items-center gap-1 font-mono font-bold text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  On Schedule
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isInputsDisabled &&
                materialReadinessTelemetry?.isArrivalLate &&
                materialReadinessTelemetry.effectiveArrivalDate && (
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={handleSyncStartDateToWave1}
                    className="h-8 px-3 bg-amber-600 hover:bg-amber-700 text-white border-amber-700 font-bold text-xs whitespace-nowrap shrink-0"
                  >
                    <Calendar className="w-3.5 h-3.5 mr-1.5" />
                    Sync Start Date ({materialReadinessTelemetry.effectiveArrivalDate})
                  </Button>
                )}

              {procSyncStatus.has_active_plan &&
                materialReadinessTelemetry?.isHorizonDrifted && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    isLoading={isSyncingProcDates}
                    onClick={handleReSyncWaveTimeline}
                    className="h-8 px-3 border-stone-300 bg-white hover:bg-stone-50 text-stone-800 font-semibold text-xs whitespace-nowrap shrink-0"
                    title="Re-anchor Procurement Plan wave dates to match current Setup & Master Start/End dates"
                  >
                    <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                    Re-Sync Wave Dates
                  </Button>
                )}
            </div>
          </div>
        )}

        {/* IPQC Workload & Bottleneck Alert Strip */}
        {scheduleInsight.ipqcGatesCount > 0 && (
          <div
            className={cn(
              "px-4 py-3 rounded-xl border transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3",
              scheduleInsight.isIpqcBottleneckAlert
                ? "bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800"
                : "bg-stone-50 dark:bg-stone-800/40 border-stone-200 dark:border-stone-700"
            )}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
              <span className="inline-flex items-center gap-1.5 font-bold text-stone-900 dark:text-stone-100">
                <ShieldCheck className="w-3.5 h-3.5 text-stone-700 dark:text-stone-300 shrink-0" />
                IPQC Inspection Load &amp; Hold Gate
              </span>
              <span aria-hidden="true" className="text-stone-300 dark:text-stone-700">|</span>
              <span className="font-mono text-stone-700 dark:text-stone-300">
                <strong>{scheduleInsight.ipqcGatesCount}</strong> Gate(s) ·{" "}
                <strong>{scheduleInsight.totalIpqcParamsCount}</strong> Parameter(s)
              </span>
              <span aria-hidden="true" className="text-stone-300 dark:text-stone-700">|</span>
              <span className="font-mono tabular-nums text-stone-700 dark:text-stone-300">
                Per WOT: <strong className="text-stone-900 dark:text-stone-100">{scheduleInsight.singleWotIpqcHours}h</strong>{" "}
                ({scheduleInsight.ipqcCriticalSharePct}% of CPM)
              </span>
              <span aria-hidden="true" className="text-stone-300 dark:text-stone-700">|</span>
              <span className="font-mono tabular-nums text-stone-700 dark:text-stone-300">
                Order QC Total: <strong>{scheduleInsight.totalOrderIpqcHours}h</strong>
              </span>
              {scheduleInsight.bottleneckIpqcStep && (
                <>
                  <span aria-hidden="true" className="text-stone-300 dark:text-stone-700">|</span>
                  <span className="font-mono text-stone-600 dark:text-stone-400">
                    Peak Gate:{" "}
                    <strong className="text-stone-900 dark:text-stone-100">
                      {scheduleInsight.bottleneckIpqcStep.name} ({scheduleInsight.bottleneckIpqcStep.cycleTimeMins}m/pc)
                    </strong>
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {scheduleInsight.isIpqcBottleneckAlert ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-[11px] font-mono font-bold">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  QC Bottleneck Alert ({scheduleInsight.ipqcCriticalSharePct}% CPM)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-mono font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  Balanced QC Load
                </span>
              )}
            </div>
          </div>
        )}

        {/* Per-Process Route Parameter Table — Zero Horizontal Scroll */}
        <ProcessRouteConfigTable
          projectId={projectId}
          processConfigs={processConfigs}
          stationClusters={stationClusters}
          stations={stations}
          activeMachines={activeMachines}
          scheduleInsight={scheduleInsight}
          interStationBufferMins={interStationBufferMins}
          setShowBopEditorModal={setShowBopEditorModal}
          handleUpdateConfig={handleUpdateConfig}
          handleUpdateQcParamCycleTime={handleUpdateQcParamCycleTime}
          handleAddMachineToProcess={handleAddMachineToProcess}
          handleRemoveMachineFromProcess={handleRemoveMachineFromProcess}
          isLocked={isInputsDisabled}
        />
      </div>

      {/* SECTION 2: CROSS-PROJECT SCHEDULE & RESOURCE CONTENTION MATRIX */}
      <ConcurrentScheduleMatrix
        concurrentProjects={concurrentProjects}
        conflictingProjects={scheduleInsight.conflictingProjects}
        startDate={startDate}
        isLoadingSchedule={isLoadingSchedule}
        onRefreshSchedule={fetchScheduleAndWma}
      />

      {/* SECTION 3: PIPELINED WOT SCHEDULE SUMMARY & COMMIT PLAN */}
      <div
        className={cn(
          "rounded-2xl border p-6 transition-all space-y-4",
          scheduleInsight.isDelayed
            ? "bg-rose-50/50 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800"
            : "bg-white dark:bg-stone-900 border-stone-900 dark:border-stone-700"
        )}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 flex-1">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400 flex-wrap">
              <Activity className="w-4 h-4 text-stone-800 dark:text-stone-200" />
              <span>Schedule Feasibility &amp; Takt Diagnostics</span>
              <span>·</span>
              <span
                className={cn(
                  "font-mono tabular-nums",
                  scheduleInsight.isDelayed
                    ? "text-rose-700 dark:text-rose-400"
                    : "text-emerald-700 dark:text-emerald-400"
                )}
              >
                {scheduleInsight.isDelayed
                  ? `DELAYED (${Math.abs(scheduleInsight.varianceDays)} WORKING DAYS LATE)`
                  : `ON TRACK (+${scheduleInsight.varianceDays} WORKING DAYS BUFFER)`}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-1">
              <div>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 block">
                  Single-WOT Critical Path
                </span>
                <span className="text-base font-bold font-mono tabular-nums text-stone-900 dark:text-stone-100">
                  {scheduleInsight.singleWotCriticalHours}h / WOT
                </span>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 block font-mono tabular-nums">
                  {scheduleInsight.totalLots} WOTs × {lotSize} {project?.uom || "UNIT"}
                </span>
              </div>

              <div>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 block">
                  Estimated Completion
                </span>
                <span
                  className={cn(
                    "text-base font-bold font-mono tabular-nums",
                    scheduleInsight.isDelayed
                      ? "text-rose-700 dark:text-rose-400"
                      : "text-emerald-700 dark:text-emerald-400"
                  )}
                >
                  {scheduleInsight.estimatedFinishDate}
                </span>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 block font-mono tabular-nums">
                  {scheduleInsight.totalEstimatedDays} working days ({scheduleInsight.totalEstimatedHours}h)
                </span>
              </div>

              <div>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 block">
                  NTP Deadline
                </span>
                <span className="text-base font-bold font-mono tabular-nums text-stone-900 dark:text-stone-100">
                  {scheduleInsight.ntpDeadlineDate}
                </span>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 block font-mono tabular-nums">
                  Overlap Saved: -{scheduleInsight.pipeliningHoursSaved}h
                </span>
              </div>

              <div>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 block">
                  Working Day Variance
                </span>
                <span
                  className={cn(
                    "text-base font-bold font-mono tabular-nums",
                    scheduleInsight.isDelayed
                      ? "text-rose-700 dark:text-rose-400"
                      : "text-emerald-700 dark:text-emerald-400"
                  )}
                >
                  {scheduleInsight.isDelayed
                    ? `${scheduleInsight.varianceDays} Days`
                    : `+${scheduleInsight.varianceDays} Days`}
                </span>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 block font-mono tabular-nums">
                  FF: {factoryFactor}% · Shift: {shiftHours}h/d
                </span>
              </div>
            </div>

            {/* PPIC Takt Time vs Bottleneck Cycle Time Diagnostics */}
            <div className="rounded-xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400 block">
                  PPIC Takt Time
                </span>
                <span className="text-sm font-bold font-mono tabular-nums text-stone-900 dark:text-stone-100">
                  {scheduleInsight.taktSummary.taktTimeMinutes !== null
                    ? `${scheduleInsight.taktSummary.taktTimeMinutes}m / pc`
                    : "Window Elapsed"}
                </span>
                <span className="text-[10px] font-mono tabular-nums text-stone-500 dark:text-stone-400 block">
                  {scheduleInsight.taktSummary.workingDaysInWindow} work days ·{" "}
                  {scheduleInsight.taktSummary.netAvailableShiftMinutes.toLocaleString()}m net
                </span>
              </div>

              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400 block">
                  Bottleneck Eff. CT
                </span>
                <span
                  className={cn(
                    "text-sm font-bold font-mono tabular-nums",
                    scheduleInsight.taktSummary.taktStatus === "CAPACITY_DEFICIT"
                      ? "text-rose-700 dark:text-rose-400"
                      : scheduleInsight.taktSummary.taktStatus === "TIGHT"
                      ? "text-amber-700 dark:text-amber-400"
                      : "text-stone-900 dark:text-stone-100"
                  )}
                >
                  {scheduleInsight.taktSummary.bottleneckEffectiveCtMinutes}m / pc
                </span>
                <span className="text-[10px] font-mono text-stone-500 dark:text-stone-400 block truncate">
                  {scheduleInsight.taktSummary.bottleneckProcessName ||
                    scheduleInsight.taktSummary.bottleneckStationName ||
                    "Routing Bottleneck"}
                </span>
              </div>

              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400 block">
                  Takt Utilization
                </span>
                <span
                  className={cn(
                    "text-sm font-bold font-mono tabular-nums",
                    scheduleInsight.taktSummary.taktStatus === "CAPACITY_DEFICIT"
                      ? "text-rose-700 dark:text-rose-400"
                      : scheduleInsight.taktSummary.taktStatus === "TIGHT"
                      ? "text-amber-700 dark:text-amber-400"
                      : "text-emerald-700 dark:text-emerald-400"
                  )}
                >
                  {scheduleInsight.taktSummary.taktUtilizationPct}% ·{" "}
                  {scheduleInsight.taktSummary.taktStatus === "CAPACITY_DEFICIT"
                    ? "DEFICIT"
                    : scheduleInsight.taktSummary.taktStatus === "TIGHT"
                    ? "TIGHT"
                    : "OPTIMAL"}
                </span>
                <span className="text-[10px] font-mono tabular-nums text-stone-500 dark:text-stone-400 block">
                  {scheduleInsight.taktSummary.taktMarginMinutes !== null
                    ? scheduleInsight.taktSummary.taktMarginMinutes >= 0
                      ? `+${scheduleInsight.taktSummary.taktMarginMinutes}m headroom`
                      : `${scheduleInsight.taktSummary.taktMarginMinutes}m deficit/pc`
                    : "Adjust start/deadline"}
                </span>
              </div>

              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400 block">
                  Daily Pace vs Line Cap
                </span>
                <span className="text-sm font-bold font-mono tabular-nums text-stone-900 dark:text-stone-100">
                  {scheduleInsight.taktSummary.requiredDailyOutputUnits} req /{" "}
                  {scheduleInsight.taktSummary.lineCapacityUnitsPerDay} cap u/d
                </span>
                <span className="text-[10px] font-mono tabular-nums text-stone-500 dark:text-stone-400 block">
                  Min Shift Req: {scheduleInsight.taktSummary.minRequiredShiftHoursPerDay}h/d
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2.5 shrink-0">
            {isPcoEditMode ? (
              <Button
                type="button"
                onClick={() => {
                  setPcoModalError(null);
                  setShowPcoModal(true);
                }}
                disabled={isCommitting || pcoChangesDiff.length === 0}
                className="h-11 px-6 bg-amber-700 hover:bg-amber-800 text-white rounded-xl font-bold text-xs whitespace-nowrap shrink-0 flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Authorize &amp; Commit PCO ({pcoChangesDiff.length})</span>
              </Button>
            ) : isMasterLocked ? (
              isSpvUp ? (
                <Button
                  type="button"
                  onClick={handleEnterPcoDraftMode}
                  className="h-11 px-6 bg-stone-900 hover:bg-stone-800 text-white rounded-xl font-bold text-xs whitespace-nowrap shrink-0 flex items-center justify-center gap-2 shadow-sm"
                >
                  <Unlock className="w-4 h-4" />
                  <span>Request Planning Change (PCO)</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled
                  title="Setup & Master is locked. Only Supervisor (SPV) or above can initiate a PCO."
                  className="h-11 px-6 bg-stone-200 text-stone-600 rounded-xl font-bold text-xs whitespace-nowrap shrink-0 flex items-center justify-center gap-2 cursor-not-allowed"
                >
                  <Lock className="w-4 h-4" />
                  <span>Locked · Rev {masterRevision} (SPV Up PCO Only)</span>
                </Button>
              )
            ) : isPendingApproval ? (
              isSpvUp ? (
                <Button
                  type="button"
                  onClick={() => setShowAuthorizeModal(true)}
                  disabled={isCommitting}
                  className="h-11 px-6 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs whitespace-nowrap shrink-0 flex items-center justify-center gap-2 shadow-sm"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Authorize &amp; Lock Plan (Rev 1)</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled
                  className="h-11 px-6 bg-amber-100 text-amber-800 border border-amber-300 rounded-xl font-bold text-xs whitespace-nowrap shrink-0 flex items-center justify-center gap-2 cursor-not-allowed"
                >
                  <Clock className="w-4 h-4" />
                  <span>Pending SPV Up Authorization</span>
                </Button>
              )
            ) : (
              <Button
                onClick={handleSubmitForAuthorization}
                lockKey={`submit-plan-${projectId}`}
                disabled={isCommitting || processConfigs.length === 0 || project?.bop_status !== "AUTHORIZED"}
                title={project?.bop_status !== "AUTHORIZED" ? "BOP requires Engineering authorization" : ""}
                className="h-11 px-6 bg-stone-900 hover:bg-stone-800 text-white rounded-xl font-bold text-xs whitespace-nowrap shrink-0 flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Send className="w-4 h-4" />
                <span>
                  {isCommitting
                    ? "Submitting Plan..."
                    : project?.bop_status !== "AUTHORIZED"
                    ? "Awaiting BOP Authorization"
                    : isRevisionStatus
                    ? "Resubmit Plan for Authorization"
                    : "Submit Plan for Authorization"}
                </span>
              </Button>
            )}

            <Button
              type="button"
              variant="outline"
              onClick={() => setShowPreviewPlanModal(true)}
              disabled={processConfigs.length === 0}
              className="h-10 px-5 border-stone-300 bg-white hover:bg-stone-50 text-stone-900 rounded-xl font-bold text-xs whitespace-nowrap shrink-0 flex items-center justify-center gap-2 shadow-2xs"
            >
              <Activity className="w-3.5 h-3.5 text-stone-700" />
              <span>Preview Plan</span>
            </Button>
          </div>
        </div>

        {(scheduleInsight.isDelayed || scheduleInsight.taktSummary.taktStatus !== "OPTIMAL") && (
          <div
            className={cn(
              "p-3.5 rounded-xl bg-white dark:bg-stone-900 border flex flex-col sm:flex-row sm:items-center justify-between gap-3",
              scheduleInsight.isDelayed || scheduleInsight.taktSummary.taktStatus === "CAPACITY_DEFICIT"
                ? "border-rose-200 dark:border-rose-800"
                : "border-amber-200 dark:border-amber-800"
            )}
          >
            <div className="flex items-start sm:items-center gap-2 text-xs text-stone-900 dark:text-stone-100">
              <AlertTriangle
                className={cn(
                  "w-4 h-4 shrink-0 mt-0.5 sm:mt-0",
                  scheduleInsight.isDelayed || scheduleInsight.taktSummary.taktStatus === "CAPACITY_DEFICIT"
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-amber-600 dark:text-amber-400"
                )}
              />
              <div className="space-y-0.5">
                {scheduleInsight.isDelayed && (
                  <div>
                    Schedule exceeds NTP deadline by{" "}
                    <strong className="font-mono tabular-nums text-rose-700 dark:text-rose-400">
                      {Math.abs(scheduleInsight.varianceDays)} working day(s)
                    </strong>
                    .
                  </div>
                )}
                <div className="text-stone-600 dark:text-stone-300">
                  <strong className="font-mono">
                    Takt Advisory ({scheduleInsight.taktSummary.taktUtilizationPct}% util):
                  </strong>{" "}
                  {scheduleInsight.taktSummary.recommendedMitigation}
                </div>
              </div>
            </div>
            {!isInputsDisabled && (
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {lotSize > scheduleInsight.recommendedLotSize && scheduleInsight.isDelayed && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setLotSize(scheduleInsight.recommendedLotSize)}
                    className="h-8 px-3 border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 text-rose-900 dark:text-rose-200 text-xs font-bold"
                  >
                    <Sliders className="w-3.5 h-3.5 mr-1.5" />
                    Set Lot Size to {scheduleInsight.recommendedLotSize}
                  </Button>
                )}
                {scheduleInsight.taktSummary.minRequiredShiftHoursPerDay > shiftHours &&
                  scheduleInsight.taktSummary.minRequiredShiftHoursPerDay <= 24 && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        setShiftHours(
                          Math.min(24, Math.ceil(scheduleInsight.taktSummary.minRequiredShiftHoursPerDay))
                        )
                      }
                      className="h-8 px-3 bg-stone-900 dark:bg-stone-100 hover:bg-stone-800 dark:hover:bg-stone-200 text-white dark:text-stone-900 text-xs font-bold"
                    >
                      <Zap className="w-3.5 h-3.5 mr-1.5" />
                      Match Takt ({Math.min(24, Math.ceil(scheduleInsight.taktSummary.minRequiredShiftHoursPerDay))}h/d)
                    </Button>
                  )}
                {shiftHours < 16 &&
                  scheduleInsight.taktSummary.minRequiredShiftHoursPerDay <= shiftHours && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setShiftHours((prev) => Math.min(24, prev + 4))}
                      className="h-8 px-3 bg-stone-900 dark:bg-stone-100 hover:bg-stone-800 dark:hover:bg-stone-200 text-white dark:text-stone-900 text-xs font-bold"
                    >
                      <Zap className="w-3.5 h-3.5 mr-1.5" />
                      +4h Overtime ({Math.min(24, shiftHours + 4)}h/day)
                    </Button>
                  )}
              </div>
            )}
          </div>
        )}
      </div>
      {/* FINITE-CAPACITY SCHEDULER V2 (WIB + RESOURCE RESERVATIONS + REPLAN) */}
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 dark:border-stone-800 pb-3">
          <div>
            <h3 className="text-xs font-bold text-stone-900 dark:text-stone-100 uppercase tracking-wider flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-stone-700 dark:text-stone-300" />
              <span>Finite-Capacity Scheduler V2 (Asia/Jakarta WIB &amp; Full WOT Tail)</span>
            </h3>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
              Discrete-event machine &amp; station scheduling across WOT + tail lots with NDP downtime &amp; open PO feedback.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleSimulateScheduleV2}
              isLoading={isSimulatingV2}
              data-testid="scheduler_v2_simulate_button"
            >
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              Simulate V2
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={handleCommitScheduleV2}
              isLoading={isCommittingV2}
              disabled={!scheduleV2}
              data-testid="scheduler_v2_commit_button"
            >
              <ShieldCheck className="w-3.5 h-3.5 mr-1.5" />
              Commit V2
            </Button>
          </div>
        </div>

        {scheduleConflictV2 && (
          <div
            data-testid="frozen_commitment_conflict_banner"
            className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 space-y-2.5 text-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold text-rose-900 dark:text-rose-200 flex items-center gap-2 flex-wrap">
                    <span>{scheduleConflictV2.lockWindowHours}-Hour Schedule Lock Conflict</span>
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-900/60 border border-rose-300 text-[10px] font-mono">
                      FROZEN_COMMITMENT_CONFLICT
                    </span>
                  </div>
                  <p className="text-rose-800 dark:text-rose-300">
                    {scheduleConflictV2.message}
                  </p>
                  <p className="text-[11px] text-rose-700 dark:text-rose-400">
                    Changes inside the {scheduleConflictV2.lockWindowHours}h locked horizon cannot shift committed machine reservations silently. Issue an <strong>Urgent OWO (1–3 days)</strong> in the panel below or re-align dates outside the frozen window.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setScheduleConflictV2(null)}
                className="text-[11px] font-semibold text-rose-700 hover:text-rose-900 underline shrink-0"
              >
                Dismiss
              </button>
            </div>

            {scheduleConflictV2.conflicts.length > 0 && (
              <div className="overflow-x-auto border border-rose-200 dark:border-rose-800/80 rounded-lg bg-white dark:bg-stone-900">
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="bg-rose-100/60 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left font-sans font-bold">WOT / Op</th>
                      <th className="px-2.5 py-1.5 text-left font-sans font-bold">Resource</th>
                      <th className="px-2.5 py-1.5 text-left font-sans font-bold">Locked Window (WIB)</th>
                      <th className="px-2.5 py-1.5 text-left font-sans font-bold">Proposed Shift</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rose-100 dark:divide-rose-900/50">
                    {scheduleConflictV2.conflicts.slice(0, 6).map((c, idx) => (
                      <tr key={`${c.reservation_id}-${idx}`}>
                        <td className="px-2.5 py-1.5 font-semibold text-stone-900 dark:text-stone-100">
                          {c.wot_number || c.bop_id || c.reservation_id}
                        </td>
                        <td className="px-2.5 py-1.5 text-stone-700 dark:text-stone-300">
                          {c.resource_id || "—"}
                        </td>
                        <td className="px-2.5 py-1.5 text-rose-800 dark:text-rose-300">
                          {c.locked_start_wib || "?"} → {c.locked_end_wib || "?"}
                        </td>
                        <td className="px-2.5 py-1.5 text-stone-600 dark:text-stone-400">
                          {c.proposed_start_wib ? `${c.proposed_start_wib} → ${c.proposed_end_wib || "?"}` : "Dropped / Rescheduled"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {scheduleV2 ? (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono tabular-nums">
            <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800">
              <div className="text-[10px] uppercase text-stone-500 font-sans font-bold">Planned Window (WIB)</div>
              <div className="font-bold text-stone-900 dark:text-stone-100 mt-1">
                {scheduleV2.planned_start_date} → {scheduleV2.planned_end_date}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800">
              <div className="text-[10px] uppercase text-stone-500 font-sans font-bold">Makespan &amp; WOTs</div>
              <div className="font-bold text-stone-900 dark:text-stone-100 mt-1">
                {scheduleV2.makespan_working_hours}h · {scheduleV2.total_wots} WOT
                {Array.isArray(scheduleV2.wots) && scheduleV2.wots.some((w: any) => w.isTail || w.is_tail) ? " (+Tail)" : ""}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800">
              <div className="text-[10px] uppercase text-stone-500 font-sans font-bold">Contention / NDP</div>
              <div className="font-bold text-stone-900 dark:text-stone-100 mt-1">
                {scheduleV2.machine_contentions_avoided ?? 0} queued · {scheduleV2.downtime_shifts_applied ?? 0} NDP shift
              </div>
            </div>
            <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800">
              <div className="text-[10px] uppercase text-stone-500 font-sans font-bold">Material Replan</div>
              <div className={cn("font-bold mt-1", scheduleV2.has_material_delays ? "text-amber-700" : "text-emerald-700")}>
                {scheduleV2.replan_iterations ?? 1} iter · {scheduleV2.converged ? "Converged" : "Open"}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800">
              <div className="text-[10px] uppercase text-stone-500 font-sans font-bold">Version &amp; Lock</div>
              <div className="font-bold text-stone-900 dark:text-stone-100 mt-1">
                v{scheduleV2.version_number ?? 1} · {scheduleV2.status || "SIMULATED"}
              </div>
            </div>
          </div>
        ) : (
          <div className="text-xs text-stone-500 font-mono">
            Click &quot;Simulate V2&quot; to compute discrete-event finite-capacity timings across machines, stations, and WOT tail lots.
          </div>
        )}
      </div>

      {/* OVERTIME WORK ORDERS (OWO) & 3-LAYER CAPACITY GOVERNANCE */}
      <OvertimeWorkOrderPanel
        projectId={projectId}
        user={user}
        stations={stations}
        activeMachines={activeMachines}
      />
      </div>
      )}

      {/* MODALS: BOP VIEWER & READ-ONLY PLAN PREVIEW */}
      <SetupPlanModals
        projectId={projectId}
        project={project}
        user={user}
        startDate={startDate}
        lotSize={lotSize}
        shiftHours={shiftHours}
        factoryFactor={factoryFactor}
        interStationBufferMins={interStationBufferMins}
        processConfigs={processConfigs}
        stationClusters={stationClusters}
        stations={stations}
        activeMachines={activeMachines}
        scheduleInsight={scheduleInsight}
        showBopEditorModal={showBopEditorModal}
        setShowBopEditorModal={setShowBopEditorModal}
        showPreviewPlanModal={showPreviewPlanModal}
        setShowPreviewPlanModal={setShowPreviewPlanModal}
        onRefresh={onRefresh}
      />

      {/* MODAL: SPV UP INITIAL MASTER PLAN AUTHORIZATION */}
      <AuthorizeDocModal
        isOpen={showAuthorizeModal}
        onClose={() => setShowAuthorizeModal(false)}
        docType="Master Production Plan"
        docNumber={projectDisplayCode}
        docId={projectId}
        subtitle="AUTHORIZE, LOCK SETUP & RELEASE WOT SUB-LOTS (REV 1)"
        status={masterStatus}
        projectName={projectDisplayName}
        isSubmitting={isCommitting}
        onAuthorize={handleAuthorizePlan}
        submitLabel="Authorize & Lock Master Plan"
        approvalTitle="SPV Up Master Plan Sign-off"
        approvalDescription="Authorizing this Master Plan locks schedule, WOT lot size, shift, and machine parameters (Rev 1), reserves BOM stock, and releases WOT tickets to the Shop Floor."
      >
        <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
          <div>
            <span className="text-[11px] uppercase text-stone-500 block">Start Date</span>
            <strong className="text-stone-900 dark:text-stone-100">{startDate}</strong>
          </div>
          <div>
            <span className="text-[11px] uppercase text-stone-500 block">Est. Finish</span>
            <strong className="text-stone-900 dark:text-stone-100">{scheduleInsight.estimatedFinishDate}</strong>
          </div>
          <div>
            <span className="text-[11px] uppercase text-stone-500 block">WOT Lots</span>
            <strong className="text-stone-900 dark:text-stone-100">{scheduleInsight.totalLots} × {lotSize} pcs</strong>
          </div>
          <div>
            <span className="text-[11px] uppercase text-stone-500 block">Shift / FF</span>
            <strong className="text-stone-900 dark:text-stone-100">{shiftHours}h/d · {factoryFactor}%</strong>
          </div>
        </div>
      </AuthorizeDocModal>

      {/* MODAL: SPV UP RETURN FOR REVISION */}
      <ReviseDocModal
        isOpen={showReviseModal}
        onClose={() => setShowReviseModal(false)}
        docType="Master Production Plan"
        docNumber={projectDisplayCode}
        subtitle="RETURN MASTER PLAN TO PLANNER FOR REVISION"
        status={masterStatus}
        projectName={projectDisplayName}
        isSubmitting={isCommitting}
        onRevise={handleRevisePlan}
      />

      {/* MODAL: SPV UP PLANNING CHANGE ORDER (PCO) */}
      <PlanningChangeOrderModal
        isOpen={showPcoModal}
        onClose={() => {
          setShowPcoModal(false);
          setPcoModalError(null);
        }}
        projectCode={projectDisplayCode}
        projectName={projectDisplayName}
        currentRevision={masterRevision}
        changesDiff={pcoChangesDiff}
        protectedWotsCount={protectedWotsCount}
        unstartedWotsCount={unstartedWotsCount}
        hasActiveProcPlan={Boolean(procSyncStatus?.has_active_plan)}
        procPlanCode={procSyncStatus?.plan_code || null}
        isSubmitting={isCommitting}
        errorMessage={pcoModalError}
        onSubmitPco={handleCommitPco}
      />
    </div>
  );
};

