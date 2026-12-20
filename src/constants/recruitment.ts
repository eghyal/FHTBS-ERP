/**
 * Single Source of Truth for FHTBS-ERP Recruitment State Machine,
 * Master Position Defaults, SLA Guard Rails, and RBAC Scopes.
 */

export type VacancyStatus = "DRAFT" | "PUBLISHED" | "OPEN" | "CLOSED";

export type ApplicationActiveStatus =
  | "APPLIED"
  | "SCREENING"
  | "SHORTLISTED"
  | "INTERVIEW"
  | "OFFERED"
  | "OFFER_MADE"
  | "ACCEPTED"
  | "HIRED"
  | "ONBOARDING"
  | "ACTIVE";

export type ApplicationTerminalStatus =
  | "REJECTED"
  | "OFFER_DECLINED"
  | "WITHDRAWN"
  | "BLACKLISTED";

export type ApplicationStatus = ApplicationActiveStatus | ApplicationTerminalStatus;

export interface RecruitmentStageMeta {
  id: ApplicationStatus;
  canonicalOrder: number;
  label: string;
  shortLabel: string;
  slaHours: number;
  accent: string;
  dot: string;
  isTerminal?: boolean;
}

export const ACTIVE_RECRUITMENT_STAGES: readonly RecruitmentStageMeta[] = [
  {
    id: "APPLIED",
    canonicalOrder: 0,
    label: "1. Applied",
    shortLabel: "Applied",
    slaHours: 48,
    accent: "bg-stone-100 text-stone-700 border-stone-200",
    dot: "bg-stone-400",
  },
  {
    id: "SCREENING",
    canonicalOrder: 1,
    label: "2. Screening",
    shortLabel: "Screening",
    slaHours: 72,
    accent: "bg-stone-100 text-stone-800 border-stone-300",
    dot: "bg-stone-700",
  },
  {
    id: "SHORTLISTED",
    canonicalOrder: 2,
    label: "3. Shortlisted",
    shortLabel: "Shortlisted",
    slaHours: 48,
    accent: "bg-sky-50 text-sky-800 border-sky-200",
    dot: "bg-sky-500",
  },
  {
    id: "INTERVIEW",
    canonicalOrder: 3,
    label: "4. Interview",
    shortLabel: "Interview",
    slaHours: 120,
    accent: "bg-amber-50 text-amber-800 border-amber-200",
    dot: "bg-amber-500",
  },
  {
    id: "OFFERED",
    canonicalOrder: 4,
    label: "5. Offered",
    shortLabel: "Offered",
    slaHours: 72,
    accent: "bg-orange-50 text-orange-800 border-orange-200",
    dot: "bg-orange-500",
  },
  {
    id: "ACCEPTED",
    canonicalOrder: 5,
    label: "6. Accepted",
    shortLabel: "Accepted",
    slaHours: 48,
    accent: "bg-teal-50 text-teal-800 border-teal-200",
    dot: "bg-teal-500",
  },
  {
    id: "HIRED",
    canonicalOrder: 6,
    label: "7. Hired",
    shortLabel: "Hired",
    slaHours: 48,
    accent: "bg-emerald-50 text-emerald-700 border-emerald-200",
    dot: "bg-emerald-500",
  },
  {
    id: "ONBOARDING",
    canonicalOrder: 7,
    label: "8. Onboarding",
    shortLabel: "Onboarding",
    slaHours: 168,
    accent: "bg-emerald-50 text-emerald-800 border-emerald-300",
    dot: "bg-emerald-600",
  },
  {
    id: "ACTIVE",
    canonicalOrder: 8,
    label: "9. Active ERP",
    shortLabel: "Active",
    slaHours: 0,
    accent: "bg-emerald-100 text-emerald-900 border-emerald-300",
    dot: "bg-emerald-700",
  },
];

