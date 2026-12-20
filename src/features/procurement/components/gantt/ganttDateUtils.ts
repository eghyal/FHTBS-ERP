import type { WaveBottleneckMetric } from "@/features/procurement/components/WaveBottleneckInsightPanel";
import type {
  CalendarDayTick,
  CalendarMonthSpan,
  CashflowSummaryData,
  EffectiveWaveDates,
  TimeScalePreset,
  WaveGanttRow,
} from "./ganttTypes";
import {
  addWorkingDaysIso,
  evaluateWaveWorkingDaySchedule,
  resolveQcBufferDays,
  workingDaysBetweenIso,
} from "@/utils/procurementCalculator";

const MAX_DATE_CACHE = 4096;
const epochDayCache = new Map<string, number>();
const addDaysCache = new Map<string, string>();
const shortDateCache = new Map<string, string>();
const weekdayCache = new Map<string, number>();

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function setBounded<K, V>(map: Map<K, V>, key: K, val: V): void {
  if (map.size >= MAX_DATE_CACHE) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, val);
}

/**
 * Parses an ISO YYYY-MM-DD prefix into UTC epoch days with caching to avoid
 * repeated `new Date()` allocations inside Gantt math & render loops.
 */
export function getEpochDay(iso?: string | null): number {
  if (!iso) return NaN;
  const key = String(iso).slice(0, 10);
  const cached = epochDayCache.get(key);
  if (cached !== undefined) return cached;

  const parts = key.split("-");
  if (parts.length === 3) {
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const d = Number(parts[2]);
    if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) {
      const epochDay = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
      setBounded(epochDayCache, key, epochDay);
      return epochDay;
    }
  }

  const parsed = new Date(`${key}T00:00:00Z`);
  if (isNaN(parsed.getTime())) return NaN;
  const epochDay = Math.floor(parsed.getTime() / 86400000);
  setBounded(epochDayCache, key, epochDay);
  return epochDay;
}

export function addDays(iso: string, days: number): string {
  const baseKey = String(iso).slice(0, 10);
  const cacheKey = `${baseKey}|${days}`;
  const cached = addDaysCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const baseEpochDay = getEpochDay(baseKey);
  if (!Number.isFinite(baseEpochDay)) return iso;
  const d = new Date((baseEpochDay + days) * 86400000);
  const res = d.toISOString().split("T")[0];
  setBounded(addDaysCache, cacheKey, res);
  return res;
}

export function daysDiff(startIso: string, endIso: string): number {
  const s = getEpochDay(startIso);
  const e = getEpochDay(endIso);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
  return e - s;
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const clean = String(iso).slice(0, 10);
  const cached = shortDateCache.get(clean);
  if (cached !== undefined) return cached;

  const parts = clean.split("-");
  if (parts.length !== 3) return clean;
  const mIdx = Math.max(0, Math.min(11, Number(parts[1]) - 1));
  const res = `${parts[2]} ${SHORT_MONTHS[mIdx]}`;
  setBounded(shortDateCache, clean, res);
  return res;
}

function getUtcWeekday(iso: string): number {
  const cached = weekdayCache.get(iso);
  if (cached !== undefined) return cached;
  const ep = getEpochDay(iso);
  if (!Number.isFinite(ep)) return 1;
  // 1970-01-01 (epochDay 0) was Thursday (4)
  const dow = (((ep + 4) % 7) + 7) % 7;
  setBounded(weekdayCache, iso, dow);
  return dow;
}

export function computeTimelineBounds(
  waves: WaveGanttRow[],
  getEffectiveWaveDates: (w: WaveGanttRow) => EffectiveWaveDates,
  todayIso: string,
  masterStartDate?: string | null,
  masterEndDate?: string | null,
) {
  let minDate = todayIso;
  let maxDate = addDays(todayIso, 20);

  const consider = (d?: string | null) => {
    if (!d) return;
    const clean = String(d).slice(0, 10);
    if (!clean) return;
    if (clean < minDate) minDate = clean;
    if (clean > maxDate) maxDate = clean;
  };

  if (masterStartDate) consider(masterStartDate);
  if (masterEndDate) consider(masterEndDate);

  waves.forEach((w) => {
    const eff = getEffectiveWaveDates(w);
    if (eff.orderDate) consider(eff.orderDate);
    if (eff.arrivalDate) consider(eff.arrivalDate);
    if (w.qc_ready_date) consider(w.qc_ready_date);
    if (w.production_need_date) consider(w.production_need_date);
    const pEnd =
      w.process_end_date ||
      addDays(
        w.production_need_date || todayIso,
        Number(w.process_duration_days || 3),
      );
    consider(pEnd);
    (w.items || []).forEach((it) => {
      const itemOrder = addDays(
        eff.arrivalDate || todayIso,
        -Number(it.lead_time_days || 4),
      );
      consider(itemOrder);
      if (it.station_need_date) consider(it.station_need_date);
    });
  });

  const timelineStartIso = addDays(minDate, -2);
  const timelineEndIso = addDays(
    maxDate,
    Math.max(3, 10 - daysDiff(minDate, maxDate)),
  );
  const totalSpanDays = Math.max(
    7,
    daysDiff(timelineStartIso, timelineEndIso),
  );

  return {
    timelineStartIso,
    timelineEndIso,
    totalSpanDays,
  };
}

