import { Router } from "express";
import db from "../../db/database.ts";
import { syncCollectionToFirestore, deleteDocFromFirestore } from "../../db/firebaseSync.ts";
import crypto from "crypto";
import QRCode from "qrcode";
import { requireRole, getActor } from "../../middleware/auth.ts";
import { logAudit } from "../../utils/audit.ts";
import { isValidDailyAuthKey, verifyFcBodOverride } from "../../utils/auth.ts";
import { syncProjectGanttTasks } from "../../utils/ganttHelpers.ts";
import { generateSignedWotQr, verifyAndParseWotQr, signWotPayload } from "../../utils/qrCrypto.ts";
import { recalculateProjectFinancialSummary } from "../../services/projectHppService.ts";
import { postProductionFinishJournal } from "../../utils/accountingBridge.ts";
import { calculateTieredOvertimePay } from "../../services/hrisCalculationService.ts";
import { calculateWotCycleEstimation, computeStationManpowerBalancing } from "../../utils/weeklyOperationCycle.ts";

import {
  emitProductionUpdate,
  autoResolveDownstreamProductNodes,
  invalidatePlanningCache,
  autoStartDownstreamProcesses,
} from "./productionRouteHelpers.ts";

import { evaluateProjectScmSupplyGate, backflushBomConsumptionForUnits } from "./cuttingRoutes.ts";
import { resolveStepStationKey, runStationAutoOrchestration } from "./assemblyRoutes.ts";


export const processQcRouter = Router();

