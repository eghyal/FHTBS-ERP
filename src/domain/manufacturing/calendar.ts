/**
 * Deterministic Asia/Jakarta (+07:00 WIB) Factory & Supplier Calendar
 * Eliminates host timezone drift and weekend/holiday scheduling errors.
 */

export interface FactoryShiftCalendar {
  timezone: "Asia/Jakarta";
  workingDaysOfWeek: number[]; // 1=Mon ... 6=Sat, 0=Sun
  shiftHoursPerDay: number;
  shiftStartHour: number; // e.g. 8 = 08:00 WIB
  breakStartHour: number; // e.g. 12 = 12:00 WIB
  breakEndHour: number;   // e.g. 13 = 13:00 WIB
  holidays: ReadonlySet<string>;
}

export const DEFAULT_JAKARTA_HOLIDAYS = new Set<string>([
  "2026-01-01",
  "2026-08-17",
  "2026-12-25",
  "2027-01-01",
]);

export function createJakartaShiftCalendar(params?: {
  shiftHoursPerDay?: number;
  includeSaturday?: boolean;
  holidays?: Iterable<string>;
}): FactoryShiftCalendar {
  const shiftHours = Math.max(1, Math.min(24, Number(params?.shiftHoursPerDay || 8)));
  const workingDays = params?.includeSaturday ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
  const holidaySet = new Set(DEFAULT_JAKARTA_HOLIDAYS);
  if (params?.holidays) {
    for (const h of params.holidays) {
      if (h) holidaySet.add(String(h).slice(0, 10));
    }
  }
  return {
    timezone: "Asia/Jakarta",
    workingDaysOfWeek: workingDays,
    shiftHoursPerDay: shiftHours,
    shiftStartHour: 8,
    breakStartHour: 12,
    breakEndHour: 13,
    holidays: holidaySet,
  };
}

export function getTodayJakartaIso(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now);
}

/**
 * Parses YYYY-MM-DD strictly as UTC midnight surrogate for deterministic calendar math.
 */
function parseIsoDateUtc(iso: string): Date {
  const clean = String(iso || "").slice(0, 10);
  const [y, m, d] = clean.split("-").map(Number);
  if (!y || !m || !d) {
    const today = getTodayJakartaIso();
    const [ty, tm, td] = today.split("-").map(Number);
    return new Date(Date.UTC(ty, tm - 1, td));
  }
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUtcDateIso(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isWorkingDayJakarta(
  dateIso: string,
  cal: FactoryShiftCalendar = createJakartaShiftCalendar(),
): boolean {
  const clean = String(dateIso || "").slice(0, 10);
  if (!clean) return false;
  if (cal.holidays.has(clean)) return false;
  const dt = parseIsoDateUtc(clean);
  const dow = dt.getUTCDay();
  return cal.workingDaysOfWeek.includes(dow);
}

export function snapToWorkingDayJakarta(
  dateIso: string,
  direction: "FORWARD" | "BACKWARD" = "FORWARD",
  cal: FactoryShiftCalendar = createJakartaShiftCalendar(),
): string {
  let dt = parseIsoDateUtc(dateIso);
  const step = direction === "FORWARD" ? 1 : -1;
  for (let guard = 0; guard < 365; guard++) {
    const iso = formatUtcDateIso(dt);
    if (isWorkingDayJakarta(iso, cal)) return iso;
    dt = new Date(dt.getTime() + step * 86400000);
  }
  return formatUtcDateIso(dt);
}

export function addWorkingDaysJakarta(
  startIso: string,
  deltaWorkingDays: number,
  cal: FactoryShiftCalendar = createJakartaShiftCalendar(),
): string {
  const snappedStart = snapToWorkingDayJakarta(
    startIso,
    deltaWorkingDays >= 0 ? "FORWARD" : "BACKWARD",
    cal,
  );
  if (deltaWorkingDays === 0) return snappedStart;

  let dt = parseIsoDateUtc(snappedStart);
  let remaining = Math.abs(Math.trunc(deltaWorkingDays));
  const step = deltaWorkingDays > 0 ? 1 : -1;

  let guard = 0;
  while (remaining > 0 && guard < 3650) {
    dt = new Date(dt.getTime() + step * 86400000);
    if (isWorkingDayJakarta(formatUtcDateIso(dt), cal)) {
      remaining -= 1;
    }
    guard += 1;
  }
  return formatUtcDateIso(dt);
}

export function workingDaysBetweenJakarta(
  fromIso: string,
  toIso: string,
  cal: FactoryShiftCalendar = createJakartaShiftCalendar(),
): number {
  const a = String(fromIso || "").slice(0, 10);
  const b = String(toIso || "").slice(0, 10);
  if (!a || !b || a === b) return 0;

  const forward = a < b;
  let cur = parseIsoDateUtc(forward ? a : b);
  const end = parseIsoDateUtc(forward ? b : a);
  let count = 0;
  let guard = 0;

  while (cur.getTime() < end.getTime() && guard < 3650) {
    cur = new Date(cur.getTime() + 86400000);
    if (isWorkingDayJakarta(formatUtcDateIso(cur), cal)) {
      count += 1;
    }
    guard += 1;
  }

  return forward ? count : -count;
}

/**
 * Converts continuous working-minute offset from shift start on a base date
 * into exact Jakarta ISO timestamp and date, respecting shift duration and breaks.
 */
export function workingMinutesOffsetToJakartaInstant(
  baseDateIso: string,
  workingMinuteOffset: number,
  cal: FactoryShiftCalendar = createJakartaShiftCalendar(),
): { dateIso: string; timestampWib: string; epochMinutes: number } {
  const minsPerDay = Math.max(60, Math.round(cal.shiftHoursPerDay * 60));
  const cleanOffset = Math.max(0, Math.round(workingMinuteOffset));
  const dayOffset = Math.floor(cleanOffset / minsPerDay);
  const minuteInShift = cleanOffset % minsPerDay;

  const dateIso = addWorkingDaysJakarta(baseDateIso, dayOffset, cal);
  const breakStartOffset = Math.max(0, (cal.breakStartHour - cal.shiftStartHour) * 60);
  const breakDuration = Math.max(0, (cal.breakEndHour - cal.breakStartHour) * 60);

  let wallClockMins = cal.shiftStartHour * 60 + minuteInShift;
  if (cal.shiftHoursPerDay <= 12 && minuteInShift >= breakStartOffset) {
    wallClockMins += breakDuration;
  }

  const hh = Math.min(23, Math.floor(wallClockMins / 60));
  const mm = wallClockMins % 60;
  const timestampWib = `${dateIso}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+07:00`;

  return {
    dateIso,
    timestampWib,
    epochMinutes: Math.floor(Date.parse(timestampWib) / 60000),
  };
}

/**
 * Converts a wall-clock WIB timestamp or date back into cumulative working minutes
 * relative to projectAnchorDateIso (used for freezing committed reservations of other projects).
 */
export function jakartaDateToWorkingMinuteStart(
  targetDateIso: string,
  anchorDateIso: string,
  cal: FactoryShiftCalendar = createJakartaShiftCalendar(),
): number {
  const wdDelta = workingDaysBetweenJakarta(anchorDateIso, targetDateIso, cal);
  const minsPerDay = Math.max(60, Math.round(cal.shiftHoursPerDay * 60));
  return wdDelta * minsPerDay;
}
