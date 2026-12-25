import React, { useMemo } from "react";
import { AlertTriangle, CheckCircle2, Layers } from "lucide-react";
import { Badge } from "@/shared/ui/index";
import { cn } from "@/utils/format";
import type { DailyRecordEntry } from "./types";

export interface EnrichedProcessStep {
  id: string;
  step_sequence: number;
  process_name: string;
  station_id: string | null;
  station_name: string | null;
  station_code?: string | null;
  progress_pct: number;
  blockers_count: number;
  logs_count: number;
  is_wot_current: boolean;
}

interface ProcessProgressStripProps {
  steps: EnrichedProcessStep[];
  selectedProcessId: string;
  onSelectProcess: (processStepId: string) => void;
  stationFilterId: string;
  onChangeStationFilter: (stationId: string) => void;
}

export function buildEnrichedProcessSteps({
  scopeProcesses,
  scopeRollup,
  records,
  pendingOfflineRecords,
  currentWotProcessId,
}: {
  scopeProcesses: any[];
  scopeRollup: any | null;
  records: DailyRecordEntry[];
  pendingOfflineRecords: DailyRecordEntry[];
  currentWotProcessId?: string | null;
}): EnrichedProcessStep[] {
  const rollupById = new Map<string, any>();
  for (const rp of scopeRollup?.processes || []) {
    if (rp?.process_step_id) {
      rollupById.set(String(rp.process_step_id), rp);
    }
  }

  // Merge latest progress and blocker/log counts from WOT's records (including pending offline)
  const allMerged = [...pendingOfflineRecords, ...records];
  const wotLatestPctByProcess = new Map<string, number>();
  const logsCountByProcess = new Map<string, number>();
  const blockersCountByProcess = new Map<string, number>();

  for (const rec of allMerged) {
    const pid = rec.process_step_id ? String(rec.process_step_id) : "";
    if (!pid) continue;
    logsCountByProcess.set(pid, (logsCountByProcess.get(pid) || 0) + 1);
    if ((Boolean(rec.blocker_flag) || Boolean(rec.has_issue)) && !rec.escalated_ndp_id) {
      blockersCountByProcess.set(pid, (blockersCountByProcess.get(pid) || 0) + 1);
    }
    if (
      rec.progress_pct !== null &&
      rec.progress_pct !== undefined &&
      Number.isFinite(Number(rec.progress_pct)) &&
      !wotLatestPctByProcess.has(pid)
    ) {
      wotLatestPctByProcess.set(pid, Math.max(0, Math.min(100, Number(rec.progress_pct))));
    }
  }

  return scopeProcesses.map((p, idx) => {
    const pid = String(p.id);
    const rp = rollupById.get(pid);
    const fallbackPct =
      String(p.status || "").toUpperCase() === "COMPLETED"
        ? 100
        : Number(rp?.progress_pct ?? p.progress ?? 0);
    const progressPct = wotLatestPctByProcess.has(pid)
      ? (wotLatestPctByProcess.get(pid) as number)
      : fallbackPct;

    return {
      id: pid,
      step_sequence: Number(p.step_sequence || idx + 1),
      process_name: String(p.process_name || `Step ${idx + 1}`),
      station_id: p.station_id ? String(p.station_id) : null,
      station_name: p.station_name ? String(p.station_name) : null,
      station_code: p.station_code ? String(p.station_code) : null,
      progress_pct: Number(Math.max(0, Math.min(100, progressPct)).toFixed(0)),
      blockers_count: blockersCountByProcess.get(pid) ?? Number(rp?.blockers_count || 0),
      logs_count: logsCountByProcess.get(pid) || 0,
      is_wot_current: Boolean(currentWotProcessId && String(currentWotProcessId) === pid),
    };
  });
}

