/**
 * Centralized HRIS Calculation & Ruleset Engine (CV Batu Emas Group)
 * Standards:
 * - PP 35/2021 Multi-Tiered Overtime Multiplier (5-day, 6-day, short-day, meal >= 4h, exact minutes)
 * - PP 58/2023 Complete PPh 21 TER (Categories A, B, C) & PMK 168/2023 Pasal 17 Annualization
 * - BPJS Ketenagakerjaan & BPJS Kesehatan with Dynamic Wage Caps
 * - Versioned Pay Policy & Fail-Closed PTKP Ruleset Validation
 */

export const BPJS_CONFIG = {
  KESEHATAN_MAX_WAGE: 12000000,
  KESEHATAN_EMPLOYEE_RATE: 0.01,
  KESEHATAN_EMPLOYER_RATE: 0.04,

  PENSIUN_MAX_WAGE: 10042300,
  JP_EMPLOYEE_RATE: 0.01,
  JP_EMPLOYER_RATE: 0.02,

  JHT_EMPLOYEE_RATE: 0.02,
  JHT_EMPLOYER_RATE: 0.037,

  JKK_EMPLOYER_RATE: 0.0089,
  JKM_EMPLOYER_RATE: 0.003,
};

export type TERCategory = "A" | "B" | "C";
export type WorkdayPattern = "FIVE_DAY" | "SIX_DAY";
export type DayClassification =
  | "REGULAR_WORKDAY"
  | "WEEKLY_REST"
  | "PUBLIC_HOLIDAY"
  | "SHORT_DAY_HOLIDAY";

export const VALID_PTKP_STATUSES = [
  "TK/0",
  "TK/1",
  "TK/2",
  "TK/3",
  "K/0",
  "K/1",
  "K/2",
  "K/3",
] as const;

export const PTKP_ANNUAL_MAP: Record<string, number> = {
  "TK/0": 54000000,
  "TK/1": 58500000,
  "K/0": 58500000,
  "TK/2": 63000000,
  "K/1": 63000000,
  "TK/3": 67500000,
  "K/2": 67500000,
  "K/3": 72000000,
};

// Complete PP 58/2023 Monthly TER Bracket Tables (upperGross inclusive, effective rate)
export const PP58_TER_A_BRACKETS: Array<[number, number]> = [
  [5400000, 0],
  [5650000, 0.0025],
  [5950000, 0.005],
  [6300000, 0.0075],
  [6750000, 0.01],
  [7500000, 0.0125],
  [8550000, 0.015],
  [9650000, 0.0175],
  [10050000, 0.02],
  [10350000, 0.0225],
  [10700000, 0.025],
  [11050000, 0.03],
  [11600000, 0.035],
  [12500000, 0.04],
  [13750000, 0.05],
  [15100000, 0.06],
  [16950000, 0.07],
  [19750000, 0.08],
  [24150000, 0.09],
  [26450000, 0.10],
  [28000000, 0.11],
  [30050000, 0.12],
  [32400000, 0.13],
  [35400000, 0.14],
  [39100000, 0.15],
  [43850000, 0.16],
  [47800000, 0.17],
  [51400000, 0.18],
  [56300000, 0.19],
  [62200000, 0.20],
  [68600000, 0.21],
  [77500000, 0.22],
  [89000000, 0.23],
  [103000000, 0.24],
  [125000000, 0.25],
  [157000000, 0.26],
  [206000000, 0.27],
  [337000000, 0.28],
  [454000000, 0.29],
  [550000000, 0.30],
  [695000000, 0.31],
  [910000000, 0.32],
  [1400000000, 0.33],
  [Infinity, 0.34],
];

