import db from "../db/database.ts";
import crypto from "crypto";
import QRCode from "qrcode";
import { getActor } from "../middleware/auth.ts";
import { logAudit } from "../utils/audit.ts";
import { isValidDailyAuthKey } from "../utils/auth.ts";
import { syncProjectGanttTasks } from "../utils/ganttHelpers.ts";
import { generateSignedWotQr, verifyAndParseWotQr, signWotPayload } from "../utils/qrCrypto.ts";
import { recalculateProjectFinancialSummary } from "../services/projectHppService.ts";
import { calculateTieredOvertimePay } from "../services/hrisCalculationService.ts";
import { calculateWotCycleEstimation, computeStationManpowerBalancing } from "../utils/weeklyOperationCycle.ts";

import {
  emitProductionUpdate,
  checkPredecessorsReadyForPipelining,
  preemptiveAutoPauseConflictingSteps,
  invalidatePlanningCache,
} from "../routes/production/productionRouteHelpers.ts";
import { syncProjectPlannedWavesWithMasterDates } from "../routes/purchasing/procurementPlanRoutes.ts";
import { evaluateProjectScmSupplyGate } from "../routes/production/cuttingRoutes.ts";
import {
  ensureCanonicalWotsAndExecutions,
  syncBopDependencyEdges,
} from "./production/wipTransferService.ts";
import {
  assertProjectReadyForMasterLock,
  assertProjectReadyForUnlockMaster,
  assertProjectReadyForShopFloorStart,
} from "../services/isa95GateService.ts";


