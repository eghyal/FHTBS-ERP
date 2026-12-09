/**
 * Central Multi-Project Production Scheduling Engine v2 (PRD FR-3 & FR-4)
 * 
 * Mathematically calculates:
 * 1. Topological forward/backward pass with multi-project machine/station queuing contention
 * 2. Material readiness gate integration (Procurement Plan & inventory stock)
 * 3. Dynamic work-hour scenarios (CapacityProfile: 8h->10h, Saturday work, extra shifts)
 * 4. Setup/changeover time & historical scrap rate degradation
 * 5. Schedule Confidence Score (0-100) & Actionable recovery suggestions
 */

import { isWorkingDay, DEFAULT_SHIFT_CONFIG, DEFAULT_FACTORY_HOLIDAYS } from "./calendarHelpers.ts";
import type { ShiftConfig } from "./calendarHelpers.ts";

export interface CapacityProfile {
  id: string;
  name: string;
  hoursPerDay: number;
  shiftStartHour: number;
  shiftEndHour: number;
  workOnSaturday: boolean;
  extraShiftCount: number;
  effectiveFrom?: string;
  effectiveTo?: string;
}

export interface MaterialGate {
  processId: string;
  itemId: string;
  itemName: string;
  requiredQty: number;
  readyQty: number;
  isReady: boolean;
  materialReadyAt?: string; // YYYY-MM-DD
  waveId?: string;
  waveName?: string;
}

export interface ProcessNodeV2 {
  id: string;
  projectId: string;
  projectName: string;
  spkNumber?: string;
  stepSequence: number;
  processName: string;
  stationId: string;
  stationName: string;
  machineId?: string;
  machineCode?: string;
  machineName?: string;
  cycleTimeMinutes: number;
  setupTimeMinutes: number;
  scrapRate: number; // e.g. 0.05 for 5%
  manpowerRequired: number;
  targetQty: number;
  predecessorIds: string[];
  requiresMaterial?: MaterialGate;
  status?: string;
}

export interface WotScheduledStep {
  processId: string;
  processName: string;
  stationId: string;
  stationName: string;
  machineCode: string;
  durationMinutes: number;
  durationHours: number;
  earliestStart: Date;
  earliestFinish: Date;
  scheduledStart: Date;
  scheduledFinish: Date;
  waitingForMachineMinutes: number;
  waitingForMaterial: boolean;
  materialGateDate?: string;
}

export interface ProjectScheduleResult {
  projectId: string;
  projectName: string;
  spkNumber: string;
  targetDueDate: string;
  estimatedCompletionDate: string; // ISO
  totalWorkingHours: number;
  totalWorkingDays: number;
  varianceDaysVsDeadline: number; // positive = early/safe, negative = late
  riskLevel: "ON_TRACK" | "AT_RISK" | "CRITICAL_DELAY";
  confidenceScore: number; // 0 - 100
  bottleneckStation: string;
  bottleneckMachine: string;
  steps: WotScheduledStep[];
  materialBlockers: MaterialGate[];
  recommendedMitigations: string[];
}

export interface MultiProjectSimulationResult {
  timestamp: string;
  profileUsed: CapacityProfile;
  projects: ProjectScheduleResult[];
  overallConfidenceScore: number;
  totalContentionDelayHours: number;
  criticalStationLoad: {
    stationId: string;
    stationName: string;
    loadPercentage: number;
    queuedProjectsCount: number;
  }[];
}

/**
 * Normalize factory factor whether stored as percentage (e.g. 85) or ratio (e.g. 0.85).
 */
export function normalizeFactoryFactor(raw: unknown, fallbackRatio = 0.85): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallbackRatio;
  const ratio = num > 1 ? num / 100 : num;
  return Math.max(0.2, Math.min(1.0, ratio));
}

/**
 * Advance a Date through operational working hours based on the ShiftConfig
 * (Zero phantom +1 day bug: finishes cleanly on the exact working day when remainingHours <= dayCapacity).
 */
