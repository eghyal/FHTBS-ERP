import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { hasGodMode } from "@/utils/permissions";
import { useInterval } from "@/hooks/useInterval";
import { useOfflineSyncStore } from "@/stores/offlineSyncStore";
import type {
  BatchDailyRecordItem,
  ChecklistSummary,
  CommandCenterKpi,
  DailyIssueEntry,
  DailyIssueSummary,
  DailyRecordEntry,
  DailyRecordScope,
  DirectoryViewMode,
  ProjectWorkflowBucket,
  ShopFloorMode,
  TerminalProject,
  TerminalWot,
  UnifiedProject,
  WorkspaceSurface,
} from "../pages/workspace/types";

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

function isNonMfgProjectItem(p: any): boolean {
  const nonMfgIds = ["CONSUMABLE", "TRANSPORTATION", "OTHERS", "GENERAL"];
  const upperId = String(p?.id || "").toUpperCase();
  const upperName = String(p?.name || "").toUpperCase();
  return (
    nonMfgIds.includes(upperId) ||
    upperName.includes("CONSUMABLE") ||
    upperName.includes("TRANSPORTATION") ||
    upperName.includes("OTHER PROCUREMENT") ||
    upperName.includes("OTHERS PROCUREMENT") ||
    upperName.includes("GENERAL PROCUREMENT")
  );
}

export function resolveDefaultWorkspaceMode(user: any): ShopFloorMode {
  if (!user) return "OPERATOR";
  if (hasGodMode(user)) return "SUPERVISOR";
  const levelUpper = String(user?.level || "STAFF").trim().toUpperCase();
  const roleUpper = String(user?.role || "").trim().toUpperCase();
  if (
    levelUpper === "SUPERVISOR" ||
    levelUpper === "MANAGER" ||
    levelUpper === "SUPER_ADMIN" ||
    levelUpper === "DIRECTOR" ||
    roleUpper === "SUPERVISOR" ||
    roleUpper === "MANAGER"
  ) {
    return "SUPERVISOR";
  }
  return "OPERATOR";
}

