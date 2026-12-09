/**
 * Private User Daily Notes Calendar REST Router
 * Scopes all reads, creates, updates, and deletes strictly to req.username / authenticated ERP user.
 */

import { Router } from "express";
import crypto from "crypto";
import { z } from "zod";
import db from "../db/database.ts";

export const calendarRouter = Router();

interface CalendarNoteRow {
  id: string;
  username: string;
  note_date: string;
  entry_time: string | null;
  content: string;
  is_checkable: number;
  is_completed: number;
  created_at: string;
  updated_at: string;
}

function getAuthUsername(req: any): string | null {
  const raw =
    req.username ||
    req.user?.username ||
    (req.headers?.["x-user-email"] as string | undefined);
  if (!raw || !String(raw).trim()) return null;
  const row = db
    .prepare(
      "SELECT username FROM users WHERE TRIM(username) = TRIM(?) COLLATE NOCASE",
    )
    .get(String(raw).trim()) as { username?: string } | undefined;
  return row?.username || String(raw).trim();
}

function serializeNote(row: CalendarNoteRow) {
  return {
    id: row.id,
    noteDate: row.note_date,
    entryTime: row.entry_time || null,
    content: row.content,
    isCheckable: Boolean(row.is_checkable),
    isCompleted: Boolean(row.is_completed),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
const monthRegex = /^\d{4}-\d{2}$/;
const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

const createNoteSchema = z.object({
  noteDate: z.string().regex(dateRegex, "Invalid date format (YYYY-MM-DD)"),
  entryTime: z
    .string()
    .trim()
    .regex(timeRegex, "Invalid time format (HH:MM)")
    .optional()
    .nullable()
    .or(z.literal("")),
  content: z
    .string()
    .trim()
    .min(1, "Note content cannot be empty")
    .max(500, "Note content is too long (max 500 characters)"),
  isCheckable: z.boolean().optional().default(true),
});

const updateNoteSchema = z.object({
  noteDate: z
    .string()
    .regex(dateRegex, "Invalid date format (YYYY-MM-DD)")
    .optional(),
  entryTime: z
    .string()
    .trim()
    .regex(timeRegex, "Invalid time format (HH:MM)")
    .optional()
    .nullable()
    .or(z.literal("")),
  content: z
    .string()
    .trim()
    .min(1, "Note content cannot be empty")
    .max(500, "Note content is too long (max 500 characters)")
    .optional(),
  isCheckable: z.boolean().optional(),
  isCompleted: z.boolean().optional(),
});

calendarRouter.get("/api/calendar/notes", (req, res) => {
  const username = getAuthUsername(req);
  if (!username) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const monthParam = String(req.query.month || "").trim();
  const dateParam = String(req.query.date || "").trim();

  if (dateParam) {
    if (!dateRegex.test(dateParam)) {
      return res.status(400).json({ error: "Invalid date format (YYYY-MM-DD)" });
    }
    const rows = db
      .prepare(
        `SELECT * FROM user_calendar_notes
         WHERE username = ? COLLATE NOCASE AND note_date = ?
         ORDER BY
           CASE WHEN entry_time IS NULL OR entry_time = '' THEN 1 ELSE 0 END ASC,
           entry_time ASC,
           created_at ASC`,
      )
      .all(username, dateParam) as CalendarNoteRow[];
    return res.json({
      success: true,
      date: dateParam,
      notes: rows.map(serializeNote),
    });
  }

  const now = new Date();
  const fallbackMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const targetMonth = monthParam || fallbackMonth;

  if (!monthRegex.test(targetMonth)) {
    return res.status(400).json({ error: "Invalid month format (YYYY-MM)" });
  }

  const rows = db
    .prepare(
      `SELECT * FROM user_calendar_notes
       WHERE username = ? COLLATE NOCASE AND note_date LIKE ?
       ORDER BY
         note_date ASC,
         CASE WHEN entry_time IS NULL OR entry_time = '' THEN 1 ELSE 0 END ASC,
         entry_time ASC,
         created_at ASC`,
    )
    .all(username, `${targetMonth}-%`) as CalendarNoteRow[];

  return res.json({
    success: true,
    month: targetMonth,
    notes: rows.map(serializeNote),
  });
});

calendarRouter.post("/api/calendar/notes", (req, res) => {
  const username = getAuthUsername(req);
  if (!username) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const parsed = createNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid calendar note payload",
    });
  }

  const { noteDate, content, isCheckable } = parsed.data;
  const normalizedTime =
    parsed.data.entryTime && parsed.data.entryTime.trim()
      ? parsed.data.entryTime.trim()
      : null;

  const id = `CNOTE-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;

  db.prepare(
    `INSERT INTO user_calendar_notes (
       id, username, note_date, entry_time, content, is_checkable, is_completed
     ) VALUES (?, ?, ?, ?, ?, ?, 0)`,
  ).run(id, username, noteDate, normalizedTime, content, isCheckable ? 1 : 0);

  const created = db
    .prepare("SELECT * FROM user_calendar_notes WHERE id = ?")
    .get(id) as CalendarNoteRow;

  return res.status(201).json({
    success: true,
    note: serializeNote(created),
  });
});

calendarRouter.patch("/api/calendar/notes/:id", (req, res) => {
  const username = getAuthUsername(req);
  if (!username) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const id = String(req.params.id || "").trim();
  if (!id) {
    return res.status(400).json({ error: "Note ID is required" });
  }

  const existing = db
    .prepare(
      "SELECT * FROM user_calendar_notes WHERE id = ? AND username = ? COLLATE NOCASE",
    )
    .get(id, username) as CalendarNoteRow | undefined;

  if (!existing) {
    return res.status(404).json({ error: "Calendar note not found" });
  }

  const parsed = updateNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid update payload",
    });
  }

  const data = parsed.data;
  const nextNoteDate = data.noteDate ?? existing.note_date;
  const nextEntryTime =
    data.entryTime === undefined
      ? existing.entry_time
      : data.entryTime && data.entryTime.trim()
        ? data.entryTime.trim()
        : null;
  const nextContent = data.content ?? existing.content;
  const nextIsCheckable =
    data.isCheckable === undefined
      ? existing.is_checkable
      : data.isCheckable
        ? 1
        : 0;
  const nextIsCompleted =
    data.isCompleted === undefined
      ? existing.is_completed
      : data.isCompleted
        ? 1
        : 0;

  db.prepare(
    `UPDATE user_calendar_notes
     SET note_date = ?,
         entry_time = ?,
         content = ?,
         is_checkable = ?,
         is_completed = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND username = ? COLLATE NOCASE`,
  ).run(
    nextNoteDate,
    nextEntryTime,
    nextContent,
    nextIsCheckable,
    nextIsCompleted,
    id,
    username,
  );

  const updated = db
    .prepare("SELECT * FROM user_calendar_notes WHERE id = ?")
    .get(id) as CalendarNoteRow;

  return res.json({
    success: true,
    note: serializeNote(updated),
  });
});

calendarRouter.delete("/api/calendar/notes/:id", (req, res) => {
  const username = getAuthUsername(req);
  if (!username) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const id = String(req.params.id || "").trim();
  if (!id) {
    return res.status(400).json({ error: "Note ID is required" });
  }

  const result = db
    .prepare(
      "DELETE FROM user_calendar_notes WHERE id = ? AND username = ? COLLATE NOCASE",
    )
    .run(id, username);

  if (result.changes === 0) {
    return res.status(404).json({ error: "Calendar note not found" });
  }

  return res.json({ success: true });
});
