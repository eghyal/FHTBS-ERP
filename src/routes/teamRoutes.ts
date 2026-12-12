/**
 * Team Hub REST API Router
 * Native Meetings, Cal-style Scheduling & Conflict Engine, Meetily Recording/Whisper/Summary Pipeline,
 * Host Task Review Gate, Cross-Department Deadlined Action Tasks, and Authenticated Byte-Range Streaming.
 */

import { Router } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import multer from "multer";
import { z } from "zod";
import db from "../db/database.ts";
import {
  MEETILY_TEMPLATES,
  type MeetilyTemplateType,
  type TranscriptSegment,
  generateMeetilySummary,
  getMeetilyEngineStatus,
  transcribeRecordingLocally,
  normalizeTranscriptSegmentsWithKbbi,
  formatSegmentsAsPlainText,
} from "../services/speechTranscriptionService.ts";
import {
  getKbbiEngineStatus,
  predictIndonesianNextWords,
  searchKbbiDictionary,
  syncKbbiVFromGitHub,
} from "../services/kbbiDictionaryService.ts";
import {
  classifySentenceSpeechAct,
  getLocalMlEngineStatus,
  recordNlpFeedback,
  refineUtteranceLocally,
  type SpeechActLabel,
} from "../services/localNlpService.ts";
import {
  detectSchedulingConflicts,
  expandRecurrenceOccurrences,
  findCollectiveSlotsForDate,
  getUserAvailability,
  saveUserAvailability,
  type RecurrenceRule,
} from "../services/teamSchedulerService.ts";
import {
  acceptDirectCallSession,
  finalizeDirectCallSession,
  getActiveRoomsSummary,
  getPresenceSnapshot,
  isUserBusyInCallOrRoom,
  startDirectCallSession,
  terminateMeetingRoom,
} from "../services/teamSocketHub.ts";

export const teamRouter = Router();

// Confined disk storage directory for meeting recordings (never publicly exposed via static middleware)
const RECORDINGS_DIR = path.resolve(process.cwd(), "data", "team-recordings");
if (!fs.existsSync(RECORDINGS_DIR)) {
  fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
}

const ALLOWED_RECORDING_MIMES = new Set([
  "video/webm",
  "audio/webm",
  "video/mp4",
  "audio/mp4",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "video/ogg",
  "application/octet-stream",
]);

const recordingStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, RECORDINGS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const safeExt = [".webm", ".mp4", ".mp3", ".wav", ".ogg", ".m4a"].includes(ext) ? ext : ".webm";
    cb(null, `rec-${crypto.randomUUID()}${safeExt}`);
  },
});

const uploadRecording = multer({
  storage: recordingStorage,
  limits: { fileSize: 250 * 1024 * 1024 }, // 250 MB cap
  fileFilter: (_req, file, cb) => {
    const baseMime = String(file.mimetype || "").split(";")[0].trim().toLowerCase();
    if (ALLOWED_RECORDING_MIMES.has(baseMime) || baseMime.startsWith("audio/") || baseMime.startsWith("video/")) {
      return cb(null, true);
    }
    return cb(new Error("Unsupported recording media format."));
  },
});

function getAuthUser(req: any): { username: string; role: string; level: string; name: string; avatar_url: string | null } | null {
  const username = req.username || req.user?.username || (req.headers?.["x-user-email"] as string);
  if (!username) return null;
  const row = db
    .prepare("SELECT username, role, level, name, avatar_url FROM users WHERE TRIM(username) = TRIM(?) COLLATE NOCASE")
    .get(username) as any;
  return {
    username: row?.username || username,
    role: String(row?.role || req.userRole || "GENERAL").toUpperCase(),
    level: String(row?.level || "STAFF").toUpperCase(),
    name: row?.name || username,
    avatar_url: row?.avatar_url || null,
  };
}

function isExecutiveOrAdmin(user: { role: string; level: string }): boolean {
  return (
    ["FC", "ADMIN", "SUPERADMIN", "GOD_MODE", "DIRECTOR", "BOD"].includes(user.role) ||
    user.level === "MANAGER"
  );
}

function canAccessMeeting(meetingId: string, user: { username: string; role: string; level: string }): boolean {
  if (["FC", "ADMIN", "SUPERADMIN", "GOD_MODE", "DIRECTOR", "BOD"].includes(user.role)) return true;
  const meeting = db.prepare("SELECT host_username, target_username, department FROM team_meetings WHERE id = ?").get(meetingId) as any;
  if (!meeting) return false;
  const userLower = user.username.trim().toLowerCase();
  if (String(meeting.host_username || "").trim().toLowerCase() === userLower) return true;
  if (String(meeting.target_username || "").trim().toLowerCase() === userLower) return true;
  if (meeting.department === "GENERAL" || meeting.department === user.role) return true;
  const participant = db
    .prepare("SELECT id FROM meeting_participants WHERE meeting_id = ? AND TRIM(username) = TRIM(?) COLLATE NOCASE")
    .get(meetingId, user.username);
  return Boolean(participant);
}

function canModerateMeeting(meetingId: string, user: { username: string; role: string; level: string }): boolean {
  if (["FC", "ADMIN", "SUPERADMIN", "GOD_MODE", "DIRECTOR", "BOD"].includes(user.role)) return true;
  const meeting = db.prepare("SELECT host_username FROM team_meetings WHERE id = ?").get(meetingId) as any;
  if (!meeting) return false;
  if (String(meeting.host_username || "").trim().toLowerCase() === user.username.trim().toLowerCase()) return true;
  const part = db
    .prepare("SELECT role FROM meeting_participants WHERE meeting_id = ? AND TRIM(username) = TRIM(?) COLLATE NOCASE")
    .get(meetingId, user.username) as any;
  return part?.role === "HOST" || part?.role === "CO_HOST";
}

function hydrateMeeting(meetingRow: any) {
  if (!meetingRow) return null;
  const participants = db
    .prepare(
      `SELECT p.*, COALESCE(u.name, p.display_name, p.username) as full_name,
              COALESCE(u.role, p.department, 'GENERAL') as user_dept,
              u.avatar_url as avatar_url,
              u.level as user_level
       FROM meeting_participants p
       LEFT JOIN users u ON LOWER(TRIM(u.username)) = LOWER(TRIM(p.username))
       WHERE p.meeting_id = ?
       ORDER BY CASE p.role WHEN 'HOST' THEN 0 WHEN 'CO_HOST' THEN 1 ELSE 2 END, p.username ASC`,
    )
    .all(meetingRow.id);
  const entityLinks = db
    .prepare("SELECT * FROM meeting_entity_links WHERE meeting_id = ? ORDER BY created_at ASC")
    .all(meetingRow.id);
  const recordings = db
    .prepare("SELECT * FROM meeting_recordings WHERE meeting_id = ? ORDER BY created_at DESC")
    .all(meetingRow.id);
  const latestSummary = db
    .prepare("SELECT * FROM meeting_summaries WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(meetingRow.id) as any;
  const taskCounts = db
    .prepare(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) as completed,
              SUM(CASE WHEN status != 'COMPLETED' AND due_date < ? THEN 1 ELSE 0 END) as overdue
       FROM meeting_action_tasks WHERE meeting_id = ?`,
    )
    .get(new Date().toISOString(), meetingRow.id) as any;

  let agenda: any[] = [];
  try {
    agenda = JSON.parse(meetingRow.agenda_json || "[]");
  } catch {}

  let recurrence: any = null;
  try {
    recurrence = meetingRow.recurrence_rule ? JSON.parse(meetingRow.recurrence_rule) : null;
  } catch {}

  return {
    ...meetingRow,
    lobby_enabled: Boolean(meetingRow.lobby_enabled),
    is_locked: Boolean(meetingRow.is_locked),
    agenda,
    recurrence,
    participants,
    entity_links: entityLinks,
    recordings,
    has_summary: Boolean(latestSummary),
    summary_published: Boolean(latestSummary?.is_published),
    task_counts: {
      total: Number(taskCounts?.total || 0),
      completed: Number(taskCounts?.completed || 0),
      overdue: Number(taskCounts?.overdue || 0),
    },
  };
}

function generateRoomCode(): string {
  const seg = () => crypto.randomBytes(2).toString("hex").toUpperCase();
  return `MTG-${seg()}-${seg()}`;
}

// =========================================================================
// PRESENCE, ACTIVE ROOMS, ICE CONFIG & MEETILY ENGINE STATUS
// =========================================================================

teamRouter.get("/api/team/overview", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const nowIso = new Date().toISOString();
  const activeRooms = getActiveRoomsSummary();
  const presence = getPresenceSnapshot();

  const myOpenTasks = (
    db
      .prepare("SELECT COUNT(*) as cnt FROM meeting_action_tasks WHERE assignee_username = ? AND status != 'COMPLETED'")
      .get(user.username) as any
  )?.cnt || 0;

  const myOverdueTasks = (
    db
      .prepare(
        "SELECT COUNT(*) as cnt FROM meeting_action_tasks WHERE assignee_username = ? AND status != 'COMPLETED' AND due_date < ?",
      )
      .get(user.username, nowIso) as any
  )?.cnt || 0;

  const pendingRsvps = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt FROM meeting_participants p
         JOIN team_meetings m ON m.id = p.meeting_id
         WHERE p.username = ? AND p.rsvp_status = 'INVITED' AND m.status = 'SCHEDULED' AND m.end_time >= ?`,
      )
      .get(user.username, nowIso) as any
  )?.cnt || 0;

  const iceServers: any[] = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ];
  if (process.env.TURN_SERVER_URL) {
    iceServers.push({
      urls: process.env.TURN_SERVER_URL,
      username: process.env.TURN_USERNAME || undefined,
      credential: process.env.TURN_CREDENTIAL || undefined,
    });
  }

  res.json({
    success: true,
    presence,
    activeRooms,
    stats: {
      myOpenTasks,
      myOverdueTasks,
      pendingRsvps,
      liveRoomCount: activeRooms.length,
    },
    iceServers,
    meetily: {
      ...getMeetilyEngineStatus(),
      templates: MEETILY_TEMPLATES,
    },
  });
});

// =========================================================================
// KBBI-V INDONESIAN DICTIONARY & LOCAL CLASSICAL ML NLP ENDPOINTS (ZERO AI)
// =========================================================================

teamRouter.get("/api/team/nlp/status", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  res.json({
    success: true,
    engine: getMeetilyEngineStatus(),
    kbbi: getKbbiEngineStatus(),
    localMl: getLocalMlEngineStatus(),
  });
});

teamRouter.post("/api/team/nlp/kbbi-sync", async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const force = Boolean(req.body?.force);
  const result = await syncKbbiVFromGitHub(force);
  res.json({
    ...result,
    kbbi: getKbbiEngineStatus(),
  });
});

teamRouter.get("/api/team/nlp/kbbi-lookup", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const q = String(req.query.q || "").trim();
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 15));
  res.json({
    success: true,
    query: q,
    entries: searchKbbiDictionary(q, limit),
    predictions: predictIndonesianNextWords(q, 6),
  });
});