// ============================================================================
// BOP-INTEGRATED PROCESS QUALITY CONTROL (IPQC, FAI, NCR, COPQ & FPY)
// ============================================================================
export function ensureQcProcessTables() {
  db.prepare(`
    CREATE TABLE IF NOT EXISTS qc_bop_inspections (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      bop_id TEXT NOT NULL,
      wot_id TEXT,
      lot_number TEXT,
      station_name TEXT,
      process_name TEXT,
      step_sequence INTEGER DEFAULT 1,
      inspection_type TEXT DEFAULT 'IPQC',
      parameter_name TEXT NOT NULL,
      nominal_spec TEXT,
      tolerance_spec TEXT,
      measured_value TEXT,
      uom TEXT DEFAULT 'mm',
      sample_size INTEGER DEFAULT 5,
      passed_qty INTEGER DEFAULT 5,
      defect_qty INTEGER DEFAULT 0,
      disposition TEXT DEFAULT 'PASSED',
      checklist_json TEXT,
      inspector_name TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  db.prepare(`
    CREATE TABLE IF NOT EXISTS qc_ncr_logs (
      id TEXT PRIMARY KEY,
      ncr_number TEXT UNIQUE NOT NULL,
      project_id TEXT NOT NULL,
      bop_id TEXT,
      wot_id TEXT,
      lot_number TEXT,
      station_name TEXT,
      process_name TEXT,
      defect_category TEXT NOT NULL,
      severity TEXT DEFAULT 'MAJOR',
      affected_qty INTEGER DEFAULT 1,
      disposition_action TEXT DEFAULT 'REWORK',
      root_cause TEXT,
      corrective_action TEXT,
      estimated_copq_idr REAL DEFAULT 0,
      status TEXT DEFAULT 'OPEN',
      reported_by TEXT,
      resolved_by TEXT,
      resolved_at DATETIME,
      replacement_pr_id TEXT,
      replacement_pr_number TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();

  try {
    const ncrCols = db.prepare("PRAGMA table_info(qc_ncr_logs)").all() as any[];
    const ncrColNames = new Set(ncrCols.map((c) => c.name));
    if (!ncrColNames.has("replacement_pr_id")) {
      db.prepare("ALTER TABLE qc_ncr_logs ADD COLUMN replacement_pr_id TEXT").run();
    }
    if (!ncrColNames.has("replacement_pr_number")) {
      db.prepare("ALTER TABLE qc_ncr_logs ADD COLUMN replacement_pr_number TEXT").run();
    }
  } catch (_) {}
}

/**
 * Helper to trigger BOM Material Shortage alert to PPIC and create a Draft Replacement PR
 * whenever units are scrapped during Process QC or NCR disposition.
 */
function createScrapMaterialReplacementPr(params: {
  projectId: string;
  bopStepId?: string | null;
  stationName: string;
  scrapQty: number;
  reasonRef: string;
  actor: string;
}): { prId: string | null; prNumber: string | null } {
  const { projectId, bopStepId, stationName, scrapQty, reasonRef, actor } = params;
  if (!projectId || scrapQty <= 0) return { prId: null, prNumber: null };

  try {
    // 1. Log Notice to Down Process / PPIC Material Shortage Alert
    const ndpId = `NDP-SCRAP-${Date.now().toString(36).toUpperCase()}`;
    db.prepare(`
      INSERT INTO notice_to_down_processes (
        id, project_id, bop_id, station_name, reason_category, reason_detail, status, reported_by
      ) VALUES (?, ?, ?, ?, 'MATERIAL_SHORTAGE', ?, 'ACTIVE', ?)
    `).run(
      ndpId,
      projectId,
      bopStepId || null,
      stationName,
      `[QC SCRAP REPLENISHMENT] ${scrapQty} PCS scrapped at ${stationName} (${reasonRef}). Material replacement required for PPIC/Purchasing.`,
      actor
    );

    // 2. Check Project BOM to generate Replacement Purchase Request (PR)
    const bomItems = db.prepare(`
      SELECT b.item_id, b.dimension, b.spec, b.required_qty, COALESCE(b.unit_price, i.unit_price, 0) as unit_price
      FROM boms b
      LEFT JOIN items i ON b.item_id = i.id
      WHERE b.project_id = ?
    `).all(projectId) as any[];

    if (bomItems.length === 0) {
      return { prId: null, prNumber: null };
    }

    const prId = `PR-SCRAP-${Date.now().toString(36).toUpperCase()}`;
    const prNumber = `PR-SCRAP-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${Math.floor(100 + Math.random() * 900)}`;
    const expectedDate = new Date(Date.now() + 5 * 86400000).toISOString().split("T")[0];

    let totalEstCost = 0;
    for (const bi of bomItems) {
      const repQty = Math.max(1, Math.ceil(Number(bi.required_qty || 1) * scrapQty));
      totalEstCost += repQty * Number(bi.unit_price || 0);
    }

    db.prepare(`
      INSERT INTO purchase_requests (
        id, pr_number, project_id, expected_delivery_date, total_estimated_cost,
        status, urgency, remarks, category
      ) VALUES (?, ?, ?, ?, ?, 'DRAFTED', 'URGENT', ?, 'PROJECT')
    `).run(
      prId,
      prNumber,
      projectId,
      expectedDate,
      totalEstCost,
      `Auto-generated Replacement PR from QC Scrap (${scrapQty} PCS @ ${stationName} - ${reasonRef})`
    );

    const insertPrItem = db.prepare(`
      INSERT INTO pr_items (id, pr_id, item_id, dimension, spec, expected_delivery_date, qty, unit_price, revision_note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const bi of bomItems) {
      const repQty = Math.max(1, Math.ceil(Number(bi.required_qty || 1) * scrapQty));
      insertPrItem.run(
        `PRI-SCRAP-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
        prId,
        bi.item_id,
        bi.dimension || null,
        bi.spec || null,
        expectedDate,
        repQty,
        Number(bi.unit_price || 0),
        `QC Scrap Replacement (${reasonRef})`
      );
    }

    return { prId, prNumber };
  } catch (err) {
    console.error("Failed to create scrap replacement PR:", err);
    return { prId: null, prNumber: null };
  }
}

processQcRouter.get(
  "/api/qc/process-hub",
  requireRole(["QA_QC", "PRODUCTION", "PPIC", "ENGINEERING", "FC", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      ensureQcProcessTables();
      const nonMfgIds = ["CONSUMABLE", "TRANSPORTATION", "OTHERS", "GENERAL"];

      const rawProjects = db.prepare(`
        SELECT p.*,
               (SELECT fgr_number FROM finish_good_records f WHERE f.project_id = p.id ORDER BY f.created_at DESC LIMIT 1) as fgr_number
        FROM projects p
        WHERE p.deleted_at IS NULL
          AND p.status NOT IN ('CANCELLED', 'INTERNAL_OVERHEAD')
        ORDER BY p.created_at DESC
      `).all() as any[];

      const mfgProjects = rawProjects.filter((p) => {
        const uId = String(p.id || "").toUpperCase();
        const uName = String(p.name || "").toUpperCase();
        return (
          !nonMfgIds.includes(uId) &&
          !uName.includes("CONSUMABLE") &&
          !uName.includes("TRANSPORTATION") &&
          !uName.includes("OTHER PROCUREMENT") &&
          !uName.includes("GENERAL PROCUREMENT") &&
          p.bop_status === "AUTHORIZED"
        );
      });

      const allBopSteps = db.prepare(`
        SELECT b.*,
               COALESCE(s.station_name, ps.station_name, b.work_center_name, 'Station ' || COALESCE(b.step_sequence, 1)) as resolved_station_name
        FROM bill_of_processes b
        LEFT JOIN stations s ON (b.station_id = s.id OR b.station_id = s.station_code)
        LEFT JOIN production_stations ps ON b.station_id = ps.id
        WHERE COALESCE(UPPER(b.node_type), 'PROCESS') NOT IN ('PRODUCT', 'START', 'END')
        ORDER BY b.step_sequence ASC
      `).all() as any[];

      const allWots = db.prepare(`
        SELECT * FROM work_order_tickets ORDER BY created_at ASC
      `).all() as any[];

      const rawInspections = db.prepare(`
        SELECT i.*, p.name as project_name, p.spk_number
        FROM qc_bop_inspections i
        LEFT JOIN projects p ON i.project_id = p.id
        ORDER BY i.created_at DESC
        LIMIT 300
      `).all() as any[];

      const inspections = rawInspections.map((i) => ({
        ...i,
        bop_step_id: i.bop_id,
        inspected_at: i.created_at,
      }));

      const rawNcrLogs = db.prepare(`
        SELECT n.*, p.name as project_name, p.spk_number
        FROM qc_ncr_logs n
        LEFT JOIN projects p ON n.project_id = p.id
        ORDER BY n.created_at DESC
        LIMIT 200
      `).all() as any[];

      const ncrLogs = rawNcrLogs.map((n) => ({
        ...n,
        bop_step_id: n.bop_id,
        defect_qty: Number(n.affected_qty) || 1,
        cost_of_poor_quality: Number(n.estimated_copq_idr) || 0,
      }));

      // Build enriched project list with BOP steps & WOTs
      let totalBopStepsCount = 0;
      let faiApprovedBopCount = 0;

      const enrichedProjects = mfgProjects.map((proj) => {
        const targetProjQty = Number(proj.qty) || 1;
        const steps = allBopSteps
          .filter(
            (b) =>
              b.project_id === proj.id ||
              (proj.spk_number && b.project_id === proj.spk_number)
          )
          .map((step) => {
            const stepInspections = inspections.filter((i) => i.bop_id === step.id);
            const stepNcrs = ncrLogs.filter((n) => n.bop_id === step.id);
            const faiRecord = stepInspections.find((i) => i.inspection_type === "FAI" && i.disposition === "PASSED");
            const latestInspection = stepInspections[0] || null;
            const resolvedStation = step.resolved_station_name || step.work_center_name || `Station ${step.step_sequence}`;
            const isFaiApproved = Boolean(faiRecord);
            totalBopStepsCount += 1;
            if (isFaiApproved) faiApprovedBopCount += 1;
            return {
              ...step,
              station_name: resolvedStation,
              station_label: resolvedStation,
              target_qty: Number(step.target_qty) || targetProjQty,
              completed_qty: Number(step.completed_qty) || 0,
              rework_qty: Number(step.rework_qty) || 0,
              qc_hold_qty: Number(step.qc_hold_qty) || 0,
              qc_criteria_text:
                step.qc_criteria ||
                "Verify dimensional tolerance (±0.05 mm), surface finish integrity, and zero visual defects per engineering drawing.",
              sop_instruction_text:
                step.sop_instruction ||
                "Follow standard station operating procedure, calibrate measuring gauge prior to cycle, and verify first piece.",
              fai_approved: isFaiApproved,
              fai_inspector: faiRecord?.inspector_name || null,
              inspections_count: stepInspections.length,
              open_ncr_count: stepNcrs.filter((n) => n.status === "OPEN").length,
              latest_disposition: latestInspection?.disposition || null,
              step_inspections: stepInspections,
            };
          });

        const wots = allWots.filter((w) => w.project_id === proj.id);
        const projNcrs = ncrLogs.filter((n) => n.project_id === proj.id);
        const projInspections = inspections.filter((i) => i.project_id === proj.id);
        const openNcrCount = projNcrs.filter((n) => n.status === "OPEN").length;
        const faiCompletedCount = steps.filter((s) => s.fai_approved).length;

        return {
          id: proj.id,
          name: proj.name,
          spk_number: proj.spk_number || proj.id,
          customer_name: proj.customer || proj.customer_name || "Internal Order",
          qty: targetProjQty,
          uom: proj.uom || "PCS",
          lot_size: Number(proj.lot_size) || 10,
          is_master_set: Boolean(proj.is_master_set),
          status: proj.status,
          bop_status: proj.bop_status || "AUTHORIZED",
          due_date: proj.due_date,
          fgr_number: proj.fgr_number || null,
          bop_steps: steps,
          wots,
          inspections_count: projInspections.length,
          open_ncr_count: openNcrCount,
          open_ncrs_count: openNcrCount,
          fai_completed_count: faiCompletedCount,
          total_bop_steps: steps.length,
        };
      });

      // Compute Station FPY & COPQ Analytics
      const stationStatsMap = new Map<
        string,
        {
          station_name: string;
          total_inspected: number;
          total_passed: number;
          total_defects: number;
          open_ncrs: number;
          total_copq_idr: number;
        }
      >();

      allBopSteps.forEach((st) => {
        const sName = st.resolved_station_name || st.work_center_name || "General Station";
        if (!stationStatsMap.has(sName)) {
          stationStatsMap.set(sName, {
            station_name: sName,
            total_inspected: 0,
            total_passed: 0,
            total_defects: 0,
            open_ncrs: 0,
            total_copq_idr: 0,
          });
        }
      });

      inspections.forEach((insp) => {
        const sName = insp.station_name || "General Station";
        const entry = stationStatsMap.get(sName) || {
          station_name: sName,
          total_inspected: 0,
          total_passed: 0,
          total_defects: 0,
          open_ncrs: 0,
          total_copq_idr: 0,
        };
        entry.total_inspected += Math.max(0, Number(insp.sample_size) || 0);
        entry.total_passed += Math.max(0, Number(insp.passed_qty) || 0);
        entry.total_defects += Math.max(0, Number(insp.defect_qty) || 0);
        stationStatsMap.set(sName, entry);
      });

      ncrLogs.forEach((ncr) => {
        const sName = ncr.station_name || "General Station";
        const entry = stationStatsMap.get(sName) || {
          station_name: sName,
          total_inspected: 0,
          total_passed: 0,
          total_defects: 0,
          open_ncrs: 0,
          total_copq_idr: 0,
        };
        if (ncr.status === "OPEN") entry.open_ncrs += 1;
        entry.total_copq_idr += Math.max(0, Number(ncr.estimated_copq_idr) || 0);
        stationStatsMap.set(sName, entry);
      });

      const stationAnalytics = Array.from(stationStatsMap.values()).map((st) => ({
        ...st,
        total_sample: st.total_inspected,
        total_defect: st.total_defects,
        open_ncr: st.open_ncrs,
        copq: st.total_copq_idr,
        fpy_pct:
          st.total_inspected > 0
            ? Number(((st.total_passed / st.total_inspected) * 100).toFixed(1))
            : 100,
      }));

      const totalSampleGlobal = inspections.reduce((s, i) => s + Math.max(0, Number(i.sample_size) || 0), 0);
      const totalPassedGlobal = inspections.reduce((s, i) => s + Math.max(0, Number(i.passed_qty) || 0), 0);
      const overallFpyPct =
        totalSampleGlobal > 0
          ? Number(((totalPassedGlobal / totalSampleGlobal) * 100).toFixed(1))
          : 100;
      const openNcrGlobal = ncrLogs.filter((n) => n.status === "OPEN").length;
      const totalCopqGlobal = ncrLogs.reduce((s, n) => s + Math.max(0, Number(n.estimated_copq_idr) || 0), 0);

      res.json({
        ok: true,
        projects: enrichedProjects,
        inspections,
        ncr_logs: ncrLogs,
        station_analytics: stationAnalytics,
        summary: {
          active_mfg_projects_count: enrichedProjects.filter((p) => p.status !== "COMPLETED").length,
          total_bop_steps_count: totalBopStepsCount,
          fai_approved_bop_count: faiApprovedBopCount,
          total_inspections_count: inspections.length,
          overall_fpy_pct: overallFpyPct,
          open_ncr_count: openNcrGlobal,
          total_ncr_count: ncrLogs.length,
          total_copq: totalCopqGlobal,
        },
      });
    } catch (err: any) {
      console.error("Failed to load QC Process Hub:", err);
      res.status(500).json({ error: err.message || "Failed to load QC Process Hub" });
    }
  }
);

processQcRouter.post(
  "/api/qc/bop-inspections",
  requireRole(["QA_QC", "ENGINEERING", "PRODUCTION", "FC", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      ensureQcProcessTables();
      const {
        project_id,
        bop_id,
        bop_step_id,
        wot_id,
        lot_number,
        station_name,
        process_name,
        step_sequence,
        inspection_type = "IPQC",
        parameter_name,
        nominal_spec,
        tolerance_spec,
        measured_value,
        uom = "mm",
        sample_size = 5,
        passed_qty = 5,
        defect_qty = 0,
        disposition = "PASSED",
        checklist_items = [],
        notes,
      } = req.body;

      const resolvedBopId = bop_id || bop_step_id;

      if (!project_id || !resolvedBopId || !parameter_name) {
        return res.status(400).json({ error: "project_id, bop_step_id, and parameter_name are required" });
      }

      const stepRow = db.prepare(`
        SELECT b.*, COALESCE(s.station_name, ps.station_name, b.work_center_name, 'Station ' || COALESCE(b.step_sequence, 1)) as resolved_station_name
        FROM bill_of_processes b
        LEFT JOIN stations s ON (b.station_id = s.id OR b.station_id = s.station_code)
        LEFT JOIN production_stations ps ON b.station_id = ps.id
        WHERE b.id = ?
      `).get(resolvedBopId) as any;

      const wotRow = wot_id
        ? (db.prepare("SELECT lot_number FROM work_order_tickets WHERE id = ?").get(wot_id) as any)
        : null;

      const actor = getActor(req) || "QA/QC Inspector";
      const id = `QCI-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const finalStationName = station_name || stepRow?.resolved_station_name || "Shop Floor Station";
      const finalProcessName = process_name || stepRow?.process_name || "Process Step";
      const finalSequence = Number(step_sequence) || Number(stepRow?.step_sequence) || 1;
      const finalLotNumber = lot_number || wotRow?.lot_number || null;

      db.transaction(() => {
        db.prepare(`
          INSERT INTO qc_bop_inspections (
            id, project_id, bop_id, wot_id, lot_number, station_name, process_name, step_sequence,
            inspection_type, parameter_name, nominal_spec, tolerance_spec, measured_value, uom,
            sample_size, passed_qty, defect_qty, disposition, checklist_json, inspector_name, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          project_id,
          resolvedBopId,
          wot_id || null,
          finalLotNumber,
          finalStationName,
          finalProcessName,
          finalSequence,
          inspection_type,
          parameter_name,
          nominal_spec || "-",
          tolerance_spec || "±0.05",
          measured_value || "-",
          uom,
          Number(sample_size) || 1,
          Number(passed_qty) || 0,
          Number(defect_qty) || 0,
          disposition,
          JSON.stringify(checklist_items || []),
          actor,
          notes || null
        );

        if (Number(defect_qty) > 0) {
          if (disposition === "REWORK" || disposition === "REJECTED") {
            db.prepare(`
              UPDATE bill_of_processes
              SET rework_qty = COALESCE(rework_qty, 0) + ?
              WHERE id = ?
            `).run(Number(defect_qty), resolvedBopId);
          } else if (disposition === "HOLD" || disposition === "SCRAP") {
            db.prepare(`
              UPDATE bill_of_processes
              SET qc_hold_qty = COALESCE(qc_hold_qty, 0) + ?
              WHERE id = ?
            `).run(Number(defect_qty), resolvedBopId);
          }
        }

        // Lock WOT if FAI failed or disposition is REJECTED / HOLD
        if (disposition === "REJECTED" || disposition === "HOLD") {
          if (wot_id) {
            db.prepare(`
              UPDATE work_order_tickets
              SET status = 'ON_HOLD'
              WHERE id = ? AND status NOT IN ('COMPLETED', 'FINISHED')
            `).run(wot_id);
          } else if (stepRow?.station_id) {
            db.prepare(`
              UPDATE work_order_tickets
              SET status = 'ON_HOLD'
              WHERE project_id = ? AND station_id = ? AND status NOT IN ('COMPLETED', 'FINISHED')
            `).run(project_id, stepRow.station_id);
          }
        }
      })();

      logAudit(
        actor,
        "QC_BOP_INSPECTION",
        "BOP_INSPECTION",
        id,
        `Logged ${inspection_type} inspection on ${finalProcessName} (${parameter_name}): ${disposition}`
      );

      res.json({
        ok: true,
        id,
        message: `${inspection_type} inspection recorded (${disposition}).`,
      });
    } catch (err: any) {
      console.error("Failed to record BOP inspection:", err);
      res.status(500).json({ error: err.message || "Failed to record BOP inspection" });
    }
  }
);

