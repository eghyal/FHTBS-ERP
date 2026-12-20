import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ProductionShopFloor } from "@/features/production/pages/hub/ShopFloorPage";
import { useInterval } from "@/hooks/useInterval";
import { acquireAppSocket, releaseAppSocket } from "@/utils/appSocket";
import { useProductionHubStore } from "@/stores/productionHubStore";
import {
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  PackageCheck,
  RefreshCw,
  Lock,
  Unlock,
  Factory,
  ShieldCheck,
  Award,
  FileCheck2,
} from "lucide-react";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { Button } from "@/shared/ui/Button";
import { Modal } from "@/shared/ui/Modal";
import { Input } from "@/shared/ui/Input";
import { ConfirmModal } from "@/shared/components/ConfirmModal";
import { NdpPreviewModal } from "@/features/production/components/NdpPreviewModal";
import { TravelTagModal } from "@/features/production/components/TravelTagModal";
import { BopRoutingPreviewModal } from "@/features/production/components/BopPreviewModal";
import { FgrPreviewModal } from "@/features/production/components/FgrPreviewModal";
import { ExecutionSummaryModal } from "@/features/production/components/ProductionHubModals";
import { Loader } from "@/shared/components/Loader";
import { cn } from "@/utils/format";
import {
  isBopQcGateStep,
  parseLegacyQcCriteriaToParameters,
  calculateQcGateCycleTime,
} from "@/features/production/components/bopTypes";
import { isNonMfgProject } from "@/utils/projectHelpers";

