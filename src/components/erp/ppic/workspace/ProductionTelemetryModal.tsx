import React, { useMemo, useState, useEffect } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Layers,
  ListChecks,
  ShieldCheck,
  Sliders,
  ClipboardCheck,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FilterToolbar } from "@/components/ui/FilterToolbar";
import { DataPagination } from "@/components/ui/DataPagination";
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/Table";
import { cn } from "@/utils/format";
import type {
  ActiveProjectItem,
  GanttPipelineItem,
  StationLoadItem,
} from "@/pages/erp/ppic/PpicPlanningHubPage";

export type ProductionTelemetryTab =
  | "DIAGNOSTICS"
  | "WORKSTATION_LOAD"
  | "ORDER_QUEUE";

interface ProductionTelemetryModalProps {
  isOpen: boolean;
  activeTab: ProductionTelemetryTab;
  onChangeTab: (tab: ProductionTelemetryTab) => void;
  onClose: () => void;
  selectedProject: ActiveProjectItem | null;
  selectedPipeline: GanttPipelineItem | null;
  stationLoads: StationLoadItem[];
  allMfgProjects: ActiveProjectItem[];
  vendorDelaySimDays: number;
  onChangeVendorDelaySimDays: (days: number) => void;
  onSelectProject: (projectId: string) => void;
  onOpenProjectSetup: (projectId: string) => void;
}

export const ProductionTelemetryModal: React.FC<
  ProductionTelemetryModalProps