processQcRouter.post(
  "/api/qc/ncr",
  requireRole(["QA_QC", "ENGINEERING", "PRODUCTION", "FC", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      ensureQcProcessTables();
      const {
        project_id,
        bop_id,
        bop_step_id,
        wot_id,
        lot_number,
        station_name,
        process_name,
        defect_category,
        severity = "MAJOR",
        affected_qty,
        defect_qty,
        disposition_action = "REWORK",
        root_cause,
        corrective_action,
        estimated_copq_idr,
        cost_of_poor_quality,
      } = req.body;

      if (!project_id || !defect_category) {
        return res.status(400).json({ error: "project_id and defect_category are required" });
      }

      const resolvedBopId = bop_id || bop_step_id || null;
      const resolvedQty = Math.max(1, Number(affected_qty ?? defect_qty) || 1);
      const resolvedCopq = Math.max(0, Number(estimated_copq_idr ?? cost_of_poor_quality) || 0);

      const stepRow = resolvedBopId
        ? (db.prepare(`
            SELECT b.*, COALESCE(s.station_name, ps.station_name, b.work_center_name, 'Station ' || COALESCE(b.step_sequence, 1)) as resolved_station_name
            FROM bill_of_processes b
            LEFT JOIN stations s ON (b.station_id = s.id OR b.station_id = s.station_code)
            LEFT JOIN production_stations ps ON b.station_id = ps.id
            WHERE b.id = ?
          `).get(resolvedBopId) as any)
        : null;

      const wotRow = wot_id
        ? (db.prepare("SELECT lot_number FROM work_order_tickets WHERE id = ?").get(wot_id) as any)
        : null;

      const actor = getActor(req) || "QA/QC Inspector";
      const id = `NCR-${Date.now().toString(36).toUpperCase()}`;
      const ncrNumber = `NCR-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(100 + Math.random() * 900)}`;
      const resolvedStationName = station_name || stepRow?.resolved_station_name || "Shop Floor Station";

      let replacementPrInfo: { prId: string | null; prNumber: string | null } = {
        prId: null,
        prNumber: null,
      };

      db.transaction(() => {
        if (disposition_action === "SCRAP" && resolvedQty > 0) {
          replacementPrInfo = createScrapMaterialReplacementPr({
            projectId: project_id,
            bopStepId: resolvedBopId,
            stationName: resolvedStationName,
            scrapQty: resolvedQty,
            reasonRef: ncrNumber,
            actor,
          });
        }

        db.prepare(`
          INSERT INTO qc_ncr_logs (
            id, ncr_number, project_id, bop_id, wot_id, lot_number, station_name, process_name,
            defect_category, severity, affected_qty, disposition_action, root_cause, corrective_action,
            estimated_copq_idr, status, reported_by, replacement_pr_id, replacement_pr_number
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?)
        `).run(
          id,
          ncrNumber,
          project_id,
          resolvedBopId,
          wot_id || null,
          lot_number || wotRow?.lot_number || null,
          resolvedStationName,
          process_name || stepRow?.process_name || "General Process",
          defect_category,
          severity,
          resolvedQty,
          disposition_action,
          root_cause || null,
          corrective_action || null,
          resolvedCopq,
          actor,
          replacementPrInfo.prId,
          replacementPrInfo.prNumber
        );

        if (resolvedBopId && resolvedQty > 0) {
          if (disposition_action === "REWORK") {
            db.prepare(`
              UPDATE bill_of_processes
              SET rework_qty = COALESCE(rework_qty, 0) + ?
              WHERE id = ?
            `).run(resolvedQty, resolvedBopId);
          } else if (disposition_action === "SCRAP" || disposition_action === "HOLD") {
            db.prepare(`
              UPDATE bill_of_processes
              SET qc_hold_qty = COALESCE(qc_hold_qty, 0) + ?
              WHERE id = ?
            `).run(resolvedQty, resolvedBopId);
          }
        }

        // Lock WOT in Shop Floor when NCR is issued
        if (wot_id) {
          db.prepare(`
            UPDATE work_order_tickets
            SET status = 'ON_HOLD'
            WHERE id = ? AND status NOT IN ('COMPLETED', 'FINISHED')
          `).run(wot_id);
        } else if (stepRow?.station_id) {
          db.prepare(`
            UPDATE work_order_tickets
            SET status = 'ON_HOLD'
            WHERE project_id = ? AND station_id = ? AND status NOT IN ('COMPLETED', 'FINISHED')
          `).run(project_id, stepRow.station_id);
        }
      })();

      logAudit(
        actor,
        "CREATE_NCR",
        "NCR",
        id,
        `Issued Non-Conformance Report ${ncrNumber} (${defect_category} - ${disposition_action})${replacementPrInfo.prNumber ? ` -> Auto-PR ${replacementPrInfo.prNumber}` : ""}`
      );

      res.json({
        ok: true,
        id,
        ncr_number: ncrNumber,
        replacement_pr_number: replacementPrInfo.prNumber,
        message: replacementPrInfo.prNumber
          ? `NCR ${ncrNumber} created (${disposition_action}). Auto-triggered PPIC Shortage & Replacement PR ${replacementPrInfo.prNumber}.`
          : `NCR ${ncrNumber} created with disposition: ${disposition_action}. Station WOT locked pending resolution.`,
      });
    } catch (err: any) {
      console.error("Failed to create NCR:", err);
      res.status(500).json({ error: err.message || "Failed to create NCR" });
    }
  }
);