export default function ShopFloorProjectDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();

  const {
    factoryFactor,
    setFactoryFactor,
    isLoading,
    setIsLoading,
    stations,
    setStations,
    setCustomLotSize,
    project,
    setProject,
    spkData,
    setSpkData,
    bom,
    setBom,
    lots,
    setLots,
    setMachines,
    activeNdps,
    setActiveNdps,
    itemsCatalog,
    setItemsCatalog,
    setStationTimers,
    selectedBop,
    setSelectedBop,
    showFgrModal,
    setShowFgrModal,
    fgrData,
    setFgrData,
    isFinishing,
    setIsFinishing,
    confirmModal,
    setConfirmModal,
    selectedTagForView,
    setSelectedTagForView,
    selectedNdpForView,
    setSelectedNdpForView,
    bopData: bopSteps,
    setBopData: setBopSteps,
  } = useProductionHubStore();

  const [executionSummaryModal, setExecutionSummaryModal] = useState<any | null>(null);
  const [fgrList, setFgrList] = useState<any[]>([]);
  const [fgrTotals, setFgrTotals] = useState<{
    total_fgr_qty: number;
    target_project_qty: number;
    remaining_fg_qty: number;
  }>({ total_fgr_qty: 0, target_project_qty: 0, remaining_fg_qty: 0 });
  const [showFinishFgrModal, setShowFinishFgrModal] = useState(false);
  const [fgrMode, setFgrMode] = useState<"PARTIAL" | "FINAL">("FINAL");
  const [selectedFgrWotIds, setSelectedFgrWotIds] = useState<string[]>([]);
  const [partialFgrQty, setPartialFgrQty] = useState<string>("");
  const [fgrAuthPin, setFgrAuthPin] = useState<string>("");
  const [fgrNotes, setFgrNotes] = useState<string>("Completed via Shop Floor Execution");
  const [fgrOverrideRequired, setFgrOverrideRequired] = useState<string | null>(null);
  const [fgrOverrideReason, setFgrOverrideReason] = useState<string>("");
  const fetchDataTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isIncrementingRef = useRef<boolean>(false);

  const safeBopSteps = useMemo(() => (Array.isArray(bopSteps) ? bopSteps : []), [bopSteps]);
  const safeStations = useMemo(() => (Array.isArray(stations) ? stations : []), [stations]);
  const safeNdps = useMemo(() => (Array.isArray(activeNdps) ? activeNdps : []), [activeNdps]);
  const safeLots = useMemo(() => (Array.isArray(lots) ? lots : []), [lots]);

  const processSteps = useMemo(() => {
    return safeBopSteps
      .filter((s: any) => {
        if (!s) return false;
        const nodeType = String(s.node_type || "").toUpperCase();
        if (nodeType === "START" || nodeType === "END") return false;
        if (nodeType === "PRODUCT" && !isBopQcGateStep(s)) return false;
        const name = s.process_name || s.step_name || s.name || s.task_name;
        return Boolean(name && String(name).trim() !== "");
      })
      .map((s: any, idx: number) => {
        const isQcGate = isBopQcGateStep(s);
        let parsedQcParams = parseLegacyQcCriteriaToParameters(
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
        const computedCt = isQcGate
          ? calculateQcGateCycleTime(parsedQcParams, s.cycle_time_minutes)
          : s.cycle_time_minutes ||
            (s.cycle_time_seconds ? Math.round(s.cycle_time_seconds / 60) : 0) ||
            Math.round((Number(s.standard_hours) || 1) * 60) ||
            60;

        return {
          ...s,
          id: s.id || `bop_${idx}`,
          process_name: s.process_name || s.step_name || s.name || s.task_name || `Process ${idx + 1}`,
          step_sequence: s.step_sequence ?? idx + 1,
          cycle_time_minutes: computedCt,
          standard_hours:
            s.standard_hours || Number((computedCt / 60).toFixed(2)) || 1.0,
          node_type: s.node_type || "PROCESS",
          is_qc_gate: isQcGate,
          qc_parameters: parsedQcParams,
        };
      });
  }, [safeBopSteps]);

  const completedCount = useMemo(
    () => processSteps.filter((s: any) => s.status === "COMPLETED").length,
    [processSteps]
  );
  const allBopCompleted = processSteps.length > 0 && completedCount === processSteps.length;
  const isMasterSet = Boolean(project?.is_master_set);
  const isProjectCompleted =
    project?.status === "COMPLETED" || project?.production_status === "COMPLETED";

  const fetchProjectData = useCallback(async (silent = false) => {
    if (!id) return;
    if (!silent) setIsLoading(true);
    try {
      const safeFetch = (url: string) =>
        apiFetch(url, {}, user?.username).catch((err) => ({
          ok: false,
          data: null,
          error: err?.message,
        }));

      const [
        projRes,
        bopRes,
        bomRes,
        wotsRes,
        stationsRes,
        ndpsRes,
        itemsRes,
        spkRes,
        execSumRes,
        ffRes,
        fgrListRes,
      ] = await Promise.all([
        safeFetch(`/api/projects/${id}`),
        safeFetch(`/api/production/projects/${id}/bop`),
        safeFetch(`/api/projects/${id}/bom`),
        safeFetch(`/api/production/projects/${id}/wots`),
        safeFetch(`/api/production/projects/${id}/stations`),
        safeFetch(`/api/production/projects/${id}/ndps`),
        safeFetch(`/api/inventory`),
        safeFetch(`/api/projects/${id}/spk`),
        safeFetch(`/api/production/projects/${id}/execution-summary`),
        safeFetch(`/api/production/factory-factor-wma`),
        safeFetch(`/api/production/projects/${id}/fgr`),
      ]);

      if (projRes.ok && projRes.data) {
        const rawProjWrapper = projRes.data;
        const projData = rawProjWrapper?.project
          ? {
              ...rawProjWrapper.project,
              ntp_deadline:
                rawProjWrapper.ntp_deadline || rawProjWrapper.project.ntp_deadline,
            }
          : rawProjWrapper;
        setProject(projData);
        if (projData.lot_size) setCustomLotSize(Number(projData.lot_size));
        if (rawProjWrapper?.spk) {
          setSpkData(rawProjWrapper.spk);
        }
      }

      if (bopRes.ok && bopRes.data) {
        const rawBop = bopRes.data;
        setBopSteps(Array.isArray(rawBop) ? rawBop : rawBop?.steps || []);
      }

      if (bomRes.ok && bomRes.data) {
        const rawBom = bomRes.data;
        setBom(Array.isArray(rawBom) ? rawBom : rawBom?.bom || []);
      }

      if (wotsRes.ok && wotsRes.data) {
        const rawLots = wotsRes.data;
        setLots(Array.isArray(rawLots) ? rawLots : rawLots?.wots || []);
      }

      if (stationsRes.ok && stationsRes.data) {
        const rawSt = stationsRes.data;
        const parsedStations = Array.isArray(rawSt)
          ? rawSt
          : Array.isArray(rawSt?.stations)
          ? rawSt.stations
          : [];
        setStations(parsedStations);
      }

      if (ndpsRes.ok && ndpsRes.data) {
        const rawNdp = ndpsRes.data;
        setActiveNdps(Array.isArray(rawNdp) ? rawNdp : rawNdp?.ndps || []);
      }

      if (itemsRes.ok && itemsRes.data) {
        const rawItems = itemsRes.data;
        const catalogList = Array.isArray(rawItems) ? rawItems : rawItems?.items || [];
        setItemsCatalog(catalogList);
        const machineItems = catalogList.filter((item: any) => {
          const t = String(item.type || item.item_type || "").toUpperCase();
          const c = String(item.category || "").toUpperCase();
          return t === "MACHINE" || c.includes("MACHINE") || c.includes("EQUIPMENT");
        });
        setMachines(machineItems);
      }

      if (spkRes.ok && spkRes.data) {
        const unwrappedSpk = spkRes.data?.spk !== undefined ? spkRes.data.spk : spkRes.data;
        if (unwrappedSpk) {
          setSpkData(unwrappedSpk);
        }
      }

      if (execSumRes.ok && execSumRes.data?.fgr) {
        setFgrData(execSumRes.data.fgr);
      }

      if (fgrListRes.ok && fgrListRes.data) {
        const list = Array.isArray(fgrListRes.data.fgr_list)
          ? fgrListRes.data.fgr_list
          : fgrListRes.data.fgr
          ? [fgrListRes.data.fgr]
          : [];
        setFgrList(list);
        if (list.length > 0 && !execSumRes.data?.fgr) {
          setFgrData(list[0]);
        }
        const targetQty = Number(fgrListRes.data.target_project_qty) || 0;
        const totalInbounded = Number(fgrListRes.data.total_fgr_qty) || 0;
        const remainingQty =
          fgrListRes.data.remaining_fg_qty !== undefined
            ? Number(fgrListRes.data.remaining_fg_qty)
            : Math.max(0, targetQty - totalInbounded);
        setFgrTotals({
          total_fgr_qty: totalInbounded,
          target_project_qty: targetQty,
          remaining_fg_qty: remainingQty,
        });
      }

      if (ffRes.ok && ffRes.data?.current_wma_ff) {
        setFactoryFactor(Math.round(Number(ffRes.data.current_wma_ff)));
      }
    } catch (error) {
      console.error("Failed to fetch shop floor project data:", error);
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [id, user?.username]);

  useEffect(() => {
    const socket = acquireAppSocket();
    let pendingHiddenRefresh = false;

    const handleProductionUpdated = (data: any) => {
      if (!data?.project_id || data.project_id === id) {
        if (typeof document !== "undefined" && document.hidden) {
          pendingHiddenRefresh = true;
          return;
        }
        if (fetchDataTimeoutRef.current) clearTimeout(fetchDataTimeoutRef.current);
        fetchDataTimeoutRef.current = setTimeout(() => {
          fetchProjectData(true);
        }, 300);
      }
    };

    const handleVisibilityChange = () => {
      if (!document.hidden && pendingHiddenRefresh) {
        pendingHiddenRefresh = false;
        fetchProjectData(true);
      }
    };

    socket.off("production:updated", handleProductionUpdated);
    socket.on("production:updated", handleProductionUpdated);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      if (fetchDataTimeoutRef.current) clearTimeout(fetchDataTimeoutRef.current);
      socket.off("production:updated", handleProductionUpdated);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      releaseAppSocket();
    };
  }, [id, fetchProjectData]);

  useInterval(() => {
    if (isIncrementingRef.current) return;
    const runningStations = safeStations.filter((st: any) => {
      const stepsInStation = processSteps.filter((s: any) => s.station_id === st.id);
      const hasNdp = safeNdps.some(
        (n: any) =>
          ["ACTIVE", "OPEN"].includes(String(n.status || "").toUpperCase()) &&
          stepsInStation.some((s: any) => s.id === n.bop_id)
      );
      const isRunning = stepsInStation.some((s: any) =>
        ["RUNNING", "IN_PROGRESS"].includes(String(s.status || "").toUpperCase())
      );
      return isRunning && !hasNdp;
    });

    if (runningStations.length > 0) {
      setStationTimers((prev: Record<string, any>) => {
        const next = { ...prev };
        runningStations.forEach((st: any) => {
          next[st.id] = (next[st.id] || 0) + 1;
        });
        return next;
      });
    }
  }, 1000);

  useEffect(() => {
    fetchProjectData();
  }, [fetchProjectData]);

  const unInboundedWots = useMemo(
    () => safeLots.filter((w: any) => !w.fgr_id),
    [safeLots]
  );

  const openFinishFgrModal = useCallback(() => {
    const remaining =
      fgrTotals.remaining_fg_qty > 0
        ? fgrTotals.remaining_fg_qty
        : Math.max(1, Number(project?.qty || 1) - fgrTotals.total_fgr_qty);
    const defaultPartial = !allBopCompleted && unInboundedWots.some((w: any) => w.status === "COMPLETED");
    setFgrMode(defaultPartial ? "PARTIAL" : "FINAL");
    setSelectedFgrWotIds(
      defaultPartial
        ? unInboundedWots
            .filter((w: any) => w.status === "COMPLETED")
            .map((w: any) => String(w.id))
        : []
    );
    setPartialFgrQty(String(remaining));
    setFgrAuthPin("");
    setFgrOverrideRequired(null);
    setFgrOverrideReason("");
    setFgrNotes(
      defaultPartial
        ? "Partial Lot FGR Inbound via Shop Floor Execution"
        : "Completed via Shop Floor Execution"
    );
    setShowFinishFgrModal(true);
  }, [fgrTotals.remaining_fg_qty, fgrTotals.total_fgr_qty, project?.qty, allBopCompleted, unInboundedWots]);

  const handleFinishProject = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!id) return;
    if (!fgrAuthPin.trim()) {
      showToast("Daily Authorization PIN is required to issue FGR & inbound FG stock.", "error");
      return;
    }
    if (fgrOverrideRequired && !fgrOverrideReason.trim()) {
      showToast("Written FC/BOD override reason is required to bypass interlock.", "error");
      return;
    }

    const isPartial = fgrMode === "PARTIAL";
    const payload: Record<string, any> = {
      pin: fgrAuthPin.trim(),
      inspector_id: user?.id || "USR-PROD",
      notes: fgrNotes || (isPartial ? "Partial Lot FGR Inbound" : "Completed via Shop Floor Execution"),
      is_partial: isPartial,
    };

    if (isPartial) {
      if (selectedFgrWotIds.length > 0) {
        payload.wot_ids = selectedFgrWotIds;
      } else {
        const qtyVal = Number(partialFgrQty) || 0;
        if (qtyVal <= 0) {
          showToast("Enter a valid Partial Lot FGR quantity greater than 0.", "error");
          return;
        }
        payload.total_fg_qty = qtyVal;
      }
    }

    if (fgrOverrideRequired && fgrOverrideReason.trim()) {
      payload.fc_bod_override = true;
      payload.override_pin = fgrAuthPin.trim();
      payload.override_reason = fgrOverrideReason.trim();
    }

    setIsFinishing(true);
    try {
      const res = await apiFetch(
        `/api/production/projects/${id}/finish-and-inbound`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
        user?.username
      );
      const data = res.data || {};
      if (!res.ok) {
        if (data.requires_fc_bod_override) {
          setFgrOverrideRequired(
            res.error || data.error || "Quality/SCM interlock active. FC/BOD Override required."
          );
          showToast(res.error || data.error || "Interlock blocked FGR release", "error");
          return;
        }
        throw new Error(
          res.error || data.error || "Failed to finish project and inbound finished goods"
        );
      }

      showToast(
        data.is_partial
          ? `Partial FGR ${data.fgr_number || ""} issued (${data.qty_inbounded} units inbounded; ${data.remaining_fg_qty} remaining).`
          : "Project completed! Final FGR generated, FG inbounded, and Factory Factor calibrated.",
        "success"
      );

      if (data.fgr) {
        setFgrData(data.fgr);
      }
      setShowFinishFgrModal(false);
      setFgrAuthPin("");
      setFgrOverrideRequired(null);
      setFgrOverrideReason("");
      setExecutionSummaryModal(data);
      await fetchProjectData(true);
    } catch (err: any) {
      showToast(err.message || "Error finishing project", "error");
    } finally {
      setIsFinishing(false);
    }
  };

  const displayCode = useMemo(
    () =>
      spkData?.spk_number ||
      project?.spk_number ||
      project?.code ||
      project?.project_code ||
      id,
    [spkData?.spk_number, project?.spk_number, project?.code, project?.project_code, id]
  );

  const handleOpenFgrDocument = useCallback(() => {
    if (executionSummaryModal?.fgr) {
      setFgrData(executionSummaryModal.fgr);
    } else if (!fgrData) {
      setFgrData({
        fgr_number: executionSummaryModal?.fgr_number || `FGR-${displayCode}`,
        project_id: project?.id || id,
        project_name: project?.name,
        spk_number: displayCode,
        customer: project?.customer,
        qty_inspected: executionSummaryModal?.qty_inbounded || project?.qty || 1,
        qty_passed: executionSummaryModal?.qty_inbounded || project?.qty || 1,
        qty_rejected: 0,
        inspected_at: project?.completed_at || new Date().toISOString(),
        inspector_id: user?.id || "USR-PROD",
        notes: "Completed via Shop Floor Execution",
      });
    }
    setShowFgrModal(true);
  }, [
    executionSummaryModal,
    fgrData,
    displayCode,
    project,
    id,
    user?.id,
    setFgrData,
    setShowFgrModal,
  ]);

  if (isLoading && !project) {
    return <Loader fullScreen />;
  }

  if (project && isNonMfgProject(project)) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="bg-white border border-stone-200 rounded-2xl p-8 text-center shadow-2xs">
          <AlertTriangle className="w-12 h-12 text-amber-500 mx-auto mb-3" />
          <h2 className="text-lg font-bold text-stone-900 mb-2">
            Non-Manufacturing Project Category
          </h2>
          <p className="text-sm text-stone-600 mb-6">
            This project is registered as a non-manufacturing category (
            {project.project_category || project.type}) and does not require shop floor execution.
          </p>
          <Button onClick={() => navigate("/production")}>
            <ArrowLeft className="w-4 h-4 mr-2" /> Back to Shop Floor Execution
          </Button>
        </div>
      </div>
    );
  }

  if (project && project.bop_status !== "AUTHORIZED") {
    return (
      <div className="p-8 max-w-3xl mx-auto space-y-6">
        <div className="bg-white border border-amber-200 rounded-3xl p-8 sm:p-10 text-center shadow-sm space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto text-amber-600 shadow-2xs">
            <ShieldCheck className="w-9 h-9" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl sm:text-2xl font-black text-stone-900 tracking-tight">
              BOP Awaiting Technical Sign-off by Engineering
            </h2>
            <p className="text-sm text-stone-600 max-w-xl mx-auto leading-relaxed">
              The Bill of Process route and station flow for project {project.name || project.id} has not yet been authorized by Engineering.
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <Button variant="secondary" onClick={() => navigate("/production")}>
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to Shop Floor Execution
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (project && !isMasterSet && !isProjectCompleted && safeLots.length === 0) {
    return (
      <div className="p-8 max-w-3xl mx-auto space-y-6">
        <div className="bg-white border border-amber-200 rounded-3xl p-8 sm:p-10 text-center shadow-sm space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto text-amber-600 shadow-2xs">
            <Unlock className="w-9 h-9" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl sm:text-2xl font-black text-stone-900 tracking-tight">
              Awaiting PPIC Master Schedule Commitment
            </h2>
            <p className="text-sm text-stone-600 max-w-xl mx-auto leading-relaxed">
              Project <strong>{project.name || project.id}</strong> has not yet been committed to the Shop Floor by the PPIC department. All WOT sub-lot sizing and workstation routing must be finalized in PPIC Planning Hub first.
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <Button variant="secondary" onClick={() => navigate("/production")}>
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to Shop Floor Execution
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-16">
      <header className="bg-white border-b border-stone-200 sticky top-0 z-30 shadow-2xs">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-4 space-y-3.5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3.5 min-w-0">
              <button
                type="button"
                onClick={() => navigate("/production")}
                className="w-9 h-9 rounded-xl border border-stone-200 bg-white text-stone-600 hover:bg-stone-50 hover:text-stone-900 hover:border-stone-300 flex items-center justify-center transition-all shrink-0 cursor-pointer"
                title="Back to Shop Floor Execution"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-stone-100 text-stone-800 border border-stone-200/90">
                    {displayCode}
                  </span>
                  {project?.customer && (
                    <span className="text-[11px] font-semibold text-stone-600 bg-stone-100 border border-stone-200 px-2 py-0.5 rounded-md truncate max-w-[220px]">
                      {project.customer}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <Lock className="w-3 h-3" /> PPIC Committed
                  </span>
                  {isProjectCompleted && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-stone-100 text-stone-800 border border-stone-300">
                      <CheckCircle2 className="w-3 h-3" /> Completed &amp; Inbounded
                    </span>
                  )}
                </div>

                <h1 className="text-lg sm:text-xl font-black text-stone-900 tracking-tight truncate">
                  {project?.name || project?.project_name || spkData?.title || "Manufacturing Project"}
                </h1>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-stone-100 border border-stone-200 text-xs font-bold text-stone-800">
                <Factory className="w-3.5 h-3.5 text-emerald-600" />
                <span>Shop Floor Execution</span>
                {safeLots.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 font-mono text-[10px] border border-emerald-200 tabular-nums">
                    {safeLots.length} WOT
                  </span>
                )}
              </span>

              {!isProjectCompleted && isMasterSet && (
                <Button
                  onClick={openFinishFgrModal}
                  disabled={isFinishing}
                  className={cn(
                    "text-xs font-bold px-3.5 py-2 rounded-lg shadow-2xs",
                    allBopCompleted
                      ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                      : "bg-emerald-700 hover:bg-emerald-800 text-white"
                  )}
                >
                  <PackageCheck className="w-4 h-4 mr-1.5" />
                  {isFinishing
                    ? "Processing FGR..."
                    : fgrTotals.total_fgr_qty > 0
                    ? "Issue Next / Final FGR"
                    : "Issue FGR & Inbound"}
                </Button>
              )}

              {(isProjectCompleted || fgrData) && (
                <Button
                  onClick={handleOpenFgrDocument}
                  className="text-xs font-bold px-3.5 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white shadow-2xs"
                >
                  <FileCheck2 className="w-4 h-4 mr-1.5" />
                  View &amp; Export FGR
                </Button>
              )}

              <button
                type="button"
                onClick={() => fetchProjectData()}
                className="w-9 h-9 rounded-xl border border-stone-200 bg-white text-stone-600 hover:bg-stone-50 hover:text-stone-900 flex items-center justify-center transition-colors cursor-pointer"
                title="Refresh Shop Floor Data"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 pt-2 space-y-5">
        {(isProjectCompleted || fgrData || fgrList.length > 0) && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Award className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-black uppercase tracking-wider text-emerald-950">
                    {isProjectCompleted
                      ? "Project Finished & FGR Issued"
                      : "Partial FGR Lot(s) Inbounded"}
                  </span>
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-white text-emerald-800 border border-emerald-200 tabular-nums">
                    {fgrTotals.total_fgr_qty || fgrData?.qty_passed || project?.qty || 0} /{" "}
                    {fgrTotals.target_project_qty || project?.qty || 0} {project?.uom || "PCS"}
                  </span>
                </div>
                {fgrList.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    {fgrList.map((lot: any) => (
                      <button
                        key={lot.id || lot.fgr_number}
                        type="button"
                        onClick={() => {
                          setFgrData(lot);
                          setShowFgrModal(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white hover:bg-emerald-100 border border-emerald-200 font-mono text-[11px] font-bold text-emerald-900 transition-colors cursor-pointer"
                      >
                        <span>{lot.fgr_number}</span>
                        <span className="text-emerald-700">({lot.qty_passed} {project?.uom || "PCS"})</span>
                        {lot.is_partial ? (
                          <span className="text-[9px] uppercase px-1 rounded bg-amber-100 text-amber-800">
                            Partial
                          </span>
                        ) : (
                          <span className="text-[9px] uppercase px-1 rounded bg-emerald-100 text-emerald-800">
                            Final
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-emerald-800 mt-0.5">
                    Finished Goods Receipt (FGR) has been recorded and finished units inbounded to Warehouse.
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                onClick={handleOpenFgrDocument}
                className="text-xs font-bold px-4 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white shadow-2xs"
              >
                <FileCheck2 className="w-4 h-4 mr-1.5" />
                View &amp; Export FGR Document
              </Button>
            </div>
          </div>
        )}

        <ProductionShopFloor
          projectId={id || ""}
          project={project}
          spkData={spkData}
          bom={bom}
          processSteps={processSteps}
          stations={safeStations}
          itemsCatalog={itemsCatalog}
          wots={safeLots}
          activeNdps={safeNdps}
          factoryFactor={factoryFactor || 85}
          onRefresh={(silent) => fetchProjectData(Boolean(silent))}
          onNavigateToSetup={() => {
            showToast(
              "Setup & Master planning is managed by the PPIC department",
              "info"
            );
          }}
          user={user}
        />
      </div>

      <ExecutionSummaryModal
        executionSummaryModal={executionSummaryModal}
        onClose={() => setExecutionSummaryModal(null)}
        onViewFgr={handleOpenFgrDocument}
      />

      <ConfirmModal
        isOpen={confirmModal.isOpen}
        onCancel={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={() => {
          confirmModal.onConfirm?.();
          confirmModal.action?.();
          setConfirmModal((prev) => ({ ...prev, isOpen: false }));
        }}
        title={confirmModal.title || ""}
        message={confirmModal.message || ""}
      />

      {selectedTagForView && (
        <TravelTagModal
          isOpen={Boolean(selectedTagForView)}
          onClose={() => setSelectedTagForView(null)}
          tag={selectedTagForView}
          project={project}
        />
      )}

      {selectedNdpForView && (
        <NdpPreviewModal
          isOpen={Boolean(selectedNdpForView)}
          onClose={() => setSelectedNdpForView(null)}
          ndp={selectedNdpForView}
          project={project}
        />
      )}

      {selectedBop && (
        <BopRoutingPreviewModal
          isOpen={Boolean(selectedBop)}
          onClose={() => setSelectedBop(null)}
          project={project}
          steps={Array.isArray(selectedBop) ? selectedBop : bopSteps}
          projectBoms={bom}
        />
      )}

      <Modal
        isOpen={showFinishFgrModal}
        onClose={() => {
          if (!isFinishing) setShowFinishFgrModal(false);
        }}
        title="Authorize Finished Goods Receipt (FGR) & Warehouse Inbound"
        maxWidth="lg"
      >
        <form onSubmit={handleFinishProject} className="space-y-4 text-xs text-stone-700">
          <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl flex items-center justify-between font-mono">
            <span>
              Inbounded:{" "}
              <strong>
                {fgrTotals.total_fgr_qty} / {fgrTotals.target_project_qty || project?.qty || 0}{" "}
                {project?.uom || "PCS"}
              </strong>
            </span>
            <span className="text-emerald-700 font-bold">
              Remaining: {fgrTotals.remaining_fg_qty || Math.max(0, Number(project?.qty || 0) - fgrTotals.total_fgr_qty)} {project?.uom || "PCS"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setFgrMode("PARTIAL")}
              className={cn(
                "p-3 rounded-xl border text-left transition-all cursor-pointer",
                fgrMode === "PARTIAL"
                  ? "bg-stone-900 text-white border-stone-900"
                  : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50"
              )}
            >
              <div className="font-bold text-xs">Partial Lot FGR</div>
              <div className={cn("text-[11px] mt-0.5", fgrMode === "PARTIAL" ? "text-stone-300" : "text-stone-500")}>
                Inbound completed WOT lot(s) now; keep project active for remaining units.
              </div>
            </button>
            <button
              type="button"
              onClick={() => setFgrMode("FINAL")}
              className={cn(
                "p-3 rounded-xl border text-left transition-all cursor-pointer",
                fgrMode === "FINAL"
                  ? "bg-emerald-700 text-white border-emerald-700"
                  : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50"
              )}
            >
              <div className="font-bold text-xs">Final FGR &amp; Close Project</div>
              <div className={cn("text-[11px] mt-0.5", fgrMode === "FINAL" ? "text-emerald-100" : "text-stone-500")}>
                Inbound all remaining units, post final WIP→FG journal, and close project.
              </div>
            </button>
          </div>

          {fgrMode === "PARTIAL" && (
            <div className="space-y-3 p-3 bg-stone-50 border border-stone-200 rounded-xl">
              {unInboundedWots.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-stone-500 block">
                    Select Un-Inbounded WOT Lot(s) (Optional)
                  </label>
                  <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                    {unInboundedWots.map((w: any) => {
                      const wid = String(w.id);
                      const checked = selectedFgrWotIds.includes(wid);
                      return (
                        <label
                          key={wid}
                          className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 cursor-pointer"
                        >
                          <span className="flex items-center gap-2 font-mono font-semibold text-stone-800">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedFgrWotIds((prev) => [...prev, wid]);
                                } else {
                                  setSelectedFgrWotIds((prev) => prev.filter((x) => x !== wid));
                                }
                              }}
                            />
                            {w.wot_number || w.lot_number || wid}
                          </span>
                          <span className="font-mono text-[11px] text-stone-600">
                            {w.qty} {project?.uom || "PCS"} · {w.status}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {selectedFgrWotIds.length === 0 && (
                <Input
                  label={`Partial Inbound Qty (max ${fgrTotals.remaining_fg_qty || project?.qty || 1})`}
                  type="number"
                  min={1}
                  max={fgrTotals.remaining_fg_qty || Number(project?.qty || 1)}
                  value={partialFgrQty}
                  onChange={(e) => setPartialFgrQty(e.target.value)}
                  required
                  className="font-mono font-bold"
                />
              )}
            </div>
          )}

          <Input
            label="FGR Inspection Notes"
            type="text"
            value={fgrNotes}
            onChange={(e) => setFgrNotes(e.target.value)}
            placeholder="Final QC / lot verification notes..."
          />

          <Input
            label="Daily Authorization PIN (Required)"
            type="password"
            value={fgrAuthPin}
            onChange={(e) => setFgrAuthPin(e.target.value)}
            placeholder="Enter your 6-digit Daily Auth PIN"
            required
            className="font-mono tracking-widest font-bold"
          />

          {fgrOverrideRequired && (
            <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl space-y-2">
              <div className="text-[11px] font-bold text-amber-900">
                Interlock Active — FC / BOD Executive Override Required
              </div>
              <p className="text-[11px] text-amber-800">{fgrOverrideRequired}</p>
              <Input
                label="Written Executive Override Reason (Logged to Audit Trail)"
                type="text"
                value={fgrOverrideReason}
                onChange={(e) => setFgrOverrideReason(e.target.value)}
                placeholder="State business justification for FC/BOD override..."
                required
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
            <Button
              type="button"
              variant="secondary"
              disabled={isFinishing}
              onClick={() => setShowFinishFgrModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isFinishing}>
              {fgrOverrideRequired
                ? "Authorize with FC/BOD Override"
                : fgrMode === "PARTIAL"
                ? "Issue Partial Lot FGR"
                : "Authorize Final FGR & Close"}
            </Button>
          </div>
        </form>
      </Modal>

      {showFgrModal && fgrData && (
        <FgrPreviewModal
          isOpen={showFgrModal}
          onClose={() => setShowFgrModal(false)}
          fgr={fgrData}
          project={project}
        />
      )}
    </div>
  );
}
