import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  FolderKanban,
  MapPin,
  Package,
  RefreshCw,
  Send,
  WifiOff,
  Wrench,
} from "lucide-react";
import {
  Badge,
  Button,
  PageHeader,
  SegmentedTabs,
  Select,
  StatCard,
} from "@/shared/ui/index";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { WotGenealogyModal } from "@/features/production/components/GenealogyModal";
import { useOfflineSyncStore } from "@/stores/offlineSyncStore";
import { DailyRecordWorkspace } from "./DailyRecordWorkspace";
import { IssueAndNdpTab } from "./IssueAndNdpTab";
import { FleetStatusTab, FloorRequestTab } from "./SecondaryTerminalTabs";
import type {
  DailyIssueEntry,
  DailyIssueSummary,
  DailyRecordEntry,
  TerminalProject,
  TerminalTabId,
  TerminalWot,
} from "./types";

function getLocalIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function unwrapArray(val: any, fallbackKey?: string): any[] {
  if (Array.isArray(val)) return val;
  if (Array.isArray(val?.data)) return val.data;
  if (fallbackKey && Array.isArray(val?.[fallbackKey])) return val[fallbackKey];
  if (fallbackKey && Array.isArray(val?.data?.[fallbackKey])) {
    return val.data[fallbackKey];
  }
  if (Array.isArray(val?.data?.data)) return val.data.data;
  return [];
}

