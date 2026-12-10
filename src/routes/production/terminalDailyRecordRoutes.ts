import { Router } from "express";
import crypto from "crypto";
import db from "../../db/database.ts";
import { requireRole, getActor } from "../../middleware/auth.ts";
import { emitProductionUpdate, invalidatePlanningCache } from "./productionRouteHelpers.ts";

export const terminalDailyRecordRouter = Router();

const TERMINAL_ROLES = [
  "PRODUCTION",
  "PPIC",
  "QA_QC",
  "ENGINEERING",
  "FC",
  "BOD",
  "ADMIN",
  "SUPERADMIN",
];

// List active projects with WOT & Daily Record counters for the Floor Terminal left pane
terminalDailyRecordRouter.get("/api/production/terminal/projects", (req, res) => {
  try {
    const todayStr =
      typeof req.query.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.today)
        ? req.query.today
        : new Date().toISOString().slice(0, 10);

    const projects = db
      .prepare(
        `
        SELECT
          p.id,
          p.name,
          p.spk_number,
          p.customer,
          p.status,
          p.qty,
          p.due_date,
          p.lifecycle_stage,
          (SELECT COUNT(*) FROM work_order_tickets w WHERE w.project_id = p.id) AS total_wots,
          (
            SELECT COUNT(*) FROM work_order_tickets w
            WHERE w.project_id = p.id
              AND COALESCE(UPPER(w.status), 'PLANNED') NOT IN ('COMPLETED', 'FINISHED', 'CANCELLED', 'VOID')
          ) AS active_wots,
          (
            SELECT COUNT(*) FROM work_order_tickets w
            WHERE w.project_id = p.id
              AND UPPER(COALESCE(w.status, '')) IN ('COMPLETED', 'FINISHED')
          ) AS completed_wots,
          (
            SELECT COUNT(*) FROM wot_daily_records dr
            WHERE dr.project_id = p.id AND dr.record_date = ?
          ) AS today_record_count,
          (
            SELECT COUNT(*) FROM wot_daily_records dr
            WHERE dr.project_id = p.id
          ) AS total_record_count,
          (
            SELECT COUNT(*) FROM wot_daily_records dr
            WHERE dr.project_id = p.id AND dr.has_issue = 1
          ) AS issue_count,
          (
            SELECT COUNT(*) FROM wot_daily_records dr
            WHERE dr.project_id = p.id AND dr.has_issue = 1 AND dr.escalated_ndp_id IS NULL
          ) AS open_issue_count
        FROM projects p
        WHERE p.archived_at IS NULL
          AND COALESCE(p.status, '') NOT IN ('PENDING_NTP', 'INTERNAL_OVERHEAD', 'CANCELLED')
          AND p.id NOT IN ('CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL')
          AND UPPER(COALESCE(p.name, '')) NOT LIKE '%CONSUMABLE%'
          AND UPPER(COALESCE(p.name, '')) NOT LIKE '%TRANSPORTATION%'
          AND UPPER(COALESCE(p.name, '')) NOT LIKE '%OTHER PROCUREMENT%'
          AND UPPER(COALESCE(p.name, '')) NOT LIKE '%OTHERS PROCUREMENT%'
          AND UPPER(COALESCE(p.name, '')) NOT LIKE '%GENERAL PROCUREMENT%'
        ORDER BY
          CASE WHEN total_wots > 0 THEN 0 ELSE 1 END ASC,
          active_wots DESC,
          p.due_date ASC,
          p.created_at DESC
        `,
      )
      .all(todayStr) as any[];

    res.json({ ok: true, data: projects, projects });
  } catch (err: any) {
    console.error("Failed to fetch terminal projects:", err);
    res.status(500).json({ error: err.message });
  }
});

