import crypto from "crypto";
import { outboxService } from "../outboxService.ts";
import { calculateTieredOvertimePay } from "../hrisCalculationService.ts";

export type WorkdayPattern = "FIVE_DAY" | "SIX_DAY";
export type DayClassification =
  | "REGULAR_WORKDAY"
  | "WEEKLY_REST"
  | "PUBLIC_HOLIDAY"
  | "SHORT_DAY_HOLIDAY";

export interface OwoAssignmentInput {
  employee_username: string;
  employee_id?: string | null;
  employee_name?: string | null;
  wot_id?: string | null;
  wot_number?: string | null;
  bop_id?: string | null;
  station_id?: string | null;
  machine_id?: string | null;
  shift_date: string;
  start_time_wib: string;
  end_time_wib: string;
  break_minutes?: number;
  day_classification?: DayClassification;
  workday_pattern?: WorkdayPattern;
  is_mandatory_role?: boolean | number;
}

export interface CreateOvertimeOrderInput {
  project_id: string;
  order_type?: "WEEKLY" | "URGENT";
  workweek_label?: string | null;
  work_location?: string | null;
  department?: string | null;
  supervisor_name?: string | null;
  reason: string;
  purpose?: string | null;
  impact_summary?: string | null;
  rejected_alternatives?: string[];
  plan_version_id?: string | null;
  response_deadline?: string | null;
  issue_immediately?: boolean;
  allow_urgent_override?: boolean;
  assignments: OwoAssignmentInput[];
}

export class OwoServiceError extends Error {
  statusCode: number;
  code: string;
  details?: any;

  constructor(message: string, statusCode = 400, code = "OWO_ERROR", details?: any) {
    super(message);
    this.name = "OwoServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function parseHHMMToMinutes(timeStr: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(timeStr || "").trim());
  if (!m) {
    throw new OwoServiceError(`Invalid WIB time format "${timeStr}" (expected HH:MM)`, 400, "INVALID_TIME");
  }
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    throw new OwoServiceError(`Out-of-range WIB time "${timeStr}"`, 400, "INVALID_TIME");
  }
  return hh * 60 + mm;
}

export function computeIntervalMinutes(
  startTimeWib: string,
  endTimeWib: string,
  breakMinutes = 0,
): { startMin: number; endMin: number; grossMinutes: number; netMinutes: number } {
  const startMin = parseHHMMToMinutes(startTimeWib);
  let endMin = parseHHMMToMinutes(endTimeWib);
  if (endMin <= startMin) {
    endMin += 1440; // cross-midnight shift interval
  }
  const grossMinutes = endMin - startMin;
  const brk = Math.max(0, Math.round(Number(breakMinutes) || 0));
  const netMinutes = grossMinutes - brk;
  if (netMinutes <= 0) {
    throw new OwoServiceError(
      `Overtime interval ${startTimeWib}-${endTimeWib} with ${brk}m break yields non-positive duration`,
      400,
      "INVALID_DURATION",
    );
  }
  return { startMin, endMin, grossMinutes, netMinutes };
}