teamRouter.post("/api/team/nlp/repair", async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const text = String(req.body?.text || "").trim();
  if (!text) return res.status(400).json({ success: false, error: "text is required" });
  const preferredLanguage = req.body?.language === "en" ? "en" : "id";
  const result = await refineUtteranceLocally({
    rawText: text,
    preferredLanguage,
    meetingTitle: typeof req.body?.meetingTitle === "string" ? req.body.meetingTitle : undefined,
  });
  const speechAct = classifySentenceSpeechAct(result.finalText);
  res.json({ success: true, ...result, speechAct });
});

teamRouter.post("/api/team/nlp/feedback", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const samples = Array.isArray(req.body?.samples) ? req.body.samples : [];
  const valid: Array<{ label: SpeechActLabel; text: string }> = samples
    .filter(
      (s: any) =>
        s &&
        typeof s.text === "string" &&
        ["DECISION", "RISK", "ACTION_ITEM", "DISCUSSION"].includes(String(s.label)),
    )
    .slice(0, 50)
    .map((s: any) => ({
      label: s.label as SpeechActLabel,
      text: String(s.text).slice(0, 600),
    }));
  if (valid.length === 0) {
    return res.status(400).json({ success: false, error: "Provide at least one valid labeled sample." });
  }
  recordNlpFeedback(valid);
  res.json({ success: true, trainedCount: valid.length, localMl: getLocalMlEngineStatus() });
});

// =========================================================================
// UNIFIED ERP ENTITY SEARCH (Projects, PR, PO, Quotations, Invoices, QC)
// =========================================================================

teamRouter.get("/api/team/erp-entities", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const q = `%${String(req.query.q || "").trim()}%`;
  const results: Array<{ entity_type: string; entity_id: string; entity_label: string; entity_status: string }> = [];

  try {
    const projects = db
      .prepare(
        `SELECT id, name, status FROM projects
         WHERE deleted_at IS NULL AND status != 'INTERNAL_OVERHEAD'
           AND (name LIKE ? OR id LIKE ? OR COALESCE(spk_number, '') LIKE ?)
         ORDER BY created_at DESC LIMIT 8`,
      )
      .all(q, q, q) as any[];
    for (const p of projects) {
      results.push({
        entity_type: "PROJECT",
        entity_id: p.id,
        entity_label: `${p.id} — ${p.name}`,
        entity_status: p.status || "ACTIVE",
      });
    }
  } catch {}

  try {
    const prs = db
      .prepare(
        `SELECT id, pr_number, status FROM purchase_requests
         WHERE (pr_number LIKE ? OR id LIKE ?)
         ORDER BY created_at DESC LIMIT 6`,
      )
      .all(q, q) as any[];
    for (const pr of prs) {
      results.push({
        entity_type: "PR",
        entity_id: pr.id,
        entity_label: pr.pr_number || pr.id,
        entity_status: pr.status || "PENDING",
      });
    }
  } catch {}

  try {
    const pos = db
      .prepare(
        `SELECT id, po_number, supplier_name, status FROM purchase_orders
         WHERE (po_number LIKE ? OR COALESCE(supplier_name, '') LIKE ?)
         ORDER BY created_at DESC LIMIT 6`,
      )
      .all(q, q) as any[];
    for (const po of pos) {
      results.push({
        entity_type: "PO",
        entity_id: po.id,
        entity_label: `${po.po_number || po.id}${po.supplier_name ? ` (${po.supplier_name})` : ""}`,
        entity_status: po.status || "ISSUED",
      });
    }
  } catch {}

  try {
    const quots = db
      .prepare(
        `SELECT id, quotation_number, customer_name, status FROM quotations
         WHERE archived_at IS NULL AND (quotation_number LIKE ? OR COALESCE(customer_name, '') LIKE ?)
         ORDER BY created_at DESC LIMIT 6`,
      )
      .all(q, q) as any[];
    for (const qt of quots) {
      results.push({
        entity_type: "QUOTATION",
        entity_id: qt.id,
        entity_label: `${qt.quotation_number || qt.id}${qt.customer_name ? ` — ${qt.customer_name}` : ""}`,
        entity_status: qt.status || "DRAFT",
      });
    }
  } catch {}

  try {
    const invs = db
      .prepare(
        `SELECT id, invoice_number, customer_name, status FROM commercial_invoices
         WHERE (invoice_number LIKE ? OR COALESCE(customer_name, '') LIKE ?)
         ORDER BY created_at DESC LIMIT 6`,
      )
      .all(q, q) as any[];
    for (const inv of invs) {
      results.push({
        entity_type: "INVOICE",
        entity_id: inv.id,
        entity_label: `${inv.invoice_number || inv.id}${inv.customer_name ? ` — ${inv.customer_name}` : ""}`,
        entity_status: inv.status || "UNPAID",
      });
    }
  } catch {}

  try {
    const grns = db
      .prepare(
        `SELECT id, grn_number, qc_status FROM grns
         WHERE (grn_number LIKE ? OR id LIKE ?)
         ORDER BY created_at DESC LIMIT 5`,
      )
      .all(q, q) as any[];
    for (const g of grns) {
      results.push({
        entity_type: "QC_GRN",
        entity_id: g.id,
        entity_label: g.grn_number || g.id,
        entity_status: g.qc_status || "PENDING",
      });
    }
  } catch {}

  res.json({ success: true, entities: results });
});

// =========================================================================
// CAL.DIY AVAILABILITY & MULTI-USER CONFLICT ENGINE
// =========================================================================

teamRouter.get("/api/team/availability", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const targetUsername = String(req.query.username || user.username);
  res.json({ success: true, availability: getUserAvailability(targetUsername) });
});

teamRouter.put("/api/team/availability", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const schema = z.object({
    timezone: z.string().min(2).max(60).optional(),
    workingHours: z.record(
      z.string(),
      z.object({
        enabled: z.boolean(),
        start: z.string().regex(/^\d{2}:\d{2}$/),
        end: z.string().regex(/^\d{2}:\d{2}$/),
      }),
    ),
    bufferBeforeMin: z.number().int().min(0).max(60),
    bufferAfterMin: z.number().int().min(0).max(60),
    maxDailyMeetings: z.number().int().min(1).max(20),
    focusBlocks: z
      .array(
        z.object({
          dayOfWeek: z.number().int().min(0).max(6),
          start: z.string().regex(/^\d{2}:\d{2}$/),
          end: z.string().regex(/^\d{2}:\d{2}$/),
          label: z.string().max(60).optional(),
        }),
      )
      .optional(),
  });

  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "Invalid availability configuration." });
  }

  saveUserAvailability({
    username: user.username,
    timezone: parsed.data.timezone || "Asia/Jakarta",
    workingHours: parsed.data.workingHours,
    bufferBeforeMin: parsed.data.bufferBeforeMin,
    bufferAfterMin: parsed.data.bufferAfterMin,
    maxDailyMeetings: parsed.data.maxDailyMeetings,
    focusBlocks: parsed.data.focusBlocks || [],
  });

  res.json({ success: true, availability: getUserAvailability(user.username) });
});

teamRouter.post("/api/team/availability/slots", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const schema = z.object({
    usernames: z.array(z.string().min(1)).max(30),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    durationMinutes: z.number().int().min(15).max(240).default(30),
    excludeMeetingId: z.string().optional(),
  });

  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "Invalid slot lookup request." });
  }

  const allUsers = Array.from(new Set([user.username, ...parsed.data.usernames]));
  const slots = findCollectiveSlotsForDate({
    usernames: allUsers,
    dateStr: parsed.data.date,
    durationMinutes: parsed.data.durationMinutes,
    excludeMeetingId: parsed.data.excludeMeetingId,
  });

  res.json({ success: true, slots });
});

// =========================================================================
// MEETINGS CRUD, INSTANT "MEET NOW", RECURRENCE & RSVP
// =========================================================================

const SAFE_BANNER_PRESETS = new Set(["preset:boardroom", "preset:studio", "preset:atrium"]);

function sanitizeMeetingBannerUrl(raw?: string | null): string | null {
  const val = String(raw || "").trim();
  if (!val) return null;
  if (SAFE_BANNER_PRESETS.has(val)) return val;
  if (/^\/(api\/media|uploads)\/[a-zA-Z0-9._-]+$/.test(val)) return val;
  return null;
}

const createMeetingSchema = z.object({
  title: z.string().trim().min(2).max(160),
  subtitle: z.string().trim().max(240).optional().nullable(),
  description: z.string().trim().max(1500).optional(),
  bannerUrl: z.string().trim().max(500).optional().nullable(),
  department: z.string().trim().max(40).optional(),
  threadId: z.string().trim().optional(),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  timezone: z.string().optional(),
  meetingType: z
    .enum(["STANDARD", "SCHEDULED", "INSTANT", "STANDUP", "PROJECT_SYNC", "QC_ESCALATION", "CLIENT_REVIEW"])
    .optional(),
  summaryTemplate: z
    .enum(["EXECUTIVE_STANDARD", "DAILY_STANDUP", "PROJECT_ENGINEERING", "PROCUREMENT_QC", "SALES_FINANCE"])
    .optional(),
  lobbyEnabled: z.boolean().optional(),
  participants: z.array(z.string().min(1)).max(50).optional(),
  coHosts: z.array(z.string().min(1)).max(50).optional(),
  agenda: z.array(z.object({ title: z.string().min(1).max(200), completed: z.boolean().optional() })).optional(),
  entityLinks: z
    .array(
      z.object({
        entity_type: z.string().min(1),
        entity_id: z.string().min(1),
        entity_label: z.string().min(1),
        entity_status: z.string().optional(),
      }),
    )
    .optional(),
  recurrence: z
    .object({
      frequency: z.enum(["NONE", "DAILY", "WEEKLY", "BIWEEKLY", "MONTHLY"]),
      count: z.number().int().min(1).max(12).optional(),
    })
    .optional(),
  postToThread: z.boolean().optional(),
});

teamRouter.get("/api/team/meetings", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const scope = String(req.query.scope || "MY").toUpperCase();
  const statusFilter = String(req.query.status || "ALL").toUpperCase();
  const search = String(req.query.q || "").trim().toLowerCase();

  let rows: any[];
  if (scope === "ALL" && isExecutiveOrAdmin(user)) {
    rows = db.prepare("SELECT * FROM team_meetings ORDER BY start_time DESC LIMIT 120").all() as any[];
  } else if (scope === "DEPARTMENT") {
    rows = db
      .prepare(
        `SELECT DISTINCT m.* FROM team_meetings m
         LEFT JOIN meeting_participants p ON p.meeting_id = m.id
         WHERE m.department = ? OR m.department = 'GENERAL' OR p.username = ? OR m.host_username = ?
         ORDER BY m.start_time DESC LIMIT 120`,
      )
      .all(user.role, user.username, user.username) as any[];
  } else {
    rows = db
      .prepare(
        `SELECT DISTINCT m.* FROM team_meetings m
         LEFT JOIN meeting_participants p ON p.meeting_id = m.id
         WHERE p.username = ? OR m.host_username = ?
         ORDER BY m.start_time DESC LIMIT 120`,
      )
      .all(user.username, user.username) as any[];
  }

  const includeDirect = String(req.query.includeDirect || "0") === "1";
  let hydrated = rows.map(hydrateMeeting).filter(Boolean);
  if (!includeDirect) {
    hydrated = hydrated.filter(
      (m: any) => m.call_mode !== "DIRECT_CALL" && m.call_mode !== "DIRECT_VIDEO",
    );
  }
  if (statusFilter !== "ALL") {
    hydrated = hydrated.filter((m: any) => m.status === statusFilter);
  }
  if (search) {
    hydrated = hydrated.filter(
      (m: any) =>
        m.title.toLowerCase().includes(search) ||
        m.room_code.toLowerCase().includes(search) ||
        String(m.department || "").toLowerCase().includes(search),
    );
  }

  res.json({ success: true, meetings: hydrated });
});