// ============================================================================
// MASTER SETUP LOCK, AUTHORIZATION GATE & PCO (PLANNING CHANGE ORDER) SCHEMA
// ============================================================================
export function ensureMasterPlanningPcoSchema() {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS planning_change_orders (
        id TEXT PRIMARY KEY,
        pco_number TEXT NOT NULL UNIQUE,
        project_id TEXT NOT NULL,
        revision_number INTEGER NOT NULL,
        category TEXT NOT NULL,
        reason TEXT NOT NULL,
        requested_by TEXT,
        authorized_by TEXT NOT NULL,
        authorized_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        previous_snapshot_json TEXT,
        new_snapshot_json TEXT,
        changes_diff_json TEXT,
        impact_summary_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_pco_project_id ON planning_change_orders(project_id)`);

    const projectCols = new Set(
      (db.prepare(`PRAGMA table_info(projects)`).all() as any[]).map((c) => String(c.name))
    );
    const projectColDefs: Array<[string, string]> = [
      ["master_status", "TEXT DEFAULT 'DRAFT'"],
      ["master_revision", "INTEGER DEFAULT 0"],
      ["master_submitted_by", "TEXT"],
      ["master_submitted_at", "DATETIME"],
      ["master_authorized_by", "TEXT"],
      ["master_authorized_at", "DATETIME"],
      ["master_locked_by", "TEXT"],
      ["master_revision_note", "TEXT"],
      ["last_pco_number", "TEXT"],
      ["last_pco_at", "DATETIME"],
    ];
    for (const [col, def] of projectColDefs) {
      if (!projectCols.has(col)) {
        try {
          db.exec(`ALTER TABLE projects ADD COLUMN ${col} ${def}`);
        } catch (alterErr) {
          console.warn(`[PCO Schema] Could not add projects.${col}:`, alterErr);
        }
      }
    }

    const procPlanCols = new Set(
      (db.prepare(`PRAGMA table_info(procurement_plans)`).all() as any[]).map((c) => String(c.name))
    );
    if (procPlanCols.size > 0 && !procPlanCols.has("master_pco_drift_note")) {
      try {
        db.exec(`ALTER TABLE procurement_plans ADD COLUMN master_pco_drift_note TEXT`);
      } catch (alterErr) {
        console.warn(`[PCO Schema] Could not add procurement_plans.master_pco_drift_note:`, alterErr);
      }
    }

    // Idempotent backfill for already-committed projects so existing production projects are cleanly locked at Rev 1
    db.prepare(`
      UPDATE projects
      SET master_status = 'AUTHORIZED',
          master_revision = CASE WHEN COALESCE(master_revision, 0) < 1 THEN 1 ELSE master_revision END,
          master_authorized_at = COALESCE(master_authorized_at, master_set_at, committed_at, CURRENT_TIMESTAMP)
      WHERE COALESCE(is_master_set, 0) = 1
        AND (master_status IS NULL OR master_status = '' OR master_status = 'DRAFT')
    `).run();
  } catch (err) {
    console.error("[PCO Schema] Initialization warning:", err);
  }
}

ensureMasterPlanningPcoSchema();

export function isSpvUpUser(req: any): boolean {
  const userRole = String(req?.userRole || "").toUpperCase();
  const userLevel = String(req?.userLevel || "").toUpperCase();
  return (
    ["FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR", "GOD_MODE"].includes(userRole) ||
    ["SUPERVISOR", "SPV", "MANAGER", "HEAD", "DIRECTOR", "VP", "EXECUTIVE"].includes(userLevel) ||
    userRole.includes("MANAGER") ||
    userRole.includes("SUPERVISOR") ||
    userRole.includes("HEAD")
  );
}

export function verifyDailyPinForRequest(req: any, pin: string): boolean {
  const cleanPin = String(pin || "").trim();
  if (!cleanPin) return false;
  const candidates = [
    req?.headers?.["x-user-email"],
    req?.headers?.["x-user-id"],
    req?.headers?.["x-username"],
    req?.userEmail,
    req?.username,
    req?.user?.email,
    req?.user?.username,
    getActor(req),
  ]
    .map((v) => String(v || "").trim())
    .filter(Boolean);

  for (const id of new Set(candidates)) {
    if (isValidDailyAuthKey(id, cleanPin)) return true;
  }
  return false;
}

export function getEffectiveMasterStatus(project: any): "DRAFT" | "PENDING" | "REVISION" | "AUTHORIZED" {
  const raw = String(project?.master_status || "").toUpperCase();
  if (Number(project?.is_master_set) === 1 || raw === "AUTHORIZED") return "AUTHORIZED";
  if (raw === "PENDING") return "PENDING";
  if (raw === "REVISION") return "REVISION";
  return "DRAFT";
}

export function safeParseJsonArray(val: any): any[] {
  if (Array.isArray(val)) return val;
  if (typeof val === "string" && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function captureMasterSetupSnapshot(projectId: string) {
  const proj = db.prepare(`
    SELECT id, spk_number, name, qty, start_date, planned_completion_date, planned_total_hours,
           lot_size, shift_hours, factory_factor, master_revision, master_status, is_master_set
    FROM projects WHERE id = ?
  `).get(projectId) as any;

  const steps = db.prepare(`
    SELECT id, step_sequence, process_name, station_id, assigned_machine_id, assigned_machine_ids_json,
           machine_efficiency_multiplier, cycle_time_minutes, manpower_count, transfer_mode, qc_parameters_json
    FROM bill_of_processes
    WHERE project_id = ? AND (node_type IS NULL OR UPPER(node_type) NOT IN ('START', 'END'))
    ORDER BY step_sequence ASC, id ASC
  `).all(projectId) as any[];

  const machineIds = new Set<string>();
  for (const s of steps) {
    const arr = safeParseJsonArray(s.assigned_machine_ids_json).map(String).filter(Boolean);
    if (arr.length > 0) arr.forEach((m) => machineIds.add(m));
    else if (s.assigned_machine_id) machineIds.add(String(s.assigned_machine_id));
  }

  const machineLabelMap: Record<string, string> = {};
  if (machineIds.size > 0) {
    const idsArr = Array.from(machineIds);
    const placeholders = idsArr.map(() => "?").join(",");
    const rows = db
      .prepare(`SELECT id, item_code, name FROM items WHERE id IN (${placeholders})`)
      .all(...idsArr) as any[];
    for (const r of rows) {
      machineLabelMap[r.id] = r.item_code ? `${r.item_code}` : r.name || r.id;
    }
  }

  return {
    global: {
      start_date: proj?.start_date ? String(proj.start_date).slice(0, 10) : "",
      planned_completion_date: proj?.planned_completion_date
        ? String(proj.planned_completion_date).slice(0, 10)
        : "",
      lot_size: Number(proj?.lot_size || 10),
      shift_hours: Number(proj?.shift_hours || 8),
      factory_factor: Number(proj?.factory_factor || 85),
    },
    processes: steps.map((s) => {
      const mIds = safeParseJsonArray(s.assigned_machine_ids_json).map(String).filter(Boolean);
      const resolvedIds = mIds.length > 0 ? mIds : s.assigned_machine_id ? [String(s.assigned_machine_id)] : [];
      const sortedIds = [...resolvedIds].sort();
      return {
        id: s.id,
        step_sequence: Number(s.step_sequence || 0),
        process_name: s.process_name || s.id,
        station_id: s.station_id || "UNASSIGNED",
        assigned_machine_ids: sortedIds,
        assigned_machine_labels: sortedIds.map((m) => machineLabelMap[m] || m),
        machine_efficiency_multiplier: Number(Number(s.machine_efficiency_multiplier || 1.0).toFixed(2)),
        cycle_time_minutes: Number(Number(s.cycle_time_minutes || 0).toFixed(2)),
        manpower_count: Number(s.manpower_count || 1),
        transfer_mode: s.transfer_mode || "INTER_STATION",
      };
    }),
  };
}

export interface MasterDiffEntry {
  field: string;
  label: string;
  scope: "GLOBAL" | "PROCESS";
  process_id?: string;
  process_name?: string;
  before: string;
  after: string;
}

export function computeMasterSetupDiff(
  prev: ReturnType<typeof captureMasterSetupSnapshot>,
  next: ReturnType<typeof captureMasterSetupSnapshot>
): MasterDiffEntry[] {
  const diffs: MasterDiffEntry[] = [];
  const globalMeta: Array<{ key: keyof typeof prev.global; label: string; suffix?: string }> = [
    { key: "start_date", label: "Production Start Date" },
    { key: "planned_completion_date", label: "Planned Completion Date" },
    { key: "lot_size", label: "WOT Sub-Lot Size", suffix: " pcs/WOT" },
    { key: "shift_hours", label: "Daily Shift Hours", suffix: " h/day" },
    { key: "factory_factor", label: "Factory Factor", suffix: "%" },
  ];

  for (const gm of globalMeta) {
    const bVal = prev.global[gm.key];
    const aVal = next.global[gm.key];
    if (String(bVal ?? "") !== String(aVal ?? "")) {
      diffs.push({
        field: gm.key,
        label: gm.label,
        scope: "GLOBAL",
        before: `${bVal || "-"}${bVal !== "" && gm.suffix ? gm.suffix : ""}`,
        after: `${aVal || "-"}${aVal !== "" && gm.suffix ? gm.suffix : ""}`,
      });
    }
  }

  const prevMap = new Map(prev.processes.map((p) => [p.id, p]));
  for (const np of next.processes) {
    const pp = prevMap.get(np.id);
    if (!pp) continue;
    const stepTag = `#${String(np.step_sequence).padStart(2, "0")} ${np.process_name}`;

    if (pp.assigned_machine_ids.join(",") !== np.assigned_machine_ids.join(",")) {
      diffs.push({
        field: "assigned_machine_ids",
        label: `${stepTag} — Assigned Machine(s)`,
        scope: "PROCESS",
        process_id: np.id,
        process_name: np.process_name,
        before: pp.assigned_machine_labels.length > 0 ? pp.assigned_machine_labels.join(", ") : "General WS",
        after: np.assigned_machine_labels.length > 0 ? np.assigned_machine_labels.join(", ") : "General WS",
      });
    }

    if (Number(pp.machine_efficiency_multiplier) !== Number(np.machine_efficiency_multiplier)) {
      diffs.push({
        field: "machine_efficiency_multiplier",
        label: `${stepTag} — Speed Factor`,
        scope: "PROCESS",
        process_id: np.id,
        process_name: np.process_name,
        before: `${Number(pp.machine_efficiency_multiplier).toFixed(2)}x`,
        after: `${Number(np.machine_efficiency_multiplier).toFixed(2)}x`,
      });
    }

    if (Number(pp.cycle_time_minutes) !== Number(np.cycle_time_minutes)) {
      diffs.push({
        field: "cycle_time_minutes",
        label: `${stepTag} — Cycle Time`,
        scope: "PROCESS",
        process_id: np.id,
        process_name: np.process_name,
        before: `${pp.cycle_time_minutes} min`,
        after: `${np.cycle_time_minutes} min`,
      });
    }

    if (String(pp.transfer_mode || "") !== String(np.transfer_mode || "")) {
      diffs.push({
        field: "transfer_mode",
        label: `${stepTag} — Handover Mode`,
        scope: "PROCESS",
        process_id: np.id,
        process_name: np.process_name,
        before: pp.transfer_mode === "INTRA_STATION" ? "1-Pc Flow" : "1-WOT Gate",
        after: np.transfer_mode === "INTRA_STATION" ? "1-Pc Flow" : "1-WOT Gate",
      });
    }
  }

  return diffs;
}

