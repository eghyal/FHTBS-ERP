import React, { useEffect, useState, useMemo, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  CalendarRange,
  Sliders,
  RefreshCw,
  Lock,
  Unlock,
  ShieldCheck,
  ChevronDown,
  ChevronRight,
  ShoppingCart,
  Factory,
  Flag,
  Layers,
  Activity,
  AlertTriangle,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { isNonMfgProject } from "@/utils/projectHelpers";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { StatCard } from "@/components/ui/StatCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { SegmentedTabs } from "@/components/ui/Tabs";
import { SectionCard } from "@/components/ui/SectionCard";
import { FilterToolbar } from "@/components/ui/FilterToolbar";
import { DataPagination } from "@/components/ui/DataPagination";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
} from "@/components/ui/Table";
import { PageHeader } from "@/components/shared/PageHeader";
import { PpicAllocationsTab } from "@/components/erp/ppic/PpicAllocationsTab";
import { Isa95GateHealthTab } from "@/components/erp/ppic/Isa95GateHealthTab";
import { cn } from "@/lib/utils";

type PpicHubTab = "schedule" | "allocations" | "isa95";

interface ActiveProjectItem {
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
}

interface GanttBopBar {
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

interface GanttProcurementBar {
  id: string;
  label: string;
  doc_ref: string;
  status: string;
  start_date: string;
  end_date: string;
  need_date: string;
  wot_lot_range: string;
}

interface MaterialReadinessStationCell {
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

interface QcLoadSummary {
  qc_gates_count: number;
  total_qc_params: number;
  wot_qc_hours: number;
  order_qc_hours: number;
  qc_share_pct: number;
  is_qc_bottleneck: boolean;
}

interface GanttPipelineItem {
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
}

function shiftIsoDays(isoStr: string, addDays: number): string {
  if (!isoStr || addDays === 0) return isoStr;
  const d = new Date(`${String(isoStr).slice(0, 10)}T00:00:00Z`);
  if (isNaN(d.getTime())) return isoStr;
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toISOString().slice(0, 10);
}

interface StationLoadItem {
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

  // Gantt Controls
  const [ganttTrackFilter, setGanttTrackFilter] = useState<
    "ALL" | "PRODUCTION" | "PROCUREMENT"
  >("ALL");
  const [ganttHorizonDays, setGanttHorizonDays] = useState<number>(21);
  const [vendorDelaySimDays, setVendorDelaySimDays] = useState<number>(0);
  const [expandedGanttProjects, setExpandedGanttProjects] = useState<
    Record<string, boolean>
  >({});

  // MPS Table Filters & Pagination
  const [searchNtpQuery, setSearchNtpQuery] = useState("");
  const [readinessFilter, setReadinessFilter] = useState<string>("ALL");
  const [mpsPage, setMpsPage] = useState<number>(1);
  const [mpsPageSize, setMpsPageSize] = useState<number>(10);

  useEffect(() => {
    setMpsPage(1);
  }, [searchNtpQuery, readinessFilter, mpsPageSize]);