export function addWorkingHoursToDate(startDate: Date, hoursToAdd: number, shift: ShiftConfig): Date {
  if (!Number.isFinite(hoursToAdd) || hoursToAdd <= 0) return new Date(startDate);

  const shiftStartHour = Number(shift.shiftStartHour) || 8;
  const effectiveHoursPerDay = Math.max(1, Number(shift.hoursPerDay) || 8);

  let current = new Date(startDate);
  if (Number.isNaN(current.getTime())) current = new Date();

  // If starting on a non-working day, roll forward to the next working day's shift start
  let initGuard = 0;
  while (!isWorkingDay(current, shift) && initGuard < 365) {
    current = new Date(current.getTime() + 24 * 3600 * 1000);
    current.setHours(shiftStartHour, 0, 0, 0);
    initGuard++;
  }

  let remainingHours = hoursToAdd;
  let safetyDays = 0;

  while (remainingHours > 1e-6 && safetyDays < 365) {
    if (isWorkingDay(current, shift)) {
      if (remainingHours <= effectiveHoursPerDay) {
        // Finishes inside this working day — DO NOT add an extra +24h phantom day
        current = new Date(current.getTime() + remainingHours * 3600 * 1000);
        remainingHours = 0;
        break;
      } else {
        remainingHours -= effectiveHoursPerDay;
      }
    }
    // Move to next calendar day at shift start hour
    current = new Date(current.getTime() + 24 * 3600 * 1000);
    current.setHours(shiftStartHour, 0, 0, 0);
    safetyDays++;
  }

  return current;
}

/**
 * Calculate working day variance between completion and due date
 */
export function calculateWorkingDaysDelta(finishDate: Date, dueDate: Date, shift: ShiftConfig): number {
  const isEarly = finishDate.getTime() <= dueDate.getTime();
  let start = new Date(Math.min(finishDate.getTime(), dueDate.getTime()));
  const end = new Date(Math.max(finishDate.getTime(), dueDate.getTime()));

  let days = 0;
  let safety = 0;
  while (start < end && safety < 500) {
    if (isWorkingDay(start, shift)) {
      days++;
    }
    start = new Date(start.getTime() + 24 * 3600 * 1000);
    safety++;
  }

  return isEarly ? days : -days;
}

/**
 * Multi-Project Dynamic Scheduling Engine (PRD v2)
 */