export const PP58_TER_B_BRACKETS: Array<[number, number]> = [
  [6200000, 0],
  [6500000, 0.0025],
  [6850000, 0.005],
  [7300000, 0.0075],
  [9200000, 0.01],
  [10750000, 0.015],
  [11250000, 0.02],
  [11600000, 0.025],
  [12600000, 0.03],
  [13600000, 0.04],
  [14950000, 0.05],
  [16400000, 0.06],
  [18450000, 0.07],
  [21850000, 0.08],
  [26000000, 0.09],
  [27700000, 0.10],
  [29350000, 0.11],
  [31450000, 0.12],
  [33950000, 0.13],
  [37100000, 0.14],
  [41100000, 0.15],
  [45800000, 0.16],
  [49500000, 0.17],
  [53800000, 0.18],
  [58500000, 0.19],
  [64000000, 0.20],
  [71000000, 0.21],
  [80000000, 0.22],
  [93000000, 0.23],
  [109000000, 0.24],
  [129000000, 0.25],
  [163000000, 0.26],
  [211000000, 0.27],
  [374000000, 0.28],
  [459000000, 0.29],
  [555000000, 0.30],
  [704000000, 0.31],
  [957000000, 0.32],
  [1405000000, 0.33],
  [Infinity, 0.34],
];

export const PP58_TER_C_BRACKETS: Array<[number, number]> = [
  [6600000, 0],
  [6950000, 0.0025],
  [7350000, 0.005],
  [7800000, 0.0075],
  [8850000, 0.01],
  [9800000, 0.0125],
  [10950000, 0.015],
  [11200000, 0.0175],
  [12050000, 0.02],
  [12950000, 0.03],
  [14150000, 0.04],
  [15550000, 0.05],
  [17050000, 0.06],
  [19500000, 0.07],
  [22750000, 0.08],
  [26600000, 0.09],
  [28100000, 0.10],
  [30100000, 0.11],
  [32600000, 0.12],
  [35400000, 0.13],
  [38900000, 0.14],
  [43000000, 0.15],
  [47400000, 0.16],
  [51200000, 0.17],
  [55800000, 0.18],
  [60400000, 0.19],
  [66700000, 0.20],
  [74500000, 0.21],
  [83200000, 0.22],
  [95600000, 0.23],
  [110000000, 0.24],
  [134000000, 0.25],
  [169000000, 0.26],
  [221000000, 0.27],
  [390000000, 0.28],
  [463000000, 0.29],
  [561000000, 0.30],
  [709000000, 0.31],
  [965000000, 0.32],
  [1419000000, 0.33],
  [Infinity, 0.34],
];

export function normalizePTKPStatus(ptkpStatus?: string | null): string | null {
  if (!ptkpStatus) return null;
  const norm = String(ptkpStatus).toUpperCase().replace(/\s+/g, "");
  if ((VALID_PTKP_STATUSES as readonly string[]).includes(norm)) {
    return norm;
  }
  return null;
}

/**
 * Determines TER Category based on PTKP status.
 * Throws INVALID_PTKP if strict = true and PTKP is missing/malformed.
 */
export function getTERCategory(
  ptkpStatus?: string | null,
  options?: { strict?: boolean },
): TERCategory {
  const norm = normalizePTKPStatus(ptkpStatus);
  if (!norm) {
    if (options?.strict) {
      throw new Error(`INVALID_PTKP: Unrecognized or missing PTKP status "${ptkpStatus || ""}"`);
    }
    return "A";
  }
  if (["TK/0", "TK/1", "K/0"].includes(norm)) return "A";
  if (["TK/2", "TK/3", "K/1", "K/2"].includes(norm)) return "B";
  return "C";
}

export function lookupTERRate(
  monthlyGross: number,
  category: TERCategory,
): number {
  const gross = Math.max(0, Number(monthlyGross) || 0);
  const table =
    category === "A"
      ? PP58_TER_A_BRACKETS
      : category === "B"
        ? PP58_TER_B_BRACKETS
        : PP58_TER_C_BRACKETS;
  for (const [upper, rate] of table) {
    if (gross <= upper) return rate;
  }
  return 0.34;
}

