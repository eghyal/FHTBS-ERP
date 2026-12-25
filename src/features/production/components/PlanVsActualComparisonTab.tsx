import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  AlertOctagon,
  Clock,
  RefreshCw,
  Search,
  Check,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Select } from "@/shared/ui/Select";
import { StatCard } from "@/shared/ui/StatCard";
import { useInterval } from "@/hooks/useInterval";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { cn } from "@/utils/format";
import { DailyRecordPanel } from "./DailyRecordPanel";
import type { PlanVsActualComparisonResult, PlanVsActualStep } from "@/services/planVsActualService";

interface PlanVsActualComparisonTabProps {
  user: any;
  projects: any[];
  defaultProjectId?: string;
  defaultWotId?: string;
}

export const PlanVsActualComparisonTab: React.FC<PlanVsActualComparisonTabProps> = ({
  user,
  projects,
  defaultProjectId,
  defaultWotId,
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

  const fetchPlanVsActual = useCallback(
    async (isBackground: unknown = false) => {
      if (!selectedProjectId) return;
      const background = isBackground === true;
      if (!background) {
        setIsLoading(true);
      }
      try {
        const res = await apiFetch(
          `/api/production/plan-vs-actual/${selectedProjectId}`,
          { silent: background },
          user?.username,
        );
        if (res.ok && res.data) {
          setComparisonData(res.data);
          if (res.data.steps && res.data.steps.length > 0) {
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
          showToast("Failed to load Plan vs Actual comparison", "error");
        }
      } finally {
        if (!background) {
          setIsLoading(false);
        }
      }
    },
    [selectedProjectId, user?.username, showToast],
  );

  useEffect(() => {
    fetchPlanVsActual();
  }, [fetchPlanVsActual]);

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
    <div className="space-y-4">
      {/* Top Project Selector & Sync Bar */}
      <div className="bg-white border border-stone-200 rounded-xl p-3.5 shadow-2xs flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[260px]">
            <Select
              label="Manufacturing Project"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.spk_number || p.id}) — Due: {p.due_date}
                </option>
              ))}
            </Select>
          </div>

          {selectedProjectObj && (
            <div className="flex flex-wrap items-center gap-2 pt-2 lg:pt-4">
              <span className="px-2.5 py-1 rounded-md text-xs font-mono font-bold bg-stone-100 text-stone-800 border border-stone-200">
                Target: {selectedProjectObj.qty || 1} UNIT
              </span>
              <span className="px-2.5 py-1 rounded-md text-xs font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                Lot Size: {selectedProjectObj.lot_size || 1}
              </span>
              <span className="px-2.5 py-1 rounded-md text-xs font-medium bg-stone-50 text-stone-700 border border-stone-200">
                Customer: {selectedProjectObj.customer || selectedProjectObj.customer_name || "Internal"}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] text-stone-400 font-mono hidden sm:inline-block">
            Auto-refresh 30s
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => fetchPlanVsActual(false)}
            disabled={isLoading}
            leftIcon={<RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />}
          >
            Sync
          </Button>
        </div>
      </div>

      {/* KPI 5-Column Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard
          label="Schedule Adherence"
          value={`${kpi.schedule_adherence_pct}%`}
          subtitle={`${kpi.on_track_steps + kpi.completed_steps}/${kpi.total_steps} steps on track`}
          variant="emerald"
        />
        <StatCard
          label="On-Track"
          value={kpi.on_track_steps}
          subtitle="Aligned with PPIC Takt"
        />
        <StatCard
          label="Lagging"
          value={kpi.lagging_steps}
          subtitle="Delay <= 1 Takt"
          variant={kpi.lagging_steps > 0 ? "warning" : "default"}
        />
        <StatCard
          label="Critical Delay"
          value={kpi.critical_delay_steps}
          subtitle="Past deadline or NDP"
          variant={kpi.critical_delay_steps > 0 ? "danger" : "default"}
        />
        <StatCard
          label="Actual Logs Today"
          value={`${kpi.today_records_count} Logs`}
          subtitle={`${kpi.open_issues_count} open issues reported`}
        />
      </div>

      {/* TWO-COLUMN SPLIT LAYOUT: PLAN (LEFT) VS CONSOLIDATED PROCESS LOGGING (RIGHT) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN (6 cols): Read-Only Planned PPIC Schedule & Deviation */}
        <div className="lg:col-span-6 space-y-3">
          {/* Filter Bar */}
          <div className="bg-white border border-stone-200 rounded-xl p-3 shadow-2xs flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center bg-stone-100 border border-stone-200 rounded-lg p-0.5 text-xs font-semibold">
              {[
                { id: "ALL", label: "All Steps" },
                { id: "ON_TRACK", label: "On Track" },
                { id: "LAG", label: "Lagging" },
                { id: "CRITICAL_DELAY", label: "Critical" },
                { id: "COMPLETED", label: "Completed" },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setDeviationFilter(f.id)}
                  className={cn(
                    "px-3 py-1 rounded-md transition-all cursor-pointer",
                    deviationFilter === f.id
                      ? "bg-white text-stone-900 shadow-2xs font-bold border border-stone-200/80"
                      : "text-stone-600 hover:text-stone-900",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <Input
              leftIcon={<Search />}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search process or station..."
              wrapperClassName="min-w-[200px]"
            />
          </div>

          {/* Process Steps Cards List */}
          {filteredSteps.length === 0 ? (
            <div className="bg-white border border-stone-200 rounded-xl p-10 text-center text-stone-500 shadow-2xs space-y-1">
              <h4 className="font-semibold text-stone-800 text-sm">No processes found</h4>
              <p className="text-xs text-stone-500">
                This project does not have a BOP sequence yet or none match the active filter.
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
                      "p-4 rounded-xl border transition-all cursor-pointer shadow-2xs flex flex-col gap-3",
                      isSelected
                        ? "border-stone-900 bg-stone-50/70"
                        : "bg-white border-stone-200 hover:border-stone-300",
                      isCritical && !isSelected && "border-rose-200 bg-rose-50/20",
                    )}
                  >
                    {/* Header Row */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="w-6 h-6 rounded-md bg-stone-100 border border-stone-200 text-stone-800 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                          #{step.step_sequence}
                        </span>
                        <div>
                          <h4 className="text-sm font-bold text-stone-900 leading-snug">
                            {step.process_name}
                          </h4>
                          <div className="flex items-center gap-1.5 text-xs text-stone-500 mt-0.5">
                            <span className="font-medium text-emerald-700">{step.station_name}</span>
                            {step.machine_code && (
                              <>
                                <span className="text-stone-300">·</span>
                                <span className="font-mono text-stone-600">
                                  Machine: {step.machine_code}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Deviation Badge */}
                      <span
                        className={cn(
                          "px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider shrink-0 inline-flex items-center gap-1 border",
                          isDone
                            ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                            : isCritical
                              ? "bg-rose-50 text-rose-800 border-rose-200"
                              : isLag
                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                : "bg-stone-100 text-stone-800 border-stone-200",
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
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-stone-500">
                          Actual Progress:{" "}
                          <strong className="text-stone-900 font-mono">
                            {step.actual_progress}%
                          </strong>{" "}
                          ({step.completed_qty}/{step.target_qty} UNIT)
                        </span>
                        <span className="font-mono text-stone-600 text-[11px]">
                          Target: {step.planned_start_date || "—"} to{" "}
                          {step.planned_end_date || "—"} ({step.planned_hours}h)
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-stone-100 overflow-hidden">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all",
                            isDone
                              ? "bg-emerald-600"
                              : isCritical
                                ? "bg-rose-500"
                                : isLag
                                  ? "bg-amber-500"
                                  : "bg-stone-800",
                          )}
                          style={{
                            width: `${Math.min(100, Math.max(2, step.actual_progress))}%`,
                          }}
                        />
                      </div>
                    </div>

                    {/* Deviation Reason Warning */}
                    {step.deviation_reason && (
                      <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] flex items-center gap-1.5 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        <span>{step.deviation_reason}</span>
                      </div>
                    )}

                    {/* Latest Floor Record Summary */}
                    {step.latest_record ? (
                      <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200/80 text-[11px] text-stone-700 flex items-start justify-between gap-2">
                        <div>
                          <span className="text-stone-400 font-mono">
                            Latest Log ({step.latest_record.record_date}):{" "}
                          </span>
                          <span className="font-medium text-stone-800">
                            {step.latest_record.activity}
                          </span>
                          {step.latest_record.issue && (
                            <span className="text-rose-600 block mt-0.5 font-medium">
                              Issue: {step.latest_record.issue}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-stone-400 font-mono shrink-0">
                          {step.latest_record.reported_by}
                        </span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-stone-400">
                        No actual floor activity logged for this step yet.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (6 cols): Consolidated High-Speed Daily Record Panel */}
        <div className="lg:col-span-6 sticky top-6 space-y-3">
          <DailyRecordPanel
            projectId={selectedProjectId}
            projectName={selectedProjectObj?.name}
            selectedStepId={selectedStep?.id}
            selectedStationId={selectedStep?.station_id || undefined}
            defaultWotId={defaultWotId}
            onSelectStepId={(stepId) => {
              const found = comparisonData?.steps?.find((s) => s.id === stepId);
              if (found) setSelectedStep(found);
            }}
            user={user}
            onRecordCreated={() => fetchPlanVsActual(false)}
          />

          <div className="p-3.5 bg-stone-50 border border-stone-200 rounded-xl text-xs text-stone-700 space-y-1">
            <div className="font-bold text-stone-900">
              Real-Time Plan vs. Actual Sync
            </div>
            <p className="text-stone-500 leading-relaxed text-[11px]">
              Submitted daily records immediately update process deviation status on the left and synchronize with PPIC telemetry.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