> = ({
  isOpen,
  activeTab,
  onChangeTab,
  onClose,
  selectedProject,
  selectedPipeline,
  stationLoads,
  allMfgProjects,
  vendorDelaySimDays,
  onChangeVendorDelaySimDays,
  onSelectProject,
  onOpenProjectSetup,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [readinessFilter, setReadinessFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [checklistKpi, setChecklistKpi] = useState<any>(null);

  useEffect(() => {
    if (!isOpen) return;
    const url = selectedProject?.id
      ? `/api/production/checklists/summary?project_id=${selectedProject.id}`
      : "/api/production/checklists/summary";
    apiFetch(url)
      .then((res) => {
        if (res.ok && res.data?.summary) {
          setChecklistKpi(res.data.summary);
        }
      })
      .catch(() => {});
  }, [isOpen, selectedProject?.id]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allMfgProjects.filter((p) => {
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
        ) {
          return false;
        }
      } else if (readinessFilter === "COMMITTED") {
        if (
          !p.is_master_set ||
          p.status === "COMPLETED" ||
          p.status === "FINISHED"
        ) {
          return false;
        }
      }

      if (!q) return true;
      return (
        String(p.name || "").toLowerCase().includes(q) ||
        String(p.spk_number || "").toLowerCase().includes(q) ||
        String(p.customer_name || "").toLowerCase().includes(q) ||
        String(p.id || "").toLowerCase().includes(q)
      );
    });
  }, [allMfgProjects, readinessFilter, searchQuery]);

  const paginatedOrders = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredOrders.slice(start, start + pageSize);
  }, [filteredOrders, page, pageSize]);

  const taktSummary =
    selectedPipeline?.takt_summary || selectedProject?.takt_summary || null;
  const readinessCells = selectedPipeline?.material_readiness_matrix || [];
  const qcLoad = selectedPipeline?.qc_load_summary || null;

  const tabs: Array<{
    id: ProductionTelemetryTab;
    label: string;
    icon: React.ReactNode;
    badge?: number | string;
  }> = [
    {
      id: "DIAGNOSTICS",
      label: "Takt, Slip Sim & Readiness",
      icon: <Activity className="w-3.5 h-3.5" />,
      badge: vendorDelaySimDays > 0 ? `+${vendorDelaySimDays}d` : undefined,
    },
    {
      id: "WORKSTATION_LOAD",
      label: "Workstation Capacity Load",
      icon: <Cpu className="w-3.5 h-3.5" />,
      badge: stationLoads.length,
    },
    {
      id: "ORDER_QUEUE",
      label: "All Manufacturing Orders",
      icon: <ListChecks className="w-3.5 h-3.5" />,
      badge: allMfgProjects.length,
    },
  ];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="5xl"
      className="sm:rounded-2xl overflow-hidden border border-stone-200/90 dark:border-stone-800 shadow-2xl"
      contentClassName="p-0 flex flex-col min-h-0 overflow-hidden"
      title={
        <div>
          <div className="text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 truncate">
            {selectedProject?.name || "Production Schedule Telemetry"}
            {selectedProject?.spk_number ? (
              <span className="font-mono text-xs font-normal text-stone-500 dark:text-stone-400 ml-2">
                {selectedProject.spk_number}
              </span>
            ) : null}
          </div>
          <p className="text-xs font-normal text-stone-500 dark:text-stone-400 mt-0.5">
            Inspect Takt vs. bottleneck cycle times, vendor slip impact, workstation load, and full setup queue.
          </p>
        </div>
      }
    >
      {/* Navigation Tabs */}
      <div className="px-5 py-2.5 border-b border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-900/70 flex flex-wrap items-center gap-1.5 shrink-0">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? "bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900"
                  : "text-stone-600 dark:text-stone-400 hover:bg-stone-200/70 dark:hover:bg-stone-800 hover:text-stone-900 dark:hover:text-stone-100"
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span
                  className={`font-mono text-[10px] px-1.5 py-0.2 rounded ${
                    active
                      ? "bg-white/20 dark:bg-stone-900/15"
                      : "bg-stone-200 dark:bg-stone-800 text-stone-700 dark:text-stone-300"
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Scrollable Floating Body */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar max-h-[68vh]">
        {activeTab === "DIAGNOSTICS" && (
          <div className="p-5 space-y-5">
            {/* Vendor Delivery Slip Simulation Control */}
            <div className="border border-stone-200 dark:border-stone-800 rounded-xl p-4 bg-stone-50/60 dark:bg-stone-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-stone-900 dark:text-stone-100">
                  Vendor Delivery Slip Simulator
                </div>
                <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                  Stress-test downstream BOP workstation dates and material readiness under supplier delivery delays.
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-stone-200/70 dark:bg-stone-800 shrink-0">
                {[0, 2, 5, 7, 10].map((simDays) => (
                  <button
                    key={simDays}
                    type="button"
                    onClick={() => onChangeVendorDelaySimDays(simDays)}
                    className={cn(
                      "px-2.5 py-1 rounded-md font-mono text-xs font-semibold tabular-nums transition-colors cursor-pointer",
                      vendorDelaySimDays === simDays
                        ? simDays > 0
                          ? "bg-amber-600 text-white"
                          : "bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-2xs"
                        : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100",
                    )}
                  >
                    {simDays === 0 ? "Baseline (0D)" : `+${simDays}D`}
                  </button>
                ))}
              </div>
            </div>

            {/* Takt Time & Bottleneck Diagnostics */}
            {taktSummary ? (
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-stone-900 dark:text-stone-100">
                  Takt &amp; Bottleneck Calibration
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 dark:divide-stone-800 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden font-mono tabular-nums">
                  <div className="p-3 bg-white dark:bg-stone-900">
                    <div className="text-[11px] font-sans text-stone-500">
                      Customer Takt Time
                    </div>
                    <div className="text-sm font-bold text-stone-900 dark:text-stone-100 mt-0.5">
                      {taktSummary.takt_time_minutes !== null
                        ? `${taktSummary.takt_time_minutes} min`
                        : "Elapsed"}
                    </div>
                  </div>
                  <div className="p-3 bg-white dark:bg-stone-900">
                    <div className="text-[11px] font-sans text-stone-500">
                      Bottleneck Eff. CT
                    </div>
                    <div
                      className={cn(
                        "text-sm font-bold mt-0.5",
                        taktSummary.takt_status === "CAPACITY_DEFICIT"
                          ? "text-rose-700 dark:text-rose-400"
                          : taktSummary.takt_status === "TIGHT"
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-emerald-700 dark:text-emerald-400",
                      )}
                    >
                      {taktSummary.bottleneck_effective_ct_minutes} min (
                      {taktSummary.takt_utilization_pct}%)
                    </div>
                  </div>
                  <div className="p-3 bg-white dark:bg-stone-900">
                    <div className="text-[11px] font-sans text-stone-500">
                      Required Output
                    </div>
                    <div className="text-sm font-bold text-stone-900 dark:text-stone-100 mt-0.5">
                      {taktSummary.required_daily_output_units} u/day
                    </div>
                  </div>
                  <div className="p-3 bg-white dark:bg-stone-900">
                    <div className="text-[11px] font-sans text-stone-500">
                      Line Capacity
                    </div>
                    <div className="text-sm font-bold text-stone-900 dark:text-stone-100 mt-0.5">
                      {taktSummary.line_capacity_units_per_day} u/day
                    </div>
                  </div>
                </div>
                {taktSummary.recommended_mitigation && (
                  <p className="text-xs text-stone-600 dark:text-stone-400">
                    Mitigation note: {taktSummary.recommended_mitigation}
                  </p>
                )}
              </div>
            ) : (
              <div className="text-xs text-stone-500 dark:text-stone-400 border border-stone-200 dark:border-stone-800 rounded-xl p-4">
                Takt time metrics will calculate once Engineering BOP routing and master window dates are configured.
              </div>
            )}

            {/* SPV Checklist & Shift Compliance KPI */}
            {checklistKpi && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5 text-indigo-600" />
                    <span>SPV Checklist &amp; Shift Compliance Rate</span>
                  </h4>
                  <span
                    className={cn(
                      "font-mono text-xs font-bold px-2 py-0.5 rounded-md",
                      checklistKpi.compliance_pct >= 90
                        ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                        : checklistKpi.compliance_pct >= 70
                        ? "bg-amber-100 text-amber-800 border border-amber-300"
                        : "bg-rose-100 text-rose-800 border border-rose-300"
                    )}
                  >
                    {checklistKpi.compliance_pct}% Compliance ({checklistKpi.done}/{checklistKpi.total} Verified)
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 dark:divide-stone-800 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden font-mono tabular-nums">
                  <div className="p-3 bg-white dark:bg-stone-900">
                    <div className="text-[11px] font-sans text-stone-500">Total Checklists</div>
                    <div className="text-sm font-bold text-stone-900 dark:text-stone-100 mt-0.5">
                      {checklistKpi.total}
                    </div>
                  </div>
                  <div className="p-3 bg-white dark:bg-stone-900">
                    <div className="text-[11px] font-sans text-stone-500">Verified (Done)</div>
                    <div className="text-sm font-bold text-emerald-600 mt-0.5">
                      {checklistKpi.done}
                    </div>
                  </div>
                  <div className="p-3 bg-white dark:bg-stone-900">
                    <div className="text-[11px] font-sans text-stone-500">Pending / Open</div>
                    <div className="text-sm font-bold text-blue-600 mt-0.5">
                      {checklistKpi.open}
                    </div>
                  </div>
                  <div className="p-3 bg-white dark:bg-stone-900">
                    <div className="text-[11px] font-sans text-stone-500">Missed / Escalated</div>
                    <div className="text-sm font-bold text-rose-600 mt-0.5">
                      {checklistKpi.missed}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Station Material Readiness & IPQC Workload */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-stone-900 dark:text-stone-100">
                  Station Material Readiness &amp; Quality Load
                </h4>
                {qcLoad && (
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-stone-600 dark:text-stone-300">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    IPQC Load: <strong>{qcLoad.wot_qc_hours}h/WOT</strong> ·{" "}
                    <strong>{qcLoad.order_qc_hours}h Total</strong> (
                    {qcLoad.qc_share_pct}% CPM)
                  </span>
                )}
              </div>

              {readinessCells.length === 0 ? (
                <div className="text-xs text-stone-500 dark:text-stone-400 border border-stone-200 dark:border-stone-800 rounded-xl p-4">
                  No station material readiness cells linked to this pipeline yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {readinessCells.map((cell, idx) => (
                    <div
                      key={`${cell.station_name}-${idx}`}
                      className="p-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-stone-900 dark:text-stone-100 truncate">
                          {cell.station_name}
                        </span>
                        <span
                          className={cn(
                            "font-mono text-[11px] font-bold shrink-0",
                            cell.readiness_status === "PO_DELAY_RISK"
                              ? "text-rose-700 dark:text-rose-400"
                              : cell.readiness_status === "READY"
                                ? "text-emerald-700 dark:text-emerald-400"
                                : "text-stone-600 dark:text-stone-300",
                          )}
                        >
                          {cell.readiness_status === "PO_DELAY_RISK"
                            ? `+${cell.delay_days}d Late`
                            : cell.readiness_status === "READY"
                              ? "GRN Ready"
                              : "Staged"}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                        {cell.wave_ref} · ETA {cell.wave_eta}
                        {typeof cell.warehouse_readiness_pct === "number"
                          ? ` · WH ${Math.round(cell.warehouse_readiness_pct)}%`
                          : ""}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "WORKSTATION_LOAD" && (
          <div className="p-5 space-y-3">
            <div className="text-xs text-stone-500 dark:text-stone-400">
              Cross-project shift utilization across all factory workstations.
            </div>
            {stationLoads.length === 0 ? (
              <div className="py-10 text-center text-xs text-stone-500 dark:text-stone-400 border border-stone-200 dark:border-stone-800 rounded-xl">
                No station load telemetry recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-stone-200 dark:divide-stone-800 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden bg-white dark:bg-stone-900">
                {stationLoads.map((st) => {
                  const rawPct = Math.round(st.loadPercentage || 0);
                  const barPct = Math.min(100, rawPct);
                  const isOver100 = Boolean(st.isOverloaded) || rawPct > 100;
                  const isHighLoad = rawPct > 85;
                  return (
                    <div key={st.stationId} className="p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                          {st.stationName}
                        </span>
                        <div className="flex items-center gap-2 shrink-0 font-mono text-xs tabular-nums">
                          {isOver100 && (
                            <span className="text-rose-700 dark:text-rose-400 font-semibold inline-flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Overloaded
                            </span>
                          )}
                          <span
                            className={cn(
                              "font-bold",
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
          </div>
        )}

        {activeTab === "ORDER_QUEUE" && (
          <div>
            <div className="px-4 py-3 border-b border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-900/60">
              <FilterToolbar
                searchValue={searchQuery}
                onSearchChange={(val) => {
                  setSearchQuery(val);
                  setPage(1);
                }}
                searchPlaceholder="Search WO, project, customer..."
                selects={[
                  {
                    id: "modal-readiness-filter",
                    value: readinessFilter,
                    onChange: (val) => {
                      setReadinessFilter(val);
                      setPage(1);
                    },
                    ariaLabel: "Filter by plan readiness",
                    options: [
                      { value: "ALL", label: "All Authorized" },
                      { value: "NEEDS_SETUP", label: "Needs WOT Setup" },
                      { value: "COMMITTED", label: "Committed to Floor" },
                      { value: "AWAITING_BOP", label: "Awaiting Tech BOP" },
                    ],
                  },
                ]}
                hasActiveFilters={Boolean(
                  searchQuery || readinessFilter !== "ALL",
                )}
                onReset={() => {
                  setSearchQuery("");
                  setReadinessFilter("ALL");
                  setPage(1);
                }}
              />
            </div>

            <Table unbordered>
              <TableHeader>
                <TableRow hoverable={false}>
                  <TableHead>Order &amp; Project</TableHead>
                  <TableHead className="text-right">Target &amp; WOT Lot</TableHead>
                  <TableHead>Deadline</TableHead>
                  <TableHead className="text-center">Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedOrders.length === 0 ? (
                  <TableEmpty
                    colSpan={5}
                    message="No manufacturing orders match the current filter."
                  />
                ) : (
                  paginatedOrders.map((proj) => (
                    <TableRow
                      key={proj.id}
                      onClick={() => {
                        onSelectProject(proj.id);
                        onClose();
                      }}
                      className="cursor-pointer"
                    >
                      <TableCell>
                        <div className="font-mono text-xs font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                          {proj.spk_number || proj.id}
                        </div>
                        <div className="text-xs font-semibold text-stone-800 dark:text-stone-200 mt-0.5">
                          {proj.name}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-stone-400">
                          {proj.customer_name}
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums text-xs">
                        <div className="font-bold text-stone-900 dark:text-stone-100">
                          {Number(proj.qty || 1).toLocaleString()}{" "}
                          {proj.uom || "PCS"}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-stone-400">
                          {proj.is_master_set
                            ? `Lot ${proj.lot_size} (${proj.wot_count} WOT)`
                            : "Unconfigured Lot"}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-stone-700 dark:text-stone-300 tabular-nums whitespace-nowrap">
                        {proj.due_date && proj.due_date !== "2099-12-31"
                          ? new Date(proj.due_date).toLocaleDateString(
                              "en-GB",
                              {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              },
                            )
                          : "-"}
                      </TableCell>
                      <TableCell className="text-center text-xs font-semibold">
                        {proj.bop_status !== "AUTHORIZED" ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                            <Clock className="w-3.5 h-3.5" />
                            BOP Pending
                          </span>
                        ) : proj.is_master_set ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Committed
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-stone-600 dark:text-stone-300">
                            <Layers className="w-3.5 h-3.5" />
                            Draft Setup
                          </span>
                        )}
                      </TableCell>
                      <TableCell
                        className="text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          size="xs"
                          variant={proj.is_master_set ? "secondary" : "primary"}
                          onClick={() => {
                            onClose();
                            onOpenProjectSetup(proj.id);
                          }}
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

            {filteredOrders.length > 0 && (
              <div className="px-4 py-3 border-t border-stone-200 dark:border-stone-800">
                <DataPagination
                  currentPage={page}
                  totalItems={filteredOrders.length}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                  itemLabel="manufacturing orders"
                />
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};
