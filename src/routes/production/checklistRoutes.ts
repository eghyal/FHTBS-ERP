import { Router } from "express";
import crypto from "crypto";
import db from "../../db/database.ts";
import { requireRole, getActor } from "../../middleware/auth.ts";
import { emitProductionUpdate } from "./productionRouteHelpers.ts";

export const checklistRouter = Router();

const SUPERVISOR_ROLES = [
  "SUPERVISOR",
  "MANAGER",
  "ADMIN",
  "SUPERADMIN",
  "PPIC",
  "PRODUCTION",
  "BOD",
  "QA_QC",
];

let lastChecklistSyncAt = 0;
const CHECKLIST_SYNC_COOLDOWN_MS = 15_000;

// Helper to run automated check on missed checklists and 24h escalation
export function syncMissedAndEscalatedChecklists(force = false) {
  const now = Date.now();
  if (!force && now - lastChecklistSyncAt < CHECKLIST_SYNC_COOLDOWN_MS) {
    return;
  }

  try {
    const runSyncTx = db.transaction(() => {
      // 1. Mark past-due open checklists as MISSED
      db.prepare(`
        UPDATE daily_checklists
        SET status = 'MISSED',
            updated_at = CURRENT_TIMESTAMP
        WHERE status IN ('OPEN', 'IN_PROGRESS')
          AND due_at IS NOT NULL
          AND datetime(due_at) < datetime('now')
      `).run();

      // 2. Escalate missed checklists that remain unresolved after 24 hours
      db.prepare(`
        UPDATE daily_checklists
        SET escalated_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE status = 'MISSED'
          AND due_at IS NOT NULL
          AND datetime(due_at) < datetime('now', '-24 hours')
          AND escalated_at IS NULL
      `).run();
    });

    runSyncTx();
    lastChecklistSyncAt = now;
  } catch (err: any) {
    const msg = err?.message || String(err);
    if (!msg.includes("busy executing a query")) {
      console.warn("Failed to sync missed/escalated checklists:", msg);
    }
  }
}

