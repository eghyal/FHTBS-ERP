/**
 * Cal.diy-Inspired Multi-User Availability, Conflict Detection, Recurrence & Deadline SLA Engine
 * Cross-references:
 * 1. Per-user working hours, buffers & focus blocks (user_availability_rules)
 * 2. Accepted/Scheduled ERP Team meetings (team_meetings + meeting_participants)
 * 3. Approved HR Leave records (hr_leaves)
 * Plus a background SLA worker dispatching 15m meeting join reminders, 24h deadline warnings,
 * and overdue escalations over Socket.io.
 */

import db from "../db/database.ts";

export interface WorkingDayRule {
  enabled: boolean;
  start: string; // "08:00"
  end: string; // "17:00"
}

export interface UserAvailabilityConfig {
  username: string;
  timezone: string;
  workingHours: Record<string, WorkingDayRule>; // "0".."6" (Sun..Sat)
  bufferBeforeMin: number;
  bufferAfterMin: number;
  maxDailyMeetings: number;
  focusBlocks: Array<{ dayOfWeek: number; start: string; end: string; label?: string }>;
}

export interface RecurrenceRule {
  frequency: "NONE" | "DAILY" | "WEEKLY" | "BIWEEKLY" | "MONTHLY";
  count?: number; // max 12 occurrences per batch
  weekdays?: number[]; // 0-6
}

export interface ConflictDetail {
  username: string;
  reason: "MEETING_CONFLICT" | "BUFFER_CONFLICT" | "HR_APPROVED_LEAVE" | "OUTSIDE_WORKING_HOURS" | "FOCUS_BLOCK";
  detail: string;
  severity: "HARD" | "SOFT";
}

export interface AvailableSlotOption {
  startTime: string;
  endTime: string;
  status: "AVAILABLE" | "TIGHT_BUFFER" | "CONFLICT";
  conflicts: ConflictDetail[];
}

export const DEFAULT_WORKING_HOURS: Record<string, WorkingDayRule> = {
  "0": { enabled: false, start: "09:00", end: "17:00" },
  "1": { enabled: true, start: "08:00", end: "17:00" },
  "2": { enabled: true, start: "08:00", end: "17:00" },
  "3": { enabled: true, start: "08:00", end: "17:00" },
  "4": { enabled: true, start: "08:00", end: "17:00" },
  "5": { enabled: true, start: "08:00", end: "17:00" },
  "6": { enabled: false, start: "09:00", end: "13:00" },
};

export function getUserAvailability(username: string): UserAvailabilityConfig {
  const row = db
    .prepare("SELECT * FROM user_availability_rules WHERE username = ?")
    .get(username) as any;

  if (!row) {
    return {
      username,
      timezone: "Asia/Jakarta",
      workingHours: DEFAULT_WORKING_HOURS,
      bufferBeforeMin: 10,
      bufferAfterMin: 10,
      maxDailyMeetings: 8,
      focusBlocks: [],
    };
  }

  let workingHours = DEFAULT_WORKING_HOURS;
  let focusBlocks: any[] = [];
  try {
    workingHours = JSON.parse(row.working_hours_json || "{}") || DEFAULT_WORKING_HOURS;
  } catch {}
  try {
    focusBlocks = JSON.parse(row.focus_blocks_json || "[]") || [];
  } catch {}

  return {
    username,
    timezone: row.timezone || "Asia/Jakarta",
    workingHours,
    bufferBeforeMin: Number(row.buffer_before_min ?? 10),
    bufferAfterMin: Number(row.buffer_after_min ?? 10),
    maxDailyMeetings: Number(row.max_daily_meetings ?? 8),
    focusBlocks,
  };
}

export function saveUserAvailability(config: UserAvailabilityConfig) {
  db.prepare(
    `
    INSERT INTO user_availability_rules (
      username, timezone, working_hours_json, buffer_before_min, buffer_after_min,
      max_daily_meetings, focus_blocks_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(username) DO UPDATE SET
      timezone = excluded.timezone,
      working_hours_json = excluded.working_hours_json,
      buffer_before_min = excluded.buffer_before_min,
      buffer_after_min = excluded.buffer_after_min,
      max_daily_meetings = excluded.max_daily_meetings,
      focus_blocks_json = excluded.focus_blocks_json,
      updated_at = CURRENT_TIMESTAMP
  `,
  ).run(
    config.username,
    config.timezone || "Asia/Jakarta",
    JSON.stringify(config.workingHours || DEFAULT_WORKING_HOURS),
    Math.max(0, Math.min(60, Number(config.bufferBeforeMin) || 0)),
    Math.max(0, Math.min(60, Number(config.bufferAfterMin) || 0)),
    Math.max(1, Math.min(20, Number(config.maxDailyMeetings) || 8)),
    JSON.stringify(config.focusBlocks || []),
  );
}

