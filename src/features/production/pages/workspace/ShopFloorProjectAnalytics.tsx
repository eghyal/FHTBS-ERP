import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
} from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge, Button, Card } from "@/shared/ui/index";
import { cn } from "@/utils/format";
import type {
  PlanVsActualComparisonResult,
  PlanVsActualSeriesPoint,
  PlanVsActualStep,
} from "@/services/planVsActualService";
import type { DailyRecordEntry, TerminalWot, UnifiedProject } from "./types";

interface ShopFloorProjectAnalyticsProps {
  project: UnifiedProject;
  comparison: PlanVsActualComparisonResult | null;
  isLoadingComparison: boolean;
  wots: TerminalWot[];
  records: DailyRecordEntry[];
  scopeRollup: any | null;
  onJumpToPlanVsActual: () => void;
}

function toIsoDay(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normalizeIsoDay(raw?: string | null): string | null {
  if (!raw) return null;
  const s = String(raw).slice(0, 10);
  if (s.startsWith("2099-") || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return s;
}

interface PercentageBarCardProps {
  title: string;
  pct: number;
  subtitle: string;
  tone?: "emerald" | "stone" | "amber";
}

function PercentageBarCard({
  title,
  pct,
  subtitle,
  tone = "emerald",
}: PercentageBarCardProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const barColorClass =
    tone === "emerald"
      ? "bg-emerald-600"
      : tone === "amber"
        ? "bg-amber-500"
        : "bg-stone-900";

  return (
    <Card padding="md" className="space-y-2.5">
      <div className="space-y-1">
        <span className="text-[10.5px] font-bold uppercase tracking-wider text-stone-500 block">
          {title}
        </span>
        <div className="font-mono tabular-nums text-2xl font-black text-stone-900 leading-none">
          {clamped}%
        </div>
      </div>

      <div
        className="w-full h-2 rounded-full bg-stone-200/80 overflow-hidden"
        role="progressbar"
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={title}
      >
        <div
          className={cn("h-full rounded-full transition-all duration-500", barColorClass)}
          style={{ width: `${clamped}%` }}
        />
      </div>

      <p className="text-xs font-medium text-stone-600 leading-snug truncate">
        {subtitle}
      </p>
    </Card>
  );
}

function CustomDotLineTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: PlanVsActualSeriesPoint }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;
  const variance =
    pt.actual_pct !== null ? Number((pt.actual_pct - pt.planned_pct).toFixed(1)) : null;

  return (
    <div className="bg-white border border-stone-200 rounded-xl shadow-md px-3 py-2 text-xs space-y-1 min-w-[175px]">
      <div className="flex items-center justify-between gap-2 border-b border-stone-100 pb-1">
        <span className="font-mono font-bold text-stone-900">{pt.date}</span>
        {pt.milestone_label && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-stone-100 text-stone-700">
            {pt.milestone_label}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-stone-500">Planned</span>
        <span className="font-mono font-bold text-stone-700">{pt.planned_pct}%</span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-emerald-700 font-medium">Actual</span>
        <span className="font-mono font-bold text-emerald-700">
          {pt.actual_pct !== null ? `${pt.actual_pct}%` : "—"}
        </span>
      </div>
      {variance !== null && (
        <div className="flex items-center justify-between gap-3 text-[11px] pt-0.5 border-t border-stone-100">
          <span className="text-stone-500">Variance</span>
          <span
            className={cn(
              "font-mono font-bold",
              variance >= 0 ? "text-emerald-700" : "text-rose-600",
            )}
          >
            {variance >= 0 ? `+${variance}%` : `${variance}%`}
          </span>
        </div>
      )}
      {pt.daily_logs_count > 0 && (
        <div className="text-[10.5px] font-mono text-stone-500">
          {pt.daily_logs_count} daily log{pt.daily_logs_count === 1 ? "" : "s"}
        </div>
      )}
    </div>
  );
}

export function ShopFloorProjectAnalytics({
  project,
  comparison,
  isLoadingComparison,
  wots,
  records,
  scopeRollup,
  onJumpToPlanVsActual,
}: ShopFloorProjectAnalyticsProps) {
  const todayIso = useMemo(() => toIsoDay(new Date()), []);
  const [cursorMonth, setCursorMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDayIso, setSelectedDayIso] = useState<string>(todayIso);

  const steps: PlanVsActualStep[] = comparison?.steps || [];
  const kpi = comparison?.kpi;

  // 1. Percentage Ring Metrics
  const projectRollupPct = Number(
    scopeRollup?.project_progress_pct ?? project.overall_progress ?? 0,
  );
  const totalWots = wots.length || project.wot_count || 0;
  const completedWots =
    wots.length > 0
      ? wots.filter((w) => {
          const st = String(w.status || "").toUpperCase();
          return st === "COMPLETED" || st === "FINISHED";
        }).length
      : project.completed_wot_count || 0;
  const wotCompletionPct = totalWots > 0 ? (completedWots / totalWots) * 100 : 0;

  const totalSteps = kpi?.total_steps ?? (project.bop_count || 0);
  const completedSteps = kpi?.completed_steps ?? (project.completed_bop_count || 0);
  const bopCompletionPct = totalSteps > 0 ? (completedSteps / totalSteps) * 100 : projectRollupPct;
  const adherencePct = kpi?.schedule_adherence_pct ?? 100;

  // 2. Dot-Line Chart Series
  const chartSeries = useMemo<PlanVsActualSeriesPoint[]>(() => {
    if (comparison?.progress_series && comparison.progress_series.length > 0) {
      return comparison.progress_series;
    }
    return [
      {
        date: normalizeIsoDay(project.start_date) || todayIso,
        label: "Start",
        planned_pct: 0,
        actual_pct: 0,
        daily_logs_count: 0,
      },
      {
        date: todayIso,
        label: "Today",
        planned_pct: 50,
        actual_pct: Number(projectRollupPct.toFixed(1)),
        daily_logs_count: project.today_record_count || 0,
      },
      {
        date: normalizeIsoDay(project.due_date) || todayIso,
        label: "Due",
        planned_pct: 100,
        actual_pct: null,
        daily_logs_count: 0,
      },
    ];
  }, [comparison?.progress_series, project.start_date, project.due_date, project.today_record_count, projectRollupPct, todayIso]);

  const latestVariance = useMemo(() => {
    const actualPoints = chartSeries.filter((p) => p.actual_pct !== null);
    const last = actualPoints[actualPoints.length - 1];
    if (!last || last.actual_pct === null) return null;
    return Number((last.actual_pct - last.planned_pct).toFixed(1));
  }, [chartSeries]);

  // 3. Calendar Grid & Daily Inspector Data
  const year = cursorMonth.getFullYear();
  const month = cursorMonth.getMonth();
  const monthLabel = cursorMonth.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  const dueDayIso = normalizeIsoDay(project.due_date);
  const startDayIso = normalizeIsoDay(project.start_date);

  const recordsByDay = useMemo(() => {
    const map = new Map<string, DailyRecordEntry[]>();
    for (const r of records) {
      const iso = normalizeIsoDay(r.record_date);
      if (!iso) continue;
      if (!map.has(iso)) map.set(iso, []);
      map.get(iso)!.push(r);
    }
    return map;
  }, [records]);

  const calendarCells = useMemo(() => {
    const firstDayOfMonth = new Date(year, month, 1);
    const startWeekday = (firstDayOfMonth.getDay() + 6) % 7; // Mon=0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ iso: string | null; dayNum: number | null }> = [];
    for (let i = 0; i < startWeekday; i++) {
      cells.push({ iso: null, dayNum: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ iso: toIsoDay(new Date(year, month, d)), dayNum: d });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ iso: null, dayNum: null });
    }
    return cells;
  }, [year, month]);

  const selectedDayRecords = useMemo(
    () => recordsByDay.get(selectedDayIso) || [],
    [recordsByDay, selectedDayIso],
  );

  const selectedDayPlannedSteps = useMemo(() => {
    return steps.filter((s) => {
      const sStart = normalizeIsoDay(s.planned_start_date);
      const sEnd = normalizeIsoDay(s.planned_end_date);
      if (!sStart && !sEnd) return false;
      if (sStart && sEnd) return selectedDayIso >= sStart && selectedDayIso <= sEnd;
      return selectedDayIso === sStart || selectedDayIso === sEnd;
    });
  }, [steps, selectedDayIso]);

  return (
    <div className="space-y-4">
      {/* ROW 1: PERCENTAGE PROGRESS BAR CARDS & STEP ADHERENCE BREAKDOWN */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <PercentageBarCard
          title="Overall Progress"
          pct={projectRollupPct}
          subtitle={`${project.qty.toLocaleString()} ${project.uom} order target`}
          tone="emerald"
        />
        <PercentageBarCard
          title="WOT Completion"
          pct={wotCompletionPct}
          subtitle={`${completedWots} of ${totalWots} WOT sub-lots done`}
          tone="stone"
        />
        <PercentageBarCard
          title="Process Steps"
          pct={bopCompletionPct}
          subtitle={`${completedSteps} of ${totalSteps} BOP steps finished`}
          tone="emerald"
        />
        <PercentageBarCard
          title="Schedule Adherence"
          pct={adherencePct}
          subtitle={
            kpi
              ? `${kpi.lagging_steps} lagging · ${kpi.critical_delay_steps} critical`
              : "Synced with PPIC schedule"
          }
          tone={
            (kpi?.critical_delay_steps || 0) > 0 || (kpi?.lagging_steps || 0) > 0
              ? "amber"
              : "emerald"
          }
        />
      </div>

      {/* ROW 2: ACTUAL VS PLANNED % DOT-LINE CHART */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-stone-100">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-700" />
              <h3 className="text-sm font-bold text-stone-900">
                Planned vs Actual Progress Trajectory (%)
              </h3>
              {latestVariance !== null && (
                <Badge
                  variant={latestVariance >= 0 ? "success" : "warning"}
                  size="sm"
                  className="font-mono tabular-nums"
                >
                  {latestVariance >= 0 ? `+${latestVariance}% Ahead` : `${latestVariance}% Variance`}
                </Badge>
              )}
            </div>
            <p className="text-xs text-stone-500">
              Cumulative PPIC planned curve against actual shop-floor process logs over time.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 text-stone-600 font-medium">
              <span className="w-3 h-0.5 bg-stone-500 inline-block" />
              Planned %
            </span>
            <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
              Actual %
            </span>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              rightIcon={<ArrowRight className="w-3 h-3" />}
              onClick={onJumpToPlanVsActual}
            >
              Log in Plan vs Actual
            </Button>
          </div>
        </div>

        <div className="w-full h-[260px]">
          {isLoadingComparison && !comparison ? (
            <div className="h-full flex items-center justify-center text-xs text-stone-400">
              Loading planned vs actual chart...
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={260} minWidth={240}>
              <LineChart
                data={chartSeries}
                margin={{ top: 10, right: 16, left: -12, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: "#78716c" }}
                  axisLine={{ stroke: "#d6d3d1" }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fontSize: 11, fill: "#78716c" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<CustomDotLineTooltip />} />
                <Line
                  type="monotone"
                  dataKey="planned_pct"
                  name="Planned %"
                  stroke="#78716c"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  dot={{ r: 3.5, fill: "#ffffff", stroke: "#78716c", strokeWidth: 2 }}
                  activeDot={{ r: 5, fill: "#57534e", stroke: "#ffffff", strokeWidth: 2 }}
                />
                <Line
                  type="monotone"
                  dataKey="actual_pct"
                  name="Actual %"
                  stroke="#059669"
                  strokeWidth={2.5}
                  connectNulls={false}
                  dot={{ r: 4.5, fill: "#059669", stroke: "#ffffff", strokeWidth: 2 }}
                  activeDot={{ r: 6.5, fill: "#047857", stroke: "#ffffff", strokeWidth: 2 }}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>

      {/* ROW 3: INTERACTIVE PROJECT SCHEDULE & LOG CALENDAR + SELECTED-DAY INSPECTOR */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Calendar Grid (7 cols) */}
        <Card padding="lg" className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-100">
            <div className="flex items-center gap-2">
              <CalendarIcon className="w-4 h-4 text-stone-700" />
              <h3 className="text-sm font-bold text-stone-900">
                Project Schedule &amp; Activity Calendar
              </h3>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                size="icon-xs"
                onClick={() => setCursorMonth(new Date(year, month - 1, 1))}
                title="Previous Month"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </Button>
              <span className="text-xs font-bold text-stone-800 min-w-[118px] text-center">
                {monthLabel}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="icon-xs"
                onClick={() => setCursorMonth(new Date(year, month + 1, 1))}
                title="Next Month"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  const now = new Date();
                  setCursorMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                  setSelectedDayIso(todayIso);
                }}
              >
                Today
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase tracking-wider text-stone-400">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {calendarCells.map((cell, idx) => {
              if (!cell.iso || cell.dayNum === null) {
                return (
                  <div
                    key={`empty-${idx}`}
                    className="h-14 rounded-lg bg-stone-50/40 border border-stone-100"
                  />
                );
              }
              const dayLogs = recordsByDay.get(cell.iso) || [];
              const hasIssue = dayLogs.some(
                (r) => Boolean(r.has_issue) || Boolean(r.issue?.trim()),
              );
              const isSelected = cell.iso === selectedDayIso;
              const isToday = cell.iso === todayIso;
              const isDue = dueDayIso === cell.iso;
              const isStart = startDayIso === cell.iso;
              const plannedHere = steps.some((s) => {
                const st = normalizeIsoDay(s.planned_start_date);
                const en = normalizeIsoDay(s.planned_end_date);
                return Boolean(st && en && cell.iso! >= st && cell.iso! <= en);
              });

              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => setSelectedDayIso(cell.iso!)}
                  className={cn(
                    "h-14 p-1.5 rounded-lg border text-left transition-all cursor-pointer flex flex-col justify-between",
                    isSelected
                      ? "bg-stone-900 text-white border-stone-900"
                      : plannedHere
                        ? "bg-stone-50 hover:bg-stone-100/80 border-stone-200 text-stone-900"
                        : "bg-white hover:bg-stone-50 border-stone-200/70 text-stone-800",
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={cn(
                        "text-[11px] font-mono tabular-nums font-bold",
                        isToday && !isSelected && "text-emerald-700 underline",
                      )}
                    >
                      {cell.dayNum}
                    </span>
                    {isDue && (
                      <span
                        className={cn(
                          "text-[8.5px] font-bold uppercase px-1 rounded",
                          isSelected
                            ? "bg-rose-500 text-white"
                            : "bg-rose-100 text-rose-700",
                        )}
                      >
                        Due
                      </span>
                    )}
                    {isStart && !isDue && (
                      <span
                        className={cn(
                          "text-[8.5px] font-bold uppercase px-1 rounded",
                          isSelected
                            ? "bg-white/20 text-white"
                            : "bg-stone-200 text-stone-700",
                        )}
                      >
                        Start
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-1">
                    {dayLogs.length > 0 ? (
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 text-[9.5px] font-mono font-bold px-1 rounded",
                          hasIssue
                            ? isSelected
                              ? "bg-amber-400/30 text-amber-100"
                              : "bg-amber-100 text-amber-800"
                            : isSelected
                              ? "bg-emerald-500/30 text-emerald-100"
                              : "bg-emerald-100 text-emerald-800",
                        )}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-current" />
                        {dayLogs.length}
                      </span>
                    ) : plannedHere ? (
                      <span
                        className={cn(
                          "w-full h-1 rounded-full",
                          isSelected ? "bg-white/30" : "bg-stone-300",
                        )}
                      />
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1 text-[10.5px] text-stone-500">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded bg-stone-200 inline-block" />
              Scheduled Window
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-600 inline-block" />
              Logs Recorded
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />
              Issue Reported
            </span>
          </div>
        </Card>

        {/* Selected Day Schedule & Logs Inspector (5 cols, Read-Only) */}
        <Card padding="lg" className="lg:col-span-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-100">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
                Day Snapshot (Read-Only)
              </span>
              <h4 className="text-sm font-bold font-mono text-stone-900">
                {selectedDayIso}
                {selectedDayIso === todayIso ? " · Today" : ""}
              </h4>
            </div>
            {dueDayIso === selectedDayIso && (
              <Badge variant="danger" size="sm">
                Target Due
              </Badge>
            )}
          </div>

          {/* Planned Process Steps Active on Selected Date */}
          <div className="space-y-2">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-stone-500 block">
              Scheduled Processes ({selectedDayPlannedSteps.length})
            </span>
            {selectedDayPlannedSteps.length === 0 ? (
              <p className="text-xs text-stone-400 bg-stone-50 border border-stone-200/60 rounded-lg px-3 py-2">
                No BOP steps scheduled on this date.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-[160px] overflow-y-auto pr-0.5">
                {selectedDayPlannedSteps.map((st) => (
                  <div
                    key={st.id}
                    className="p-2 rounded-lg bg-stone-50 border border-stone-200/80 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-stone-900 truncate">
                        #{st.step_sequence} · {st.process_name}
                      </p>
                      <p className="text-[10.5px] text-stone-500 truncate">
                        {st.station_name}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] font-bold text-emerald-700 shrink-0 inline-flex items-center gap-1">
                      {st.actual_progress >= 100 && <CheckCircle2 className="w-3 h-3" />}
                      {st.actual_progress}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recorded Shift Logs on Selected Date */}
          <div className="space-y-2 pt-2 border-t border-stone-100">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-stone-500 block">
              Recorded Floor Activity ({selectedDayRecords.length})
            </span>
            {selectedDayRecords.length === 0 ? (
              <p className="text-xs text-stone-400 bg-stone-50 border border-stone-200/60 rounded-lg px-3 py-2">
                No floor logs recorded on {selectedDayIso}.
              </p>
            ) : (
              <div className="space-y-2 max-h-[210px] overflow-y-auto pr-0.5">
                {selectedDayRecords.map((rec) => (
                  <div
                    key={rec.id}
                    className="p-2.5 rounded-lg border border-stone-200/80 bg-white text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-1.5 flex-wrap">
                      <span className="font-semibold text-stone-900 text-[11px]">
                        {rec.process_name || rec.scope || "Process Log"}
                      </span>
                      {rec.progress_pct !== null && rec.progress_pct !== undefined && (
                        <span className="font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {rec.progress_pct}%
                        </span>
                      )}
                    </div>
                    <p className="text-stone-700 leading-snug">{rec.activity}</p>
                    {rec.issue && (
                      <p className="text-[11px] text-amber-800 inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>{rec.issue}</span>
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
