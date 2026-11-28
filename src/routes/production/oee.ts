import { Router } from "express";
import db from "../../db/database.ts";
import { syncCollectionToFirestore, deleteDocFromFirestore } from "../../db/firebaseSync.ts";
import crypto from "crypto";
import QRCode from "qrcode";
import { requireRole, getActor } from "../../middleware/auth.ts";
import { logAudit } from "../../utils/audit.ts";
import { isValidDailyAuthKey } from "../../utils/auth.ts";
import { syncProjectGanttTasks } from "../../utils/ganttUtils.ts";
import { generateSignedWotQr, verifyAndParseWotQr, signWotPayload } from "../../utils/qrCrypto.ts";
import { recalculateProjectFinancialSummary } from "../../services/projectHppService.ts";
import { calculateTieredOvertimePay } from "../../lib/hrisEngine.ts";
import { calculateWotCycleEstimation, computeStationManpowerBalancing } from "../../utils/wotCycle.ts";

import {
  emitProductionUpdate,
  checkPredecessorsReadyForPipelining,
  preemptiveAutoPauseConflictingSteps,
  invalidatePlanningCache,
} from "./utils.ts";
import { syncProjectPlannedWavesWithMasterDates } from "../purchasing/procurementPlanRoutes.ts";
import { evaluateProjectScmSupplyGate } from "./cutting.ts";
import {
  assertProjectReadyForMasterLock,
  assertProjectReadyForUnlockMaster,
  assertProjectReadyForShopFloorStart,
} from "../../services/isa95GateService.ts";

export const oeeRouter = Router();