export function getIsoWeekBounds(dateStr: string): { monday: string; sunday: string; label: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || "").slice(0, 10));
  if (!m) {
    throw new OwoServiceError(`Invalid shift_date "${dateStr}" (expected YYYY-MM-DD)`, 400, "INVALID_DATE");
  }
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(d.getTime() + diffToMon * 86400000);
  const sun = new Date(mon.getTime() + 6 * 86400000);

  // ISO week number
  const thu = new Date(mon.getTime() + 3 * 86400000);
  const yearStart = new Date(Date.UTC(thu.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((thu.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);

  return {
    monday: mon.toISOString().slice(0, 10),
    sunday: sun.toISOString().slice(0, 10),
    label: `${thu.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`,
  };
}

export function toWibEpochMinutes(dateStr: string, timeWib: string): number {
  const normTime = String(timeWib || "00:00").slice(0, 5);
  const iso = `${dateStr.slice(0, 10)}T${normTime}:00+07:00`;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 0;
  return Math.floor(ms / 60000);
}

export function isWithin48HourWindow(
  shiftDate: string,
  startTimeWib: string,
  nowMs: number = Date.now(),
): boolean {
  const startMin = toWibEpochMinutes(shiftDate, startTimeWib);
  if (!startMin) return false;
  const cutoffMin = Math.floor((nowMs + 48 * 3600 * 1000) / 60000);
  return startMin <= cutoffMin;
}

export function getDailyMaxMinutesPP35(
  dayClass: DayClassification,
  workdayPattern: WorkdayPattern,
): number {
  if (dayClass === "REGULAR_WORKDAY") return 240; // PP 35/2021 Art. 26: max 4h/day regular workday
  if (dayClass === "SHORT_DAY_HOLIDAY") return 540; // 6-day short day holiday cap (5h@2x + 1h@3x + 3h@4x = 9h)
  return workdayPattern === "SIX_DAY" ? 660 : 720; // Weekly rest / public holiday: 11h (6-day) or 12h (5-day)
}

export function computeMachineAndManHours(assignments: Array<{
  machine_id?: string | null;
  station_id?: string | null;
  wot_id?: string | null;
  shift_date: string;
  start_time_wib: string;
  end_time_wib: string;
  break_minutes?: number;
  planned_minutes: number;
  assignment_status?: string;
}>): {
  totalPlannedMinutes: number;
  totalManHours: number;
  totalMachineHours: number;
} {
  const active = assignments.filter(
    (a) => !a.assignment_status || !["CANCELLED", "DECLINED", "EXPIRED"].includes(a.assignment_status),
  );
  const totalPlannedMinutes = active.reduce((sum, a) => sum + Number(a.planned_minutes || 0), 0);
  const totalManHours = Number((totalPlannedMinutes / 60).toFixed(2));

  // Deduplicate machine time across overlapping workers assigned to the same machine/station+date
  const intervalsByMachineDate = new Map<string, Array<{ start: number; end: number }>>();
  let manualFallbackMinutes = 0;

  for (const a of active) {
    const resourceKey = a.machine_id || a.station_id;
    if (!resourceKey) {
      // Unlinked manual task uses distinct wot/slot bucket so identical manual batches still don't inflate machine hours if shared
      manualFallbackMinutes += Number(a.planned_minutes || 0);
      continue;
    }
    const { startMin, endMin, grossMinutes, netMinutes } = computeIntervalMinutes(
      a.start_time_wib,
      a.end_time_wib,
      a.break_minutes || 0,
    );
    // Use effective end proportional to netMinutes so break deduction is preserved when merging intervals
    const effectiveEnd = startMin + Math.min(grossMinutes, netMinutes);
    const key = `${resourceKey}::${a.shift_date}`;
    const list = intervalsByMachineDate.get(key) || [];
    list.push({ start: startMin, end: effectiveEnd });
    intervalsByMachineDate.set(key, list);
  }

  let machineMinutes = 0;
  for (const intervals of intervalsByMachineDate.values()) {
    intervals.sort((x, y) => x.start - y.start || x.end - y.end);
    let curStart = intervals[0].start;
    let curEnd = intervals[0].end;
    for (let i = 1; i < intervals.length; i++) {
      if (intervals[i].start <= curEnd) {
        curEnd = Math.max(curEnd, intervals[i].end);
      } else {
        machineMinutes += Math.max(0, curEnd - curStart);
        curStart = intervals[i].start;
        curEnd = intervals[i].end;
      }
    }
    machineMinutes += Math.max(0, curEnd - curStart);
  }

  // If no physical machines were referenced, machine hours stays 0 unless manual stations are present (wait: machine hours tracks machines/stations; pure manual tasks without machine_id/station_id shouldn't fabricate machine hours!)
  const totalMachineHours = Number((machineMinutes / 60).toFixed(2));
  void manualFallbackMinutes;

  return {
    totalPlannedMinutes,
    totalManHours,
    totalMachineHours,
  };
}

function resolveEmployeePatternAndWage(database: any, username: string): {
  employeeId: string | null;
  employeeName: string;
  workdayPattern: WorkdayPattern;
  monthlyWage: number;
} {
  const user = database
    .prepare(
      `SELECT u.id, u.name, u.username, COALESCE(u.workday_pattern, 'FIVE_DAY') as workday_pattern,
              COALESCE(s.basic_salary, 0) as basic_salary, COALESCE(s.allowances, 0) as allowances
       FROM users u
       LEFT JOIN hr_salaries s ON LOWER(s.employee_username) = LOWER(u.username)
       WHERE LOWER(u.username) = LOWER(?)
       LIMIT 1`,
    )
    .get(username) as any;

  const mp = database
    .prepare(
      `SELECT id, name, hourly_rate FROM production_manpower
       WHERE LOWER(user_username) = LOWER(?) OR LOWER(name) = LOWER(?)
       LIMIT 1`,
    )
    .get(username, user?.name || username) as any;

  const compRow = database
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN component_type IN ('BASIC', 'FIXED_ALLOWANCE') THEN amount ELSE 0 END), 0) as fixed_sum
       FROM employee_pay_components
       WHERE LOWER(employee_username) = LOWER(?)
         AND (effective_to IS NULL OR effective_to >= date('now'))`,
    )
    .get(username) as any;

  const monthlyFromComponents = Number(compRow?.fixed_sum || 0);
  const monthlyFromSalaries = Number(user?.basic_salary || 0) + Number(user?.allowances || 0);
  const monthlyFromHourly = mp?.hourly_rate ? Number(mp.hourly_rate) * 173 : 0;
  const monthlyWage = monthlyFromComponents > 0
    ? monthlyFromComponents
    : monthlyFromSalaries > 0
      ? monthlyFromSalaries
      : monthlyFromHourly;

  const patRaw = String(user?.workday_pattern || "FIVE_DAY").toUpperCase();
  const workdayPattern: WorkdayPattern = patRaw === "SIX_DAY" ? "SIX_DAY" : "FIVE_DAY";

  return {
    employeeId: user?.id || mp?.id || null,
    employeeName: user?.name || mp?.name || username,
    workdayPattern,
    monthlyWage,
  };
}

function assertPP35LimitsForAssignments(
  database: any,
  candidateAssignments: Array<{
    id?: string;
    employee_username: string;
    shift_date: string;
    planned_minutes: number;
    day_classification: DayClassification;
    workday_pattern: WorkdayPattern;
  }>,
  excludeOrderId?: string | null,
) {
  // Aggregate daily and weekly minutes per worker across candidate + existing active assignments
  const dailyMap = new Map<string, { total: number; dayClass: DayClassification; pattern: WorkdayPattern }>();
  const weeklyRegularMap = new Map<string, number>();

  for (const cand of candidateAssignments) {
    const uname = String(cand.employee_username).toLowerCase();
    const dKey = `${uname}::${cand.shift_date}`;
    const existingDaily = dailyMap.get(dKey) || {
      total: 0,
      dayClass: cand.day_classification,
      pattern: cand.workday_pattern,
    };
    existingDaily.total += cand.planned_minutes;
    dailyMap.set(dKey, existingDaily);

    if (cand.day_classification === "REGULAR_WORKDAY") {
      const { monday, sunday } = getIsoWeekBounds(cand.shift_date);
      const wKey = `${uname}::${monday}..${sunday}`;
      weeklyRegularMap.set(wKey, (weeklyRegularMap.get(wKey) || 0) + cand.planned_minutes);
    }
  }

  for (const [dKey, info] of dailyMap.entries()) {
    const [uname, shiftDate] = dKey.split("::");
    const row = database
      .prepare(
        `SELECT COALESCE(SUM(a.planned_minutes), 0) as existing_mins
         FROM overtime_assignments a
         JOIN overtime_orders o ON o.id = a.order_id
         WHERE LOWER(a.employee_username) = ?
           AND a.shift_date = ?
           AND o.status NOT IN ('CANCELLED', 'SUPERSEDED')
           AND a.assignment_status NOT IN ('CANCELLED', 'DECLINED', 'EXPIRED')
           ${excludeOrderId ? "AND o.id != ?" : ""}`,
      )
      .get(...(excludeOrderId ? [uname, shiftDate, excludeOrderId] : [uname, shiftDate])) as any;

    const totalDaily = Number(row?.existing_mins || 0) + info.total;
    const cap = getDailyMaxMinutesPP35(info.dayClass, info.pattern);
    if (totalDaily > cap) {
      throw new OwoServiceError(
        `PP 35/2021 daily overtime cap exceeded for ${uname} on ${shiftDate}: ${totalDaily}m planned vs ${cap}m limit (${info.dayClass}, ${info.pattern}).`,
        422,
        "PP35_DAILY_LIMIT_EXCEEDED",
        { employee_username: uname, shift_date: shiftDate, totalDaily, cap },
      );
    }
  }

  for (const [wKey, batchRegularMins] of weeklyRegularMap.entries()) {
    const [uname, bounds] = wKey.split("::");
    const [monday, sunday] = bounds.split("..");
    const row = database
      .prepare(
        `SELECT COALESCE(SUM(a.planned_minutes), 0) as existing_mins
         FROM overtime_assignments a
         JOIN overtime_orders o ON o.id = a.order_id
         WHERE LOWER(a.employee_username) = ?
           AND a.shift_date BETWEEN ? AND ?
           AND a.day_classification = 'REGULAR_WORKDAY'
           AND o.status NOT IN ('CANCELLED', 'SUPERSEDED')
           AND a.assignment_status NOT IN ('CANCELLED', 'DECLINED', 'EXPIRED')
           ${excludeOrderId ? "AND o.id != ?" : ""}`,
      )
      .get(...(excludeOrderId ? [uname, monday, sunday, excludeOrderId] : [uname, monday, sunday])) as any;

    const totalWeekly = Number(row?.existing_mins || 0) + batchRegularMins;
    if (totalWeekly > 1080) {
      throw new OwoServiceError(
        `PP 35/2021 weekly overtime cap (18 hours / 1080m) exceeded for ${uname} in week ${monday}..${sunday}: ${totalWeekly}m.`,
        422,
        "PP35_WEEKLY_LIMIT_EXCEEDED",
        { employee_username: uname, week: `${monday}..${sunday}`, totalWeekly, cap: 1080 },
      );
    }
  }
}

function assertLockedWindowAndReservations(
  database: any,
  orderType: "WEEKLY" | "URGENT",
  allowUrgentOverride: boolean,
  assignments: Array<{
    shift_date: string;
    start_time_wib: string;
    end_time_wib: string;
    machine_id?: string | null;
    employee_username: string;
  }>,
  projectId: string,
): number {
  let lockedCount = 0;
  for (const a of assignments) {
    const in48h = isWithin48HourWindow(a.shift_date, a.start_time_wib);
    if (in48h) {
      lockedCount++;
      if (orderType === "WEEKLY" && !allowUrgentOverride) {
        throw new OwoServiceError(
          `Schedule changes within the 48-hour locked window (${a.shift_date} ${a.start_time_wib} WIB) require an URGENT Overtime Work Order (1–3 days) with explicit supervisor justification.`,
          409,
          "FROZEN_COMMITMENT_CONFLICT",
          { shift_date: a.shift_date, start_time_wib: a.start_time_wib },
        );
      }
    }

    // Check frozen resource_reservations collision
    const startEpoch = toWibEpochMinutes(a.shift_date, a.start_time_wib);
    let endEpoch = toWibEpochMinutes(a.shift_date, a.end_time_wib);
    if (endEpoch <= startEpoch) endEpoch += 1440;

    if (a.machine_id) {
      const frozenMachine = database
        .prepare(
          `SELECT id, project_id, start_epoch_min, end_epoch_min
           FROM resource_reservations
           WHERE resource_type = 'MACHINE'
             AND resource_id = ?
             AND status IN ('FROZEN', 'ACTIVE')
             AND COALESCE(is_frozen, 0) = 1
             AND project_id != ?
             AND start_epoch_min < ?
             AND end_epoch_min > ?
           LIMIT 1`,
        )
        .get(a.machine_id, projectId, endEpoch, startEpoch) as any;

      if (frozenMachine && !allowUrgentOverride) {
        throw new OwoServiceError(
          `Machine ${a.machine_id} is locked by another project's frozen schedule reservation (${frozenMachine.id}) during ${a.shift_date} ${a.start_time_wib}-${a.end_time_wib} WIB.`,
          409,
          "FROZEN_COMMITMENT_CONFLICT",
          { reservation: frozenMachine },
        );
      }
    }
  }
  return lockedCount > 0 ? 1 : 0;
}