export function ShopFloorTerminal() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();
  const operatorName = user?.name || user?.username || "Operator Terminal";

  const [activeTab, setActiveTab] = useState<TerminalTabId>("DAILY_RECORD");

  // Shared Terminal Context State
  const [terminalStationId, setTerminalStationId] = useState<string>("");
  const [stations, setStations] = useState<any[]>([]);
  const [machines, setMachines] = useState<any[]>([]);
  const [myRequests, setMyRequests] = useState<any[]>([]);
  const [activeNdps, setActiveNdps] = useState<any[]>([]);
  const [loadingDashboard, setLoadingDashboard] = useState(false);

  // Daily Record Split-Pane State
  const [projects, setProjects] = useState<TerminalProject[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");

  const [projectWots, setProjectWots] = useState<TerminalWot[]>([]);
  const [loadingWots, setLoadingWots] = useState(false);
  const [selectedWotId, setSelectedWotId] = useState<string>("");
  const [scopeStations, setScopeStations] = useState<any[]>([]);
  const [scopeProcesses, setScopeProcesses] = useState<any[]>([]);
  const [scopeRollup, setScopeRollup] = useState<any | null>(null);

  const [wotRecords, setWotRecords] = useState<DailyRecordEntry[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [isSubmittingRecord, setIsSubmittingRecord] = useState(false);
  const [isCompletingWot, setIsCompletingWot] = useState(false);
  const [genealogyWot, setGenealogyWot] = useState<TerminalWot | null>(null);

  // Consolidated Daily Issue -> NDP Feed State
  const [dailyIssues, setDailyIssues] = useState<DailyIssueEntry[]>([]);
  const [issueSummary, setIssueSummary] = useState<DailyIssueSummary>({
    total_issues: 0,
    open_issues: 0,
    escalated_issues: 0,
  });

  // Floor Request Form State
  const [frType, setFrType] = useState<string>("MATERIAL");
  const [frCategory, setFrCategory] = useState<string>("URGENT");
  const [frTitle, setFrTitle] = useState("");
  const [frDesc, setFrDesc] = useState("");
  const [frQty, setFrQty] = useState("");
  const [frUnit, setFrUnit] = useState("PCS");
  const [frMachineId, setFrMachineId] = useState("");
  const [frPhotoUrl, setFrPhotoUrl] = useState("");
  const [isSubmittingFr, setIsSubmittingFr] = useState(false);
  const [closingFrId, setClosingFrId] = useState<string | null>(null);

  // NDP Form State
  const [ndpCategory, setNdpCategory] = useState("MACHINE_BREAKDOWN");
  const [ndpProjectId, setNdpProjectId] = useState("");
  const [ndpMachineId, setNdpMachineId] = useState("");
  const [ndpSeverity, setNdpSeverity] = useState("HIGH");
  const [ndpDesc, setNdpDesc] = useState("");
  const [linkedDailyRecord, setLinkedDailyRecord] =
    useState<DailyIssueEntry | null>(null);
  const [isSubmittingNdp, setIsSubmittingNdp] = useState(false);

  // Offline Sync Store
  const {
    isOffline,
    syncQueue,
    isSyncing,
    setOfflineStatus,
    loadQueue,
    queueRequest,
    syncPendingRequests,
  } = useOfflineSyncStore();

  useEffect(() => {
    loadQueue();
    const handleOnline = () => {
      setOfflineStatus(false);
      showToast("Online: Syncing pending records...", "success");
    };
    const handleOffline = () => {
      setOfflineStatus(true);
      showToast("Offline mode active. Records will be queued locally.", "error");
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [setOfflineStatus, showToast, loadQueue]);

  // Load WOTs + Scope hierarchy + Rollup for Selected Project
  const loadProjectWots = useCallback(
    async (projectId: string) => {
      if (!projectId || isOffline) {
        if (!projectId) {
          setProjectWots([]);
          setScopeStations([]);
          setScopeProcesses([]);
          setScopeRollup(null);
        }
        return;
      }
      try {
        setLoadingWots(true);
        const query = terminalStationId
          ? `?station_id=${encodeURIComponent(terminalStationId)}`
          : "";
        const [res, scopeRes, rollRes]: any = await Promise.all([
          apiFetch(
            `/api/production/terminal/projects/${encodeURIComponent(projectId)}/wots${query}`,
          ),
          apiFetch(
            `/api/production/terminal/projects/${encodeURIComponent(projectId)}/scope-options`,
          ),
          apiFetch(
            `/api/production/scope-rollup/${encodeURIComponent(projectId)}`,
          ),
        ]);
        if (res?.ok) {
          setProjectWots(unwrapArray(res, "wots"));
        }
        if (scopeRes?.ok) {
          const scopeData = scopeRes.data || scopeRes;
          setScopeStations(Array.isArray(scopeData.stations) ? scopeData.stations : []);
          setScopeProcesses(Array.isArray(scopeData.processes) ? scopeData.processes : []);
        }
        if (rollRes?.ok) {
          setScopeRollup(rollRes.data || rollRes);
        }
      } catch (err) {
        console.error("Failed loading project WOTs:", err);
      } finally {
        setLoadingWots(false);
      }
    },
    [terminalStationId, isOffline],
  );

  // Load Daily Records for Selected Project or WOT
  const loadWotRecords = useCallback(
    async (wotId: string, projIdOverride?: string) => {
      const targetProjId = projIdOverride || selectedProjectId;
      if ((!wotId && !targetProjId) || isOffline) {
        if (!wotId && !targetProjId) setWotRecords([]);
        return;
      }
      try {
        setLoadingRecords(true);
        const url = wotId
          ? `/api/production/terminal/wots/${encodeURIComponent(wotId)}/daily-records`
          : `/api/production/terminal/projects/${encodeURIComponent(targetProjId)}/daily-records`;
        const res: any = await apiFetch(url);
        if (res?.ok) {
          setWotRecords(unwrapArray(res, "records"));
        }
      } catch (err) {
        console.error("Failed loading WOT daily records:", err);
      } finally {
        setLoadingRecords(false);
      }
    },
    [isOffline, selectedProjectId],
  );

  // Load Master Terminal Datasets (Projects, Daily Issues, FR, NDP, Machines, Stations)
  const loadTerminalData = useCallback(async () => {
    if (isOffline) return;
    try {
      setLoadingDashboard(true);
      setLoadingProjects(true);
      const today = getLocalIsoDate();
      const [projRes, issuesRes, frRes, ndpRes, machRes, stationRes]: any =
        await Promise.all([
          apiFetch(`/api/production/terminal/projects?today=${today}`),
          apiFetch(`/api/production/terminal/daily-issues?limit=100`),
          apiFetch("/api/floor-requests?limit=20"),
          apiFetch("/api/production/ndp/active"),
          apiFetch("/api/setup-master/machines/availability"),
          apiFetch("/api/production/stations/list"),
        ]);

      if (projRes?.ok) {
        setProjects(unwrapArray(projRes, "projects"));
      }
      if (issuesRes?.ok) {
        setDailyIssues(unwrapArray(issuesRes, "issues"));
        const summaryObj = issuesRes?.summary || issuesRes?.data?.summary;
        if (summaryObj) {
          setIssueSummary({
            total_issues: Number(summaryObj.total_issues || 0),
            open_issues: Number(summaryObj.open_issues || 0),
            escalated_issues: Number(summaryObj.escalated_issues || 0),
          });
        }
      }
      if (frRes?.ok) setMyRequests(unwrapArray(frRes, "requests"));
      if (ndpRes?.ok) setActiveNdps(unwrapArray(ndpRes, "ndps"));
      if (machRes?.ok) setMachines(unwrapArray(machRes, "machines"));
      if (stationRes?.ok) setStations(unwrapArray(stationRes, "stations"));
    } catch (e) {
      console.error("Error loading terminal data:", e);
    } finally {
      setLoadingDashboard(false);
      setLoadingProjects(false);
    }
  }, [isOffline]);

  useEffect(() => {
    loadTerminalData();
  }, [loadTerminalData]);

  useEffect(() => {
    if (selectedProjectId) {
      loadProjectWots(selectedProjectId);
    } else {
      setProjectWots([]);
    }
  }, [selectedProjectId, loadProjectWots]);

  useEffect(() => {
    if (selectedWotId || selectedProjectId) {
      loadWotRecords(selectedWotId, selectedProjectId);
    } else {
      setWotRecords([]);
    }
  }, [selectedWotId, selectedProjectId, loadWotRecords]);

  const handleSelectProject = (projectId: string) => {
    setSelectedProjectId(projectId);
    setSelectedWotId("");
    setWotRecords([]);
  };

  const handleSelectWot = (wotId: string) => {
    setSelectedWotId(wotId);
  };

  const handleManualSync = async () => {
    await syncPendingRequests();
    await loadTerminalData();
    if (selectedProjectId) await loadProjectWots(selectedProjectId);
    if (selectedWotId) await loadWotRecords(selectedWotId);
  };

  const selectedWotObj = useMemo(
    () => projectWots.find((w) => w.id === selectedWotId) || null,
    [projectWots, selectedWotId],
  );

  // Pending offline Daily Records for current selected WOT
  const pendingOfflineRecordsForWot = useMemo<DailyRecordEntry[]>(() => {
    if (!selectedWotId) return [];
    return syncQueue
      .filter(
        (ev) =>
          ev.url === "/api/production/terminal/daily-records" &&
          ev.method === "POST" &&
          ev.body?.wot_id === selectedWotId,
      )
      .map((ev) => ({
        id: `offline-${ev.id}`,
        project_id: ev.body.project_id,
        wot_id: ev.body.wot_id,
        wo_number: ev.body.wo_number || null,
        wot_number: selectedWotObj?.display_wot_number || null,
        record_date: ev.body.record_date,
        activity: ev.body.activity,
        issue: ev.body.issue || null,
        has_issue: ev.body.issue ? 1 : 0,
        reported_by: ev.body.reported_by || operatorName,
        is_offline_pending: true,
      }))
      .reverse();
  }, [syncQueue, selectedWotId, selectedWotObj, operatorName]);

  // Submit Daily Record across hierarchical scopes (PROJECT | WOT | STATION | PROCESS)
  const handleSubmitDailyRecord = async ({
    scope = "WOT",
    station_id,
    process_step_id,
    progress_pct,
    blocker_flag,
    record_date,
    activity,
    issue,
  }: {
    scope?: "PROJECT" | "WOT" | "STATION" | "PROCESS";
    station_id?: string | null;
    process_step_id?: string | null;
    progress_pct?: number | null;
    blocker_flag?: boolean;
    record_date: string;
    activity: string;
    issue: string;
  }): Promise<boolean> => {
    const resolvedProjectId = selectedWotObj?.project_id || selectedProjectId;
    if (!resolvedProjectId) {
      showToast("Select a Project first.", "error");
      return false;
    }
    if (scope === "WOT" && !selectedWotObj) {
      showToast("Select a WOT for WOT-level daily record.", "error");
      return false;
    }

    const payload = {
      scope,
      project_id: resolvedProjectId,
      wot_id: scope === "WOT" ? selectedWotObj?.id : selectedWotObj?.id || null,
      wo_number: selectedWotObj?.wo_number || null,
      station_id: station_id || terminalStationId || selectedWotObj?.current_station_id || null,
      process_step_id: process_step_id || null,
      progress_pct: progress_pct ?? null,
      blocker_flag: Boolean(blocker_flag || issue?.trim()),
      record_date,
      activity,
      issue: issue || null,
      reported_by: operatorName,
    };

    if (isOffline) {
      await queueRequest("/api/production/terminal/daily-records", "POST", payload);
      showToast("Offline mode: Daily record queued for sync.", "success");
      return true;
    }

    try {
      setIsSubmittingRecord(true);
      const res: any = await apiFetch("/api/production/terminal/daily-records", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const bodyData = res?.data && typeof res.data === "object" ? res.data : res;
      if (res?.ok || bodyData?.success) {
        showToast(
          bodyData?.message ||
            res?.message ||
            `Daily record (${scope}) saved.`,
          "success",
        );
        await Promise.all([
          loadWotRecords(selectedWotObj?.id || "", resolvedProjectId),
          loadProjectWots(resolvedProjectId),
          loadTerminalData(),
        ]);
        return true;
      }
      throw new Error(bodyData?.error || res?.error || "Failed to save daily record");
    } catch (err: any) {
      showToast(err.message || "Failed to save daily record", "error");
      return false;
    } finally {
      setIsSubmittingRecord(false);
    }
  };

  // Optional Action: Mark WOT Completed
  const handleCompleteWot = async (wot: TerminalWot) => {
    try {
      setIsCompletingWot(true);
      const res: any = await apiFetch(
        `/api/production/terminal/wots/${encodeURIComponent(wot.id)}/complete`,
        {
          method: "POST",
          body: JSON.stringify({
            operator_name: operatorName,
          }),
        },
      );
      const bodyData = res?.data && typeof res.data === "object" ? res.data : res;
      if (res?.ok || bodyData?.success) {
        showToast(
          bodyData?.message ||
            res?.message ||
            `WOT ${wot.display_wot_number} marked as completed.`,
          "success",
        );
        await Promise.all([
          loadProjectWots(wot.project_id),
          loadTerminalData(),
        ]);
      } else {
        throw new Error(bodyData?.error || res?.error || "Failed to mark WOT completed");
      }
    } catch (err: any) {
      showToast(err.message || "Failed to complete WOT", "error");
    } finally {
      setIsCompletingWot(false);
    }
  };

  // Submit Floor Request
  const handleSubmitFloorRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!frTitle.trim()) {
      showToast("Enter a floor request title", "error");
      return;
    }

    try {
      setIsSubmittingFr(true);
      const payload = {
        type: frType,
        category: frCategory,
        title: frTitle.trim(),
        description: frDesc.trim(),
        qty_required: frQty ? Number(frQty) : null,
        unit: frUnit,
        project_id: selectedProjectId || undefined,
        machine_id: frMachineId || undefined,
        photo_urls: frPhotoUrl.trim() ? [frPhotoUrl.trim()] : [],
        requested_by: operatorName,
        auto_pr: frType === "MATERIAL",
      };

      if (isOffline) {
        await queueRequest("/api/floor-requests", "POST", payload);
        showToast("Offline mode: Floor request queued for sync.", "success");
        setFrTitle("");
        setFrDesc("");
        setFrQty("");
        setFrPhotoUrl("");
        return;
      }

      const res: any = await apiFetch("/api/floor-requests", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const bodyData = res?.data && typeof res.data === "object" ? res.data : res;

      if (res?.ok || bodyData?.success) {
        const reqCode =
          bodyData?.request_code || bodyData?.data?.request_code || res.request_code || "FR";
        showToast(
          bodyData?.message || res.message || `Floor Request [${reqCode}] submitted.`,
          "success",
        );
        setFrTitle("");
        setFrDesc("");
        setFrQty("");
        setFrPhotoUrl("");
        loadTerminalData();
      } else {
        throw new Error(bodyData?.error || res.error || "Failed to submit floor request");
      }
    } catch (err: any) {
      showToast(err.message, "error");
    } finally {
      setIsSubmittingFr(false);
    }
  };

  const handleCloseFloorRequest = async (requestId: string) => {
    try {
      setClosingFrId(requestId);
      const payload = { closed_by: operatorName };

      if (isOffline) {
        await queueRequest(`/api/floor-requests/${requestId}/close`, "POST", payload);
        showToast("Offline mode: Floor request close queued for sync.", "success");
        return;
      }

      const res: any = await apiFetch(`/api/floor-requests/${requestId}/close`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const bodyData = res?.data && typeof res.data === "object" ? res.data : res;
      if (res?.ok || bodyData?.success) {
        showToast(
          bodyData?.message || res.message || "Material receipt confirmed.",
          "success",
        );
        loadTerminalData();
      } else {
        throw new Error(bodyData?.error || res.error || "Failed to close floor request");
      }
    } catch (err: any) {
      showToast(err.message, "error");
    } finally {
      setClosingFrId(null);
    }
  };

  // Submit NDP
  const handleSubmitNDP = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ndpDesc.trim()) {
      showToast("Enter failure or issue details", "error");
      return;
    }

    try {
      setIsSubmittingNdp(true);
      const payload = {
        project_id: ndpProjectId || linkedDailyRecord?.project_id || undefined,
        machine_id: ndpMachineId || undefined,
        reason_category: ndpCategory,
        reason_detail: ndpDesc,
        severity: ndpSeverity,
        reported_by: operatorName,
        daily_record_id: linkedDailyRecord?.id || undefined,
      };

      if (isOffline) {
        await queueRequest("/api/production/ndp", "POST", payload);
        showToast("Offline mode: NDP queued for sync.", "success");
        setNdpDesc("");
        setNdpMachineId("");
        setLinkedDailyRecord(null);
        return;
      }

      const res: any = await apiFetch("/api/production/ndp", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const bodyData = res?.data && typeof res.data === "object" ? res.data : res;

      if (res?.ok || bodyData?.success) {
        showToast("NDP activated. Related assets locked.", "success");
        setNdpDesc("");
        setNdpMachineId("");
        setNdpProjectId("");
        setLinkedDailyRecord(null);
        await loadTerminalData();
        if (selectedProjectId) await loadProjectWots(selectedProjectId);
        if (selectedWotId) await loadWotRecords(selectedWotId);
      } else {
        throw new Error(bodyData?.error || res.error || "Failed to trigger NDP");
      }
    } catch (err: any) {
      showToast(err.message, "error");
    } finally {
      setIsSubmittingNdp(false);
    }
  };

  // Jump from Daily Record Issue to Consolidated Issue & NDP tab
  const handleJumpToIssueNdp = (record?: DailyRecordEntry) => {
    if (record) {
      const matchedIssue: DailyIssueEntry = {
        ...record,
        project_name:
          projects.find((p) => p.id === record.project_id)?.name || undefined,
        display_wot_number:
          record.wot_number || selectedWotObj?.display_wot_number || undefined,
        machine_id: selectedWotObj?.machine_id || undefined,
      };
      setLinkedDailyRecord(matchedIssue);
      setNdpProjectId(record.project_id || "");
      if (selectedWotObj?.machine_id) {
        setNdpMachineId(selectedWotObj.machine_id);
      }
      const wotRef =
        record.wot_number || selectedWotObj?.display_wot_number || record.wot_id;
      const woRef = record.wo_number ? ` / WO ${record.wo_number}` : "";
      setNdpDesc(
        `[Daily Record ${record.record_date} · ${wotRef}${woRef}] ${record.issue || ""}`,
      );
    }
    setActiveTab("NDP");
  };

  // Normalized Derived Metrics
  const safeStations = useMemo(() => (Array.isArray(stations) ? stations : []), [stations]);
  const safeMachines = useMemo(() => (Array.isArray(machines) ? machines : []), [machines]);
  const safeRequests = useMemo(() => (Array.isArray(myRequests) ? myRequests : []), [myRequests]);
  const safeNdps = useMemo(() => (Array.isArray(activeNdps) ? activeNdps : []), [activeNdps]);

  const fleetSummary = useMemo(() => {
    const total = safeMachines.length;
    const broken = safeMachines.filter((m) => m.operational_status === "BROKEN").length;
    const inUse = safeMachines.filter((m) => m.operational_status === "IN_USE").length;
    const available = Math.max(0, total - broken - inUse);
    return { total, available, inUse, broken };
  }, [safeMachines]);

  const openRequestsCount = useMemo(
    () => safeRequests.filter((r) => r.status !== "CLOSED").length,
    [safeRequests],
  );

  const terminalTotals = useMemo(() => {
    const recordsToday = projects.reduce(
      (sum, p) => sum + Number(p.today_record_count || 0),
      0,
    );
    const totalActiveWots = projects.reduce(
      (sum, p) => sum + Number(p.active_wots || 0),
      0,
    );
    const totalWots = projects.reduce((sum, p) => sum + Number(p.total_wots || 0), 0);
    return { recordsToday, totalActiveWots, totalWots };
  }, [projects]);

  const stationOptions = useMemo(
    () => [
      { value: "", label: "All Workstations" },
      ...safeStations.map((st) => ({
        value: String(st.id),
        label: `${st.station_code ? `[${st.station_code}] ` : ""}${st.station_name}${
          st.project_name ? ` · ${st.project_name}` : ""
        }`,
      })),
    ],
    [safeStations],
  );

  const machineOptions = useMemo(
    () => [
      { value: "", label: "General Workstation" },
      ...safeMachines.map((m) => ({
        value: String(m.id),
        label: `[${m.item_code}] ${m.name} (${m.machine_category || "MACHINE"})`,
      })),
    ],
    [safeMachines],
  );

  const ndpCombinedBadgeCount = issueSummary.open_issues + safeNdps.length;

  const tabItems = useMemo(
    () => [
      {
        id: "DAILY_RECORD" as const,
        label: "Daily Record",
        icon: <ClipboardList />,
        count: terminalTotals.recordsToday > 0 ? terminalTotals.recordsToday : undefined,
      },
      {
        id: "NDP" as const,
        label: "Issue & NDP",
        icon: <AlertTriangle />,
        count: ndpCombinedBadgeCount > 0 ? ndpCombinedBadgeCount : undefined,
      },
      {
        id: "FR" as const,
        label: "Floor Request",
        icon: <Package />,
        count: openRequestsCount > 0 ? openRequestsCount : undefined,
      },
      {
        id: "DASHBOARD" as const,
        label: "Fleet Status",
        icon: <Activity />,
        count: safeMachines.length,
      },
    ],
    [
      terminalTotals.recordsToday,
      ndpCombinedBadgeCount,
      openRequestsCount,
      safeMachines.length,
    ],
  );

  return (
    <div className="space-y-4 sm:space-y-5 pb-8">
      <PageHeader
        title="Shop Floor Terminal"
        subtitle="Daily WOT records, issue tracking, and NDP controls"
        icon={<ClipboardList className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isOffline ? (
              <Badge variant="danger" size="md" icon={<WifiOff />}>
                Offline Queue ({syncQueue.length})
              </Badge>
            ) : syncQueue.length > 0 ? (
              <Button
                variant="warning_soft"
                size="sm"
                isLoading={isSyncing}
                leftIcon={<Send />}
                onClick={handleManualSync}
              >
                Sync {syncQueue.length} Pending
              </Button>
            ) : (
              <Badge variant="success" size="md" icon={<CheckCircle2 />}>
                Synced
              </Badge>
            )}
            <Button
              variant="secondary"
              size="sm"
              isLoading={loadingDashboard || loadingProjects}
              leftIcon={<RefreshCw />}
              onClick={() => {
                loadTerminalData();
                if (selectedProjectId) loadProjectWots(selectedProjectId);
                if (selectedWotId) loadWotRecords(selectedWotId);
              }}
            >
              Refresh
            </Button>
          </div>
        }
      />

      {/* Migration / Quick Mode Transition Announcement Banner */}
      <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs text-indigo-950 shadow-2xs">
        <div className="flex items-start md:items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center text-indigo-700 shrink-0 mt-0.5 md:mt-0">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <strong className="font-bold text-slate-900">
                Transisi Layar: Shop Floor Terminal terintegrasi ke Shop Floor Execution
              </strong>
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-200 text-indigo-800 uppercase">
                Mode Cepat QR Aktif
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
              Untuk pemantauan komparasi jadwal PPIC vs realisasi aktual berdampingan serta checklist SPV harian, silakan beralih ke modul <strong>Shop Floor Execution</strong>. Layar ini tetap dapat digunakan untuk scan &amp; input cepat.
            </p>
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={() => navigate("/production/execution")}
          className="shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs gap-1.5"
        >
          <span>Buka Shop Floor Execution</span>
        </Button>
      </div>

      {/* 4-Column ERP KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          label="Records Today"
          value={terminalTotals.recordsToday}
          subtitle={
            selectedWotObj
              ? selectedWotObj.display_wot_number
              : "Select project & WOT"
          }
          icon={<ClipboardList />}
          variant="emerald"
          isLoading={loadingProjects}
        />
        <StatCard
          label="Active WOTs"
          value={`${terminalTotals.totalActiveWots} / ${terminalTotals.totalWots}`}
          subtitle={`${projects.length} active projects`}
          icon={<FolderKanban />}
          variant="info"
          isLoading={loadingProjects}
        />
        <StatCard
          label="Open Issues / NDP"
          value={`${issueSummary.open_issues} / ${safeNdps.length}`}
          subtitle={`${issueSummary.open_issues} open · ${safeNdps.length} active NDP`}
          icon={<AlertOctagon />}
          variant={
            safeNdps.length > 0
              ? "danger"
              : issueSummary.open_issues > 0
                ? "warning"
                : "emerald"
          }
          isLoading={loadingDashboard}
        />
        <StatCard
          label="Fleet Ready"
          value={`${fleetSummary.available} / ${fleetSummary.total}`}
          subtitle={`${fleetSummary.inUse} in use · ${fleetSummary.broken} halted`}
          icon={<Wrench />}
          variant={fleetSummary.broken > 0 ? "warning" : "default"}
          isLoading={loadingDashboard}
        />
      </div>

      {/* Unified Toolbar: SegmentedTabs + Station Scope Filter */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <SegmentedTabs
          items={tabItems}
          activeId={activeTab}
          onChange={(id) => setActiveTab(id as TerminalTabId)}
          mobileColumns={2}
        />

        <div className="w-full lg:w-80">
          <Select
            leftIcon={<MapPin />}
            value={terminalStationId}
            onChange={(e) => setTerminalStationId(e.target.value)}
            options={stationOptions}
            aria-label="Filter Active Workstation"
          />
        </div>
      </div>

      {/* TAB 01: DAILY RECORD SPLIT-PANE WORKSPACE */}
      {activeTab === "DAILY_RECORD" && (
        <DailyRecordWorkspace
          projects={projects}
          loadingProjects={loadingProjects}
          selectedProjectId={selectedProjectId}
          onSelectProject={handleSelectProject}
          wots={projectWots}
          loadingWots={loadingWots}
          selectedWotId={selectedWotId}
          onSelectWot={handleSelectWot}
          scopeStations={scopeStations}
          scopeProcesses={scopeProcesses}
          scopeRollup={scopeRollup}
          records={wotRecords}
          loadingRecords={loadingRecords}
          pendingOfflineRecords={pendingOfflineRecordsForWot}
          isOffline={isOffline}
          isSubmittingRecord={isSubmittingRecord}
          isCompletingWot={isCompletingWot}
          onSubmitRecord={handleSubmitDailyRecord}
          onCompleteWot={handleCompleteWot}
          onOpenTravelLog={(wot) => setGenealogyWot(wot)}
          onJumpToIssueNdp={handleJumpToIssueNdp}
        />
      )}

      {/* TAB 02: CONSOLIDATED DAILY ISSUE SUMMARY & NDP LOCKDOWN */}
      {activeTab === "NDP" && (
        <IssueAndNdpTab
          dailyIssues={dailyIssues}
          issueSummary={issueSummary}
          projects={projects}
          selectedProjectId={selectedProjectId}
          activeNdps={safeNdps}
          machineOptions={machineOptions}
          loadingDashboard={loadingDashboard}
          onRefresh={loadTerminalData}
          ndpCategory={ndpCategory}
          onNdpCategoryChange={setNdpCategory}
          ndpProjectId={ndpProjectId}
          onNdpProjectIdChange={setNdpProjectId}
          ndpMachineId={ndpMachineId}
          onNdpMachineIdChange={setNdpMachineId}
          ndpSeverity={ndpSeverity}
          onNdpSeverityChange={setNdpSeverity}
          ndpDesc={ndpDesc}
          onNdpDescChange={setNdpDesc}
          linkedDailyRecord={linkedDailyRecord}
          onSelectLinkedDailyRecord={setLinkedDailyRecord}
          isSubmittingNdp={isSubmittingNdp}
          onSubmitNdp={handleSubmitNDP}
        />
      )}

      {/* TAB 03: FLOOR REQUEST */}
      {activeTab === "FR" && (
        <FloorRequestTab
          frType={frType}
          onFrTypeChange={setFrType}
          frCategory={frCategory}
          onFrCategoryChange={setFrCategory}
          frTitle={frTitle}
          onFrTitleChange={setFrTitle}
          frQty={frQty}
          onFrQtyChange={setFrQty}
          frUnit={frUnit}
          onFrUnitChange={setFrUnit}
          frMachineId={frMachineId}
          onFrMachineIdChange={setFrMachineId}
          frDesc={frDesc}
          onFrDescChange={setFrDesc}
          frPhotoUrl={frPhotoUrl}
          onFrPhotoUrlChange={setFrPhotoUrl}
          machineOptions={machineOptions}
          isSubmittingFr={isSubmittingFr}
          onSubmitFloorRequest={handleSubmitFloorRequest}
          requests={safeRequests}
          closingFrId={closingFrId}
          onCloseFloorRequest={handleCloseFloorRequest}
          loadingDashboard={loadingDashboard}
          onRefresh={loadTerminalData}
        />
      )}

      {/* TAB 04: MACHINE FLEET STATUS */}
      {activeTab === "DASHBOARD" && (
        <FleetStatusTab
          machines={safeMachines}
          onReportBreakdown={(machineId) => {
            setNdpMachineId(machineId);
            setActiveTab("NDP");
          }}
        />
      )}

      {/* Optional WOT Travel Log Genealogy Modal */}
      {genealogyWot && (
        <WotGenealogyModal
          isOpen={Boolean(genealogyWot)}
          onClose={() => setGenealogyWot(null)}
          wot={genealogyWot}
        />
      )}
    </div>
  );
}

export default ShopFloorTerminal;
