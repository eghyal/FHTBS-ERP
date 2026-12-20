import React, { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  CalendarRange,
  ShieldCheck,
  Layers,
  FolderKanban,
  Activity,
  CheckCircle2,
  ArrowRight,
  SlidersHorizontal,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { useSmoothScroll } from "@/shared/contexts/SmoothScrollContext";
import { useInterval } from "@/hooks/useInterval";
import { apiFetch } from "@/utils/api";
import { isNonMfgProject } from "@/utils/projectHelpers";
import { Button } from "@/shared/ui/Button";
import { Select } from "@/shared/ui/Select";
import { SegmentedTabs } from "@/shared/ui/Tabs";
import { PageHeader } from "@/shared/components/PageHeader";
import { cn } from "@/utils/format";
import { PpicAllocationsTab } from "@/features/ppic/components/PpicAllocationsTab";
import { Isa95GateHealthTab } from "@/features/ppic/components/Isa95GateHealthTab";
import { ProductionProjectPickerModal } from "@/features/ppic/components/workspace/ProductionProjectPickerModal";
import { ProductionSummaryBar } from "@/features/ppic/components/workspace/ProductionSummaryBar";
import { ProductionGanttCanvas } from "@/features/ppic/components/workspace/ProductionGanttCanvas";
import { ProductionStageSummaryTable } from "@/features/ppic/components/workspace/ProductionStageSummaryTable";
import {
  ProductionTelemetryModal,
  type ProductionTelemetryTab,
} from "@/features/ppic/components/workspace/ProductionTelemetryModal";

type PpicHubTab = "schedule" | "allocations" | "isa95";

export interface TaktSummary {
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
}

export interface ActiveProjectItem {
  id: string;
  name: string;
  spk_number: string;
  customer_name: string;
  qty: number;
  lot_size: number;
  is_master_set: boolean;
  due_date: string;
  start_date?: string;
  urgency: string;
  priority: number;
  status: string;
  bop_status?: string;
  wot_count: number;
  completed_wot_count: number;
  bop_count: number;
  completed_bop_count: number;
  overall_progress: number;
  risk_level: "ON_TRACK" | "AT_RISK" | "CRITICAL_DELAY";
  estimated_completion_date?: string;
  uom?: string;
  takt_summary?: TaktSummary;
}

export interface GanttBopBar {
  id: string;
  step_sequence: number;
  process_name: string;
  station_name: string;
  node_type?: string;
  is_qc_gate?: boolean;
  qc_params_count?: number;
  cycle_time_minutes?: number;
  status: string;
  start_date: string;
  end_date: string;
}

export interface GanttProcurementBar {
  id: string;
  label: string;
  doc_ref: string;
  status: string;
  start_date: string;
  end_date: string;
  need_date: string;
  wot_lot_range: string;
}

export interface MaterialReadinessStationCell {
  station_name: string;
  processes_count: number;
  qc_gates_count: number;
  wave_ref: string;
  wave_status: string;
  wave_eta: string;
  station_start: string;
  delay_days: number;
  warehouse_readiness_pct?: number;
  is_warehouse_short?: boolean;
  readiness_status: "READY" | "PO_DELAY_RISK" | "STAGED_ON_TIME";
}

export interface QcLoadSummary {
  qc_gates_count: number;
  total_qc_params: number;
  wot_qc_hours: number;
  order_qc_hours: number;
  qc_share_pct: number;
  is_qc_bottleneck: boolean;
}

export interface GanttPipelineItem {
  project_id: string;
  project_name: string;
  spk_number: string;
  customer_name: string;
  bop_status: string;
  is_master_set: boolean;
  risk_level: "ON_TRACK" | "AT_RISK" | "CRITICAL_DELAY";
  overall_progress: number;
  qty: number;
  uom: string;
  lot_size: number;
  wot_count: number;
  production_start: string;
  production_end: string;
  due_date: string;
  bop_bars: GanttBopBar[];
  procurement_bars: GanttProcurementBar[];
  qc_load_summary?: QcLoadSummary;
  material_readiness_matrix?: MaterialReadinessStationCell[];
  takt_summary?: TaktSummary;
}

function shiftIsoDays(isoStr: string, addDays: number): string {
  if (!isoStr || addDays === 0) return isoStr;
  const d = new Date(`${String(isoStr).slice(0, 10)}T00:00:00Z`);
  if (isNaN(d.getTime())) return isoStr;
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toISOString().slice(0, 10);
}

export interface StationLoadItem {
  stationId: string;
  stationName: string;
  loadPercentage: number;
  isOverloaded?: boolean;
  queuedProjectsCount: number;
}

interface CommandCenterData {
  kpi: {
    total_active_projects_count: number;
    needs_setup_projects_count: number;
    in_progress_projects_count: number;
    awaiting_bop_projects_count?: number;
    takt_deficit_projects_count?: number;
    overall_confidence_score: number;
  };
  active_projects: ActiveProjectItem[];
  station_loads: StationLoadItem[];
  gantt_pipeline?: GanttPipelineItem[];
}

export function PpicPlanningHub() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { showToast } = useToast();
  const { refreshScrollTrigger } = useSmoothScroll();

  const rawTab = searchParams.get("tab");
  const activeTab: PpicHubTab =
    rawTab === "allocations" || rawTab === "isa95" ? rawTab : "schedule";

  const setActiveTab = useCallback(
    (nextTab: PpicHubTab) => {
      const next = new URLSearchParams(searchParams);
      if (nextTab === "schedule") {
        next.delete("tab");
      } else {
        next.set("tab", nextTab);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const [data, setData] = useState<CommandCenterData | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Selected project & Floating Window States
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => searchParams.get("project_id") || "",
  );
  const [isProjectPickerOpen, setIsProjectPickerOpen] = useState(false);
  const [telemetryModalTab, setTelemetryModalTab] =
    useState<ProductionTelemetryTab | null>(null);

  // Gantt Controls
  const [ganttTrackFilter, setGanttTrackFilter] = useState<
    "ALL" | "PRODUCTION" | "PROCUREMENT"
  >("ALL");
  const [ganttHorizonDays, setGanttHorizonDays] = useState<number>(21);
  const [vendorDelaySimDays, setVendorDelaySimDays] = useState<number>(0);
  const [showAllProjectsOnGantt, setShowAllProjectsOnGantt] = useState(false);
  const [expandedGanttProjects, setExpandedGanttProjects] = useState<
    Record<string, boolean>
  >({});

  const ganttSectionRef = useRef<HTMLDivElement>(null);

  const fetchPlanningData = useCallback(async (isBackground: unknown = false) => {
    const background = isBackground === true;
    if (!background) {
      setIsLoading(true);
    }
    try {
      const res = await apiFetch(
        "/api/production/command-center",
        { silent: background },
        user?.username,
      );
      if (res.ok && res.data) {
        const payload = res.data.data || res.data;
        setData(payload);
      }
    } catch (err) {
      console.error(err);
      if (!background) {
        showToast("Failed to load Production Plan data", "error");
      }
    } finally {
      if (!background) {
        setIsLoading(false);
      }
    }
  }, [user?.username, showToast]);

  useEffect(() => {
    fetchPlanningData();
  }, [fetchPlanningData]);

  useInterval(() => fetchPlanningData(true), 25000);

  useEffect(() => {
    if (!isLoading) {
      refreshScrollTrigger();
    }
  }, [isLoading, activeTab, refreshScrollTrigger]);

  const mfgProjects = useMemo(() => {
    if (!data?.active_projects) return [];
    return data.active_projects.filter((p) => !isNonMfgProject(p));
  }, [data?.active_projects]);

  const activeMfgProjects = useMemo(
    () =>
      mfgProjects.filter(
        (p) => p.status !== "COMPLETED" && p.status !== "FINISHED",
      ),
    [mfgProjects],
  );

  // Ensure an active project is selected by default
  useEffect(() => {
    if (mfgProjects.length === 0) return;
    if (
      selectedProjectId &&
      mfgProjects.some((p) => p.id === selectedProjectId)
    ) {
      return;
    }
    const preferred =
      activeMfgProjects.find((p) => p.bop_status === "AUTHORIZED") ||
      activeMfgProjects[0] ||
      mfgProjects[0];
    if (preferred) {
      setSelectedProjectId(preferred.id);
    }
  }, [mfgProjects, activeMfgProjects, selectedProjectId]);

  const selectedProject = useMemo(
    () => mfgProjects.find((p) => p.id === selectedProjectId) || null,
    [mfgProjects, selectedProjectId],
  );

  const handleSelectProject = useCallback(
    (projectId: string) => {
      setSelectedProjectId(projectId);
      setVendorDelaySimDays(0);
      const next = new URLSearchParams(searchParams);
      if (projectId) {
        next.set("project_id", projectId);
      } else {
        next.delete("project_id");
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  // Compute Gantt Date Window & Columns (including Vendor Delay Impact Simulation)
  const ganttTimeline = useMemo(() => {
    const rawItems = (data?.gantt_pipeline || []).filter(
      (g) => g.bop_status === "AUTHORIZED",
    );

    const items = rawItems.map((it) => {
      if (vendorDelaySimDays <= 0) return it;
      const shiftedProcBars = it.procurement_bars.map((pb) => {
        const isReceived =
          pb.status === "GRN_RECEIVED" || pb.status === "READY";
        if (isReceived) return pb;
        return {
          ...pb,
          end_date: shiftIsoDays(pb.end_date, vendorDelaySimDays),
        };
      });

      const firstWaveEta = shiftedProcBars[0]?.end_date;
      const origStartMs = new Date(`${it.production_start}T00:00:00Z`).getTime();
      const simEtaMs = firstWaveEta
        ? new Date(`${firstWaveEta}T00:00:00Z`).getTime()
        : origStartMs;
      const cascadePushDays =
        !isNaN(origStartMs) && !isNaN(simEtaMs) && simEtaMs > origStartMs
          ? Math.max(0, Math.round((simEtaMs - origStartMs) / 86400000))
          : vendorDelaySimDays;

      const simProdStart = shiftIsoDays(it.production_start, cascadePushDays);
      const simProdEnd = shiftIsoDays(it.production_end, cascadePushDays);
      const dueMs = new Date(`${it.due_date}T00:00:00Z`).getTime();
      const simEndMs = new Date(`${simProdEnd}T00:00:00Z`).getTime();
      const simRisk: "ON_TRACK" | "AT_RISK" | "CRITICAL_DELAY" =
        !isNaN(dueMs) && !isNaN(simEndMs) && simEndMs > dueMs
          ? "CRITICAL_DELAY"
          : cascadePushDays > 0
            ? "AT_RISK"
            : it.risk_level;

      const shiftedBopBars = it.bop_bars.map((bb) => ({
        ...bb,
        start_date: shiftIsoDays(bb.start_date, cascadePushDays),
        end_date: shiftIsoDays(bb.end_date, cascadePushDays),
      }));

      const shiftedMatrix = (it.material_readiness_matrix || []).map(
        (cell) => {
          if (cell.readiness_status === "READY") return cell;
          const nextEta = shiftIsoDays(cell.wave_eta, vendorDelaySimDays);
          const stMs = new Date(`${cell.station_start}T00:00:00Z`).getTime();
          const nextEtaMs = new Date(`${nextEta}T00:00:00Z`).getTime();
          const nextDelay =
            !isNaN(stMs) && !isNaN(nextEtaMs)
              ? Math.max(0, Math.round((nextEtaMs - stMs) / 86400000))
              : cell.delay_days + vendorDelaySimDays;
          return {
            ...cell,
            wave_eta: nextEta,
            delay_days: nextDelay,
            readiness_status: (nextDelay > 0
              ? "PO_DELAY_RISK"
              : "STAGED_ON_TIME") as "READY" | "PO_DELAY_RISK" | "STAGED_ON_TIME",
          };
        },
      );

      return {
        ...it,
        production_start: simProdStart,
        production_end: simProdEnd,
        risk_level: simRisk,
        procurement_bars: shiftedProcBars,
        bop_bars: shiftedBopBars,
        material_readiness_matrix: shiftedMatrix,
      };
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const startMs = today.getTime() - 4 * 86400000;
    const totalDays = Math.max(14, ganttHorizonDays);
    const endMs = startMs + totalDays * 86400000;

    const days: {
      dateStr: string;
      label: string;
      dayNum: string;
      isToday: boolean;
      isWeekend: boolean;
    }[] = [];
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(startMs + i * 86400000);
      const iso = d.toISOString().slice(0, 10);
      const dow = d.getDay();
      days.push({
        dateStr: iso,
        label: d.toLocaleDateString("en-GB", { month: "short" }),
        dayNum: d.toLocaleDateString("en-GB", { day: "2-digit" }),
        isToday: d.getTime() === today.getTime(),
        isWeekend: dow === 0 || dow === 6,
      });
    }

    const toPct = (dateStr?: string) => {
      if (!dateStr) return 0;
      const ms = new Date(dateStr).getTime();
      if (isNaN(ms)) return 0;
      const pct = ((ms - startMs) / (endMs - startMs)) * 100;
      return Math.max(0, Math.min(100, pct));
    };

    const toBarStyle = (startStr?: string, endStr?: string) => {
      const left = toPct(startStr);
      const right = toPct(endStr);
      const width = Math.max(4, right - left);
      return {
        left: `${Math.min(96, left)}%`,
        width: `${Math.min(100 - Math.min(96, left), width)}%`,
      };
    };

    const todayPct = toPct(today.toISOString().slice(0, 10));

    return { items, days, toPct, toBarStyle, todayPct };
  }, [data?.gantt_pipeline, ganttHorizonDays, vendorDelaySimDays]);

  const selectedPipeline = useMemo(
    () =>
      ganttTimeline.items.find((g) => g.project_id === selectedProjectId) ||
      null,
    [ganttTimeline.items, selectedProjectId],
  );

  const visibleGanttItems = useMemo(() => {
    if (showAllProjectsOnGantt) return ganttTimeline.items;
    return selectedPipeline ? [selectedPipeline] : [];
  }, [showAllProjectsOnGantt, ganttTimeline.items, selectedPipeline]);

  const authorizedCount = useMemo(
    () =>
      mfgProjects.filter(
        (p) =>
          p.bop_status === "AUTHORIZED" &&
          p.status !== "COMPLETED" &&
          p.status !== "FINISHED",
      ).length,
    [mfgProjects],
  );

  const toggleExpandProject = useCallback((projectId: string) => {
    setExpandedGanttProjects((prev) => ({
      ...prev,
      [projectId]: prev[projectId] === undefined ? false : !prev[projectId],
    }));
  }, []);

  return (
    <div className="space-y-4 pb-28 animate-in fade-in duration-300">
      <PageHeader
        title="PRODUCTION PLAN"
        subtitle="Schedule manufacturing orders, align WOT batches with materials, and commit to shop floor"
        icon={<CalendarRange className="w-5 h-5" />}
      />

      {/* Unified ERP Segmented Workspace Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          activeId={activeTab}
          mobileColumns={3}
          onChange={(nextTab: PpicHubTab) => setActiveTab(nextTab)}
          items={[
            {
              id: "schedule",
              label: "MASTER SCHEDULE",
              icon: <CalendarRange />,
              count: authorizedCount,
            },
            {
              id: "allocations",
              label: "MATERIAL ALLOCATIONS",
              icon: <Layers />,
            },
            {
              id: "isa95",
              label: "ISA-95 GATE HEALTH",
              icon: <ShieldCheck />,
            },
          ]}
        />
      </div>

      {activeTab === "allocations" ? (
        <PpicAllocationsTab />
      ) : activeTab === "isa95" ? (
        <Isa95GateHealthTab />
      ) : (
        <div className="space-y-4">
          {/* Manufacturing Project Inline Selector (BOP Pattern) */}
          <div className="bg-white dark:bg-stone-900 rounded-2xl p-4 sm:p-5 border border-stone-200/80 dark:border-stone-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-stone-900 dark:text-stone-100">
                    MANUFACTURING PROJECT
                  </h3>
                  {selectedProject && (
                    <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                      · {selectedProject.spk_number || "NO-SPK"} · {selectedProject.wot_count || 1} WOT batches
                    </span>
                  )}
                  {selectedProject?.bop_status === "AUTHORIZED" ? (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800/60">
                      BOP Authorized
                    </span>
                  ) : selectedProject ? (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200/60 dark:border-amber-800/60">
                      BOP Setup Needed
                    </span>
                  ) : null}
                  {selectedProject?.is_master_set && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 border border-blue-200/60 dark:border-blue-800/60">
                      Committed to Shop Floor
                    </span>
                  )}
                </div>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Select an active work order to schedule production windows, sequence WOT lots, and coordinate shop floor execution.
                </p>
              </div>

              <div className="w-full sm:w-88">
                <Select
                  value={selectedProjectId}
                  onChange={(e) => handleSelectProject(e.target.value)}
                  leftIcon={<FolderKanban className="w-3.5 h-3.5" />}
                  placeholder="Select manufacturing project..."
                  searchPlaceholder="Search SPK, project, or customer..."
                  options={mfgProjects.map((p) => ({
                    value: p.id,
                    label: `${p.spk_number ? `${p.spk_number} · ` : ""}${p.name}`,
                    description: `${p.customer_name || "Internal Order"} · ${p.qty} ${p.uom || "PCS"} · ${p.wot_count || 1} WOTs`,
                    badge: p.is_master_set
                      ? "Committed"
                      : p.bop_status === "AUTHORIZED"
                        ? "BOP Ready"
                        : "Setup Needed",
                    badgeTone: p.is_master_set
                      ? "info"
                      : p.bop_status === "AUTHORIZED"
                        ? "success"
                        : "warning",
                  }))}
                />
              </div>
            </div>
          </div>

          {!selectedProject ? (
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl p-10 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 flex items-center justify-center mx-auto text-stone-500">
                <FolderKanban className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
                  {isLoading
                    ? "Loading Production Schedule..."
                    : "No Manufacturing Project Selected"}
                </h3>
                <p className="text-xs text-stone-500 dark:text-stone-400 max-w-md mx-auto">
                  Please select an active manufacturing project from the dropdown above to inspect production windows, WOT lot batches, and material synchronization.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* 2. Calm Dates, WOT Batches & Status Summary Bar */}
              <ProductionSummaryBar
                project={selectedProject}
                pipeline={selectedPipeline}
                onOpenSetupDetail={() =>
                  navigate(`/ppic/projects/${selectedProject.id}`)
                }
                onOpenTelemetryModal={(tab) =>
                  setTelemetryModalTab(tab || "DIAGNOSTICS")
                }
              />

              {/* 3. Calm Interactive Dual-Track Schedule Gantt */}
              <div ref={ganttSectionRef}>
                <ProductionGanttCanvas
                  items={visibleGanttItems}
                  days={ganttTimeline.days}
                  todayPct={ganttTimeline.todayPct}
                  toPct={ganttTimeline.toPct}
                  toBarStyle={ganttTimeline.toBarStyle}
                  ganttTrackFilter={ganttTrackFilter}
                  onChangeTrackFilter={setGanttTrackFilter}
                  ganttHorizonDays={ganttHorizonDays}
                  onChangeHorizonDays={setGanttHorizonDays}
                  showAllProjects={showAllProjectsOnGantt}
                  onToggleShowAllProjects={() =>
                    setShowAllProjectsOnGantt((prev) => !prev)
                  }
                  allProjectsCount={ganttTimeline.items.length}
                  vendorDelaySimDays={vendorDelaySimDays}
                  expandedGanttProjects={expandedGanttProjects}
                  onToggleExpandProject={toggleExpandProject}
                  onSelectProjectSetup={(pid) =>
                    navigate(`/ppic/projects/${pid}`)
                  }
                  onOpenTelemetryModal={() =>
                    setTelemetryModalTab("DIAGNOSTICS")
                  }
                />
              </div>

              {/* 4. Clean Below-Gantt Stage Schedule & Modal Triggers */}
              <ProductionStageSummaryTable
                project={selectedProject}
                pipeline={selectedPipeline}
                onOpenTelemetryModal={(tab) => setTelemetryModalTab(tab)}
                onOpenProjectSetup={() =>
                  navigate(`/ppic/projects/${selectedProject.id}`)
                }
              />
            </>
          )}
        </div>
      )}

      {/* Floating Centered Project Picker */}
      <ProductionProjectPickerModal
        isOpen={isProjectPickerOpen}
        onClose={() => setIsProjectPickerOpen(false)}
        projects={mfgProjects}
        selectedProjectId={selectedProjectId}
        onSelectProject={handleSelectProject}
        onRefresh={fetchPlanningData}
        isLoading={isLoading}
      />

      {/* Floating Centered Telemetry, Workstation Load & All Orders Modal */}
      <ProductionTelemetryModal
        isOpen={Boolean(telemetryModalTab)}
        activeTab={telemetryModalTab || "DIAGNOSTICS"}
        onChangeTab={(tab) => setTelemetryModalTab(tab)}
        onClose={() => setTelemetryModalTab(null)}
        selectedProject={selectedProject}
        selectedPipeline={selectedPipeline}
        stationLoads={data?.station_loads || []}
        allMfgProjects={mfgProjects}
        vendorDelaySimDays={vendorDelaySimDays}
        onChangeVendorDelaySimDays={setVendorDelaySimDays}
        onSelectProject={handleSelectProject}
        onOpenProjectSetup={(pid) => navigate(`/ppic/projects/${pid}`)}
      />

      {/* Floating Action Dock for PPIC Master Schedule */}
      {activeTab === "schedule" && selectedProject && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border border-stone-200/90 dark:border-stone-800 rounded-2xl shadow-xl px-4 py-2.5 flex items-center gap-2 max-w-[92vw] overflow-x-auto">
          {/* Project Summary Chip */}
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-stone-100 dark:bg-stone-800 text-[11px] font-medium text-stone-600 dark:text-stone-300 shrink-0">
            <span className="font-semibold text-stone-900 dark:text-stone-100 truncate max-w-[140px]">
              {selectedProject.spk_number || selectedProject.name}
            </span>
            <span>·</span>
            <span>{selectedProject.wot_count || 1} WOTs</span>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setTelemetryModalTab("DIAGNOSTICS")}
            leftIcon={<Activity className="w-3.5 h-3.5 text-stone-500" />}
            className="shrink-0 text-xs"
          >
            Capacity & Telemetry
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setTelemetryModalTab("ORDER_QUEUE")}
            leftIcon={<SlidersHorizontal className="w-3.5 h-3.5 text-stone-500" />}
            className="shrink-0 text-xs"
          >
            All Orders
          </Button>

          {selectedProject.is_master_set ? (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/80 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs font-semibold shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Committed to Floor</span>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => navigate(`/ppic/projects/${selectedProject.id}`)}
              rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
              className="shrink-0 text-xs"
            >
              Commit & Setup WOTs
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={fetchPlanningData}
            title="Refresh schedule"
            className="p-1.5 text-stone-500 hover:text-stone-900 shrink-0"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
          </Button>
        </div>
      )}
    </div>
  );
}

export default PpicPlanningHub;