processQcRouter.post(
  "/api/qc/ncr/:id/resolve",
  requireRole(["QA_QC", "ENGINEERING", "PRODUCTION", "FC", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      ensureQcProcessTables();
      const { id } = req.params;
      const { corrective_action } = req.body;
      const actor = getActor(req) || "QA/QC Inspector";

      const ncr = db.prepare("SELECT * FROM qc_ncr_logs WHERE id = ?").get(id) as any;
      if (!ncr) {
        return res.status(404).json({ error: "NCR record not found" });
      }

      db.transaction(() => {
        db.prepare(`
          UPDATE qc_ncr_logs
          SET status = 'RESOLVED',
              corrective_action = COALESCE(?, corrective_action),
              resolved_by = ?,
              resolved_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(corrective_action || null, actor, id);

        const restoreQty = Math.max(0, Number(ncr.affected_qty) || 0);
        if (ncr.bop_id && restoreQty > 0 && ncr.status === "OPEN") {
          if (ncr.disposition_action === "REWORK") {
            db.prepare(`
              UPDATE bill_of_processes
              SET rework_qty = MAX(0, COALESCE(rework_qty, 0) - ?)
              WHERE id = ?
            `).run(restoreQty, ncr.bop_id);
          } else if (ncr.disposition_action === "HOLD" || ncr.disposition_action === "SCRAP") {
            db.prepare(`
              UPDATE bill_of_processes
              SET qc_hold_qty = MAX(0, COALESCE(qc_hold_qty, 0) - ?)
              WHERE id = ?
            `).run(restoreQty, ncr.bop_id);
          }
        }

        // Unlock WOTs if no other OPEN NCR remains on this project/BOP step
        const remainingOpen = db.prepare(`
          SELECT COUNT(*) as cnt FROM qc_ncr_logs
          WHERE project_id = ? AND COALESCE(bop_id, '') = COALESCE(?, '') AND status = 'OPEN' AND id != ?
        `).get(ncr.project_id, ncr.bop_id || "", id) as { cnt: number };

        if ((remainingOpen?.cnt || 0) === 0) {
          if (ncr.wot_id) {
            db.prepare(`
              UPDATE work_order_tickets
              SET status = 'IN_PROGRESS'
              WHERE id = ? AND status = 'ON_HOLD'
            `).run(ncr.wot_id);
          } else if (ncr.project_id) {
            db.prepare(`
              UPDATE work_order_tickets
              SET status = 'IN_PROGRESS'
              WHERE project_id = ? AND status = 'ON_HOLD'
            `).run(ncr.project_id);
          }
        }
      })();

      logAudit(actor, "RESOLVE_NCR", "NCR", id, `Resolved NCR ${ncr.ncr_number} and restored station WOT/BOP hold quantities`);
      res.json({
        ok: true,
        message: `NCR ${ncr.ncr_number} marked as RESOLVED, Rework/Hold quantities restored, and WOT unlocked.`,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to resolve NCR" });
    }
  }
);




