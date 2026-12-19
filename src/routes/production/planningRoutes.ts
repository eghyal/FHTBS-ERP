import { Router } from "express";
import db from "../../db/database.ts";
import crypto from "crypto";
import QRCode from "qrcode";
import { requireRole } from "../../middleware/auth.ts";
import { logAudit } from "../../utils/audit.ts";
import { isValidDailyAuthKey, verifyFcBodOverride } from "../../utils/auth.ts";
import { syncProjectGanttTasks } from "../../utils/ganttHelpers.ts";
import { generateSignedWotQr, verifyAndParseWotQr, signWotPayload } from "../../utils/qrCrypto.ts";
import { addWorkingHoursToDate, normalizeFactoryFactor } from "../../utils/scheduleCalculator.ts";
import { DEFAULT_FACTORY_HOLIDAYS } from "../../utils/calendarHelpers.ts";

import {
  emitProductionUpdate,
  invalidatePlanningCache,
  handleCalculateLoad,
} from "./productionRouteHelpers.ts";
import {
  computeProjectPlanningInputHash,
  getLatestScheduleVersionV2,
  runFiniteCapacitySchedulerV2,
} from "../../services/production/productionSchedulerV2.ts";

export const planningRouter = Router();

planningRouter.get("/api/planning/schedule", (req, res) => {
      try {
        const { project_id } = req.query;
        
        // Fetch all active manufacturing projects
        const nonMfgIds = ['CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL'];
        const projects = (db.prepare(`
          SELECT p.id, p.name, p.qty, p.lot_size, p.factory_factor,
                 COALESCE(
                   NULLIF(p.due_date, '2099-12-31'),
                   p.planned_completion_date,
                   p.due_date
                 ) as due_date,
                 p.urgency, p.status, p.spk_number
          FROM projects p
          WHERE (p.deleted_at IS NULL AND p.archived_at IS NULL)
            AND p.status NOT IN ('COMPLETED', 'FINISHED', 'CLOSED', 'CANCELLED', 'ON_HOLD', 'PENDING_NTP', 'INTERNAL_OVERHEAD', 'ARCHIVED')
            AND p.id NOT IN ('CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL')
            AND UPPER(COALESCE(p.name, '')) NOT LIKE '%CONSUMABLE%'
            AND UPPER(COALESCE(p.name, '')) NOT LIKE '%TRANSPORTATION%'
            AND UPPER(COALESCE(p.name, '')) NOT LIKE '%OTHER PROCUREMENT%'
            AND UPPER(COALESCE(p.name, '')) NOT LIKE '%OTHERS PROCUREMENT%'
            AND UPPER(COALESCE(p.name, '')) NOT LIKE '%GENERAL PROCUREMENT%'
        `).all() as any[])
          .filter(p => !nonMfgIds.includes(String(p.id).toUpperCase()) && !nonMfgIds.includes(String(p.name || '').toUpperCase()));
        
        if (project_id && !projects.some(p => p.id === project_id)) {
          const specificProj = db.prepare(`
            SELECT p.id, p.name, p.qty, p.lot_size, p.factory_factor,
                   COALESCE(
                     NULLIF(p.due_date, '2099-12-31'),
                     p.planned_completion_date,
                     p.due_date
                   ) as due_date,
                   p.urgency, p.status, p.spk_number
            FROM projects p
            WHERE p.id = ? OR p.spk_number = ?
          `).get(project_id, project_id) as any;
          if (specificProj && !nonMfgIds.includes(String(specificProj.id).toUpperCase())) {
            projects.push(specificProj);
          }
        }
        
        const stationsList = db.prepare("SELECT * FROM stations ORDER BY station_sequence ASC").all() as any[];
        const machinesList = db.prepare("SELECT * FROM items WHERE type = 'MACHINE' OR item_type = 'MACHINE'").all() as any[];

        let allProcesses: any[] = [];
        for (const proj of projects) {
          let procs = db.prepare(`
            SELECT b.*, 
                   COALESCE(i.name, s.station_name, ps.station_name, b.work_center_name, 'Station ' || b.step_sequence) as machine_name, 
                   COALESCE(i.item_code, s.station_code, ps.station_code, 'ST-0' || b.step_sequence) as machine_code, 
                   COALESCE(i.capacity_per_hour, 15) as capacity_per_hour, 
                   COALESCE(i.operational_status, 'OPERATIONAL') as operational_status,
                   COALESCE(i.machine_status, 'OPERATIONAL') as machine_status,
                   COALESCE(i.bypass_multi_station, 0) as bypass_multi_station,
                   COALESCE(i.machine_category, 'General') as machine_category,
                   i.alternative_machine_ids as item_alt_machine_ids,
                   p.name as proj_name, p.qty as proj_qty, p.factory_factor as proj_ff, p.due_date as proj_due_date, p.urgency as proj_urgency, p.status as proj_status
            FROM bill_of_processes b
            LEFT JOIN items i ON (b.assigned_machine_id = i.id OR b.machine_id = i.id)
            LEFT JOIN stations s ON (b.station_id = s.id OR b.station_id = s.station_code)
            LEFT JOIN production_stations ps ON b.station_id = ps.id
            JOIN projects p ON (b.project_id = p.id OR (p.spk_number IS NOT NULL AND b.project_id = p.spk_number))
            WHERE (b.project_id = ? OR (p.spk_number IS NOT NULL AND b.project_id = p.spk_number)) 
              AND (b.node_type IS NULL OR UPPER(b.node_type) NOT IN ('PRODUCT', 'START', 'END'))
            ORDER BY b.step_sequence ASC
          `).all(proj.id) as any[];

          // If project has no explicit BoP rows yet, synthesize standard sequential stages from stations/machines
          if (!procs || procs.length === 0) {
            if (stationsList.length > 0) {
              procs = stationsList.map((st, sIdx) => {
                const assignedMachine = machinesList[sIdx % (machinesList.length || 1)] || null;
                return {
                  id: `synth_${proj.id}_${sIdx + 1}`,
                  project_id: proj.id,
                  process_name: st.station_name?.replace(/^Station \d+\s*[-–:]\s*/i, '') || st.station_name || `Proses ${sIdx + 1}`,
                  step_sequence: st.station_sequence || (sIdx + 1),
                  station_id: st.id,
                  machine_id: assignedMachine?.id || st.id,
                  assigned_machine_id: assignedMachine?.id || st.id,
                  machine_name: assignedMachine?.name || st.station_name,
                  machine_code: assignedMachine?.item_code || st.station_code,
                  capacity_per_hour: assignedMachine?.capacity_per_hour || 15,
                  operational_status: assignedMachine?.operational_status || 'OPERATIONAL',
                  machine_status: assignedMachine?.machine_status || 'OPERATIONAL',
                  bypass_multi_station: false,
                  machine_category: assignedMachine?.machine_category || 'General',
                  proj_name: proj.name,
                  proj_qty: proj.qty || 100,
                  proj_ff: proj.factory_factor || 85,
                  proj_due_date: proj.due_date,
                  proj_urgency: proj.urgency || 'MEDIUM',
                  proj_status: proj.status,
                  cycle_time_minutes: 25 + (sIdx * 8),
                  setup_time_minutes: 10,
                  teardown_time_minutes: 10,
                  status: 'PLANNED',
                  progress: 0,
                  is_synthetic: true
                };
              });
            }
          }

          allProcesses = allProcesses.concat(procs);
        }

        // Active machine NDPs to factor in downtime
        const activeNdps = db.prepare(`
          SELECT machine_id, affected_machine_id, estimated_down_hours, down_started_at, created_at, reschedule_required, ndp_code, description
          FROM notice_to_down_processes
          WHERE status IN ('ACTIVE', 'BLOCKED_PENDING_PROCUREMENT')
        `).all() as any[];

        const machineDowntimeUntil: Record<string, Date> = {};
        const machineDowntimeNdp: Record<string, string> = {};
        for (const ndp of activeNdps) {
          const mId = ndp.machine_id || ndp.affected_machine_id;
          if (mId) {
            const downHours = Number(ndp.estimated_down_hours) || 48;
            const downStart = new Date(ndp.down_started_at || ndp.created_at || Date.now()).getTime();
            const downEnd = new Date(downStart + (downHours * 3600000));
            if (!machineDowntimeUntil[mId] || downEnd > machineDowntimeUntil[mId]) {
              machineDowntimeUntil[mId] = downEnd;
              machineDowntimeNdp[mId] = ndp.ndp_code || "NDP";
            }
          }
        }

        // Sort processes: prioritize requested project, then by urgency & sequence
        allProcesses.sort((a, b) => {
          if (project_id) {
            if (a.project_id === project_id && b.project_id !== project_id) return -1;
            if (b.project_id === project_id && a.project_id !== project_id) return 1;
          }
          const urgOrder: Record<string, number> = { CRITICAL: 1, HIGH: 2, MEDIUM: 3, LOW: 4 };
          const uA = urgOrder[a.proj_urgency] || 3;
          const uB = urgOrder[b.proj_urgency] || 3;
          if (uA !== uB) return uA - uB;
          return a.step_sequence - b.step_sequence || a.id.localeCompare(b.id);
        });

        const now = new Date();
        // Pull active approved overtime schedules per project to reflect live shift capacity
        const overtimeByProject: Record<string, { extraDailyHours: number; workOnSaturday: boolean }> = {};
        try {
          const otRows = db.prepare(`
            SELECT project_id, date, SUM(COALESCE(overtime_hours, 0)) as day_ot
            FROM project_overtime_schedules
            WHERE status IN ('APPROVED', 'ACTIVE') AND date >= date('now', '-7 days')
            GROUP BY project_id, date
          `).all() as any[];
          for (const row of otRows) {
            const pid = String(row.project_id);
            if (!overtimeByProject[pid]) {
              overtimeByProject[pid] = { extraDailyHours: 0, workOnSaturday: false };
            }
            const dObj = new Date(`${row.date}T00:00:00Z`);
            if (!Number.isNaN(dObj.getTime()) && dObj.getUTCDay() === 6) {
              overtimeByProject[pid].workOnSaturday = true;
            }
            overtimeByProject[pid].extraDailyHours = Math.max(
              overtimeByProject[pid].extraDailyHours,
              Math.min(6, Number(row.day_ot) || 0),
            );
          }
        } catch (_) {}

        const machineLoadTimeline: Record<string, Date> = {};
        const projectStepTimeline: Record<string, Date> = {};
        const machineUtilization: Record<string, any> = {};

        const fullGanttData = allProcesses.map((p, idx) => {
          const machineId = p.assigned_machine_id || p.machine_id || `manual_station_${idx}`;
          const machineName = p.machine_name || 'Manual Station';
          const totalQty = Math.max(1, Number(p.proj_qty) || 1);
          // Normalize factory_factor whether stored as 85 (%) or 0.85 (ratio) — fixes 100x duration shrinkage
          const factoryFactor = normalizeFactoryFactor(p.proj_ff, 0.85);

          // Check machine availability
          let machineFreeTime = machineLoadTimeline[machineId] || new Date(now.getTime());
          
          const isMachineUnderNdp = Boolean(machineDowntimeUntil[machineId]);
          if (isMachineUnderNdp && machineDowntimeUntil[machineId] > machineFreeTime) {
            machineFreeTime = new Date(machineDowntimeUntil[machineId].getTime());
          } else if (p.operational_status === 'BROKEN' || p.machine_status === 'BROKEN') {
            const fallbackDownEnd = new Date(now.getTime() + (48 * 3600000));
            if (fallbackDownEnd > machineFreeTime) machineFreeTime = fallbackDownEnd;
          }

          const projectReadyTime = projectStepTimeline[p.project_id] || new Date(now.getTime());

          // Respect bypass_multi_station
          const canBypass = Boolean(p.bypass_multi_station);
          const earliestStart = canBypass 
            ? new Date(Math.max(now.getTime(), projectReadyTime.getTime()))
            : new Date(Math.max(now.getTime(), machineFreeTime.getTime(), projectReadyTime.getTime()));

          // Cycle Time & Dynamic Production Hub Capacity calculation
          const cycleTimeMinutes = Math.max(0.1, Number(p.cycle_time_minutes) || 25);
          const setupMins = Math.max(0, Number(p.setup_time_minutes) || 15);
          const teardownMins = Math.max(0, Number(p.teardown_time_minutes) || 10);
          const manpowerCount = Math.max(1, Number(p.manpower_allocated) || 1);

          // Process duration driven by standard cycle time, lot quantity, manpower, and normalized factory factor
          const effectiveCtMinutes = cycleTimeMinutes / (manpowerCount * factoryFactor);
          const totalDurationHours = Math.max(0.5, ((effectiveCtMinutes * totalQty) + setupMins + teardownMins) / 60);
          const calculatedCapacityPerHour = Math.max(1, Math.round(60 / Math.max(0.1, effectiveCtMinutes)));

          const projOt = overtimeByProject[String(p.project_id)] || { extraDailyHours: 0, workOnSaturday: false };
          const shiftCfg = {
            hoursPerDay: 8 + projOt.extraDailyHours,
            shiftStartHour: 8,
            shiftEndHour: 17 + Math.round(projOt.extraDailyHours),
            lunchStartHour: 12,
            lunchEndHour: 13,
            workOnSaturday: projOt.workOnSaturday,
            holidays: DEFAULT_FACTORY_HOLIDAYS,
          };

          const endDate = addWorkingHoursToDate(earliestStart, totalDurationHours, shiftCfg);

          // Update timelines
          if (!canBypass) {
            machineLoadTimeline[machineId] = new Date(endDate.getTime());
          } else {
            machineLoadTimeline[machineId] = new Date(
              Math.max(
                machineFreeTime.getTime(),
                addWorkingHoursToDate(earliestStart, totalDurationHours * 0.4, shiftCfg).getTime(),
              ),
            );
          }
          projectStepTimeline[p.project_id] = new Date(endDate.getTime());

          // Track machine utilization
          if (!machineUtilization[machineId]) {
            machineUtilization[machineId] = {
              machine_id: machineId,
              machine_name: machineName,
              machine_code: p.machine_code || 'MCH',
              machine_category: p.machine_category || 'General',
              total_hours: 0,
              capacity_per_hour: calculatedCapacityPerHour,
              is_broken: Boolean(p.operational_status === 'BROKEN' || p.machine_status === 'BROKEN' || isMachineUnderNdp),
              ndp_code: machineDowntimeNdp[machineId] || null,
              bypass_multi_station: canBypass,
              assigned_tasks: []
            };
          }
          machineUtilization[machineId].total_hours += totalDurationHours;
          machineUtilization[machineId].assigned_tasks.push({
            process_id: p.id,
            process_name: p.process_name,
            project_name: p.proj_name,
            duration_hours: Math.round(totalDurationHours * 10) / 10
          });

          return {
            id: p.id,
            project_id: p.project_id,
            process_name: p.process_name,
            name: `[${p.proj_name}] ${p.process_name}`,
            machine: machineName,
            machine_id: machineId,
            machine_code: p.machine_code,
            capacity_per_hour: calculatedCapacityPerHour,
            bypass_multi_station: canBypass,
            is_machine_down: Boolean(isMachineUnderNdp || p.operational_status === 'BROKEN'),
            ndp_code: machineDowntimeNdp[machineId] || null,
            startDate: earliestStart.toISOString(),
            endDate: endDate.toISOString(),
            durationHours: Math.round(totalDurationHours * 10) / 10,
            progress: p.status === 'COMPLETED' ? 100 : (p.status === 'RUNNING' ? 40 : 0),
            is_critical: false
          };
        });

        // Compute Critical Path: tasks directly on the longest end dates
        const projectMaxEnd: Record<string, number> = {};
        for (const item of fullGanttData) {
          const endT = new Date(item.endDate).getTime();
          if (!projectMaxEnd[item.project_id] || endT > projectMaxEnd[item.project_id]) {
            projectMaxEnd[item.project_id] = endT;
          }
        }

        for (const item of fullGanttData) {
          const endT = new Date(item.endDate).getTime();
          if (Math.abs(endT - projectMaxEnd[item.project_id]) < (item.durationHours * 3600000) + 1000) {
            item.is_critical = true;
          }
        }

        const ganttData = project_id ? fullGanttData.filter(g => g.project_id === project_id) : fullGanttData;

        // Calculate Executive Summary Metrics (Section 7.4.4)
        const allFleetMachines = db.prepare("SELECT count(*) as c FROM items WHERE type = 'MACHINE' OR item_type = 'MACHINE'").get() as any;
        const totalFleetCount = Math.max(1, Number(allFleetMachines?.c) || Object.keys(machineUtilization).length);
        const utilizedCount = Object.keys(machineUtilization).filter(k => machineUtilization[k].total_hours > 0).length;
        
        let sumUtilizationPercent = 0;
        let maxLoadedMachine: any = null;
        Object.values(machineUtilization).forEach((m: any) => {
          // True uncapped utilization % over standard 20-working-day horizon (160h) so >100% bottlenecks surface clearly
          const pct = Math.round((m.total_hours / 160) * 100);
          m.load_percent = pct;
          m.is_overloaded = pct > 100;
          sumUtilizationPercent += pct;
          if (!maxLoadedMachine || pct > maxLoadedMachine.pct) {
            maxLoadedMachine = { ...m, pct };
          }
        });
        const avgMachineLoad = totalFleetCount > 0 ? Math.round(sumUtilizationPercent / totalFleetCount) : 0;

        // Project On Track / At Risk / Delayed
        let onTrack = 0;
        let atRisk = 0;
        let delayed = 0;
        projects.forEach(proj => {
          const finishTime = projectMaxEnd[proj.id];
          if (proj.due_date && finishTime) {
            const dueTime = new Date(proj.due_date).getTime();
            if (finishTime > dueTime) delayed++;
            else if (dueTime - finishTime < 3 * 86400000) atRisk++;
            else onTrack++;
          } else {
            onTrack++;
          }
        });

        const rootToFinishAvgHours = fullGanttData.length > 0 
          ? (fullGanttData.reduce((acc, curr) => acc + curr.durationHours, 0) / Math.max(1, projects.length)).toFixed(1)
          : "0.0";

        const nextBottleneck = maxLoadedMachine && maxLoadedMachine.pct > 70 ? {
          machine_name: maxLoadedMachine.machine_name,
          machine_code: maxLoadedMachine.machine_code,
          load_percent: maxLoadedMachine.pct,
          message: `${maxLoadedMachine.machine_name} (${maxLoadedMachine.machine_code}) projected at ${maxLoadedMachine.pct}% capacity.`
        } : null;

        const criticalPathShiftMsg = activeNdps.length > 0 
          ? `${activeNdps[0].ndp_code || 'Active NDP'} impacted critical path by ~${activeNdps[0].estimated_down_hours || 48}h.`
          : null;

        res.json({ 
          success: true, 
          schedule: ganttData, 
          gantt_data: ganttData,
          all_schedule: fullGanttData,
          machine_utilizations: Object.values(machineUtilization),
          reschedule_required: activeNdps.some(n => Boolean(n.reschedule_required)),
          active_ndps_count: activeNdps.length,
          summary: {
            total_active_projects: projects.length,
            total_fleet_machines: totalFleetCount,
            utilized_machines: utilizedCount,
            average_machine_load: avgMachineLoad,
            projects_on_track: onTrack,
            projects_at_risk: atRisk,
            projects_delayed: delayed,
            next_bottleneck: nextBottleneck,
            root_to_finish_avg_hours: rootToFinishAvgHours,
            critical_path_shift_msg: criticalPathShiftMsg
          }
        });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

planningRouter.get("/api/planning/calculate-load", handleCalculateLoad);

planningRouter.post("/api/planning/calculate-load", handleCalculateLoad);

planningRouter.post(
  "/api/planning/generate-wots",
  requireRole(["PPIC", "PRODUCTION", "ENGINEERING", "FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
      try {
        const { project_id, target_shift_hours = 8, custom_lot_size, override_reason, pin, auth_pin } = req.body;
        if (!project_id) return res.status(400).json({ error: "project_id is required" });

        const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(project_id) as any;
        if (!project) return res.status(404).json({ error: "Project not found" });

        if (project.status === "FINISHED" || project.status === "CLOSED") {
          return res.status(400).json({ error: `Cannot generate WOTs for ${project.status} project.` });
        }

        // Strict sequential gate: require Authorized BOM & BOP before generating WOTs (FC/BOD override allowed)
        const missingGates: string[] = [];
        if (project.bom_status !== "AUTHORIZED") missingGates.push("Authorized BOM");
        if (project.bop_status !== "AUTHORIZED") missingGates.push("Authorized BOP");
        if (missingGates.length > 0) {
          if (!override_reason) {
            return res.status(400).json({
              error: `Strict sequential gate: Cannot generate WOTs without ${missingGates.join(" and ")}.`,
              requires_fc_bod_override: true,
            });
          }
          const userIdentifier = (req.headers["x-user-email"] as string) || (req as any).username || "USER";
          const ov = verifyFcBodOverride({
            userIdentifier,
            userRole: (req as any).userRole,
            userLevel: (req as any).userLevel,
            pin: pin || auth_pin,
            reason: override_reason,
            gateName: `WOT Generation (${missingGates.join(", ")})`,
          });
          if (!ov.ok) {
            return res.status(ov.status || 403).json({ error: ov.error });
          }
          logAudit(userIdentifier, "FC_BOD_GATE_OVERRIDE", "PROJECT", project_id, `Overrode ${missingGates.join(" & ")} for WOT generation. Reason: ${ov.reason}`);
        }

        const processes = db.prepare(`
          SELECT * FROM bill_of_processes 
          WHERE project_id = ? AND UPPER(node_type) NOT IN ('PRODUCT', 'START', 'END')
          ORDER BY step_sequence ASC
        `).all(project_id) as any[];

        if (processes.length === 0) {
          return res.status(400).json({ error: "No BOP processes defined for this project." });
        }

        // 1. Calculate bottleneck cycle time
        let maxCtMinutes = 15;
        processes.forEach(p => {
          const ct = Number(p.cycle_time_minutes) || 15;
          if (ct > maxCtMinutes) maxCtMinutes = ct;
        });

        // 2. Optimal WOT Size formula: (Shift hours * 60) / Bottleneck CT
        const shiftMinutes = Number(target_shift_hours) * 60;
        const calculatedOptimalLot = Math.max(1, Math.min(project.qty || 100, Math.round(shiftMinutes / maxCtMinutes)));
        const finalLotSize = custom_lot_size ? Math.max(1, Number(custom_lot_size)) : calculatedOptimalLot;

        // Save lot_size to project
        db.prepare("UPDATE projects SET lot_size = ? WHERE id = ?").run(finalLotSize, project_id);

        // 3. Clear existing planned WOTs if not yet started, and account for already active/completed WOT units
        db.prepare("DELETE FROM work_order_tickets WHERE project_id = ? AND status = 'PLANNED'").run(project_id);
        const committedRow = db.prepare(`
          SELECT COALESCE(SUM(qty), 0) as committed_qty, COUNT(*) as committed_count
          FROM work_order_tickets
          WHERE project_id = ? AND status != 'CANCELLED'
        `).get(project_id) as any;
        const committedUnits = Number(committedRow?.committed_qty) || 0;
        const startSeqOffset = Number(committedRow?.committed_count) || 0;

        // 4. Generate WOT entities strictly capped to remaining project.qty
        const totalUnits = Math.max(0, (Number(project.qty) || 1) - committedUnits);
        if (totalUnits <= 0) {
          return res.status(400).json({
            error: `All ${project.qty} project units are already assigned to active/completed WOTs (${committedUnits} units).`,
          });
        }
        const wotCount = Math.ceil(totalUnits / finalLotSize);
        const firstProcess = processes[0];
        const firstStation = db.prepare("SELECT * FROM stations WHERE id = ? OR project_id = ? ORDER BY station_sequence ASC LIMIT 1").get(firstProcess.station_id || '', project_id) as any;

        const generatedWots: any[] = [];
        let remainingQty = totalUnits;

        for (let i = 1; i <= wotCount; i++) {
          const wotSeq = startSeqOffset + i;
          const wotId = `WOT-${project.spk_number || project.id.slice(0, 8)}-${String(wotSeq).padStart(3, '0')}`;
          const currentQty = Math.min(remainingQty, finalLotSize);
          remainingQty -= currentQty;

          db.prepare(`
            INSERT INTO work_order_tickets (
              id, lot_number, project_id, current_station_id, current_process_id,
              qty, status, machine_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'PLANNED', ?, CURRENT_TIMESTAMP)
          `).run(
            wotId, 
            wotId, 
            project_id, 
            firstStation?.id || firstProcess.station_id || null, 
            firstProcess.id,
            currentQty,
            firstProcess.assigned_machine_id || firstProcess.machine_id || null
          );

          // Insert travel log entry for WOT creation
          try {
            db.prepare(`
              INSERT INTO wot_travel_logs (
                wot_id, event_type, station_id, process_id, machine_id, user_name, timestamp, metadata
              ) VALUES (?, 'CREATED', ?, ?, ?, 'Production Planner', CURRENT_TIMESTAMP, ?)
            `).run(
              wotId,
              firstStation?.id || firstProcess.station_id || null,
              firstProcess.id,
              firstProcess.assigned_machine_id || firstProcess.machine_id || null,
              JSON.stringify({ lot_size: finalLotSize, total_qty: currentQty, sequence: i })
            );
          } catch (e) {}

          generatedWots.push({
            id: wotId,
            lot_number: wotId,
            qty: currentQty,
            status: 'PLANNED',
            current_station_name: firstStation?.station_name || 'Station 1',
            current_process_name: firstProcess.process_name
          });
        }

        emitProductionUpdate("WOTS_GENERATED", { project_id, total_wots: generatedWots.length, lot_size: finalLotSize });

        res.json({
          success: true,
          message: `Generated ${generatedWots.length} Work Order Tickets (Lot size: ${finalLotSize} pcs)`,
          lot_size: finalLotSize,
          bottleneck_cycle_time_mins: maxCtMinutes,
          total_wots: generatedWots.length,
          wots: generatedWots
        });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

planningRouter.post(
  "/api/planning/apply-ndp-impact",
  requireRole(["PPIC", "PRODUCTION", "ENGINEERING", "FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
      try {
        const { ndp_id, auto_reallocate = true, use_alternative_machine = true } = req.body;
        
        let targetNdps: any[] = [];
        if (ndp_id) {
          const ndp = db.prepare("SELECT * FROM notice_to_down_processes WHERE id = ?").get(ndp_id) as any;
          if (ndp) targetNdps.push(ndp);
          else {
            try {
              const ndp2 = db.prepare("SELECT * FROM ndps WHERE id = ?").get(ndp_id) as any;
              if (ndp2) targetNdps.push(ndp2);
            } catch (_) {}
          }
        } else if (auto_reallocate) {
          targetNdps = db.prepare(`
            SELECT * FROM notice_to_down_processes
            WHERE status IN ('ACTIVE', 'BLOCKED_PENDING_PROCUREMENT')
          `).all() as any[];
        }

        // Collect all machines currently under active NDP so we never re-route onto another down machine
        const downMachineIds = new Set<string>();
        const activeNdpMachines = db.prepare(`
          SELECT machine_id, affected_machine_id
          FROM notice_to_down_processes
          WHERE status IN ('ACTIVE', 'BLOCKED_PENDING_PROCUREMENT')
        `).all() as any[];
        for (const r of activeNdpMachines) {
          if (r.machine_id) downMachineIds.add(String(r.machine_id));
          if (r.affected_machine_id) downMachineIds.add(String(r.affected_machine_id));
        }

        const reallocated: any[] = [];
        const unreroutableBottlenecks: any[] = [];
        const affectedProjects = new Set<string>();

        for (const ndp of targetNdps) {
          const brokenMachineId = ndp.machine_id || ndp.affected_machine_id;
          if (brokenMachineId && use_alternative_machine) {
            const brokenMachine = db.prepare(`
              SELECT id, name, item_code, machine_category, alternative_machine_ids
              FROM items WHERE id = ?
            `).get(brokenMachineId) as any;

            const affectedBops = db.prepare(`
              SELECT id, process_name, project_id, alternative_machine_ids, step_sequence
              FROM bill_of_processes
              WHERE (assigned_machine_id = ? OR machine_id = ?)
                AND status NOT IN ('COMPLETED', 'CANCELLED')
            `).all(brokenMachineId, brokenMachineId) as any[];

            for (const bop of affectedBops) {
              affectedProjects.add(bop.project_id);
              let altMachine: any = null;
              let routingStrategy = "CONFIGURED_ALTERNATIVE";

              // 1. Try explicit alternative_machine_ids on BOP or Machine Master
              try {
                const bopAlts = Array.isArray(bop.alternative_machine_ids)
                  ? bop.alternative_machine_ids
                  : JSON.parse(bop.alternative_machine_ids || "[]");
                const itemAlts = brokenMachine?.alternative_machine_ids
                  ? (Array.isArray(brokenMachine.alternative_machine_ids)
                      ? brokenMachine.alternative_machine_ids
                      : JSON.parse(brokenMachine.alternative_machine_ids || "[]"))
                  : [];
                const candidateIds = [...new Set([...bopAlts, ...itemAlts])].filter(
                  (cid) => cid && String(cid) !== String(brokenMachineId) && !downMachineIds.has(String(cid)),
                );

                if (candidateIds.length > 0) {
                  const placeholders = candidateIds.map(() => "?").join(",");
                  altMachine = db.prepare(`
                    SELECT id, name, item_code, operational_status, machine_status, machine_category
                    FROM items 
                    WHERE id IN (${placeholders}) 
                      AND deleted_at IS NULL
                      AND COALESCE(operational_status, 'AVAILABLE') NOT IN ('BROKEN', 'MAINTENANCE')
                      AND COALESCE(machine_status, 'OPERATIONAL') NOT IN ('BROKEN', 'MAINTENANCE')
                    LIMIT 1
                  `).get(...candidateIds) as any;
                }
              } catch (_) {}

              // 2. Same-Category Healthy Machine Fallback (lowest active BOP load first)
              if (!altMachine && brokenMachine?.machine_category) {
                routingStrategy = "SAME_CATEGORY_FALLBACK";
                const categoryCandidates = db.prepare(`
                  SELECT i.id, i.name, i.item_code, i.machine_category,
                    (SELECT COUNT(*) FROM bill_of_processes b2 WHERE (b2.assigned_machine_id = i.id OR b2.machine_id = i.id) AND b2.status NOT IN ('COMPLETED', 'CANCELLED')) as active_load
                  FROM items i
                  WHERE (i.type = 'MACHINE' OR i.item_type = 'MACHINE')
                    AND i.deleted_at IS NULL
                    AND i.id != ?
                    AND LOWER(COALESCE(i.machine_category, '')) = LOWER(?)
                    AND COALESCE(i.operational_status, 'AVAILABLE') NOT IN ('BROKEN', 'MAINTENANCE')
                    AND COALESCE(i.machine_status, 'OPERATIONAL') NOT IN ('BROKEN', 'MAINTENANCE')
                  ORDER BY active_load ASC, i.item_code ASC
                `).all(brokenMachineId, brokenMachine.machine_category) as any[];

                altMachine = categoryCandidates.find((c) => !downMachineIds.has(String(c.id))) || null;
              }

              if (altMachine) {
                db.prepare(`
                  UPDATE bill_of_processes
                  SET assigned_machine_id = ?, machine_id = ?
                  WHERE id = ?
                `).run(altMachine.id, altMachine.id, bop.id);

                // Reassign blocked or queued WOTs on this process to the healthy alternate machine
                db.prepare(`
                  UPDATE work_order_tickets
                  SET machine_id = ?, status = CASE WHEN status = 'BLOCKED_NDP' THEN 'QUEUED' ELSE status END
                  WHERE current_process_id = ? AND status IN ('BLOCKED_NDP', 'QUEUED', 'PLANNED')
                `).run(altMachine.id, bop.id);

                reallocated.push({
                  bop_id: bop.id,
                  process_name: bop.process_name,
                  project_id: bop.project_id,
                  previous_machine: brokenMachine?.name || brokenMachineId,
                  reallocated_machine_id: altMachine.id,
                  reallocated_machine_name: altMachine.name,
                  reallocated_machine_code: altMachine.item_code,
                  strategy: routingStrategy,
                });
              } else {
                unreroutableBottlenecks.push({
                  bop_id: bop.id,
                  process_name: bop.process_name,
                  project_id: bop.project_id,
                  broken_machine: brokenMachine?.name || brokenMachineId,
                  machine_category: brokenMachine?.machine_category || "Uncategorized",
                  estimated_down_hours: Number(ndp.estimated_down_hours) || 48,
                  reason: "No healthy alternative or same-category machine available — schedule shifted by NDP downtime.",
                });
              }
            }
          }

          // Mark reschedule_required as resolved
          if (ndp.id) {
            try { db.prepare("UPDATE notice_to_down_processes SET reschedule_required = 0 WHERE id = ?").run(ndp.id); } catch (_) {}
            try { db.prepare("UPDATE ndps SET reschedule_required = 0 WHERE id = ?").run(ndp.id); } catch (_) {}
          }
        }

        // Recalculate and sync project Gantt timelines for all affected projects
        for (const pid of affectedProjects) {
          try { syncProjectGanttTasks(pid); } catch (_) {}
        }
        invalidatePlanningCache();
        emitProductionUpdate("PLANNING_RESCHEDULED", {
          reallocated,
          unreroutable_bottlenecks: unreroutableBottlenecks,
          affected_projects: Array.from(affectedProjects),
        });

        res.json({
          success: true,
          message: reallocated.length > 0 
            ? `NDP schedule impact applied. Reallocated ${reallocated.length} process(es) to healthy alternate machines${unreroutableBottlenecks.length > 0 ? ` (${unreroutableBottlenecks.length} non-reroutable bottleneck(s) flagged)` : ""}.`
            : unreroutableBottlenecks.length > 0
            ? `${unreroutableBottlenecks.length} impacted process(es) have no healthy same-category alternative machine; schedule shifted by downtime.`
            : "No active processes required machine reallocation.",
          reallocated,
          unreroutable_bottlenecks: unreroutableBottlenecks,
          affected_projects: Array.from(affectedProjects)
        });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

planningRouter.patch("/api/planning/reschedule", (req, res) => {
      try {
        const { project_id, manual_adjustments = [] } = req.body;
        const conflicts: any[] = [];
        const warnings: any[] = [];
        const applied: any[] = [];

        for (const adj of manual_adjustments) {
          const { wot_id, bop_id, new_machine_id, new_start } = adj;
          
          if (bop_id && new_machine_id) {
            // Check if machine is down
            const mch = db.prepare("SELECT * FROM items WHERE id = ?").get(new_machine_id) as any;
            if (mch && (mch.operational_status === 'BROKEN' || mch.machine_status === 'BROKEN')) {
              conflicts.push({
                bop_id,
                machine_id: new_machine_id,
                message: `Target machine ${mch.name} is currently down under NDP.`
              });
              continue;
            }

            // Check if machine has conflict with other projects (unless bypass is allowed)
            if (mch && !mch.bypass_multi_station) {
              const activeConflict = db.prepare(`
                SELECT b.id, b.process_name, p.name as project_name
                FROM bill_of_processes b
                JOIN projects p ON b.project_id = p.id
                WHERE (b.assigned_machine_id = ? OR b.machine_id = ?)
                  AND b.id != ?
                  AND p.status IN ('IN_PROGRESS', 'PLANNING')
                LIMIT 1
              `).get(new_machine_id, new_machine_id, bop_id) as any;

              if (activeConflict) {
                warnings.push({
                  bop_id,
                  machine_id: new_machine_id,
                  message: `Machine ${mch.name} is also assigned to '${activeConflict.process_name}' in '${activeConflict.project_name}'.`
                });
              }
            }

            const existingBop = db.prepare("SELECT * FROM bill_of_processes WHERE id = ?").get(bop_id);
            if (existingBop) {
              db.prepare(`
                UPDATE bill_of_processes
                SET assigned_machine_id = ?, machine_id = ?
                WHERE id = ?
              `).run(new_machine_id, new_machine_id, bop_id);
            } else if (project_id) {
              const mchItem = db.prepare("SELECT * FROM items WHERE id = ?").get(new_machine_id) as any;
              const seqMatch = String(bop_id).match(/\d+/);
              const seq = seqMatch ? parseInt(seqMatch[0], 10) : 1;
              db.prepare(`
                INSERT INTO bill_of_processes (
                  id, project_id, process_name, step_sequence, assigned_machine_id, machine_id,
                  cycle_time_minutes, standard_hours, node_type, status
                ) VALUES (?, ?, ?, ?, ?, ?, 30, 0.5, 'PROCESS', 'PLANNED')
              `).run(bop_id, project_id, mchItem?.name ? `Proses ${mchItem.name}` : `Tahap ${seq}`, seq, new_machine_id, new_machine_id);
            }

            applied.push({ bop_id, new_machine_id, new_start });
          }

          if (wot_id && new_machine_id) {
            db.prepare(`
              UPDATE work_order_tickets
              SET machine_id = ?
              WHERE id = ?
            `).run(new_machine_id, wot_id);
            applied.push({ wot_id, new_machine_id });
          }
        }

        emitProductionUpdate("PLANNING_RESCHEDULED", { project_id, applied });

        res.json({
          success: true,
          message: `Applied ${applied.length} manual adjustments.`,
          applied,
          conflicts,
          warnings
        });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

planningRouter.get("/api/setup-master/machines/availability", (req, res) => {
      try {
        const { category } = req.query;
        let query = `
          SELECT 
            i.id,
            i.item_code,
            i.name,
            i.type,
            i.machine_category,
            i.capacity_per_hour,
            COALESCE(i.operational_status, 'AVAILABLE') as operational_status,
            i.serial_number,
            i.manufacturer,
            (
              SELECT json_object(
                'project_id', b.project_id,
                'project_name', p.name,
                'process_id', b.id,
                'process_name', b.process_name,
                'station_name', b.work_center_name
              )
              FROM bill_of_processes b
              JOIN projects p ON b.project_id = p.id
              WHERE (b.assigned_machine_id = i.id OR b.machine_id = i.id) AND p.status NOT IN ('FINISHED', 'CLOSED', 'CANCELLED', 'ARCHIVED')
              LIMIT 1
            ) as current_assignment
          FROM items i
          WHERE (i.type = 'MACHINE' OR i.item_type = 'MACHINE' OR i.category = 'Machinery & Equipment' OR i.category = 'MACHINE') AND i.deleted_at IS NULL
        `;
        const params: any[] = [];
        if (category) {
          query += ` AND i.machine_category = ?`;
          params.push(category);
        }
        query += ` ORDER BY i.item_code ASC`;

        const rawMachines = db.prepare(query).all(...params) as any[];
        const machines = rawMachines.map((m: any) => ({
          ...m,
          current_assignment: m.current_assignment ? JSON.parse(m.current_assignment) : null
        }));

        res.json({ ok: true, data: machines });
      } catch (err: any) {
        console.error("Error fetching machine availability:", err);
        res.status(500).json({ error: err.message });
      }
    });

planningRouter.post("/api/setup-master/processes/:processId/assign-machine", (req, res) => {
      try {
        const { processId } = req.params;
        const { machine_id, cycle_time_minutes, setup_time_minutes, teardown_time_minutes, force_bypass } = req.body;

        const process = db.prepare("SELECT * FROM bill_of_processes WHERE id = ?").get(processId) as any;
        if (!process) {
          return res.status(404).json({ error: "Process not found" });
        }

        const parentProject = db
          .prepare("SELECT id, is_master_set, master_status FROM projects WHERE id = ?")
          .get(process.project_id) as any;
        const parentMasterStatus = String(parentProject?.master_status || "").toUpperCase();
        if (Number(parentProject?.is_master_set) === 1 || parentMasterStatus === "AUTHORIZED") {
          return res.status(403).json({
            error: "Setup & Master sudah diotorisasi dan terkunci. Perubahan mesin wajib melalui Planning Change Order (PCO) oleh SPV Up.",
            require_pco: true,
          });
        }
        if (parentMasterStatus === "PENDING") {
          return res.status(403).json({
            error: "Setup & Master sedang menunggu otorisasi SPV Up (PENDING) dan tidak dapat diubah.",
          });
        }

        if (!machine_id) {
          // Unassigning machine
          db.prepare(`
            UPDATE bill_of_processes 
            SET assigned_machine_id = NULL,
                cycle_time_minutes = COALESCE(?, cycle_time_minutes)
            WHERE id = ?
          `).run(cycle_time_minutes || null, processId);
          return res.json({ ok: true, message: "Machine unassigned from process" });
        }

        const machine = db.prepare("SELECT * FROM items WHERE id = ? AND (type = 'MACHINE' OR item_type = 'MACHINE' OR category LIKE '%Machine%' OR category LIKE '%Machinery%')").get(machine_id) as any;
        if (!machine) {
          return res.status(404).json({ error: "Machine asset not found" });
        }

        // Check if machine is broken or under maintenance
        if (machine.operational_status === "BROKEN") {
          return res.status(400).json({ 
            error: `Mesin [${machine.item_code}] sedang dalam kondisi RUSAK (NDP Aktif) dan tidak dapat ditugaskan.` 
          });
        }

        // Check active assignment conflict (Section 2.1 Rule 1)
        const existingAssignment = db.prepare(`
          SELECT b.*, p.name as project_name, s.station_name 
          FROM bill_of_processes b
          JOIN projects p ON b.project_id = p.id
          LEFT JOIN stations s ON b.station_id = s.id
          WHERE (b.assigned_machine_id = ? OR b.machine_id = ?) 
            AND b.id != ? 
            AND p.status IN ('IN_PROGRESS', 'PLANNING')
          LIMIT 1
        `).get(machine_id, machine_id, processId) as any;

        const allowsMultiStation = Boolean(machine.bypass_multi_station);
        if (existingAssignment && !allowsMultiStation && !force_bypass) {
          return res.status(409).json({
            conflict: true,
            machine_id: machine.id,
            machine_code: machine.item_code,
            machine_name: machine.name,
            active_in: {
              project_id: existingAssignment.project_id,
              project_name: existingAssignment.project_name,
              station_id: existingAssignment.station_id,
              station_name: existingAssignment.station_name || "Unassigned Station",
              process_id: existingAssignment.id,
              process_name: existingAssignment.process_name,
              process_status: existingAssignment.status || "QUEUED"
            },
            options: [
              "Lepaskan dari proses lama",
              "Pilih mesin lain",
              "Bypass jika mesin bertipe multi-station"
            ],
            error: `Mesin [${machine.item_code} - ${machine.name}] sedang aktif di Project [${existingAssignment.project_name}], Station [${existingAssignment.station_name || 'N/A'}], Process [${existingAssignment.process_name}] (Status: ${existingAssignment.status || 'QUEUED'}).`
          });
        }

        // Retain provided cycle time or existing process standard
        const effectiveCt = (cycle_time_minutes !== undefined && cycle_time_minutes !== null) ? Number(cycle_time_minutes) : null;
        const effectiveSetup = (setup_time_minutes !== undefined && setup_time_minutes !== null) ? Number(setup_time_minutes) : null;
        const effectiveTeardown = (teardown_time_minutes !== undefined && teardown_time_minutes !== null) ? Number(teardown_time_minutes) : null;

        // Perform assignment - preserve existing cycle_time_minutes when effectiveCt is null
        db.prepare(`
          UPDATE bill_of_processes 
          SET assigned_machine_id = ?,
              machine_id = ?,
              cycle_time_minutes = COALESCE(?, cycle_time_minutes),
              setup_time_minutes = COALESCE(?, setup_time_minutes, 0),
              teardown_time_minutes = COALESCE(?, teardown_time_minutes, 0)
          WHERE id = ?
        `).run(machine_id, machine_id, effectiveCt, effectiveSetup, effectiveTeardown, processId);

        // Update machine status to IN_USE if not already maintenance
        if (machine.operational_status === "AVAILABLE") {
          db.prepare("UPDATE items SET operational_status = 'IN_USE' WHERE id = ?").run(machine_id);
        }

        // Insert audit log
        try {
          db.prepare(`
            INSERT INTO production_logs (id, log_type, project_id, process_id, machine_id, user_role, details)
            VALUES (?, 'MACHINE_ASSIGN', ?, ?, ?, 'SUPERVISOR', ?)
          `).run(
            crypto.randomUUID(),
            process.project_id,
            processId,
            machine_id,
            JSON.stringify({ 
              process_name: process.process_name, 
              machine_code: machine.item_code,
              cycle_time_minutes: effectiveCt 
            })
          );
        } catch (logErr) {
          console.warn("Could not insert production log for machine assignment", logErr);
        }
        
        invalidatePlanningCache();

        res.json({
          ok: true,
          message: `Mesin ${machine.item_code} berhasil di-assign ke proses ${process.process_name}.`,
          warning: existingAssignment ? "Peringatan: Mesin digunakan bersama (Bypass aktif)." : undefined,
          assigned_machine: {
            id: machine.id,
            code: machine.item_code,
            name: machine.name,
            cycle_time_minutes: effectiveCt
          }
        });
      } catch (err: any) {
        console.error("Error assigning machine:", err);
        res.status(500).json({ error: err.message });
      }
    });

planningRouter.delete("/api/setup-master/processes/:processId/unassign-machine", (req, res) => {
      try {
        const { processId } = req.params;
        const process = db.prepare("SELECT * FROM bill_of_processes WHERE id = ?").get(processId) as any;
        if (!process) return res.status(404).json({ error: "Process not found" });

        const parentProject = db
          .prepare("SELECT id, is_master_set, master_status FROM projects WHERE id = ?")
          .get(process.project_id) as any;
        const parentMasterStatus = String(parentProject?.master_status || "").toUpperCase();
        if (Number(parentProject?.is_master_set) === 1 || parentMasterStatus === "AUTHORIZED") {
          return res.status(403).json({
            error: "Setup & Master sudah diotorisasi dan terkunci. Pelepasan mesin wajib melalui Planning Change Order (PCO) oleh SPV Up.",
            require_pco: true,
          });
        }
        if (parentMasterStatus === "PENDING") {
          return res.status(403).json({
            error: "Setup & Master sedang menunggu otorisasi SPV Up (PENDING) dan tidak dapat diubah.",
          });
        }

        const machineId = process.assigned_machine_id;
        db.prepare("UPDATE bill_of_processes SET assigned_machine_id = NULL WHERE id = ?").run(processId);

        if (machineId) {
          // Check if machine still assigned to another active process
          const otherAssignment = db.prepare(`
            SELECT b.id FROM bill_of_processes b
            JOIN projects p ON b.project_id = p.id
            WHERE b.assigned_machine_id = ? AND p.status IN ('IN_PROGRESS', 'PLANNING')
          `).get(machineId);

          if (!otherAssignment) {
            db.prepare("UPDATE items SET operational_status = 'AVAILABLE' WHERE id = ? AND operational_status = 'IN_USE'").run(machineId);
          }
        }
        
        invalidatePlanningCache();

        res.json({ ok: true, message: "Machine unassigned successfully" });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

planningRouter.get(
  "/api/production/projects/:id/schedule-v2",
  requireRole(["PPIC", "PRODUCTION", "ENGINEERING", "PURCHASING", "FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const { id } = req.params;
      const existing = getLatestScheduleVersionV2(id);
      if (existing) {
        return res.json({ ok: true, schedule: existing, source: "PERSISTED" });
      }
      const simulated = runFiniteCapacitySchedulerV2({
        projectId: id,
        persistMode: "NONE",
      });
      return res.json({ ok: true, schedule: simulated, source: "ON_THE_FLY" });
    } catch (err: any) {
      res.status(400).json({ error: err.message || "Failed to load Scheduler V2" });
    }
  },
);

planningRouter.post(
  "/api/production/projects/:id/schedule-v2/simulate",
  requireRole(["PPIC", "PRODUCTION", "ENGINEERING", "PURCHASING", "FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const { id } = req.params;
      const { start_date, lot_size, shift_hours, factory_factor, persist = false } = req.body || {};
      const actor = (req as any).username || (req.headers["x-user-email"] as string) || "PPIC Planner";
      const sim = runFiniteCapacitySchedulerV2({
        projectId: id,
        startDateOverride: start_date,
        lotSizeOverride: lot_size ? Number(lot_size) : undefined,
        shiftHoursOverride: shift_hours ? Number(shift_hours) : undefined,
        factoryFactorOverride: factory_factor ? Number(factory_factor) : undefined,
        persistMode: persist ? "SIMULATED" : "NONE",
        actor,
      });
      res.json({ ok: true, schedule: sim });
    } catch (err: any) {
      res.status(err?.status || 400).json({
        error: err.message || "Failed to simulate Scheduler V2",
        code: err?.code,
        details: err?.details,
      });
    }
  },
);

planningRouter.post(
  "/api/production/projects/:id/schedule-v2/commit",
  requireRole(["PPIC", "PRODUCTION", "ENGINEERING", "FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const { id } = req.params;
      const { start_date, lot_size, shift_hours, factory_factor, expected_input_hash } = req.body || {};
      const actor = (req as any).username || (req.headers["x-user-email"] as string) || "PPIC Planner";

      if (expected_input_hash) {
        const liveHash = computeProjectPlanningInputHash(id);
        if (liveHash !== expected_input_hash) {
          return res.status(409).json({
            error: "Project BOM/BOP or open PO inputs changed since simulation. Please re-simulate before committing.",
            stale_schedule_conflict: true,
            expected_input_hash,
            current_input_hash: liveHash,
          });
        }
      }

      const committed = runFiniteCapacitySchedulerV2({
        projectId: id,
        startDateOverride: start_date,
        lotSizeOverride: lot_size ? Number(lot_size) : undefined,
        shiftHoursOverride: shift_hours ? Number(shift_hours) : undefined,
        factoryFactorOverride: factory_factor ? Number(factory_factor) : undefined,
        persistMode: "COMMITTED",
        actor,
      });

      invalidatePlanningCache();
      emitProductionUpdate("SCHEDULE_V2_COMMITTED", {
        project_id: id,
        plan_version_id: committed.plan_version_id,
        input_hash: committed.input_hash,
        planned_end_date: committed.planned_end_date,
      });

      res.json({ ok: true, schedule: committed });
    } catch (err: any) {
      res.status(err?.status || 400).json({
        error: err.message || "Failed to commit Scheduler V2",
        code: err?.code,
        details: err?.details,
      });
    }
  },
);