export function computeMonthSpans(
  timelineStartIso: string,
  timelineEndIso: string,
  getPct: (isoDate?: string | null) => number,
): CalendarMonthSpan[] {
  const spans: CalendarMonthSpan[] = [];
  if (!timelineStartIso || !timelineEndIso) return spans;

  const start = new Date(`${timelineStartIso}T00:00:00Z`);
  const end = new Date(`${timelineEndIso}T00:00:00Z`);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return spans;

  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];

  let currentYear = start.getUTCFullYear();
  let currentMonth = start.getUTCMonth();
  const endYear = end.getUTCFullYear();
  const endMonth = end.getUTCMonth();

  while (
    currentYear < endYear ||
    (currentYear === endYear && currentMonth <= endMonth)
  ) {
    const mStartDate = new Date(Date.UTC(currentYear, currentMonth, 1));
    const mEndDate = new Date(Date.UTC(currentYear, currentMonth + 1, 0));

    const mStartIso = mStartDate.toISOString().split("T")[0];
    const mEndIso = mEndDate.toISOString().split("T")[0];

    const boundedStartIso =
      mStartIso < timelineStartIso ? timelineStartIso : mStartIso;
    const boundedEndIso = mEndIso > timelineEndIso ? timelineEndIso : mEndIso;

    const startPct = getPct(boundedStartIso);
    const endPct = getPct(boundedEndIso);
    const widthPct = Math.max(0, endPct - startPct);

    if (widthPct > 0.4) {
      spans.push({
        label: `${months[currentMonth]} ${currentYear}`,
        shortLabel: `${SHORT_MONTHS[currentMonth]} '${String(currentYear).slice(2)}`,
        startPct,
        widthPct,
      });
    }

    currentMonth++;
    if (currentMonth > 11) {
      currentMonth = 0;
      currentYear++;
    }
  }
  return spans;
}

export function computeStepDays(
  totalSpanDays: number,
  zoomLevel: number,
  timeScalePreset: TimeScalePreset,
): number {
  const estTrackWidth = 900 * (zoomLevel / 100);
  const maxComfortableTicks = Math.max(5, Math.floor(estTrackWidth / 42));
  const rawStep = Math.ceil(totalSpanDays / maxComfortableTicks);

  if (timeScalePreset === "DAY") {
    return Math.max(1, Math.min(2, rawStep));
  }
  if (timeScalePreset === "WEEK") {
    if (rawStep <= 2) return 2;
    if (rawStep <= 4) return 3;
    return 7;
  }
  // MONTH preset: cleaner macro intervals
  if (rawStep <= 3) return 5;
  if (rawStep <= 7) return 7;
  return 14;
}

export function computeDayTicks(
  totalSpanDays: number,
  stepDays: number,
  timelineStartIso: string,
  timelineEndIso: string,
): CalendarDayTick[] {
  const list: CalendarDayTick[] = [];
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  for (let d = 0; d <= totalSpanDays; d += stepDays) {
    const tickIso = addDays(timelineStartIso, d);
    if (tickIso > timelineEndIso) break;
    const dayOfWeek = getUtcWeekday(tickIso);
    const parts = tickIso.split("-");
    const dayNum = parts[2] || "01";

    list.push({
      iso: tickIso,
      dayNum,
      weekday: weekdays[dayOfWeek] || "Mon",
      pct: (d / totalSpanDays) * 100,
      isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
    });
  }
  return list;
}