export const TERMINAL_RECRUITMENT_STAGES: readonly RecruitmentStageMeta[] = [
  {
    id: "REJECTED",
    canonicalOrder: 99,
    label: "Rejected",
    shortLabel: "Rejected",
    slaHours: 0,
    accent: "bg-rose-50 text-rose-700 border-rose-200",
    dot: "bg-rose-500",
    isTerminal: true,
  },
  {
    id: "OFFER_DECLINED",
    canonicalOrder: 99,
    label: "Offer Declined",
    shortLabel: "Declined",
    slaHours: 0,
    accent: "bg-rose-50 text-rose-700 border-rose-200",
    dot: "bg-rose-400",
    isTerminal: true,
  },
  {
    id: "WITHDRAWN",
    canonicalOrder: 99,
    label: "Withdrawn",
    shortLabel: "Withdrawn",
    slaHours: 0,
    accent: "bg-stone-100 text-stone-600 border-stone-200",
    dot: "bg-stone-400",
    isTerminal: true,
  },
  {
    id: "BLACKLISTED",
    canonicalOrder: 99,
    label: "Blacklisted",
    shortLabel: "Blacklisted",
    slaHours: 0,
    accent: "bg-stone-900 text-white border-stone-800",
    dot: "bg-stone-900",
    isTerminal: true,
  },
];

export const ALL_RECRUITMENT_STAGES = [
  ...ACTIVE_RECRUITMENT_STAGES,
  ...TERMINAL_RECRUITMENT_STAGES,
];

/**
 * Normalize legacy `OFFER_MADE` to canonical `OFFERED` for step comparisons.
 */
export function normalizeRecruitmentStatus(status?: string | null): ApplicationStatus {
  const upper = String(status || "APPLIED").trim().toUpperCase();
  if (upper === "OFFER_MADE") return "OFFERED";
  const matched = ALL_RECRUITMENT_STAGES.find((s) => s.id === upper);
  return matched ? matched.id : "APPLIED";
}

export function getRecruitmentStageIndex(status?: string | null): number {
  const norm = normalizeRecruitmentStatus(status);
  const found = ACTIVE_RECRUITMENT_STAGES.find((s) => s.id === norm);
  return found ? found.canonicalOrder : -1;
}

export function isTerminalRecruitmentStatus(status?: string | null): boolean {
  const norm = normalizeRecruitmentStatus(status);
  return (
    norm === "REJECTED" ||
    norm === "OFFER_DECLINED" ||
    norm === "WITHDRAWN" ||
    norm === "BLACKLISTED"
  );
}

/**
 * Sequential transition rules:
 * - Same stage -> always allowed (notes/evaluation update)
 * - Next sequential active stage (+1) -> allowed without PIN
 * - Any active -> REJECTED / OFFER_DECLINED / WITHDRAWN / BLACKLISTED -> allowed with mandatory reason
 * - Skipping forward > 1 stage or reopening from terminal -> requires HR Manager / FC PIN override + reason
 */