export function persistProcessConfigsInTx(
  projectId: string,
  projectQty: number,
  effectiveFf: number,
  processConfigs: any[]
) {
  if (!Array.isArray(processConfigs) || processConfigs.length === 0) return;
  const updateStepStmt = db.prepare(`
    UPDATE bill_of_processes
    SET station_id = COALESCE(?, station_id),
        assigned_machine_id = ?,
        assigned_machine_ids_json = ?,
        machine_id = ?,
        machine_efficiency_multiplier = COALESCE(?, machine_efficiency_multiplier, 1.0),
        eligible_operators_json = COALESCE(?, eligible_operators_json, '[]'),
        cycle_time_minutes = COALESCE(?, cycle_time_minutes),
        manpower_count = COALESCE(?, manpower_count),
        standard_hours = COALESCE(?, standard_hours),
        transfer_mode = COALESCE(?, transfer_mode),
        qc_parameters_json = COALESCE(?, qc_parameters_json)
    WHERE id = ? AND project_id = ?
  `);

  for (const cfg of processConfigs) {
    if (!cfg?.id) continue;
    const qcParamsArr = Array.isArray(cfg.qc_parameters) ? cfg.qc_parameters : null;
    const qcSumCt =
      qcParamsArr && qcParamsArr.length > 0
        ? qcParamsArr.reduce(
            (acc: number, p: any) => acc + Math.max(0.5, Number(p?.cycle_time_minutes) || 5),
            0
          )
        : null;
    const ct = qcSumCt !== null ? Number(qcSumCt.toFixed(1)) : Number(cfg.cycle_time_minutes) || 15;
    const assignedIds: string[] = Array.isArray(cfg.assigned_machine_ids)
      ? cfg.assigned_machine_ids.filter(Boolean).map(String)
      : cfg.assigned_machine_id
      ? [String(cfg.assigned_machine_id)]
      : [];
    const machineCount = assignedIds.length;
    const speedFactor =
      machineCount > 1
        ? Math.max(1.0, Number(cfg.machine_efficiency_multiplier) || 1.5)
        : 1.0;
    const compoundDivisor =
      machineCount > 1 ? Math.pow(speedFactor, machineCount - 1) : 1.0;
    const effectiveCt = ct / (compoundDivisor * (effectiveFf / 100));
    const stdHrs = Number(((effectiveCt * (Number(projectQty) || 1)) / 60).toFixed(2));
    const eligOpsJson = Array.isArray(cfg.eligible_operators)
      ? JSON.stringify(cfg.eligible_operators)
      : typeof cfg.eligible_operators_json === "string"
      ? cfg.eligible_operators_json
      : "[]";
    const primaryMachineId = assignedIds[0] || null;
    const qcParamsJsonStr = qcParamsArr ? JSON.stringify(qcParamsArr) : null;
    updateStepStmt.run(
      cfg.station_id || null,
      primaryMachineId,
      JSON.stringify(assignedIds),
      primaryMachineId,
      speedFactor,
      eligOpsJson,
      ct,
      Math.max(1, machineCount || Number(cfg.manpower_count) || 1),
      stdHrs,
      cfg.transfer_mode || null,
      qcParamsJsonStr,
      cfg.id,
      projectId
    );
  }
}