export function calculatePPh21TERWithMeta(
  monthlyGross: number,
  ptkpStatus?: string | null,
  options?: { strict?: boolean },
): {
  taxAmount: number;
  rate: number;
  category: TERCategory;
  normalizedPtkp: string | null;
  isZeroTaxByBracket: boolean;
} {
  const normalizedPtkp = normalizePTKPStatus(ptkpStatus);
  if (options?.strict && !normalizedPtkp) {
    throw new Error(`INVALID_PTKP: Missing or invalid PTKP status "${ptkpStatus || ""}"`);
  }
  const category = getTERCategory(normalizedPtkp || "TK/0");
  const gross = Math.max(0, Number(monthlyGross) || 0);
  const rate = lookupTERRate(gross, category);
  const taxAmount = Math.round(gross * rate);
  return {
    taxAmount,
    rate,
    category,
    normalizedPtkp,
    isZeroTaxByBracket: rate === 0,
  };
}

/**
 * Calculates monthly PPh 21 based on official PP 58/2023 TER brackets.
 * Rejects invalid PTKP if strictly validated or defaults when explicit fallback desired.
 */
export function calculatePPh21TER(
  monthlyGross: number,
  ptkpStatus: string = "TK/0",
  strict: boolean = false,
): number {
  return calculatePPh21TERWithMeta(monthlyGross, ptkpStatus, { strict }).taxAmount;
}

/**
 * PMK 168/2023 Annual / Final-Period (December or Resignation Month) Pasal 17 Reconciliation
 */
export function calculateAnnualPPh21Pasal17(params: {
  grossYtd: number;
  monthsWorked: number;
  bpjsEmployeeRetirementYtd: number; // JHT + JP employee-borne portion
  ptkpStatus: string;
  pph21TerPaidJanToNov: number;
  hasNpwp?: boolean;
}): {
  grossYtd: number;
  biayaJabatan: number;
  netAnnual: number;
  ptkpAnnual: number;
  pkpRounded: number;
  annualTaxDue: number;
  finalPeriodTaxDelta: number; // positive = additional tax due, negative = over-withheld refund
} {
  const normPtkp = normalizePTKPStatus(params.ptkpStatus);
  if (!normPtkp) {
    throw new Error(`INVALID_PTKP: Missing or invalid PTKP status "${params.ptkpStatus || ""}"`);
  }

  const grossYtd = Math.max(0, Number(params.grossYtd || 0));
  const months = Math.max(1, Math.min(12, Math.round(Number(params.monthsWorked || 12))));
  const biayaJabatan = Math.min(Math.round(grossYtd * 0.05), 500000 * months);
  const retirementEmp = Math.max(0, Number(params.bpjsEmployeeRetirementYtd || 0));
  const netAnnual = Math.max(0, grossYtd - biayaJabatan - retirementEmp);
  const ptkpAnnual = PTKP_ANNUAL_MAP[normPtkp] || 54000000;

  // PKP rounded down to nearest Rp 1,000 per UU PPh Pasal 17
  const rawPkp = Math.max(0, netAnnual - ptkpAnnual);
  const pkpRounded = Math.floor(rawPkp / 1000) * 1000;

  let remaining = pkpRounded;
  let tax = 0;

  const tiers: Array<[number, number]> = [
    [60000000, 0.05],
    [190000000, 0.15], // up to 250M
    [250000000, 0.25], // up to 500M
    [4500000000, 0.30], // up to 5B
    [Infinity, 0.35],
  ];

  for (const [bandWidth, rate] of tiers) {
    if (remaining <= 0) break;
    const taxable = Math.min(remaining, bandWidth);
    tax += taxable * rate;
    remaining -= taxable;
  }

  // Non-NPWP 20% surcharge per UU PPh Art. 21(5a)
  const annualTaxDue =
    params.hasNpwp === false ? Math.round(tax * 1.2) : Math.round(tax);

  const terPaid = Math.max(0, Number(params.pph21TerPaidJanToNov || 0));
  const finalPeriodTaxDelta = annualTaxDue - terPaid;

  return {
    grossYtd,
    biayaJabatan,
    netAnnual,
    ptkpAnnual,
    pkpRounded,
    annualTaxDue,
    finalPeriodTaxDelta,
  };
}