function enqueueIdempotentOwoNotification(
  database: any,
  params: {
    order: any;
    assignment: any;
    projectName: string;
    notificationType: "OWO_ISSUED" | "OWO_REVISED" | "OWO_CANCELLED" | "OWO_COMMITTED";
  },
) {
  const { order, assignment, projectName, notificationType } = params;
  const rev = Number(order.revision || 1);
  const dedupeKey = `${order.id}:R${rev}:${assignment.id}:${notificationType}:INBOX`;

  const existing = database
    .prepare(
      `SELECT id FROM outbox_events
       WHERE aggregate_type = 'OVERTIME_NOTIFICATION' AND aggregate_id = ?
       LIMIT 1`,
    )
    .get(dedupeKey);
  if (existing) return existing.id;

  const hoursText = (Number(assignment.planned_minutes || 0) / 60).toFixed(2);
  const mealNoteEn = assignment.meal_facility_required
    ? "Meal/drink facility entitlement (>= 4h PP 35/2021) is included."
    : "";
  const mealNoteId = assignment.meal_facility_required
    ? "Termasuk hak fasilitas makan & minum (>= 4 jam PP 35/2021)."
    : "";

  const noticeEn = `OVERTIME WORK ORDER ${order.owo_number} (Rev ${rev}): Assigned for ${projectName} on ${assignment.shift_date} ${assignment.start_time_wib}-${assignment.end_time_wib} WIB (${hoursText}h). Reason: ${order.reason}. ${mealNoteEn} Explicit digital consent via HRIS is required before this interval commits.`.trim();
  const guidanceId = `Surat Perintah Lembur ${order.owo_number} (Rev ${rev}) untuk ${projectName} pada ${assignment.shift_date} ${assignment.start_time_wib}-${assignment.end_time_wib} WIB (${hoursText} jam). ${mealNoteId} Silakan konfirmasi Setuju atau Tolak di HRIS Self-Service sebelum batas waktu.`.trim();

  return outboxService.enqueue(
    database,
    "OVERTIME_NOTIFICATION",
    dedupeKey,
    notificationType,
    {
      dedupe_key: dedupeKey,
      order_id: order.id,
      owo_number: order.owo_number,
      revision: rev,
      assignment_id: assignment.id,
      employee_username: assignment.employee_username,
      project_id: order.project_id,
      shift_date: assignment.shift_date,
      start_time_wib: assignment.start_time_wib,
      end_time_wib: assignment.end_time_wib,
      planned_minutes: assignment.planned_minutes,
      response_deadline: order.response_deadline || null,
      notice_en: noticeEn,
      guidance_id: guidanceId,
    },
    "ALL",
  );
}

function buildLocalizedNoticeTexts(row: any) {
  const rev = Number(row.revision || 1);
  const hoursText = (Number(row.planned_minutes || 0) / 60).toFixed(2);
  const mealEn = row.meal_facility_required ? " Meal/refreshment facility applies (>= 4h PP 35/2021)." : "";
  const mealId = row.meal_facility_required ? " Fasilitas makan & minum disediakan (>= 4 jam PP 35/2021)." : "";

  return {
    notice_en: `Overtime Work Order ${row.owo_number} Rev ${rev} — ${row.project_name || row.project_id}: ${row.shift_date} ${row.start_time_wib}-${row.end_time_wib} WIB (${hoursText}h, ${row.day_classification}). Reason: ${row.reason}.${mealEn}`,
    guidance_id: `Tugas lembur ${row.owo_number} Rev ${rev} (${hoursText} jam pada ${row.shift_date} pukul ${row.start_time_wib}-${row.end_time_wib} WIB).${mealId} Persetujuan pekerja wajib diberikan langsung lewat tombol Setuju / Tolak.`,
  };
}