export function reserveBomAndCreateShortagePrInTx(
  project: any,
  projectId: string,
  effectiveStartDate: string,
  actor: string
) {
  let reservedItemsCount = 0;
  let shortageItemsCount = 0;
  let autoGeneratedPrNumber: string | null = null;
  let autoGeneratedPrId: string | null = null;

  const reservedItemsDetail: Array<{
    item_name: string;
    required_qty: number;
    reserved_qty: number;
    shortage_qty: number;
    uom: string;
  }> = [];
  const autoPrsCreatedDetail: Array<{
    pr_id: string;
    item_name: string;
    deficit_qty: number;
    uom: string;
  }> = [];

  const bomItems = db.prepare(`
    SELECT b.id as bom_id, b.item_id, b.required_qty, b.dimension, b.spec,
           i.item_code, i.name as item_name, i.uom, i.unit_price
    FROM boms b
    JOIN items i ON b.item_id = i.id
    WHERE b.project_id = ?
  `).all(projectId) as any[];

  const shortageToProcure: Array<{
    item_id: string;
    item_code: string;
    item_name: string;
    dimension: string | null;
    spec: string | null;
    qty: number;
  }> = [];

  for (const bom of bomItems) {
    const reqQty = Math.max(0, Number(bom.required_qty) || 0);
    if (reqQty <= 0) continue;

    const existingRes = db.prepare(`
      SELECT COALESCE(SUM(qty), 0) as total
      FROM inventory_reservations
      WHERE project_id = ? AND item_id = ? AND status IN ('ACTIVE', 'CONSUMED')
    `).get(projectId, bom.item_id) as any;
    const alreadyReserved = Number(existingRes?.total || 0);

    const neededToReserve = Math.max(0, reqQty - alreadyReserved);
    let newlyReserved = 0;

    if (neededToReserve > 0) {
      const invRow = db.prepare(`
        SELECT COALESCE(free_stock, available_qty, 0) as free_stock
        FROM inventory WHERE item_id = ?
      `).get(bom.item_id) as any;
      const availFree = Math.max(0, Number(invRow?.free_stock || 0));

      if (availFree > 0) {
        newlyReserved = Math.min(availFree, neededToReserve);
        db.prepare(`
          UPDATE inventory
          SET free_stock = MAX(0, COALESCE(free_stock, 0) - ?),
              available_qty = MAX(0, COALESCE(available_qty, 0) - ?),
              allocated_stock = COALESCE(allocated_stock, 0) + ?,
              reserved_qty = COALESCE(reserved_qty, 0) + ?
          WHERE item_id = ?
        `).run(newlyReserved, newlyReserved, newlyReserved, newlyReserved, bom.item_id);

        db.prepare(`
          INSERT INTO inventory_reservations (id, item_id, project_id, spk_id, qty, status)
          VALUES (?, ?, ?, ?, ?, 'ACTIVE')
        `).run(
          `RES-PLAN-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
          bom.item_id,
          projectId,
          project.spk_number || projectId,
          newlyReserved
        );

        db.prepare(`
          INSERT INTO stock_movements (id, item_id, project_id, type, qty, recorded_by, reference_id)
          VALUES (?, ?, ?, 'ALLOCATION', ?, ?, ?)
        `).run(
          `MOV-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          bom.item_id,
          projectId,
          newlyReserved,
          actor,
          `COMMIT_PLAN_${projectId}`
        );
        reservedItemsCount += 1;
      }
    } else {
      reservedItemsCount += 1;
    }

    const existingPrRow = db.prepare(`
      SELECT COALESCE(SUM(pri.qty), 0) as total
      FROM pr_items pri
      JOIN purchase_requests pr ON pri.pr_id = pr.id
      WHERE pr.project_id = ? AND pri.item_id = ? AND pr.status NOT IN ('CANCELLED', 'REJECTED')
    `).get(projectId, bom.item_id) as any;
    const alreadyInPr = Number(existingPrRow?.total || 0);

    const netDeficit = Math.max(0, reqQty - (alreadyReserved + newlyReserved + alreadyInPr));
    reservedItemsDetail.push({
      item_name: bom.item_name || bom.item_code || "Material",
      required_qty: reqQty,
      reserved_qty: alreadyReserved + newlyReserved,
      shortage_qty: netDeficit,
      uom: bom.uom || "PCS",
    });
    if (netDeficit > 0) {
      shortageToProcure.push({
        item_id: bom.item_id,
        item_code: bom.item_code,
        item_name: bom.item_name,
        dimension: bom.dimension || null,
        spec: bom.spec || null,
        qty: netDeficit,
      });
    }
  }

  if (shortageToProcure.length > 0) {
    shortageItemsCount = shortageToProcure.length;
    const prCountRow = db.prepare("SELECT COUNT(*) as count FROM purchase_requests").get() as any;
    const prSeq = String((prCountRow?.count || 0) + 1).padStart(4, "0");
    autoGeneratedPrNumber = `PR-${new Date().getFullYear()}-${prSeq}-${Math.floor(10 + Math.random() * 89)}`;
    autoGeneratedPrId = crypto.randomUUID();
    const prNotes = `Auto-synced BOM Shortage on Production Plan Authorization for [${project.spk_number || projectId}] ${project.name} (${shortageToProcure.length} item deficit)`;

    db.prepare(`
      INSERT INTO purchase_requests (
        id, pr_number, project_id, spk_id, request_date, status, requested_by, notes, remarks, urgency, category
      ) VALUES (?, ?, ?, ?, CURRENT_DATE, 'PENDING', ?, ?, ?, ?, 'BOM_SHORTAGE')
    `).run(
      autoGeneratedPrId,
      autoGeneratedPrNumber,
      projectId,
      project.spk_number || projectId,
      actor,
      prNotes,
      prNotes,
      project.urgency === "CRITICAL" || project.urgency === "HIGH" ? "CRITICAL" : "URGENT"
    );

    const insertPrItemStmt = db.prepare(`
      INSERT INTO pr_items (id, pr_id, item_id, dimension, spec, qty, expected_delivery_date)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const sh of shortageToProcure) {
      insertPrItemStmt.run(
        crypto.randomUUID(),
        autoGeneratedPrId,
        sh.item_id,
        sh.dimension,
        sh.spec || `BOM Shortage for ${project.name}`,
        sh.qty,
        effectiveStartDate
      );
      autoPrsCreatedDetail.push({
        pr_id: autoGeneratedPrNumber || autoGeneratedPrId,
        item_name: sh.item_name || sh.item_code,
        deficit_qty: sh.qty,
        uom: "PCS",
      });
    }
  }

  return {
    reservedItemsCount,
    shortageItemsCount,
    autoGeneratedPrNumber,
    autoGeneratedPrId,
    reservedItemsDetail,
    autoPrsCreatedDetail,
  };
}

export async function syncWotsWithProtection(project: any, projectId: string, effectiveLotSize: number) {
  const targetQty = Math.max(1, Number(project.qty) || 10);
  const spkClean = (project.spk_number || project.id).replace(/[^a-zA-Z0-9-]/g, "");

  const firstStep = db.prepare(`
    SELECT * FROM bill_of_processes
    WHERE project_id = ? AND (node_type IS NULL OR UPPER(node_type) NOT IN ('PRODUCT', 'START', 'END'))
    ORDER BY step_sequence ASC LIMIT 1
  `).get(projectId) as any;

  const existingWots = db.prepare(`
    SELECT * FROM work_order_tickets WHERE project_id = ? ORDER BY created_at ASC
  `).all(projectId) as any[];

  const protectedWots = existingWots.filter((w: any) => {
    const st = String(w.status || "").toUpperCase();
    return st === "IN_PROGRESS" || st === "COMPLETED";
  });
  const unstartedWots = existingWots.filter((w: any) => {
    const st = String(w.status || "").toUpperCase();
    return st !== "IN_PROGRESS" && st !== "COMPLETED";
  });

  const protectedQty = protectedWots.reduce((sum: number, w: any) => sum + Math.max(0, Number(w.qty || 0)), 0);
  const remainingQty = Math.max(0, targetQty - protectedQty);

  const firstProjectStation = db.prepare(`
    SELECT id, station_code FROM project_stations
    WHERE project_id = ? OR project_id = (SELECT spk_number FROM projects WHERE id = ?)
    ORDER BY station_sequence ASC, station_code ASC LIMIT 1
  `).get(projectId, projectId) as any;
  const defaultFirstStationId = firstStep?.station_id || firstProjectStation?.id || null;

  // Always preserve protected WOTs; delete ONLY unstarted (PENDING/QUEUED) WOTs before regenerating remaining qty
  db.prepare(`
    DELETE FROM work_order_tickets
    WHERE project_id = ?
      AND UPPER(COALESCE(status, 'PENDING')) NOT IN ('IN_PROGRESS', 'COMPLETED')
  `).run(projectId);

  let maxProtectedSeq = 0;
  for (const pw of protectedWots) {
    const m = String(pw.wot_number || "").match(/-(\d+)$/);
    if (m) {
      const seqNum = parseInt(m[1], 10);
      if (!isNaN(seqNum) && seqNum > maxProtectedSeq) maxProtectedSeq = seqNum;
    }
  }

  const newlyGeneratedWots: any[] = [];
  if (remainingQty > 0) {
    const numNewLots = Math.max(1, Math.ceil(remainingQty / effectiveLotSize));
    for (let i = 0; i < numNewLots; i++) {
      const isLast = i === numNewLots - 1;
      const wotQty = isLast ? remainingQty - i * effectiveLotSize : effectiveLotSize;
      if (wotQty <= 0) continue;
      const seqNum = maxProtectedSeq + i + 1;
      const seqStr = String(seqNum).padStart(3, "0");
      const wotNumber = `WOT-${spkClean}-${seqStr}`;
      const wotId = `wot_${projectId}_${seqStr}_${Date.now().toString(36)}_${i}`;

      const qrInfo = await generateSignedWotQr({
        id: wotId,
        wot_number: wotNumber,
        project_id: projectId,
        bop_id: firstStep?.id || "BOP-START",
        station_id: defaultFirstStationId || "UNASSIGNED",
        machine_id: firstStep?.assigned_machine_id || undefined,
        qty: wotQty,
      });

      const isTail = isLast && wotQty < effectiveLotSize ? 1 : 0;

      db.prepare(`
        INSERT INTO work_order_tickets (
          id, wot_number, lot_number, project_id, bop_id, current_bop_id, station_id, machine_id,
          qty, is_tail, lot_group_index, good_units, reject_units, rework_units, status, qr_code_string, qr_signature, qr_code_data_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 'PENDING', ?, ?, ?)
      `).run(
        wotId,
        wotNumber,
        wotNumber,
        projectId,
        firstStep?.id || null,
        null,
        defaultFirstStationId,
        firstStep?.assigned_machine_id || null,
        wotQty,
        isTail,
        i,
        qrInfo.qrString,
        qrInfo.signature,
        qrInfo.qrDataUrl
      );

      newlyGeneratedWots.push({
        id: wotId,
        wot_number: wotNumber,
        lot_number: wotNumber,
        project_id: projectId,
        bop_id: firstStep?.id || null,
        process_name: firstStep?.process_name || "Initial Process",
        station_id: defaultFirstStationId,
        machine_id: firstStep?.assigned_machine_id || null,
        qty: wotQty,
        is_tail: isTail === 1,
        target_qty: wotQty,
        status: "PENDING",
        qr_code_string: qrInfo.qrString,
        qr_code_data_url: qrInfo.qrDataUrl,
      });
    }
  }

  try {
    ensureCanonicalWotsAndExecutions(projectId, db);
    syncBopDependencyEdges(projectId, db);
  } catch (e) {
    console.warn("Non-fatal canonical WOT sync warning:", e);
  }

  return {
    wots: [...protectedWots, ...newlyGeneratedWots],
    protected_wots_count: protectedWots.length,
    replaced_unstarted_wots_count: unstartedWots.length,
    regenerated_wots_count: newlyGeneratedWots.length,
    protected_qty: protectedQty,
    remaining_qty: remainingQty,
  };
}

export function syncProcurementWavesAndFlagDrift(
  projectId: string,
  actor: string,
  options?: { pcoNumber?: string | null; pcoReason?: string | null; scheduleChanged?: boolean }
) {
  const procurementWaveSync = syncProjectPlannedWavesWithMasterDates(projectId, actor);
  let procurementDriftAlert: {
    has_drift: boolean;
    plan_id: string | null;
    plan_code: string | null;
    locked_waves_count: number;
    synced_planned_waves_count: number;
    message: string;
  } | null = null;

  try {
    const activePlan = db.prepare(`
      SELECT id, plan_code, status
      FROM procurement_plans
      WHERE project_id = ? AND status NOT IN ('CANCELLED', 'ARCHIVED')
      ORDER BY created_at DESC LIMIT 1
    `).get(projectId) as any;

    if (activePlan) {
      const waves = db.prepare(`
        SELECT id, wave_number, status
        FROM procurement_waves
        WHERE plan_id = ?
      `).all(activePlan.id) as any[];

      const lockedWaves = waves.filter((w) => {
        const st = String(w.status || "").toUpperCase();
        return st !== "PLANNED" && st !== "CANCELLED";
      });
      const syncedPlannedCount = Number((procurementWaveSync as any)?.synced_waves_count || (procurementWaveSync as any)?.synced_waves || 0);

      if (options?.scheduleChanged && lockedWaves.length > 0) {
        const driftMsg = `PCO ${options.pcoNumber || ""} mengubah jadwal/lot Master Plan (${options.pcoReason || "Schedule revision"}). ${lockedWaves.length} Procurement Wave sudah berjalan (${lockedWaves.map((w) => `W${w.wave_number}:${w.status}`).join(", ")}) perlu review jadwal kedatangan oleh Purchasing.`;
        db.prepare(`
          UPDATE procurement_plans
          SET master_pco_drift_note = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(driftMsg, activePlan.id);

        procurementDriftAlert = {
          has_drift: true,
          plan_id: activePlan.id,
          plan_code: activePlan.plan_code,
          locked_waves_count: lockedWaves.length,
          synced_planned_waves_count: syncedPlannedCount,
          message: driftMsg,
        };
      } else if (syncedPlannedCount > 0) {
        procurementDriftAlert = {
          has_drift: false,
          plan_id: activePlan.id,
          plan_code: activePlan.plan_code,
          locked_waves_count: lockedWaves.length,
          synced_planned_waves_count: syncedPlannedCount,
          message: `${syncedPlannedCount} PLANNED procurement wave(s) pada ${activePlan.plan_code} otomatis disinkronkan ke jadwal Master Plan terbaru.`,
        };
      }
    }
  } catch (driftErr) {
    console.warn("[PCO Procurement Drift Check] Warning:", driftErr);
  }

  return { procurementWaveSync, procurementDriftAlert };
}