// List all WOTs (and linked WO / SPK context) inside a selected Project
terminalDailyRecordRouter.get(
  "/api/production/terminal/projects/:projectId/wots",
  (req, res) => {
    try {
      const { projectId } = req.params;
      const stationFilter =
        typeof req.query.station_id === "string" && req.query.station_id.trim()
          ? req.query.station_id.trim()
          : null;

      const wots = db
        .prepare(
          `
          SELECT
            w.*,
            COALESCE(NULLIF(w.wot_number, ''), NULLIF(w.lot_number, ''), w.id) AS display_wot_number,
            COALESCE(
              NULLIF((
                SELECT wo.wo_number FROM work_orders wo
                WHERE wo.id = w.legacy_wo_id
                   OR (wo.project_id = w.project_id AND (wo.wo_number = w.wot_number OR wo.wo_number = w.lot_number))
                LIMIT 1
              ), ''),
              NULLIF(p.spk_number, '')
            ) AS wo_number,
            p.spk_number,
            p.name AS project_name,
            b.process_name AS current_process_name,
            COALESCE(ps.station_name, b.station_id) AS current_station_name,
            ps.station_code AS current_station_code,
            m.item_code AS machine_code,
            m.name AS machine_name,
            (SELECT COUNT(*) FROM wot_daily_records dr WHERE dr.wot_id = w.id) AS daily_record_count,
            (SELECT COUNT(*) FROM wot_daily_records dr WHERE dr.wot_id = w.id AND dr.has_issue = 1) AS issue_count,
            (SELECT COUNT(*) FROM wot_daily_records dr WHERE dr.wot_id = w.id AND dr.has_issue = 1 AND dr.escalated_ndp_id IS NULL) AS open_issue_count,
            (SELECT MAX(dr.record_date) FROM wot_daily_records dr WHERE dr.wot_id = w.id) AS last_record_date
          FROM work_order_tickets w
          LEFT JOIN projects p ON w.project_id = p.id
          LEFT JOIN bill_of_processes b ON COALESCE(w.current_process_id, w.current_bop_id, w.bop_id) = b.id
          LEFT JOIN project_stations ps ON COALESCE(w.current_station_id, w.station_id, b.station_id) = ps.id
          LEFT JOIN items m ON COALESCE(w.machine_id, b.assigned_machine_id, b.machine_id) = m.id
          WHERE w.project_id = ?
            AND COALESCE(UPPER(w.status), '') NOT IN ('CANCELLED', 'VOID')
            AND (? IS NULL OR COALESCE(w.current_station_id, w.station_id, b.station_id) = ?)
          ORDER BY
            CASE
              WHEN UPPER(COALESCE(w.status, '')) IN ('COMPLETED', 'FINISHED') THEN 1
              ELSE 0
            END ASC,
            w.lot_number ASC,
            w.created_at ASC
          `,
        )
        .all(projectId, stationFilter, stationFilter) as any[];

      res.json({ ok: true, data: wots, wots });
    } catch (err: any) {
      console.error("Failed to fetch project WOTs for terminal:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

// List Daily Records chronologically for a specific WOT
terminalDailyRecordRouter.get(
  "/api/production/terminal/wots/:wotId/daily-records",
  (req, res) => {
    try {
      const { wotId } = req.params;
      const records = db
        .prepare(
          `
          SELECT
            dr.*,
            n.ndp_number,
            n.status AS ndp_status,
            n.severity AS ndp_severity
          FROM wot_daily_records dr
          LEFT JOIN notice_to_down_processes n ON dr.escalated_ndp_id = n.id
          WHERE dr.wot_id = ?
          ORDER BY dr.record_date DESC, dr.created_at DESC
          `,
        )
        .all(wotId) as any[];

      res.json({ ok: true, data: records, records });
    } catch (err: any) {
      console.error("Failed to fetch WOT daily records:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

// Create a Daily Record for a WOT/WO (saves log only; does NOT alter WOT status)
terminalDailyRecordRouter.post(
  "/api/production/terminal/daily-records",
  requireRole(TERMINAL_ROLES),
  (req, res) => {
    try {
      const idempotencyKey = String(req.headers["idempotency-key"] || "").trim() || null;
      if (idempotencyKey) {
        const existing = db
          .prepare("SELECT * FROM wot_daily_records WHERE idempotency_key = ?")
          .get(idempotencyKey) as any;
        if (existing) {
          return res.json({
            ok: true,
            success: true,
            idempotent: true,
            record: existing,
            data: existing,
          });
        }
      }

      const {
        project_id,
        wot_id,
        wo_number,
        record_date,
        activity,
        issue,
        station_id,
        reported_by,
      } = req.body || {};

      if (!wot_id) {
        return res.status(400).json({ error: "Please select a WOT before saving a daily record." });
      }
      const cleanDate = String(record_date || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return res.status(400).json({ error: "Record date must use YYYY-MM-DD format." });
      }
      const cleanActivity = String(activity || "").trim();
      if (!cleanActivity) {
        return res.status(400).json({ error: "Activity is required." });
      }

      const wot = db
        .prepare(
          `
          SELECT
            w.*,
            p.spk_number,
            p.name AS project_name,
            COALESCE(
              NULLIF((
                SELECT wo.wo_number FROM work_orders wo
                WHERE wo.id = w.legacy_wo_id
                   OR (wo.project_id = w.project_id AND (wo.wo_number = w.wot_number OR wo.wo_number = w.lot_number))
                LIMIT 1
              ), ''),
              NULLIF(p.spk_number, '')
            ) AS resolved_wo_number
          FROM work_order_tickets w
          LEFT JOIN projects p ON w.project_id = p.id
          WHERE w.id = ?
          `,
        )
        .get(wot_id) as any;

      if (!wot) {
        return res.status(404).json({ error: "WOT not found." });
      }

      const resolvedProjectId = project_id || wot.project_id;
      const resolvedWotNumber = wot.wot_number || wot.lot_number || wot.id;
      const resolvedWoNumber = String(wo_number || wot.resolved_wo_number || "").trim() || null;
      const cleanIssue = typeof issue === "string" && issue.trim() ? issue.trim() : null;
      const hasIssue = cleanIssue ? 1 : 0;
      const actor = String(reported_by || getActor(req) || "Shop Floor Operator").trim();
      const recordId = `DR-${crypto.randomUUID()}`;

      db.transaction(() => {
        db.prepare(
          `
          INSERT INTO wot_daily_records (
            id, project_id, wot_id, wo_number, wot_number,
            record_date, activity, issue, has_issue,
            station_id, reported_by, idempotency_key,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          `,
        ).run(
          recordId,
          resolvedProjectId,
          wot.id,
          resolvedWoNumber,
          resolvedWotNumber,
          cleanDate,
          cleanActivity,
          cleanIssue,
          hasIssue,
          station_id || wot.current_station_id || null,
          actor,
          idempotencyKey,
        );

        db.prepare(
          `
          INSERT INTO production_logs (
            id, log_type, project_id, wot_id, station_id, process_id, machine_id,
            user_id, user_role, device_info, details, timestamp
          ) VALUES (?, 'DAILY_RECORD', ?, ?, ?, ?, ?, ?, 'OPERATOR', 'ShopFloorTerminal', ?, CURRENT_TIMESTAMP)
          `,
        ).run(
          crypto.randomUUID(),
          resolvedProjectId,
          wot.id,
          station_id || wot.current_station_id || null,
          wot.current_process_id || wot.current_bop_id || null,
          wot.machine_id || null,
          actor,
          JSON.stringify({
            record_id: recordId,
            record_date: cleanDate,
            wot_number: resolvedWotNumber,
            wo_number: resolvedWoNumber,
            activity: cleanActivity,
            issue: cleanIssue,
            has_issue: Boolean(hasIssue),
          }),
        );
      })();

      const created = db
        .prepare("SELECT * FROM wot_daily_records WHERE id = ?")
        .get(recordId) as any;

      emitProductionUpdate("DAILY_RECORD_CREATED", {
        id: recordId,
        project_id: resolvedProjectId,
        wot_id: wot.id,
        wot_number: resolvedWotNumber,
        has_issue: Boolean(hasIssue),
        record_date: cleanDate,
      });

      res.status(201).json({
        ok: true,
        success: true,
        message: hasIssue
          ? `Daily record and issue saved for ${resolvedWotNumber}.`
          : `Daily record saved for ${resolvedWotNumber}.`,
        record: created,
        data: created,
      });
    } catch (err: any) {
      console.error("Failed to create daily record:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

// Consolidated Daily Record Issue feed for the Issue & NDP tab
terminalDailyRecordRouter.get("/api/production/terminal/daily-issues", (req, res) => {
  try {
    const projectId =
      typeof req.query.project_id === "string" && req.query.project_id.trim()
        ? req.query.project_id.trim()
        : null;
    const statusFilter =
      typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "ALL";
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));

    const rows = db
      .prepare(
        `
        SELECT
          dr.*,
          p.name AS project_name,
          p.spk_number,
          COALESCE(NULLIF(w.wot_number, ''), NULLIF(w.lot_number, ''), dr.wot_number) AS display_wot_number,
          w.status AS wot_status,
          w.machine_id,
          COALESCE(ps.station_name, b.station_id) AS station_name,
          b.process_name,
          n.ndp_number,
          n.status AS ndp_status,
          n.severity AS ndp_severity
        FROM wot_daily_records dr
        LEFT JOIN projects p ON dr.project_id = p.id
        LEFT JOIN work_order_tickets w ON dr.wot_id = w.id
        LEFT JOIN bill_of_processes b ON COALESCE(w.current_process_id, w.current_bop_id, w.bop_id) = b.id
        LEFT JOIN project_stations ps ON COALESCE(dr.station_id, w.current_station_id, b.station_id) = ps.id
        LEFT JOIN notice_to_down_processes n ON dr.escalated_ndp_id = n.id
        WHERE dr.has_issue = 1
          AND (? IS NULL OR dr.project_id = ?)
          AND (
            ? = 'ALL'
            OR (? = 'OPEN' AND dr.escalated_ndp_id IS NULL)
            OR (? = 'ESCALATED' AND dr.escalated_ndp_id IS NOT NULL)
          )
        ORDER BY
          CASE WHEN dr.escalated_ndp_id IS NULL THEN 0 ELSE 1 END ASC,
          dr.record_date DESC,
          dr.created_at DESC
        LIMIT ?
        `,
      )
      .all(projectId, projectId, statusFilter, statusFilter, statusFilter, limit) as any[];

    const counts = db
      .prepare(
        `
        SELECT
          COUNT(*) AS total_issues,
          SUM(CASE WHEN escalated_ndp_id IS NULL THEN 1 ELSE 0 END) AS open_issues,
          SUM(CASE WHEN escalated_ndp_id IS NOT NULL THEN 1 ELSE 0 END) AS escalated_issues
        FROM wot_daily_records
        WHERE has_issue = 1
          AND (? IS NULL OR project_id = ?)
        `,
      )
      .get(projectId, projectId) as any;

    res.json({
      ok: true,
      data: rows,
      issues: rows,
      summary: {
        total_issues: Number(counts?.total_issues || 0),
        open_issues: Number(counts?.open_issues || 0),
        escalated_issues: Number(counts?.escalated_issues || 0),
      },
    });
  } catch (err: any) {
    console.error("Failed to fetch consolidated daily issues:", err);
    res.status(500).json({ error: err.message });
  }
});

// Explicit optional button: Mark selected WOT as COMPLETED
terminalDailyRecordRouter.post(
  "/api/production/terminal/wots/:wotId/complete",
  requireRole(TERMINAL_ROLES),
  (req, res) => {
    try {
      const { wotId } = req.params;
      const wot = db
        .prepare("SELECT * FROM work_order_tickets WHERE id = ?")
        .get(wotId) as any;

      if (!wot) {
        return res.status(404).json({ error: "WOT not found." });
      }

      const currentStatus = String(wot.status || "").toUpperCase();
      if (currentStatus === "BLOCKED_NDP") {
        return res.status(409).json({
          error: `WOT [${wot.wot_number || wot.lot_number}] is blocked by an active NDP. Resolve the NDP before marking it completed.`,
        });
      }

      if (currentStatus === "COMPLETED" || currentStatus === "FINISHED") {
        return res.json({
          ok: true,
          success: true,
          already_completed: true,
          wot,
          message: `WOT ${wot.wot_number || wot.lot_number} is already completed.`,
        });
      }

      const actor = String(req.body?.operator_name || getActor(req) || "Shop Floor Operator").trim();
      const notes =
        String(req.body?.notes || "").trim() ||
        "Marked completed from Shop Floor Terminal";
      const targetQty = Math.max(1, Number(wot.qty) || 1);

      db.transaction(() => {
        db.prepare(
          `
          UPDATE work_order_tickets
          SET status = 'COMPLETED',
              completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
              completed_qty = CASE WHEN COALESCE(completed_qty, 0) < ? THEN ? ELSE completed_qty END,
              good_units = CASE WHEN COALESCE(good_units, 0) = 0 THEN ? ELSE good_units END,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
          `,
        ).run(targetQty, targetQty, targetQty, wot.id);

        db.prepare(
          `
          INSERT INTO wot_history (
            id, wot_id, project_id, process_id, station_id, operator_name, completed_at, qty, scrap_qty, notes
          ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, 0, ?)
          `,
        ).run(
          crypto.randomUUID(),
          wot.id,
          wot.project_id,
          wot.current_process_id || wot.current_bop_id || "TERMINAL",
          wot.current_station_id || wot.station_id || null,
          actor,
          targetQty,
          notes,
        );

        db.prepare(
          `
          INSERT INTO wot_travel_logs (
            id, wot_id, event_type, station_id, process_id, machine_id, user_name, metadata
          ) VALUES (?, ?, 'WOT_COMPLETE', ?, ?, ?, ?, ?)
          `,
        ).run(
          crypto.randomUUID(),
          wot.id,
          wot.current_station_id || wot.station_id || null,
          wot.current_process_id || wot.current_bop_id || null,
          wot.machine_id || null,
          actor,
          JSON.stringify({ source: "ShopFloorTerminal_DailyRecord", notes, completed_qty: targetQty }),
        );

        db.prepare(
          `
          INSERT INTO production_logs (
            id, log_type, project_id, wot_id, station_id, process_id, machine_id,
            user_id, user_role, device_info, details, timestamp
          ) VALUES (?, 'WOT_COMPLETED_TERMINAL', ?, ?, ?, ?, ?, ?, 'OPERATOR', 'ShopFloorTerminal', ?, CURRENT_TIMESTAMP)
          `,
        ).run(
          crypto.randomUUID(),
          wot.project_id,
          wot.id,
          wot.current_station_id || wot.station_id || null,
          wot.current_process_id || wot.current_bop_id || null,
          wot.machine_id || null,
          actor,
          JSON.stringify({ wot_number: wot.wot_number || wot.lot_number, notes }),
        );
      })();

      invalidatePlanningCache();
      emitProductionUpdate("WOT_STATUS_CHANGED", {
        wotId: wot.id,
        projectId: wot.project_id,
        status: "COMPLETED",
      });
      emitProductionUpdate("WOT_COMPLETED", {
        wot_id: wot.id,
        project_id: wot.project_id,
      });

      const updatedWot = db
        .prepare("SELECT * FROM work_order_tickets WHERE id = ?")
        .get(wot.id) as any;

      res.json({
        ok: true,
        success: true,
        wot: updatedWot,
        message: `WOT ${wot.wot_number || wot.lot_number} marked as completed.`,
      });
    } catch (err: any) {
      console.error("Failed to mark WOT completed:", err);
      res.status(500).json({ error: err.message });
    }
  },
);