export function createOvertimeOrder(
  database: any,
  input: CreateOvertimeOrderInput,
  actor: string,
) {
  if (!input.project_id) {
    throw new OwoServiceError("project_id is required", 400, "MISSING_PROJECT");
  }
  if (!String(input.reason || "").trim()) {
    throw new OwoServiceError("Overtime justification (reason) is required", 400, "MISSING_REASON");
  }
  if (!Array.isArray(input.assignments) || input.assignments.length === 0) {
    throw new OwoServiceError("At least one worker assignment is required", 400, "MISSING_ASSIGNMENTS");
  }

  const project = database
    .prepare("SELECT id, name, spk_number FROM projects WHERE id = ?")
    .get(input.project_id) as any;
  if (!project) {
    throw new OwoServiceError("Project not found", 404, "PROJECT_NOT_FOUND");
  }

  const orderType: "WEEKLY" | "URGENT" = input.order_type === "URGENT" ? "URGENT" : "WEEKLY";
  const orderId = `OWO-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const seqRow = database.prepare("SELECT COUNT(*) as cnt FROM overtime_orders").get() as any;
  const owoNumber = `OWO-${new Date().toISOString().slice(0, 7).replace("-", "")}-${String(Number(seqRow?.cnt || 0) + 1).padStart(4, "0")}`;

  const preparedAssignments = input.assignments.map((raw) => {
    if (!raw.employee_username || !raw.shift_date || !raw.start_time_wib || !raw.end_time_wib) {
      throw new OwoServiceError(
        "Each assignment requires employee_username, shift_date, start_time_wib, and end_time_wib",
        400,
        "INVALID_ASSIGNMENT",
      );
    }
    const { netMinutes } = computeIntervalMinutes(
      raw.start_time_wib,
      raw.end_time_wib,
      raw.break_minutes || 0,
    );
    const emp = resolveEmployeePatternAndWage(database, raw.employee_username);
    const dayClass: DayClassification = raw.day_classification || "REGULAR_WORKDAY";
    const pattern: WorkdayPattern = raw.workday_pattern || emp.workdayPattern;

    return {
      id: `OWA-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      employee_username: raw.employee_username,
      employee_id: raw.employee_id || emp.employeeId,
      employee_name: raw.employee_name || emp.employeeName,
      wot_id: raw.wot_id || null,
      wot_number: raw.wot_number || null,
      bop_id: raw.bop_id || null,
      station_id: raw.station_id || null,
      machine_id: raw.machine_id || null,
      shift_date: raw.shift_date.slice(0, 10),
      start_time_wib: raw.start_time_wib.slice(0, 5),
      end_time_wib: raw.end_time_wib.slice(0, 5),
      break_minutes: Math.max(0, Math.round(Number(raw.break_minutes) || 0)),
      planned_minutes: netMinutes,
      day_classification: dayClass,
      workday_pattern: pattern,
      is_mandatory_role: raw.is_mandatory_role === false || raw.is_mandatory_role === 0 ? 0 : 1,
      meal_facility_required: netMinutes >= 240 ? 1 : 0,
      monthly_wage: emp.monthlyWage,
    };
  });

  // Enforce 48h schedule lock & frozen reservations
  const isLocked48h = assertLockedWindowAndReservations(
    database,
    orderType,
    Boolean(input.allow_urgent_override || orderType === "URGENT"),
    preparedAssignments,
    input.project_id,
  );

  // Enforce PP 35/2021 daily & weekly caps across workers
  assertPP35LimitsForAssignments(database, preparedAssignments);

  // Aggregate hours & cost
  const { totalPlannedMinutes, totalManHours, totalMachineHours } =
    computeMachineAndManHours(preparedAssignments);

  let estimatedCost = 0;
  for (const a of preparedAssignments) {
    if (a.monthly_wage > 0) {
      const pay = calculateTieredOvertimePay(
        a.monthly_wage,
        0,
        a.planned_minutes / 60,
        a.day_classification,
        a.workday_pattern,
      );
      estimatedCost += Math.round(pay.totalPay);
    }
  }

  const firstWeek = getIsoWeekBounds(preparedAssignments[0].shift_date);
  const initialStatus = input.issue_immediately ? "ISSUED" : "DRAFT";

  database.transaction(() => {
    database
      .prepare(
        `INSERT INTO overtime_orders (
          id, owo_number, revision, supersedes_order_id, project_id, order_type,
          workweek_label, work_location, department, supervisor_name,
          reason, purpose, impact_summary, rejected_alternatives_json,
          plan_version_id, response_deadline, status,
          total_planned_minutes, total_man_hours, total_machine_hours, estimated_cost,
          created_by, authorized_by, authorized_at
        ) VALUES (?, ?, 1, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        orderId,
        owoNumber,
        input.project_id,
        orderType,
        input.workweek_label || firstWeek.label,
        input.work_location || "Main Factory Floor",
        input.department || "PRODUCTION",
        input.supervisor_name || actor,
        input.reason.trim(),
        input.purpose || input.reason.trim(),
        input.impact_summary || null,
        JSON.stringify(input.rejected_alternatives || []),
        input.plan_version_id || null,
        input.response_deadline || null,
        initialStatus,
        totalPlannedMinutes,
        totalManHours,
        totalMachineHours,
        estimatedCost,
        actor,
        input.issue_immediately ? actor : null,
        input.issue_immediately ? new Date().toISOString() : null,
      );

    const insertAssignStmt = database.prepare(
      `INSERT INTO overtime_assignments (
        id, order_id, revision, project_id, wot_id, wot_number, bop_id, station_id, machine_id,
        employee_username, employee_id, employee_name, shift_date, start_time_wib, end_time_wib,
        break_minutes, planned_minutes, day_classification, workday_pattern,
        is_locked_window_48h, assignment_status, delivery_status, is_mandatory_role, meal_facility_required
      ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_RESPONSE', ?, ?, ?)`,
    );

    const orderRow = database.prepare("SELECT * FROM overtime_orders WHERE id = ?").get(orderId) as any;

    for (const a of preparedAssignments) {
      const deliveryStatus = input.issue_immediately ? "DELIVERED" : "QUEUED";
      insertAssignStmt.run(
        a.id,
        orderId,
        input.project_id,
        a.wot_id,
        a.wot_number,
        a.bop_id,
        a.station_id,
        a.machine_id,
        a.employee_username,
        a.employee_id,
        a.employee_name,
        a.shift_date,
        a.start_time_wib,
        a.end_time_wib,
        a.break_minutes,
        a.planned_minutes,
        a.day_classification,
        a.workday_pattern,
        isLocked48h,
        deliveryStatus,
        a.is_mandatory_role,
        a.meal_facility_required,
      );

      if (input.issue_immediately) {
        enqueueIdempotentOwoNotification(database, {
          order: orderRow,
          assignment: a,
          projectName: project.name,
          notificationType: "OWO_ISSUED",
        });
      }
    }
  })();

  return getOvertimeOrderDetail(database, orderId);
}