export function simulateMultiProjectSchedule(params: {
  projects: {
    id: string;
    name: string;
    spkNumber?: string;
    dueDate: string;
    factoryFactor: number; // accepts 85 or 0.85
    priority: number; // 1 to 5 (5 highest)
    processes: ProcessNodeV2[];
  }[];
  materialGates?: MaterialGate[];
  capacityProfile: CapacityProfile;
  startDate?: Date;
  activeLineStops?: { stationId: string; resumeAt?: string }[];
  activeMachineDowntimes?: { machineId: string; resumeAt?: string; reason?: string }[];
  stationMachineCounts?: Record<string, number>;
}): MultiProjectSimulationResult {
  const {
    projects,
    materialGates = [],
    capacityProfile,
    startDate = new Date(),
    activeLineStops = [],
    activeMachineDowntimes = [],
    stationMachineCounts = {},
  } = params;

  const extraShiftHours = Math.max(0, Number(capacityProfile.extraShiftCount) || 0) * 8;
  const effectiveDailyHours = Math.max(1, (Number(capacityProfile.hoursPerDay) || 8) + extraShiftHours);

  const shiftConfig: ShiftConfig = {
    hoursPerDay: effectiveDailyHours,
    shiftStartHour: capacityProfile.shiftStartHour || 8,
    shiftEndHour: capacityProfile.shiftEndHour || 17,
    lunchStartHour: 12,
    lunchEndHour: 13,
    workOnSaturday: capacityProfile.workOnSaturday || false,
    holidays: DEFAULT_FACTORY_HOLIDAYS,
  };

  // Machine & Station occupation tracking timeline
  const machineNextAvailableTime: Record<string, Date> = {};
  const stationNextAvailableTime: Record<string, Date> = {};

  // Initialize line stops
  for (const stop of activeLineStops) {
    if (stop.stationId) {
      const resume = stop.resumeAt ? new Date(stop.resumeAt) : new Date(startDate.getTime() + 24 * 3600 * 1000);
      if (!stationNextAvailableTime[stop.stationId] || resume > stationNextAvailableTime[stop.stationId]) {
        stationNextAvailableTime[stop.stationId] = resume;
      }
    }
  }

  // Initialize machine NDP / breakdown downtimes
  for (const down of activeMachineDowntimes) {
    if (down.machineId) {
      const resume = down.resumeAt ? new Date(down.resumeAt) : new Date(startDate.getTime() + 48 * 3600 * 1000);
      if (!machineNextAvailableTime[down.machineId] || resume > machineNextAvailableTime[down.machineId]) {
        machineNextAvailableTime[down.machineId] = resume;
      }
    }
  }

  // Sort projects by priority DESC, then due date ASC
  const sortedProjects = [...projects].sort((a, b) => {
    if ((b.priority || 3) !== (a.priority || 3)) {
      return (b.priority || 3) - (a.priority || 3);
    }
    return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
  });

  const projectResults: ProjectScheduleResult[] = [];
  let totalContentionDelayHours = 0;
  let globalMaxFinish = new Date(startDate);
  const stationUsageMinutes: Record<string, { name: string; minutes: number; projects: Set<string>; machines: Set<string> }> = {};

  for (const proj of sortedProjects) {
    const ffRatio = normalizeFactoryFactor(proj.factoryFactor, 0.85);
    const stepResults: WotScheduledStep[] = [];
    const stepCompletionTimes: Record<string, Date> = {};
    const projMaterialBlockers: MaterialGate[] = [];

    let projTotalWorkHours = 0;
    let projBottleneckStation = "Station 1";
    let projBottleneckMachine = "General";
    let maxStationDuration = 0;

    // Sort processes deterministically by stepSequence ASC so sequential fallback is accurate
    const orderedProcesses = [...proj.processes].sort(
      (a, b) => (Number(a.stepSequence) || 0) - (Number(b.stepSequence) || 0),
    );
    let previousStepFinish: Date | null = null;

    // Sequential & predecessor graph scheduling
    for (const proc of orderedProcesses) {
      // 1. Calculate Net Process Duration:
      // DurasiProses = (Qty * CT * (1 + ScrapRate)) / (MP * FF) + Setup
      const qty = Math.max(1, proc.targetQty || 1);
      const ctMins = Math.max(0.1, proc.cycleTimeMinutes || 1);
      const scrapFactor = 1 + (proc.scrapRate || 0);
      const mp = Math.max(1, proc.manpowerRequired || 1);
      const setupMins = proc.setupTimeMinutes || 0;

      const durationMinutes = (qty * ctMins * scrapFactor) / (mp * ffRatio) + setupMins;
      const durationHours = durationMinutes / 60;
      projTotalWorkHours += durationHours;

      // Track bottleneck
      if (durationMinutes > maxStationDuration) {
        maxStationDuration = durationMinutes;
        projBottleneckStation = proc.stationName || proc.stationId;
        projBottleneckMachine = proc.machineName || proc.machineCode || "Workcenter";
      }

      // Track station load
      const stId = proc.stationId || "ST-01";
      if (!stationUsageMinutes[stId]) {
        stationUsageMinutes[stId] = {
          name: proc.stationName || stId,
          minutes: 0,
          projects: new Set(),
          machines: new Set(),
        };
      }
      stationUsageMinutes[stId].minutes += durationMinutes;
      stationUsageMinutes[stId].projects.add(proj.id);
      if (proc.machineId || proc.machineCode) {
        stationUsageMinutes[stId].machines.add(String(proc.machineId || proc.machineCode));
      }

      // 2. Determine Earliest Start:
      // max( predecessor completion, sequential previous step, material ready date, line stop resume )
      let earliestStart = new Date(startDate);

      // Predecessor constraint with sequential step_sequence fallback when predecessorIds is empty
      if (proc.predecessorIds && proc.predecessorIds.length > 0) {
        let matchedAnyPred = false;
        for (const predId of proc.predecessorIds) {
          const predFinish = stepCompletionTimes[predId];
          if (predFinish) {
            matchedAnyPred = true;
            if (predFinish.getTime() > earliestStart.getTime()) {
              earliestStart = new Date(predFinish);
            }
          }
        }
        if (!matchedAnyPred && previousStepFinish && previousStepFinish.getTime() > earliestStart.getTime()) {
          earliestStart = new Date(previousStepFinish);
        }
      } else if (previousStepFinish && previousStepFinish.getTime() > earliestStart.getTime()) {
        earliestStart = new Date(previousStepFinish);
      }

      // Material readiness constraint (FR-3.1)
      let isWaitingMaterial = false;
      let matReadyDateStr: string | undefined = undefined;
      const matchingGate = materialGates.find(
        (g) => g.processId === proc.id || (proc.requiresMaterial && g.itemId === proc.requiresMaterial.itemId)
      );

      if (matchingGate) {
        if (!matchingGate.isReady && matchingGate.materialReadyAt) {
          const matDate = new Date(matchingGate.materialReadyAt);
          if (!Number.isNaN(matDate.getTime()) && matDate.getTime() > earliestStart.getTime()) {
            earliestStart = new Date(matDate);
            isWaitingMaterial = true;
            matReadyDateStr = matchingGate.materialReadyAt;
            projMaterialBlockers.push(matchingGate);
          }
        }
      }

      // 3. Machine & Station Contention Queue (FR-3.2)
      let scheduledStart = new Date(earliestStart);
      const machineKey = proc.machineId || proc.machineCode || `STATION_${stId}`;
      const machAvail = machineNextAvailableTime[machineKey];
      if (machAvail && machAvail.getTime() > scheduledStart.getTime()) {
        const waitHours = (machAvail.getTime() - scheduledStart.getTime()) / (3600 * 1000);
        totalContentionDelayHours += Math.max(0, waitHours);
        scheduledStart = new Date(machAvail);
      }

      const stAvail = stationNextAvailableTime[stId];
      if (stAvail && stAvail.getTime() > scheduledStart.getTime()) {
        scheduledStart = new Date(stAvail);
      }

      // 4. Calculate Scheduled Finish via Working Calendar
      const scheduledFinish = addWorkingHoursToDate(scheduledStart, durationHours, shiftConfig);
      const earliestFinish = addWorkingHoursToDate(earliestStart, durationHours, shiftConfig);

      // Update contention state
      machineNextAvailableTime[machineKey] = new Date(scheduledFinish);
      stationNextAvailableTime[stId] = new Date(scheduledFinish);
      stepCompletionTimes[proc.id] = new Date(scheduledFinish);
      previousStepFinish = new Date(scheduledFinish);

      if (scheduledFinish.getTime() > globalMaxFinish.getTime()) {
        globalMaxFinish = new Date(scheduledFinish);
      }

      const waitMinutes = Math.max(0, (scheduledStart.getTime() - earliestStart.getTime()) / (60 * 1000));

      stepResults.push({
        processId: proc.id,
        processName: proc.processName,
        stationId: proc.stationId,
        stationName: proc.stationName,
        machineCode: proc.machineCode || proc.machineName || "MC-01",
        durationMinutes: Math.round(durationMinutes),
        durationHours: Number(durationHours.toFixed(2)),
        earliestStart,
        earliestFinish,
        scheduledStart,
        scheduledFinish,
        waitingForMachineMinutes: Math.round(waitMinutes),
        waitingForMaterial: isWaitingMaterial,
        materialGateDate: matReadyDateStr,
      });
    }

    // Final Project Completion Date
    const lastFinish = stepResults.length > 0
      ? new Date(Math.max(...stepResults.map((s) => s.scheduledFinish.getTime())))
      : new Date(startDate);

    const targetDueDate = new Date(proj.dueDate);
    const varianceDays = Number.isNaN(targetDueDate.getTime())
      ? 0
      : calculateWorkingDaysDelta(lastFinish, targetDueDate, shiftConfig);

    let riskLevel: "ON_TRACK" | "AT_RISK" | "CRITICAL_DELAY" = "ON_TRACK";
    if (varianceDays < -2) {
      riskLevel = "CRITICAL_DELAY";
    } else if (varianceDays < 1) {
      riskLevel = "AT_RISK";
    }

    // Schedule Confidence Score (0-100)
    let score = 92;
    if (varianceDays < 0) score -= Math.min(40, Math.abs(varianceDays) * 10);
    if (projMaterialBlockers.length > 0) score -= projMaterialBlockers.length * 8;
    if (ffRatio < 0.8) score -= 8;
    if (activeLineStops.length > 0 || activeMachineDowntimes.length > 0) score -= 10;
    const confidenceScore = Math.max(25, Math.min(99, score));

    // Rule-Based Action Recommendations (FR-3.4 & FR-4)
    const mitigations: string[] = [];
    if (riskLevel !== "ON_TRACK") {
      if (!capacityProfile.workOnSaturday) {
        mitigations.push("Enable Saturday Shift (+1 working day/week) to reduce schedule delay.");
      }
      if (effectiveDailyHours < 10) {
        mitigations.push(`Extend daily working hours from ${effectiveDailyHours}h to 10h/day (+2h overtime at bottleneck ${projBottleneckStation}).`);
      }
      if (projMaterialBlockers.length > 0) {
        mitigations.push(`Expedite Procurement Wave: ${projMaterialBlockers.map((m) => m.itemName).join(", ")}.`);
      }
      mitigations.push(`Reallocate partial WOT load to alternate machine at ${projBottleneckStation}.`);
    } else {
      mitigations.push("Schedule is within safe threshold (On Track). Continue monitoring WIP flow.");
    }

    projectResults.push({
      projectId: proj.id,
      projectName: proj.name,
      spkNumber: proj.spkNumber || proj.id,
      targetDueDate: proj.dueDate,
      estimatedCompletionDate: lastFinish.toISOString(),
      totalWorkingHours: Number(projTotalWorkHours.toFixed(1)),
      totalWorkingDays: Number((projTotalWorkHours / shiftConfig.hoursPerDay).toFixed(1)),
      varianceDaysVsDeadline: varianceDays,
      riskLevel,
      confidenceScore,
      bottleneckStation: projBottleneckStation,
      bottleneckMachine: projBottleneckMachine,
      steps: stepResults,
      materialBlockers: projMaterialBlockers,
      recommendedMitigations: mitigations,
    });
  }

  // Station loads & overall score (true uncapped load % using real planning horizon & station machine count)
  const horizonWorkingDays = Math.max(
    10,
    Math.min(30, Math.abs(calculateWorkingDaysDelta(startDate, globalMaxFinish, shiftConfig)) || 20),
  );
  const stationLoads = Object.entries(stationUsageMinutes).map(([stId, data]) => {
    const machineCount = Math.max(1, stationMachineCounts[stId] || data.machines.size || 1);
    const totalAvailHours = Math.max(1, effectiveDailyHours * horizonWorkingDays * machineCount);
    const allocatedHours = Number((data.minutes / 60).toFixed(1));
    const loadPct = Math.round((allocatedHours / totalAvailHours) * 100);
    return {
      stationId: stId,
      stationName: data.name,
      loadPercentage: loadPct,
      allocatedHours,
      capacityHours: Number(totalAvailHours.toFixed(1)),
      machineCount,
      isOverloaded: loadPct > 100,
      queuedProjectsCount: data.projects.size,
    };
  });

  const avgConfidence = projectResults.length > 0
    ? Math.round(projectResults.reduce((acc, p) => acc + p.confidenceScore, 0) / projectResults.length)
    : 85;

  return {
    timestamp: new Date().toISOString(),
    profileUsed: capacityProfile,
    projects: projectResults,
    overallConfidenceScore: avgConfidence,
    totalContentionDelayHours: Number(totalContentionDelayHours.toFixed(1)),
    criticalStationLoad: stationLoads.sort((a, b) => b.loadPercentage - a.loadPercentage),
  };
}