// Room Code Verification Gate — any authenticated ERP user with the Room Code can inspect preview & verified role
teamRouter.get("/api/team/meetings/check/:roomCode", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const normalizedCode = String(req.params.roomCode || "").trim().toUpperCase();
  if (!normalizedCode) {
    return res.status(400).json({ success: false, error: "Room code is required." });
  }

  const row = db
    .prepare("SELECT * FROM team_meetings WHERE UPPER(TRIM(room_code)) = ? OR UPPER(TRIM(id)) = ? LIMIT 1")
    .get(normalizedCode, normalizedCode) as any;

  if (!row) {
    return res.status(404).json({ success: false, error: "Room code not found. Verify the Room Code and try again." });
  }

  const hydrated = hydrateMeeting(row);
  const hostRow = db
    .prepare("SELECT username, name, avatar_url FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))")
    .get(row.host_username) as { username?: string; name?: string; avatar_url?: string | null } | undefined;

  const selfKey = String(user.username || "").trim().toLowerCase();
  const hostKey = String(row.host_username || "").trim().toLowerCase();
  const participantRow = (hydrated?.participants || []).find(
    (p: any) => String(p.username || "").trim().toLowerCase() === selfKey,
  );

  const verifiedRole: "HOST" | "CO_HOST" | "PARTICIPANT" =
    hostKey === selfKey || participantRow?.role === "HOST"
      ? "HOST"
      : participantRow?.role === "CO_HOST"
        ? "CO_HOST"
        : "PARTICIPANT";

  const isInvited = Boolean(participantRow) || hostKey === selfKey;
  const isMod = canModerateMeeting(row.id, user);

  let canJoin = true;
  let cannotJoinReason: string | null = null;
  if (row.status === "ENDED") {
    canJoin = false;
    cannotJoinReason = "This meeting has already ended.";
  } else if (row.status === "CANCELLED") {
    canJoin = false;
    cannotJoinReason = "This meeting has been cancelled.";
  } else if (Boolean(row.is_locked) && !isMod && !isInvited) {
    canJoin = false;
    cannotJoinReason = "This room is locked by the host.";
  }

  const coHosts = (hydrated?.participants || [])
    .filter((p: any) => p.role === "CO_HOST")
    .map((p: any) => ({
      username: p.username,
      display_name: p.full_name || p.display_name || p.username,
    }));

  return res.json({
    success: true,
    room: {
      id: row.id,
      room_code: row.room_code,
      title: row.title,
      subtitle: row.subtitle || null,
      description: row.description || null,
      banner_url: row.banner_url || null,
      start_time: row.start_time,
      end_time: row.end_time,
      timezone: row.timezone || "Asia/Jakarta",
      status: row.status,
      host_username: row.host_username,
      host_name: hostRow?.name || row.host_username,
      host_avatar_url: hostRow?.avatar_url || null,
      lobby_enabled: Boolean(row.lobby_enabled),
      is_locked: Boolean(row.is_locked),
      participant_count: (hydrated?.participants || []).length,
      co_hosts: coHosts,
      verified_role: verifiedRole,
      is_invited: isInvited,
      can_join: canJoin,
      cannot_join_reason: cannotJoinReason,
    },
    meeting: hydrated,
  });
});

teamRouter.get("/api/team/meetings/:idOrCode", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const key = String(req.params.idOrCode || "").trim();
  const row = db
    .prepare("SELECT * FROM team_meetings WHERE id = ? OR UPPER(room_code) = UPPER(?)")
    .get(key, key) as any;
  if (!row) return res.status(404).json({ success: false, error: "Meeting not found." });
  const lookedUpByCode = String(row.room_code || "").toUpperCase() === key.toUpperCase();
  if (!lookedUpByCode && !canAccessMeeting(row.id, user)) {
    return res.status(403).json({ success: false, error: "Access denied for this meeting room." });
  }

  const transcript = db
    .prepare("SELECT * FROM meeting_transcripts WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(row.id) as any;
  const summaries = db
    .prepare("SELECT * FROM meeting_summaries WHERE meeting_id = ? ORDER BY created_at DESC")
    .all(row.id) as any[];
  const tasks = db
    .prepare("SELECT * FROM meeting_action_tasks WHERE meeting_id = ? ORDER BY due_date ASC")
    .all(row.id) as any[];

  res.json({
    success: true,
    meeting: hydrateMeeting(row),
    transcript: transcript
      ? {
          ...transcript,
          segments: (() => {
            try {
              return JSON.parse(transcript.segments_json || "[]");
            } catch {
              return [];
            }
          })(),
        }
      : null,
    summaries: summaries.map((s) => ({
      ...s,
      decisions: (() => {
        try {
          return JSON.parse(s.decisions_json || "[]");
        } catch {
          return [];
        }
      })(),
      risks: (() => {
        try {
          return JSON.parse(s.risks_json || "[]");
        } catch {
          return [];
        }
      })(),
      draft_tasks: (() => {
        try {
          return JSON.parse(s.draft_tasks_json || "[]");
        } catch {
          return [];
        }
      })(),
    })),
    tasks,
  });
});

teamRouter.post("/api/team/meetings", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const parsed = createMeetingSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "Invalid meeting details provided." });
  }

  const d = parsed.data;
  const baseStart = (() => {
    if (d.startTime) {
      const parsedStart = new Date(d.startTime);
      if (!Number.isNaN(parsedStart.getTime())) return parsedStart;
    }
    if (d.scheduledDate) {
      const parsedDate = new Date(`${d.scheduledDate}T00:00:00.000Z`);
      if (!Number.isNaN(parsedDate.getTime())) return parsedDate;
    }
    return new Date();
  })();
  const baseEnd = (() => {
    if (d.endTime) {
      const parsedEnd = new Date(d.endTime);
      if (!Number.isNaN(parsedEnd.getTime())) return parsedEnd;
    }
    return new Date(baseStart.getTime() + 24 * 60 * 60 * 1000);
  })();
  const occurrences = expandRecurrenceOccurrences(
    baseStart.toISOString(),
    baseEnd.toISOString(),
    d.recurrence as RecurrenceRule | undefined,
  );
  const seriesId = occurrences.length > 1 ? `SER-${crypto.randomBytes(5).toString("hex").toUpperCase()}` : null;

  // Gather all invitees (always include host and designated co-hosts)
  const selfNormKey = String(user.username || "").trim().toLowerCase();
  const coHostKeySet = new Set<string>(
    (d.coHosts || [])
      .map((u) => u.trim().toLowerCase())
      .filter((u) => u && u !== selfNormKey),
  );
  const rawInviteeList: string[] = [
    user.username,
    ...(d.participants || []),
    ...(d.coHosts || []),
  ];
  if (d.threadId) {
    try {
      const threadUsers = db
        .prepare("SELECT username FROM chat_participants WHERE thread_id = ?")
        .all(d.threadId) as Array<{ username: string }>;
      for (const tu of threadUsers) rawInviteeList.push(tu.username);
    } catch {}
  }

  const sanitizedBanner = sanitizeMeetingBannerUrl(d.bannerUrl);
  const rawInviteeKeys = Array.from(
    new Set(rawInviteeList.map((u) => String(u || "").trim().toLowerCase()).filter(Boolean)),
  );
  const userRows =
    rawInviteeKeys.length > 0
      ? (db
          .prepare(
            `SELECT username, name, role FROM users WHERE LOWER(TRIM(username)) IN (${rawInviteeKeys.map(() => "?").join(",")})`,
          )
          .all(...rawInviteeKeys) as any[])
      : [];
  const userMap = new Map(userRows.map((u) => [String(u.username).trim().toLowerCase(), u]));
  const inviteeSet = new Map<string, string>();
  for (const raw of rawInviteeList) {
    const clean = String(raw || "").trim();
    const k = clean.toLowerCase();
    if (!k) continue;
    if (!inviteeSet.has(k)) {
      inviteeSet.set(k, userMap.get(k)?.username || clean);
    }
  }
  const inviteeUsernames = Array.from(inviteeSet.values());

  const createdMeetings: any[] = [];
  const conflictsByOccurrence: any[] = [];

  const insertMeetingStmt = db.prepare(`
    INSERT INTO team_meetings (
      id, room_code, title, subtitle, description, banner_url, host_username, department, thread_id,
      start_time, end_time, timezone, status, meeting_type, summary_template,
      recurrence_rule, series_id, lobby_enabled, agenda_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertPartStmt = db.prepare(`
    INSERT OR IGNORE INTO meeting_participants (id, meeting_id, username, display_name, department, role, rsvp_status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertEntityStmt = db.prepare(`
    INSERT INTO meeting_entity_links (id, meeting_id, entity_type, entity_id, entity_label, entity_status, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const io = (global as any).io;

  db.transaction(() => {
    for (let idx = 0; idx < occurrences.length; idx++) {
      const occ = occurrences[idx];
      const conflicts = detectSchedulingConflicts({
        usernames: inviteeUsernames,
        startTime: occ.startTime,
        endTime: occ.endTime,
      });
      conflictsByOccurrence.push({ index: idx, startTime: occ.startTime, conflicts });

      const meetingId = `MTG-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
      const roomCode = generateRoomCode();
      const status = d.scheduledDate && d.meetingType !== "INSTANT" ? "SCHEDULED" : "LIVE";

      insertMeetingStmt.run(
        meetingId,
        roomCode,
        occurrences.length > 1 ? `${d.title} (#${idx + 1})` : d.title,
        d.subtitle || null,
        d.description || "",
        sanitizedBanner,
        user.username,
        String(d.department || user.role || "GENERAL").toUpperCase(),
        d.threadId || null,
        occ.startTime,
        occ.endTime,
        d.timezone || "Asia/Jakarta",
        status,
        d.meetingType || "STANDARD",
        d.summaryTemplate || "EXECUTIVE_STANDARD",
        d.recurrence ? JSON.stringify(d.recurrence) : null,
        seriesId,
        d.lobbyEnabled ? 1 : 0,
        JSON.stringify(d.agenda || []),
      );

      for (const uname of inviteeUsernames) {
        const uKey = uname.trim().toLowerCase();
        const uInfo = userMap.get(uKey);
        const isHost = uKey === selfNormKey;
        const partRole = isHost ? "HOST" : coHostKeySet.has(uKey) ? "CO_HOST" : "PARTICIPANT";
        insertPartStmt.run(
          `MP-${crypto.randomBytes(5).toString("hex")}`,
          meetingId,
          uname,
          uInfo?.name || uname,
          String(uInfo?.role || "GENERAL").toUpperCase(),
          partRole,
          isHost ? "ACCEPTED" : "INVITED",
        );
      }

      for (const link of d.entityLinks || []) {
        insertEntityStmt.run(
          `MEL-${crypto.randomBytes(5).toString("hex")}`,
          meetingId,
          link.entity_type,
          link.entity_id,
          link.entity_label,
          link.entity_status || "",
          user.username,
        );
      }

      createdMeetings.push({ meetingId, roomCode, startTime: occ.startTime, endTime: occ.endTime, status });
    }
  })();

  const primary = createdMeetings[0];

  // Auto-post interactive Meeting Invite Card into linked Team Chat Thread
  if (d.threadId && d.postToThread !== false && primary) {
    const cardPayload = JSON.stringify({
      meetingId: primary.meetingId,
      roomCode: primary.roomCode,
      title: d.title,
      startTime: primary.startTime,
      endTime: primary.endTime,
      host: user.username,
      meetingType: d.meetingType || "STANDARD",
      department: d.department || user.role,
    });
    const chatMsgId = `MSG-${crypto.randomBytes(6).toString("hex")}`;
    const cardContent = `[TEAM_MEETING_CARD]${cardPayload}[/TEAM_MEETING_CARD]\n${
      d.meetingType === "INSTANT"
        ? `Started an instant Team meeting: **${d.title}** (Room \`${primary.roomCode}\`)`
        : `Scheduled Team meeting: **${d.title}** for ${new Date(primary.startTime).toLocaleString("en-US")}`
    }`;
    try {
      db.prepare(
        `INSERT INTO chat_messages (id, thread_id, sender_username, content, read_by)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(chatMsgId, d.threadId, user.username, cardContent, JSON.stringify([user.username]));
      db.prepare("UPDATE chat_threads SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(d.threadId);
    } catch {}
  }

  // Real-time Socket.io invite notification to every invitee
  if (io && primary) {
    for (const uname of inviteeUsernames) {
      if (uname.trim().toLowerCase() === selfNormKey) continue;
      io.to(`user:${uname}`).emit("team:notification", {
        type: d.meetingType === "INSTANT" ? "INSTANT_MEETING_CALL" : "MEETING_INVITE",
        title: d.meetingType === "INSTANT" ? `Incoming Team Call: ${d.title}` : `Meeting Invite: ${d.title}`,
        message: `Hosted by ${user.name} (${user.role})`,
        meetingId: primary.meetingId,
        roomCode: primary.roomCode,
        timestamp: new Date().toISOString(),
      });
    }
  }

  const hydratedFirst = primary
    ? hydrateMeeting(db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(primary.meetingId))
    : null;

  res.json({
    success: true,
    meeting: hydratedFirst,
    createdCount: createdMeetings.length,
    seriesId,
    conflictsByOccurrence,
  });
});