export function computeLiveBottleneckMetrics(
  waves: WaveGanttRow[],
  getEffectiveWaveDates: (w: WaveGanttRow) => EffectiveWaveDates,
  todayIso: string,
  leadTimeBufferDays: number,
): WaveBottleneckMetric[] {
  return waves.map((w) => {
    const eff = getEffectiveWaveDates(w);
    const maxItemLt = Math.max(1, Number(w.max_lead_time_days || 4));
    const actualWorkingDuration = Math.max(
      1,
      workingDaysBetweenIso(eff.orderDate, eff.arrivalDate),
    );
    const effectiveMaxLt = Math.max(maxItemLt, actualWorkingDuration);
    const qcBufferDays = resolveQcBufferDays(
      leadTimeBufferDays,
      w.qc_buffer_days,
    );

    const scheduleEval = evaluateWaveWorkingDaySchedule({
      orderDate: eff.orderDate,
      arrivalDate: eff.arrivalDate,
      productionNeedDate: w.production_need_date || eff.arrivalDate,
      maxLeadTimeDays: effectiveMaxLt,
      bufferWorkingDays: leadTimeBufferDays,
      qcBufferDays,
      todayIso,
    });

    const isDurationCompressed = actualWorkingDuration < maxItemLt;
    const isBottleneck = scheduleEval.is_bottleneck;
    const minPostQcStaging = Math.max(0, leadTimeBufferDays - qcBufferDays);
    const severity: "CRITICAL" | "WARNING" | "OPTIMAL" = isBottleneck
      ? "CRITICAL"
      : scheduleEval.is_expedite_required ||
          scheduleEval.feasible_slack_days < minPostQcStaging ||
          isDurationCompressed
        ? "WARNING"
        : "OPTIMAL";

    let reason = `4-stage material prep (Order → ETA → ${qcBufferDays}wd QC → Floor) on schedule`;
    if (isBottleneck) {
      reason = `QC Ready (${scheduleEval.feasible_qc_ready_date}) is ${scheduleEval.bottleneck_delay_days}wd past Prod Floor Need (${scheduleEval.production_need_date})`;
    } else if (isDurationCompressed) {
      reason = `PO window (${actualWorkingDuration}wd) compressed below supplier LT (${maxItemLt}wd)`;
    } else if (scheduleEval.is_expedite_required) {
      reason = `PO release date has passed; post-QC floor staging compressed to ${scheduleEval.feasible_slack_days}wd`;
    } else if (scheduleEval.feasible_slack_days < minPostQcStaging) {
      reason = `Tight post-QC floor staging (${scheduleEval.feasible_slack_days}wd vs ${minPostQcStaging}wd target)`;
    }

    const waveFocusLabel =
      w.station_focus && w.material_summary
        ? `${w.station_focus} — ${w.material_summary}`
        : w.material_summary || w.station_focus;

    return {
      waveNumber: w.wave_number,
      stationFocus: waveFocusLabel,
      orderDate: scheduleEval.target_order_date,
      arrivalDate: scheduleEval.target_arrival_date,
      effectiveArrivalDate:
        scheduleEval.feasible_qc_ready_date ||
        addWorkingDaysIso(scheduleEval.feasible_arrival_date, qcBufferDays),
      bopStartDate: scheduleEval.production_need_date,
      slackDays: isBottleneck
        ? -scheduleEval.bottleneck_delay_days
        : Math.min(
            scheduleEval.planned_slack_days,
            scheduleEval.feasible_slack_days,
          ),
      isBottleneck,
      severity,
      reason,
      itemsCount: w.items?.length || 0,
    } as WaveBottleneckMetric;
  });
}

export function computeCashflowSummary(
  waves: WaveGanttRow[],
  getEffectiveWaveDates: (w: WaveGanttRow) => EffectiveWaveDates,
  getPct: (isoDate?: string | null) => number,
): CashflowSummaryData {
  const totalBudget = waves.reduce(
    (sum, w) => sum + Number(w.estimated_cost || 0),
    0,
  );
  let cumulative = 0;
  let peakWave: CashflowSummaryData["peakWave"] = null;
  const waveOutlays = waves.map((w) => {
    const eff = getEffectiveWaveDates(w);
    const cost = Number(w.estimated_cost || 0);
    cumulative += cost;
    const sharePct = totalBudget > 0 ? Math.round((cost / totalBudget) * 100) : 0;
    const cumPct =
      totalBudget > 0 ? Math.round((cumulative / totalBudget) * 100) : 0;
    const item = {
      waveNumber: w.wave_number,
      stationFocus: w.station_focus,
      orderDate: eff.orderDate,
      arrivalDate: eff.arrivalDate,
      cost,
      cumulative,
      sharePct,
      cumPct,
      orderPct: getPct(eff.orderDate),
      arrivalPct: getPct(eff.arrivalDate),
    };
    if (!peakWave || item.cost > peakWave.cost) {
      peakWave = item;
    }
    return item;
  });
  return { totalBudget, waveOutlays, peakWave };
}