  const fetchPlanningData = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch(
        "/api/production/command-center",
        {},
        user?.username
      );
      if (res.ok && res.data) {
        const payload = res.data.data || res.data;
        setData(payload);
        // Auto-expand the first project in the Gantt chart for immediate clarity
        if (payload?.gantt_pipeline?.length > 0) {
          setExpandedGanttProjects((prev) =>
            Object.keys(prev).length === 0
              ? { [payload.gantt_pipeline[0].project_id]: true }
              : prev
          );
        }
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to load PPIC Planning Hub data", "error");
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

  const filteredNtpProjects = useMemo(() => {
    return mfgProjects.filter((p) => {
      if (readinessFilter === "AWAITING_BOP") {
        if (
          p.bop_status === "AUTHORIZED" ||
          p.status === "COMPLETED" ||
          p.status === "FINISHED"
        ) {
          return false;
        }
      } else {
        if (p.bop_status !== "AUTHORIZED") return false;
      }

      if (readinessFilter === "NEEDS_SETUP") {
        if (
          p.is_master_set ||
          p.status === "COMPLETED" ||
          p.status === "FINISHED"
        )
          return false;
      } else if (readinessFilter === "COMMITTED") {
        if (
          !p.is_master_set ||
          p.status === "COMPLETED" ||
          p.status === "FINISHED"
        )
          return false;
      }

      if (searchNtpQuery.trim()) {
        const q = searchNtpQuery.toLowerCase();
        const mId = (p.id || "").toLowerCase().includes(q);
        const mName = (p.name || "").toLowerCase().includes(q);
        const mSpk = (p.spk_number || "").toLowerCase().includes(q);
        const mCust = (p.customer_name || "").toLowerCase().includes(q);
        if (!mId && !mName && !mSpk && !mCust) return false;
      }
      return true;
    });
  }, [mfgProjects, readinessFilter, searchNtpQuery]);

  const paginatedNtpProjects = useMemo(() => {
    const start = (mpsPage - 1) * mpsPageSize;
    return filteredNtpProjects.slice(start, start + mpsPageSize);
  }, [filteredNtpProjects, mpsPage, mpsPageSize]);

  // Compute Gantt Date Window & Columns (including Vendor Delay Impact Simulation)
  const ganttTimeline = useMemo(() => {
    const rawItems = (data?.gantt_pipeline || []).filter(
      (g) => g.bop_status === "AUTHORIZED"
    );

    const items = rawItems.map((it) => {
      if (vendorDelaySimDays <= 0) return it;
      const shiftedProcBars = it.procurement_bars.map((pb) => {
        const isReceived = pb.status === "GRN_RECEIVED" || pb.status === "READY";
        if (isReceived) return pb;
        return {
          ...pb,
          end_date: shiftIsoDays(pb.end_date, vendorDelaySimDays),
        };
      });

      const firstWaveEta = shiftedProcBars[0]?.end_date;
      const origStartMs = new Date(`${it.production_start}T00:00:00Z`).getTime();
      const simEtaMs = firstWaveEta ? new Date(`${firstWaveEta}T00:00:00Z`).getTime() : origStartMs;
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

      const shiftedMatrix = (it.material_readiness_matrix || []).map((cell) => {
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
          readiness_status: (nextDelay > 0 ? "PO_DELAY_RISK" : "STAGED_ON_TIME") as
            | "READY"
            | "PO_DELAY_RISK"
            | "STAGED_ON_TIME",
        };
      });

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

    const days: { dateStr: string; label: string; dayNum: string; isToday: boolean; isWeekend: boolean }[] = [];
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

  const authorizedCount = useMemo(
    () =>
      mfgProjects.filter(
        (p) =>
          p.bop_status === "AUTHORIZED" &&
          p.status !== "COMPLETED" &&
          p.status !== "FINISHED"
      ).length,
    [mfgProjects]
  );

  const needsSetupCount = useMemo(
    () =>
      mfgProjects.filter(
        (p) =>
          p.bop_status === "AUTHORIZED" &&
          !p.is_master_set &&
          p.status !== "COMPLETED" &&
          p.status !== "FINISHED"
      ).length,
    [mfgProjects]
  );

  const committedCount = useMemo(
    () =>
      mfgProjects.filter(
        (p) =>
          p.bop_status === "AUTHORIZED" &&
          p.is_master_set &&
          p.status !== "COMPLETED" &&
          p.status !== "FINISHED"
      ).length,
    [mfgProjects]
  );

  const awaitingBopCount = useMemo(
    () =>
      mfgProjects.filter(
        (p) =>
          p.bop_status !== "AUTHORIZED" &&
          p.status !== "COMPLETED" &&
          p.status !== "FINISHED"
      ).length,
    [mfgProjects]
  );

  const toggleExpandProject = (projectId: string) => {
    setExpandedGanttProjects((prev) => ({
      ...prev,
      [projectId]: !prev[projectId],
    }));
  };

  return (
    <div className="space-y-5 pb-20 animate-in fade-in duration-300">
      <PageHeader
        title="PPIC Planning Hub"
        subtitle="Master production schedule, material allocations & ISA-95 stage-gate governance"
        icon={<CalendarRange className="w-5 h-5" />}
        actions={
          activeTab === "schedule" ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={fetchPlanningData}
              disabled={isLoading}
              leftIcon={
                <RefreshCw
                  className={cn("w-3.5 h-3.5", isLoading && "animate-spin")}
                />
              }
            >
              Refresh Hub
            </Button>
          ) : undefined
        }
      />

      {/* Unified ERP Segmented Workspace Switcher (Matches Procurement Plan) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          activeId={activeTab}
          mobileColumns={3}
          onChange={(nextTab: PpicHubTab) => setActiveTab(nextTab)}
          items={[
            {
              id: "schedule",
              label: "Master Schedule & Gantt",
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
        <>
          {/* 1. ERP Planning Telemetry Stat Cards Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <StatCard
              title="MPS Active Orders"
              value={authorizedCount}
              subtitle="Authorized manufacturing orders"
              icon={<CalendarRange />}
              variant="default"
            />
            <StatCard
              title="Draft Setup Queue"
              value={needsSetupCount}
              subtitle="Awaiting WOT lot setup"
              icon={<Unlock />}
              variant="warning"
            />
            <StatCard
              title="Committed to Floor"
              value={committedCount}
              subtitle="Released to active shop floor"
              icon={<Lock />}
              variant="success"
            />
            <StatCard
              title="Pending Tech BOP"
              value={awaitingBopCount}
              subtitle="Pending engineering signoff"
              icon={<ShieldCheck />}
              variant={awaitingBopCount > 0 ? "warning" : "default"}
            />
            <StatCard
              title="Schedule Confidence"
              value={`${data?.kpi?.overall_confidence_score ?? 88}%`}
              subtitle="CPM active & calibrated"
              icon={<Activity />}
              variant="success"
              className="sm:col-span-2 lg:col-span-1"
            />
          </div>

          {/* 2. Dual-Track Master Gantt Chart: Production Plan & Procurement Plan Pipeline */}
          <SectionCard
            flush
            title="Master Gantt Pipeline"
            subtitle="Synchronize production schedules (WOT lot releases & BOP workstation stages) with procurement delivery waves."
            badge={
              <Badge variant="neutral" size="sm">
                {ganttTimeline.items.length} Active Pipelines
              </Badge>
            }
            actions={
              <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                <SegmentedTabs
                  size="sm"
                  mobileColumns={3}
                  activeId={ganttTrackFilter}
                  onChange={(val: "ALL" | "PROCUREMENT" | "PRODUCTION") =>
                    setGanttTrackFilter(val)
                  }
                  items={[
                    { id: "ALL", label: "Dual Track" },
                    { id: "PROCUREMENT", label: "Procurement" },
                    { id: "PRODUCTION", label: "Production" },
                  ]}
                />

                <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-stone-100/90 dark:bg-stone-800/90 border border-stone-200/80 dark:border-stone-700/80">
                  <span className="px-2 text-[11px] font-mono font-semibold text-stone-600 dark:text-stone-300 whitespace-nowrap">
                    Slip Sim
                  </span>
                  {[0, 2, 5, 7, 10].map((simDays) => (
                    <Button
                      key={simDays}
                      type="button"
                      size="xs"
                      variant={
                        vendorDelaySimDays === simDays
                          ? simDays > 0
                            ? "warning"
                            : "secondary"
                          : "ghost"
                      }
                      onClick={() => setVendorDelaySimDays(simDays)}
                      className="font-mono tabular-nums px-2"
                      title={`Simulate +${simDays} days vendor delivery delay across procurement waves`}
                    >
                      {simDays === 0 ? "0D" : `+${simDays}D`}
                    </Button>
                  ))}
                </div>

                <SegmentedTabs
                  size="sm"
                  mobileColumns={3}
                  activeId={String(ganttHorizonDays)}
                  onChange={(val: string) => setGanttHorizonDays(Number(val))}
                  items={[
                    { id: "14", label: "14D" },
                    { id: "21", label: "21D" },
                    { id: "30", label: "30D" },
                  ]}
                />
              </div>
            }
          >
            {/* Gantt Secondary Legend & Timeline Helper Bar */}
            <div className="px-4 py-2.5 sm:px-5 bg-stone-50/70 dark:bg-stone-900/60 border-b border-stone-200/80 dark:border-stone-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="text-stone-600 dark:text-stone-400 font-medium text-[11px] sm:text-xs">
                {vendorDelaySimDays > 0 ? (
                  <span className="text-amber-800 dark:text-amber-300 font-semibold">
                    Simulating +{vendorDelaySimDays}d vendor delivery slip: cascading PO delays onto BOP stations &amp; IPQC gates.
                  </span>
                ) : (
                  <span>
                    Interactive timeline — click bars to inspect procurement waves, IPQC gates, or lot setup.
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-stone-600 dark:text-stone-300">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-600 inline-block shrink-0" />
                  <span>Procurement Wave</span>
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block shrink-0" />
                  <span>Production Schedule</span>
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-2.5 h-2.5 rounded-xs bg-stone-800 dark:bg-stone-300 inline-block shrink-0" />
                  <span>IPQC / FQC Gate</span>
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <Flag className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span>NTP Deadline</span>
                </span>
              </div>
            </div>

            {/* Gantt Matrix Body */}
            {ganttTimeline.items.length === 0 ? (
              <div className="p-8 sm:p-10">
                <EmptyState
                  icon={<CalendarRange className="w-6 h-6 text-stone-400" />}
                  title="No Active Manufacturing Pipelines"
                  description="Authorized manufacturing projects will appear here with synchronized procurement delivery waves and production timelines."
                />
              </div>
            ) : (
              <div className="overflow-x-auto custom-scrollbar">
                <div className="min-w-[960px]">
                  {/* Calendar Header Row */}
                  <div className="grid grid-cols-12 border-b border-stone-200 dark:border-stone-800 bg-stone-50/90 dark:bg-stone-900 text-[11px] font-mono font-bold text-stone-500 dark:text-stone-400">
                    <div className="col-span-4 px-4 py-2.5 border-r border-stone-200 dark:border-stone-800 flex items-center justify-between uppercase tracking-wider">
                      <span>Project / Pipeline Track</span>
                      <span>Lot / Status</span>
                    </div>
                    <div
                      className="col-span-8 relative grid"
                      style={{
                        gridTemplateColumns: `repeat(${ganttTimeline.days.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {ganttTimeline.days.map((d) => (
                        <div
                          key={d.dateStr}
                          className={cn(
                            "py-1.5 text-center border-r border-stone-200/60 dark:border-stone-800 last:border-r-0 select-none tabular-nums",
                            d.isToday
                              ? "bg-amber-100/80 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 font-bold"
                              : d.isWeekend
                              ? "bg-stone-200/40 dark:bg-stone-800/50 text-stone-400"
                              : "text-stone-600 dark:text-stone-300",
                          )}
                        >
                          <div className="text-[10.5px] uppercase leading-tight">{d.label}</div>
                          <div className="text-[11px] leading-tight">{d.dayNum}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Project Pipeline Rows */}
                  <div className="divide-y divide-stone-200 dark:divide-stone-800">
                    {ganttTimeline.items.map((item) => {
                      const isExpanded = Boolean(expandedGanttProjects[item.project_id]);
                      const prodBarStyle = ganttTimeline.toBarStyle(
                        item.production_start,
                        item.production_end,
                      );
                      const deadlinePct = ganttTimeline.toPct(item.due_date);

                      return (
                        <div key={item.project_id} className="group bg-white dark:bg-stone-900">
                          {/* Parent Project Summary Row */}
                          <div className="grid grid-cols-12 hover:bg-stone-50/70 dark:hover:bg-stone-800/40 transition-colors">
                            {/* Left Column: Project Info */}
                            <div className="col-span-4 px-4 py-3 border-r border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2">
                              <div className="flex items-start gap-2 min-w-0">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  onClick={() => toggleExpandProject(item.project_id)}
                                  className="mt-0.5 shrink-0"
                                  title="Toggle BOP Stages & Procurement Waves"
                                  aria-label="Toggle project stages"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </Button>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono text-xs font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                                      {item.spk_number}
                                    </span>
                                    <Badge
                                      variant={item.is_master_set ? "success" : "warning"}
                                      size="sm"
                                    >
                                      {item.is_master_set ? "Committed" : "Draft Setup"}
                                    </Badge>
                                  </div>
                                  <div
                                    onClick={() => navigate(`/ppic/projects/${item.project_id}`)}
                                    className="text-xs font-semibold text-stone-800 dark:text-stone-200 hover:underline truncate cursor-pointer mt-0.5"
                                  >
                                    {item.project_name}
                                  </div>
                                  <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
                                    <span className="font-sans">{item.customer_name}</span>
                                    <span aria-hidden="true"> · </span>
                                    <span>
                                      {Number(item.qty || 0).toLocaleString()} {item.uom}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <Button
                                size="xs"
                                variant="secondary"
                                onClick={() => navigate(`/ppic/projects/${item.project_id}`)}
                                className="shrink-0"
                              >
                                Setup
                              </Button>
                            </div>

                            {/* Right Column: Dual-Track Timeline Bars */}
                            <div className="col-span-8 relative py-2.5 px-0 flex flex-col justify-center gap-2">
                              {/* Background Grid Lines */}
                              <div
                                className="absolute inset-0 grid pointer-events-none"
                                style={{
                                  gridTemplateColumns: `repeat(${ganttTimeline.days.length}, minmax(0, 1fr))`,
                                }}
                              >
                                {ganttTimeline.days.map((d) => (
                                  <div
                                    key={d.dateStr}
                                    className={cn(
                                      "border-r border-stone-100 dark:border-stone-800/70 last:border-r-0 h-full",
                                      d.isWeekend && "bg-stone-50/70 dark:bg-stone-800/30",
                                    )}
                                  />
                                ))}
                              </div>

                              {/* Live TODAY Vertical Line */}
                              <div
                                className="absolute top-0 bottom-0 w-0.5 bg-amber-500/80 z-10 pointer-events-none"
                                style={{ left: `${ganttTimeline.todayPct}%` }}
                              />

                              {/* Deadline Marker */}
                              <div
                                className="absolute top-1 bottom-1 w-0.5 bg-rose-500/70 z-10 pointer-events-none"
                                style={{ left: `${deadlinePct}%` }}
                                title={`Target NTP Deadline: ${item.due_date}`}
                              >
                                <Flag className="w-3.5 h-3.5 text-rose-600 -ml-0.5 -mt-0.5" />
                              </div>

                              {/* Track 1: Procurement Plan Summary Bar */}
                              {(ganttTrackFilter === "ALL" ||
                                ganttTrackFilter === "PROCUREMENT") &&
                                item.procurement_bars.length > 0 && (
                                  <div className="relative h-6 w-full">
                                    {item.procurement_bars.map((pBar) => {
                                      const st = ganttTimeline.toBarStyle(
                                        pBar.start_date,
                                        pBar.end_date,
                                      );
                                      return (
                                        <div
                                          key={pBar.id}
                                          style={st}
                                          title={`Procurement: ${pBar.label} (${pBar.start_date} to ${pBar.end_date})`}
                                          className="absolute top-0 h-6 rounded-md bg-amber-600 text-white px-2 flex items-center justify-between text-[11px] font-medium shadow-2xs overflow-hidden whitespace-nowrap z-20"
                                        >
                                          <span className="inline-flex items-center gap-1.5 truncate">
                                            <ShoppingCart className="w-3.5 h-3.5 shrink-0" />
                                            <span className="font-mono font-bold">
                                              {pBar.doc_ref}
                                            </span>
                                            <span className="opacity-90 truncate">
                                              · {pBar.label}
                                            </span>
                                          </span>
                                          <span className="font-mono text-[10.5px] bg-black/15 px-1.5 rounded ml-1 shrink-0 tabular-nums">
                                            {pBar.status}
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                              {/* Track 2: Production Plan Summary Bar */}
                              {(ganttTrackFilter === "ALL" ||
                                ganttTrackFilter === "PRODUCTION") && (
                                <div className="relative h-6 w-full">
                                  <div
                                    onClick={() =>
                                      navigate(`/ppic/projects/${item.project_id}`)
                                    }
                                    style={prodBarStyle}
                                    title={`Production Plan: ${item.production_start} to ${item.production_end} (${item.overall_progress}% Complete)`}
                                    className={cn(
                                      "absolute top-0 h-6 rounded-md text-white px-2 flex items-center justify-between text-[11px] font-medium shadow-2xs cursor-pointer overflow-hidden whitespace-nowrap z-20 transition-colors",
                                      item.risk_level === "CRITICAL_DELAY"
                                        ? "bg-rose-600 hover:bg-rose-700"
                                        : item.is_master_set
                                        ? "bg-emerald-600 hover:bg-emerald-700"
                                        : "bg-stone-700 hover:bg-stone-800",
                                    )}
                                  >
                                    <span className="inline-flex items-center gap-1.5 truncate">
                                      <Factory className="w-3.5 h-3.5 shrink-0" />
                                      <span className="font-semibold">
                                        Production ({item.wot_count || 1} WOT · Lot{" "}
                                        {item.lot_size})
                                      </span>
                                    </span>
                                    <span className="font-mono text-[10.5px] bg-black/15 px-1.5 rounded ml-1 shrink-0 tabular-nums">
                                      {item.overall_progress}%
                                    </span>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Expanded Sub-Tracks: Detailed Procurement Waves & BOP Station Bars */}
                          {isExpanded && (
                            <div className="bg-stone-50/70 dark:bg-stone-900/50 border-t border-stone-200/70 dark:border-stone-800 divide-y divide-stone-200/50 dark:divide-stone-800/70">
                              {/* Procurement Wave Sub-Rows */}
                              {(ganttTrackFilter === "ALL" ||
                                ganttTrackFilter === "PROCUREMENT") &&
                                item.procurement_bars.map((pBar) => {
                                  const st = ganttTimeline.toBarStyle(
                                    pBar.start_date,
                                    pBar.end_date,
                                  );
                                  return (
                                    <div
                                      key={`sub-proc-${pBar.id}`}
                                      className="grid grid-cols-12 text-xs"
                                    >
                                      <div className="col-span-4 pl-10 pr-4 py-2 border-r border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2 text-stone-800 dark:text-stone-200">
                                        <span className="truncate flex items-center gap-1.5">
                                          <ShoppingCart className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                          <span className="truncate font-medium">{pBar.label}</span>
                                        </span>
                                        <span className="font-mono text-[11px] text-amber-800 dark:text-amber-300 shrink-0 tabular-nums">
                                          {pBar.wot_lot_range}
                                        </span>
                                      </div>
                                      <div className="col-span-8 relative py-2">
                                        <div
                                          style={st}
                                          className="relative h-5 rounded bg-amber-50 dark:bg-amber-950/50 border border-amber-300/90 dark:border-amber-800 text-amber-900 dark:text-amber-200 px-2 flex items-center justify-between text-[11px] font-mono tabular-nums overflow-hidden whitespace-nowrap"
                                        >
                                          <span>
                                            Order: {pBar.start_date} → ETA: {pBar.end_date}
                                          </span>
                                          <span className="font-bold">{pBar.doc_ref}</span>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}

                              {/* BOP Station & IPQC Gate Stage Sub-Rows */}
                              {(ganttTrackFilter === "ALL" ||
                                ganttTrackFilter === "PRODUCTION") &&
                                item.bop_bars.map((bBar) => {
                                  const st = ganttTimeline.toBarStyle(
                                    bBar.start_date,
                                    bBar.end_date,
                                  );
                                  const isQcGate = Boolean(bBar.is_qc_gate);
                                  return (
                                    <div
                                      key={`sub-bop-${bBar.id}`}
                                      className={cn(
                                        "grid grid-cols-12 text-xs",
                                        isQcGate && "bg-stone-100/70 dark:bg-stone-800/40",
                                      )}
                                    >
                                      <div className="col-span-4 pl-10 pr-4 py-2 border-r border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2 text-stone-700 dark:text-stone-300">
                                        <span className="truncate flex items-center gap-1.5">
                                          {isQcGate ? (
                                            <ShieldCheck className="w-3.5 h-3.5 text-stone-800 dark:text-stone-200 shrink-0" />
                                          ) : (
                                            <Layers className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                          )}
                                          <span className="font-mono text-[11px] font-bold tabular-nums">
                                            #{bBar.step_sequence}
                                          </span>
                                          <span className="truncate font-medium">
                                            {bBar.process_name}
                                          </span>
                                          {isQcGate && (
                                            <span className="font-mono text-[11px] font-semibold text-stone-600 dark:text-stone-300 shrink-0 tabular-nums">
                                              · IPQC {bBar.cycle_time_minutes || 6}m
                                            </span>
                                          )}
                                        </span>
                                        <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400 shrink-0">
                                          {bBar.station_name}
                                        </span>
                                      </div>
                                      <div className="col-span-8 relative py-2">
                                        <div
                                          style={st}
                                          className={cn(
                                            "relative h-5 rounded px-2 flex items-center justify-between text-[11px] font-mono tabular-nums overflow-hidden whitespace-nowrap border",
                                            bBar.status === "COMPLETED"
                                              ? "bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200"
                                              : isQcGate
                                              ? "bg-stone-900 dark:bg-stone-200 border-stone-900 dark:border-stone-300 text-white dark:text-stone-900"
                                              : "bg-stone-100 dark:bg-stone-800 border-stone-300 dark:border-stone-700 text-stone-800 dark:text-stone-200",
                                          )}
                                        >
                                          <span>
                                            {bBar.start_date} → {bBar.end_date}
                                          </span>
                                          <span className="font-bold">
                                            {isQcGate ? `QC GATE (${bBar.status})` : bBar.status}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}

                              {/* Material-to-Process Readiness Matrix & IPQC Workload Bar */}
                              <div className="px-4 py-2.5 bg-white dark:bg-stone-900 border-t border-stone-200/80 dark:border-stone-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                                    Station Material Readiness:
                                  </span>
                                  {(item.material_readiness_matrix || []).map((cell, cIdx) => (
                                    <span
                                      key={`${item.project_id}-mat-${cIdx}`}
                                      className={cn(
                                        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-mono text-[11px] tabular-nums",
                                        cell.readiness_status === "PO_DELAY_RISK"
                                          ? "bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800"
                                          : cell.readiness_status === "READY"
                                          ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                                          : "bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 border-stone-200 dark:border-stone-700",
                                      )}
                                      title={`Wave ${cell.wave_ref} ETA: ${cell.wave_eta} vs Station Start: ${cell.station_start}`}
                                    >
                                      <strong className="font-sans">{cell.station_name}</strong>
                                      <span aria-hidden="true">·</span>
                                      <span>{cell.wave_ref}</span>
                                      {typeof cell.warehouse_readiness_pct === "number" && (
                                        <span
                                          className={cn(
                                            "font-bold",
                                            cell.warehouse_readiness_pct >= 100
                                              ? "text-emerald-700 dark:text-emerald-400"
                                              : "text-amber-700 dark:text-amber-400",
                                          )}
                                        >
                                          · WH {Math.round(cell.warehouse_readiness_pct)}%
                                        </span>
                                      )}
                                      {cell.readiness_status === "PO_DELAY_RISK" ? (
                                        <span className="font-bold text-rose-700 dark:text-rose-400">
                                          · +{cell.delay_days}d Late
                                        </span>
                                      ) : cell.readiness_status === "READY" ? (
                                        <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                          · GRN Ready
                                        </span>
                                      ) : (
                                        <span className="text-emerald-700 dark:text-emerald-400">
                                          · On Time
                                        </span>
                                      )}
                                    </span>
                                  ))}
                                </div>

                                {item.qc_load_summary && (
                                  <div className="flex flex-wrap items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums text-stone-700 dark:text-stone-300">
                                    <span className="inline-flex items-center gap-1.5">
                                      <ShieldCheck className="w-3.5 h-3.5 text-stone-700 dark:text-stone-300 shrink-0" />
                                      <span>
                                        IPQC Load:{" "}
                                        <strong>{item.qc_load_summary.wot_qc_hours}h/WOT</strong>
                                        {" · "}
                                        <strong>{item.qc_load_summary.order_qc_hours}h Total</strong>{" "}
                                        ({item.qc_load_summary.qc_share_pct}% CPM)
                                      </span>
                                    </span>
                                    {item.qc_load_summary.is_qc_bottleneck && (
                                      <Badge
                                        variant="warning"
                                        size="sm"
                                        icon={<AlertTriangle className="w-3.5 h-3.5" />}
                                      >
                                        QC Bottleneck
                                      </Badge>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </SectionCard>

          {/* 3. Split Lower Workspace: MPS Setup Ledger (Left 8 Cols) + Workstation Capacity Load (Right 4 Cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <SectionCard
              flush
              className="lg:col-span-8"
              title="Master Production Schedule & Project Setup Queue"
              subtitle="Configure WOT lot sizing and commit project plans to release orders to Shop Floor Execution."
              actions={
                <FilterToolbar
                  searchValue={searchNtpQuery}
                  onSearchChange={setSearchNtpQuery}
                  searchPlaceholder="Search WO, project, customer..."
                  selects={[
                    {
                      id: "readiness-filter",
                      value: readinessFilter,
                      onChange: setReadinessFilter,
                      ariaLabel: "Filter by plan readiness",
                      options: [
                        { value: "ALL", label: "All Authorized" },
                        { value: "NEEDS_SETUP", label: "Needs PPIC Setup" },
                        { value: "COMMITTED", label: "Committed to Floor" },
                        { value: "AWAITING_BOP", label: "Awaiting Tech BOP" },
                      ],
                    },
                  ]}
                  hasActiveFilters={Boolean(searchNtpQuery || readinessFilter !== "ALL")}
                  onReset={() => {
                    setSearchNtpQuery("");
                    setReadinessFilter("ALL");
                  }}
                />
              }
              footer={
                filteredNtpProjects.length > 0 ? (
                  <DataPagination
                    currentPage={mpsPage}
                    totalItems={filteredNtpProjects.length}
                    pageSize={mpsPageSize}
                    onPageChange={setMpsPage}
                    onPageSizeChange={setMpsPageSize}
                    itemLabel="manufacturing orders"
                  />
                ) : undefined
              }
            >
              <Table unbordered>
                <TableHeader>
                  <TableRow hoverable={false}>
                    <TableHead>WO / NTP &amp; Project</TableHead>
                    <TableHead className="text-right">Target &amp; WOT Lot</TableHead>
                    <TableHead>Deadline</TableHead>
                    <TableHead className="text-center">Plan Status</TableHead>
                    <TableHead className="text-right">Planning Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedNtpProjects.length === 0 ? (
                    <TableEmpty
                      colSpan={5}
                      message="No manufacturing projects match the current filter."
                    />
                  ) : (
                    paginatedNtpProjects.map((proj) => (
                      <TableRow
                        key={proj.id}
                        onClick={() => navigate(`/ppic/projects/${proj.id}`)}
                        className="cursor-pointer"
                      >
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                              {proj.spk_number || proj.id}
                            </span>
                            {proj.urgency === "HIGH" || proj.urgency === "CRITICAL" ? (
                              <Badge variant="danger">{proj.urgency}</Badge>
                            ) : null}
                          </div>
                          <div className="text-xs font-semibold text-stone-800 dark:text-stone-200 mt-0.5">
                            {proj.name}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-stone-400">
                            {proj.customer_name}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="font-mono text-xs font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                            {Number(proj.qty || 1).toLocaleString()} {proj.uom || "PCS"}
                          </div>
                          <div className="text-[11px] font-mono text-stone-500 dark:text-stone-400 tabular-nums">
                            {proj.is_master_set
                              ? `Lot ${proj.lot_size} (${proj.wot_count} WOT)`
                              : "Unconfigured Lot"}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs text-stone-700 dark:text-stone-300 tabular-nums whitespace-nowrap">
                          {proj.due_date && proj.due_date !== "2099-12-31"
                            ? new Date(proj.due_date).toLocaleDateString("en-GB", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              })
                            : "-"}
                        </TableCell>
                        <TableCell className="text-center">
                          {proj.bop_status !== "AUTHORIZED" ? (
                            <Badge variant="warning">BOP Pending</Badge>
                          ) : proj.is_master_set ? (
                            <Badge variant="success">Committed</Badge>
                          ) : (
                            <Badge variant="warning">Draft Setup</Badge>
                          )}
                        </TableCell>
                        <TableCell
                          className="text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            size="xs"
                            variant={proj.is_master_set ? "secondary" : "primary"}
                            onClick={() => navigate(`/ppic/projects/${proj.id}`)}
                            leftIcon={<Sliders className="w-3.5 h-3.5" />}
                          >
                            {proj.is_master_set ? "Review Plan" : "Setup & Commit"}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </SectionCard>

            {/* Right 4 Cols: Workstation Capacity Load Sidebar */}
            <SectionCard
              className="lg:col-span-4"
              title="Workstation Capacity Load"
              subtitle="Cross-project shift utilization across factory stations."
            >
              {!data?.station_loads || data.station_loads.length === 0 ? (
                <div className="py-6 text-center text-xs text-stone-500 dark:text-stone-400">
                  No station load telemetry recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-stone-100 dark:divide-stone-800 -my-2">
                  {data.station_loads.map((st) => {
                    const rawPct = Math.round(st.loadPercentage || 0);
                    const barPct = Math.min(100, rawPct);
                    const isOver100 = Boolean(st.isOverloaded) || rawPct > 100;
                    const isHighLoad = rawPct > 85;
                    return (
                      <div key={st.stationId} className="py-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                            {st.stationName}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            {isOver100 && <Badge variant="danger">Overloaded</Badge>}
                            <span
                              className={cn(
                                "font-mono text-xs font-bold tabular-nums",
                                isOver100
                                  ? "text-rose-700 dark:text-rose-400"
                                  : isHighLoad
                                  ? "text-amber-700 dark:text-amber-400"
                                  : "text-emerald-700 dark:text-emerald-400",
                              )}
                            >
                              {rawPct}%
                            </span>
                          </div>
                        </div>
                        <div className="w-full h-1.5 bg-stone-200 dark:bg-stone-800 rounded-sm overflow-hidden">
                          <div
                            className={cn(
                              "h-full transition-all",
                              isOver100
                                ? "bg-rose-600"
                                : isHighLoad
                                ? "bg-amber-500"
                                : "bg-emerald-600",
                            )}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400 flex items-center justify-between">
                          <span>{st.stationId}</span>
                          <span>{st.queuedProjectsCount} Queued Orders</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>
          </div>
        </>
      )}
    </div>
  );
}

export default PpicPlanningHub;