/**
 * Exact integer-minute PP 35/2021 tiered overtime engine supporting:
 * - FIVE_DAY & SIX_DAY regular workdays (1.5x first 60m, 2x subsequent)
 * - FIVE_DAY weekly rest / public holiday (2x 1-8h, 3x 9th h, 4x 10-12h)
 * - SIX_DAY regular weekly rest / public holiday (2x 1-7h, 3x 8th h, 4x 9-11h)
 * - SIX_DAY short-day holiday (2x 1-5h, 3x 6th h, 4x 7-9h)
 * - Meal facility entitlement (>= 240 minutes)
 */
export function calculatePP35OvertimeFromMinutes(params: {
  monthlyWageBase: number;
  overtimeMinutes: number;
  dayClassification: DayClassification;
  workdayPattern: WorkdayPattern;
}): {
  totalPay: number;
  hourlyRate: number;
  exactMinutes: number;
  effectiveHours: number;
  mealFacilityRequired: boolean;
} {
  const wageBase = Math.max(0, Number(params.monthlyWageBase || 0));
  const hourlyRate = wageBase > 0 ? wageBase / 173 : 0;
  const mins = Math.max(0, Math.round(Number(params.overtimeMinutes || 0)));

  let effectiveMinutes = 0;

  if (params.dayClassification === "REGULAR_WORKDAY") {
    const tier1 = Math.min(mins, 60);
    const tier2 = Math.max(0, mins - 60);
    effectiveMinutes = tier1 * 1.5 + tier2 * 2.0;
  } else if (params.dayClassification === "SHORT_DAY_HOLIDAY") {
    // 6-day short day holiday: 1-5h = 2x, 6th h = 3x, 7-9h = 4x
    const tier2x = Math.min(mins, 300);
    const tier3x = Math.min(Math.max(0, mins - 300), 60);
    const tier4x = Math.max(0, mins - 360);
    effectiveMinutes = tier2x * 2.0 + tier3x * 3.0 + tier4x * 4.0;
  } else if (params.workdayPattern === "FIVE_DAY") {
    // 5-day weekly rest / public holiday: 1-8h = 2x, 9th h = 3x, 10-12h = 4x
    const tier2x = Math.min(mins, 480);
    const tier3x = Math.min(Math.max(0, mins - 480), 60);
    const tier4x = Math.max(0, mins - 540);
    effectiveMinutes = tier2x * 2.0 + tier3x * 3.0 + tier4x * 4.0;
  } else {
    // 6-day weekly rest / public holiday: 1-7h = 2x, 8th h = 3x, 9-11h = 4x
    const tier2x = Math.min(mins, 420);
    const tier3x = Math.min(Math.max(0, mins - 420), 60);
    const tier4x = Math.max(0, mins - 480);
    effectiveMinutes = tier2x * 2.0 + tier3x * 3.0 + tier4x * 4.0;
  }

  const effectiveHours = effectiveMinutes / 60;
  return {
    totalPay: Math.round(hourlyRate * effectiveHours),
    hourlyRate: Math.round(hourlyRate),
    exactMinutes: mins,
    effectiveHours: Number(effectiveHours.toFixed(4)),
    mealFacilityRequired: mins >= 240,
  };
}

/**
 * Backwards-compatible wrapper accepting either boolean holiday flag or DayClassification + WorkdayPattern.
 */
export function calculateTieredOvertimePay(
  basicSalary: number,
  fixedAllowance: number,
  overtimeHours: number,
  dayClassOrIsHoliday: boolean | DayClassification = false,
  workdayPattern: WorkdayPattern = "FIVE_DAY",
): { totalPay: number; hourlyRate: number; effectiveHours: number; mealFacilityRequired: boolean } {
  const dayClassification: DayClassification =
    typeof dayClassOrIsHoliday === "boolean"
      ? dayClassOrIsHoliday
        ? "WEEKLY_REST"
        : "REGULAR_WORKDAY"
      : dayClassOrIsHoliday;

  const mins = Math.max(0, Math.round(Number(overtimeHours || 0) * 60));
  const res = calculatePP35OvertimeFromMinutes({
    monthlyWageBase: Math.max(0, Number(basicSalary || 0) + Number(fixedAllowance || 0)),
    overtimeMinutes: mins,
    dayClassification,
    workdayPattern,
  });

  return {
    totalPay: res.totalPay,
    hourlyRate: res.hourlyRate,
    effectiveHours: res.effectiveHours,
    mealFacilityRequired: res.mealFacilityRequired,
  };
}