function parseHmToMinutes(hm: string): number {
  const [h, m] = String(hm || "08:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Generates recurring occurrence timestamps from a start/end window & RecurrenceRule
 */
export function expandRecurrenceOccurrences(
  startIso: string,
  endIso: string,
  rule?: RecurrenceRule | null,
): Array<{ startTime: string; endTime: string }> {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const durationMs = Math.max(15 * 60000, end.getTime() - start.getTime());

  if (!rule || rule.frequency === "NONE") {
    return [{ startTime: start.toISOString(), endTime: new Date(start.getTime() + durationMs).toISOString() }];
  }

  const maxCount = Math.max(1, Math.min(12, Number(rule.count) || 4));
  const occurrences: Array<{ startTime: string; endTime: string }> = [];
  const cursor = new Date(start.getTime());

  for (let i = 0; i < maxCount; i++) {
    const occStart = new Date(cursor.getTime());
    const occEnd = new Date(occStart.getTime() + durationMs);
    occurrences.push({ startTime: occStart.toISOString(), endTime: occEnd.toISOString() });

    if (rule.frequency === "DAILY") {
      cursor.setDate(cursor.getDate() + 1);
    } else if (rule.frequency === "WEEKLY") {
      cursor.setDate(cursor.getDate() + 7);
    } else if (rule.frequency === "BIWEEKLY") {
      cursor.setDate(cursor.getDate() + 14);
    } else if (rule.frequency === "MONTHLY") {
      cursor.setMonth(cursor.getMonth() + 1);
    }
  }

  return occurrences;
}

/**
 * Checks hard & soft conflicts for a set of users in a specific [startIso, endIso] window
 */
export function detectSchedulingConflicts(params: {
  usernames: string[];
  startTime: string;
  endTime: string;
  excludeMeetingId?: string;
}): ConflictDetail[] {
  const startMs = new Date(params.startTime).getTime();
  const endMs = new Date(params.endTime).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return [];

  const uniqueUsers = Array.from(new Set(params.usernames.filter(Boolean)));
  if (uniqueUsers.length === 0) return [];

  const dayIso = params.startTime.slice(0, 10);
  const dayOfWeek = new Date(params.startTime).getDay();
  const slotStartMin = new Date(params.startTime).getHours() * 60 + new Date(params.startTime).getMinutes();
  const slotEndMin = new Date(params.endTime).getHours() * 60 + new Date(params.endTime).getMinutes();

  const conflicts: ConflictDetail[] = [];

  // Query overlapping active meetings on the same day window
  const windowMinIso = new Date(startMs - 120 * 60000).toISOString();
  const windowMaxIso = new Date(endMs + 120 * 60000).toISOString();

  const placeholders = uniqueUsers.map(() => "?").join(",");
  const existingMeetings = db
    .prepare(
      `
      SELECT m.id, m.title, m.start_time, m.end_time, p.username, p.rsvp_status
      FROM team_meetings m
      JOIN meeting_participants p ON m.id = p.meeting_id
      WHERE p.username IN (${placeholders})
        AND m.status IN ('SCHEDULED', 'LIVE')
        AND p.rsvp_status != 'DECLINED'
        AND m.end_time >= ?
        AND m.start_time <= ?
    `,
    )
    .all(...uniqueUsers, windowMinIso, windowMaxIso) as any[];

  // Query approved HR leaves covering this date
  let approvedLeaves: any[] = [];
  try {
    approvedLeaves = db
      .prepare(
        `
        SELECT employee_username, leave_type, start_date, end_date
        FROM hr_leaves
        WHERE employee_username IN (${placeholders})
          AND status = 'APPROVED'
          AND start_date <= ?
          AND end_date >= ?
      `,
      )
      .all(...uniqueUsers, dayIso, dayIso) as any[];
  } catch {}

  for (const username of uniqueUsers) {
    const avail = getUserAvailability(username);

    // 1. HR Approved Leave check
    const leave = approvedLeaves.find((l) => l.employee_username === username);
    if (leave) {
      conflicts.push({
        username,
        reason: "HR_APPROVED_LEAVE",
        detail: `On approved ${leave.leave_type} leave (${leave.start_date} to ${leave.end_date})`,
        severity: "HARD",
      });
    }

    // 2. Working hours check
    const dayRule = avail.workingHours[String(dayOfWeek)];
    if (dayRule) {
      if (!dayRule.enabled) {
        conflicts.push({
          username,
          reason: "OUTSIDE_WORKING_HOURS",
          detail: "Non-working day per availability rules",
          severity: "SOFT",
        });
      } else {
        const workStart = parseHmToMinutes(dayRule.start);
        const workEnd = parseHmToMinutes(dayRule.end);
        if (slotStartMin < workStart || slotEndMin > workEnd) {
          conflicts.push({
            username,
            reason: "OUTSIDE_WORKING_HOURS",
            detail: `Outside working hours (${dayRule.start}–${dayRule.end})`,
            severity: "SOFT",
          });
        }
      }
    }

    // 3. Focus blocks check
    for (const block of avail.focusBlocks || []) {
      if (Number(block.dayOfWeek) === dayOfWeek) {
        const bStart = parseHmToMinutes(block.start);
        const bEnd = parseHmToMinutes(block.end);
        if (slotStartMin < bEnd && slotEndMin > bStart) {
          conflicts.push({
            username,
            reason: "FOCUS_BLOCK",
            detail: `Focus block: ${block.label || "Deep Work"} (${block.start}–${block.end})`,
            severity: "SOFT",
          });
        }
      }
    }

    // 4. Existing meeting & buffer overlap check
    const userMeetings = existingMeetings.filter(
      (m) => m.username === username && m.id !== params.excludeMeetingId,
    );
    for (const m of userMeetings) {
      const mStart = new Date(m.start_time).getTime();
      const mEnd = new Date(m.end_time).getTime();
      if (startMs < mEnd && endMs > mStart) {
        conflicts.push({
          username,
          reason: "MEETING_CONFLICT",
          detail: `Overlaps "${m.title}"`,
          severity: "HARD",
        });
      } else {
        const bufStart = mStart - avail.bufferBeforeMin * 60000;
        const bufEnd = mEnd + avail.bufferAfterMin * 60000;
        if (startMs < bufEnd && endMs > bufStart) {
          conflicts.push({
            username,
            reason: "BUFFER_CONFLICT",
            detail: `Within ${avail.bufferBeforeMin}/${avail.bufferAfterMin}m buffer of "${m.title}"`,
            severity: "SOFT",
          });
        }
      }
    }
  }

  return conflicts;
}

/**
 * Cal.diy Collective Free-Slot Finder: evaluates 30-min stepped slots across a chosen date
 */
export function findCollectiveSlotsForDate(params: {
  usernames: string[];
  dateStr: string; // YYYY-MM-DD
  durationMinutes: number;
  excludeMeetingId?: string;
}): AvailableSlotOption[] {
  const duration = Math.max(15, Math.min(240, Number(params.durationMinutes) || 30));
  const [year, month, day] = params.dateStr.split("-").map(Number);
  if (!year || !month || !day) return [];

  const slots: AvailableSlotOption[] = [];
  // Evaluate working day grid from 08:00 to 17:30 in 30-min increments
  for (let startMin = 8 * 60; startMin + duration <= 18 * 60; startMin += 30) {
    const startDt = new Date(year, month - 1, day, Math.floor(startMin / 60), startMin % 60, 0, 0);
    const endDt = new Date(startDt.getTime() + duration * 60000);
    const conflicts = detectSchedulingConflicts({
      usernames: params.usernames,
      startTime: startDt.toISOString(),
      endTime: endDt.toISOString(),
      excludeMeetingId: params.excludeMeetingId,
    });

    const hasHard = conflicts.some((c) => c.severity === "HARD");
    const hasSoft = conflicts.some((c) => c.severity === "SOFT");
    slots.push({
      startTime: startDt.toISOString(),
      endTime: endDt.toISOString(),
      status: hasHard ? "CONFLICT" : hasSoft ? "TIGHT_BUFFER" : "AVAILABLE",
      conflicts,
    });
  }

  return slots;
}

// ============================================================================
// AUTOMATED MEETING REMINDER & TASK DEADLINE SLA WORKER
// ============================================================================

let slaWorkerHandle: ReturnType<typeof setInterval> | null = null;

export function runTeamDeadlineAndReminderSweep() {
  try {
    const io = (global as any).io;
    const now = new Date();
    const nowIso = now.toISOString();
    const in15MinIso = new Date(now.getTime() + 16 * 60000).toISOString();
    const in24HoursIso = new Date(now.getTime() + 24 * 3600000).toISOString();

    // 1. 15-minute upcoming meeting join reminders
    const upcomingReminders = db
      .prepare(
        `
        SELECT p.id as participant_id, p.username, m.id as meeting_id, m.room_code, m.title, m.start_time
        FROM meeting_participants p
        JOIN team_meetings m ON m.id = p.meeting_id
        WHERE m.status = 'SCHEDULED'
          AND p.rsvp_status != 'DECLINED'
          AND COALESCE(p.reminded_15m, 0) = 0
          AND m.start_time > ?
          AND m.start_time <= ?
      `,
      )
      .all(nowIso, in15MinIso) as any[];

    if (upcomingReminders.length > 0) {
      const markReminded = db.prepare("UPDATE meeting_participants SET reminded_15m = 1 WHERE id = ?");
      db.transaction((rows: any[]) => {
        for (const r of rows) markReminded.run(r.participant_id);
      })(upcomingReminders);

      if (io) {
        for (const r of upcomingReminders) {
          io.to(`user:${r.username}`).emit("team:notification", {
            type: "MEETING_REMINDER_15M",
            title: `Meeting starting soon: ${r.title}`,
            message: `Starts at ${new Date(r.start_time).toLocaleTimeString("en-US", {
              hour: "2-digit",
              minute: "2-digit",
            })}`,
            meetingId: r.meeting_id,
            roomCode: r.room_code,
            timestamp: nowIso,
          });
        }
      }
    }

    // 2. 24-hour approaching task deadline warnings
    const approachingTasks = db
      .prepare(
        `
        SELECT id, title, assignee_username, department, due_date, priority, meeting_id
        FROM meeting_action_tasks
        WHERE status NOT IN ('COMPLETED')
          AND COALESCE(warned_24h, 0) = 0
          AND due_date > ?
          AND due_date <= ?
      `,
      )
      .all(nowIso, in24HoursIso) as any[];

    if (approachingTasks.length > 0) {
      const markWarned = db.prepare("UPDATE meeting_action_tasks SET warned_24h = 1 WHERE id = ?");
      db.transaction((rows: any[]) => {
        for (const t of rows) markWarned.run(t.id);
      })(approachingTasks);

      if (io) {
        for (const t of approachingTasks) {
          io.to(`user:${t.assignee_username}`).emit("team:notification", {
            type: "TASK_DUE_24H",
            title: `Task deadline within 24h: ${t.title}`,
            message: `Priority ${t.priority} · Due ${new Date(t.due_date).toLocaleString("en-US")}`,
            taskId: t.id,
            meetingId: t.meeting_id,
            timestamp: nowIso,
          });
        }
      }
    }

    // 3. Overdue task escalations (notify assignee + meeting host)
    const overdueTasks = db
      .prepare(
        `
        SELECT id, title, assignee_username, created_by, department, due_date, priority, meeting_id
        FROM meeting_action_tasks
        WHERE status NOT IN ('COMPLETED')
          AND COALESCE(escalated_overdue, 0) = 0
          AND due_date < ?
      `,
      )
      .all(nowIso) as any[];

    if (overdueTasks.length > 0) {
      const markEscalated = db.prepare("UPDATE meeting_action_tasks SET escalated_overdue = 1 WHERE id = ?");
      db.transaction((rows: any[]) => {
        for (const t of rows) markEscalated.run(t.id);
      })(overdueTasks);

      if (io) {
        for (const t of overdueTasks) {
          io.to(`user:${t.assignee_username}`).emit("team:notification", {
            type: "TASK_OVERDUE",
            title: `Overdue action task: ${t.title}`,
            message: `Deadline passed (${new Date(t.due_date).toLocaleDateString("en-US")}). Update status or request extension.`,
            taskId: t.id,
            meetingId: t.meeting_id,
            timestamp: nowIso,
          });
          if (t.created_by && t.created_by !== t.assignee_username) {
            io.to(`user:${t.created_by}`).emit("team:notification", {
              type: "TASK_OVERDUE_ESCALATION",
              title: `Escalation: @${t.assignee_username}'s task is overdue`,
              message: `${t.title} (${t.department}) missed its deadline.`,
              taskId: t.id,
              meetingId: t.meeting_id,
              timestamp: nowIso,
            });
          }
        }
      }
    }
  } catch (err) {
    // Non-fatal background worker guard
    console.warn("[TeamSLAWorker] Sweep notice:", (err as Error)?.message);
  }
}

export function startTeamSlaWorker(intervalMs = 60000) {
  if (slaWorkerHandle) return;
  slaWorkerHandle = setInterval(runTeamDeadlineAndReminderSweep, intervalMs);
  setTimeout(runTeamDeadlineAndReminderSweep, 4000);
}
