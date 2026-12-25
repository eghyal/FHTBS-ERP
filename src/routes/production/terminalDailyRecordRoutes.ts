import { Router } from "express";
import crypto from "crypto";
import db from "../../db/database.ts";
import { requireRole, getActor } from "../../middleware/auth.ts";
import { emitProductionUpdate, invalidatePlanningCache } from "./productionRouteHelpers.ts";
import { computePlanVsActual } from "../../services/planVsActualService.ts";

export const terminalDailyRecordRouter = Router();

// GET /api/production/plan-vs-actual/:projectId - Unified PPIC Plan vs Shop Floor Actual comparison
terminalDailyRecordRouter.get("/api/production/plan-vs-actual/:projectId", (req, res) => {
  try {
    const { projectId } = req.params;
    const result = computePlanVsActual(projectId);
    res.json(result);
  } catch (err: any) {
    console.error("Failed to compute plan vs actual:", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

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

// GET /api/production/terminal/projects/:projectId/scope-options - Hierarchy nodes for Project -> WOT -> Station -> Process
terminalDailyRecordRouter.get(
  "/api/production/terminal/projects/:projectId/scope-options",
  (req, res) => {
    try {
      const { projectId } = req.params;
      const project = db
        .prepare("SELECT id, name, spk_number, qty, status FROM projects WHERE id = ?")
        .get(projectId) as any;
      if (!project) {
        return res.status(404).json({ ok: false, error: "Project not found" });
      }

      const wots = db
        .prepare(
          `SELECT id, lot_number, wot_number, COALESCE(NULLIF(wot_number, ''), NULLIF(lot_number, ''), id) AS display_wot_number,
                  status, qty, current_station_id, current_process_id
           FROM work_order_tickets
           WHERE project_id = ? AND COALESCE(UPPER(status), '') NOT IN ('CANCELLED', 'VOID')
           ORDER BY lot_number ASC, created_at ASC`,
        )
        .all(projectId) as any[];

      const stations = db
        .prepare(
          `SELECT id, station_code, station_name, station_sequence
           FROM project_stations
           WHERE project_id = ?
           ORDER BY station_sequence ASC, station_name ASC`,
        )
        .all(projectId) as any[];

      const processes = db
        .prepare(
          `SELECT b.id, b.process_name, b.step_sequence, b.station_id, b.standard_hours, b.status, b.progress,
                  COALESCE(ps.station_name, b.station_id) AS station_name,
                  ps.station_code
           FROM bill_of_processes b
           LEFT JOIN project_stations ps ON b.station_id = ps.id
           WHERE b.project_id = ?
             AND COALESCE(UPPER(b.node_type), 'PROCESS') = 'PROCESS'
           ORDER BY b.step_sequence ASC`,
        )
        .all(projectId) as any[];

      res.json({
        ok: true,
        project,
        wots,
        stations,
        processes,
      });
    } catch (err: any) {
      console.error("Failed to fetch scope options:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  },
);

// GET /api/production/scope-rollup/:projectId - Compute weighted progress rollup (Process -> Station -> WOT -> Project)
terminalDailyRecordRouter.get("/api/production/scope-rollup/:projectId", (req, res) => {
  try {
    const { projectId } = req.params;
    const project = db
      .prepare("SELECT id, name, spk_number, qty, status FROM projects WHERE id = ?")
      .get(projectId) as any;
    if (!project) {
      return res.status(404).json({ ok: false, error: "Project not found" });
    }

    const processes = db
      .prepare(
        `SELECT b.id, b.process_name, b.step_sequence, b.station_id, b.standard_hours, b.status, b.progress,
                COALESCE(ps.station_name, b.station_id, 'Unassigned Station') AS station_name
         FROM bill_of_processes b
         LEFT JOIN project_stations ps ON b.station_id = ps.id
         WHERE b.project_id = ?
           AND COALESCE(UPPER(b.node_type), 'PROCESS') = 'PROCESS'
         ORDER BY b.step_sequence ASC`,
      )
      .all(projectId) as any[];

    const stations = db
      .prepare(
        `SELECT id, station_code, station_name, station_sequence
         FROM project_stations
         WHERE project_id = ?
         ORDER BY station_sequence ASC, station_name ASC`,
      )
      .all(projectId) as any[];

    const wots = db
      .prepare(
        `SELECT id, COALESCE(NULLIF(wot_number, ''), NULLIF(lot_number, ''), id) AS display_wot_number,
                status, qty, good_units, current_station_id, current_process_id
         FROM work_order_tickets
         WHERE project_id = ?
           AND COALESCE(UPPER(status), '') NOT IN ('CANCELLED', 'VOID')
         ORDER BY lot_number ASC, created_at ASC`,
      )
      .all(projectId) as any[];

    const records = db
      .prepare(
        `SELECT id, project_id, wot_id, station_id, process_step_id, COALESCE(scope, 'WOT') AS scope,
                progress_pct, blocker_flag, has_issue, escalated_ndp_id, record_date, created_at
         FROM wot_daily_records
         WHERE project_id = ?
         ORDER BY record_date DESC, created_at DESC`,
      )
      .all(projectId) as any[];

    // Latest reported progress & blocker counts per entity
    const latestProcessProgress = new Map<string, number>();
    const latestStationProgress = new Map<string, number>();
    const latestWotProgress = new Map<string, number>();
    let latestProjectProgress: number | null = null;
    let activeBlockersCount = 0;

    for (const r of records) {
      if ((Number(r.blocker_flag) === 1 || Number(r.has_issue) === 1) && !r.escalated_ndp_id) {
        activeBlockersCount += 1;
      }
      const pct =
        r.progress_pct !== null && r.progress_pct !== undefined && Number.isFinite(Number(r.progress_pct))
          ? Math.max(0, Math.min(100, Number(r.progress_pct)))
          : null;
      if (pct === null) continue;
      const scope = String(r.scope || "WOT").toUpperCase();
      if (scope === "PROCESS" && r.process_step_id && !latestProcessProgress.has(r.process_step_id)) {
        latestProcessProgress.set(r.process_step_id, pct);
      } else if (scope === "STATION" && r.station_id && !latestStationProgress.has(r.station_id)) {
        latestStationProgress.set(r.station_id, pct);
      } else if (scope === "WOT" && r.wot_id && !latestWotProgress.has(r.wot_id)) {
        latestWotProgress.set(r.wot_id, pct);
      } else if (scope === "PROJECT" && latestProjectProgress === null) {
        latestProjectProgress = pct;
      }
    }

    const processRollups = processes.map((p) => {
      const statusUpper = String(p.status || "PENDING").toUpperCase();
      const fallbackPct = statusUpper === "COMPLETED" ? 100 : Number(p.progress || 0);
      const progressPct = latestProcessProgress.get(p.id) ?? fallbackPct;
      const weightHours = Math.max(1, Number(p.standard_hours || 1));
      const blockers = records.filter(
        (r) => r.process_step_id === p.id && Number(r.blocker_flag || r.has_issue) === 1 && !r.escalated_ndp_id,
      ).length;
      return {
        process_step_id: p.id,
        process_name: p.process_name,
        station_id: p.station_id || null,
        station_name: p.station_name,
        weight_hours: weightHours,
        progress_pct: Number(progressPct.toFixed(1)),
        blockers_count: blockers,
      };
    });

    const stationMap = new Map<string, { id: string; station_code: string | null; station_name: string }>();
    stations.forEach((s) => stationMap.set(s.id, s));
    processRollups.forEach((p) => {
      if (p.station_id && !stationMap.has(p.station_id)) {
        stationMap.set(p.station_id, { id: p.station_id, station_code: null, station_name: p.station_name });
      }
    });

    const stationRollups = Array.from(stationMap.values()).map((st) => {
      const children = processRollups.filter((p) => p.station_id === st.id);
      const totalWeight = children.reduce((acc, c) => acc + c.weight_hours, 0);
      const weightedChildPct =
        totalWeight > 0
          ? children.reduce((acc, c) => acc + c.progress_pct * c.weight_hours, 0) / totalWeight
          : null;
      const directStationPct = latestStationProgress.get(st.id) ?? null;
      const effectivePct =
        weightedChildPct !== null ? weightedChildPct : directStationPct !== null ? directStationPct : 0;
      const stationBlockers = records.filter(
        (r) => r.station_id === st.id && Number(r.blocker_flag || r.has_issue) === 1 && !r.escalated_ndp_id,
      ).length;
      return {
        station_id: st.id,
        station_code: st.station_code,
        station_name: st.station_name,
        process_count: children.length,
        weight_hours: Math.max(1, totalWeight || 1),
        progress_pct: Number(effectivePct.toFixed(1)),
        blockers_count: stationBlockers,
      };
    });

    const wotRollups = wots.map((w) => {
      const statusUpper = String(w.status || "").toUpperCase();
      const done = statusUpper === "COMPLETED" || statusUpper === "FINISHED";
      const pct = done ? 100 : latestWotProgress.get(w.id) ?? (statusUpper === "RUNNING" ? 50 : 0);
      return {
        wot_id: w.id,
        display_wot_number: w.display_wot_number,
        status: w.status,
        qty: Math.max(1, Number(w.qty || 1)),
        progress_pct: Number(pct.toFixed(1)),
      };
    });

    let projectProgressPct = 0;
    if (stationRollups.length > 0) {
      const stWeight = stationRollups.reduce((a, s) => a + s.weight_hours, 0);
      projectProgressPct =
        stWeight > 0
          ? stationRollups.reduce((a, s) => a + s.progress_pct * s.weight_hours, 0) / stWeight
          : 0;
    } else if (wotRollups.length > 0) {
      const wotWeight = wotRollups.reduce((a, w) => a + w.qty, 0);
      projectProgressPct =
        wotWeight > 0
          ? wotRollups.reduce((a, w) => a + w.progress_pct * w.qty, 0) / wotWeight
          : 0;
    } else if (latestProjectProgress !== null) {
      projectProgressPct = latestProjectProgress;
    }

    res.json({
      ok: true,
      project_id: project.id,
      project_name: project.name,
      project_progress_pct: Number(projectProgressPct.toFixed(1)),
      direct_project_progress_pct: latestProjectProgress,
      total_records_count: records.length,
      active_blockers_count: activeBlockersCount,
      counts_by_scope: {
        PROJECT: records.filter((r) => String(r.scope || "WOT").toUpperCase() === "PROJECT").length,
        WOT: records.filter((r) => String(r.scope || "WOT").toUpperCase() === "WOT").length,
        STATION: records.filter((r) => String(r.scope || "WOT").toUpperCase() === "STATION").length,
        PROCESS: records.filter((r) => String(r.scope || "WOT").toUpperCase() === "PROCESS").length,
      },
      stations: stationRollups,
      processes: processRollups,
      wots: wotRollups,
    });
  } catch (err: any) {
    console.error("Failed to compute hierarchical scope rollup:", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// List Daily Records chronologically for a Project (supports optional scope/wot/station/process filters)
terminalDailyRecordRouter.get(
  "/api/production/terminal/projects/:projectId/daily-records",
  (req, res) => {
    try {
      const { projectId } = req.params;
      const scopeFilter =
        typeof req.query.scope === "string" && req.query.scope.trim() && req.query.scope !== "ALL"
          ? req.query.scope.trim().toUpperCase()
          : null;
      const wotFilter =
        typeof req.query.wot_id === "string" && req.query.wot_id.trim()
          ? req.query.wot_id.trim()
          : null;
      const stationFilter =
        typeof req.query.station_id === "string" && req.query.station_id.trim()
          ? req.query.station_id.trim()
          : null;
      const processFilter =
        typeof req.query.process_step_id === "string" && req.query.process_step_id.trim()
          ? req.query.process_step_id.trim()
          : null;

      const records = db
        .prepare(
          `
          SELECT
            dr.*,
            COALESCE(dr.scope, 'WOT') AS scope,
            COALESCE(ps.station_name, b.station_id) AS station_name,
            b.process_name AS process_name,
            b.step_sequence AS process_step_sequence,
            COALESCE(NULLIF(w.wot_number, ''), NULLIF(w.lot_number, ''), dr.wot_number) AS display_wot_number,
            n.ndp_number,
            n.status AS ndp_status,
            n.severity AS ndp_severity
          FROM wot_daily_records dr
          LEFT JOIN work_order_tickets w ON dr.wot_id = w.id
          LEFT JOIN bill_of_processes b ON dr.process_step_id = b.id
          LEFT JOIN project_stations ps ON COALESCE(dr.station_id, b.station_id) = ps.id
          LEFT JOIN notice_to_down_processes n ON dr.escalated_ndp_id = n.id
          WHERE dr.project_id = ?
            AND (? IS NULL OR COALESCE(UPPER(dr.scope), 'WOT') = ?)
            AND (? IS NULL OR dr.wot_id = ?)
            AND (? IS NULL OR dr.station_id = ?)
            AND (? IS NULL OR dr.process_step_id = ?)
          ORDER BY dr.record_date DESC, dr.created_at DESC
          LIMIT 150
          `,
        )
        .all(
          projectId,
          scopeFilter,
          scopeFilter,
          wotFilter,
          wotFilter,
          stationFilter,
          stationFilter,
          processFilter,
          processFilter,
        ) as any[];

      res.json({ ok: true, data: records, records });
    } catch (err: any) {
      console.error("Failed to fetch project daily records:", err);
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
            COALESCE(dr.scope, 'WOT') AS scope,
            COALESCE(ps.station_name, b.station_id) AS station_name,
            b.process_name AS process_name,
            b.step_sequence AS process_step_sequence,
            n.ndp_number,
            n.status AS ndp_status,
            n.severity AS ndp_severity
          FROM wot_daily_records dr
          LEFT JOIN bill_of_processes b ON dr.process_step_id = b.id
          LEFT JOIN project_stations ps ON COALESCE(dr.station_id, b.station_id) = ps.id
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

// Create a Daily Record across any Scope (PROJECT | WOT | STATION | PROCESS)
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
        scope: rawScope,
        record_date,
        activity,
        issue,
        station_id,
        process_step_id,
        progress_pct,
        attachments_json,
        blocker_flag,
        reported_by,
      } = req.body || {};

      const validScopes = new Set(["PROJECT", "WOT", "STATION", "PROCESS"]);
      const requestedScope = rawScope ? String(rawScope).trim().toUpperCase() : wot_id ? "WOT" : "PROJECT";
      const normalizedScope = validScopes.has(requestedScope) ? requestedScope : "WOT";

      const cleanDate = String(record_date || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return res.status(400).json({ error: "Record date must use YYYY-MM-DD format." });
      }
      const cleanActivity = String(activity || "").trim();
      if (!cleanActivity) {
        return res.status(400).json({ error: "Activity is required." });
      }

      let wot: any = null;
      if (wot_id) {
        wot = db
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
      }

      if (normalizedScope === "WOT" && !wot) {
        return res.status(400).json({ error: "Please select a WOT for WOT-level daily records." });
      }
      if (normalizedScope === "STATION" && !station_id) {
        return res.status(400).json({ error: "Please select a Station for Station-level daily records." });
      }
      if (normalizedScope === "PROCESS" && !process_step_id) {
        return res.status(400).json({ error: "Please select a Process step for Process-level daily records." });
      }

      const resolvedProjectId = String(project_id || wot?.project_id || "").trim();
      if (!resolvedProjectId) {
        return res.status(400).json({ error: "project_id is required." });
      }

      const projectRow = db
        .prepare("SELECT id, spk_number FROM projects WHERE id = ?")
        .get(resolvedProjectId) as any;
      if (!projectRow) {
        return res.status(404).json({ error: "Project not found." });
      }

      let resolvedStationId = station_id || wot?.current_station_id || null;
      const resolvedProcessStepId = process_step_id || (normalizedScope === "PROCESS" ? wot?.current_process_id || wot?.current_bop_id : null) || null;
      if (resolvedProcessStepId && !resolvedStationId) {
        const bopRow = db
          .prepare("SELECT station_id FROM bill_of_processes WHERE id = ?")
          .get(resolvedProcessStepId) as { station_id?: string | null } | undefined;
        if (bopRow?.station_id) resolvedStationId = bopRow.station_id;
      }

      const resolvedWotNumber = wot ? wot.wot_number || wot.lot_number || wot.id : null;
      const resolvedWoNumber = String(wo_number || wot?.resolved_wo_number || projectRow.spk_number || "").trim() || null;
      const cleanIssue = typeof issue === "string" && issue.trim() ? issue.trim() : null;
      const cleanBlocker = blocker_flag ? 1 : 0;
      const hasIssue = cleanIssue || cleanBlocker ? 1 : 0;
      const numericProgress =
        progress_pct !== undefined && progress_pct !== null && progress_pct !== "" && Number.isFinite(Number(progress_pct))
          ? Math.max(0, Math.min(100, Number(progress_pct)))
          : null;
      const serializedAttachments = Array.isArray(attachments_json)
        ? JSON.stringify(attachments_json)
        : typeof attachments_json === "string" && attachments_json.trim()
          ? attachments_json
          : "[]";
      const actor = String(reported_by || getActor(req) || "Shop Floor Operator").trim();
      const recordId = `DR-${crypto.randomUUID()}`;

      db.transaction(() => {
        db.prepare(
          `
          INSERT INTO wot_daily_records (
            id, project_id, wot_id, wo_number, wot_number, scope,
            record_date, activity, issue, has_issue,
            station_id, process_step_id, progress_pct, attachments_json, blocker_flag,
            reported_by, idempotency_key,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          `,
        ).run(
          recordId,
          resolvedProjectId,
          wot ? wot.id : null,
          resolvedWoNumber,
          resolvedWotNumber,
          normalizedScope,
          cleanDate,
          cleanActivity,
          cleanIssue,
          hasIssue,
          resolvedStationId,
          resolvedProcessStepId,
          numericProgress,
          serializedAttachments,
          cleanBlocker,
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
          wot ? wot.id : null,
          resolvedStationId,
          resolvedProcessStepId || wot?.current_process_id || wot?.current_bop_id || null,
          wot?.machine_id || null,
          actor,
          JSON.stringify({
            record_id: recordId,
            scope: normalizedScope,
            record_date: cleanDate,
            wot_number: resolvedWotNumber,
            wo_number: resolvedWoNumber,
            station_id: resolvedStationId,
            process_step_id: resolvedProcessStepId,
            progress_pct: numericProgress,
            blocker_flag: Boolean(cleanBlocker),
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
        scope: normalizedScope,
        wot_id: wot ? wot.id : null,
        wot_number: resolvedWotNumber,
        station_id: resolvedStationId,
        process_step_id: resolvedProcessStepId,
        progress_pct: numericProgress,
        blocker_flag: Boolean(cleanBlocker),
        has_issue: Boolean(hasIssue),
        record_date: cleanDate,
      });

      res.status(201).json({
        ok: true,
        success: true,
        message: hasIssue
          ? `Daily record (${normalizedScope}) and issue/blocker saved.`
          : `Daily record (${normalizedScope}) saved.`,
        record: created,
        data: created,
      });
    } catch (err: any) {
      console.error("Failed to create daily record:", err);
      res.status(500).json({ error: err.message });
    }
  },
);

// Batch Create Process-Scoped Daily Records in a single atomic transaction
terminalDailyRecordRouter.post(
  "/api/production/terminal/daily-records/batch",
  requireRole(TERMINAL_ROLES),
  (req, res) => {
    try {
      const {
        project_id,
        wot_id,
        record_date: defaultDate,
        reported_by,
        entries,
      } = req.body || {};

      if (!wot_id) {
        return res.status(400).json({ error: "wot_id is required for process daily records." });
      }
      if (!Array.isArray(entries) || entries.length === 0) {
        return res.status(400).json({ error: "Provide at least one process log entry." });
      }
      if (entries.length > 100) {
        return res.status(400).json({ error: "Maximum 100 entries per batch submission." });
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

      const resolvedProjectId = String(project_id || wot.project_id || "").trim();
      if (!resolvedProjectId) {
        return res.status(400).json({ error: "project_id is required." });
      }

      const cleanDefaultDate = String(defaultDate || "").trim();
      const resolvedWotNumber = wot.wot_number || wot.lot_number || wot.id;
      const resolvedWoNumber = String(wot.resolved_wo_number || wot.spk_number || "").trim() || null;
      const actor = String(reported_by || getActor(req) || "Shop Floor Operator").trim();

      const bopRows = db
        .prepare(
          `SELECT id, station_id, process_name FROM bill_of_processes WHERE project_id = ?`,
        )
        .all(resolvedProjectId) as Array<{ id: string; station_id?: string | null; process_name?: string | null }>;
      const bopById = new Map(bopRows.map((b) => [b.id, b]));

      const preparedEntries: Array<{
        id: string;
        process_step_id: string;
        station_id: string | null;
        record_date: string;
        activity: string;
        issue: string | null;
        has_issue: number;
        blocker_flag: number;
        progress_pct: number | null;
      }> = [];

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i] || {};
        const stepId = String(entry.process_step_id || "").trim();
        if (!stepId) {
          return res.status(400).json({ error: `Entry #${i + 1} is missing process_step_id.` });
        }
        const entryDate = String(entry.record_date || cleanDefaultDate || "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) {
          return res.status(400).json({ error: `Entry #${i + 1} must use YYYY-MM-DD date format.` });
        }
        const cleanAct = String(entry.activity || "").trim();
        if (!cleanAct) {
          return res.status(400).json({ error: `Entry #${i + 1} activity is required.` });
        }
        const bop = bopById.get(stepId);
        const resolvedStationId = entry.station_id || bop?.station_id || wot.current_station_id || null;
        const cleanIssue =
          typeof entry.issue === "string" && entry.issue.trim() ? entry.issue.trim() : null;
        const cleanBlocker = entry.blocker_flag ? 1 : 0;
        const hasIssue = cleanIssue || cleanBlocker ? 1 : 0;
        const numericPct =
          entry.progress_pct !== undefined &&
          entry.progress_pct !== null &&
          entry.progress_pct !== "" &&
          Number.isFinite(Number(entry.progress_pct))
            ? Math.max(0, Math.min(100, Number(entry.progress_pct)))
            : null;

        preparedEntries.push({
          id: `DR-${crypto.randomUUID()}`,
          process_step_id: stepId,
          station_id: resolvedStationId,
          record_date: entryDate,
          activity: cleanAct,
          issue: cleanIssue,
          has_issue: hasIssue,
          blocker_flag: cleanBlocker,
          progress_pct: numericPct,
        });
      }

      const insertRecordStmt = db.prepare(
        `
        INSERT INTO wot_daily_records (
          id, project_id, wot_id, wo_number, wot_number, scope,
          record_date, activity, issue, has_issue,
          station_id, process_step_id, progress_pct, attachments_json, blocker_flag,
          reported_by, idempotency_key,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'PROCESS', ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `,
      );
      const insertLogStmt = db.prepare(
        `
        INSERT INTO production_logs (
          id, log_type, project_id, wot_id, station_id, process_id, machine_id,
          user_id, user_role, device_info, details, timestamp
        ) VALUES (?, 'DAILY_RECORD', ?, ?, ?, ?, ?, ?, 'OPERATOR', 'ShopFloorTerminal', ?, CURRENT_TIMESTAMP)
        `,
      );

      db.transaction(() => {
        for (const item of preparedEntries) {
          insertRecordStmt.run(
            item.id,
            resolvedProjectId,
            wot.id,
            resolvedWoNumber,
            resolvedWotNumber,
            item.record_date,
            item.activity,
            item.issue,
            item.has_issue,
            item.station_id,
            item.process_step_id,
            item.progress_pct,
            item.blocker_flag,
            actor,
          );
          insertLogStmt.run(
            crypto.randomUUID(),
            resolvedProjectId,
            wot.id,
            item.station_id,
            item.process_step_id,
            wot.machine_id || null,
            actor,
            JSON.stringify({
              record_id: item.id,
              scope: "PROCESS",
              batch: true,
              record_date: item.record_date,
              wot_number: resolvedWotNumber,
              wo_number: resolvedWoNumber,
              station_id: item.station_id,
              process_step_id: item.process_step_id,
              progress_pct: item.progress_pct,
              blocker_flag: Boolean(item.blocker_flag),
              activity: item.activity,
              issue: item.issue,
              has_issue: Boolean(item.has_issue),
            }),
          );
        }
      })();

      const createdIds = preparedEntries.map((p) => p.id);
      const placeholders = createdIds.map(() => "?").join(",");
      const createdRecords = db
        .prepare(`SELECT * FROM wot_daily_records WHERE id IN (${placeholders})`)
        .all(...createdIds) as any[];

      for (const item of preparedEntries) {
        emitProductionUpdate("DAILY_RECORD_CREATED", {
          id: item.id,
          project_id: resolvedProjectId,
          scope: "PROCESS",
          wot_id: wot.id,
          wot_number: resolvedWotNumber,
          station_id: item.station_id,
          process_step_id: item.process_step_id,
          progress_pct: item.progress_pct,
          blocker_flag: Boolean(item.blocker_flag),
          has_issue: Boolean(item.has_issue),
          record_date: item.record_date,
        });
      }

      res.status(201).json({
        ok: true,
        success: true,
        created_count: createdRecords.length,
        records: createdRecords,
        data: createdRecords,
        message: `Saved ${createdRecords.length} process daily log${createdRecords.length > 1 ? "s" : ""}.`,
      });
    } catch (err: any) {
      console.error("Failed to batch create daily records:", err);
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