export function evaluateStageTransition(
  currentStatus: string,
  targetStatus: string,
): {
  allowedWithoutPin: boolean;
  requiresPinOverride: boolean;
  requiresReason: boolean;
  reasonPrompt: string;
  normalizedFrom: ApplicationStatus;
  normalizedTo: ApplicationStatus;
} {
  const from = normalizeRecruitmentStatus(currentStatus);
  const to = normalizeRecruitmentStatus(targetStatus);

  if (from === to) {
    return {
      allowedWithoutPin: true,
      requiresPinOverride: false,
      requiresReason: false,
      reasonPrompt: "",
      normalizedFrom: from,
      normalizedTo: to,
    };
  }

  if (isTerminalRecruitmentStatus(to)) {
    return {
      allowedWithoutPin: true,
      requiresPinOverride: false,
      requiresReason: true,
      reasonPrompt: `Mandatory reason required when marking application as ${to}`,
      normalizedFrom: from,
      normalizedTo: to,
    };
  }

  const fromIdx = getRecruitmentStageIndex(from);
  const toIdx = getRecruitmentStageIndex(to);

  if (isTerminalRecruitmentStatus(from) || fromIdx === -1) {
    return {
      allowedWithoutPin: false,
      requiresPinOverride: true,
      requiresReason: true,
      reasonPrompt: `Reopening candidate from ${from} to ${to} requires HR Manager / FC PIN authorization and reason.`,
      normalizedFrom: from,
      normalizedTo: to,
    };
  }

  if (toIdx === fromIdx + 1) {
    return {
      allowedWithoutPin: true,
      requiresPinOverride: false,
      requiresReason: false,
      reasonPrompt: "",
      normalizedFrom: from,
      normalizedTo: to,
    };
  }

  return {
    allowedWithoutPin: false,
    requiresPinOverride: true,
    requiresReason: true,
    reasonPrompt:
      toIdx > fromIdx + 1
        ? `Skipping stage(s) from ${from} directly to ${to} requires HR Manager / FC PIN override and written justification.`
        : `Rolling back candidate stage from ${from} to ${to} requires HR Manager / FC PIN override and written justification.`,
    normalizedFrom: from,
    normalizedTo: to,
  };
}

export function getNextSequentialStage(currentStatus: string): ApplicationActiveStatus | null {
  const norm = normalizeRecruitmentStatus(currentStatus);
  const idx = getRecruitmentStageIndex(norm);
  if (idx < 0 || idx >= ACTIVE_RECRUITMENT_STAGES.length - 1) return null;
  return ACTIVE_RECRUITMENT_STAGES[idx + 1].id as ApplicationActiveStatus;
}

export function getStageSlaHours(status: string): number {
  const norm = normalizeRecruitmentStatus(status);
  const stage = ACTIVE_RECRUITMENT_STAGES.find((s) => s.id === norm);
  return stage?.slaHours || 0;
}

export const REJECTION_REASON_CODES = [
  "TECHNICAL_SKILL_GAP",
  "CULTURE_OR_ATTITUDE_FIT",
  "COMPENSATION_MISMATCH",
  "EXPERIENCE_BELOW_GRADE",
  "FAILED_ATTENDANCE_OR_NO_SHOW",
  "POSITION_FILLED_QUOTA_MET",
  "BACKGROUND_VERIFICATION_FAILED",
  "OTHER",
] as const;

export const GRADE_OPTIONS = ["G1", "G2", "G3", "G4", "G5", "G6"] as const;

export const WORK_SCHEDULE_OPTIONS = [
  "Full-time",
  "Shift Worker",
  "Roster Field",
  "Contract",
] as const;

export const PAYROLL_COMPONENT_SETS = [
  { id: "PLANT_SHIFT_OPERATOR", label: "Plant Shift Operator (Shift + Safety + OT Index)" },
  { id: "PRODUCTION_SUPERVISORY", label: "Production Supervisory (Position + Meal/Transport + KPI)" },
  { id: "QA_LAB_SPECIALIST", label: "QA/QC Lab Specialist (Lab Risk + Meal + KPI)" },
  { id: "OFFICE_REGULAR", label: "Corporate Office Regular (Transport + Meal + BPJS)" },
  { id: "FIELD_COMMERCIAL", label: "Commercial / Sales Field (Transport + Comm Incentive)" },
] as const;

export function normalizeScoreToFiveScale(rawScore: any): number {
  const n = Number(rawScore);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n > 5) {
    return Number(Math.max(1, Math.min(5, n / 20)).toFixed(2));
  }
  return Number(Math.max(1, Math.min(5, n)).toFixed(2));
}

export function normalizeScoreToHundredScale(rawScore: any): number {
  const n = Number(rawScore);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n <= 5) {
    return Math.round(n * 20);
  }
  return Math.round(Math.max(0, Math.min(100, n)));
}

export function isFactoryManpowerRole(role?: string | null): boolean {
  const upper = String(role || "").trim().toUpperCase();
  return upper === "OPERATOR" || upper === "PRODUCTION";
}