export function ensureActivePayPolicyVersion(database: any): {
  id: string;
  version_code: string;
  workday_pattern_default: WorkdayPattern;
} {
  const existing = database
    .prepare(
      `SELECT id, version_code, workday_pattern_default, ter_rules_json, bpjs_rules_json, overtime_rules_json
       FROM pay_policy_versions
       WHERE status = 'ACTIVE'
       ORDER BY effective_from DESC
       LIMIT 1`,
    )
    .get() as any;

  if (existing) {
    return existing;
  }

  const id = "PPOL-2026-V1";
  const versionCode = "PP35-PP58-2026-V1";
  database
    .prepare(
      `INSERT OR IGNORE INTO pay_policy_versions (
        id, version_code, effective_from, workday_pattern_default,
        ter_rules_json, bpjs_rules_json, overtime_rules_json, status, approved_by
      ) VALUES (?, ?, '2026-01-01', 'FIVE_DAY', ?, ?, ?, 'ACTIVE', 'SYSTEM_STATUTORY')`,
    )
    .run(
      id,
      versionCode,
      JSON.stringify({ regulation: "PP 58/2023 & PMK 168/2023", categories: ["A", "B", "C"] }),
      JSON.stringify(BPJS_CONFIG),
      JSON.stringify({ regulation: "PP 35/2021", hourly_divisor: 173, meal_min_minutes: 240 }),
    );

  return {
    id,
    version_code: versionCode,
    workday_pattern_default: "FIVE_DAY",
  };
}

export interface PayrollCalculationInput {
  username: string;
  name: string;
  role: string;
  level: string;
  department?: string;
  costCategory?: "DIRECT_LABOR" | "OPERATIONAL_EXPENSE";
  ptkpStatus?: string | null;
  strictTaxRules?: boolean;
  hasNpwp?: boolean;
  workdayPattern?: WorkdayPattern;
  isFinalTaxPeriod?: boolean;
  monthsWorkedInYear?: number;
  grossYtdPriorMonths?: number;
  bpjsEmpRetirementYtdPrior?: number;
  pph21TerPaidPriorMonths?: number;
  basicSalary: number;
  positionAllowance?: number;
  fixedAllowance?: number;
  kpiScore?: number;
  overtimeHours?: number;
  overtimeMinutes?: number;
  dayClassification?: DayClassification;
  overtimePayOverride?: number;
  isHolidayOvertime?: boolean;
  travelDays?: number;
  reimbursementAmount?: number;
  presentDays?: number;
  expectedDays?: number;
  otherDeductions?: number;
}

export interface PayrollCalculationResult {
  username: string;
  name: string;
  role: string;
  level: string;
  costCategory: "DIRECT_LABOR" | "OPERATIONAL_EXPENSE";
  basicSalary: number;
  positionAllowance: number;
  kpiBonus: number;
  overtimePay: number;
  overtimeHours: number;
  overtimeMinutes: number;
  travelAllowance: number;
  reimbursementAmount: number;
  grossPay: number;
  absenceDeduction: number;
  bpjsKesehatanEmployee: number;
  bpjsKesehatanEmployer: number;
  bpjsTKEmpJHT: number;
  bpjsTKEmpJP: number;
  bpjsTKTotalEmployee: number;
  bpjsTKTotalEmployer: number;
  totalBPJSEmployeeDeduction: number;
  pph21Deduction: number;
  pph21Rate: number;
  pph21Category: TERCategory | null;
  otherDeductions: number;
  totalDeductions: number;
  netPay: number;
  rulesetErrors: string[];
}

