import React, { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  CalendarRange,
  ShieldCheck,
  Layers,
  FolderKanban,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { isNonMfgProject } from "@/utils/projectHelpers";
import { Button } from "@/components/ui/Button";
import { SegmentedTabs } from "@/components/ui/Tabs";
import { PageHeader } from "@/components/shared/PageHeader";
import { PpicAllocationsTab } from "@/components/erp/ppic/PpicAllocationsTab";
import { Isa95GateHealthTab } from "@/components/erp/ppic/Isa95GateHealthTab";
import {
  ProductionGuidedStepBar,
  type ProductionStepNumber,
} from "@/components/erp/ppic/workspace/ProductionGuidedStepBar";
import { ProductionProjectPickerModal } from "@/components/erp/ppic/workspace/ProductionProjectPickerModal";
import { ProductionSummaryBar } from "@/components/erp/ppic/workspace/ProductionSummaryBar";
import { ProductionGanttCanvas } from "@/components/erp/ppic/workspace/ProductionGanttCanvas";
import { ProductionStageSummaryTable } from "@/components/erp/ppic/workspace/ProductionStageSummaryTable";
import {
  ProductionTelemetryModal,
  type ProductionTelemetryTab,
} from "@/components/erp/ppic/workspace/ProductionTelemetryModal";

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

  const fetchPlanningData = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch(
        "/api/production/command-center",
        {},
        user?.username,
      );
      if (res.ok && res.data) {
        const payload = res.data.data || res.data;
        setData(payload);
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to load Production Plan data", "error");
    } finally {
      setIsLoading(false);
    }
  }, [user?.username, showToast]);

  useEffect(() => {
    fetchPlanningData();
    const interval = setInterval(fetchPlanningData, 25000);
    return () => clearInterval(interval);
  }, [fetchPlanningData]);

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

  const activeStep: ProductionStepNumber = !selectedProject
    ? 1
    : selectedProject.is_master_set
      ? 3
      : 2;

  const toggleExpandProject = useCallback((projectId: string) => {
    setExpandedGanttProjects((prev) => ({
      ...prev,
      [projectId]: prev[projectId] === undefined ? false : !prev[projectId],
    }));
  }, []);

  return (
    <div className="space-y-4 pb-20 animate-in fade-in duration-300">
      <PageHeader
        title="Production Plan"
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
              label: "Master Schedule",
              icon: <CalendarRange />,
              count: authorizedCount,
            },
            {
              id: "allocations",
              label: "Material Allocations",
              icon: <Layers />,
            },
            {
              id: "isa95",
              label: "ISA-95 Gate Health",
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
          {/* 1. Guided 3-Step Production Workflow Bar */}
          <ProductionGuidedStepBar
            activeStep={activeStep}
            hasProject={Boolean(selectedProject)}
            isBopAuthorized={selectedProject?.bop_status === "AUTHORIZED"}
            isCommitted={Boolean(selectedProject?.is_master_set)}
            projectName={selectedProject?.name}
            spkNumber={selectedProject?.spk_number}
            wotCount={selectedProject?.wot_count || 1}
            lotSize={selectedProject?.lot_size || 1}
            projectCount={activeMfgProjects.length}
            isLoading={isLoading}
            onOpenProjectPicker={() => setIsProjectPickerOpen(true)}
            onJumpToGantt={() =>
              ganttSectionRef.current?.scrollIntoView({
                behavior: "smooth",
                block: "start",
              })
            }
            onOpenProjectSetup={() => {
              if (selectedProject) {
                navigate(`/ppic/projects/${selectedProject.id}`);
              } else {
                setIsProjectPickerOpen(true);
              }
            }}
            onRefresh={fetchPlanningData}
          />

          {!selectedProject ? (
            <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl p-10 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 flex items-center justify-center mx-auto text-stone-500">
                <FolderKanban className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
                  {isLoading
                    ? "Loading Production Schedule..."
                    : "Choose a Manufacturing Project"}
                </h3>
                <p className="text-xs text-stone-500 dark:text-stone-400 max-w-md mx-auto">
                  Select an active work order to review production windows, WOT lot batches, and synchronized material waves.
                </p>
              </div>
              {!isLoading && (
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  onClick={() => setIsProjectPickerOpen(true)}
                  leftIcon={<FolderKanban className="w-3.5 h-3.5" />}
                >
                  Open Project Selector ({activeMfgProjects.length})
                </Button>
              )}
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
    </div>
  );
}

export default PpicPlanningHub;