// ============================================================================
// MASTER SETUP LOCK, AUTHORIZATION GATE & PCO (PLANNING CHANGE ORDER) SCHEMA
// ============================================================================
function ensureMasterPlanningPcoSchema() {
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

function isSpvUpUser(req: any): boolean {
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

function verifyDailyPinForRequest(req: any, pin: string): boolean {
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

function getEffectiveMasterStatus(project: any): "DRAFT" | "PENDING" | "REVISION" | "AUTHORIZED" {
  const raw = String(project?.master_status || "").toUpperCase();
  if (Number(project?.is_master_set) === 1 || raw === "AUTHORIZED") return "AUTHORIZED";
  if (raw === "PENDING") return "PENDING";
  if (raw === "REVISION") return "REVISION";
  return "DRAFT";
}

function safeParseJsonArray(val: any): any[] {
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

function captureMasterSetupSnapshot(projectId: string) {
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

interface MasterDiffEntry {
  field: string;
  label: string;
  scope: "GLOBAL" | "PROCESS";
  process_id?: string;
  process_name?: string;
  before: string;
  after: string;
}

function computeMasterSetupDiff(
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

function persistProcessConfigsInTx(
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

function reserveBomAndCreateShortagePrInTx(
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

async function syncWotsWithProtection(project: any, projectId: string, effectiveLotSize: number) {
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

      db.prepare(`
        INSERT INTO work_order_tickets (
          id, wot_number, lot_number, project_id, bop_id, current_bop_id, station_id, machine_id,
          qty, good_units, reject_units, rework_units, status, qr_code_string, qr_signature, qr_code_data_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 'PENDING', ?, ?, ?)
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
        target_qty: wotQty,
        status: "PENDING",
        qr_code_string: qrInfo.qrString,
        qr_code_data_url: qrInfo.qrDataUrl,
      });
    }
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

function syncProcurementWavesAndFlagDrift(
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


oeeRouter.get(
      "/api/production/analytics",
      requireRole(["PPIC", "PRODUCTION", "ENGINEERING"]),
      (req, res) => {
        try {
          // 1. Vendor Reliability (Lead Time Analysis)
          const vendorReliability = db
            .prepare(
              `
        SELECT 
          po.supplier_name,
          AVG(julianday(g.received_date) - julianday(po.created_at)) as avg_lead_time,
          COUNT(g.id) as total_deliveries
        FROM purchase_orders po 
        JOIN grns g ON po.id = g.po_id
        WHERE po.archived_at IS NULL AND po.status IN ('RECEIVED', 'PARTIAL')
        GROUP BY po.supplier_name
      `,
            )
            .all() as any[];

          // 2. Consumption Habits (BOM vs Actual)
          const consumptionHabits = db
            .prepare(
              `
        SELECT 
          p.name as project_name,
          SUM(b.required_qty * COALESCE(p.qty, 1)) as total_required,
          SUM(COALESCE(bic.qty_consumed, 0)) as total_consumed
        FROM projects p
        JOIN boms b ON p.id = b.project_id
        LEFT JOIN bom_item_consumption bic ON b.id = bic.bom_id
        WHERE p.status NOT IN ('FINISHED', 'CLOSED', 'CANCELLED')
        GROUP BY p.id
      `,
            )
            .all() as any[];

          // 3. Current Active Personnel
          const activePersonnel = db
            .prepare(
              `
        SELECT COUNT(DISTINCT lre.operator_name) as count
        FROM lot_routing_executions lre
        WHERE lre.status IN ('RUNNING', 'IN_PROGRESS') AND lre.operator_name IS NOT NULL AND lre.operator_name != ''
      `,
            )
            .get() as any;

          

          res.json({ vendorReliability, consumptionHabits, activePersonnel: activePersonnel?.count || 0 });
        } catch (error) {
          console.error(error);
          res
            .status(500)
            .json({ error: "Failed to fetch production insights" });
        }
      },
    );

oeeRouter.get("/api/work-centers", (req, res) => {
      try {
        const wcs = db.prepare("SELECT * FROM work_centers").all();
        res.json(wcs);
      } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Failed to fetch work centers" });
      }
    });

oeeRouter.post("/api/work-centers", (req, res) => {
      try {
        const {
          id,
          name,
          manpower_count,
          hours_per_day,
          days_per_week,
          efficiency_index,
          status,
        } = req.body;
        const capacity_per_week =
          manpower_count * hours_per_day * days_per_week;
        db.prepare(
          `
        INSERT INTO work_centers (id, name, manpower_count, hours_per_day, days_per_week, capacity_per_week, efficiency_index, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          manpower_count = excluded.manpower_count,
          hours_per_day = excluded.hours_per_day,
          days_per_week = excluded.days_per_week,
          capacity_per_week = excluded.capacity_per_week,
          efficiency_index = excluded.efficiency_index,
          status = excluded.status
      `,
        ).run(
          id,
          name,
          manpower_count,
          hours_per_day,
          days_per_week,
          capacity_per_week,
          efficiency_index || 1.0,
          status || "ACTIVE",
        );
        res.json({ success: true });
      } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Failed to update work center" });
      }
    });

oeeRouter.post(
      "/api/work-centers/bulk",
      requireRole(["FC", "PPIC", "PRODUCTION", "ENGINEERING"]),
      (req, res) => {
        const userRole = (req as any).userRole;
        const userLevel = (req as any).userLevel;
        if (userRole !== "FC" && userRole !== "PPIC" && userLevel !== "MANAGER") {
          return res
            .status(403)
            .json({
              error:
                "Access denied. Only FC, PPIC, or production/engineering managers can configure work centers.",
            });
        }
        try {
          const { centers } = req.body;
          const stmt = db.prepare(`
        INSERT INTO work_centers (id, name, manpower_count, hours_per_day, days_per_week, capacity_per_week, efficiency_index, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          manpower_count = excluded.manpower_count,
          hours_per_day = excluded.hours_per_day,
          days_per_week = excluded.days_per_week,
          capacity_per_week = excluded.capacity_per_week,
          efficiency_index = excluded.efficiency_index,
          status = excluded.status
      `);

          const transaction = db.transaction(() => {
            for (const wc of centers) {
              const capacity =
                wc.manpower_count * wc.hours_per_day * wc.days_per_week;
              stmt.run(
                wc.id,
                wc.name,
                wc.manpower_count,
                wc.hours_per_day,
                wc.days_per_week,
                capacity,
                wc.efficiency_index || 1.0,
                wc.status || "ACTIVE",
              );
            }
          });
          transaction();
          res.json({ success: true });
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to bulk update work centers" });
        }
      },
    );

oeeRouter.delete("/api/work-centers/:id", (req, res) => {
      try {
        const tasksCountRow = db
          .prepare(
            "SELECT COUNT(*) as count FROM project_tasks WHERE work_center_id = ?",
          )
          .get(req.params.id) as { count: number };
        if (tasksCountRow.count > 0) {
          return res.status(400).json({
            error:
              "Cannot delete work center because it is assigned to existing tasks.",
          });
        }
        db.prepare("DELETE FROM work_centers WHERE id = ?").run(req.params.id);
        res.json({ success: true });
      } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Failed to delete work center" });
      }
    });


oeeRouter.post("/api/production/work-centers/:id/wip-limit", (req, res) => {
      try {
        const wcId = req.params.id;
        const { wip_limit } = req.body;
        const num = parseInt(wip_limit, 10);
        if (isNaN(num) || num < 1) {
          return res.status(400).json({ error: "Invalid CONWIP limit value. Must be a positive integer." });
        }

        db.prepare("UPDATE work_centers SET wip_limit = ? WHERE id = ?").run(num, wcId);

        logAudit(
          getActor(req),
          "UPDATE_CONWIP_LIMIT",
          "WORK_CENTER",
          wcId,
          `Updated CONWIP limit to ${num} units for Work Center ${wcId}`
        );

        res.json({ success: true, wip_limit: num });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

oeeRouter.get("/api/production/work-center-routings", (req, res) => {
      try {
        const { project_id } = req.query;
        let query = `
          SELECT r.*, wc.name as work_center_name, wc.wip_limit, p.name as project_name
          FROM work_center_routings r
          JOIN work_centers wc ON r.work_center_id = wc.id
          LEFT JOIN projects p ON r.project_id = p.id
        `;
        const params: any[] = [];
        if (project_id) {
          query += " WHERE r.project_id = ?";
          params.push(project_id);
        }
        query += " ORDER BY r.step_sequence ASC";

        const routings = db.prepare(query).all(...params);
        res.json(routings);
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });

oeeRouter.post("/api/production/work-center-routings", (req, res) => {
      try {
        const { project_id, routings } = req.body;
        if (!project_id || !Array.isArray(routings)) {
          return res.status(400).json({ error: "Invalid payload: project_id and routings array required." });
        }

        const transaction = db.transaction(() => {
          db.prepare("DELETE FROM work_center_routings WHERE project_id = ?").run(project_id);

          const stmt = db.prepare(`
            INSERT INTO work_center_routings (id, project_id, step_sequence, work_center_id, operation_name, standard_cycle_time_mins)
            VALUES (?, ?, ?, ?, ?, ?)
          `);

          routings.forEach((r: any, idx: number) => {
            const id = "ROUT-" + Date.now() + "-" + idx + "-" + Math.random().toString(36).substring(2, 5);
            stmt.run(
              id,
              project_id,
              r.step_sequence || (idx + 1),
              r.work_center_id,
              r.operation_name || `Step ${idx + 1}`,
              r.standard_cycle_time_mins || 30
            );
          });
        });

        transaction();
        res.json({ success: true, count: routings.length });
      } catch (error: any) {
        res.status(500).json({ error: error.message });
      }
    });


oeeRouter.post("/api/production/projects/:id/set-master", requireRole(["PPIC", "FC", "BOD", "ADMIN", "SUPERADMIN"]), (req, res) => {
      try {
        const { id } = req.params;
        const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as any;
        if (!project) {
          return res.status(404).json({ error: "Project not found" });
        }

        // ISA-95 Gate 5a: Strictly require Authorized BOM & BOP + routing steps before locking Master Setup
        const masterGate = assertProjectReadyForMasterLock(db, id);
        if (!masterGate.allowed) {
          return res.status(400).json({ error: masterGate.error, code: masterGate.code });
        }

        const userIdentifier = getActor(req);

        // Initialize Product Node Lifecycles
        const productNodes = db.prepare("SELECT * FROM bill_of_processes WHERE project_id = ? AND node_type = 'PRODUCT'").all(id) as any[];
        const insertLifecycle = db.prepare(`
          INSERT INTO product_node_lifecycle (id, project_id, bop_step_id, status, qty, location)
          VALUES (?, ?, ?, 'PLANNED', 0, 'STAGING')
        `);

        for (const node of productNodes) {
          const existing = db.prepare("SELECT id FROM product_node_lifecycle WHERE bop_step_id = ?").get(node.id);
          if (!existing) {
            insertLifecycle.run(crypto.randomUUID(), id, node.id);
          }
        }

        db.prepare(`
          UPDATE projects
          SET is_master_set = 1, master_set_at = CURRENT_TIMESTAMP, lifecycle_stage = 'SHOP_FLOOR_EXECUTION'
          WHERE id = ?
        `).run(id);

        logAudit(userIdentifier, "MASTER_DATA_SET", "PROJECT", id, `Master Data & Operator Assignments set and locked for project ${project.name}`);

        res.json({ success: true, message: "Master Data & Assignments set successfully" });
      } catch (err: any) {
        console.error("Error setting master data:", err);
        res.status(500).json({ error: err.message });
      }
    });

oeeRouter.post("/api/production/projects/:id/unlock-master", requireRole(["PPIC", "FC", "BOD", "ADMIN", "SUPERADMIN"]), (req, res) => {
      try {
        const { id } = req.params;
        const { auth_pin, auth_key, daily_pin, reason } = req.body || {};

        if (!isSpvUpUser(req)) {
          return res.status(403).json({
            error: "Akses ditolak: Membuka kunci Master Plan hanya diizinkan untuk Supervisor (SPV) ke atas.",
            require_pco: true,
          });
        }

        const providedPin = String(auth_pin || auth_key || daily_pin || "").trim();
        if (!providedPin || !verifyDailyPinForRequest(req, providedPin)) {
          return res.status(401).json({
            error: "Daily Internal Auth Key (PIN) tidak valid atau belum diisi.",
            require_pco: true,
          });
        }

        const trimmedReason = String(reason || "").trim();
        if (trimmedReason.length < 5) {
          return res.status(400).json({
            error: "Alasan pembukaan kunci Master Plan wajib diisi (minimal 5 karakter).",
          });
        }

        // ISA-95 Gate 5b: Block unlocking Master Setup once WOTs are already running/completed
        const unlockGate = assertProjectReadyForUnlockMaster(db, id);
        if (!unlockGate.allowed) {
          return res.status(400).json({ error: unlockGate.error, code: unlockGate.code });
        }

        db.prepare(`
          UPDATE projects
          SET is_master_set = 0,
              master_status = 'REVISION',
              master_revision_note = ?
          WHERE id = ?
        `).run(trimmedReason, id);

        logAudit(getActor(req), "MASTER_DATA_UNLOCKED", "PROJECT", id, `Master Data unlocked by SPV Up for project ${id}. Reason: ${trimmedReason}`);
        invalidatePlanningCache();
        res.json({ success: true, master_status: "REVISION", message: "Master Data unlocked for revision" });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });

oeeRouter.post("/api/production/projects/:id/start-all", requireRole(["PRODUCTION", "PPIC", "FC", "BOD", "ADMIN", "SUPERADMIN"]), (req, res) => {
      try {
        const { id } = req.params;
        const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as any;
        if (!project) {
          return res.status(404).json({ error: "Project not found" });
        }

        // ISA-95 Gate 5c: Strictly require BOM+BOP Authorized, Master Locked, Zero Active NDP, and SCM Material Gate Ready
        const scmGate = evaluateProjectScmSupplyGate(id);
        const canStartMaterial =
          scmGate.total_bom_items === 0 ||
          Boolean(scmGate.all_ready) ||
          Boolean(scmGate.any_step_unlocked);
        const blockingReasons = (scmGate.items || [])
          .filter((it: any) => Number(it.unsupplied_to_floor_qty || 0) > 0)
          .slice(0, 3)
          .map(
            (it: any) =>
              `${it.item_code || it.item_name} belum tersuplai ke lantai produksi (kurang ${it.unsupplied_to_floor_qty} ${it.uom || "PCS"})`,
          );
        const startGate = assertProjectReadyForShopFloorStart(db, id, {
          canStart: canStartMaterial,
          overallReady: Boolean(scmGate.all_ready),
          blockingReasons,
          message:
            "Material BOM untuk stasiun awal belum dikeluarkan dari Gudang ke lantai produksi.",
        });
        if (!startGate.allowed) {
          return res.status(400).json({ error: startGate.error, code: startGate.code, scm_gate: scmGate });
        }

        const bopSteps = db.prepare("SELECT * FROM bill_of_processes WHERE project_id = ? AND node_type != 'PRODUCT' ORDER BY step_sequence ASC").all(id) as any[];
        if (bopSteps.length === 0) {
          return res.status(400).json({ error: "No routing process steps found." });
        }

        const userIdentifier = getActor(req);
        const nowIso = new Date().toISOString();

        let startedCount = 0;
        const projectLots = db.prepare(`SELECT * FROM production_lots WHERE project_id = ? ORDER BY lot_number ASC`).all(id) as any[];

        db.transaction(() => {
          for (let i = 0; i < bopSteps.length; i++) {
            const step = bopSteps[i];
            if (step.status === 'COMPLETED' || step.status === 'RUNNING') continue;

            const predCheck = checkPredecessorsReadyForPipelining(step.id, id);
            
            // Check step predecessors specifically for lots
            let predIds: string[] = [];
            if (step.predecessor_ids) {
              try {
                const parsed = JSON.parse(step.predecessor_ids);
                if (Array.isArray(parsed)) predIds = parsed;
              } catch (e) {
                predIds = [];
              }
            } else if (i > 0) {
              predIds = [bopSteps[i - 1].id];
            }

            for (const lot of projectLots) {
              let isLotUnlocked = true;
              const procPredIds = predIds.filter(pId => {
                const pNode = db.prepare(`SELECT node_type FROM bill_of_processes WHERE id = ?`).get(pId) as any;
                return !pNode || pNode.node_type !== 'PRODUCT';
              });
              if (procPredIds.length > 0) {
                for (const predId of procPredIds) {
                  const predExec = db.prepare(`SELECT status, good_qty FROM lot_routing_executions WHERE lot_id = ? AND bop_id = ?`).get(lot.id, predId) as any;
                  if (!predExec || (predExec.status !== 'COMPLETED' && (predExec.good_qty || 0) < (lot.target_qty || 1))) {
                    isLotUnlocked = false;
                    break;
                  }
                }
              }

              const lotInitialStatus = isLotUnlocked && predCheck.isReady ? 'RUNNING' : 'LOCKED';

              const exec = db.prepare(`SELECT id, status FROM lot_routing_executions WHERE lot_id = ? AND bop_id = ?`).get(lot.id, step.id) as any;
              if (exec) {
                if (exec.status !== 'COMPLETED') {
                  db.prepare(`
                    UPDATE lot_routing_executions
                    SET status = ?,
                        operator_name = COALESCE(NULLIF(operator_name, ''), ?),
                        start_time = CASE WHEN ? = 'RUNNING' THEN COALESCE(start_time, ?) ELSE start_time END
                    WHERE id = ?
                  `).run(lotInitialStatus, userIdentifier, lotInitialStatus, nowIso, exec.id);
                }
              } else {
                const newId = "LEX-" + Math.random().toString(36).substr(2, 9);
                db.prepare(`
                  INSERT INTO lot_routing_executions (id, lot_id, bop_id, status, good_qty, operator_name, start_time)
                  VALUES (?, ?, ?, ?, 0, ?, ?)
                `).run(newId, lot.id, step.id, lotInitialStatus, userIdentifier, lotInitialStatus === 'RUNNING' ? nowIso : null);
              }
            }

            // Only start the actual station if predecessors are ready for pipelining
            if (!predCheck.isReady) {
               continue; 
            }

            // Check if any assigned operator for this step is ALREADY active on a station running in this project
            const stepAssignments = db.prepare(`
              SELECT DISTINCT manpower_id 
              FROM production_manpower_assignments 
              WHERE (bop_id = ? OR (bop_id IS NULL AND project_id = ? AND task_name = ?))
                AND status NOT IN ('CANCELLED', 'COMPLETED')
            `).all(step.id, id, step.process_name) as any[];

            const activeMpIds = stepAssignments.map(a => a.manpower_id).filter(Boolean);
            let isOperatorAlreadyRunning = false;
            if (activeMpIds.length > 0) {
              const placeholders = activeMpIds.map(() => '?').join(',');
              const alreadyRunningCount = db.prepare(`
                SELECT COUNT(*) as count
                FROM bill_of_processes b
                JOIN production_manpower_assignments a 
                  ON (a.bop_id = b.id OR (a.bop_id IS NULL AND a.project_id = b.project_id AND a.task_name = b.process_name))
                WHERE a.manpower_id IN (${placeholders})
                  AND b.project_id = ?
                  AND b.status = 'RUNNING'
                  AND b.id != ?
              `).get(...activeMpIds, id, step.id) as any;

              if (alreadyRunningCount && alreadyRunningCount.count > 0) {
                isOperatorAlreadyRunning = true;
              }
            }

            // If operator is already busy on an earlier station, leave downstream station ready for when operator switches
            if (isOperatorAlreadyRunning) {
              continue;
            }

            preemptiveAutoPauseConflictingSteps(step.id, id, userIdentifier);

            // At this point, the station is ready to start
            db.prepare(`
              UPDATE bill_of_processes
              SET status = 'RUNNING',
                  progress = CASE WHEN progress = 0 THEN 25 ELSE progress END,
                  actual_start_date = COALESCE(actual_start_date, ?)
              WHERE id = ?
            `).run(nowIso, step.id);

            db.prepare(`
              UPDATE project_tasks
              SET status = 'RUNNING',
                  progress = CASE WHEN progress = 0 THEN 25 ELSE progress END,
                  actual_start_date = COALESCE(actual_start_date, ?)
              WHERE id = ?
            `).run(nowIso, step.id);

            db.prepare(`
              UPDATE production_manpower_assignments
              SET status = 'ACTIVE'
              WHERE (bop_id = ? OR (bop_id IS NULL AND project_id = ? AND task_name = ?)) AND status IN ('SCHEDULED', 'PAUSED')
            `).run(step.id, id, step.process_name);

            startedCount++;
          }

          logAudit(userIdentifier, "BOP_START_READY", "PROJECT", id, `Started ${startedCount} available production stations for project ${project.name}`);
        })();

        res.json({ success: true, message: `Activated ${startedCount} ready stations based on dependency constraints.`, started_count: startedCount });
      } catch (err: any) {
        console.error("Error starting available production stations:", err);
        res.status(500).json({ error: err.message });
      }
    });


    // Production Lots endpoint
    oeeRouter.get("/api/production/projects/:id/lots", (req, res) => {
      try {
        const { id: projectId } = req.params;
        const lots = db.prepare(`
          SELECT * FROM production_lots 
          WHERE project_id = ? 
             OR spk_id = (SELECT spk_number FROM projects WHERE id = ?)
             OR project_id = (SELECT spk_number FROM projects WHERE id = ?)
          ORDER BY lot_number ASC
        `).all(projectId, projectId, projectId);
        res.json({ success: true, lots });
      } catch (err: any) {
        console.error("Error fetching lots:", err);
        res.status(500).json({ error: "Failed to fetch production lots" });
      }
    });

    // Station WOT ETAs endpoint
    oeeRouter.get("/api/production/projects/:id/wot-eta", (req, res) => {
      try {
        const { id: projectId } = req.params;
        const stations = db.prepare(`
          SELECT * FROM project_stations 
          WHERE project_id = ? OR project_id = (SELECT spk_number FROM projects WHERE id = ?)
          ORDER BY station_sequence ASC
        `).all(projectId, projectId);

        const stationEtas = (stations || []).map((s: any, idx: number) => ({
          station_id: s.id,
          station_name: s.station_name,
          sequence: s.station_sequence || (idx + 1),
          estimated_start_time: new Date(Date.now() + idx * 3600000).toISOString(),
          estimated_finish_time: new Date(Date.now() + (idx + 1) * 3600000).toISOString(),
          lead_time_minutes: 60,
        }));

        res.json({ success: true, station_etas: stationEtas });
      } catch (err: any) {
        console.error("Error fetching wot-eta:", err);
        res.status(500).json({ error: "Failed to fetch station ETAs" });
      }
    });

    // WOT Critical Path Method (CPM) endpoint
    oeeRouter.get("/api/production/projects/:id/wot-cpm", (req, res) => {
      try {
        const { id: projectId } = req.params;
        const wotQty = Number(req.query.wot_qty) || 10;
        const bops = db.prepare(`
          SELECT * FROM bill_of_processes 
          WHERE project_id = ? OR project_id = (SELECT spk_number FROM projects WHERE id = ?)
          ORDER BY step_sequence ASC
        `).all(projectId, projectId) as any[];

        let cumulativeMinutes = 0;
        const nodes = (bops || []).map((b: any, idx: number) => {
          const ct = Number(b.cycle_time_minutes) || 15;
          const duration = Math.round(ct * wotQty);
          const es = cumulativeMinutes;
          cumulativeMinutes += duration;
          return {
            id: b.id,
            name: b.process_name || `Step ${idx + 1}`,
            step_sequence: b.step_sequence || (idx + 1),
            cycle_time_minutes: ct,
            duration_minutes: duration,
            early_start: es,
            early_finish: cumulativeMinutes,
            late_start: es,
            late_finish: cumulativeMinutes,
            slack_minutes: 0,
            is_critical: true,
          };
        });

        const totalLeadTimeMinutes = cumulativeMinutes;
        const totalLeadTimeDays = Number((totalLeadTimeMinutes / (8 * 60)).toFixed(2));

        res.json({
          success: true,
          totalLeadTimeMinutes,
          totalLeadTimeDays,
          nodes,
        });
      } catch (err: any) {
        console.error("Error calculating wot-cpm:", err);
        res.status(500).json({ error: "Failed to calculate CPM" });
      }
    });

    // Production Capacity Gap Analysis endpoint
    oeeRouter.get("/api/production/projects/:id/gap-analysis", (req, res) => {
      try {
        res.json({
          success: true,
          gaps: [],
          status: "BALANCED",
          bottleneck_step: null,
          recommended_lot_size: 10,
        });
      } catch (err: any) {
        console.error("Error calculating gap-analysis:", err);
        res.status(500).json({ error: "Failed to calculate gap analysis" });
      }
    });

    // Mathematical Cycle Estimation for 1 WOT from Root to Finish & Per Station
    oeeRouter.get("/api/production/projects/:id/wot-cycle-estimation", (req, res) => {
      try {
        const { id: projectId } = req.params;
        const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId) as any;
        if (!project) return res.status(404).json({ error: "Project not found" });

        const factoryFactor = project.factory_factor || 85;
        const wotQty = req.query.wot_qty ? Number(req.query.wot_qty) : (project.lot_size || 10);

        // Fetch Bill of Processes with Station info
        const bops = db.prepare(`
          SELECT b.*, 
                 COALESCE(s.id, 'STATION_DEFAULT') as station_id,
                 COALESCE(s.station_name, 'Station 1') as station_name,
                 COALESCE(s.station_sequence, 1) as station_sequence
          FROM bill_of_processes b
          LEFT JOIN project_stations s ON b.station_id = s.id
          WHERE b.project_id = ?
          ORDER BY COALESCE(s.station_sequence, 1) ASC, b.step_sequence ASC
        `).all(projectId) as any[];

        // Fetch operator assignments
        const assignments = db.prepare(`
          SELECT * FROM production_manpower_assignments
          WHERE project_id = ? AND status NOT IN ('CANCELLED', 'COMPLETED')
        `).all(projectId) as any[];

        const nodes: any[] = bops.map((b) => {
          let predIds: string[] = [];
          try {
            predIds = b.predecessor_ids ? JSON.parse(b.predecessor_ids) : [];
          } catch (e) {
            predIds = [];
          }

          const opIds = assignments
            .filter((a: any) => a.bop_id === b.id)
            .map((a: any) => a.manpower_id || a.operator_id || a.user_id);

          return {
            id: b.id,
            name: b.process_name,
            stationId: b.station_id,
            stationName: b.station_name,
            stationSequence: b.station_sequence,
            cycleTimeMinutes: b.cycle_time_minutes || 10,
            predecessorIds: predIds,
            assignedOperatorIds: opIds,
            manpowerCount: Math.max(1, opIds.length || b.manpower_required || 1),
            targetQty: project.target_quantity || 100,
            completedQty: b.completed_quantity || 0,
            wipBufferQty: b.wip_quantity || 0,
            status: b.status || "PENDING",
          };
        });

        const estimation = calculateWotCycleEstimation({
          projectId,
          wotQty,
          factoryFactor,
          workingHoursPerDay: 8,
          nodes,
        });

        res.json({ ok: true, success: true, estimation });
      } catch (err: any) {
        console.error("WOT Cycle Estimation Error:", err);
        res.status(500).json({ error: err.message });
      }
    });

    // Station-Scoped Manpower Auto-Balancing Algorithm
    oeeRouter.post("/api/production/stations/:stationId/rebalance-manpower", (req, res) => {
      try {
        const { stationId } = req.params;
        const station = db.prepare("SELECT * FROM project_stations WHERE id = ?").get(stationId) as any;
        if (!station) return res.status(404).json({ error: "Station not found" });

        const projectId = station.project_id;
        const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId) as any;
        const wotQty = project?.lot_size || 10;

        const bops = db.prepare(`
          SELECT * FROM bill_of_processes 
          WHERE station_id = ? OR (project_id = ? AND station_id IS NULL)
          ORDER BY step_sequence ASC
        `).all(stationId, projectId) as any[];

        const assignments = db.prepare(`
          SELECT a.*, pm.name as user_name
          FROM production_manpower_assignments a
          LEFT JOIN production_manpower pm ON a.manpower_id = pm.id
          WHERE a.project_id = ? AND a.status NOT IN ('CANCELLED', 'COMPLETED')
        `).all(projectId) as any[];

        // Extract station operators
        const operatorMap = new Map<string, string>();
        assignments.forEach((a: any) => {
          const opId = a.manpower_id || a.operator_id || a.user_id;
          if (opId) {
            operatorMap.set(opId, a.user_name || a.operator_name || opId);
          }
        });

        const operators = Array.from(operatorMap.entries()).map(([id, name]) => ({ id, name }));

        const nodes: any[] = bops.map((b) => {
          let predIds: string[] = [];
          try {
            predIds = b.predecessor_ids ? JSON.parse(b.predecessor_ids) : [];
          } catch (e) {
            predIds = [];
          }

          const opIds = assignments
            .filter((a: any) => a.bop_id === b.id)
            .map((a: any) => a.manpower_id || a.operator_id || a.user_id);

          return {
            id: b.id,
            name: b.process_name,
            stationId,
            stationName: station.station_name,
            stationSequence: station.station_sequence || 1,
            cycleTimeMinutes: b.cycle_time_minutes || 10,
            predecessorIds: predIds,
            assignedOperatorIds: opIds,
            manpowerCount: Math.max(1, opIds.length || 1),
            targetQty: project?.target_quantity || 100,
            completedQty: b.completed_quantity || 0,
            wipBufferQty: b.wip_quantity || 0,
            status: b.status || "PENDING",
          };
        });

        const result = computeStationManpowerBalancing({
          stationId,
          wotQty,
          processes: nodes,
          operators,
        });

        emitProductionUpdate("MANPOWER_REBALANCED", { stationId, result });

        res.json({ ok: true, success: true, result });
      } catch (err: any) {
        console.error("Manpower Rebalance Error:", err);
        res.status(500).json({ error: err.message });
      }
    });


// Overtime Management & Direct Labor Integration with Project HPP
oeeRouter.get("/api/production/projects/:id/overtime", (req, res) => {
  try {
    const projectId = req.params.id;
    const query = `
      SELECT 
        pos.*,
        pm.name as operator_name,
        pm.role as operator_role,
        pm.user_username,
        COALESCE(pos.hourly_rate, pm.hourly_rate, 45000) as hourly_rate,
        ps.name as station_name
      FROM project_overtime_schedules pos
      LEFT JOIN production_manpower pm ON pos.manpower_id = pm.id
      LEFT JOIN project_stations ps ON pos.station_id = ps.id
      WHERE pos.project_id = ?
      ORDER BY pos.date DESC, pos.created_at DESC
    `;
    const rows = db.prepare(query).all(projectId) as any[];

    const data = rows.map((r: any) => {
      const rate = Number(r.hourly_rate) || 45000;
      const otHrs = Number(r.overtime_hours) || 2;
      const otCalc = calculateTieredOvertimePay(rate * 173, 0, otHrs);
      const estCost = Number(r.estimated_cost) > 0 
        ? Number(r.estimated_cost) 
        : (otCalc.totalPay > 0 ? otCalc.totalPay : Math.round(otHrs * rate * 1.5));
      return {
        ...r,
        hourly_rate: rate,
        estimated_overtime_cost: estCost,
      };
    });

    res.json({ ok: true, data });
  } catch (err: any) {
    console.error("Failed to fetch project overtime schedules:", err);
    res.status(500).json({ error: err.message });
  }
});

oeeRouter.post("/api/production/projects/:id/overtime", (req, res) => {
  try {
    const projectId = req.params.id;
    const { manpower_id, station_id, date, overtime_hours, reason, status = "APPROVED" } = req.body;

    if (!manpower_id || !date) {
      return res.status(400).json({ error: "Manpower and date are required" });
    }

    const mp = db.prepare("SELECT * FROM production_manpower WHERE id = ?").get(manpower_id) as any;
    const rate = Number(mp?.hourly_rate) || 45000;
    const otHrs = Number(overtime_hours) || 2;
    const otCalc = calculateTieredOvertimePay(rate * 173, 0, otHrs);
    const estCost = otCalc.totalPay > 0 ? otCalc.totalPay : Math.round(otHrs * rate * 1.5);
    const id = "OT-" + Math.random().toString(36).substring(2, 9).toUpperCase();
    const userEmail = getActor(req);

    db.prepare(`
      INSERT INTO project_overtime_schedules (
        id, project_id, manpower_id, station_id, date, overtime_hours, reason, status, created_by, hourly_rate, estimated_cost
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      projectId,
      manpower_id,
      station_id || null,
      date,
      otHrs,
      reason || "Pengejaran target deadline SPK",
      status,
      userEmail,
      rate,
      estCost,
    );

    // Synchronize to Project HPP & Financial Summaries directly
    try {
      recalculateProjectFinancialSummary(db, projectId);
    } catch (hppErr) {
      console.warn("Auto-recalculation of HPP on overtime creation skipped:", hppErr);
    }

    res.json({
      ok: true,
      message: "Overtime schedule created successfully",
      data: {
        id,
        project_id: projectId,
        manpower_id,
        station_id,
        date,
        overtime_hours: otHrs,
        reason,
        status,
        hourly_rate: rate,
        estimated_overtime_cost: estCost,
        operator_name: mp?.name,
        operator_role: mp?.role,
      },
    });
  } catch (err: any) {
    console.error("Failed to create overtime schedule:", err);
    res.status(500).json({ error: err.message });
  }
});

oeeRouter.delete("/api/production/projects/:id/overtime/:overtimeId", (req, res) => {
      try {
        const { id: projectId, overtimeId } = req.params;
        db.prepare("DELETE FROM project_overtime_schedules WHERE id = ?").run(overtimeId);

        // Recalculate Project HPP
        try {
          recalculateProjectFinancialSummary(db, projectId);
        } catch (hppErr) {
          console.warn("Auto-recalculation of HPP on overtime deletion skipped:", hppErr);
        }

        res.json({ success: true, message: "Overtime schedule deleted and HPP updated" });
      } catch (err: any) {
        res.status(500).json({ error: err.message });
      }
    });


// CROSS-PROJECT NDP, TACTICAL CONTROLS, COMMUNICATION & FACTORY FACTOR WMA
// ============================================================================

oeeRouter.get("/api/production/factory-factor-wma", (req, res) => {
  try {
    const globalRow = db.prepare(`SELECT value FROM system_settings WHERE key = 'global_factory_factor'`).get() as any;
    const rawHistory = db.prepare(`
      SELECT * FROM factory_factor_history ORDER BY created_at DESC LIMIT 15
    `).all() as any[];

    const history = rawHistory.map((h: any, idx: number) => {
      const olderEntry = rawHistory[idx + 1];
      const prevWmaForEntry = olderEntry ? Number(olderEntry.new_wma_ff) : Number(h.planned_ff) || 85.0;
      return {
        ...h,
        calculated_project_ff: Number(h.achieved_ff ?? h.calculated_project_ff ?? 85.0),
        previous_wma_ff: Number(h.previous_wma_ff ?? prevWmaForEntry),
        new_wma_ff: Number(h.new_wma_ff ?? 85.0),
        planned_hours: Number(h.planned_hours ?? 0),
        actual_hours: Number(h.actual_hours ?? 0),
      };
    });

    const currentWma = globalRow?.value
      ? Number(globalRow.value)
      : history.length > 0
      ? Number(history[0].new_wma_ff)
      : 85.0;

    const prevWma = history.length > 1 ? Number(history[1].new_wma_ff) : 85.0;
    const delta = Number((currentWma - prevWma).toFixed(1));

    res.json({
      ok: true,
      current_wma_ff: currentWma,
      previous_wma_ff: prevWma,
      delta,
      trend: currentWma >= 100 ? "OPTIMAL" : delta >= 0 ? "IMPROVING" : "DECLINING",
      history,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

oeeRouter.get("/api/production/projects/:id/execution-summary", (req, res) => {
  try {
    const { id } = req.params;
    const project = db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as any;
    if (!project) return res.status(404).json({ error: "Project not found" });

    let summary = null;
    if (project.execution_summary_json) {
      try {
        summary = JSON.parse(project.execution_summary_json);
      } catch (e) {}
    }

    const fgr = db.prepare(`SELECT * FROM finish_good_records WHERE project_id = ? ORDER BY created_at DESC LIMIT 1`).get(id) as any;
    const ffHistory = db.prepare(`SELECT * FROM factory_factor_history ORDER BY created_at DESC LIMIT 10`).all() as any[];

    res.json({
      ok: true,
      project_status: project.status,
      execution_summary: summary,
      fgr,
      ff_history: ffHistory,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});


// ============================================================================
// 1. INITIAL SUBMIT FOR SPV UP AUTHORIZATION (DRAFT / REVISION -> PENDING)
// ============================================================================
oeeRouter.post("/api/production/projects/:id/submit-plan", (req, res) => {
  try {
    const { id } = req.params;
    const {
      start_date,
      lot_size,
      factory_factor,
      shift_hours,
      planned_completion_date,
      planned_total_hours,
      process_configs,
    } = req.body || {};

    const project = db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as any;
    if (!project) return res.status(404).json({ error: "Project not found" });

    if (project.bop_status !== "AUTHORIZED") {
      return res.status(400).json({
        error: "Rencana proses (BOP) belum disetujui / diotorisasi oleh Engineering. Otorisasi BOP diperlukan sebelum mengajukan Master Plan.",
      });
    }

    const currentStatus = getEffectiveMasterStatus(project);
    if (currentStatus === "AUTHORIZED") {
      return res.status(400).json({
        error: "Setup & Master sudah diotorisasi dan terkunci. Perubahan hanya dapat dilakukan melalui Planning Change Order (PCO) oleh SPV Up.",
        require_pco: true,
      });
    }
    if (currentStatus === "PENDING") {
      return res.status(400).json({
        error: "Master Plan sedang dalam status PENDING menunggu otorisasi SPV Up.",
      });
    }

    const actor = getActor(req) || "PPIC Planner";
    const effectiveLotSize = Math.max(1, Number(lot_size) || Number(project.lot_size) || 10);
    const effectiveFf = Math.max(10, Math.min(150, Number(factory_factor) || Number(project.factory_factor) || 85));
    const effectiveShiftHours = Math.max(1, Math.min(24, Number(shift_hours) || Number(project.shift_hours) || 8));
    const effectiveStartDate = start_date || project.start_date || new Date().toISOString().slice(0, 10);

    db.transaction(() => {
      db.prepare(`
        UPDATE projects
        SET start_date = ?,
            lot_size = ?,
            factory_factor = ?,
            shift_hours = ?,
            planned_completion_date = ?,
            planned_total_hours = ?,
            master_status = 'PENDING',
            master_submitted_by = ?,
            master_submitted_at = CURRENT_TIMESTAMP,
            master_revision_note = NULL
        WHERE id = ?
      `).run(
        effectiveStartDate,
        effectiveLotSize,
        effectiveFf,
        effectiveShiftHours,
        planned_completion_date || project.planned_completion_date || null,
        Number(planned_total_hours) || Number(project.planned_total_hours) || 0,
        actor,
        id
      );

      persistProcessConfigsInTx(id, Number(project.qty) || 1, effectiveFf, process_configs || []);
    })();

    logAudit(
      actor,
      "MASTER_PLAN_SUBMITTED",
      "PROJECT",
      id,
      `Master Plan submitted for SPV Up authorization (Start: ${effectiveStartDate}, Lot: ${effectiveLotSize}, Shift: ${effectiveShiftHours}h/d, FF: ${effectiveFf}%)`
    );
    invalidatePlanningCache();
    emitProductionUpdate("PLAN_SUBMITTED", { project_id: id, master_status: "PENDING", submitted_by: actor });

    res.json({
      ok: true,
      master_status: "PENDING",
      master_submitted_by: actor,
      message: "Setup & Master berhasil diajukan untuk otorisasi SPV Up. Semua parameter terkunci selama proses review.",
    });
  } catch (err: any) {
    console.error("Error submitting master plan:", err);
    res.status(500).json({ error: err.message || "Failed to submit master plan" });
  }
});

// ============================================================================
// 2. SPV UP RETURN FOR REVISION (PENDING -> REVISION)
// ============================================================================
oeeRouter.post("/api/production/projects/:id/revise-plan", (req, res) => {
  try {
    const { id } = req.params;
    if (!isSpvUpUser(req)) {
      return res.status(403).json({
        error: "Akses ditolak: Pengembalian revisi Master Plan hanya dapat dilakukan oleh Supervisor (SPV) ke atas.",
      });
    }

    const project = db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as any;
    if (!project) return res.status(404).json({ error: "Project not found" });

    const currentStatus = getEffectiveMasterStatus(project);
    if (currentStatus !== "PENDING") {
      return res.status(400).json({
        error: `Master Plan tidak dapat direvisi dari status ${currentStatus}. Hanya status PENDING yang dapat dikembalikan untuk revisi.`,
      });
    }

    const note = String(req.body?.revision_note || req.body?.note || req.body?.reason || "").trim();
    if (note.length < 3) {
      return res.status(400).json({ error: "Catatan revisi (revision_note) wajib diisi." });
    }

    const actor = getActor(req) || "Supervisor";
    db.prepare(`
      UPDATE projects
      SET master_status = 'REVISION',
          master_revision_note = ?
      WHERE id = ?
    `).run(note, id);

    logAudit(
      actor,
      "MASTER_PLAN_REVISION_REQUESTED",
      "PROJECT",
      id,
      `Master Plan returned for revision by ${actor}. Note: ${note}`
    );
    invalidatePlanningCache();
    emitProductionUpdate("PLAN_REVISION_REQUESTED", { project_id: id, master_status: "REVISION", note });

    res.json({
      ok: true,
      master_status: "REVISION",
      master_revision_note: note,
      message: "Master Plan dikembalikan ke Planner untuk revisi. Input telah dibuka kembali.",
    });
  } catch (err: any) {
    console.error("Error returning master plan for revision:", err);
    res.status(500).json({ error: err.message || "Failed to request revision" });
  }
});

// ============================================================================
// 3. SPV UP AUTHORIZE & LOCK MASTER PLAN (PENDING -> AUTHORIZED, Rev 1)
// ============================================================================
oeeRouter.post("/api/production/projects/:id/authorize-plan", async (req, res) => {
  try {
    const { id } = req.params;
    if (!isSpvUpUser(req)) {
      return res.status(403).json({
        error: "Akses ditolak: Otorisasi & Penguncian Master Plan hanya dapat dilakukan oleh Supervisor (SPV) ke atas.",
      });
    }

    const providedPin = String(req.body?.auth_pin || req.body?.auth_key || req.body?.daily_pin || "").trim();
    if (!providedPin || !verifyDailyPinForRequest(req, providedPin)) {
      return res.status(401).json({
        error: "Daily Internal Auth Key (PIN) tidak valid atau kosong.",
      });
    }

    const project = db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as any;
    if (!project) return res.status(404).json({ error: "Project not found" });

    if (project.bop_status !== "AUTHORIZED") {
      return res.status(400).json({
        error: "Rencana proses (BOP) belum disetujui oleh Engineering. Otorisasi BOP diperlukan sebelum mengotorisasi Master Plan.",
      });
    }

    const currentStatus = getEffectiveMasterStatus(project);
    if (currentStatus === "AUTHORIZED") {
      return res.status(400).json({
        error: "Master Plan sudah diotorisasi dan terkunci. Gunakan Planning Change Order (PCO) untuk melakukan perubahan.",
        require_pco: true,
      });
    }
    if (currentStatus !== "PENDING") {
      return res.status(400).json({
        error: `Master Plan harus diajukan terlebih dahulu (status saat ini: ${currentStatus}) sebelum diotorisasi.`,
      });
    }

    const actor = getActor(req) || "Supervisor";
    const effectiveLotSize = Math.max(1, Number(project.lot_size) || 10);
    const effectiveFf = Math.max(10, Math.min(150, Number(project.factory_factor) || 85));
    const effectiveShiftHours = Math.max(1, Math.min(24, Number(project.shift_hours) || 8));
    const effectiveStartDate = project.start_date || new Date().toISOString().slice(0, 10);

    let materialResult!: ReturnType<typeof reserveBomAndCreateShortagePrInTx>;

    db.transaction(() => {
      db.prepare(`
        UPDATE projects
        SET start_date = ?,
            lot_size = ?,
            factory_factor = ?,
            shift_hours = ?,
            is_master_set = 1,
            master_status = 'AUTHORIZED',
            master_revision = CASE WHEN COALESCE(master_revision, 0) < 1 THEN 1 ELSE master_revision END,
            master_authorized_by = ?,
            master_authorized_at = CURRENT_TIMESTAMP,
            master_locked_by = ?,
            master_revision_note = NULL,
            master_set_at = CURRENT_TIMESTAMP,
            committed_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        effectiveStartDate,
        effectiveLotSize,
        effectiveFf,
        effectiveShiftHours,
        actor,
        actor,
        id
      );

      materialResult = reserveBomAndCreateShortagePrInTx(project, id, effectiveStartDate, actor);
    })();

    const wotResult = await syncWotsWithProtection(project, id, effectiveLotSize);
    const { procurementWaveSync } = syncProcurementWavesAndFlagDrift(id, actor);

    logAudit(
      actor,
      "MASTER_PLAN_AUTHORIZED",
      "PROJECT",
      id,
      `Master Plan Rev 1 authorized & locked by ${actor} (${wotResult.wots.length} WOTs released, Start: ${effectiveStartDate}, Lot: ${effectiveLotSize})`
    );
    invalidatePlanningCache();
    emitProductionUpdate("PLAN_COMMITTED", {
      project_id: id,
      start_date: effectiveStartDate,
      wots_count: wotResult.wots.length,
      master_status: "AUTHORIZED",
      master_revision: 1,
      auto_pr_number: materialResult.autoGeneratedPrNumber,
      procurement_wave_sync: procurementWaveSync,
    });

    const prNote = materialResult.autoGeneratedPrNumber
      ? ` Auto-synced ${materialResult.shortageItemsCount} shortage item(s) to Procurement [${materialResult.autoGeneratedPrNumber}].`
      : materialResult.reservedItemsCount > 0
      ? ` ${materialResult.reservedItemsCount} BOM material(s) hard-reserved in Warehouse.`
      : "";
    const syncedCount = Number((procurementWaveSync as any)?.synced_waves_count || (procurementWaveSync as any)?.synced_waves || 0);
    const waveNote =
      syncedCount > 0
        ? ` Auto-aligned ${syncedCount} PLANNED wave(s) in [${(procurementWaveSync as any)?.plan_code || "Procurement"}].`
        : "";

    res.json({
      ok: true,
      master_status: "AUTHORIZED",
      master_revision: 1,
      master_authorized_by: actor,
      message: `Master Plan Rev 1 diotorisasi & dikunci (${wotResult.wots.length} WOT QR tag dirilis).${prNote}${waveNote}`,
      wots: wotResult.wots,
      start_date: effectiveStartDate,
      planned_completion_date: project.planned_completion_date || null,
      reserved_items: materialResult.reservedItemsDetail,
      auto_prs_created: materialResult.autoPrsCreatedDetail,
      procurement_wave_sync: procurementWaveSync,
      material_sync: {
        reserved_items_count: materialResult.reservedItemsCount,
        shortage_items_count: materialResult.shortageItemsCount,
        generated_pr_id: materialResult.autoGeneratedPrId,
        generated_pr_number: materialResult.autoGeneratedPrNumber,
      },
    });
  } catch (err: any) {
    console.error("Error authorizing master plan:", err);
    res.status(500).json({ error: err.message || "Failed to authorize master plan" });
  }
});

// ============================================================================
// 4. PCO HISTORY & MASTER LOCK METADATA
// ============================================================================
oeeRouter.get("/api/production/projects/:id/pco-history", (req, res) => {
  try {
    const { id } = req.params;
    const project = db.prepare(`
      SELECT id, spk_number, name, is_master_set, master_status, master_revision,
             master_submitted_by, master_submitted_at, master_authorized_by, master_authorized_at,
             master_locked_by, master_revision_note, last_pco_number, last_pco_at
      FROM projects WHERE id = ?
    `).get(id) as any;

    if (!project) return res.status(404).json({ error: "Project not found" });

    const rows = db.prepare(`
      SELECT * FROM planning_change_orders
      WHERE project_id = ?
      ORDER BY revision_number DESC, created_at DESC
    `).all(id) as any[];

    const history = rows.map((r) => {
      let changesDiff: any[] = [];
      let impactSummary: any = {};
      try {
        changesDiff = r.changes_diff_json ? JSON.parse(r.changes_diff_json) : [];
      } catch {
        changesDiff = [];
      }
      try {
        impactSummary = r.impact_summary_json ? JSON.parse(r.impact_summary_json) : {};
      } catch {
        impactSummary = {};
      }
      return {
        id: r.id,
        pco_number: r.pco_number,
        project_id: r.project_id,
        revision_number: Number(r.revision_number || 0),
        category: r.category,
        reason: r.reason,
        requested_by: r.requested_by,
        authorized_by: r.authorized_by,
        authorized_at: r.authorized_at || r.created_at,
        changes_diff: Array.isArray(changesDiff) ? changesDiff : [],
        impact_summary: impactSummary,
      };
    });

    res.json({
      ok: true,
      project_id: project.id,
      spk_number: project.spk_number,
      master_status: getEffectiveMasterStatus(project),
      is_master_set: Number(project.is_master_set || 0),
      master_revision: Number(project.master_revision || 0),
      master_submitted_by: project.master_submitted_by || null,
      master_submitted_at: project.master_submitted_at || null,
      master_authorized_by: project.master_authorized_by || null,
      master_authorized_at: project.master_authorized_at || null,
      master_locked_by: project.master_locked_by || null,
      master_revision_note: project.master_revision_note || null,
      last_pco_number: project.last_pco_number || null,
      last_pco_at: project.last_pco_at || null,
      history,
    });
  } catch (err: any) {
    console.error("Error fetching PCO history:", err);
    res.status(500).json({ error: err.message || "Failed to fetch PCO history" });
  }
});

// ============================================================================
// 5. PLANNING CHANGE ORDER (PCO) COMMIT ENDPOINT (LOCKED AUTHORIZED PLAN ONLY)
// ============================================================================
oeeRouter.post("/api/production/projects/:id/commit-plan", async (req, res) => {
  try {
    const { id } = req.params;
    const {
      start_date,
      lot_size,
      factory_factor,
      shift_hours,
      planned_completion_date,
      planned_total_hours,
      process_configs,
      is_pco,
      pco_category,
      pco_reason,
      auth_pin,
      auth_key,
      daily_pin,
    } = req.body || {};

    const project = db.prepare(`SELECT * FROM projects WHERE id = ?`).get(id) as any;
    if (!project) return res.status(404).json({ error: "Project not found" });

    if (project.bop_status !== "AUTHORIZED") {
      return res.status(400).json({
        error: "Rencana proses (BOP) belum disetujui / diotorisasi oleh Engineering. Otorisasi BOP diperlukan sebelum merilis ke produksi.",
      });
    }

    const currentStatus = getEffectiveMasterStatus(project);
    if (currentStatus !== "AUTHORIZED") {
      return res.status(400).json({
        error: "Setup & Master belum diotorisasi. Gunakan alur Submit Plan → Otorisasi SPV Up sebelum mengunci dan merilis ke produksi.",
        require_submit_flow: true,
      });
    }

    // Strictly enforce PCO + SPV Up + Daily Internal Auth Key (PIN) + Mandatory Reason on Authorized Plans
    if (!is_pco) {
      return res.status(400).json({
        error: "Setup & Master sudah diotorisasi dan terkunci. Perubahan parameter wajib melalui Planning Change Order (PCO) oleh SPV Up.",
        require_pco: true,
      });
    }

    if (!isSpvUpUser(req)) {
      return res.status(403).json({
        error: "Akses ditolak: Planning Change Order (PCO) hanya dapat diinisiasi dan diotorisasi oleh Supervisor (SPV) ke atas.",
        require_pco: true,
      });
    }

    const providedPin = String(auth_pin || auth_key || daily_pin || "").trim();
    if (!providedPin || !verifyDailyPinForRequest(req, providedPin)) {
      return res.status(401).json({
        error: "Daily Internal Auth Key (PIN) tidak valid atau kosong.",
        require_pco: true,
      });
    }

    const cleanReason = String(pco_reason || "").trim();
    if (cleanReason.length < 5) {
      return res.status(400).json({
        error: "Alasan perubahan PCO wajib diisi minimal 5 karakter.",
        require_pco: true,
      });
    }

    const allowedCategories = new Set([
      "SCHEDULE_SHIFT",
      "LOT_SIZE_ADJUSTMENT",
      "CAPACITY_MACHINE_CHANGE",
      "CUSTOMER_MANDATE",
      "OTHER",
    ]);
    const cleanCategory = allowedCategories.has(String(pco_category || "").toUpperCase())
      ? String(pco_category).toUpperCase()
      : "SCHEDULE_SHIFT";

    const actor = getActor(req) || "Supervisor";
    const effectiveLotSize = Math.max(1, Number(lot_size) || Number(project.lot_size) || 10);
    const effectiveFf = Math.max(10, Math.min(150, Number(factory_factor) || Number(project.factory_factor) || 85));
    const effectiveShiftHours = Math.max(1, Math.min(24, Number(shift_hours) || Number(project.shift_hours) || 8));
    const effectiveStartDate = start_date || project.start_date || new Date().toISOString().slice(0, 10);

    const prevSnapshot = captureMasterSetupSnapshot(id);
    const nextRevision = Math.max(1, Number(project.master_revision || 1)) + 1;
    const pcoCountRow = db.prepare(`SELECT COUNT(*) as count FROM planning_change_orders`).get() as any;
    const pcoSeq = String((pcoCountRow?.count || 0) + 1).padStart(4, "0");
    const spkShort = String(project.spk_number || project.id).replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();
    const pcoNumber = `PCO-${new Date().getFullYear()}-${spkShort || "PRJ"}-R${nextRevision}-${pcoSeq}`;
    const pcoId = crypto.randomUUID();

    let newSnapshot!: ReturnType<typeof captureMasterSetupSnapshot>;
    let changesDiff: MasterDiffEntry[] = [];
    let materialResult!: ReturnType<typeof reserveBomAndCreateShortagePrInTx>;

    try {
      db.transaction(() => {
        db.prepare(`
          UPDATE projects
          SET start_date = ?,
              lot_size = ?,
              factory_factor = ?,
              shift_hours = ?,
              planned_completion_date = ?,
              planned_total_hours = ?,
              is_master_set = 1,
              master_status = 'AUTHORIZED',
              master_revision = ?,
              master_locked_by = ?,
              last_pco_number = ?,
              last_pco_at = CURRENT_TIMESTAMP,
              committed_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(
          effectiveStartDate,
          effectiveLotSize,
          effectiveFf,
          effectiveShiftHours,
          planned_completion_date || project.planned_completion_date || null,
          Number(planned_total_hours) || Number(project.planned_total_hours) || 0,
          nextRevision,
          actor,
          pcoNumber,
          id
        );

        persistProcessConfigsInTx(id, Number(project.qty) || 1, effectiveFf, process_configs || []);

        newSnapshot = captureMasterSetupSnapshot(id);
        changesDiff = computeMasterSetupDiff(prevSnapshot, newSnapshot);
        if (changesDiff.length === 0) {
          throw new Error("__PCO_NO_CHANGES__");
        }

        materialResult = reserveBomAndCreateShortagePrInTx(project, id, effectiveStartDate, actor);
      })();
    } catch (txErr: any) {
      if (txErr?.message === "__PCO_NO_CHANGES__") {
        return res.status(400).json({
          error: "Tidak ada perubahan parameter yang terdeteksi dibandingkan Master Plan aktif. Ubah minimal satu parameter sebelum mengotorisasi PCO.",
        });
      }
      throw txErr;
    }

    // 2. Partial WOT Recalculation — Protect Running/Completed WOTs, Regenerate ONLY Unstarted Remaining Qty
    const wotResult = await syncWotsWithProtection(project, id, effectiveLotSize);

    // 3. Auto-Sync PLANNED Procurement Waves & Flag Drift on Locked PO/PR Waves
    const scheduleOrLotChanged = changesDiff.some((d) =>
      ["start_date", "planned_completion_date", "lot_size"].includes(d.field)
    );
    const { procurementWaveSync, procurementDriftAlert } = syncProcurementWavesAndFlagDrift(id, actor, {
      pcoNumber,
      pcoReason: cleanReason,
      scheduleChanged: scheduleOrLotChanged,
    });

    const impactSummary = {
      protected_wots_count: wotResult.protected_wots_count,
      replaced_unstarted_wots_count: wotResult.replaced_unstarted_wots_count,
      regenerated_wots_count: wotResult.regenerated_wots_count,
      protected_qty: wotResult.protected_qty,
      remaining_qty: wotResult.remaining_qty,
      procurement_synced_waves: Number(
        (procurementWaveSync as any)?.synced_waves_count || (procurementWaveSync as any)?.synced_waves || 0
      ),
      procurement_drift_alert: procurementDriftAlert,
    };

    // 4. Persist Immutable PCO Audit Record
    db.prepare(`
      INSERT INTO planning_change_orders (
        id, pco_number, project_id, revision_number, category, reason,
        requested_by, authorized_by, authorized_at,
        previous_snapshot_json, new_snapshot_json, changes_diff_json, impact_summary_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?)
    `).run(
      pcoId,
      pcoNumber,
      id,
      nextRevision,
      cleanCategory,
      cleanReason,
      actor,
      actor,
      JSON.stringify(prevSnapshot),
      JSON.stringify(newSnapshot),
      JSON.stringify(changesDiff),
      JSON.stringify(impactSummary)
    );

    logAudit(
      actor,
      "PCO_AUTHORIZED",
      "PROJECT",
      id,
      `${pcoNumber} (Rev ${nextRevision}) authorized by ${actor} [${cleanCategory}]: ${cleanReason}. Modified ${changesDiff.length} field(s); protected ${wotResult.protected_wots_count} active WOT(s), regenerated ${wotResult.regenerated_wots_count} unstarted WOT(s).`
    );

    invalidatePlanningCache();
    emitProductionUpdate("PCO_COMMITTED", {
      project_id: id,
      pco_number: pcoNumber,
      master_revision: nextRevision,
      start_date: effectiveStartDate,
      wots_count: wotResult.wots.length,
      changes_count: changesDiff.length,
      procurement_wave_sync: procurementWaveSync,
      procurement_drift_alert: procurementDriftAlert,
    });

    const wotNote =
      wotResult.protected_wots_count > 0
        ? ` ${wotResult.protected_wots_count} WOT berjalan dilindungi; ${wotResult.regenerated_wots_count} WOT sisa diperbarui.`
        : ` ${wotResult.wots.length} WOT QR tag disinkronkan.`;
    const driftNote = procurementDriftAlert?.has_drift
      ? ` Peringatan drift dikirim ke Procurement [${procurementDriftAlert.plan_code}].`
      : impactSummary.procurement_synced_waves > 0
      ? ` ${impactSummary.procurement_synced_waves} Procurement Wave PLANNED ikut tersinkron.`
      : "";

    res.json({
      ok: true,
      pco_number: pcoNumber,
      master_status: "AUTHORIZED",
      master_revision: nextRevision,
      message: `${pcoNumber} (Rev ${nextRevision}) diotorisasi & Master Plan dikunci kembali.${wotNote}${driftNote}`,
      changes_diff: changesDiff,
      impact_summary: impactSummary,
      wots: wotResult.wots,
      start_date: effectiveStartDate,
      planned_completion_date: planned_completion_date || project.planned_completion_date || null,
      reserved_items: materialResult.reservedItemsDetail,
      auto_prs_created: materialResult.autoPrsCreatedDetail,
      procurement_wave_sync: procurementWaveSync,
      procurement_drift_alert: procurementDriftAlert,
      material_sync: {
        reserved_items_count: materialResult.reservedItemsCount,
        shortage_items_count: materialResult.shortageItemsCount,
        generated_pr_id: materialResult.autoGeneratedPrId,
        generated_pr_number: materialResult.autoGeneratedPrNumber,
      },
    });
  } catch (err: any) {
    console.error("Error committing PCO:", err);
    res.status(500).json({ error: err.message || "Failed to commit Planning Change Order" });
  }
});


// Tactical Control 1: Machine Reroute & Failover Switch
oeeRouter.post("/api/production/control/machine-reroute", (req, res) => {
  try {
    const { project_id, bop_id, new_machine_id, resolve_active_ndp, notes } = req.body;
    if (!bop_id) return res.status(400).json({ error: "bop_id is required" });

    const machine = new_machine_id
      ? (db.prepare(`SELECT * FROM items WHERE id = ?`).get(new_machine_id) as any)
      : null;

    db.transaction(() => {
      db.prepare(`
        UPDATE bill_of_processes
        SET assigned_machine_id = ?,
            machine_id = ?,
            status = CASE WHEN status = 'PAUSED' THEN 'RUNNING' ELSE status END
        WHERE id = ?
      `).run(new_machine_id || null, new_machine_id || null, bop_id);

      if (resolve_active_ndp) {
        db.prepare(`
          UPDATE notice_to_down_processes
          SET status = 'RESOLVED',
              resumed_at = CURRENT_TIMESTAMP,
              resolution_notes = ?
          WHERE bop_id = ? AND status = 'ACTIVE'
        `).run(
          notes || `Failover rerouted to machine ${machine?.item_code || new_machine_id || "Manual Workstation"}`,
          bop_id
        );
      }
    })();

    invalidatePlanningCache();
    emitProductionUpdate("MACHINE_REROUTED", { project_id, bop_id, new_machine_id });
    res.json({
      ok: true,
      message: `Process rerouted to ${machine ? `[${machine.item_code}] ${machine.name}` : "Backup Workstation"} successfully.`,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Tactical Control 2: Lot Split & Partial Transfer (Split WOT)
oeeRouter.post("/api/production/control/split-wot", async (req, res) => {
  try {
    const { wot_id, split_qty, target_bop_id, operator_name } = req.body;
    const parentWot = db.prepare(`SELECT * FROM work_order_tickets WHERE id = ?`).get(wot_id) as any;
    if (!parentWot) return res.status(404).json({ error: "Parent WOT not found" });

    const splitAmount = Number(split_qty);
    const currentQty = Number(parentWot.qty) || 0;
    if (!splitAmount || splitAmount <= 0 || splitAmount >= currentQty) {
      return res.status(400).json({
        error: `Split quantity must be between 1 and ${Math.max(1, currentQty - 1)}.`,
      });
    }

    const remainingQty = currentQty - splitAmount;
    const childSeq = (Number(parentWot.split_sequence) || 0) + 1;
    const childWotNumber = `${parentWot.wot_number}-S${childSeq}`;
    const childWotId = `wot_split_${Date.now().toString(36)}`;

    const qrInfo = await generateSignedWotQr({
      id: childWotId,
      wot_number: childWotNumber,
      project_id: parentWot.project_id,
      bop_id: target_bop_id || parentWot.current_bop_id || parentWot.bop_id || "BOP",
      station_id: parentWot.station_id || "STN-01",
      qty: splitAmount,
    });

    db.transaction(() => {
      db.prepare(`
        UPDATE work_order_tickets
        SET qty = ?, split_sequence = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(remainingQty, childSeq, parentWot.id);

      db.prepare(`
        INSERT INTO work_order_tickets (
          id, wot_number, lot_number, project_id, bop_id, current_bop_id, station_id, machine_id,
          qty, good_units, reject_units, rework_units, status, parent_wot_id, split_sequence,
          qr_code_string, qr_signature, qr_code_data_url, last_scanned_by, last_scanned_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'IN_PROGRESS', ?, 0, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      `).run(
        childWotId,
        childWotNumber,
        childWotNumber,
        parentWot.project_id,
        target_bop_id || parentWot.bop_id,
        target_bop_id || parentWot.current_bop_id,
        parentWot.station_id,
        parentWot.machine_id,
        splitAmount,
        splitAmount,
        parentWot.id,
        qrInfo.qrString,
        qrInfo.signature,
        qrInfo.qrDataUrl,
        operator_name || getActor(req) || "Supervisor"
      );

      if (target_bop_id) {
        db.prepare(`
          UPDATE bill_of_processes
          SET status = 'RUNNING', actual_start_date = COALESCE(actual_start_date, CURRENT_TIMESTAMP)
          WHERE id = ?
        `).run(target_bop_id);
      }
    })();

    emitProductionUpdate("WOT_SPLIT", {
      project_id: parentWot.project_id,
      parent_wot_id: parentWot.id,
      child_wot_id: childWotId,
      child_wot_number: childWotNumber,
      split_qty: splitAmount,
    });

    res.json({
      ok: true,
      child_wot: {
        id: childWotId,
        wot_number: childWotNumber,
        qty: splitAmount,
        qr_code_data_url: qrInfo.qrDataUrl,
        qr_code_string: qrInfo.qrString,
      },
      message: `Split ${splitAmount} units into ${childWotNumber} (${remainingQty} units remain on ${parentWot.wot_number}).`,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});


// Tactical Control 4: Inline Overtime & Shift Boost Injection
oeeRouter.post("/api/production/control/shift-boost", (req, res) => {
  try {
    const { project_id, bop_id, extra_hours, boost_date, reason, authorized_by } = req.body;
    if (!project_id) return res.status(400).json({ error: "project_id is required" });

    const hours = Math.max(1, Math.min(16, Number(extra_hours) || 2));
    const dateStr = boost_date || new Date().toISOString().slice(0, 10);

    db.transaction(() => {
      if (bop_id) {
        db.prepare(`
          UPDATE bill_of_processes
          SET overtime_hours = COALESCE(overtime_hours, 0) + ?
          WHERE id = ?
        `).run(hours, bop_id);
      }

      db.prepare(`
        UPDATE projects
        SET shift_hours = MIN(24, COALESCE(shift_hours, 8) + ?)
        WHERE id = ?
      `).run(hours, project_id);

      try {
        db.prepare(`
          INSERT INTO project_overtime_schedules (
            id, project_id, station_id, date, overtime_hours, reason, status, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?)
        `).run(
          `OT-${Date.now()}`,
          project_id,
          bop_id || "ALL",
          dateStr,
          hours,
          reason || "Shop Floor Bottleneck Recovery Boost",
          authorized_by || getActor(req) || "Production Lead"
        );
      } catch (e) {}
    })();

    invalidatePlanningCache();
    emitProductionUpdate("SHIFT_BOOST_INJECTED", { project_id, bop_id, extra_hours: hours });
    res.json({
      ok: true,
      message: `+${hours}h Overtime / Shift Boost injected successfully.`,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Shop Floor Communication Hub Endpoints
oeeRouter.get("/api/production/projects/:id/communications", (req, res) => {
  try {
    const { id } = req.params;
    const threads = db.prepare(`
      SELECT * FROM production_process_threads
      WHERE project_id = ?
      ORDER BY is_pinned DESC, created_at DESC
      LIMIT 100
    `).all(id);

    const handovers = db.prepare(`
      SELECT * FROM production_shift_handovers
      WHERE project_id = ?
      ORDER BY created_at DESC
      LIMIT 30
    `).all(id);

    const floorRequests = db.prepare(`
      SELECT * FROM floor_requests
      WHERE project_id = ?
      ORDER BY created_at DESC
      LIMIT 50
    `).all(id);

    res.json({
      ok: true,
      threads,
      handovers,
      floor_requests: floorRequests,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

oeeRouter.post("/api/production/projects/:id/threads", (req, res) => {
  try {
    const { id } = req.params;
    const { bop_id, process_name, wot_id, wot_number, author, role, message, is_pinned } = req.body;
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: "Message cannot be empty" });
    }

    const threadId = `TH-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const sender = author || getActor(req) || "Production User";

    db.prepare(`
      INSERT INTO production_process_threads (
        id, project_id, bop_id, process_name, wot_id, wot_number, author, role, message, is_pinned
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      threadId,
      id,
      bop_id || null,
      process_name || "General Floor",
      wot_id || null,
      wot_number || null,
      sender,
      role || "PRODUCTION",
      String(message).trim(),
      is_pinned ? 1 : 0
    );

    const created = db.prepare(`SELECT * FROM production_process_threads WHERE id = ?`).get(threadId);
    emitProductionUpdate("NEW_PROCESS_THREAD", { project_id: id, thread: created });
    res.json({ ok: true, thread: created });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

oeeRouter.put("/api/production/threads/:threadId/pin", (req, res) => {
  try {
    const { threadId } = req.params;
    const existing = db.prepare(`SELECT * FROM production_process_threads WHERE id = ?`).get(threadId) as any;
    if (!existing) return res.status(404).json({ error: "Thread message not found" });

    const nextPin = existing.is_pinned ? 0 : 1;
    db.prepare(`UPDATE production_process_threads SET is_pinned = ? WHERE id = ?`).run(nextPin, threadId);
    emitProductionUpdate("THREAD_PIN_UPDATED", { project_id: existing.project_id, threadId, is_pinned: nextPin });
    res.json({ ok: true, is_pinned: nextPin });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

oeeRouter.post("/api/production/projects/:id/shift-handover", (req, res) => {
  try {
    const { id } = req.params;
    const { shift, outgoing_lead, incoming_lead, summary, pinned_alerts } = req.body;
    if (!summary || !String(summary).trim()) {
      return res.status(400).json({ error: "Handover summary is required" });
    }

    const handoverId = `SH-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const sender = outgoing_lead || getActor(req) || "Shift Supervisor";

    db.prepare(`
      INSERT INTO production_shift_handovers (
        id, project_id, shift, outgoing_lead, incoming_lead, summary, pinned_alerts, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
    `).run(
      handoverId,
      id,
      shift || "SHIFT_1",
      sender,
      incoming_lead || "Next Shift Lead",
      String(summary).trim(),
      pinned_alerts || null
    );

    const created = db.prepare(`SELECT * FROM production_shift_handovers WHERE id = ?`).get(handoverId);
    emitProductionUpdate("NEW_SHIFT_HANDOVER", { project_id: id, handover: created });
    res.json({ ok: true, handover: created });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Cross-Project Schedule & Resource Contention Matrix for Setup & Master
oeeRouter.get("/api/production/cross-project-schedule", (req, res) => {
  try {
    const excludeProjectId = String(req.query.exclude_project_id || "");
    const activeProjects = db.prepare(`
      SELECT p.*
      FROM projects p
      WHERE p.status NOT IN ('COMPLETED', 'CANCELLED', 'FINISHED', 'CLOSED', 'PENDING_NTP', 'INTERNAL_OVERHEAD')
        AND p.id NOT IN ('CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL')
        AND UPPER(COALESCE(p.name, '')) NOT LIKE '%CONSUMABLE%'
        AND UPPER(COALESCE(p.name, '')) NOT LIKE '%TRANSPORTATION%'
        AND UPPER(COALESCE(p.name, '')) NOT LIKE '%OTHER PROCUREMENT%'
        AND UPPER(COALESCE(p.name, '')) NOT LIKE '%OTHERS PROCUREMENT%'
        AND UPPER(COALESCE(p.name, '')) NOT LIKE '%GENERAL PROCUREMENT%'
        AND p.deleted_at IS NULL AND p.archived_at IS NULL
      ORDER BY COALESCE(p.start_date, p.created_at) ASC
    `).all() as any[];

    const allSteps = db.prepare(`
      SELECT b.*, i.item_code as machine_code, i.name as machine_name,
             COALESCE(ps.station_name, s.station_name) as station_name,
             COALESCE(ps.station_code, s.station_code) as station_code
      FROM bill_of_processes b
      LEFT JOIN items i ON (b.assigned_machine_id = i.id OR b.machine_id = i.id)
      LEFT JOIN project_stations ps ON b.station_id = ps.id
      LEFT JOIN stations s ON b.station_id = s.id
      WHERE b.node_type IS NULL OR UPPER(b.node_type) NOT IN ('PRODUCT', 'START', 'END')
      ORDER BY b.step_sequence ASC
    `).all() as any[];

    const activeNdps = db.prepare(`
      SELECT * FROM notice_to_down_processes WHERE status = 'ACTIVE'
    `).all() as any[];

    const projectSchedules = activeProjects.map((proj: any) => {
      const steps = allSteps.filter((s: any) => s.project_id === proj.id);
      const completedSteps = steps.filter((s: any) => s.status === "COMPLETED").length;
      const runningSteps = steps.filter((s: any) => s.status === "RUNNING");
      const progressPct = steps.length > 0 ? Math.round((completedSteps / steps.length) * 100) : 0;

      const qty = Math.max(1, Number(proj.qty) || 10);
      const ff = Math.max(20, Number(proj.factory_factor) || 85) / 100;
      const shiftHrs = Math.max(1, Number(proj.shift_hours) || 8);

      const totalHours = steps.reduce((sum: number, st: any) => {
        const ct = Number(st.cycle_time_minutes) || 20;
        const mp = Math.max(1, Number(st.manpower_count) || 1);
        return sum + (ct * qty) / (mp * ff * 60);
      }, 0);

      const estDays = Math.max(1, Math.ceil(totalHours / shiftHrs));
      const startDate = proj.start_date || new Date(proj.created_at || Date.now()).toISOString().slice(0, 10);
      const estEndDateObj = new Date(startDate);
      estEndDateObj.setDate(estEndDateObj.getDate() + estDays);
      const estEndDate = proj.planned_completion_date || estEndDateObj.toISOString().slice(0, 10);

      const assignedMachines = Array.from(
        new Set(
          steps
            .map((s: any) => s.assigned_machine_id || s.machine_id)
            .filter(Boolean)
        )
      );

      const assignedStations = Array.from(
        new Set(
          steps
            .map((s: any) => s.station_id)
            .filter(Boolean)
        )
      );

      const projNdps = activeNdps.filter((n: any) => n.project_id === proj.id);

      return {
        id: proj.id,
        name: proj.name,
        spk_number: proj.spk_number || proj.id,
        customer: proj.customer || "Internal",
        status: proj.status,
        urgency: proj.urgency || "NORMAL",
        qty,
        uom: proj.uom || "UNIT",
        lot_size: Number(proj.lot_size) || 10,
        factory_factor: Number(proj.factory_factor) || 85,
        start_date: startDate,
        estimated_end_date: estEndDate,
        due_date: proj.due_date || proj.end_date || estEndDate,
        total_hours: Number(totalHours.toFixed(1)),
        estimated_days: estDays,
        progress_pct: progressPct,
        total_steps: steps.length,
        completed_steps: completedSteps,
        running_steps: runningSteps.map((r: any) => ({
          id: r.id,
          process_name: r.process_name,
          station_id: r.station_id,
          machine_id: r.assigned_machine_id || r.machine_id,
          machine_code: r.machine_code,
        })),
        assigned_machines: assignedMachines,
        assigned_stations: assignedStations,
        active_ndps_count: projNdps.length,
        is_current_project: proj.id === excludeProjectId,
        steps: steps.map((s: any) => ({
          id: s.id,
          process_name: s.process_name,
          step_sequence: s.step_sequence,
          status: s.status,
          station_id: s.station_id,
          station_name: s.station_name || s.station_id,
          machine_id: s.assigned_machine_id || s.machine_id,
          machine_code: s.machine_code,
          machine_name: s.machine_name,
          cycle_time_minutes: Number(s.cycle_time_minutes) || 20,
        })),
      };
    });

    res.json({
      ok: true,
      projects: projectSchedules,
      concurrent_projects: projectSchedules.filter((p: any) => !p.is_current_project),
    });
  } catch (err: any) {
    console.error("Error in cross-project-schedule:", err);
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// WOT-CENTRIC STATION AUTO-ORCHESTRATION & DUAL WIP FLOW ENGINE (Rules 11.1 & 11.2)
// ============================================================================