export function ProcessProgressStrip({
  steps,
  selectedProcessId,
  onSelectProcess,
  stationFilterId,
  onChangeStationFilter,
}: ProcessProgressStripProps) {
  const stationTabs = useMemo(() => {
    const map = new Map<string, string>();
    for (const st of steps) {
      if (st.station_id) {
        map.set(st.station_id, st.station_name || st.station_code || st.station_id);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [steps]);

  const visibleSteps = useMemo(() => {
    if (!stationFilterId) return steps;
    return steps.filter((s) => s.station_id === stationFilterId);
  }, [steps, stationFilterId]);

  if (steps.length === 0) {
    return (
      <div className="rounded-xl border border-stone-200 bg-stone-50/70 px-4 py-3 text-xs text-stone-600 flex items-center gap-2">
        <Layers className="w-4 h-4 text-stone-400 shrink-0" />
        <span>
          No Bill of Processes (BOP) steps configured yet for this project. Authorize BOP steps in Production Setup to enable process logging.
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10.5px] font-bold uppercase tracking-wider text-stone-600">
          Process Steps &amp; Live Progress ({steps.length})
        </span>

        {stationTabs.length > 1 && (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeStationFilter("")}
              className={cn(
                "px-2 py-0.5 rounded-md text-[10.5px] font-semibold border transition-colors cursor-pointer",
                !stationFilterId
                  ? "bg-stone-900 text-white border-stone-900"
                  : "bg-white text-stone-600 border-stone-200 hover:border-stone-300",
              )}
            >
              All Stations
            </button>
            {stationTabs.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() =>
                  onChangeStationFilter(stationFilterId === st.id ? "" : st.id)
                }
                className={cn(
                  "px-2 py-0.5 rounded-md text-[10.5px] font-semibold border transition-colors cursor-pointer",
                  stationFilterId === st.id
                    ? "bg-stone-900 text-white border-stone-900"
                    : "bg-white text-stone-600 border-stone-200 hover:border-stone-300",
                )}
              >
                {st.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
        {visibleSteps.map((step) => {
          const isSelected = step.id === selectedProcessId;
          const isDone = step.progress_pct >= 100;
          const hasBlocker = step.blockers_count > 0;
          return (
            <button
              key={step.id}
              type="button"
              onClick={() => onSelectProcess(step.id)}
              className={cn(
                "text-left p-2.5 rounded-xl border transition-all cursor-pointer space-y-1.5",
                isSelected
                  ? "bg-stone-900 text-white border-stone-900 shadow-2xs"
                  : "bg-stone-50/70 hover:bg-white text-stone-900 border-stone-200/90 hover:border-stone-300",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "font-mono tabular-nums text-[10px] font-bold px-1.5 py-0.5 rounded",
                        isSelected
                          ? "bg-white/15 text-white"
                          : "bg-stone-200/80 text-stone-700",
                      )}
                    >
                      #{step.step_sequence}
                    </span>
                    {step.is_wot_current && (
                      <Badge
                        variant={isSelected ? "info" : "info"}
                        size="sm"
                        className="text-[9.5px] px-1.5 py-0"
                      >
                        Active
                      </Badge>
                    )}
                    {hasBlocker && (
                      <span
                        className={cn(
                          "inline-flex items-center gap-0.5 text-[9.5px] font-bold px-1.5 py-0.5 rounded",
                          isSelected
                            ? "bg-rose-500/30 text-rose-100"
                            : "bg-rose-100 text-rose-700",
                        )}
                      >
                        <AlertTriangle className="w-2.5 h-2.5" />
                        {step.blockers_count}
                      </span>
                    )}
                  </div>
                  <p
                    className={cn(
                      "text-xs font-bold truncate mt-1",
                      isSelected ? "text-white" : "text-stone-900",
                    )}
                  >
                    {step.process_name}
                  </p>
                </div>

                <div className="text-right shrink-0">
                  <span
                    className={cn(
                      "font-mono tabular-nums text-xs font-bold inline-flex items-center gap-1",
                      isSelected
                        ? "text-white"
                        : isDone
                          ? "text-emerald-700"
                          : "text-stone-700",
                    )}
                  >
                    {isDone && <CheckCircle2 className="w-3 h-3" />}
                    {step.progress_pct}%
                  </span>
                </div>
              </div>

              <div
                className={cn(
                  "w-full h-1.5 rounded-full overflow-hidden",
                  isSelected ? "bg-white/20" : "bg-stone-200",
                )}
              >
                <div
                  className={cn(
                    "h-full transition-all duration-300",
                    hasBlocker
                      ? "bg-rose-500"
                      : isDone
                        ? "bg-emerald-500"
                        : isSelected
                          ? "bg-white"
                          : "bg-stone-700",
                  )}
                  style={{ width: `${step.progress_pct}%` }}
                />
              </div>

              <div
                className={cn(
                  "flex items-center justify-between text-[10px]",
                  isSelected ? "text-stone-300" : "text-stone-500",
                )}
              >
                <span className="truncate">
                  {step.station_name || "Unassigned Station"}
                </span>
                <span className="font-mono tabular-nums shrink-0">
                  {step.logs_count} log{step.logs_count === 1 ? "" : "s"}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