// GET /api/production/checklists - List checklists with filtering and compliance KPIs
checklistRouter.get("/api/production/checklists", (req, res) => {
  try {
    syncMissedAndEscalatedChecklists();

    const {
      project_id,
      wot_id,
      station_id,
      process_step_id,
      scope,
      assigned_to,
      assigned_role,
      target_date,
      status,
      shift,
      priority,
      search,
    } = req.query;

    const conditions: string[] = ["1=1"];
    const params: any[] = [];

    if (typeof project_id === "string" && project_id.trim()) {
      conditions.push("c.project_id = ?");
      params.push(project_id.trim());
    }

    if (typeof wot_id === "string" && wot_id.trim()) {
      conditions.push("c.wot_id = ?");
      params.push(wot_id.trim());
    }

    if (typeof station_id === "string" && station_id.trim()) {
      conditions.push("c.station_id = ?");
      params.push(station_id.trim());
    }

    if (typeof process_step_id === "string" && process_step_id.trim()) {
      conditions.push("c.process_step_id = ?");
      params.push(process_step_id.trim());
    }

    if (typeof scope === "string" && scope.trim() && scope !== "ALL") {
      conditions.push("c.scope = ?");
      params.push(scope.trim());
    }

    if (typeof assigned_to === "string" && assigned_to.trim()) {
      conditions.push("c.assigned_to = ?");
      params.push(assigned_to.trim());
    }

    if (typeof assigned_role === "string" && assigned_role.trim() && assigned_role !== "ALL") {
      conditions.push("(c.assigned_role = ? OR c.assigned_role = 'ALL')");
      params.push(assigned_role.trim());
    }

    if (typeof target_date === "string" && target_date.trim()) {
      conditions.push("c.target_date = ?");
      params.push(target_date.trim());
    }

    if (typeof shift === "string" && shift.trim() && shift !== "ALL") {
      conditions.push("c.shift = ?");
      params.push(shift.trim());
    }

    if (typeof priority === "string" && priority.trim() && priority !== "ALL") {
      conditions.push("c.priority = ?");
      params.push(priority.trim());
    }

    if (typeof status === "string" && status.trim() && status !== "ALL") {
      if (status === "TODAY") {
        const todayStr = new Date().toISOString().slice(0, 10);
        conditions.push("(c.target_date = ? OR date(c.due_at) = ?)");
        params.push(todayStr, todayStr);
      } else if (status === "ACTIVE") {
        conditions.push("c.status IN ('OPEN', 'IN_PROGRESS', 'MISSED')");
      } else if (status === "ESCALATED") {
        conditions.push("c.escalated_at IS NOT NULL");
      } else {
        conditions.push("c.status = ?");
        params.push(status.trim());
      }
    }

    if (typeof search === "string" && search.trim()) {
      conditions.push("(c.title LIKE ? OR c.description LIKE ? OR c.created_by LIKE ? OR c.assigned_to LIKE ?)");
      const term = `%${search.trim()}%`;
      params.push(term, term, term, term);
    }

    const whereClause = conditions.join(" AND ");

    const query = `
      SELECT
        c.*,
        p.name AS project_name,
        p.spk_number,
        w.lot_number AS wot_lot_number,
        s.station_name,
        s.station_code,
        b.process_name AS process_step_name
      FROM daily_checklists c
      LEFT JOIN projects p ON c.project_id = p.id
      LEFT JOIN work_order_tickets w ON c.wot_id = w.id
      LEFT JOIN stations s ON c.station_id = s.id
      LEFT JOIN bill_of_processes b ON c.process_step_id = b.id
      WHERE ${whereClause}
      ORDER BY
        CASE c.priority
          WHEN 'URGENT' THEN 1
          WHEN 'HIGH' THEN 2
          WHEN 'NORMAL' THEN 3
          WHEN 'LOW' THEN 4
          ELSE 5
        END ASC,
        CASE c.status
          WHEN 'MISSED' THEN 1
          WHEN 'OPEN' THEN 2
          WHEN 'IN_PROGRESS' THEN 3
          WHEN 'DONE' THEN 4
          WHEN 'CANCELLED' THEN 5
          ELSE 6
        END ASC,
        c.due_at ASC,
        c.created_at DESC
    `;

    const checklists = db.prepare(query).all(...params) as any[];

    // Calculate aggregated KPIs for the query scope
    const total = checklists.length;
    const done = checklists.filter((c) => c.status === "DONE").length;
    const missed = checklists.filter((c) => c.status === "MISSED").length;
    const open = checklists.filter((c) => c.status === "OPEN" || c.status === "IN_PROGRESS").length;
    const escalated = checklists.filter((c) => !!c.escalated_at).length;
    const compliance_pct = total > 0 ? Math.round((done / total) * 100) : 100;

    res.json({
      ok: true,
      data: checklists,
      checklists,
      summary: {
        total,
        done,
        missed,
        open,
        escalated,
        compliance_pct,
      },
    });
  } catch (err: any) {
    console.error("Failed to fetch checklists:", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/production/checklists/summary - Dedicated summary endpoint for PPIC Telemetry & ShopFloor Alerts
checklistRouter.get("/api/production/checklists/summary", (req, res) => {
  try {
    syncMissedAndEscalatedChecklists();

    const { project_id, target_date } = req.query;
    const todayStr =
      typeof target_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(target_date)
        ? target_date
        : new Date().toISOString().slice(0, 10);

    const conditions: string[] = ["(c.target_date = ? OR date(c.due_at) = ?)"];
    const params: any[] = [todayStr, todayStr];

    if (typeof project_id === "string" && project_id.trim()) {
      conditions.push("c.project_id = ?");
      params.push(project_id.trim());
    }

    const whereClause = conditions.join(" AND ");

    const stats = db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN c.status = 'DONE' THEN 1 ELSE 0 END) AS done,
        SUM(CASE WHEN c.status = 'MISSED' THEN 1 ELSE 0 END) AS missed,
        SUM(CASE WHEN c.status IN ('OPEN', 'IN_PROGRESS') THEN 1 ELSE 0 END) AS open,
        SUM(CASE WHEN c.escalated_at IS NOT NULL THEN 1 ELSE 0 END) AS escalated
      FROM daily_checklists c
      WHERE ${whereClause}
    `).get(...params) as any;

    const total = stats?.total || 0;
    const done = stats?.done || 0;
    const missed = stats?.missed || 0;
    const open = stats?.open || 0;
    const escalated = stats?.escalated || 0;
    const compliance_pct = total > 0 ? Math.round((done / total) * 100) : 100;

    // Get active urgent or missed alerts
    const alerts = db.prepare(`
      SELECT
        c.id, c.title, c.priority, c.status, c.due_at, c.escalated_at,
        c.project_id, c.station_id,
        p.name AS project_name,
        s.station_name
      FROM daily_checklists c
      LEFT JOIN projects p ON c.project_id = p.id
      LEFT JOIN stations s ON c.station_id = s.id
      WHERE ${whereClause}
        AND (c.status = 'MISSED' OR c.priority IN ('URGENT', 'HIGH'))
      ORDER BY c.escalated_at DESC, c.due_at ASC
      LIMIT 10
    `).all(...params);

    res.json({
      ok: true,
      summary: {
        date: todayStr,
        total,
        done,
        missed,
        open,
        escalated,
        compliance_pct,
      },
      alerts,
    });
  } catch (err: any) {
    console.error("Failed to fetch checklists summary:", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/production/checklists - Create new daily checklist (SPV / Manager / PPIC / Admin)
checklistRouter.post(
  "/api/production/checklists",
  requireRole(SUPERVISOR_ROLES),
  (req, res) => {
    try {
      const actor = getActor(req) || "Supervisor";
      const {
        title,
        description,
        project_id,
        wot_id,
        station_id,
        process_step_id,
        scope = "PROCESS",
        assigned_to,
        assigned_role = "ALL",
        due_at,
        shift = "SHIFT_1",
        frequency = "DAILY",
        target_date,
        priority = "NORMAL",
      } = req.body;

      if (!title || typeof title !== "string" || !title.trim()) {
        return res.status(400).json({ ok: false, error: "Judul checklist wajib diisi" });
      }

      const id = "chk_" + crypto.randomBytes(8).toString("hex");
      const defaultTargetDate = target_date || new Date().toISOString().slice(0, 10);

      db.prepare(`
        INSERT INTO daily_checklists (
          id, title, description, project_id, wot_id, station_id,
          process_step_id, scope, assigned_to, assigned_role, created_by,
          due_at, shift, frequency, target_date, priority, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')
      `).run(
        id,
        title.trim(),
        description?.trim() || null,
        project_id || null,
        wot_id || null,
        station_id || null,
        process_step_id || null,
        scope,
        assigned_to || null,
        assigned_role,
        actor,
        due_at || null,
        shift,
        frequency,
        defaultTargetDate,
        priority
      );

      const created = db.prepare("SELECT * FROM daily_checklists WHERE id = ?").get(id);

      emitProductionUpdate("CHECKLIST_CREATED", {
        checklist: created,
        project_id,
        station_id,
      });

      res.status(201).json({ ok: true, data: created, checklist: created });
    } catch (err: any) {
      console.error("Failed to create checklist:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  }
);

// PATCH /api/production/checklists/:id/complete - Mark checklist completed by operator/supervisor
checklistRouter.patch("/api/production/checklists/:id/complete", (req, res) => {
  try {
    const { id } = req.params;
    const actor = getActor(req) || "Operator";
    const { notes } = req.body;

    const existing = db.prepare("SELECT * FROM daily_checklists WHERE id = ?").get(id) as any;
    if (!existing) {
      return res.status(404).json({ ok: false, error: "Checklist tidak ditemukan" });
    }

    db.prepare(`
      UPDATE daily_checklists
      SET status = 'DONE',
          completed_at = CURRENT_TIMESTAMP,
          completed_by = ?,
          notes = COALESCE(?, notes),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(actor, notes?.trim() || null, id);

    const updated = db.prepare("SELECT * FROM daily_checklists WHERE id = ?").get(id);

    emitProductionUpdate("CHECKLIST_COMPLETED", {
      id,
      completed_by: actor,
      project_id: existing.project_id,
      station_id: existing.station_id,
    });

    res.json({ ok: true, data: updated, checklist: updated });
  } catch (err: any) {
    console.error("Failed to complete checklist:", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// PATCH /api/production/checklists/:id - Update checklist properties
checklistRouter.patch(
  "/api/production/checklists/:id",
  requireRole(SUPERVISOR_ROLES),
  (req, res) => {
    try {
      const { id } = req.params;
      const {
        title,
        description,
        priority,
        assigned_to,
        assigned_role,
        due_at,
        shift,
        frequency,
        target_date,
        status,
        notes,
      } = req.body;

      const existing = db.prepare("SELECT * FROM daily_checklists WHERE id = ?").get(id) as any;
      if (!existing) {
        return res.status(404).json({ ok: false, error: "Checklist tidak ditemukan" });
      }

      db.prepare(`
        UPDATE daily_checklists
        SET title = COALESCE(?, title),
            description = COALESCE(?, description),
            priority = COALESCE(?, priority),
            assigned_to = COALESCE(?, assigned_to),
            assigned_role = COALESCE(?, assigned_role),
            due_at = COALESCE(?, due_at),
            shift = COALESCE(?, shift),
            frequency = COALESCE(?, frequency),
            target_date = COALESCE(?, target_date),
            status = COALESCE(?, status),
            notes = COALESCE(?, notes),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        title?.trim() || null,
        description !== undefined ? description?.trim() || null : null,
        priority || null,
        assigned_to !== undefined ? assigned_to || null : null,
        assigned_role || null,
        due_at !== undefined ? due_at || null : null,
        shift || null,
        frequency || null,
        target_date || null,
        status || null,
        notes !== undefined ? notes?.trim() || null : null,
        id
      );

      const updated = db.prepare("SELECT * FROM daily_checklists WHERE id = ?").get(id);

      emitProductionUpdate("CHECKLIST_UPDATED", {
        id,
        project_id: existing.project_id,
        station_id: existing.station_id,
      });

      res.json({ ok: true, data: updated, checklist: updated });
    } catch (err: any) {
      console.error("Failed to update checklist:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  }
);

// DELETE /api/production/checklists/:id - Remove checklist item
checklistRouter.delete(
  "/api/production/checklists/:id",
  requireRole(SUPERVISOR_ROLES),
  (req, res) => {
    try {
      const { id } = req.params;
      const existing = db.prepare("SELECT * FROM daily_checklists WHERE id = ?").get(id) as any;
      if (!existing) {
        return res.status(404).json({ ok: false, error: "Checklist tidak ditemukan" });
      }

      db.prepare("DELETE FROM daily_checklists WHERE id = ?").run(id);

      emitProductionUpdate("CHECKLIST_DELETED", {
        id,
        project_id: existing.project_id,
        station_id: existing.station_id,
      });

      res.json({ ok: true, message: "Checklist berhasil dihapus" });
    } catch (err: any) {
      console.error("Failed to delete checklist:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  }
);
