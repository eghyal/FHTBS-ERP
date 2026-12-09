/**
 * Shared Isomorphic Takt Time & Capacity-Pacing Engine
 * Used identically by PPIC Production Planning (Setup Master, Command Center Hub),
 * PPIC Procurement Planning (Wave Cadence & Consumption Burn Rate), and backend endpoints.
 *
 * Strictly governed by APICS / Lean / ISA-95 standards:
 * - Engineering BOP owns Standard Cycle Time (static routing property)
 * - PPIC owns Takt Time (Net Available Shift Time across working days / Target Order Qty)
 */

import {
  DEFAULT_FACTORY_HOLIDAYS,
  isWorkingDay,
  type ShiftConfig,
} from "./calendarHelpers.ts";
import { normalizeIsoDate } from "./procurementCalculator.ts";
import { normalizeFactoryFactor } from "./scheduleCalculator.ts";

export type TaktHealthStatus = "OPTIMAL" | "TIGHT" | "CAPACITY_DEFICIT";

export interface TaktProcessInput {
  id?: string;
  processName?: string;
  stationName?: string;
  effectiveCtMinutes: number;
}

export interface TaktEvaluationInput {
  startDate?: string | null;
  dueDate?: string | null;
  targetOrderQty: number;
  shiftHours?: number;
  workOnSaturday?: boolean;
  holidays?: string[];
  processes?: TaktProcessInput[];
  bottleneckEffectiveCtMinutes?: number;
  bottleneckProcessName?: string | null;
  bottleneckStationName?: string | null;
}

export interface TaktEvaluationResult {
  startDateIso: string;
  dueDateIso: string;
  workingDaysInWindow: number;
  effectiveShiftHours: number;
  netAvailableShiftMinutes: number;
  targetOrderQty: number;
  taktTimeMinutes: number | null;
  bottleneckEffectiveCtMinutes: number;
  bottleneckProcessName: string | null;
  bottleneckStationName: string | null;
  taktUtilizationPct: number;
  taktMarginMinutes: number | null;
  taktStatus: TaktHealthStatus;
  requiredDailyOutputUnits: number;
  lineCapacityUnitsPerDay: number;
  minRequiredShiftHoursPerDay: number;
  recommendedMitigation: string;
}

function parseLocalDateAtShiftStart(isoStr: string, shiftStartHour = 8): Date {
  const clean = normalizeIsoDate(isoStr);
  const [y, m, d] = clean.split("-").map((n) => parseInt(n, 10));
  return new Date(y, (m || 1) - 1, d || 1, shiftStartHour, 0, 0, 0);
}