// =========================================================================
// 1-ON-1 DIRECT CALLING (VOICE-ONLY) & DIRECT VIDEO MEETING
// Strictly enforces user-to-user DM thread (no group calls) + busy check
// =========================================================================

const createDirectCallSchema = z.object({
  threadId: z.string().trim().min(1).max(120),
  targetUsername: z.string().trim().min(1).max(120),
  mode: z.enum(["DIRECT_CALL", "DIRECT_VIDEO"]),
});

teamRouter.post("/api/team/calls/direct", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });

  const parsed = createDirectCallSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "Invalid direct call request." });
  }

  const { threadId, targetUsername, mode } = parsed.data;
  if (targetUsername.trim().toLowerCase() === user.username.trim().toLowerCase()) {
    return res.status(400).json({ success: false, error: "Cannot place a call to yourself." });
  }

  // Strict 1-on-1 DM validation: must be a non-group thread with ONLY caller and callee
  const thread = db
    .prepare("SELECT id, is_group FROM chat_threads WHERE id = ?")
    .get(threadId) as { id: string; is_group: number } | undefined;
  if (!thread) {
    return res.status(404).json({ success: false, error: "Conversation not found." });
  }
  if (Number(thread.is_group) === 1) {
    return res.status(403).json({
      success: false,
      error: "Direct Calling & 1-on-1 Video are strictly restricted to user-to-user DM chats.",
    });
  }

  const participants = db
    .prepare("SELECT username FROM chat_participants WHERE thread_id = ?")
    .all(threadId) as Array<{ username: string }>;
  const participantSet = new Set(participants.map((p) => p.username.trim().toLowerCase()));
  if (
    !participantSet.has(user.username.trim().toLowerCase()) ||
    !participantSet.has(targetUsername.trim().toLowerCase()) ||
    participantSet.size > 2
  ) {
    return res.status(403).json({
      success: false,
      error: "Direct calls can only be started between the two participants of a 1-on-1 DM.",
    });
  }

  const targetUser = db
    .prepare("SELECT username, name, role, avatar_url FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))")
    .get(targetUsername) as { username: string; name?: string; role?: string; avatar_url?: string | null } | undefined;
  if (!targetUser) {
    return res.status(404).json({ success: false, error: "Recipient user not found." });
  }

  if (isUserBusyInCallOrRoom(user.username)) {
    return res.status(409).json({
      success: false,
      busy: true,
      error: "You are already in an active call or meeting.",
    });
  }
  if (isUserBusyInCallOrRoom(targetUser.username)) {
    return res.status(409).json({
      success: false,
      busy: true,
      error: `${targetUser.name || targetUser.username} is currently busy on another call.`,
    });
  }

  const now = new Date();
  const end = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const meetingId = `CALL-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const roomCode = generateRoomCode();
  const title =
    mode === "DIRECT_CALL"
      ? `Voice Call · ${user.name} & ${targetUser.name || targetUser.username}`
      : `Direct Meeting · ${user.name} & ${targetUser.name || targetUser.username}`;

  db.transaction(() => {
    db.prepare(
      `INSERT INTO team_meetings (
        id, room_code, title, subtitle, description, host_username, department, thread_id,
        call_mode, target_username, call_outcome, duration_seconds,
        start_time, end_time, timezone, status, meeting_type, summary_template, lobby_enabled
      ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, 'RINGING', 0, ?, ?, 'Asia/Jakarta', 'LIVE', ?, 'EXECUTIVE_STANDARD', 0)`,
    ).run(
      meetingId,
      roomCode,
      title,
      mode === "DIRECT_CALL" ? "1-on-1 Voice Call" : "1-on-1 Direct Video Meeting",
      user.username,
      user.role || "GENERAL",
      threadId,
      mode,
      targetUser.username,
      now.toISOString(),
      end.toISOString(),
      mode,
    );

    const insertPart = db.prepare(
      `INSERT INTO meeting_participants (id, meeting_id, username, display_name, department, role, rsvp_status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    insertPart.run(
      `MP-${crypto.randomBytes(5).toString("hex")}`,
      meetingId,
      user.username,
      user.name,
      user.role || "GENERAL",
      "HOST",
      "ACCEPTED",
    );
    insertPart.run(
      `MP-${crypto.randomBytes(5).toString("hex")}`,
      meetingId,
      targetUser.username,
      targetUser.name || targetUser.username,
      String(targetUser.role || "GENERAL").toUpperCase(),
      "PARTICIPANT",
      "INVITED",
    );
  })();

  const io = (global as any).io;
  const callerProfile = {
    username: user.username,
    name: user.name,
    department: user.role || "GENERAL",
    avatarUrl: user.avatar_url || null,
  };
  const calleeProfile = {
    username: targetUser.username,
    name: targetUser.name || targetUser.username,
    department: String(targetUser.role || "GENERAL").toUpperCase(),
    avatarUrl: targetUser.avatar_url || null,
  };

  const runtime = startDirectCallSession(io, {
    callId: meetingId,
    meetingId,
    roomCode,
    threadId,
    mode,
    caller: callerProfile,
    callee: calleeProfile,
  });

  const hydrated = hydrateMeeting(db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(meetingId));
  return res.json({
    success: true,
    call: {
      callId: runtime.callId,
      meetingId: runtime.meetingId,
      roomCode: runtime.roomCode,
      threadId: runtime.threadId,
      mode: runtime.mode,
      caller: runtime.caller,
      callee: runtime.callee,
      startedAt: runtime.startedAtIso,
      expiresAtMs: runtime.expiresAtMs,
    },
    meeting: hydrated,
  });
});

const respondDirectCallSchema = z.object({
  action: z.enum(["accept", "decline", "cancel", "end"]),
});

teamRouter.post("/api/team/calls/:callId/respond", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });

  const parsed = respondDirectCallSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "Invalid call response action." });
  }

  const callId = String(req.params.callId || "").trim();
  const meeting = db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(callId) as any;
  if (!meeting) {
    return res.status(404).json({ success: false, error: "Call not found." });
  }

  const isCaller = meeting.host_username === user.username;
  const isCallee = meeting.target_username === user.username;
  if (!isCaller && !isCallee) {
    return res.status(403).json({ success: false, error: "Not authorized for this call." });
  }

  const io = (global as any).io;
  const action = parsed.data.action;

  if (action === "accept") {
    if (!isCallee) {
      return res.status(403).json({ success: false, error: "Only recipient can accept." });
    }
    const result = acceptDirectCallSession(io, callId, user.username);
    if (!result.ok) {
      return res.status(409).json({ success: false, error: result.error || "Call unavailable." });
    }
    const updated = hydrateMeeting(db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(callId));
    return res.json({ success: true, meeting: updated });
  }

  if (action === "decline") {
    if (!isCallee) {
      return res.status(403).json({ success: false, error: "Only recipient can decline." });
    }
    finalizeDirectCallSession(io, callId, "DECLINED", user.username, "Declined by recipient");
    return res.json({ success: true });
  }

  if (action === "cancel") {
    if (!isCaller) {
      return res.status(403).json({ success: false, error: "Only caller can cancel." });
    }
    finalizeDirectCallSession(io, callId, "CANCELLED", user.username, "Cancelled by caller");
    return res.json({ success: true });
  }

  // action === "end"
  const outcome = meeting.call_outcome === "RINGING" ? "CANCELLED" : "COMPLETED";
  const fin = finalizeDirectCallSession(io, callId, outcome, user.username);
  if (!fin && meeting.status !== "ENDED") {
    terminateMeetingRoom(io, callId, user.username);
  }
  return res.json({ success: true });
});