export function calculateEmployeePayroll(input: PayrollCalculationInput): PayrollCalculationResult {
  const rulesetErrors: string[] = [];
  const basic = Math.max(0, Number(input.basicSalary || 0));
  const posAllow = Math.max(0, Number(input.positionAllowance || 0));
  const fixAllow = Math.max(0, Number(input.fixedAllowance || 0));
  const expDays = Math.max(1, Number(input.expectedDays || 22));
  const presDays = Number(input.presentDays ?? 22);
  const absentDays = Math.max(0, expDays - presDays);

  // 1. Absence Deduction
  const absenceDeduction =
    basic > 0 && absentDays > 0 ? Math.round((basic / expDays) * absentDays) : 0;

  // 2. KPI Bonus
  const kpi = Number(input.kpiScore || 0);
  let kpiBonus = 0;
  if (basic > 0) {
    if (kpi >= 90) kpiBonus = Math.round(basic * 0.15);
    else if (kpi >= 80) kpiBonus = Math.round(basic * 0.1);
    else if (kpi >= 70) kpiBonus = Math.round(basic * 0.05);
  }

  // 3. Overtime Pay (PP 35/2021)
  const otMinutes =
    input.overtimeMinutes !== undefined
      ? Math.max(0, Math.round(Number(input.overtimeMinutes) || 0))
      : Math.max(0, Math.round((Number(input.overtimeHours) || 0) * 60));
  const otHours = Number((otMinutes / 60).toFixed(2));
  const dayClass: DayClassification =
    input.dayClassification || (input.isHolidayOvertime ? "WEEKLY_REST" : "REGULAR_WORKDAY");
  const pattern: WorkdayPattern = input.workdayPattern === "SIX_DAY" ? "SIX_DAY" : "FIVE_DAY";

  const otCalc = calculatePP35OvertimeFromMinutes({
    monthlyWageBase: basic + fixAllow + posAllow,
    overtimeMinutes: otMinutes,
    dayClassification: dayClass,
    workdayPattern: pattern,
  });
  const overtimePay =
    input.overtimePayOverride !== undefined ? Math.max(0, Math.round(input.overtimePayOverride)) : otCalc.totalPay;

  // 4. Allowances & Reimbursements
  const travelDays = Math.max(0, Number(input.travelDays || 0));
  const travelAllowance = travelDays * 250000;
  const reimburse = Math.max(0, Number(input.reimbursementAmount || 0));

  const grossPay =
    basic + posAllow + fixAllow + kpiBonus + overtimePay + travelAllowance + reimburse;

  // 5. BPJS Calculations with statutory wage caps
  const wageForBpjs = basic + fixAllow;
  const bpjsKesBase = Math.min(wageForBpjs, BPJS_CONFIG.KESEHATAN_MAX_WAGE);
  const bpjsKesEmp = Math.round(bpjsKesBase * BPJS_CONFIG.KESEHATAN_EMPLOYEE_RATE);
  const bpjsKesComp = Math.round(bpjsKesBase * BPJS_CONFIG.KESEHATAN_EMPLOYER_RATE);

  const bpjsJPBase = Math.min(wageForBpjs, BPJS_CONFIG.PENSIUN_MAX_WAGE);
  const bpjsJPEmp = Math.round(bpjsJPBase * BPJS_CONFIG.JP_EMPLOYEE_RATE);
  const bpjsJPComp = Math.round(bpjsJPBase * BPJS_CONFIG.JP_EMPLOYER_RATE);

  const bpjsJHTEmp = Math.round(wageForBpjs * BPJS_CONFIG.JHT_EMPLOYEE_RATE);
  const bpjsJHTComp = Math.round(wageForBpjs * BPJS_CONFIG.JHT_EMPLOYER_RATE);
  const bpjsJKKComp = Math.round(wageForBpjs * BPJS_CONFIG.JKK_EMPLOYER_RATE);
  const bpjsJKMComp = Math.round(wageForBpjs * BPJS_CONFIG.JKM_EMPLOYER_RATE);

  const bpjsTKTotalEmp = bpjsJHTEmp + bpjsJPEmp;
  const bpjsTKTotalComp = bpjsJHTComp + bpjsJPComp + bpjsJKKComp + bpjsJKMComp;
  const totalBPJSEmp = bpjsKesEmp + bpjsTKTotalEmp;

  // 6. Tax PPh 21 (TER Jan-Nov or PMK 168/2023 Pasal 17 Annualization in Final Period)
  let pph21 = 0;
  let pph21Rate = 0;
  let pph21Category: TERCategory | null = null;
  const normPtkp = normalizePTKPStatus(input.ptkpStatus);

  if (!normPtkp) {
    if (input.strictTaxRules) {
      rulesetErrors.push(`MISSING_OR_INVALID_PTKP for ${input.username}`);
    } else if (grossPay > 0) {
      // Only default when explicitly non-strict legacy helper call
      const meta = calculatePPh21TERWithMeta(grossPay, "TK/0");
      pph21 = meta.taxAmount;
      pph21Rate = meta.rate;
      pph21Category = meta.category;
    }
  } else if (input.isFinalTaxPeriod) {
    const annual = calculateAnnualPPh21Pasal17({
      grossYtd: Number(input.grossYtdPriorMonths || 0) + grossPay,
      monthsWorked: Number(input.monthsWorkedInYear || 12),
      bpjsEmployeeRetirementYtd:
        Number(input.bpjsEmpRetirementYtdPrior || 0) + bpjsTKTotalEmp,
      ptkpStatus: normPtkp,
      pph21TerPaidJanToNov: Number(input.pph21TerPaidPriorMonths || 0),
      hasNpwp: input.hasNpwp,
    });
    pph21 = annual.finalPeriodTaxDelta;
    pph21Category = getTERCategory(normPtkp);
    pph21Rate = grossPay > 0 ? Number((pph21 / grossPay).toFixed(4)) : 0;
  } else {
    const meta = calculatePPh21TERWithMeta(grossPay, normPtkp, { strict: true });
    pph21 = meta.taxAmount;
    pph21Rate = meta.rate;
    pph21Category = meta.category;
  }

  // 7. Total Deductions & Net Pay (allow negative pph21 tax refund to increase net pay in December!)
  const otherDed = Math.max(0, Number(input.otherDeductions || 0));
  const totalDeductions = absenceDeduction + totalBPJSEmp + pph21 + otherDed;
  const netPay = Math.max(0, grossPay - totalDeductions);

  const isDirectLaborRole = input.costCategory
    ? input.costCategory === "DIRECT_LABOR"
    : ["PRODUCTION", "OPERATOR", "FABRICATION", "MAINTENANCE"].includes(
        String(input.role || "").toUpperCase(),
      );

  return {
    username: input.username,
    name: input.name || input.username,
    role: input.role,
    level: input.level,
    costCategory: isDirectLaborRole ? "DIRECT_LABOR" : "OPERATIONAL_EXPENSE",
    basicSalary: basic,
    positionAllowance: posAllow + fixAllow,
    kpiBonus,
    overtimePay,
    overtimeHours: otHours,
    overtimeMinutes: otMinutes,
    travelAllowance,
    reimbursementAmount: reimburse,
    grossPay,
    absenceDeduction,
    bpjsKesehatanEmployee: bpjsKesEmp,
    bpjsKesehatanEmployer: bpjsKesComp,
    bpjsTKEmpJHT: bpjsJHTEmp,
    bpjsTKEmpJP: bpjsJPEmp,
    bpjsTKTotalEmployee: bpjsTKTotalEmp,
    bpjsTKTotalEmployer: bpjsTKTotalComp,
    totalBPJSEmployeeDeduction: totalBPJSEmp,
    pph21Deduction: pph21,
    pph21Rate,
    pph21Category,
    otherDeductions: otherDed,
    totalDeductions,
    netPay,
    rulesetErrors,
  };
}