export function formatLocalDateIso(d: Date): string {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Counts inclusive operational working days between startIso and dueIso,
 * skipping Sundays, Saturdays (unless workOnSaturday = true), and factory holidays.
 * Returns 0 if dueIso is strictly before startIso.
 */
export function countInclusiveWorkingDays(
  startIsoRaw: string,
  dueIsoRaw: string,
  config?: Partial<ShiftConfig>,
): number {
  const startIso = normalizeIsoDate(startIsoRaw);
  const dueIso = normalizeIsoDate(dueIsoRaw);
  if (dueIso < startIso) return 0;

  const shiftCfg: ShiftConfig = {
    hoursPerDay: Math.max(1, Number(config?.hoursPerDay) || 8),
    shiftStartHour: config?.shiftStartHour ?? 8,
    shiftEndHour: config?.shiftEndHour ?? 17,
    lunchStartHour: config?.lunchStartHour ?? 12,
    lunchEndHour: config?.lunchEndHour ?? 13,
    workOnSaturday: Boolean(config?.workOnSaturday),
    holidays: config?.holidays || DEFAULT_FACTORY_HOLIDAYS,
  };

  let cursor = parseLocalDateAtShiftStart(startIso, shiftCfg.shiftStartHour);
  const end = parseLocalDateAtShiftStart(dueIso, shiftCfg.shiftStartHour);
  let count = 0;
  let guard = 0;

  while (cursor.getTime() <= end.getTime() && guard < 1500) {
    guard++;
    if (isWorkingDay(cursor, shiftCfg)) {
      count++;
    }
    cursor = new Date(
      cursor.getFullYear(),
      cursor.getMonth(),
      cursor.getDate() + 1,
      shiftCfg.shiftStartHour,
      0,
      0,
      0,
    );
  }

  return count;
}

/**
 * Computes signed working day delta between two YYYY-MM-DD dates (positive = deadline after finish).
 */
export function signedWorkingDaysDeltaIso(
  finishIsoRaw: string,
  dueIsoRaw: string,
  config?: Partial<ShiftConfig>,
): number {
  const finishIso = normalizeIsoDate(finishIsoRaw);
  const dueIso = normalizeIsoDate(dueIsoRaw);
  if (finishIso === dueIso) return 0;

  const shiftCfg: ShiftConfig = {
    hoursPerDay: Math.max(1, Number(config?.hoursPerDay) || 8),
    shiftStartHour: config?.shiftStartHour ?? 8,
    shiftEndHour: config?.shiftEndHour ?? 17,
    lunchStartHour: config?.lunchStartHour ?? 12,
    lunchEndHour: config?.lunchEndHour ?? 13,
    workOnSaturday: Boolean(config?.workOnSaturday),
    holidays: config?.holidays || DEFAULT_FACTORY_HOLIDAYS,
  };

  const isOnTime = finishIso <= dueIso;
  const earlyIso = isOnTime ? finishIso : dueIso;
  const lateIso = isOnTime ? dueIso : finishIso;

  let cursor = parseLocalDateAtShiftStart(earlyIso, shiftCfg.shiftStartHour);
  const end = parseLocalDateAtShiftStart(lateIso, shiftCfg.shiftStartHour);
  cursor = new Date(
    cursor.getFullYear(),
    cursor.getMonth(),
    cursor.getDate() + 1,
    shiftCfg.shiftStartHour,
    0,
    0,
    0,
  );

  let days = 0;
  let guard = 0;
  while (cursor.getTime() <= end.getTime() && guard < 1500) {
    guard++;
    if (isWorkingDay(cursor, shiftCfg)) {
      days++;
    }
    cursor = new Date(
      cursor.getFullYear(),
      cursor.getMonth(),
      cursor.getDate() + 1,
      shiftCfg.shiftStartHour,
      0,
      0,
      0,
    );
  }

  return isOnTime ? days : -days;
}

/**
 * Resolves PPIC Takt Time using True Net Available Shift Time across working days
 * and benchmarks it against the Bottleneck Effective Cycle Time.
 */
export function evaluatePpicTaktAndCapacity(
  input: TaktEvaluationInput,
): TaktEvaluationResult {
  const todayIso = new Date().toISOString().slice(0, 10);
  const startDateIso = normalizeIsoDate(input.startDate || todayIso);
  const dueDateIso = normalizeIsoDate(input.dueDate || startDateIso);
  const targetOrderQty = Math.max(1, Math.round(Number(input.targetOrderQty) || 1));
  const effectiveShiftHours = Math.max(1, Math.min(24, Number(input.shiftHours) || 8));

  const workingDaysInWindow = countInclusiveWorkingDays(startDateIso, dueDateIso, {
    hoursPerDay: effectiveShiftHours,
    workOnSaturday: Boolean(input.workOnSaturday),
    holidays: input.holidays || DEFAULT_FACTORY_HOLIDAYS,
  });

  const netAvailableShiftMinutes = Math.round(
    workingDaysInWindow * effectiveShiftHours * 60,
  );
  const taktTimeMinutes =
    workingDaysInWindow > 0 && netAvailableShiftMinutes > 0
      ? Number((netAvailableShiftMinutes / targetOrderQty).toFixed(2))
      : null;

  let bottleneckEffectiveCtMinutes = Math.max(
    0,
    Number(input.bottleneckEffectiveCtMinutes) || 0,
  );
  let bottleneckProcessName = input.bottleneckProcessName || null;
  let bottleneckStationName = input.bottleneckStationName || null;

  if (Array.isArray(input.processes) && input.processes.length > 0) {
    let maxCt = 0;
    for (const p of input.processes) {
      const ct = Number(p.effectiveCtMinutes) || 0;
      if (ct > maxCt) {
        maxCt = ct;
        bottleneckProcessName = p.processName || bottleneckProcessName;
        bottleneckStationName = p.stationName || bottleneckStationName;
      }
    }
    if (maxCt > 0) {
      bottleneckEffectiveCtMinutes = Number(maxCt.toFixed(2));
    }
  }

  const effectiveDailyDenominator = Math.max(1, workingDaysInWindow);
  const requiredDailyOutputUnits = Number(
    (targetOrderQty / effectiveDailyDenominator).toFixed(1),
  );
  const lineCapacityUnitsPerDay =
    bottleneckEffectiveCtMinutes > 0
      ? Number(((effectiveShiftHours * 60) / bottleneckEffectiveCtMinutes).toFixed(1))
      : requiredDailyOutputUnits;

  let taktUtilizationPct = 0;
  let taktMarginMinutes: number | null = null;
  if (taktTimeMinutes !== null && taktTimeMinutes > 0) {
    taktUtilizationPct =
      bottleneckEffectiveCtMinutes > 0
        ? Math.round((bottleneckEffectiveCtMinutes / taktTimeMinutes) * 100)
        : 0;
    taktMarginMinutes = Number(
      (taktTimeMinutes - bottleneckEffectiveCtMinutes).toFixed(2),
    );
  } else if (bottleneckEffectiveCtMinutes > 0) {
    taktUtilizationPct = 999;
    taktMarginMinutes = Number((-bottleneckEffectiveCtMinutes).toFixed(2));
  }

  const minRequiredShiftHoursPerDay =
    bottleneckEffectiveCtMinutes > 0
      ? Number(
          (
            (targetOrderQty * bottleneckEffectiveCtMinutes) /
            (effectiveDailyDenominator * 60)
          ).toFixed(1),
        )
      : effectiveShiftHours;

  let taktStatus: TaktHealthStatus = "OPTIMAL";
  if (
    workingDaysInWindow <= 0 ||
    taktTimeMinutes === null ||
    taktUtilizationPct > 100
  ) {
    taktStatus = "CAPACITY_DEFICIT";
  } else if (taktUtilizationPct > 85) {
    taktStatus = "TIGHT";
  }

  const bottleLabel =
    bottleneckProcessName || bottleneckStationName || "bottleneck station";

  let recommendedMitigation =
    "Line cycle time sits comfortably inside Takt Time cadence.";
  if (workingDaysInWindow <= 0) {
    recommendedMitigation =
      "Target deadline precedes planned start date. Adjust start date or request schedule extension.";
  } else if (taktStatus === "CAPACITY_DEFICIT") {
    if (minRequiredShiftHoursPerDay <= 10) {
      recommendedMitigation = `Extend daily shift to 10h (+2h OT) or assign a parallel machine at ${bottleLabel}.`;
    } else if (minRequiredShiftHoursPerDay <= 12) {
      recommendedMitigation = `Extend daily shift to 12h (+4h OT) or add parallel machine capacity at ${bottleLabel}.`;
    } else if (minRequiredShiftHoursPerDay <= 16) {
      recommendedMitigation = `Run 2 Shifts (16h/day) or split ${bottleLabel} across parallel machines.`;
    } else {
      recommendedMitigation = `Requires ${minRequiredShiftHoursPerDay}h/day — run 24h (3 Shifts) + parallel machines or revise deadline.`;
    }
  } else if (taktStatus === "TIGHT") {
    recommendedMitigation = `Utilization at ${taktUtilizationPct}% — monitor ${bottleLabel} closely and lock Procurement Wave buffers early.`;
  }

  return {
    startDateIso,
    dueDateIso,
    workingDaysInWindow,
    effectiveShiftHours,
    netAvailableShiftMinutes,
    targetOrderQty,
    taktTimeMinutes,
    bottleneckEffectiveCtMinutes,
    bottleneckProcessName,
    bottleneckStationName,
    taktUtilizationPct,
    taktMarginMinutes,
    taktStatus,
    requiredDailyOutputUnits,
    lineCapacityUnitsPerDay,
    minRequiredShiftHoursPerDay,
    recommendedMitigation,
  };
}

/**
 * Helper to compute single-unit Effective Cycle Time (in minutes) from a BOP row,
 * accounting for parallel machine compounding and normalized factory factor.
 */
export function computeStepEffectiveCycleTimeMinutes(params: {
  cycleTimeMinutes?: number | null;
  assignedMachineCount?: number;
  efficiencyMultiplier?: number | null;
  factoryFactor?: number | null;
}): number {
  const baseCt = Math.max(0.5, Number(params.cycleTimeMinutes) || 15);
  const mCount = Math.max(1, Number(params.assignedMachineCount) || 1);
  const speedMult =
    mCount > 1 ? Math.max(1.0, Number(params.efficiencyMultiplier) || 1.5) : 1.0;
  const compoundDivisor = mCount > 1 ? Math.pow(speedMult, mCount - 1) : 1.0;
  const ffRatio = normalizeFactoryFactor(params.factoryFactor, 0.85);
  return Number((baseCt / compoundDivisor / ffRatio).toFixed(2));
}