// RSVP Response (Accepted / Tentative / Declined)
teamRouter.patch("/api/team/meetings/:id/rsvp", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const schema = z.object({
    status: z.enum(["ACCEPTED", "TENTATIVE", "DECLINED"]),
    note: z.string().trim().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ success: false, error: "Invalid RSVP status." });

  const meeting = db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(req.params.id) as any;
  if (!meeting) return res.status(404).json({ success: false, error: "Meeting not found." });

  db.prepare(
    `INSERT INTO meeting_participants (id, meeting_id, username, display_name, department, role, rsvp_status, rsvp_note, rsvp_updated_at)
     VALUES (?, ?, ?, ?, ?, 'PARTICIPANT', ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(meeting_id, username) DO UPDATE SET
       rsvp_status = excluded.rsvp_status,
       rsvp_note = excluded.rsvp_note,
       rsvp_updated_at = CURRENT_TIMESTAMP`,
  ).run(
    `MP-${crypto.randomBytes(5).toString("hex")}`,
    meeting.id,
    user.username,
    user.name,
    user.role,
    parsed.data.status,
    parsed.data.note || null,
  );

  const io = (global as any).io;
  if (io && meeting.host_username !== user.username) {
    io.to(`user:${meeting.host_username}`).emit("team:notification", {
      type: "RSVP_UPDATE",
      title: `${user.name} ${parsed.data.status.toLowerCase()} "${meeting.title}"`,
      message: parsed.data.note || `RSVP updated by ${user.username}`,
      meetingId: meeting.id,
      roomCode: meeting.room_code,
      timestamp: new Date().toISOString(),
    });
  }

  res.json({ success: true, meeting: hydrateMeeting(meeting) });
});

// Update Meeting Agenda / Status / Metadata
teamRouter.patch("/api/team/meetings/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  if (!canModerateMeeting(req.params.id, user)) {
    return res.status(403).json({ success: false, error: "Only host or co-host can modify this meeting." });
  }

  const { title, description, status, agenda, summaryTemplate, lobbyEnabled, isLocked } = req.body || {};
  const updates: string[] = [];
  const params: any[] = [];

  if (typeof title === "string" && title.trim()) {
    updates.push("title = ?");
    params.push(title.trim().slice(0, 160));
  }
  if (typeof description === "string") {
    updates.push("description = ?");
    params.push(description.trim().slice(0, 1500));
  }
  if (status && ["SCHEDULED", "LIVE", "ENDED", "CANCELLED"].includes(status)) {
    updates.push("status = ?");
    params.push(status);
    if (status === "ENDED") updates.push("ended_at = CURRENT_TIMESTAMP");
  }
  if (Array.isArray(agenda)) {
    updates.push("agenda_json = ?");
    params.push(JSON.stringify(agenda));
  }
  if (typeof summaryTemplate === "string") {
    updates.push("summary_template = ?");
    params.push(summaryTemplate);
  }
  if (typeof lobbyEnabled === "boolean") {
    updates.push("lobby_enabled = ?");
    params.push(lobbyEnabled ? 1 : 0);
  }
  if (typeof isLocked === "boolean") {
    updates.push("is_locked = ?");
    params.push(isLocked ? 1 : 0);
  }

  if (updates.length > 0) {
    updates.push("updated_at = CURRENT_TIMESTAMP");
    params.push(req.params.id);
    db.prepare(`UPDATE team_meetings SET ${updates.join(", ")} WHERE id = ?`).run(...params);
  }

  if (status === "ENDED" || status === "CANCELLED") {
    terminateMeetingRoom((global as any).io, req.params.id, user.username);
  }

  const row = db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(req.params.id);
  res.json({ success: true, meeting: hydrateMeeting(row) });
});

// Explicit Terminate / End Meeting Endpoint (Host, Co-Host, or Admin)
teamRouter.post("/api/team/meetings/:idOrCode/end", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const key = req.params.idOrCode;
  const existing = db
    .prepare("SELECT * FROM team_meetings WHERE id = ? OR room_code = ?")
    .get(key, key) as any;
  if (!existing) {
    return res.status(404).json({ success: false, error: "Meeting not found." });
  }
  if (!canModerateMeeting(existing.id, user)) {
    return res.status(403).json({
      success: false,
      error: "Only the meeting host, co-host, or administrator can end this meeting.",
    });
  }

  terminateMeetingRoom((global as any).io, existing.id, user.username);
  const updated = db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(existing.id);
  res.json({ success: true, meeting: hydrateMeeting(updated) });
});

// Share an ERP Document directly into a Live or Scheduled Meeting (Docs, Agenda, and/or In-Call Chat)
const shareResourceToMeetingSchema = z.object({
  entityType: z.string().trim().min(1).max(32),
  entityId: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(200),
  status: z.string().trim().max(40).optional(),
  amount: z.number().optional().nullable(),
  partnerName: z.string().trim().max(160).optional().nullable(),
  urgency: z.string().trim().max(24).optional(),
  url: z.string().trim().max(300).optional(),
  message: z.string().trim().max(1000).optional(),
  targets: z.object({
    docs: z.boolean().default(true),
    agenda: z.boolean().default(false),
    chat: z.boolean().default(true),
  }),
});

teamRouter.post("/api/team/meetings/:id/share-resource", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const parsed = shareResourceToMeetingSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "Invalid shared resource payload." });
  }

  const d = parsed.data;
  if (!d.targets.docs && !d.targets.agenda && !d.targets.chat) {
    return res.status(400).json({
      success: false,
      error: "Select at least one meeting delivery target (Linked Docs, Agenda, or In-Call Chat).",
    });
  }

  const meeting = db
    .prepare("SELECT * FROM team_meetings WHERE id = ? OR UPPER(room_code) = UPPER(?)")
    .get(req.params.id, req.params.id) as any;

  if (!meeting) {
    return res.status(404).json({ success: false, error: "Meeting room not found." });
  }
  if (!canAccessMeeting(meeting.id, user)) {
    return res.status(403).json({ success: false, error: "Access denied for this meeting room." });
  }
  if (meeting.status === "ENDED" || meeting.status === "CANCELLED") {
    return res.status(409).json({
      success: false,
      error: "Cannot share documents into an ended or cancelled meeting.",
    });
  }

  const io = (global as any).io;
  const roomKey = `meet:${String(meeting.room_code).toUpperCase()}`;
  const entityType = d.entityType.toUpperCase();
  const delivered = { docs: false, agenda: false, chat: false };

  // 1. Attach to Meeting Linked Docs (idempotent upsert)
  if (d.targets.docs) {
    const existingLink = db
      .prepare(
        "SELECT id FROM meeting_entity_links WHERE meeting_id = ? AND entity_type = ? AND entity_id = ?",
      )
      .get(meeting.id, entityType, d.entityId) as any;

    if (existingLink) {
      db.prepare(
        "UPDATE meeting_entity_links SET entity_label = ?, entity_status = ? WHERE id = ?",
      ).run(d.title, d.status || "", existingLink.id);
    } else {
      db.prepare(
        `INSERT INTO meeting_entity_links (id, meeting_id, entity_type, entity_id, entity_label, entity_status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        `MEL-${crypto.randomBytes(5).toString("hex")}`,
        meeting.id,
        entityType,
        d.entityId,
        d.title,
        d.status || "",
        user.username,
      );
    }
    delivered.docs = true;

    const entityLinks = db
      .prepare("SELECT * FROM meeting_entity_links WHERE meeting_id = ? ORDER BY created_at ASC")
      .all(meeting.id);

    if (io) {
      io.to(roomKey).emit("team:meeting:docs-updated", {
        meetingId: meeting.id,
        roomCode: meeting.room_code,
        entityLinks,
        addedBy: user.name,
        label: d.title,
      });
    }
  }

  // 2. Append to Meeting Agenda (idempotent by linkedEntityId + linkedEntityType)
  if (d.targets.agenda) {
    let agenda: Array<{
      id?: string;
      title: string;
      completed?: boolean;
      linkedEntityType?: string;
      linkedEntityId?: string;
    }> = [];
    try {
      agenda = JSON.parse(meeting.agenda_json || "[]");
      if (!Array.isArray(agenda)) agenda = [];
    } catch {
      agenda = [];
    }

    const alreadyLinked = agenda.some(
      (item) =>
        item.linkedEntityType === entityType && String(item.linkedEntityId || "") === String(d.entityId),
    );
    const noteSuffix = d.message ? ` — ${d.message.slice(0, 90)}` : " — Review & Discussion";
    const agendaTitle = `[${entityType}] ${d.title}${noteSuffix}`.slice(0, 200);

    if (!alreadyLinked) {
      agenda.push({
        id: `AGD-${crypto.randomBytes(4).toString("hex")}`,
        title: agendaTitle,
        completed: false,
        linkedEntityType: entityType,
        linkedEntityId: d.entityId,
      });
      db.prepare(
        "UPDATE team_meetings SET agenda_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).run(JSON.stringify(agenda), meeting.id);
    }
    delivered.agenda = true;

    if (io) {
      io.to(roomKey).emit("team:meeting:agenda-updated", {
        meetingId: meeting.id,
        roomCode: meeting.room_code,
        agenda,
        addedBy: user.name,
        title: agendaTitle,
      });
    }
  }

  // 3. Post Interactive Resource Card to In-Call Chat (and linked thread if present)
  if (d.targets.chat) {
    const metaPayload = {
      status: d.status || "ACTIVE",
      amount: d.amount ?? undefined,
      partnerName: d.partnerName ?? undefined,
      urgency: d.urgency || "NORMAL",
      url: d.url,
      sharedByRole: user.role,
    };
    const resourceMarker = `🔗 *Shared Resource: ${d.title}* (${entityType}) #${d.entityId} |META:${JSON.stringify(metaPayload)}`;
    const content = d.message
      ? `${d.message}\n\n${resourceMarker}`
      : `Shared ${entityType} document (${d.title}):\n\n${resourceMarker}`;

    const chatMsgId = `MSG-${crypto.randomBytes(6).toString("hex")}`;
    const createdAt = new Date().toISOString();

    if (meeting.thread_id) {
      try {
        db.prepare(
          `INSERT INTO chat_messages (id, thread_id, sender_username, content, read_by)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(chatMsgId, meeting.thread_id, user.username, content, JSON.stringify([user.username]));
        db.prepare("UPDATE chat_threads SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(
          meeting.thread_id,
        );
      } catch {}
    }

    if (io) {
      io.to(roomKey).emit("team:call:chat", {
        id: chatMsgId,
        roomCode: String(meeting.room_code).toUpperCase(),
        senderUsername: user.username,
        senderName: user.name,
        department: user.role,
        content,
        createdAt,
      });
    }
    delivered.chat = true;
  }

  const updatedRow = db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(meeting.id);
  res.json({
    success: true,
    meeting: hydrateMeeting(updatedRow),
    delivered,
  });
});

// =========================================================================
// RECORDINGS UPLOAD, AUTHENTICATED RANGE STREAMING & MEETILY PIPELINE
// =========================================================================

teamRouter.post(
  "/api/team/meetings/:id/recordings",
  uploadRecording.single("recording"),
  async (req, res) => {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: "Unauthorized" });
    if (!canAccessMeeting(req.params.id, user)) {
      if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {});
      return res.status(403).json({ success: false, error: "Access denied." });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, error: "No recording file attached." });
    }

    const recId = `REC-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
    const durationSec = Math.max(0, Number(req.body?.durationSeconds) || 0);
    const mimeType = String(req.file.mimetype || "video/webm").split(";")[0];

    db.prepare(
      `INSERT INTO meeting_recordings (
         id, meeting_id, file_name, original_name, mime_type, duration_seconds, file_size_bytes,
         recorded_by, processing_status, processing_engine
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'UPLOADED', 'MEETILY_LOCAL')`,
    ).run(
      recId,
      req.params.id,
      req.file.filename,
      req.file.originalname || req.file.filename,
      mimeType,
      durationSec,
      req.file.size,
      user.username,
    );

    const record = db.prepare("SELECT * FROM meeting_recordings WHERE id = ?").get(recId);
    res.json({ success: true, recording: record });
  },
);

// Authenticated HTTP Byte-Range Streaming for Meeting Recordings (Scrub/Seek Enabled)
teamRouter.get("/api/team/recordings/:id/stream", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const rec = db.prepare("SELECT * FROM meeting_recordings WHERE id = ?").get(req.params.id) as any;
  if (!rec) return res.status(404).json({ error: "Recording not found." });
  if (!canAccessMeeting(rec.meeting_id, user)) {
    return res.status(403).json({ error: "Forbidden: You are not authorized to stream this recording." });
  }

  // Strict path confinement check
  const safeBase = path.basename(rec.file_name);
  const fullPath = path.resolve(RECORDINGS_DIR, safeBase);
  if (!fullPath.startsWith(RECORDINGS_DIR + path.sep) || !fs.existsSync(fullPath)) {
    return res.status(404).json({ error: "Recording media file unavailable on disk." });
  }

  const stat = fs.statSync(fullPath);
  const fileSize = stat.size;
  const range = req.headers.range;
  const contentType = rec.mime_type || "video/webm";

  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "private, max-age=3600");

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    if (Number.isNaN(start) || start >= fileSize || end >= fileSize || start > end) {
      return res.status(416).setHeader("Content-Range", `bytes */${fileSize}`).end();
    }
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Content-Length": end - start + 1,
      "Content-Type": contentType,
    });
    fs.createReadStream(fullPath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": contentType,
    });
    fs.createReadStream(fullPath).pipe(res);
  }
});