export function useShopFloorWorkspace() {
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const { showToast } = useToast();
  const operatorName = user?.name || user?.username || "Operator Terminal";

  const pinStorageKey = useMemo(
    () => `sf_pinned_projects_${user?.username || "anon"}`,
    [user?.username],
  );

  // Role-Automated Mode, Surface & Directory View (no manual toggle)
  const workspaceMode = useMemo<ShopFloorMode>(
    () => resolveDefaultWorkspaceMode(user),
    [user],
  );
  const [activeSurface, setActiveSurface] = useState<WorkspaceSurface>(() => {
    const surf = searchParams.get("surface")?.toUpperCase();
    const valid: WorkspaceSurface[] = [
      "DIRECTORY",
      "DOCUMENT",
      "ISSUES_NDP",
      "FLOOR_REQUESTS",
      "PLAN_VS_ACTUAL",
      "WIP_LEDGER",
      "SPV_CHECKLISTS",
      "FLEET",
      "FINISHED_FGR",
    ];
    if (surf && valid.includes(surf as WorkspaceSurface)) {
      return surf as WorkspaceSurface;
    }
    return "DIRECTORY";
  });
  const [directoryViewMode, setDirectoryViewMode] = useState<DirectoryViewMode>(() => {
    const v = searchParams.get("view")?.toUpperCase();
    if (v === "GRID" || v === "BOARD" || v === "CALENDAR") return v;
    return resolveDefaultWorkspaceMode(user) === "OPERATOR" ? "BOARD" : "GRID";
  });

  // Pinned Projects
  const [pinnedProjectIds, setPinnedProjectIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(pinStorageKey);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const togglePinProject = useCallback(
    (projectId: string) => {
      setPinnedProjectIds((prev) => {
        const next = prev.includes(projectId)
          ? prev.filter((id) => id !== projectId)
          : [projectId, ...prev];
        try {
          localStorage.setItem(pinStorageKey, JSON.stringify(next));
        } catch {
          // ignore storage quota
        }
        return next;
      });
    },
    [pinStorageKey],
  );

  // Command Center & Terminal Master Data
  const [isLoading, setIsLoading] = useState(true);
  const [commandData, setCommandData] = useState<{
    kpi: CommandCenterKpi;
    active_projects: any[];
    active_wots: any[];
    active_line_stops: any[];
  } | null>(null);
  const [checklistSummary, setChecklistSummary] = useState<ChecklistSummary | null>(null);
  const [terminalProjects, setTerminalProjects] = useState<TerminalProject[]>([]);
  const [stations, setStations] = useState<any[]>([]);
  const [machines, setMachines] = useState<any[]>([]);
  const [myRequests, setMyRequests] = useState<any[]>([]);
  const [activeNdps, setActiveNdps] = useState<any[]>([]);
  const [dailyIssues, setDailyIssues] = useState<DailyIssueEntry[]>([]);
  const [issueSummary, setIssueSummary] = useState<DailyIssueSummary>({
    total_issues: 0,
    open_issues: 0,
    escalated_issues: 0,
  });

  // Active Context Filters & Selection
  const [terminalStationId, setTerminalStationId] = useState<string>("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => searchParams.get("project") || "",
  );
  const [selectedWotId, setSelectedWotId] = useState<string>(
    () => searchParams.get("wot") || "",
  );

  // Per-project WOT cache so the Projects & WOTs Dock Drawer can expand multiple projects seamlessly
  const [wotsByProjectId, setWotsByProjectId] = useState<Record<string, TerminalWot[]>>({});
  const [loadingWotsProjectId, setLoadingWotsProjectId] = useState<string | null>(null);
  const [scopeStations, setScopeStations] = useState<any[]>([]);
  const [scopeProcesses, setScopeProcesses] = useState<any[]>([]);
  const [scopeRollup, setScopeRollup] = useState<any | null>(null);

  const [wotRecords, setWotRecords] = useState<DailyRecordEntry[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [isSubmittingRecord, setIsSubmittingRecord] = useState(false);
  const [isCompletingWot, setIsCompletingWot] = useState(false);

  // Modals
  const [genealogyWot, setGenealogyWot] = useState<TerminalWot | null>(null);
  const [selectedFgrProject, setSelectedFgrProject] = useState<UnifiedProject | null>(null);
  const [selectedFgrDoc, setSelectedFgrDoc] = useState<any | null>(null);
  const [isOpeningFgrId, setIsOpeningFgrId] = useState<string | null>(null);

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
  const [linkedDailyRecord, setLinkedDailyRecord] = useState<DailyIssueEntry | null>(null);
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

  // Master Data Fetch (Command Center + Terminal Datasets)
  const loadWorkspaceData = useCallback(
    async (isBackground: unknown = false) => {
      if (isOffline) {
        setIsLoading(false);
        return;
      }
      const background = isBackground === true;
      if (!background) setIsLoading(true);
      try {
        const today = getLocalIsoDate();
        const opts = { silent: background };
        const [
          cmdRes,
          chkRes,
          projRes,
          issuesRes,
          frRes,
          ndpRes,
          machRes,
          stationRes,
        ]: any = await Promise.all([
          apiFetch("/api/production/command-center", opts, user?.username),
          apiFetch("/api/production/checklists/summary", opts, user?.username).catch(() => null),
          apiFetch(`/api/production/terminal/projects?today=${today}`, opts),
          apiFetch("/api/production/terminal/daily-issues?limit=100", opts),
          apiFetch("/api/floor-requests?limit=25", opts),
          apiFetch("/api/production/ndp/active", opts),
          apiFetch("/api/setup-master/machines/availability", opts),
          apiFetch("/api/production/stations/list", opts),
        ]);

        if (cmdRes?.ok && cmdRes.data) {
          setCommandData(cmdRes.data.data || cmdRes.data);
        }
        if (chkRes?.ok && chkRes.data?.summary) {
          setChecklistSummary(chkRes.data.summary);
        }
        if (projRes?.ok) {
          setTerminalProjects(unwrapArray(projRes, "projects"));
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
      } catch (err) {
        console.error("Failed loading Shop Floor workspace:", err);
        if (!background) {
          showToast("Failed to load Shop Floor workspace data", "error");
        }
      } finally {
        if (!background) setIsLoading(false);
      }
    },
    [isOffline, user?.username, showToast],
  );

  useEffect(() => {
    loadWorkspaceData(false);
  }, [loadWorkspaceData]);

  useInterval(() => loadWorkspaceData(true), 20000);

  // Load WOTs + Scope Hierarchy for any Project
  const loadProjectWots = useCallback(
    async (projectId: string, loadScopeOptions = true) => {
      if (!projectId || isOffline) return;
      try {
        setLoadingWotsProjectId(projectId);
        const query = terminalStationId
          ? `?station_id=${encodeURIComponent(terminalStationId)}`
          : "";
        if (loadScopeOptions) {
          const [res, scopeRes, rollRes]: any = await Promise.all([
            apiFetch(`/api/production/terminal/projects/${encodeURIComponent(projectId)}/wots${query}`),
            apiFetch(`/api/production/terminal/projects/${encodeURIComponent(projectId)}/scope-options`),
            apiFetch(`/api/production/scope-rollup/${encodeURIComponent(projectId)}`),
          ]);
          if (res?.ok) {
            const wots = unwrapArray(res, "wots");
            setWotsByProjectId((prev) => ({ ...prev, [projectId]: wots }));
          }
          if (scopeRes?.ok) {
            const scopeData = scopeRes.data || scopeRes;
            setScopeStations(Array.isArray(scopeData.stations) ? scopeData.stations : []);
            setScopeProcesses(Array.isArray(scopeData.processes) ? scopeData.processes : []);
          }
          if (rollRes?.ok) {
            setScopeRollup(rollRes.data || rollRes);
          }
        } else {
          const res: any = await apiFetch(
            `/api/production/terminal/projects/${encodeURIComponent(projectId)}/wots${query}`,
          );
          if (res?.ok) {
            const wots = unwrapArray(res, "wots");
            setWotsByProjectId((prev) => ({ ...prev, [projectId]: wots }));
          }
        }
      } catch (err) {
        console.error("Failed loading project WOTs:", err);
      } finally {
        setLoadingWotsProjectId((prev) => (prev === projectId ? null : prev));
      }
    },
    [terminalStationId, isOffline],
  );

  // Load Daily Records
  const loadWotRecords = useCallback(
    async (wotId: string, projectIdOverride?: string) => {
      const targetProjId = projectIdOverride || selectedProjectId;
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
        console.error("Failed loading WOT records:", err);
      } finally {
        setLoadingRecords(false);
      }
    },
    [isOffline, selectedProjectId],
  );

  useEffect(() => {
    if (selectedProjectId) {
      loadProjectWots(selectedProjectId, true);
    } else {
      setScopeStations([]);
      setScopeProcesses([]);
      setScopeRollup(null);
    }
  }, [selectedProjectId, loadProjectWots]);

  useEffect(() => {
    if (selectedWotId || selectedProjectId) {
      loadWotRecords(selectedWotId, selectedProjectId);
    } else {
      setWotRecords([]);
    }
  }, [selectedWotId, selectedProjectId, loadWotRecords]);

  // Selection Navigation Helpers
  const openProjectDocument = useCallback(
    (projectId: string, wotId = "") => {
      setSelectedProjectId(projectId);
      setSelectedWotId(wotId);
      setActiveSurface("DOCUMENT");
    },
    [],
  );

  const handleSelectProject = useCallback((projectId: string) => {
    setSelectedProjectId(projectId);
    setSelectedWotId("");
    setWotRecords([]);
  }, []);

  const handleSelectWot = useCallback((wotId: string) => {
    setSelectedWotId(wotId);
  }, []);

  // Merged Project Dataset (Combines Command Center Committed Orders + Terminal Daily Telemetry)
  const unifiedProjects = useMemo<UnifiedProject[]>(() => {
    const termMap = new Map<string, TerminalProject>();
    for (const tp of terminalProjects) {
      termMap.set(String(tp.id), tp);
    }

    const blockedProjectIds = new Set<string>();
    for (const ndp of activeNdps) {
      if (ndp?.project_id) blockedProjectIds.add(String(ndp.project_id));
    }
    for (const w of commandData?.active_wots || []) {
      if (String(w?.status || "").toUpperCase() === "BLOCKED_NDP" && w?.project_id) {
        blockedProjectIds.add(String(w.project_id));
      }
    }

    const merged = new Map<string, UnifiedProject>();

    // 1. Committed Projects from Command Center
    for (const p of commandData?.active_projects || []) {
      if (isNonMfgProjectItem(p)) continue;
      if (p.bop_status !== "AUTHORIZED") continue;
      const isFin = p.status === "COMPLETED" || p.status === "FINISHED";
      if (!p.is_master_set && !isFin) continue;

      const tp = termMap.get(String(p.id));
      const isBlocked = blockedProjectIds.has(String(p.id));
      const hasRunningWot =
        Number(p.completed_bop_count || 0) > 0 ||
        Number(p.overall_progress || 0) > 0 ||
        Number(tp?.today_record_count || 0) > 0;

      let bucket: ProjectWorkflowBucket = "QUEUED";
      if (isFin) bucket = "COMPLETED_FGR";
      else if (isBlocked) bucket = "BLOCKED_NDP";
      else if (hasRunningWot) bucket = "RUNNING";

      merged.set(String(p.id), {
        id: String(p.id),
        name: p.name,
        spk_number: p.spk_number || "",
        customer_name: p.customer_name || tp?.customer || "Manufacturing Client",
        qty: Number(p.qty || tp?.qty || 1),
        lot_size: Number(p.lot_size || 10),
        uom: p.uom || "PCS",
        start_date: p.start_date || null,
        due_date: p.due_date || tp?.due_date || null,
        urgency: p.urgency || "NORMAL",
        priority: Number(p.priority || 0),
        status: p.status || "IN_PRODUCTION",
        bop_status: p.bop_status,
        is_master_set: Boolean(p.is_master_set),
        overall_progress: Math.min(100, Math.max(0, Number(p.overall_progress || 0))),
        risk_level: p.risk_level || "ON_TRACK",
        wot_count: Number(p.wot_count ?? tp?.total_wots ?? 0),
        completed_wot_count: Number(p.completed_wot_count ?? tp?.completed_wots ?? 0),
        active_wots: Number(tp?.active_wots ?? Math.max(0, Number(p.wot_count || 0) - Number(p.completed_wot_count || 0))),
        bop_count: Number(p.bop_count || 0),
        completed_bop_count: Number(p.completed_bop_count || 0),
        today_record_count: Number(tp?.today_record_count || 0),
        total_record_count: Number(tp?.total_record_count || 0),
        issue_count: Number(tp?.issue_count || 0),
        open_issue_count: Number(tp?.open_issue_count || 0),
        completed_at: p.completed_at || null,
        fgr_number: p.fgr_number || null,
        fgr: p.fgr || null,
        lifecycle_stage: tp?.lifecycle_stage || null,
        bucket,
      });
    }

    // 2. Include any terminal-visible project not yet returned in commandData
    for (const tp of terminalProjects) {
      if (merged.has(String(tp.id)) || isNonMfgProjectItem(tp)) continue;
      const isFin = tp.status === "COMPLETED" || tp.status === "FINISHED";
      const isBlocked = blockedProjectIds.has(String(tp.id));
      let bucket: ProjectWorkflowBucket = "QUEUED";
      if (isFin) bucket = "COMPLETED_FGR";
      else if (isBlocked) bucket = "BLOCKED_NDP";
      else if (Number(tp.today_record_count || 0) > 0 || Number(tp.active_wots || 0) > 0) bucket = "RUNNING";

      const completed = Number(tp.completed_wots || 0);
      const total = Number(tp.total_wots || 0);
      merged.set(String(tp.id), {
        id: String(tp.id),
        name: tp.name,
        spk_number: tp.spk_number || "",
        customer_name: tp.customer || "Manufacturing Client",
        qty: Number(tp.qty || 1),
        lot_size: 10,
        uom: "PCS",
        start_date: null,
        due_date: tp.due_date || null,
        urgency: "NORMAL",
        priority: 0,
        status: tp.status || "IN_PRODUCTION",
        bop_status: "AUTHORIZED",
        is_master_set: true,
        overall_progress: total > 0 ? Math.round((completed / total) * 100) : 0,
        risk_level: "ON_TRACK",
        wot_count: total,
        completed_wot_count: completed,
        active_wots: Number(tp.active_wots || 0),
        bop_count: 0,
        completed_bop_count: 0,
        today_record_count: Number(tp.today_record_count || 0),
        total_record_count: Number(tp.total_record_count || 0),
        issue_count: Number(tp.issue_count || 0),
        open_issue_count: Number(tp.open_issue_count || 0),
        lifecycle_stage: tp.lifecycle_stage || null,
        bucket,
      });
    }

    return Array.from(merged.values());
  }, [commandData, terminalProjects, activeNdps]);

  const activeProjects = useMemo(
    () => unifiedProjects.filter((p) => p.bucket !== "COMPLETED_FGR"),
    [unifiedProjects],
  );

  const finishedProjects = useMemo(
    () => unifiedProjects.filter((p) => p.bucket === "COMPLETED_FGR"),
    [unifiedProjects],
  );

  const selectedProject = useMemo(
    () => unifiedProjects.find((p) => p.id === selectedProjectId) || null,
    [unifiedProjects, selectedProjectId],
  );

  const selectedProjectWots = useMemo(
    () => (selectedProjectId ? wotsByProjectId[selectedProjectId] || [] : []),
    [selectedProjectId, wotsByProjectId],
  );

  const selectedWotObj = useMemo(
    () => selectedProjectWots.find((w) => w.id === selectedWotId) || null,
    [selectedProjectWots, selectedWotId],
  );

  // Pending offline Daily Records for current selected WOT or Project
  const pendingOfflineRecords = useMemo<DailyRecordEntry[]>(() => {
    if (!selectedProjectId && !selectedWotId) return [];
    return syncQueue
      .filter((ev) => {
        if (ev.url !== "/api/production/terminal/daily-records" || ev.method !== "POST") return false;
        if (selectedWotId) return ev.body?.wot_id === selectedWotId;
        return ev.body?.project_id === selectedProjectId;
      })
      .map((ev) => ({
        id: `offline-${ev.id}`,
        project_id: ev.body.project_id,
        wot_id: ev.body.wot_id,
        wo_number: ev.body.wo_number || null,
        wot_number: selectedWotObj?.display_wot_number || null,
        scope: ev.body.scope || "PROCESS",
        station_id: ev.body.station_id || null,
        station_name: ev.body.station_name || null,
        process_step_id: ev.body.process_step_id || null,
        process_name: ev.body.process_name || null,
        process_step_sequence: ev.body.process_step_sequence ?? null,
        progress_pct: ev.body.progress_pct ?? null,
        blocker_flag: ev.body.blocker_flag ? 1 : 0,
        record_date: ev.body.record_date,
        activity: ev.body.activity,
        issue: ev.body.issue || null,
        has_issue: ev.body.issue || ev.body.blocker_flag ? 1 : 0,
        reported_by: ev.body.reported_by || operatorName,
        is_offline_pending: true,
      }))
      .reverse();
  }, [syncQueue, selectedWotId, selectedProjectId, selectedWotObj, operatorName]);

  // Actions
  const handleManualSync = async () => {
    await syncPendingRequests();
    await loadWorkspaceData(false);
    if (selectedProjectId) await loadProjectWots(selectedProjectId, true);
    if (selectedWotId || selectedProjectId) await loadWotRecords(selectedWotId, selectedProjectId);
  };

  const handleSubmitDailyRecord = async ({
    station_id,
    process_step_id,
    progress_pct,
    blocker_flag,
    record_date,
    activity,
    issue,
  }: {
    scope?: DailyRecordScope;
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
    if (!selectedWotObj) {
      showToast("Select a WOT first to log a process daily record.", "error");
      return false;
    }
    if (!process_step_id) {
      showToast("Select a target Process step first.", "error");
      return false;
    }

    const matchedProcess = scopeProcesses.find((p) => p.id === process_step_id);
    const resolvedStationId =
      station_id || matchedProcess?.station_id || selectedWotObj?.current_station_id || terminalStationId || null;

    const payload = {
      scope: "PROCESS" as DailyRecordScope,
      project_id: resolvedProjectId,
      wot_id: selectedWotObj.id,
      wo_number: selectedWotObj.wo_number || null,
      station_id: resolvedStationId,
      station_name: matchedProcess?.station_name || null,
      process_step_id,
      process_name: matchedProcess?.process_name || null,
      process_step_sequence: matchedProcess?.step_sequence ?? null,
      progress_pct: progress_pct ?? null,
      blocker_flag: Boolean(blocker_flag || issue?.trim()),
      record_date,
      activity,
      issue: issue || null,
      reported_by: operatorName,
    };

    if (isOffline) {
      await queueRequest("/api/production/terminal/daily-records", "POST", payload);
      showToast("Offline mode: Process daily record queued for sync.", "success");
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
        showToast(bodyData?.message || res?.message || "Process daily log saved.", "success");
        await Promise.all([
          loadWotRecords(selectedWotObj.id, resolvedProjectId),
          loadProjectWots(resolvedProjectId, true),
          loadWorkspaceData(true),
        ]);
        return true;
      }
      throw new Error(bodyData?.error || res?.error || "Failed to save process daily log");
    } catch (err: any) {
      showToast(err.message || "Failed to save process daily log", "error");
      return false;
    } finally {
      setIsSubmittingRecord(false);
    }
  };

  const handleSubmitBatchDailyRecords = async ({
    record_date,
    entries,
  }: {
    record_date: string;
    entries: BatchDailyRecordItem[];
  }): Promise<boolean> => {
    const resolvedProjectId = selectedWotObj?.project_id || selectedProjectId;
    if (!resolvedProjectId || !selectedWotObj) {
      showToast("Select a Project and WOT before submitting batch process logs.", "error");
      return false;
    }
    const validEntries = entries.filter(
      (e) => Boolean(e.process_step_id) && Boolean(e.activity?.trim()),
    );
    if (validEntries.length === 0) {
      showToast("Enter activity for at least one process row.", "error");
      return false;
    }

    if (isOffline) {
      for (const entry of validEntries) {
        const matchedProcess = scopeProcesses.find((p) => p.id === entry.process_step_id);
        await queueRequest("/api/production/terminal/daily-records", "POST", {
          scope: "PROCESS",
          project_id: resolvedProjectId,
          wot_id: selectedWotObj.id,
          wo_number: selectedWotObj.wo_number || null,
          station_id:
            entry.station_id ||
            matchedProcess?.station_id ||
            selectedWotObj.current_station_id ||
            terminalStationId ||
            null,
          station_name: matchedProcess?.station_name || null,
          process_step_id: entry.process_step_id,
          process_name: matchedProcess?.process_name || null,
          process_step_sequence: matchedProcess?.step_sequence ?? null,
          progress_pct: entry.progress_pct ?? null,
          blocker_flag: Boolean(entry.blocker_flag || entry.issue?.trim()),
          record_date: entry.record_date || record_date,
          activity: entry.activity.trim(),
          issue: entry.issue?.trim() || null,
          reported_by: operatorName,
        });
      }
      showToast(`Offline mode: Queued ${validEntries.length} process daily log(s).`, "success");
      return true;
    }

    try {
      setIsSubmittingRecord(true);
      const res: any = await apiFetch("/api/production/terminal/daily-records/batch", {
        method: "POST",
        body: JSON.stringify({
          project_id: resolvedProjectId,
          wot_id: selectedWotObj.id,
          record_date,
          reported_by: operatorName,
          entries: validEntries.map((entry) => {
            const matchedProcess = scopeProcesses.find((p) => p.id === entry.process_step_id);
            return {
              process_step_id: entry.process_step_id,
              station_id: entry.station_id || matchedProcess?.station_id || null,
              progress_pct: entry.progress_pct ?? null,
              blocker_flag: Boolean(entry.blocker_flag || entry.issue?.trim()),
              record_date: entry.record_date || record_date,
              activity: entry.activity.trim(),
              issue: entry.issue?.trim() || null,
            };
          }),
        }),
      });
      const bodyData = res?.data && typeof res.data === "object" ? res.data : res;
      if (res?.ok || bodyData?.success) {
        showToast(
          bodyData?.message ||
            res?.message ||
            `Saved ${validEntries.length} process daily log(s).`,
          "success",
        );
        await Promise.all([
          loadWotRecords(selectedWotObj.id, resolvedProjectId),
          loadProjectWots(resolvedProjectId, true),
          loadWorkspaceData(true),
        ]);
        return true;
      }
      throw new Error(bodyData?.error || res?.error || "Failed to save batch process logs");
    } catch (err: any) {
      showToast(err.message || "Failed to save batch process logs", "error");
      return false;
    } finally {
      setIsSubmittingRecord(false);
    }
  };

  const handleCompleteWot = async (wot: TerminalWot) => {
    try {
      setIsCompletingWot(true);
      const res: any = await apiFetch(
        `/api/production/terminal/wots/${encodeURIComponent(wot.id)}/complete`,
        {
          method: "POST",
          body: JSON.stringify({ operator_name: operatorName }),
        },
      );
      const bodyData = res?.data && typeof res.data === "object" ? res.data : res;
      if (res?.ok || bodyData?.success) {
        showToast(
          bodyData?.message || res?.message || `WOT ${wot.display_wot_number} marked as completed.`,
          "success",
        );
        await Promise.all([loadProjectWots(wot.project_id, true), loadWorkspaceData(true)]);
      } else {
        throw new Error(bodyData?.error || res?.error || "Failed to mark WOT completed");
      }
    } catch (err: any) {
      showToast(err.message || "Failed to complete WOT", "error");
    } finally {
      setIsCompletingWot(false);
    }
  };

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
        const reqCode = bodyData?.request_code || bodyData?.data?.request_code || res.request_code || "FR";
        showToast(bodyData?.message || res.message || `Floor Request [${reqCode}] submitted.`, "success");
        setFrTitle("");
        setFrDesc("");
        setFrQty("");
        setFrPhotoUrl("");
        loadWorkspaceData(true);
      } else {
        throw new Error(bodyData?.error || res.error || "Failed to submit floor request");
      }
    } catch (err: any) {
      showToast(err.message || "Failed to submit floor request", "error");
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
        showToast(bodyData?.message || res.message || "Material receipt confirmed.", "success");
        loadWorkspaceData(true);
      } else {
        throw new Error(bodyData?.error || res.error || "Failed to close floor request");
      }
    } catch (err: any) {
      showToast(err.message || "Failed to close floor request", "error");
    } finally {
      setClosingFrId(null);
    }
  };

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
        await loadWorkspaceData(true);
        if (selectedProjectId) await loadProjectWots(selectedProjectId, true);
        if (selectedWotId || selectedProjectId) await loadWotRecords(selectedWotId, selectedProjectId);
      } else {
        throw new Error(bodyData?.error || res.error || "Failed to trigger NDP");
      }
    } catch (err: any) {
      showToast(err.message || "Failed to trigger NDP", "error");
    } finally {
      setIsSubmittingNdp(false);
    }
  };

  const handleJumpToIssueNdp = useCallback(
    (record?: DailyRecordEntry) => {
      if (record) {
        const matchedIssue: DailyIssueEntry = {
          ...record,
          project_name: unifiedProjects.find((p) => p.id === record.project_id)?.name || undefined,
          display_wot_number: record.wot_number || selectedWotObj?.display_wot_number || undefined,
          machine_id: selectedWotObj?.machine_id || undefined,
        };
        setLinkedDailyRecord(matchedIssue);
        setNdpProjectId(record.project_id || "");
        if (selectedWotObj?.machine_id) {
          setNdpMachineId(selectedWotObj.machine_id);
        }
        const wotRef = record.wot_number || selectedWotObj?.display_wot_number || record.wot_id || "WOT";
        const woRef = record.wo_number ? ` / WO ${record.wo_number}` : "";
        setNdpDesc(`[Daily Record ${record.record_date} · ${wotRef}${woRef}] ${record.issue || ""}`);
      }
      setActiveSurface("ISSUES_NDP");
    },
    [unifiedProjects, selectedWotObj],
  );

  const handleResumeStopLine = useCallback(
    async (stopId: string, stationId: string) => {
      try {
        const res = await apiFetch(
          `/api/production/stop-line/${stopId}/resume`,
          { method: "POST" },
          user?.username,
        );
        if (res.ok) {
          showToast(`Station ${stationId} resumed successfully.`, "success");
          loadWorkspaceData(false);
        } else {
          showToast("Failed to resume station", "error");
        }
      } catch {
        showToast("Failed to resume station", "error");
      }
    },
    [user?.username, showToast, loadWorkspaceData],
  );

  const handleOpenProjectFgr = useCallback(
    async (proj: UnifiedProject) => {
      setIsOpeningFgrId(proj.id);
      try {
        if (proj.fgr) {
          setSelectedFgrProject(proj);
          setSelectedFgrDoc(proj.fgr);
          return;
        }
        const res = await apiFetch(
          `/api/production/projects/${proj.id}/execution-summary`,
          {},
          user?.username,
        );
        if (res.ok && res.data?.fgr) {
          setSelectedFgrProject(proj);
          setSelectedFgrDoc(res.data.fgr);
        } else {
          setSelectedFgrProject(proj);
          setSelectedFgrDoc({
            fgr_number: proj.fgr_number || `FGR-${proj.spk_number || proj.id}`,
            project_id: proj.id,
            project_name: proj.name,
            spk_number: proj.spk_number,
            customer: proj.customer_name,
            qty_inspected: proj.qty,
            qty_passed: proj.qty,
            qty_rejected: 0,
            inspected_at: proj.completed_at || new Date().toISOString(),
            inspector_id: "USR-PROD",
            notes: "Completed via Shop Floor",
          });
        }
      } catch {
        showToast("Failed to load FGR document", "error");
      } finally {
        setIsOpeningFgrId(null);
      }
    },
    [user?.username, showToast],
  );

  // Derived Collections & Options
  const safeStations = useMemo(() => (Array.isArray(stations) ? stations : []), [stations]);
  const safeMachines = useMemo(() => (Array.isArray(machines) ? machines : []), [machines]);
  const safeRequests = useMemo(() => (Array.isArray(myRequests) ? myRequests : []), [myRequests]);
  const safeNdps = useMemo(() => (Array.isArray(activeNdps) ? activeNdps : []), [activeNdps]);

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
    const recordsToday = unifiedProjects.reduce(
      (sum, p) => sum + Number(p.today_record_count || 0),
      0,
    );
    const totalActiveWots = unifiedProjects.reduce(
      (sum, p) => sum + Number(p.active_wots || 0),
      0,
    );
    const totalWots = unifiedProjects.reduce(
      (sum, p) => sum + Number(p.wot_count || 0),
      0,
    );
    return { recordsToday, totalActiveWots, totalWots };
  }, [unifiedProjects]);

  const kpi = commandData?.kpi || {
    running_wots_count: 0,
    queued_wots_count: 0,
    total_active_wip_units: 0,
    active_line_stops_count: 0,
  };

  return {
    user,
    operatorName,
    workspaceMode,
    activeSurface,
    setActiveSurface,
    directoryViewMode,
    setDirectoryViewMode,
    pinnedProjectIds,
    togglePinProject,
    isLoading,
    loadWorkspaceData,
    unifiedProjects,
    activeProjects,
    finishedProjects,
    kpi,
    terminalTotals,
    fleetSummary,
    openRequestsCount,
    checklistSummary,
    activeLineStops: commandData?.active_line_stops || [],
    handleResumeStopLine,
    terminalStationId,
    setTerminalStationId,
    stationOptions,
    machineOptions,
    selectedProjectId,
    selectedProject,
    selectedWotId,
    selectedProjectWots,
    selectedWotObj,
    wotsByProjectId,
    loadingWotsProjectId,
    loadProjectWots,
    openProjectDocument,
    handleSelectProject,
    handleSelectWot,
    scopeStations,
    scopeProcesses,
    scopeRollup,
    wotRecords,
    loadingRecords,
    pendingOfflineRecords,
    isSubmittingRecord,
    isCompletingWot,
    handleSubmitDailyRecord,
    handleSubmitBatchDailyRecords,
    handleCompleteWot,
    genealogyWot,
    setGenealogyWot,
    isOffline,
    syncQueue,
    isSyncing,
    handleManualSync,
    dailyIssues,
    issueSummary,
    activeNdps: safeNdps,
    ndpCategory,
    setNdpCategory,
    ndpProjectId,
    setNdpProjectId,
    ndpMachineId,
    setNdpMachineId,
    ndpSeverity,
    setNdpSeverity,
    ndpDesc,
    setNdpDesc,
    linkedDailyRecord,
    setLinkedDailyRecord,
    isSubmittingNdp,
    handleSubmitNDP,
    handleJumpToIssueNdp,
    frType,
    setFrType,
    frCategory,
    setFrCategory,
    frTitle,
    setFrTitle,
    frQty,
    setFrQty,
    frUnit,
    setFrUnit,
    frMachineId,
    setFrMachineId,
    frDesc,
    setFrDesc,
    frPhotoUrl,
    setFrPhotoUrl,
    isSubmittingFr,
    handleSubmitFloorRequest,
    requests: safeRequests,
    closingFrId,
    handleCloseFloorRequest,
    machines: safeMachines,
    selectedFgrProject,
    setSelectedFgrProject,
    selectedFgrDoc,
    setSelectedFgrDoc,
    isOpeningFgrId,
    handleOpenProjectFgr,
  };
}
