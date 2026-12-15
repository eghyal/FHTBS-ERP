import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  AlertOctagon,
  Clock,
  RefreshCw,
  Search,
  Filter,
  Calendar,
  Layers,
  ArrowRight,
  TrendingUp,
  Cpu,
  Factory,
  Check,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Badge } from "@/components/ui/Badge";
import { StatCard } from "@/components/ui/StatCard";
import { useInterval } from "@/hooks/useInterval";
import { useToast } from "@/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { cn } from "@/utils/format";
import { DailyRecordPanel } from "./DailyRecordPanel";
import type { PlanVsActualComparisonResult, PlanVsActualStep } from "@/services/planVsActualService";

interface PlanVsActualComparisonTabProps {
  user: any;
  projects: any[];
  defaultProjectId?: string;
}

export const PlanVsActualComparisonTab: React.FC<PlanVsActualComparisonTabProps> = ({
  user,
  projects,
  defaultProjectId,
}) => {
  const { showToast } = useToast();

  const [selectedProjectId, setSelectedProjectId] = useState<string>(() => {
    return defaultProjectId || (projects.length > 0 ? projects[0].id : "");
  });

  const [comparisonData, setComparisonData] = useState<PlanVsActualComparisonResult | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedStep, setSelectedStep] = useState<PlanVsActualStep | null>(null);
  const [deviationFilter, setDeviationFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const fetchPlanVsActual = useCallback(async (isBackground: unknown = false) => {
    if (!selectedProjectId) return;
    const background = isBackground === true;
    if (!background) {
      setIsLoading(true);
    }
    try {
      const res = await apiFetch(
        `/api/production/plan-vs-actual/${selectedProjectId}`,
        { silent: background },
        user?.username
      );
      if (res.ok && res.data) {
        setComparisonData(res.data);
        if (res.data.steps && res.data.steps.length > 0) {
          // Keep current step or select first
          setSelectedStep((prev) => {
            if (!prev) return res.data.steps[0];
            const found = res.data.steps.find((s: any) => s.id === prev.id);
            return found || res.data.steps[0];
          });
        }
      }
    } catch (err: any) {
      console.error(err);
      if (!background) {
        showToast("Gagal memuat perbandingan Plan vs Actual", "error");
      }
    } finally {
      if (!background) {
        setIsLoading(false);
      }
    }
  }, [selectedProjectId, user?.username, showToast]);

  useEffect(() => {
    fetchPlanVsActual();
  }, [fetchPlanVsActual]);

  // Polling auto-refresh every 30 seconds
  useInterval(() => fetchPlanVsActual(true), 30000);

  const kpi = comparisonData?.kpi || {
    total_steps: 0,
    completed_steps: 0,
    on_track_steps: 0,
    lagging_steps: 0,
    critical_delay_steps: 0,
    schedule_adherence_pct: 100,
    planned_hours_total: 0,
    actual_hours_estimate: 0,
    today_records_count: 0,
    open_issues_count: 0,
    active_ndps_count: 0,
  };

  const filteredSteps = useMemo(() => {
    if (!comparisonData?.steps) return [];
    return comparisonData.steps.filter((s) => {
      if (deviationFilter !== "ALL" && s.deviation_status !== deviationFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const mName = s.process_name.toLowerCase().includes(q);
        const mStn = s.station_name.toLowerCase().includes(q);
        const mMach = (s.machine_code || "").toLowerCase().includes(q);
        if (!mName && !mStn && !mMach) return false;
      }
      return true;
    });
  }, [comparisonData?.steps, deviationFilter, searchQuery]);

  const selectedProjectObj = useMemo(() => {
    return projects.find((p) => p.id === selectedProjectId) || comparisonData?.project;
  }, [projects, selectedProjectId, comparisonData?.project]);

  return (
    <div className="space-y-6">
      {/* Top Project Selector & Real-Time Sync Bar */}
      <div className="bg-white border border-stone-200/90 rounded-2xl p-4 shadow-2xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[280px]">
            <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-wider mb-1">
              Pilih Proyek Manufaktur
            </label>
            <Select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="text-xs font-semibold h-9"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.spk_number || p.id}) — Due: {p.due_date}
                </option>
              ))}
            </Select>
          </div>

          {selectedProjectObj && (
            <div className="flex items-center gap-2 pt-4 md:pt-0">
              <span className="px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-stone-100 text-stone-800 border border-stone-200">
                Target: {selectedProjectObj.qty || 1} UNIT
              </span>
              <span className="px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                Lot Size: {selectedProjectObj.lot_size || 1}
              </span>
              <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-blue-50 text-blue-800 border border-blue-200">
                Customer: {selectedProjectObj.customer || selectedProjectObj.customer_name || "Internal"}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="text-[11px] text-stone-400 font-mono hidden sm:inline-block">
            Auto-refresh 30s
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={fetchPlanVsActual}
            disabled={isLoading}
            className="gap-1.5"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
            <span>Sinkronisasi</span>
          </Button>
        </div>
      </div>

      {/* KPI 5-Column Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard
          label="Kepatuhan Jadwal (Adherence)"
          value={`${kpi.schedule_adherence_pct}%`}
          subtitle={`${kpi.on_track_steps + kpi.completed_steps}/${kpi.total_steps} proses on-track`}
          icon={<TrendingUp className="w-4 h-4 text-emerald-600" />}
        />
        <StatCard
          label="On-Track"
          value={kpi.on_track_steps}
          subtitle="Sesuai rencana Takt PPIC"
          icon={<CheckCircle2 className="w-4 h-4 text-emerald-600" />}
        />
        <StatCard
          label="Lagging (Tertinggal)"
          value={kpi.lagging_steps}
          subtitle="Keterlambatan <= 1 Takt"
          icon={<Clock className="w-4 h-4 text-amber-600" />}
        />
        <StatCard
          label="Critical Delay"
          value={kpi.critical_delay_steps}
          subtitle="Melewati deadline / NDP"
          icon={<AlertOctagon className="w-4 h-4 text-rose-600" />}
        />
        <StatCard
          label="Catatan Aktual Hari Ini"
          value={`${kpi.today_records_count} Log`}
          subtitle={`${kpi.open_issues_count} kendala dilaporkan`}
          icon={<Layers className="w-4 h-4 text-indigo-600" />}
        />
      </div>

      {/* TWO-COLUMN SPLIT LAYOUT: PLAN (LEFT) VS EMBEDDED ACTUAL PANEL (RIGHT) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (7 cols): Read-Only Planned PPIC Schedule & Progress Deviation */}
        <div className="lg:col-span-7 space-y-4">
          {/* Filter Bar */}
          <div className="bg-white border border-stone-200/80 rounded-2xl p-3 shadow-2xs flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center bg-stone-100 rounded-lg p-0.5 text-xs font-semibold">
              {[
                { id: "ALL", label: "Semua Proses" },
                { id: "ON_TRACK", label: "On Track" },
                { id: "LAG", label: "Lagging" },
                { id: "CRITICAL_DELAY", label: "Critical" },
                { id: "COMPLETED", label: "Selesai" },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setDeviationFilter(f.id)}
                  className={cn(
                    "px-3 py-1.5 rounded-md transition-all cursor-pointer",
                    deviationFilter === f.id
                      ? "bg-white text-stone-900 shadow-xs font-bold"
                      : "text-stone-600 hover:text-stone-900"
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[180px]">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-stone-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari proses/stasiun..."
                className="text-xs pl-8 h-8"
              />
            </div>
          </div>

          {/* Process Steps Cards List */}
          {filteredSteps.length === 0 ? (
            <div className="bg-white border border-stone-200/80 rounded-2xl p-10 text-center text-stone-500 shadow-2xs">
              <Factory className="w-10 h-10 mx-auto text-stone-300 mb-2" />
              <h4 className="font-semibold text-slate-800 text-sm">Tidak ada proses ditemukan</h4>
              <p className="text-xs text-stone-500 mt-1">
                Proyek ini belum memiliki urutan proses BOP atau tidak sesuai filter.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredSteps.map((step) => {
                const isSelected = selectedStep?.id === step.id;
                const isCritical = step.deviation_status === "CRITICAL_DELAY";
                const isLag = step.deviation_status === "LAG";
                const isDone = step.deviation_status === "COMPLETED";

                return (
                  <div
                    key={step.id}
                    onClick={() => setSelectedStep(step)}
                    className={cn(
                      "p-4 rounded-2xl border transition-all cursor-pointer shadow-2xs flex flex-col gap-3",
                      isSelected
                        ? "border-indigo-500 bg-indigo-50/20 ring-2 ring-indigo-500/20"
                        : "bg-white border-stone-200 hover:border-stone-300",
                      isCritical && !isSelected && "border-rose-200 bg-rose-50/20"
                    )}
                  >
                    {/* Header Row: Sequence, Process Name, and Deviation Badge */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-stone-100 text-stone-800 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                          #{step.step_sequence}
                        </span>
                        <div>
                          <h4 className="text-sm font-bold text-slate-900 leading-snug">
                            {step.process_name}
                          </h4>
                          <div className="flex items-center gap-1.5 text-xs text-stone-500 mt-0.5">
                            <span className="font-medium text-emerald-700">{step.station_name}</span>
                            {step.machine_code && (
                              <>
                                <span className="text-stone-300">·</span>
                                <span className="font-mono text-stone-600">Mesin: {step.machine_code}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Deviation Badge */}
                      <span
                        className={cn(
                          "px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0 flex items-center gap-1",
                          isDone
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                            : isCritical
                            ? "bg-rose-100 text-rose-800 border border-rose-300"
                            : isLag
                            ? "bg-amber-100 text-amber-800 border border-amber-300"
                            : "bg-blue-50 text-blue-800 border border-blue-200"
                        )}
                      >
                        {isDone ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>COMPLETED</span>
                          </>
                        ) : isCritical ? (
                          <>
                            <AlertOctagon className="w-3 h-3" />
                            <span>CRITICAL DELAY</span>
                          </>
                        ) : isLag ? (
                          <>
                            <Clock className="w-3 h-3" />
                            <span>LAGGING</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3 h-3" />
                            <span>ON TRACK</span>
                          </>
                        )}
                      </span>
                    </div>

                    {/* Progress Bar & Schedule Target Window */}
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-stone-500">
                          Realisasi Progres: <strong className="text-slate-800">{step.actual_progress}%</strong> ({step.completed_qty}/{step.target_qty} UNIT)
                        </span>
                        <span className="font-mono text-stone-600 text-[11px]">
                          Target: {step.planned_start_date || "—"} s/d {step.planned_end_date || "—"} ({step.planned_hours}h)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-stone-100 overflow-hidden">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all",
                            isDone
                              ? "bg-emerald-500"
                              : isCritical
                              ? "bg-rose-500"
                              : isLag
                              ? "bg-amber-500"
                              : "bg-indigo-600"
                          )}
                          style={{ width: `${Math.min(100, Math.max(2, step.actual_progress))}%` }}
                        />
                      </div>
                    </div>

                    {/* Deviation Reason Warning */}
                    {step.deviation_reason && (
                      <div className="p-2 rounded-xl bg-rose-50/80 border border-rose-200 text-rose-800 text-[11px] flex items-center gap-1.5 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        <span>{step.deviation_reason}</span>
                      </div>
                    )}

                    {/* Latest Floor Record Summary */}
                    {step.latest_record ? (
                      <div className="p-2 rounded-xl bg-stone-50 border border-stone-200/80 text-[11px] text-stone-700 flex items-start justify-between gap-2">
                        <div>
                          <span className="text-stone-400 font-mono">
                            Catatan Terakhir ({step.latest_record.record_date}):{" "}
                          </span>
                          <span className="font-medium text-slate-800">
                            {step.latest_record.activity}
                          </span>
                          {step.latest_record.issue && (
                            <span className="text-rose-600 block mt-0.5">
                              ⚠️ Kendala: {step.latest_record.issue}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-stone-400 font-mono shrink-0">
                          {step.latest_record.reported_by}
                        </span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-stone-400 italic">
                        Belum ada catatan aktivitas aktual yang dilaporkan untuk stasiun ini hari ini.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (5 cols): Embedded Daily Record Panel for Direct Floor Logging */}
        <div className="lg:col-span-5 sticky top-6 space-y-4">
          <DailyRecordPanel
            projectId={selectedProjectId}
            projectName={selectedProjectObj?.name}
            selectedStepId={selectedStep?.id}
            selectedStationId={selectedStep?.station_id || undefined}
            user={user}
            onRecordCreated={fetchPlanVsActual}
          />

          {/* Quick Guidance Box */}
          <div className="p-4 bg-indigo-50/60 border border-indigo-200/80 rounded-2xl text-xs text-indigo-900 space-y-1">
            <div className="font-bold flex items-center gap-1.5 text-indigo-950">
              <Zap className="w-4 h-4 text-indigo-600" />
              <span>Sinkronisasi Otomatis Plan vs Actual</span>
            </div>
            <p className="text-stone-600 leading-relaxed text-[11px]">
              Setiap catatan harian yang dikirim langsung memperbarui status deviation di kolom kiri secara real-time dan disinkronkan ke Command Center serta telemetri PPIC.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