export function issueOvertimeOrder(database: any, orderId: string, actor: string) {
  const order = database.prepare("SELECT * FROM overtime_orders WHERE id = ?").get(orderId) as any;
  if (!order) throw new OwoServiceError("Overtime order not found", 404, "NOT_FOUND");
  if (!["DRAFT", "PENDING_REVIEW"].includes(order.status)) {
    throw new OwoServiceError(
      `Only DRAFT or PENDING_REVIEW orders can be issued (current: ${order.status})`,
      409,
      "INVALID_STATUS",
    );
  }

  const project = database.prepare("SELECT name FROM projects WHERE id = ?").get(order.project_id) as any;
  const assignments = database
    .prepare("SELECT * FROM overtime_assignments WHERE order_id = ? AND assignment_status != 'CANCELLED'")
    .all(orderId) as any[];

  database.transaction(() => {
    database
      .prepare(
        `UPDATE overtime_orders
         SET status = 'ISSUED', authorized_by = ?, authorized_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(actor, orderId);

    const updatedOrder = database.prepare("SELECT * FROM overtime_orders WHERE id = ?").get(orderId) as any;

    for (const a of assignments) {
      if (a.delivery_status === "QUEUED") {
        database
          .prepare("UPDATE overtime_assignments SET delivery_status = 'DELIVERED', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(a.id);
      }
      enqueueIdempotentOwoNotification(database, {
        order: updatedOrder,
        assignment: a,
        projectName: project?.name || order.project_id,
        notificationType: "OWO_ISSUED",
      });
    }
  })();

  return getOvertimeOrderDetail(database, orderId);
}

export function reviseOvertimeOrder(
  database: any,
  orderId: string,
  input: Partial<CreateOvertimeOrderInput> & { assignments?: OwoAssignmentInput[]; reason: string },
  actor: string,
) {
  const oldOrder = database.prepare("SELECT * FROM overtime_orders WHERE id = ?").get(orderId) as any;
  if (!oldOrder) throw new OwoServiceError("Overtime order not found", 404, "NOT_FOUND");
  if (["CANCELLED", "SUPERSEDED"].includes(oldOrder.status)) {
    throw new OwoServiceError(`Cannot revise an order that is already ${oldOrder.status}`, 409, "INVALID_STATUS");
  }

  const newRevision = Number(oldOrder.revision || 1) + 1;
  const newOrderId = `OWO-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const orderType: "WEEKLY" | "URGENT" = input.order_type || oldOrder.order_type || "WEEKLY";
  const project = database.prepare("SELECT id, name FROM projects WHERE id = ?").get(oldOrder.project_id) as any;

  const sourceAssignments: OwoAssignmentInput[] =
    Array.isArray(input.assignments) && input.assignments.length > 0
      ? input.assignments
      : (database
          .prepare("SELECT * FROM overtime_assignments WHERE order_id = ? AND assignment_status != 'CANCELLED'")
          .all(orderId) as any[]);

  const preparedAssignments = sourceAssignments.map((raw) => {
    const { netMinutes } = computeIntervalMinutes(
      raw.start_time_wib,
      raw.end_time_wib,
      raw.break_minutes || 0,
    );
    const emp = resolveEmployeePatternAndWage(database, raw.employee_username);
    const dayClass: DayClassification = raw.day_classification || "REGULAR_WORKDAY";
    const pattern: WorkdayPattern = raw.workday_pattern || emp.workdayPattern;

    return {
      id: `OWA-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      employee_username: raw.employee_username,
      employee_id: raw.employee_id || emp.employeeId,
      employee_name: raw.employee_name || emp.employeeName,
      wot_id: raw.wot_id || null,
      wot_number: raw.wot_number || null,
      bop_id: raw.bop_id || null,
      station_id: raw.station_id || null,
      machine_id: raw.machine_id || null,
      shift_date: raw.shift_date.slice(0, 10),
      start_time_wib: raw.start_time_wib.slice(0, 5),
      end_time_wib: raw.end_time_wib.slice(0, 5),
      break_minutes: Math.max(0, Math.round(Number(raw.break_minutes) || 0)),
      planned_minutes: netMinutes,
      day_classification: dayClass,
      workday_pattern: pattern,
      is_mandatory_role: raw.is_mandatory_role === false || raw.is_mandatory_role === 0 ? 0 : 1,
      meal_facility_required: netMinutes >= 240 ? 1 : 0,
      monthly_wage: emp.monthlyWage,
    };
  });

  const isLocked48h = assertLockedWindowAndReservations(
    database,
    orderType,
    Boolean(input.allow_urgent_override || orderType === "URGENT"),
    preparedAssignments,
    oldOrder.project_id,
  );

  // Exclude the superseded order from PP 35/2021 checks so workers aren't double-counted during revision
  assertPP35LimitsForAssignments(database, preparedAssignments, oldOrder.id);

  const { totalPlannedMinutes, totalManHours, totalMachineHours } =
    computeMachineAndManHours(preparedAssignments);

  let estimatedCost = 0;
  for (const a of preparedAssignments) {
    if (a.monthly_wage > 0) {
      estimatedCost += Math.round(
        calculateTieredOvertimePay(
          a.monthly_wage,
          0,
          a.planned_minutes / 60,
          a.day_classification,
          a.workday_pattern,
        ).totalPay,
      );
    }
  }

  const issueImmediately = input.issue_immediately !== false;
  const nextStatus = issueImmediately ? "ISSUED" : "DRAFT";

  database.transaction(() => {
    database
      .prepare(
        `UPDATE overtime_orders
         SET status = 'SUPERSEDED', updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(oldOrder.id);

    database
      .prepare(
        `UPDATE overtime_assignments
         SET assignment_status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP
         WHERE order_id = ? AND assignment_status != 'CANCELLED'`,
      )
      .run(oldOrder.id);

    database
      .prepare(
        `INSERT INTO overtime_orders (
          id, owo_number, revision, supersedes_order_id, project_id, order_type,
          workweek_label, work_location, department, supervisor_name,
          reason, purpose, impact_summary, rejected_alternatives_json,
          plan_version_id, response_deadline, status,
          total_planned_minutes, total_man_hours, total_machine_hours, estimated_cost,
          created_by, authorized_by, authorized_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newOrderId,
        oldOrder.owo_number,
        newRevision,
        oldOrder.id,
        oldOrder.project_id,
        orderType,
        input.workweek_label || oldOrder.workweek_label,
        input.work_location || oldOrder.work_location,
        input.department || oldOrder.department,
        input.supervisor_name || actor,
        input.reason.trim(),
        input.purpose || oldOrder.purpose || input.reason.trim(),
        input.impact_summary || oldOrder.impact_summary,
        JSON.stringify(input.rejected_alternatives || []),
        input.plan_version_id || oldOrder.plan_version_id,
        input.response_deadline || oldOrder.response_deadline,
        nextStatus,
        totalPlannedMinutes,
        totalManHours,
        totalMachineHours,
        estimatedCost,
        actor,
        issueImmediately ? actor : null,
        issueImmediately ? new Date().toISOString() : null,
      );

    const insertAssignStmt = database.prepare(
      `INSERT INTO overtime_assignments (
        id, order_id, revision, project_id, wot_id, wot_number, bop_id, station_id, machine_id,
        employee_username, employee_id, employee_name, shift_date, start_time_wib, end_time_wib,
        break_minutes, planned_minutes, day_classification, workday_pattern,
        is_locked_window_48h, assignment_status, delivery_status, is_mandatory_role, meal_facility_required
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_RESPONSE', ?, ?, ?)`,
    );

    const newOrderRow = database.prepare("SELECT * FROM overtime_orders WHERE id = ?").get(newOrderId) as any;
    for (const a of preparedAssignments) {
      insertAssignStmt.run(
        a.id,
        newOrderId,
        newRevision,
        oldOrder.project_id,
        a.wot_id,
        a.wot_number,
        a.bop_id,
        a.station_id,
        a.machine_id,
        a.employee_username,
        a.employee_id,
        a.employee_name,
        a.shift_date,
        a.start_time_wib,
        a.end_time_wib,
        a.break_minutes,
        a.planned_minutes,
        a.day_classification,
        a.workday_pattern,
        isLocked48h,
        issueImmediately ? "DELIVERED" : "QUEUED",
        a.is_mandatory_role,
        a.meal_facility_required,
      );

      if (issueImmediately) {
        enqueueIdempotentOwoNotification(database, {
          order: newOrderRow,
          assignment: a,
          projectName: project?.name || oldOrder.project_id,
          notificationType: "OWO_REVISED",
        });
      }
    }
  })();

  return getOvertimeOrderDetail(database, newOrderId);
}

export function markOwoAssignmentRead(database: any, assignmentId: string, username: string) {
  const assign = database.prepare("SELECT * FROM overtime_assignments WHERE id = ?").get(assignmentId) as any;
  if (!assign) throw new OwoServiceError("Overtime assignment not found", 404, "NOT_FOUND");
  if (String(assign.employee_username).toLowerCase() !== String(username).toLowerCase()) {
    throw new OwoServiceError("Assignment does not belong to current worker", 403, "FORBIDDEN");
  }

  // Strictly mark delivery receipt ONLY — NEVER create consent on read/view!
  if (assign.delivery_status !== "READ") {
    database
      .prepare("UPDATE overtime_assignments SET delivery_status = 'READ', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(assignmentId);
  }

  return database.prepare("SELECT * FROM overtime_assignments WHERE id = ?").get(assignmentId);
}

export function submitWorkerOvertimeConsent(
  database: any,
  params: {
    assignmentId: string;
    username: string;
    expectedRevision?: number;
    response: "ACCEPT" | "DECLINE";
    reason?: string | null;
    ipAddress?: string | null;
  },
) {
  const assign = database.prepare("SELECT * FROM overtime_assignments WHERE id = ?").get(params.assignmentId) as any;
  if (!assign) throw new OwoServiceError("Overtime assignment not found", 404, "NOT_FOUND");

  if (String(assign.employee_username).toLowerCase() !== String(params.username).toLowerCase()) {
    throw new OwoServiceError("Only the assigned employee can respond to this Overtime Work Order", 403, "FORBIDDEN");
  }

  const order = database.prepare("SELECT * FROM overtime_orders WHERE id = ?").get(assign.order_id) as any;
  if (!order) throw new OwoServiceError("Parent Overtime Work Order not found", 404, "NOT_FOUND");

  if (order.status === "SUPERSEDED" || order.status === "CANCELLED") {
    throw new OwoServiceError(
      `Overtime Work Order ${order.owo_number} Rev ${order.revision} is ${order.status} and can no longer be accepted.`,
      409,
      "STALE_OWO_REVISION",
    );
  }

  if (
    params.expectedRevision !== undefined &&
    Number(params.expectedRevision) !== Number(order.revision)
  ) {
    throw new OwoServiceError(
      `Stale OWO revision: expected Rev ${params.expectedRevision}, active Rev is ${order.revision}. Refresh your inbox to review the latest terms.`,
      409,
      "STALE_OWO_REVISION",
      { expectedRevision: params.expectedRevision, activeRevision: order.revision },
    );
  }

  if (order.status === "DRAFT") {
    throw new OwoServiceError("Draft Overtime Work Orders have not been issued to workers yet", 409, "NOT_ISSUED");
  }

  const resp = params.response === "ACCEPT" ? "ACCEPT" : "DECLINE";
  if (resp === "DECLINE" && !String(params.reason || "").trim()) {
    throw new OwoServiceError("A short reason is required when declining an Overtime Work Order", 400, "MISSING_REASON");
  }

  if (resp === "ACCEPT") {
    // Re-validate PP 35/2021 limits before confirming acceptance
    assertPP35LimitsForAssignments(
      database,
      [
        {
          id: assign.id,
          employee_username: assign.employee_username,
          shift_date: assign.shift_date,
          planned_minutes: Number(assign.planned_minutes),
          day_classification: assign.day_classification as DayClassification,
          workday_pattern: assign.workday_pattern as WorkdayPattern,
        },
      ],
      order.id,
    );
  }

  const consentId = `OWC-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const respondedAt = new Date().toISOString();
  const signatureHash = crypto
    .createHash("sha256")
    .update(`${order.id}|R${order.revision}|${assign.id}|${assign.employee_username}|${resp}|${respondedAt}`)
    .digest("hex");

  database.transaction(() => {
    database
      .prepare(
        `INSERT INTO overtime_consents (
          id, order_id, assignment_id, revision, employee_username, response, reason, signature_hash, responded_at, ip_address
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        consentId,
        order.id,
        assign.id,
        order.revision,
        assign.employee_username,
        resp,
        params.reason ? String(params.reason).trim() : null,
        signatureHash,
        respondedAt,
        params.ipAddress || null,
      );

    database
      .prepare(
        `UPDATE overtime_assignments
         SET assignment_status = ?, delivery_status = 'READ', updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(resp === "ACCEPT" ? "ACCEPTED" : "DECLINED", assign.id);

    // Re-evaluate parent OWO aggregate consent status (NEVER auto-promote to COMMITTED — commit requires Production explicit commit!)
    const allAssigns = database
      .prepare("SELECT assignment_status, is_mandatory_role FROM overtime_assignments WHERE order_id = ? AND assignment_status != 'CANCELLED'")
      .all(order.id) as any[];

    const anyAccepted = allAssigns.some((a) => ["ACCEPTED", "CONFIRMED"].includes(a.assignment_status));
    const allMandatoryAccepted = allAssigns
      .filter((a) => Number(a.is_mandatory_role) === 1)
      .every((a) => ["ACCEPTED", "CONFIRMED"].includes(a.assignment_status));
    const anyPending = allAssigns.some((a) => a.assignment_status === "PENDING_RESPONSE");

    let nextOrderStatus = order.status;
    if (order.status !== "COMMITTED") {
      if (allMandatoryAccepted && !anyPending && anyAccepted) {
        nextOrderStatus = "CONFIRMED";
      } else if (anyAccepted) {
        nextOrderStatus = "PARTIALLY_ACCEPTED";
      } else {
        nextOrderStatus = "ISSUED";
      }
      database
        .prepare("UPDATE overtime_orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(nextOrderStatus, order.id);
    }
  })();

  return getOvertimeOrderDetail(database, order.id);
}

export function commitOvertimeOrder(database: any, orderId: string, actor: string) {
  const order = database.prepare("SELECT * FROM overtime_orders WHERE id = ?").get(orderId) as any;
  if (!order) throw new OwoServiceError("Overtime order not found", 404, "NOT_FOUND");
  if (["CANCELLED", "SUPERSEDED", "DRAFT", "PENDING_REVIEW"].includes(order.status)) {
    throw new OwoServiceError(
      `Cannot commit Overtime Work Order in status ${order.status}. It must be issued and accepted by required workers first.`,
      409,
      "INVALID_STATUS",
    );
  }
  if (order.status === "COMMITTED") {
    return getOvertimeOrderDetail(database, orderId);
  }

  const assignments = database
    .prepare("SELECT * FROM overtime_assignments WHERE order_id = ? AND assignment_status != 'CANCELLED'")
    .all(orderId) as any[];

  const missingMandatory = assignments.filter(
    (a) => Number(a.is_mandatory_role) === 1 && !["ACCEPTED", "CONFIRMED"].includes(a.assignment_status),
  );

  if (missingMandatory.length > 0) {
    throw new OwoServiceError(
      `Cannot commit OWO ${order.owo_number}: ${missingMandatory.length} mandatory worker consent(s) pending or declined (${missingMandatory.map((m) => m.employee_username).join(", ")}).`,
      409,
      "MANDATORY_CONSENT_PENDING",
      { pendingWorkers: missingMandatory.map((m) => m.employee_username) },
    );
  }

  const acceptedAssignments = assignments.filter((a) =>
    ["ACCEPTED", "CONFIRMED"].includes(a.assignment_status),
  );
  if (acceptedAssignments.length === 0) {
    throw new OwoServiceError(
      `Cannot commit OWO ${order.owo_number} with zero accepted worker assignments.`,
      409,
      "NO_ACCEPTED_WORKERS",
    );
  }

  // Verify explicit consent records exist for the active revision (audit proof)
  for (const a of acceptedAssignments) {
    const consent = database
      .prepare(
        `SELECT id FROM overtime_consents
         WHERE assignment_id = ? AND revision = ? AND response = 'ACCEPT'
         ORDER BY responded_at DESC LIMIT 1`,
      )
      .get(a.id, order.revision);
    if (!consent) {
      throw new OwoServiceError(
        `Missing signed HRIS consent record on Rev ${order.revision} for ${a.employee_username}`,
        409,
        "MISSING_CONSENT_PROOF",
      );
    }
  }

  // Recompute capacity metrics excluding any declined optional workers
  const { totalPlannedMinutes, totalManHours, totalMachineHours } =
    computeMachineAndManHours(acceptedAssignments);

  const project = database.prepare("SELECT name FROM projects WHERE id = ?").get(order.project_id) as any;

  database.transaction(() => {
    database
      .prepare(
        `UPDATE overtime_orders
         SET status = 'COMMITTED',
             total_planned_minutes = ?,
             total_man_hours = ?,
             total_machine_hours = ?,
             committed_by = ?,
             committed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(totalPlannedMinutes, totalManHours, totalMachineHours, actor, orderId);

    const execStmt = database.prepare(
      `INSERT INTO overtime_executions (
        id, order_id, assignment_id, project_id, wot_id, employee_username, shift_date,
        planned_minutes, confirmed_minutes, status, meal_facility_provided
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_OBSERVATION', ?)`,
    );

    const committedOrder = database.prepare("SELECT * FROM overtime_orders WHERE id = ?").get(orderId) as any;

    for (const a of acceptedAssignments) {
      database
        .prepare("UPDATE overtime_assignments SET assignment_status = 'CONFIRMED', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(a.id);

      const existingExec = database
        .prepare("SELECT id FROM overtime_executions WHERE assignment_id = ? LIMIT 1")
        .get(a.id);

      if (!existingExec) {
        const execId = `OWE-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        execStmt.run(
          execId,
          orderId,
          a.id,
          order.project_id,
          a.wot_id || null,
          a.employee_username,
          a.shift_date,
          a.planned_minutes,
          a.planned_minutes,
          Number(a.meal_facility_required || 0),
        );
      }

      enqueueIdempotentOwoNotification(database, {
        order: committedOrder,
        assignment: a,
        projectName: project?.name || order.project_id,
        notificationType: "OWO_COMMITTED",
      });
    }
  })();

  return getOvertimeOrderDetail(database, orderId);
}

export function cancelOvertimeOrder(database: any, orderId: string, reason: string, actor: string) {
  const order = database.prepare("SELECT * FROM overtime_orders WHERE id = ?").get(orderId) as any;
  if (!order) throw new OwoServiceError("Overtime order not found", 404, "NOT_FOUND");
  if (order.status === "CANCELLED" || order.status === "SUPERSEDED") {
    return getOvertimeOrderDetail(database, orderId);
  }

  const project = database.prepare("SELECT name FROM projects WHERE id = ?").get(order.project_id) as any;
  const assignments = database
    .prepare("SELECT * FROM overtime_assignments WHERE order_id = ? AND assignment_status != 'CANCELLED'")
    .all(orderId) as any[];

  database.transaction(() => {
    database
      .prepare(
        `UPDATE overtime_orders
         SET status = 'CANCELLED', impact_summary = COALESCE(impact_summary || ' | ', '') || ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(`Cancelled by ${actor}: ${reason || "Cancelled"}`, orderId);

    database
      .prepare("UPDATE overtime_assignments SET assignment_status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP WHERE order_id = ?")
      .run(orderId);

    database
      .prepare(
        `UPDATE overtime_executions
         SET status = 'REJECTED', discrepancy_reason = ?, verified_by = ?, verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE order_id = ? AND status IN ('PENDING_OBSERVATION', 'CLARIFICATION_REQUIRED')`,
      )
      .run(`Order cancelled: ${reason || "Cancelled"}`, actor, orderId);

    const updatedOrder = database.prepare("SELECT * FROM overtime_orders WHERE id = ?").get(orderId) as any;
    for (const a of assignments) {
      enqueueIdempotentOwoNotification(database, {
        order: updatedOrder,
        assignment: a,
        projectName: project?.name || order.project_id,
        notificationType: "OWO_CANCELLED",
      });
    }
  })();

  return getOvertimeOrderDetail(database, orderId);
}

export function verifyOvertimeExecution(
  database: any,
  executionId: string,
  params: {
    observed_start_wib: string;
    observed_end_wib: string;
    observed_break_minutes?: number;
    discrepancy_reason?: string | null;
    meal_facility_provided?: boolean;
    reject?: boolean;
  },
  actor: string,
) {
  const exec = database.prepare("SELECT * FROM overtime_executions WHERE id = ?").get(executionId) as any;
  if (!exec) throw new OwoServiceError("Overtime execution record not found", 404, "NOT_FOUND");

  if (params.reject) {
    database
      .prepare(
        `UPDATE overtime_executions
         SET status = 'REJECTED',
             discrepancy_reason = ?,
             verified_payable_minutes = 0,
             verified_by = ?,
             verified_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(params.discrepancy_reason || "Rejected during observation review", actor, executionId);
    return database.prepare("SELECT * FROM overtime_executions WHERE id = ?").get(executionId);
  }

  const { netMinutes } = computeIntervalMinutes(
    params.observed_start_wib,
    params.observed_end_wib,
    params.observed_break_minutes || 0,
  );
  const confirmed = Number(exec.confirmed_minutes || exec.planned_minutes || 0);
  const discrepancy = netMinutes - confirmed;

  let status: "CLARIFICATION_REQUIRED" | "VERIFIED_PAYABLE" = "VERIFIED_PAYABLE";
  let payableMinutes = Math.min(confirmed, netMinutes);

  if (discrepancy < 0 && !String(params.discrepancy_reason || "").trim()) {
    status = "CLARIFICATION_REQUIRED";
    payableMinutes = 0;
  }

  database
    .prepare(
      `UPDATE overtime_executions
       SET observed_start_wib = ?,
           observed_end_wib = ?,
           observed_break_minutes = ?,
           observed_minutes = ?,
           verified_payable_minutes = ?,
           discrepancy_minutes = ?,
           discrepancy_reason = ?,
           status = ?,
           meal_facility_provided = ?,
           verified_by = ?,
           verified_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .run(
      params.observed_start_wib.slice(0, 5),
      params.observed_end_wib.slice(0, 5),
      Math.max(0, Math.round(Number(params.observed_break_minutes) || 0)),
      netMinutes,
      payableMinutes,
      discrepancy,
      params.discrepancy_reason || null,
      status,
      params.meal_facility_provided ? 1 : Number(exec.meal_facility_provided || 0),
      actor,
      executionId,
    );

  return database.prepare("SELECT * FROM overtime_executions WHERE id = ?").get(executionId);
}

export function getOvertimeOrderDetail(database: any, orderId: string) {
  const order = database
    .prepare(
      `SELECT o.*, p.name as project_name, p.spk_number
       FROM overtime_orders o
       LEFT JOIN projects p ON p.id = o.project_id
       WHERE o.id = ?`,
    )
    .get(orderId) as any;
  if (!order) return null;

  const assignments = database
    .prepare("SELECT * FROM overtime_assignments WHERE order_id = ? ORDER BY shift_date ASC, start_time_wib ASC")
    .all(orderId) as any[];

  const consents = database
    .prepare("SELECT * FROM overtime_consents WHERE order_id = ? ORDER BY responded_at DESC")
    .all(orderId) as any[];

  const executions = database
    .prepare("SELECT * FROM overtime_executions WHERE order_id = ? ORDER BY shift_date ASC")
    .all(orderId) as any[];

  return {
    ...order,
    rejected_alternatives: JSON.parse(order.rejected_alternatives_json || "[]"),
    assignments,
    consents,
    executions,
    consent_summary: {
      total: assignments.filter((a) => a.assignment_status !== "CANCELLED").length,
      accepted: assignments.filter((a) => ["ACCEPTED", "CONFIRMED"].includes(a.assignment_status)).length,
      declined: assignments.filter((a) => a.assignment_status === "DECLINED").length,
      pending: assignments.filter((a) => a.assignment_status === "PENDING_RESPONSE").length,
      mandatory_pending: assignments.filter(
        (a) => Number(a.is_mandatory_role) === 1 && !["ACCEPTED", "CONFIRMED"].includes(a.assignment_status),
      ).length,
    },
  };
}

export function getProjectOvertimeCapacitySummary(database: any, projectId: string) {
  const project = database
    .prepare("SELECT id, name, shift_hours FROM projects WHERE id = ?")
    .get(projectId) as any;
  if (!project) throw new OwoServiceError("Project not found", 404, "PROJECT_NOT_FOUND");

  const orders = database
    .prepare(
      `SELECT * FROM overtime_orders
       WHERE project_id = ?
       ORDER BY created_at DESC, revision DESC`,
    )
    .all(projectId) as any[];

  const detailedOrders = orders.map((o) => getOvertimeOrderDetail(database, o.id)).filter(Boolean) as any[];

  const proposedOrders = detailedOrders.filter((o) =>
    ["ISSUED", "PARTIALLY_ACCEPTED", "CONFIRMED"].includes(o.status),
  );
  const committedOrders = detailedOrders.filter((o) => o.status === "COMMITTED");

  const sumAcceptedOrOpenHours = (orderList: any[]) => {
    const assigns = orderList.flatMap((o) =>
      (o.assignments || []).filter(
        (a: any) => !["CANCELLED", "DECLINED", "EXPIRED"].includes(a.assignment_status),
      ),
    );
    return computeMachineAndManHours(assigns);
  };

  const proposedMetrics = sumAcceptedOrOpenHours(proposedOrders);
  const committedMetrics = sumAcceptedOrOpenHours(committedOrders);

  return {
    project_id: projectId,
    base_shift_hours: Number(project.shift_hours || 8),
    proposed_ot_man_hours: proposedMetrics.totalManHours,
    proposed_ot_machine_hours: proposedMetrics.totalMachineHours,
    committed_ot_man_hours: committedMetrics.totalManHours,
    committed_ot_machine_hours: committedMetrics.totalMachineHours,
    orders: detailedOrders,
  };
}

export function getWorkerOvertimeInbox(database: any, username: string) {
  const rows = database
    .prepare(
      `SELECT a.*,
              o.owo_number, o.order_type, o.workweek_label, o.work_location,
              o.department, o.supervisor_name, o.reason, o.purpose,
              o.response_deadline, o.status as order_status, o.supersedes_order_id,
              p.name as project_name, p.spk_number,
              (SELECT c.response FROM overtime_consents c
               WHERE c.assignment_id = a.id AND c.revision = a.revision
               ORDER BY c.responded_at DESC LIMIT 1) as consent_response,
              (SELECT c.reason FROM overtime_consents c
               WHERE c.assignment_id = a.id AND c.revision = a.revision
               ORDER BY c.responded_at DESC LIMIT 1) as consent_reason,
              (SELECT c.responded_at FROM overtime_consents c
               WHERE c.assignment_id = a.id AND c.revision = a.revision
               ORDER BY c.responded_at DESC LIMIT 1) as consent_responded_at,
              (SELECT c.signature_hash FROM overtime_consents c
               WHERE c.assignment_id = a.id AND c.revision = a.revision
               ORDER BY c.responded_at DESC LIMIT 1) as consent_signature_hash
       FROM overtime_assignments a
       JOIN overtime_orders o ON o.id = a.order_id
       LEFT JOIN projects p ON p.id = a.project_id
       WHERE LOWER(a.employee_username) = LOWER(?)
       ORDER BY a.shift_date DESC, o.created_at DESC`,
    )
    .all(username) as any[];

  return rows.map((row) => ({
    ...row,
    ...buildLocalizedNoticeTexts(row),
  }));
}