// Trigger Meetily Local Whisper Transcription + Auto-Summary
teamRouter.post("/api/team/recordings/:id/process", async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const rec = db.prepare("SELECT * FROM meeting_recordings WHERE id = ?").get(req.params.id) as any;
  if (!rec) return res.status(404).json({ success: false, error: "Recording not found." });
  if (!canAccessMeeting(rec.meeting_id, user)) {
    return res.status(403).json({ success: false, error: "Forbidden." });
  }

  const meeting = db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(rec.meeting_id) as any;
  const templateType = (req.body?.templateType || meeting.summary_template || "EXECUTIVE_STANDARD") as MeetilyTemplateType;
  const safeBase = path.basename(rec.file_name);
  const fullPath = path.resolve(RECORDINGS_DIR, safeBase);

  db.prepare("UPDATE meeting_recordings SET processing_status = 'TRANSCRIBING', processing_error = NULL WHERE id = ?").run(rec.id);

  try {
    const speakerEvents = db
      .prepare("SELECT * FROM meeting_speaker_events WHERE meeting_id = ? ORDER BY offset_seconds ASC")
      .all(rec.meeting_id) as any[];

    const existingTr = db
      .prepare("SELECT * FROM meeting_transcripts WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(rec.meeting_id) as any;
    let existingLiveSegments: TranscriptSegment[] = [];
    try {
      existingLiveSegments = existingTr?.segments_json ? JSON.parse(existingTr.segments_json) : [];
    } catch {}

    const rosterRows = db
      .prepare(
        `SELECT p.username, COALESCE(u.name, p.display_name, p.username) as display_name, COALESCE(u.role, p.department, 'GENERAL') as dept
         FROM meeting_participants p
         LEFT JOIN users u ON LOWER(TRIM(u.username)) = LOWER(TRIM(p.username))
         WHERE p.meeting_id = ?`,
      )
      .all(rec.meeting_id) as any[];

    const roster = rosterRows.map((r) => ({
      username: r.username,
      displayName: r.display_name || r.username,
      department: String(r.dept || "GENERAL").toUpperCase(),
    }));
    const hostKeyLower = String(meeting.host_username || "").trim().toLowerCase();
    const fallbackHost =
      roster.find((r) => String(r.username || "").trim().toLowerCase() === hostKeyLower) ||
      roster[0] || { username: user.username, displayName: user.name, department: user.role };

    const linkedEntitiesPre = db
      .prepare("SELECT entity_type, entity_id, entity_label, entity_status FROM meeting_entity_links WHERE meeting_id = ?")
      .all(rec.meeting_id) as any[];
    const preferredLang = req.body?.language === "en" ? "en" : "id";

    let finalSegments: TranscriptSegment[] = existingLiveSegments;
    let engineUsed = "MEETILY_LIVE_CAPTIONS_KBBI";
    let detectedLang: "id" | "en" = preferredLang;

    if (fs.existsSync(fullPath)) {
      try {
        const transcribed = await transcribeRecordingLocally({
          filePath: fullPath,
          speakerEvents,
          fallbackHost,
          existingLiveSegments,
          preferredLanguage: preferredLang,
          meetingTitle: meeting.title,
          rosterNames: roster.map((r) => r.displayName),
          linkedEntityLabels: linkedEntitiesPre.map((e) => e.entity_label),
        });
        if (transcribed.segments.length > 0) {
          finalSegments = transcribed.segments;
          engineUsed = transcribed.engine;
          detectedLang = transcribed.language;
        }
      } catch (err: any) {
        console.warn("[TeamAPI] Local Whisper skipped/fallback:", err?.message);
      }
    }

    const fullText = formatSegmentsAsPlainText(finalSegments);
    const trId = existingTr?.id || `TR-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;

    if (existingTr) {
      db.prepare(
        `UPDATE meeting_transcripts
         SET recording_id = ?, source = ?, language = ?, full_text = ?, segments_json = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).run(rec.id, engineUsed, detectedLang, fullText, JSON.stringify(finalSegments), trId);
    } else {
      db.prepare(
        `INSERT INTO meeting_transcripts (id, meeting_id, recording_id, source, language, full_text, segments_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(trId, rec.meeting_id, rec.id, engineUsed, detectedLang, fullText, JSON.stringify(finalSegments));
    }

    db.prepare("UPDATE meeting_recordings SET processing_status = 'SUMMARIZING', processing_engine = ? WHERE id = ?").run(
      engineUsed,
      rec.id,
    );

    const linkedEntities = db
      .prepare("SELECT entity_type, entity_id, entity_label, entity_status FROM meeting_entity_links WHERE meeting_id = ?")
      .all(rec.meeting_id) as any[];
    let agenda: any[] = [];
    try {
      agenda = JSON.parse(meeting.agenda_json || "[]");
    } catch {}

    const summary = await generateMeetilySummary({
      title: meeting.title,
      description: meeting.description,
      agenda,
      segments: finalSegments,
      templateType,
      roster,
      linkedEntities,
      meetingDateIso: meeting.start_time,
    });

    const sumId = `SUM-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
    db.prepare(
      `INSERT INTO meeting_summaries (
         id, meeting_id, recording_id, template_type, engine_used,
         summary_markdown, decisions_json, risks_json, draft_tasks_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      sumId,
      rec.meeting_id,
      rec.id,
      summary.templateType,
      summary.engineUsed,
      summary.summaryMarkdown,
      JSON.stringify(summary.decisions),
      JSON.stringify(summary.risks),
      JSON.stringify(summary.draftTasks),
    );

    db.prepare("UPDATE meeting_recordings SET processing_status = 'READY' WHERE id = ?").run(rec.id);

    res.json({
      success: true,
      transcript: { id: trId, segments: finalSegments, full_text: fullText, source: engineUsed },
      summary: { id: sumId, ...summary },
    });
  } catch (err: any) {
    db.prepare("UPDATE meeting_recordings SET processing_status = 'FAILED', processing_error = ? WHERE id = ?").run(
      String(err?.message || "Processing failed").slice(0, 300),
      rec.id,
    );
    res.status(500).json({ success: false, error: err?.message || "Meetily processing failed." });
  }
});

// Edit Transcript Manually or Paste Notes (with optional local KBBI-V + Viterbi ML normalization)
teamRouter.put("/api/team/meetings/:id/transcript", async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  if (!canAccessMeeting(req.params.id, user)) {
    return res.status(403).json({ success: false, error: "Forbidden." });
  }

  const { segments, rawText, normalizeKbbi } = req.body || {};
  const existing = db
    .prepare("SELECT id FROM meeting_transcripts WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(req.params.id) as { id: string } | undefined;

  let normalizedSegments: TranscriptSegment[] = Array.isArray(segments) ? segments : [];
  if (normalizedSegments.length === 0 && typeof rawText === "string" && rawText.trim()) {
    normalizedSegments = rawText
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line, idx) => ({
        id: `SEG-M-${idx + 1}`,
        startSec: idx * 15,
        endSec: (idx + 1) * 15,
        speakerUsername: user.username,
        speakerName: user.name,
        department: user.role,
        text: line,
        rawText: line,
        source: "MANUAL" as const,
      }));
  }

  if (normalizeKbbi && normalizedSegments.length > 0) {
    normalizedSegments = await normalizeTranscriptSegmentsWithKbbi(normalizedSegments);
  }

  // Self-learning online feedback: learn bigram transitions & domain phrasing from host-curated lines
  try {
    const feedbackSamples = normalizedSegments
      .slice(0, 20)
      .filter((s) => s.text && s.text.trim().length >= 12)
      .map((s) => ({
        label: classifySentenceSpeechAct(s.text).topLabel,
        text: s.text,
      }));
    if (feedbackSamples.length > 0) {
      recordNlpFeedback(feedbackSamples);
    }
  } catch {}

  const fullText = formatSegmentsAsPlainText(normalizedSegments);
  const trId = existing?.id || `TR-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;

  if (existing) {
    db.prepare(
      `UPDATE meeting_transcripts
       SET segments_json = ?, full_text = ?, is_edited = 1, updated_by = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).run(JSON.stringify(normalizedSegments), fullText, user.username, trId);
  } else {
    db.prepare(
      `INSERT INTO meeting_transcripts (id, meeting_id, source, language, full_text, segments_json, is_edited, updated_by)
       VALUES (?, ?, 'MANUAL', 'id', ?, ?, 1, ?)`,
    ).run(trId, req.params.id, fullText, JSON.stringify(normalizedSegments), user.username);
  }

  res.json({ success: true, transcript: { id: trId, segments: normalizedSegments, full_text: fullText } });
});

// Generate or Regenerate Meetily Summary with Selected Template
teamRouter.post("/api/team/meetings/:id/summarize", async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  if (!canAccessMeeting(req.params.id, user)) {
    return res.status(403).json({ success: false, error: "Forbidden." });
  }

  const meeting = db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(req.params.id) as any;
  if (!meeting) return res.status(404).json({ success: false, error: "Meeting not found." });

  const templateType = (req.body?.templateType || meeting.summary_template || "EXECUTIVE_STANDARD") as MeetilyTemplateType;
  const rawNotesFallback = typeof req.body?.rawNotes === "string" ? req.body.rawNotes : undefined;

  const tr = db
    .prepare("SELECT * FROM meeting_transcripts WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(meeting.id) as any;
  let segments: TranscriptSegment[] = [];
  try {
    segments = tr?.segments_json ? JSON.parse(tr.segments_json) : [];
  } catch {}

  const rosterRows = db
    .prepare(
      `SELECT p.username, COALESCE(u.name, p.display_name, p.username) as display_name, COALESCE(u.role, p.department, 'GENERAL') as dept
       FROM meeting_participants p
       LEFT JOIN users u ON u.username = p.username
       WHERE p.meeting_id = ?`,
    )
    .all(meeting.id) as any[];
  const roster = rosterRows.map((r) => ({
    username: r.username,
    displayName: r.display_name || r.username,
    department: String(r.dept || "GENERAL").toUpperCase(),
  }));

  const linkedEntities = db
    .prepare("SELECT entity_type, entity_id, entity_label, entity_status FROM meeting_entity_links WHERE meeting_id = ?")
    .all(meeting.id) as any[];

  let agenda: any[] = [];
  try {
    agenda = JSON.parse(meeting.agenda_json || "[]");
  } catch {}

  const summary = await generateMeetilySummary({
    title: meeting.title,
    description: meeting.description,
    agenda,
    segments,
    rawTextFallback: rawNotesFallback || tr?.full_text,
    templateType,
    roster,
    linkedEntities,
    meetingDateIso: meeting.start_time,
  });

  const sumId = `SUM-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  db.prepare(
    `INSERT INTO meeting_summaries (
       id, meeting_id, recording_id, template_type, engine_used,
       summary_markdown, decisions_json, risks_json, draft_tasks_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    sumId,
    meeting.id,
    tr?.recording_id || null,
    summary.templateType,
    summary.engineUsed,
    summary.summaryMarkdown,
    JSON.stringify(summary.decisions),
    JSON.stringify(summary.risks),
    JSON.stringify(summary.draftTasks),
  );

  db.prepare("UPDATE team_meetings SET summary_template = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(
    templateType,
    meeting.id,
  );

  res.json({
    success: true,
    summary: {
      id: sumId,
      meeting_id: meeting.id,
      template_type: summary.templateType,
      engine_used: summary.engineUsed,
      summary_markdown: summary.summaryMarkdown,
      decisions: summary.decisions,
      risks: summary.risks,
      draft_tasks: summary.draftTasks,
      is_published: 0,
      created_at: new Date().toISOString(),
    },
  });
});

// Meetily Clean Markdown (.md) Export
teamRouter.get("/api/team/meetings/:id/minutes.md", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  if (!canAccessMeeting(req.params.id, user)) {
    return res.status(403).json({ error: "Forbidden." });
  }

  const meeting = db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(req.params.id) as any;
  if (!meeting) return res.status(404).json({ error: "Meeting not found." });

  const summary = db
    .prepare("SELECT * FROM meeting_summaries WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(meeting.id) as any;
  const transcript = db
    .prepare("SELECT full_text FROM meeting_transcripts WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(meeting.id) as any;
  const tasks = db
    .prepare("SELECT * FROM meeting_action_tasks WHERE meeting_id = ? ORDER BY due_date ASC")
    .all(meeting.id) as any[];

  const mdParts = [
    summary?.summary_markdown || `# ${meeting.title}\n\nNo summary generated yet.`,
    "",
    "## Published Action Tasks & Deadlines",
    tasks.length > 0
      ? tasks
          .map(
            (t) =>
              `- [${t.status === "COMPLETED" ? "x" : " "}] **${t.title}** (@${t.assignee_username} · ${t.department} · ${t.priority} · Due ${new Date(
                t.due_date,
              ).toLocaleDateString("en-US")})`,
          )
          .join("\n")
      : "- No tasks published yet.",
    "",
    "## Full Transcript",
    transcript?.full_text || "_No transcript recorded._",
  ];

  const safeSlug = String(meeting.room_code || meeting.id).replace(/[^a-zA-Z0-9_-]/g, "");
  res.setHeader("Content-Type", "text/markdown; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${safeSlug}-minutes.md"`);
  res.send(mdParts.join("\n"));
});

// Remove Meeting Minutes (clears recordings, transcripts, speaker events, and summaries for host or admin; preserves published ERP tasks)
teamRouter.delete("/api/team/meetings/:id/minutes", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });

  const meeting = db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(req.params.id) as any;
  if (!meeting) {
    return res.status(404).json({ success: false, error: "Meeting not found." });
  }

  const isHost =
    String(meeting.host_username || "").trim().toLowerCase() ===
    user.username.trim().toLowerCase();
  const isAdmin = ["FC", "ADMIN", "SUPERADMIN", "GOD_MODE", "DIRECTOR", "BOD"].includes(user.role);
  if (!isHost && !isAdmin) {
    return res.status(403).json({
      success: false,
      error: "Only the meeting host or an administrator can remove meeting minutes.",
    });
  }

  const recRows = db
    .prepare("SELECT id, file_name FROM meeting_recordings WHERE meeting_id = ?")
    .all(meeting.id) as Array<{ id: string; file_name: string }>;

  db.transaction(() => {
    db.prepare("DELETE FROM meeting_summaries WHERE meeting_id = ?").run(meeting.id);
    db.prepare("DELETE FROM meeting_transcripts WHERE meeting_id = ?").run(meeting.id);
    db.prepare("DELETE FROM meeting_speaker_events WHERE meeting_id = ?").run(meeting.id);
    db.prepare("DELETE FROM meeting_recordings WHERE meeting_id = ?").run(meeting.id);
    db.prepare("UPDATE meeting_action_tasks SET summary_id = NULL WHERE meeting_id = ?").run(meeting.id);
  })();

  for (const rec of recRows) {
    const safeName = path.basename(String(rec.file_name || ""));
    if (!safeName) continue;
    const resolvedPath = path.resolve(RECORDINGS_DIR, safeName);
    if (resolvedPath.startsWith(RECORDINGS_DIR + path.sep)) {
      try {
        if (fs.existsSync(resolvedPath)) {
          fs.unlinkSync(resolvedPath);
        }
      } catch {}
    }
  }

  res.json({
    success: true,
    clearedMeetingId: meeting.id,
    removedRecordings: recRows.length,
  });
});

// Recordings Archive Listing (with full-text transcript search)
teamRouter.get("/api/team/archive", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const q = String(req.query.q || "").trim().toLowerCase();
  const meetings = db
    .prepare(
      `SELECT DISTINCT m.*
       FROM team_meetings m
       LEFT JOIN meeting_participants p ON p.meeting_id = m.id
       LEFT JOIN meeting_recordings r ON r.meeting_id = m.id
       LEFT JOIN meeting_transcripts t ON t.meeting_id = m.id
       LEFT JOIN meeting_summaries s ON s.meeting_id = m.id
       WHERE (
         r.id IS NOT NULL
         OR t.id IS NOT NULL
         OR s.id IS NOT NULL
         OR (m.status = 'ENDED' AND COALESCE(m.call_mode, 'ROOM_MEETING') NOT IN ('DIRECT_CALL', 'DIRECT_VIDEO'))
       )
         AND (${isExecutiveOrAdmin(user) ? "1=1" : "p.username = ? OR m.host_username = ? OR m.department = ?"})
       ORDER BY m.start_time DESC
       LIMIT 80`,
    )
    .all(...(isExecutiveOrAdmin(user) ? [] : [user.username, user.username, user.role])) as any[];

  let items = meetings.map((m) => {
    const hydrated = hydrateMeeting(m);
    const tr = db
      .prepare("SELECT id, full_text, segments_json, source FROM meeting_transcripts WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(m.id) as any;
    const sum = db
      .prepare("SELECT * FROM meeting_summaries WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(m.id) as any;
    return {
      ...hydrated,
      transcript_preview: tr?.full_text ? String(tr.full_text).slice(0, 320) : "",
      transcript_full: tr?.full_text || "",
      latest_summary: sum
        ? {
            ...sum,
            decisions: (() => {
              try {
                return JSON.parse(sum.decisions_json || "[]");
              } catch {
                return [];
              }
            })(),
            risks: (() => {
              try {
                return JSON.parse(sum.risks_json || "[]");
              } catch {
                return [];
              }
            })(),
            draft_tasks: (() => {
              try {
                return JSON.parse(sum.draft_tasks_json || "[]");
              } catch {
                return [];
              }
            })(),
          }
        : null,
    };
  });

  if (q) {
    items = items.filter(
      (it: any) =>
        it.title.toLowerCase().includes(q) ||
        it.room_code.toLowerCase().includes(q) ||
        String(it.transcript_full || "").toLowerCase().includes(q) ||
        String(it.latest_summary?.summary_markdown || "").toLowerCase().includes(q),
    );
  }

  res.json({ success: true, archive: items });
});

// =========================================================================
// HOST TASK REVIEW GATE -> PUBLISH DEADLINED ACTION TASKS
// =========================================================================

const publishTasksSchema = z.object({
  summaryId: z.string().optional(),
  postSummaryToThread: z.boolean().optional(),
  tasks: z
    .array(
      z.object({
        title: z.string().trim().min(2).max(200),
        description: z.string().trim().max(1500).optional(),
        assigneeUsername: z.string().trim().min(1),
        department: z.string().trim().min(1),
        priority: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW"]).default("MEDIUM"),
        dueDate: z.string().min(8),
        linkedEntityType: z.string().optional(),
        linkedEntityId: z.string().optional(),
        linkedEntityLabel: z.string().optional(),
        sourceTimestampSec: z.number().optional(),
      }),
    )
    .min(1)
    .max(30),
});

teamRouter.post("/api/team/meetings/:id/publish-tasks", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  if (!canModerateMeeting(req.params.id, user)) {
    return res.status(403).json({ success: false, error: "Only the meeting host or co-host can publish tasks." });
  }

  const parsed = publishTasksSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "Provide at least one valid task with assignee and due date." });
  }

  const meeting = db.prepare("SELECT * FROM team_meetings WHERE id = ?").get(req.params.id) as any;
  if (!meeting) return res.status(404).json({ success: false, error: "Meeting not found." });

  const createdTasks: any[] = [];
  const insertStmt = db.prepare(`
    INSERT INTO meeting_action_tasks (
      id, meeting_id, summary_id, title, description, assignee_username, department,
      created_by, priority, due_date, status, progress,
      linked_entity_type, linked_entity_id, linked_entity_label, source_timestamp_sec
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', 0, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    for (const t of parsed.data.tasks) {
      const taskId = `TASK-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      const dueIso = new Date(t.dueDate).toISOString();
      insertStmt.run(
        taskId,
        meeting.id,
        parsed.data.summaryId || null,
        t.title,
        t.description || "",
        t.assigneeUsername,
        t.department.toUpperCase(),
        user.username,
        t.priority,
        dueIso,
        t.linkedEntityType || null,
        t.linkedEntityId || null,
        t.linkedEntityLabel || null,
        typeof t.sourceTimestampSec === "number" ? t.sourceTimestampSec : null,
      );
      createdTasks.push({ id: taskId, ...t, due_date: dueIso });
    }

    if (parsed.data.summaryId) {
      db.prepare(
        "UPDATE meeting_summaries SET is_published = 1, published_by = ?, published_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).run(user.username, parsed.data.summaryId);
    }
  })();

  // Self-learning online feedback: reinforce Naive Bayes ACTION_ITEM weights from approved tasks
  try {
    const taskSamples = parsed.data.tasks.map((t) => ({
      label: "ACTION_ITEM" as const,
      text: `${t.title}${t.description ? ". " + t.description : ""}`,
    }));
    recordNlpFeedback(taskSamples);
  } catch {}

  // Auto-post minutes & published checklist back to originating Team chat thread
  if (meeting.thread_id && parsed.data.postSummaryToThread !== false) {
    const minutesPayload = JSON.stringify({
      meetingId: meeting.id,
      roomCode: meeting.room_code,
      title: meeting.title,
      publishedBy: user.username,
      taskCount: createdTasks.length,
    });
    const checklist = createdTasks
      .slice(0, 6)
      .map(
        (t) =>
          `• [${t.priority}] ${t.title} — @${t.assigneeUsername} (Due ${new Date(t.due_date).toLocaleDateString("en-US")})`,
      )
      .join("\n");
    try {
      db.prepare(
        `INSERT INTO chat_messages (id, thread_id, sender_username, content, read_by)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        `MSG-${crypto.randomBytes(6).toString("hex")}`,
        meeting.thread_id,
        user.username,
        `[TEAM_MINUTES_CARD]${minutesPayload}[/TEAM_MINUTES_CARD]\nPublished **${createdTasks.length} action task(s)** from **${meeting.title}**:\n${checklist}`,
        JSON.stringify([user.username]),
      );
      db.prepare("UPDATE chat_threads SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(meeting.thread_id);
    } catch {}
  }

  // Push live Socket.io assignment notifications to every assignee
  const io = (global as any).io;
  if (io) {
    for (const t of createdTasks) {
      io.to(`user:${t.assigneeUsername}`).emit("team:notification", {
        type: "TASK_ASSIGNED",
        title: `New action task assigned: ${t.title}`,
        message: `From "${meeting.title}" · Due ${new Date(t.due_date).toLocaleDateString("en-US")} (${t.priority})`,
        taskId: t.id,
        meetingId: meeting.id,
        timestamp: new Date().toISOString(),
      });
    }
  }

  res.json({ success: true, count: createdTasks.length, tasks: createdTasks });
});

// =========================================================================
// CROSS-DEPARTMENT ACTION TASKS & DEADLINE EXTENSION GOVERNANCE
// =========================================================================

teamRouter.get("/api/team/tasks", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const scope = String(req.query.scope || "ALL_VISIBLE").toUpperCase();
  const department = String(req.query.department || "ALL").toUpperCase();
  const status = String(req.query.status || "ALL").toUpperCase();
  const priority = String(req.query.priority || "ALL").toUpperCase();
  const overdueOnly = req.query.overdue === "true";

  const rows = db
    .prepare(
      `SELECT t.*, m.title as meeting_title, m.room_code as meeting_room_code,
              COALESCE(u.name, t.assignee_username) as assignee_name,
              u.avatar_url as assignee_avatar_url
       FROM meeting_action_tasks t
       LEFT JOIN team_meetings m ON m.id = t.meeting_id
       LEFT JOIN users u ON LOWER(TRIM(u.username)) = LOWER(TRIM(t.assignee_username))
       ORDER BY
         CASE WHEN t.status = 'COMPLETED' THEN 1 ELSE 0 END,
         t.due_date ASC`,
    )
    .all() as any[];

  const nowMs = Date.now();
  const canSeeAll = isExecutiveOrAdmin(user);

  const filtered = rows
    .filter((t) => {
      if (!canSeeAll && t.assignee_username !== user.username && t.created_by !== user.username && t.department !== user.role) {
        return false;
      }
      if (scope === "MINE" && t.assignee_username !== user.username) return false;
      if (scope === "CREATED" && t.created_by !== user.username) return false;
      if (department !== "ALL" && t.department !== department) return false;
      if (status !== "ALL" && t.status !== status) return false;
      if (priority !== "ALL" && t.priority !== priority) return false;
      const isOverdue = t.status !== "COMPLETED" && new Date(t.due_date).getTime() < nowMs;
      if (overdueOnly && !isOverdue) return false;
      return true;
    })
    .map((t) => {
      const dueMs = new Date(t.due_date).getTime();
      const hoursLeft = (dueMs - nowMs) / 3600000;
      return {
        ...t,
        is_overdue: t.status !== "COMPLETED" && hoursLeft < 0,
        is_due_soon: t.status !== "COMPLETED" && hoursLeft >= 0 && hoursLeft <= 24,
        hours_remaining: Math.round(hoursLeft * 10) / 10,
      };
    });

  res.json({ success: true, tasks: filtered });
});

teamRouter.patch("/api/team/tasks/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const task = db.prepare("SELECT * FROM meeting_action_tasks WHERE id = ?").get(req.params.id) as any;
  if (!task) return res.status(404).json({ success: false, error: "Task not found." });

  const isOwner = task.assignee_username === user.username;
  const isHost = task.created_by === user.username || isExecutiveOrAdmin(user);
  if (!isOwner && !isHost) {
    return res.status(403).json({ success: false, error: "Not authorized to update this task." });
  }

  const { status, progress, completionNotes, blockerNote, dueDate, priority, assigneeUsername, department } = req.body || {};
  const updates: string[] = [];
  const params: any[] = [];

  if (status && ["OPEN", "IN_PROGRESS", "IN_REVIEW", "COMPLETED", "BLOCKED"].includes(status)) {
    updates.push("status = ?");
    params.push(status);
    if (status === "COMPLETED") {
      updates.push("progress = 100");
      updates.push("completed_at = CURRENT_TIMESTAMP");
    }
  }
  if (typeof progress === "number" && status !== "COMPLETED") {
    updates.push("progress = ?");
    params.push(Math.max(0, Math.min(100, Math.round(progress))));
  }
  if (typeof completionNotes === "string") {
    updates.push("completion_notes = ?");
    params.push(completionNotes.trim().slice(0, 1000));
  }
  if (typeof blockerNote === "string") {
    updates.push("blocker_note = ?");
    params.push(blockerNote.trim().slice(0, 600));
  }
  if (isHost && dueDate) {
    updates.push("due_date = ?", "warned_24h = 0", "escalated_overdue = 0");
    params.push(new Date(dueDate).toISOString());
  }
  if (isHost && priority && ["CRITICAL", "HIGH", "MEDIUM", "LOW"].includes(priority)) {
    updates.push("priority = ?");
    params.push(priority);
  }
  if (isHost && assigneeUsername) {
    updates.push("assignee_username = ?");
    params.push(assigneeUsername);
  }
  if (isHost && department) {
    updates.push("department = ?");
    params.push(String(department).toUpperCase());
  }

  if (updates.length > 0) {
    updates.push("updated_at = CURRENT_TIMESTAMP");
    params.push(task.id);
    db.prepare(`UPDATE meeting_action_tasks SET ${updates.join(", ")} WHERE id = ?`).run(...params);
  }

  const updated = db.prepare("SELECT * FROM meeting_action_tasks WHERE id = ?").get(task.id);
  res.json({ success: true, task: updated });
});

// Assignee requests deadline extension
teamRouter.post("/api/team/tasks/:id/extension", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const task = db.prepare("SELECT * FROM meeting_action_tasks WHERE id = ?").get(req.params.id) as any;
  if (!task) return res.status(404).json({ success: false, error: "Task not found." });
  if (task.assignee_username !== user.username && !isExecutiveOrAdmin(user)) {
    return res.status(403).json({ success: false, error: "Only the assigned owner can request an extension." });
  }

  const { requestedDueDate, reason } = req.body || {};
  if (!requestedDueDate || !reason?.trim()) {
    return res.status(400).json({ success: false, error: "Provide a new target deadline and reason." });
  }

  const reqIso = new Date(requestedDueDate).toISOString();
  db.prepare(
    `UPDATE meeting_action_tasks
     SET extension_requested_due = ?, extension_reason = ?, extension_status = 'PENDING', updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
  ).run(reqIso, String(reason).trim().slice(0, 500), task.id);

  const io = (global as any).io;
  if (io && task.created_by) {
    io.to(`user:${task.created_by}`).emit("team:notification", {
      type: "TASK_EXTENSION_REQUEST",
      title: `Deadline extension requested by @${user.username}`,
      message: `"${task.title}" -> Proposed due: ${new Date(reqIso).toLocaleDateString("en-US")}`,
      taskId: task.id,
      timestamp: new Date().toISOString(),
    });
  }

  res.json({ success: true, task: db.prepare("SELECT * FROM meeting_action_tasks WHERE id = ?").get(task.id) });
});

// Host / Manager approves or rejects deadline extension
teamRouter.patch("/api/team/tasks/:id/extension", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const task = db.prepare("SELECT * FROM meeting_action_tasks WHERE id = ?").get(req.params.id) as any;
  if (!task) return res.status(404).json({ success: false, error: "Task not found." });
  if (task.created_by !== user.username && !isExecutiveOrAdmin(user)) {
    return res.status(403).json({ success: false, error: "Only the meeting host or manager can decide extensions." });
  }

  const decision = String(req.body?.decision || "").toUpperCase();
  if (!["APPROVED", "REJECTED"].includes(decision)) {
    return res.status(400).json({ success: false, error: "Decision must be APPROVED or REJECTED." });
  }

  if (decision === "APPROVED" && task.extension_requested_due) {
    db.prepare(
      `UPDATE meeting_action_tasks
       SET due_date = ?, extension_status = 'APPROVED', extension_reviewed_by = ?,
           warned_24h = 0, escalated_overdue = 0, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).run(task.extension_requested_due, user.username, task.id);
  } else {
    db.prepare(
      `UPDATE meeting_action_tasks
       SET extension_status = 'REJECTED', extension_reviewed_by = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).run(user.username, task.id);
  }

  const io = (global as any).io;
  if (io) {
    io.to(`user:${task.assignee_username}`).emit("team:notification", {
      type: "TASK_EXTENSION_DECISION",
      title: `Deadline extension ${decision.toLowerCase()}: ${task.title}`,
      message: `Reviewed by ${user.name}`,
      taskId: task.id,
      timestamp: new Date().toISOString(),
    });
  }

  res.json({ success: true, task: db.prepare("SELECT * FROM meeting_action_tasks WHERE id = ?").get(task.id) });
});

teamRouter.delete("/api/team/tasks/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const task = db.prepare("SELECT * FROM meeting_action_tasks WHERE id = ?").get(req.params.id) as any;
  if (!task) return res.status(404).json({ success: false, error: "Task not found." });
  if (task.created_by !== user.username && !isExecutiveOrAdmin(user)) {
    return res.status(403).json({ success: false, error: "Not authorized to delete this task." });
  }
  db.prepare("DELETE FROM meeting_action_tasks WHERE id = ?").run(task.id);
  res.json({ success: true });
});
