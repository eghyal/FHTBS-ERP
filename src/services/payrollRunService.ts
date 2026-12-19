import crypto from "crypto";
import type Database from "better-sqlite3";
import {
  calculateEmployeePayroll,
  calculatePP35OvertimeFromMinutes,
  ensureActivePayPolicyVersion,
  normalizePTKPStatus,
  type DayClassification,
  type WorkdayPattern,
} from "./hrisCalculationService.ts";
import {
  evaluateClosingWindow,
  resolvePeriodKey,
} from "../utils/bookClosingCalculator.ts";
import { postPayrollDisbursementJournal } from "../utils/accountingBridge.ts";

export class PayrollRunError extends Error {
  code: string;
  statusCode: number;
  details?: any;

  constructor(code: string, message: string, statusCode = 400, details?: any) {
    super(message);
    this.name = "PayrollRunError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export interface PreparedPayrollEmployeeLine {
  employee_username: string;
  employee_name: string;
  department: string;
  position: string;
  username: string;
  name: string;
  role: string;
  level: string;
  ptkp_status: string | null;
  has_npwp: boolean;
  workday_pattern: WorkdayPattern;
  is_final_tax_period: boolean;
  cost_category: "DIRECT_LABOR" | "OPERATIONAL_EXPENSE";
  basic_salary: number;
  present_days: number;
  working_days: number;
  unpaid_leave_days: number;
  paid_leave_days: number;
  absent_days: number;
  absence_deduction: number;
  overtime_minutes: number;
  overtime_hours: number;
  overtime_pay: number;
  planned_ot_minutes: number;
  confirmed_owo_minutes: number;
  observed_attendance_minutes: number;
  verified_payable_minutes: number;
  overtime_sources: Array<{
    source_type: "OWO_EXECUTION" | "ATTENDANCE" | "LEGACY_SCHEDULE";
    source_id: string | null;
    project_id: string | null;
    wot_id: string | null;
    work_date: string;
    minutes: number;
    day_classification: DayClassification;
    pay_amount: number;
  }>;
  meal_facility_days: number;
  meal_compliance_alert: boolean;
  travel_days: number;
  travel_allowance: number;
  reimbursement_amount: number;
  position_allowance: number;
  kpi_bonus: number;
  bpjs_deduction: number;
  bpjs_kes_employee: number;
  bpjs_kes_employer: number;
  bpjs_tk_employee: number;
  bpjs_tk_employer: number;
  pph21_deduction: number;
  pph21_rate: number;
  pph21_category: string | null;
  other_deductions: number;
  gross_pay: number;
  total_deductions: number;
  net_pay: number;
  ruleset_errors: string[];
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function classifyDayFromDate(
  dateStr: string,
  weeklyRestDay = 0,
  shortDayOfWeek = 6,
  workdayPattern: WorkdayPattern = "FIVE_DAY",
): DayClassification {
  const dt = new Date(`${dateStr}T12:00:00+07:00`);
  const dow = Number.isNaN(dt.getTime()) ? 1 : dt.getDay();
  if (dow === weeklyRestDay) return "WEEKLY_REST";
  if (workdayPattern === "FIVE_DAY" && dow === 6) return "WEEKLY_REST";
  if (workdayPattern === "SIX_DAY" && dow === shortDayOfWeek) return "SHORT_DAY_HOLIDAY";
  return "REGULAR_WORKDAY";
}

export function preparePayrollPeriodData(
  database: Database.Database,
  params: { month?: number; year?: number },
) {
  const now = new Date();
  const pMonth = Number(params.month) || now.getMonth() + 1;
  const pYear = Number(params.year) || now.getFullYear();
  const periodName = `${MONTH_NAMES[pMonth - 1] || pMonth} ${pYear}`;
  const monthPrefix = `${pYear}-${String(pMonth).padStart(2, "0")}`;
  const periodKey = resolvePeriodKey(pMonth, pYear, periodName);
  const policyVersion = ensureActivePayPolicyVersion(database);

  const rulesetErrors: string[] = [];

  const employees = database
    .prepare(
      `SELECT id, username, name, role, level, ptkp_status,
              workday_pattern, short_day_of_week, weekly_rest_day,
              pph21_has_npwp, resign_date
       FROM users
       WHERE status = 'APPROVED' OR status IS NULL OR status = '' OR status = 'ACTIVE'`,
    )
    .all() as any[];

  // 1. Attendance aggregation (fail-closed if attendance_db query fails)
  const attendanceSummaryMap = new Map<string, { present_count: number; total_work_hours: number }>();
  const observedAttendanceOtByEmp = new Map<string, number>();
  const attendanceOtByEmpDate = new Map<
    string,
    { id: string; employee_username: string; date: string; minutes: number }
  >();

  try {
    const attRows = database
      .prepare(
        `SELECT id, employee_username, date, status, work_hours, work_minutes,
                overtime_hours, overtime_minutes, overtime_status
         FROM attendance_db.hr_attendances
         WHERE date LIKE ?`,
      )
      .all(`${monthPrefix}%`) as any[];

    for (const row of attRows) {
      const empLower = String(row.employee_username || "").trim().toLowerCase();
      if (!empLower) continue;

      const summary = attendanceSummaryMap.get(empLower) || {
        present_count: 0,
        total_work_hours: 0,
      };
      if (row.status === "PRESENT" || !row.status) {
        summary.present_count += 1;
      }
      summary.total_work_hours += Number(row.work_hours || 0);
      attendanceSummaryMap.set(empLower, summary);

      const rawAttOtMins =
        Number(row.overtime_minutes || 0) > 0
          ? Math.round(Number(row.overtime_minutes))
          : Math.round(Number(row.overtime_hours || 0) * 60);
      if (rawAttOtMins > 0) {
        observedAttendanceOtByEmp.set(
          empLower,
          (observedAttendanceOtByEmp.get(empLower) || 0) + rawAttOtMins,
        );
      }

      if (String(row.overtime_status || "").toUpperCase() === "APPROVED") {
        const mins = rawAttOtMins;
        if (mins > 0 && row.date) {
          const key = `${empLower}::${String(row.date).slice(0, 10)}`;
          const prev = attendanceOtByEmpDate.get(key);
          attendanceOtByEmpDate.set(key, {
            id: String(row.id),
            employee_username: empLower,
            date: String(row.date).slice(0, 10),
            minutes: (prev?.minutes || 0) + mins,
          });
        }
      }
    }
  } catch (err: any) {
    rulesetErrors.push(`ATTENDANCE_DB_UNAVAILABLE: ${err?.message || "Failed to read attendance_db"}`);
  }

  // 1b. Planned OT & Worker-Confirmed OWO minutes from overtime_assignments
  const plannedOwoByEmp = new Map<string, number>();
  const confirmedOwoByEmp = new Map<string, number>();
  const owoMealRequiredByEmp = new Map<string, number>();
  try {
    const assignRows = database
      .prepare(
        `SELECT oa.employee_username, oa.planned_minutes, oa.assignment_status,
                oa.meal_facility_required, oo.status as order_status
         FROM overtime_assignments oa
         JOIN overtime_orders oo ON oo.id = oa.order_id
         WHERE oa.shift_date LIKE ?
           AND oo.status NOT IN ('CANCELLED', 'SUPERSEDED')`,
      )
      .all(`${monthPrefix}%`) as any[];
    for (const ar of assignRows) {
      const empLower = String(ar.employee_username || "").trim().toLowerCase();
      if (!empLower) continue;
      const mins = Math.max(0, Math.round(Number(ar.planned_minutes || 0)));
      const aStatus = String(ar.assignment_status || "").toUpperCase();
      if (aStatus !== "CANCELLED") {
        plannedOwoByEmp.set(empLower, (plannedOwoByEmp.get(empLower) || 0) + mins);
      }
      if (aStatus === "ACCEPTED" || aStatus === "CONFIRMED") {
        confirmedOwoByEmp.set(empLower, (confirmedOwoByEmp.get(empLower) || 0) + mins);
        if (Number(ar.meal_facility_required || 0) === 1 || mins >= 240) {
          owoMealRequiredByEmp.set(empLower, (owoMealRequiredByEmp.get(empLower) || 0) + 1);
        }
      }
    }
  } catch {
    // Migration-safe fallback
  }

  // 2. Verified OWO executions (primary authoritative overtime source)
  const owoExecByEmpDate = new Map<
    string,
    Array<{
      id: string;
      project_id: string | null;
      wot_id: string | null;
      shift_date: string;
      minutes: number;
      day_classification: DayClassification;
      workday_pattern: WorkdayPattern;
      meal_facility_provided: number;
    }>
  >();

  try {
    const owoRows = database
      .prepare(
        `SELECT oe.id, oe.employee_username, oe.project_id, oe.wot_id, oe.shift_date,
                oe.verified_payable_minutes, oe.meal_facility_provided,
                COALESCE(oa.day_classification, 'REGULAR_WORKDAY') as day_classification,
                COALESCE(oa.workday_pattern, 'FIVE_DAY') as workday_pattern
         FROM overtime_executions oe
         LEFT JOIN overtime_assignments oa ON oa.id = oe.assignment_id
         WHERE oe.status = 'VERIFIED_PAYABLE'
           AND oe.shift_date LIKE ?`,
      )
      .all(`${monthPrefix}%`) as any[];

    for (const row of owoRows) {
      const empLower = String(row.employee_username || "").trim().toLowerCase();
      const dateStr = String(row.shift_date || "").slice(0, 10);
      const mins = Math.max(0, Math.round(Number(row.verified_payable_minutes || 0)));
      if (!empLower || !dateStr || mins <= 0) continue;
      const key = `${empLower}::${dateStr}`;
      const list = owoExecByEmpDate.get(key) || [];
      list.push({
        id: String(row.id),
        project_id: row.project_id || null,
        wot_id: row.wot_id || null,
        shift_date: dateStr,
        minutes: mins,
        day_classification: (row.day_classification || "REGULAR_WORKDAY") as DayClassification,
        workday_pattern: row.workday_pattern === "SIX_DAY" ? "SIX_DAY" : "FIVE_DAY",
        meal_facility_provided: Number(row.meal_facility_provided || 0),
      });
      owoExecByEmpDate.set(key, list);
    }
  } catch {
    // Migration-safe fallback if overtime_executions not yet populated
  }

  // 3. Legacy approved project_overtime_schedules (only used when (emp, date) has neither OWO nor Attendance OT)
  const legacySchedByEmpDate = new Map<
    string,
    { id: string; project_id: string | null; date: string; minutes: number }
  >();
  try {
    const schedRows = database
      .prepare(
        `SELECT pos.id, pos.project_id, pos.date, pos.overtime_hours, pm.user_username
         FROM project_overtime_schedules pos
         JOIN production_manpower pm ON pos.manpower_id = pm.id
         WHERE pos.date LIKE ? AND pos.status = 'APPROVED'`,
      )
      .all(`${monthPrefix}%`) as any[];
    for (const row of schedRows) {
      const empLower = String(row.user_username || "").trim().toLowerCase();
      const dateStr = String(row.date || "").slice(0, 10);
      const mins = Math.max(0, Math.round(Number(row.overtime_hours || 0) * 60));
      if (!empLower || !dateStr || mins <= 0) continue;
      const key = `${empLower}::${dateStr}`;
      const prev = legacySchedByEmpDate.get(key);
      legacySchedByEmpDate.set(key, {
        id: String(row.id),
        project_id: row.project_id || null,
        date: dateStr,
        minutes: (prev?.minutes || 0) + mins,
      });
    }
  } catch {
    // Ignore if table empty
  }

  // 4. Leaves & Salary/KPI masters
  const approvedLeaves = database
    .prepare(
      `SELECT employee_username, leave_type, start_date, end_date
       FROM hr_leaves
       WHERE status = 'APPROVED' AND start_date LIKE ?`,
    )
    .all(`${pYear}-%`) as any[];

  const leaveStatsMap = new Map<
    string,
    { unpaidDaysInMonth: number; paidLeaveDaysInMonth: number; annualPaidDaysYtd: number }
  >();
  for (const lv of approvedLeaves) {
    const uKey = String(lv.employee_username || "").toLowerCase();
    const cur = leaveStatsMap.get(uKey) || {
      unpaidDaysInMonth: 0,
      paidLeaveDaysInMonth: 0,
      annualPaidDaysYtd: 0,
    };
    const s = new Date(lv.start_date);
    const e = new Date(lv.end_date);
    const diffDays = Math.max(
      1,
      Math.ceil(Math.abs(e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1,
    );
    const isTargetMonth = String(lv.start_date || "").startsWith(monthPrefix);
    if (lv.leave_type === "Unpaid Leave") {
      if (isTargetMonth) cur.unpaidDaysInMonth += diffDays;
    } else {
      if (isTargetMonth) cur.paidLeaveDaysInMonth += diffDays;
      if (lv.leave_type === "Annual Paid Leave") cur.annualPaidDaysYtd += diffDays;
    }
    leaveStatsMap.set(uKey, cur);
  }

  const allProductionStaff = database.prepare("SELECT user_username FROM production_manpower").all() as any[];
  const productionStaffSet = new Set(
    allProductionStaff.map((p) => String(p.user_username || "").toLowerCase()),
  );

  const allKpis = database
    .prepare(
      "SELECT employee_username, MAX(overall_score) as max_score FROM hr_kpis GROUP BY LOWER(employee_username)",
    )
    .all() as any[];
  const kpiMap = new Map(
    allKpis.map((k) => [String(k.employee_username || "").toLowerCase(), Number(k.max_score || 0)]),
  );

  const allSalaries = database.prepare("SELECT * FROM hr_salaries").all() as any[];
  const salaryMap = new Map(
    allSalaries.map((s) => [String(s.employee_username || "").toLowerCase(), s]),
  );

  // 5. Prior months YTD PRQ/payslip aggregation for PMK 168/2023 December/resignation annualization
  const ytdPriorMap = new Map<
    string,
    { grossYtd: number; bpjsRetYtd: number; pph21PaidYtd: number; monthsCount: number }
  >();
  if (pMonth > 1) {
    try {
      const priorPrqs = database
        .prepare(
          `SELECT period_month, details_json
           FROM payroll_requisitions
           WHERE period_year = ? AND period_month < ? AND status = 'CONVERTED'`,
        )
        .all(pYear, pMonth) as any[];

      for (const pPrq of priorPrqs) {
        let pDetails: any[] = [];
        try {
          pDetails = JSON.parse(pPrq.details_json || "[]");
        } catch {
          pDetails = [];
        }
        for (const item of pDetails) {
          const uKey = String(item.username || item.employee_username || "").toLowerCase();
          if (!uKey) continue;
          const acc = ytdPriorMap.get(uKey) || {
            grossYtd: 0,
            bpjsRetYtd: 0,
            pph21PaidYtd: 0,
            monthsCount: 0,
          };
          acc.grossYtd += Number(item.gross_pay || 0);
          acc.bpjsRetYtd += Number(item.bpjs_tk_employee || 0);
          acc.pph21PaidYtd += Number(item.pph21_deduction || 0);
          acc.monthsCount += 1;
          ytdPriorMap.set(uKey, acc);
        }
      }
    } catch {
      // ignore if empty
    }
  }

  const details: PreparedPayrollEmployeeLine[] = employees.map((emp) => {
    const empLower = String(emp.username || "").toLowerCase();
    const customSalary = salaryMap.get(empLower);

    const baseSalary =
      customSalary?.basic_salary !== undefined && customSalary?.basic_salary !== null
        ? Number(customSalary.basic_salary)
        : 0;
    const positionAllowance =
      customSalary?.allowances !== undefined && customSalary?.allowances !== null
        ? Number(customSalary.allowances)
        : 0;
    const otherDeductions = Number(customSalary?.deductions || 0);

    const workdayPattern: WorkdayPattern =
      emp.workday_pattern === "SIX_DAY" ? "SIX_DAY" : "FIVE_DAY";
    const expectedDays = workdayPattern === "SIX_DAY" ? 26 : 22;

    const attData = attendanceSummaryMap.get(empLower);
    const lvStats = leaveStatsMap.get(empLower) || {
      unpaidDaysInMonth: 0,
      paidLeaveDaysInMonth: 0,
      annualPaidDaysYtd: 0,
    };

    const excessAnnualDays = Math.max(0, lvStats.annualPaidDaysYtd - 12);
    const deductibleLeaveDays = lvStats.unpaidDaysInMonth + excessAnnualDays;

    const rawPresent =
      attData?.present_count !== undefined && attData.present_count > 0
        ? Number(attData.present_count)
        : Math.max(0, expectedDays - deductibleLeaveDays);
    const presentDays = Math.max(0, Math.min(expectedDays, rawPresent));

    // Deduplicated per (empLower, date) overtime assembly: OWO_EXECUTION > ATTENDANCE > LEGACY_SCHEDULE
    const seenDates = new Set<string>();
    const overtimeSources: PreparedPayrollEmployeeLine["overtime_sources"] = [];
    const monthlyWageBase = baseSalary + positionAllowance;
    let mealFacilityDays = 0;

    for (const [key, list] of owoExecByEmpDate.entries()) {
      if (!key.startsWith(`${empLower}::`)) continue;
      for (const item of list) {
        seenDates.add(item.shift_date);
        const calcOt = calculatePP35OvertimeFromMinutes({
          monthlyWageBase,
          overtimeMinutes: item.minutes,
          dayClassification: item.day_classification,
          workdayPattern: item.workday_pattern,
        });
        if (calcOt.mealFacilityRequired) mealFacilityDays += 1;
        overtimeSources.push({
          source_type: "OWO_EXECUTION",
          source_id: item.id,
          project_id: item.project_id,
          wot_id: item.wot_id,
          work_date: item.shift_date,
          minutes: item.minutes,
          day_classification: item.day_classification,
          pay_amount: calcOt.totalPay,
        });
      }
    }

    for (const [key, attOt] of attendanceOtByEmpDate.entries()) {
      if (!key.startsWith(`${empLower}::`)) continue;
      if (seenDates.has(attOt.date)) continue;
      seenDates.add(attOt.date);
      const dayClass = classifyDayFromDate(
        attOt.date,
        Number(emp.weekly_rest_day ?? 0),
        Number(emp.short_day_of_week ?? 6),
        workdayPattern,
      );
      const calcOt = calculatePP35OvertimeFromMinutes({
        monthlyWageBase,
        overtimeMinutes: attOt.minutes,
        dayClassification: dayClass,
        workdayPattern,
      });
      if (calcOt.mealFacilityRequired) mealFacilityDays += 1;
      overtimeSources.push({
        source_type: "ATTENDANCE",
        source_id: attOt.id,
        project_id: null,
        wot_id: null,
        work_date: attOt.date,
        minutes: attOt.minutes,
        day_classification: dayClass,
        pay_amount: calcOt.totalPay,
      });
    }

    for (const [key, legOt] of legacySchedByEmpDate.entries()) {
      if (!key.startsWith(`${empLower}::`)) continue;
      if (seenDates.has(legOt.date)) continue;
      seenDates.add(legOt.date);
      const dayClass = classifyDayFromDate(
        legOt.date,
        Number(emp.weekly_rest_day ?? 0),
        Number(emp.short_day_of_week ?? 6),
        workdayPattern,
      );
      const calcOt = calculatePP35OvertimeFromMinutes({
        monthlyWageBase,
        overtimeMinutes: legOt.minutes,
        dayClassification: dayClass,
        workdayPattern,
      });
      if (calcOt.mealFacilityRequired) mealFacilityDays += 1;
      overtimeSources.push({
        source_type: "LEGACY_SCHEDULE",
        source_id: legOt.id,
        project_id: legOt.project_id,
        wot_id: null,
        work_date: legOt.date,
        minutes: legOt.minutes,
        day_classification: dayClass,
        pay_amount: calcOt.totalPay,
      });
    }

    const totalOtMinutes = overtimeSources.reduce((s, x) => s + x.minutes, 0);
    const totalOtPayOverride = overtimeSources.reduce((s, x) => s + x.pay_amount, 0);

    const isProduction =
      emp.role === "PRODUCTION" ||
      emp.role === "OPERATOR" ||
      productionStaffSet.has(empLower);
    const rawPtkp = emp.ptkp_status || customSalary?.ptkp_status || null;
    const isFinalTaxPeriod =
      pMonth === 12 ||
      (emp.resign_date && String(emp.resign_date).startsWith(monthPrefix));

    const ytdPrior = ytdPriorMap.get(empLower) || {
      grossYtd: 0,
      bpjsRetYtd: 0,
      pph21PaidYtd: 0,
      monthsCount: 0,
    };

    const strictForEmployee = baseSalary > 0 || positionAllowance > 0 || totalOtMinutes > 0 || Boolean(rawPtkp);

    const calc = calculateEmployeePayroll({
      username: emp.username,
      name: emp.name || emp.username,
      role: emp.role || "STAFF",
      level: emp.level || "STAFF",
      basicSalary: baseSalary,
      positionAllowance,
      kpiScore: kpiMap.get(empLower) || 0,
      presentDays,
      expectedDays,
      overtimeMinutes: totalOtMinutes,
      overtimePayOverride: totalOtPayOverride,
      otherDeductions,
      costCategory: isProduction ? "DIRECT_LABOR" : undefined,
      ptkpStatus: rawPtkp,
      strictTaxRules: strictForEmployee,
      hasNpwp: emp.pph21_has_npwp !== 0,
      workdayPattern,
      isFinalTaxPeriod: Boolean(isFinalTaxPeriod),
      monthsWorkedInYear: Math.max(1, ytdPrior.monthsCount + 1),
      grossYtdPriorMonths: ytdPrior.grossYtd,
      bpjsEmpRetirementYtdPrior: ytdPrior.bpjsRetYtd,
      pph21TerPaidPriorMonths: ytdPrior.pph21PaidYtd,
    });

    for (const err of calc.rulesetErrors) {
      rulesetErrors.push(err);
    }

    return {
      employee_username: emp.username,
      employee_name: emp.name || emp.username,
      department: emp.role || "Staff",
      position: emp.level || "Employee",
      username: emp.username,
      name: emp.name || emp.username,
      role: emp.role,
      level: emp.level,
      ptkp_status: normalizePTKPStatus(rawPtkp),
      has_npwp: emp.pph21_has_npwp !== 0,
      workday_pattern: workdayPattern,
      is_final_tax_period: Boolean(isFinalTaxPeriod),
      cost_category: isProduction ? "DIRECT_LABOR" : calc.costCategory,
      basic_salary: calc.basicSalary,
      present_days: presentDays,
      working_days: expectedDays,
      unpaid_leave_days: deductibleLeaveDays,
      paid_leave_days: lvStats.paidLeaveDaysInMonth,
      absent_days: Math.max(0, expectedDays - presentDays),
      absence_deduction: calc.absenceDeduction,
      overtime_minutes: calc.overtimeMinutes,
      overtime_hours: calc.overtimeHours,
      overtime_pay: calc.overtimePay,
      planned_ot_minutes: plannedOwoByEmp.get(empLower) || 0,
      confirmed_owo_minutes: confirmedOwoByEmp.get(empLower) || 0,
      observed_attendance_minutes: observedAttendanceOtByEmp.get(empLower) || 0,
      verified_payable_minutes: calc.overtimeMinutes,
      overtime_sources: overtimeSources,
      meal_facility_days: Math.max(mealFacilityDays, owoMealRequiredByEmp.get(empLower) || 0),
      meal_compliance_alert:
        mealFacilityDays > 0 || (owoMealRequiredByEmp.get(empLower) || 0) > 0,
      travel_days: 0,
      travel_allowance: calc.travelAllowance,
      reimbursement_amount: calc.reimbursementAmount,
      position_allowance: calc.positionAllowance,
      kpi_bonus: calc.kpiBonus,
      bpjs_deduction: calc.totalBPJSEmployeeDeduction,
      bpjs_kes_employee: calc.bpjsKesehatanEmployee,
      bpjs_kes_employer: calc.bpjsKesehatanEmployer,
      bpjs_tk_employee: calc.bpjsTKTotalEmployee,
      bpjs_tk_employer: calc.bpjsTKTotalEmployer,
      pph21_deduction: calc.pph21Deduction,
      pph21_rate: calc.pph21Rate,
      pph21_category: calc.pph21Category,
      other_deductions: calc.otherDeductions,
      gross_pay: calc.grossPay,
      total_deductions: calc.totalDeductions,
      net_pay: calc.netPay,
      ruleset_errors: calc.rulesetErrors,
    };
  });

  const windowStatus = evaluateClosingWindow();
  return {
    period_key: periodKey,
    period_month: pMonth,
    period_year: pYear,
    period_name: periodName,
    policy_version_id: policyVersion.id,
    policy_version_code: policyVersion.version_code,
    is_final_tax_period: pMonth === 12,
    payroll_run_status: rulesetErrors.length > 0 ? "RULESET_INCOMPLETE" : "VERIFIED",
    ruleset_errors: rulesetErrors,
    window_status: windowStatus,
    details,
  };
}

export function sanitizeAndComputePrqLines(
  database: Database.Database,
  params: { month: number; year: number; rawDetails: any[]; enforceStrict?: boolean },
) {
  const prepared = preparePayrollPeriodData(database, {
    month: params.month,
    year: params.year,
  });
  const preparedMap = new Map(
    prepared.details.map((d) => [String(d.username || "").toLowerCase(), d]),
  );

  const userRows = database
    .prepare(
      `SELECT username, name, role, level, ptkp_status, workday_pattern, pph21_has_npwp, resign_date
       FROM users`,
    )
    .all() as any[];
  const userMap = new Map(
    userRows.map((u) => [String(u.username || "").toLowerCase(), u]),
  );

  const allErrors: string[] = [];
  let totalGross = 0;
  let totalDeductions = 0;
  let totalNet = 0;
  let totalDirectLabor = 0;
  let totalOpex = 0;

  const sanitizedDetails = (params.rawDetails || []).map((d: any) => {
    const uname = String(d.username || d.employee_username || "").trim();
    const uLower = uname.toLowerCase();
    const basePrep = preparedMap.get(uLower);
    const uRec = userMap.get(uLower);

    const basicSalary = Number(d.basic_salary ?? basePrep?.basic_salary ?? 0);
    const positionAllowance = Number(d.position_allowance ?? basePrep?.position_allowance ?? 0);
    const travelDays = Number(d.travel_days ?? basePrep?.travel_days ?? 0);
    const reimbursementAmount = Number(d.reimbursement_amount ?? basePrep?.reimbursement_amount ?? 0);
    const otherDeductions = Number(d.other_deductions ?? basePrep?.other_deductions ?? 0);
    const expectedDays = Number(d.working_days ?? basePrep?.working_days ?? 22);
    const presentDays = Number(d.present_days ?? basePrep?.present_days ?? expectedDays);

    const otMins =
      d.overtime_minutes !== undefined
        ? Math.max(0, Math.round(Number(d.overtime_minutes) || 0))
        : d.overtime_hours !== undefined
          ? Math.max(0, Math.round((Number(d.overtime_hours) || 0) * 60))
          : (basePrep?.overtime_minutes ?? 0);

    const rawPtkp = d.ptkp_status ?? uRec?.ptkp_status ?? basePrep?.ptkp_status ?? null;
    const workdayPattern: WorkdayPattern =
      (d.workday_pattern || uRec?.workday_pattern || basePrep?.workday_pattern) === "SIX_DAY"
        ? "SIX_DAY"
        : "FIVE_DAY";
    const isFinalTaxPeriod =
      params.month === 12 ||
      Boolean(d.is_final_tax_period ?? basePrep?.is_final_tax_period);

    const strictForEmp =
      Boolean(params.enforceStrict) &&
      (basicSalary > 0 || positionAllowance > 0 || otMins > 0 || Boolean(rawPtkp));

    const calc = calculateEmployeePayroll({
      username: uname,
      name: d.employee_name || d.name || uRec?.name || uname,
      role: d.role || d.department || uRec?.role || "STAFF",
      level: d.level || d.position || uRec?.level || "STAFF",
      basicSalary,
      positionAllowance,
      kpiScore: d.kpi_score !== undefined ? Number(d.kpi_score) : undefined,
      presentDays,
      expectedDays,
      overtimeMinutes: otMins,
      overtimePayOverride:
        d.overtime_pay !== undefined
          ? Number(d.overtime_pay)
          : basePrep && otMins === basePrep.overtime_minutes
            ? basePrep.overtime_pay
            : undefined,
      travelDays,
      reimbursementAmount,
      otherDeductions,
      costCategory:
        d.cost_category === "DIRECT_LABOR" ||
        d.role === "PRODUCTION" ||
        d.role === "OPERATOR" ||
        basePrep?.cost_category === "DIRECT_LABOR"
          ? "DIRECT_LABOR"
          : "OPERATIONAL_EXPENSE",
      ptkpStatus: rawPtkp,
      strictTaxRules: strictForEmp,
      hasNpwp: uRec?.pph21_has_npwp !== 0,
      workdayPattern,
      isFinalTaxPeriod,
    });

    // Preserve explicit KPI bonus if client passed a computed kpi_bonus while kpi_score wasn't sent
    const finalKpiBonus =
      d.kpi_bonus !== undefined && d.kpi_score === undefined
        ? Math.max(0, Number(d.kpi_bonus))
        : calc.kpiBonus;
    const adjustedGross =
      calc.basicSalary +
      calc.positionAllowance +
      finalKpiBonus +
      calc.overtimePay +
      calc.travelAllowance +
      calc.reimbursementAmount;
    const adjustedNet = Math.max(0, adjustedGross - calc.totalDeductions);

    for (const err of calc.rulesetErrors) {
      allErrors.push(err);
    }

    totalGross += adjustedGross;
    totalDeductions += calc.totalDeductions;
    totalNet += adjustedNet;

    const isDirectLabor = calc.costCategory === "DIRECT_LABOR";
    if (isDirectLabor) {
      totalDirectLabor += adjustedGross;
    } else {
      totalOpex += adjustedGross;
    }

    return {
      ...d,
      employee_username: uname,
      username: uname,
      employee_name: calc.name,
      name: calc.name,
      ptkp_status: normalizePTKPStatus(rawPtkp),
      workday_pattern: workdayPattern,
      is_final_tax_period: isFinalTaxPeriod,
      cost_category: calc.costCategory,
      basic_salary: calc.basicSalary,
      position_allowance: calc.positionAllowance,
      kpi_bonus: finalKpiBonus,
      overtime_minutes: calc.overtimeMinutes,
      overtime_hours: calc.overtimeHours,
      overtime_pay: calc.overtimePay,
      planned_ot_minutes: d.planned_ot_minutes ?? basePrep?.planned_ot_minutes ?? 0,
      confirmed_owo_minutes: d.confirmed_owo_minutes ?? basePrep?.confirmed_owo_minutes ?? 0,
      observed_attendance_minutes:
        d.observed_attendance_minutes ?? basePrep?.observed_attendance_minutes ?? 0,
      verified_payable_minutes: d.verified_payable_minutes ?? calc.overtimeMinutes,
      overtime_sources: basePrep?.overtime_sources || [],
      meal_facility_days: d.meal_facility_days ?? basePrep?.meal_facility_days ?? 0,
      meal_compliance_alert:
        Boolean(d.meal_compliance_alert ?? basePrep?.meal_compliance_alert) ||
        Number(d.meal_facility_days ?? basePrep?.meal_facility_days ?? 0) > 0,
      travel_allowance: calc.travelAllowance,
      reimbursement_amount: calc.reimbursementAmount,
      absence_deduction: calc.absenceDeduction,
      bpjs_deduction: calc.totalBPJSEmployeeDeduction,
      bpjs_kes_employee: calc.bpjsKesehatanEmployee,
      bpjs_kes_employer: calc.bpjsKesehatanEmployer,
      bpjs_tk_employee: calc.bpjsTKTotalEmployee,
      bpjs_tk_employer: calc.bpjsTKTotalEmployer,
      pph21_deduction: calc.pph21Deduction,
      pph21_rate: calc.pph21Rate,
      pph21_category: calc.pph21Category,
      other_deductions: calc.otherDeductions,
      gross_pay: adjustedGross,
      total_deductions: calc.totalDeductions,
      net_pay: adjustedNet,
      ruleset_errors: calc.rulesetErrors,
    };
  });

  return {
    policy_version_id: prepared.policy_version_id,
    sanitizedDetails,
    totalGross,
    totalDeductions,
    totalNet,
    totalDirectLabor,
    totalOpex,
    rulesetErrors: allErrors,
  };
}

export function createVersionedPayrollRunFromOrder(
  database: Database.Database,
  params: {
    payrollId: string;
    periodKey: string;
    periodMonth: number;
    periodYear: number;
    periodName: string;
    details: any[];
    actor: string;
    initialBankStatus?: "PENDING" | "SETTLED" | "FAILED";
  },
) {
  const policy = ensureActivePayPolicyVersion(database);
  const runId = `PRUN-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const runNumber = `PRUN/${params.periodYear}/${String(params.periodMonth).padStart(2, "0")}/${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

  const totalGross = params.details.reduce((s, d) => s + Number(d.gross_pay || 0), 0);
  const totalOvertime = params.details.reduce((s, d) => s + Number(d.overtime_pay || 0), 0);
  const totalTax = params.details.reduce((s, d) => s + Number(d.pph21_deduction || 0), 0);
  const totalBpjsEmp = params.details.reduce((s, d) => s + Number(d.bpjs_deduction || 0), 0);
  const totalBpjsCompany = params.details.reduce(
    (s, d) => s + Number(d.bpjs_kes_employer || 0) + Number(d.bpjs_tk_employer || 0),
    0,
  );
  const totalNet = params.details.reduce((s, d) => s + Number(d.net_pay || 0), 0);
  const bankStatus = params.initialBankStatus || "PENDING";
  const isBankPaid = bankStatus === "SETTLED" ? 1 : 0;

  database
    .prepare(
      `INSERT INTO payroll_runs (
        id, run_number, period_key, period_month, period_year, is_final_tax_period,
        policy_version_id, status, total_gross, total_overtime, total_tax,
        total_bpjs_emp, total_bpjs_company, total_net, ruleset_errors_json,
        calculated_by, approved_by, approved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?, ?, ?, ?, '[]', ?, ?, CURRENT_TIMESTAMP)`,
    )
    .run(
      runId,
      runNumber,
      params.periodKey,
      params.periodMonth,
      params.periodYear,
      params.periodMonth === 12 ? 1 : 0,
      policy.id,
      totalGross,
      totalOvertime,
      totalTax,
      totalBpjsEmp,
      totalBpjsCompany,
      totalNet,
      params.actor,
      params.actor,
    );

  const insertLineStmt = database.prepare(
    `INSERT INTO payroll_earning_lines (
      id, payroll_run_id, employee_username, employee_id, component_code, component_name,
      source_type, source_id, work_date, minutes, multiplier, amount,
      is_bank_paid, bank_transfer_status, supersedes_line_id
    ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  );

  const insertAllocStmt = database.prepare(
    `INSERT INTO labor_cost_allocations (
      id, payroll_run_id, earning_line_id, project_id, wot_id, employee_username,
      work_date, minutes, allocated_amount, allocation_kind, journal_entry_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTUAL_POSTED', ?)`,
  );

  for (const d of params.details) {
    const uname = String(d.username || d.employee_username || "").trim();
    if (!uname) continue;

    if (Number(d.basic_salary || 0) > 0) {
      const lineId = `PEL-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      insertLineStmt.run(
        lineId,
        runId,
        uname,
        "BASIC_SALARY",
        "Basic Salary",
        "SALARY",
        params.payrollId,
        `${params.periodKey}-01`,
        0,
        1,
        Number(d.basic_salary),
        isBankPaid,
        bankStatus,
      );
    }

    const allowanceTotal =
      Number(d.position_allowance || 0) +
      Number(d.kpi_bonus || 0) +
      Number(d.travel_allowance || 0);
    if (allowanceTotal > 0) {
      const lineId = `PEL-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      insertLineStmt.run(
        lineId,
        runId,
        uname,
        "ALLOWANCE",
        "Position, KPI & Travel Allowances",
        "SALARY",
        params.payrollId,
        `${params.periodKey}-01`,
        0,
        1,
        allowanceTotal,
        isBankPaid,
        bankStatus,
      );
    }

    const otSources: any[] = Array.isArray(d.overtime_sources) ? d.overtime_sources : [];
    if (otSources.length > 0) {
      for (const src of otSources) {
        if (Number(src.pay_amount || 0) <= 0) continue;
        const lineId = `PEL-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
        insertLineStmt.run(
          lineId,
          runId,
          uname,
          "OVERTIME_VERIFIED",
          `Verified Overtime (${src.source_type})`,
          "OVERTIME_VERIFIED",
          src.source_id || params.payrollId,
          src.work_date || `${params.periodKey}-01`,
          Number(src.minutes || 0),
          1,
          Number(src.pay_amount || 0),
          isBankPaid,
          bankStatus,
        );

        if (src.project_id) {
          const allocId = `LCA-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
          insertAllocStmt.run(
            allocId,
            runId,
            lineId,
            src.project_id,
            src.wot_id || null,
            uname,
            src.work_date || `${params.periodKey}-01`,
            Number(src.minutes || 0),
            Number(src.pay_amount || 0),
            null,
          );
        }
      }
    } else if (Number(d.overtime_pay || 0) > 0) {
      const lineId = `PEL-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      insertLineStmt.run(
        lineId,
        runId,
        uname,
        "OVERTIME_VERIFIED",
        "Verified Overtime Pay",
        "OVERTIME_VERIFIED",
        params.payrollId,
        `${params.periodKey}-01`,
        Number(d.overtime_minutes || Math.round(Number(d.overtime_hours || 0) * 60)),
        1,
        Number(d.overtime_pay),
        isBankPaid,
        bankStatus,
      );
    }

    if (Number(d.reimbursement_amount || 0) > 0) {
      const lineId = `PEL-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      insertLineStmt.run(
        lineId,
        runId,
        uname,
        "REIMBURSEMENT",
        "Reimbursement",
        "REIMBURSEMENT",
        params.payrollId,
        `${params.periodKey}-01`,
        0,
        1,
        Number(d.reimbursement_amount),
        isBankPaid,
        bankStatus,
      );
    }

    if (Number(d.bpjs_deduction || 0) > 0) {
      const lineId = `PEL-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      insertLineStmt.run(
        lineId,
        runId,
        uname,
        "BPJS_EMP",
        "BPJS Employee Deduction",
        "BPJS",
        params.payrollId,
        `${params.periodKey}-01`,
        0,
        1,
        -Number(d.bpjs_deduction),
        isBankPaid,
        bankStatus,
      );
    }

    if (Number(d.pph21_deduction || 0) !== 0) {
      const lineId = `PEL-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      insertLineStmt.run(
        lineId,
        runId,
        uname,
        "PPH21",
        Number(d.pph21_deduction) < 0 ? "PPh 21 Over-Withholding Refund" : "PPh 21 Tax Deduction",
        "TAX",
        params.payrollId,
        `${params.periodKey}-01`,
        0,
        1,
        -Number(d.pph21_deduction),
        isBankPaid,
        bankStatus,
      );
    }

    const otherAbsDed = Number(d.absence_deduction || 0) + Number(d.other_deductions || 0);
    if (otherAbsDed > 0) {
      const lineId = `PEL-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      insertLineStmt.run(
        lineId,
        runId,
        uname,
        "OTHER_DED",
        "Absence & Other Deductions",
        "DEDUCTION",
        params.payrollId,
        `${params.periodKey}-01`,
        0,
        1,
        -otherAbsDed,
        isBankPaid,
        bankStatus,
      );
    }
  }

  return { runId, runNumber, policyVersionId: policy.id };
}

export function disbursePayrollWithSettlement(
  database: Database.Database,
  params: {
    payrollId: string;
    actor: string;
    failedUsernames?: string[];
    nowIso?: string;
  },
) {
  const payroll = database
    .prepare("SELECT * FROM finance_payroll WHERE id = ?")
    .get(params.payrollId) as any;
  if (!payroll) {
    throw new PayrollRunError("PAYROLL_NOT_FOUND", "Payroll not found", 404);
  }
  if (payroll.status === "PAID") {
    throw new PayrollRunError("ALREADY_PAID", "Payroll has already been disbursed (PAID).", 400);
  }

  const nowIso = params.nowIso || new Date().toISOString();
  const payrollPeriodKey =
    payroll.period_key || resolvePeriodKey(payroll.period_month, payroll.period_year, payroll.period_name);

  let details: any[] = [];
  try {
    details = JSON.parse(payroll.details_json || "[]");
  } catch {
    details = [];
  }

  const failedSet = new Set(
    (params.failedUsernames || []).map((u) => String(u || "").trim().toLowerCase()).filter(Boolean),
  );

  // Locate linked payroll_run or materialize one if missing
  let payrollRun = database
    .prepare(
      `SELECT pr.* FROM payroll_runs pr
       JOIN hr_payslips hp ON hp.payroll_run_id = pr.id
       WHERE hp.period_key = ?
       ORDER BY pr.created_at DESC LIMIT 1`,
    )
    .get(payrollPeriodKey) as any;

  if (!payrollRun) {
    payrollRun = database
      .prepare(
        `SELECT * FROM payroll_runs
         WHERE period_key = ? AND id NOT LIKE 'PRUN-ADJ-%'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(payrollPeriodKey) as any;
  }

  if (!payrollRun) {
    const created = createVersionedPayrollRunFromOrder(database, {
      payrollId: payroll.id,
      periodKey: payrollPeriodKey,
      periodMonth: Number(payroll.period_month || 1),
      periodYear: Number(payroll.period_year || new Date().getFullYear()),
      periodName: payroll.period_name || payrollPeriodKey,
      details,
      actor: params.actor,
      initialBankStatus: "PENDING",
    });
    payrollRun = database
      .prepare("SELECT * FROM payroll_runs WHERE id = ?")
      .get(created.runId) as any;
  }

  const settledDetails = details.filter(
    (d) => !failedSet.has(String(d.username || d.employee_username || "").trim().toLowerCase()),
  );
  const failedDetails = details.filter((d) =>
    failedSet.has(String(d.username || d.employee_username || "").trim().toLowerCase()),
  );

  const hasFailed = failedDetails.length > 0;
  const targetPayrollStatus = hasFailed ? "AUTHORIZED" : "PAID";
  const targetRunStatus = hasFailed ? "PARTIALLY_PAID" : "PAID";

  const upd = database
    .prepare(
      `UPDATE finance_payroll
       SET status = ?,
           paid_at = CASE WHEN ? = 'PAID' THEN CURRENT_TIMESTAMP ELSE paid_at END,
           period_key = ?
       WHERE id = ? AND status != 'PAID'`,
    )
    .run(targetPayrollStatus, targetPayrollStatus, payrollPeriodKey, payroll.id);

  if (upd.changes === 0) {
    throw new PayrollRunError("ALREADY_PAID", "Payroll has already been disbursed (PAID).", 400);
  }

  const markLineSettled = database.prepare(
    `UPDATE payroll_earning_lines
     SET bank_transfer_status = 'SETTLED', is_bank_paid = 1
     WHERE payroll_run_id = ? AND LOWER(employee_username) = LOWER(?)`,
  );
  const markLineFailed = database.prepare(
    `UPDATE payroll_earning_lines
     SET bank_transfer_status = 'FAILED', is_bank_paid = 0
     WHERE payroll_run_id = ? AND LOWER(employee_username) = LOWER(?)`,
  );
  const markSlipPaid = database.prepare(
    `UPDATE hr_payslips
     SET status = 'PAID', period_key = ?, payroll_run_id = COALESCE(payroll_run_id, ?)
     WHERE LOWER(employee_username) = LOWER(?)
       AND (period_key = ? OR LOWER(TRIM(period_month)) = LOWER(TRIM(?)))
       AND supersedes_payslip_id IS NULL`,
  );

  for (const d of settledDetails) {
    const uname = String(d.username || d.employee_username || "").trim();
    markLineSettled.run(payrollRun.id, uname);
    markSlipPaid.run(payrollPeriodKey, payrollRun.id, uname, payrollPeriodKey, payroll.period_name || "");
  }
  for (const d of failedDetails) {
    const uname = String(d.username || d.employee_username || "").trim();
    markLineFailed.run(payrollRun.id, uname);
  }

  database
    .prepare("UPDATE payroll_runs SET status = ? WHERE id = ?")
    .run(targetRunStatus, payrollRun.id);

  // Compute GL & Finance transaction strictly for settled subset
  const settledNet = settledDetails.reduce((s, d) => s + Number(d.net_pay || 0), 0);
  const settledBpjs = settledDetails.reduce((s, d) => s + Number(d.bpjs_deduction || 0), 0);
  const settledPph21 = settledDetails.reduce((s, d) => s + Number(d.pph21_deduction || 0), 0);
  const settledDirectLabor = settledDetails
    .filter((d) => d.cost_category === "DIRECT_LABOR")
    .reduce(
      (s, d) => s + Number(d.net_pay || 0) + Number(d.bpjs_deduction || 0) + Number(d.pph21_deduction || 0),
      0,
    );
  const settledOpex = settledDetails
    .filter((d) => d.cost_category !== "DIRECT_LABOR")
    .reduce(
      (s, d) => s + Number(d.net_pay || 0) + Number(d.bpjs_deduction || 0) + Number(d.pph21_deduction || 0),
      0,
    );

  let txId: string | null = null;
  let journalEntry: any = null;

  if (settledNet > 0 || settledDetails.length > 0) {
    txId = `TX-PRL-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    database
      .prepare(
        "INSERT INTO finance_transactions (id, type, category, reference_id, amount, payment_method, notes, transaction_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        txId,
        "OUT",
        "PAYROLL",
        payroll.id,
        settledNet,
        "BANK TRANSFER",
        hasFailed
          ? `Partial Payroll Disbursement for ${payroll.period_name} (${settledDetails.length}/${details.length} settled, ${failedDetails.length} failed)`
          : `Payroll Disbursement for ${payroll.period_name}`,
        nowIso,
        params.actor,
      );

    journalEntry = postPayrollDisbursementJournal(database, {
      payroll_id: payroll.id,
      voucher_number: payroll.voucher_number || payroll.id,
      period_name: payroll.period_name || payrollPeriodKey,
      entry_date: nowIso,
      total_direct_labor: settledDirectLabor,
      total_opex: settledOpex,
      total_net: settledNet,
      total_bpjs: settledBpjs,
      total_pph21: settledPph21,
      user: params.actor,
    });
  }

  return {
    payroll_id: payroll.id,
    payroll_run_id: payrollRun.id,
    payroll_status: targetPayrollStatus,
    run_status: targetRunStatus,
    period_key: payrollPeriodKey,
    settled_usernames: settledDetails.map((d) => d.username || d.employee_username),
    failed_usernames: failedDetails.map((d) => d.username || d.employee_username),
    settled_net: settledNet,
    tx_id: txId,
    journal_entry_number: journalEntry?.entry_number || null,
  };
}

export function retryFailedPayrollRunDisbursement(
  database: Database.Database,
  params: {
    runId: string;
    actor: string;
    nowIso?: string;
  },
) {
  const run = database
    .prepare("SELECT * FROM payroll_runs WHERE id = ?")
    .get(params.runId) as any;
  if (!run) {
    throw new PayrollRunError("PAYROLL_RUN_NOT_FOUND", "Payroll run not found", 404);
  }

  const failedLines = database
    .prepare(
      `SELECT * FROM payroll_earning_lines
       WHERE payroll_run_id = ? AND bank_transfer_status = 'FAILED' AND is_bank_paid = 0`,
    )
    .all(params.runId) as any[];

  if (failedLines.length === 0) {
    throw new PayrollRunError(
      "NO_FAILED_LINES",
      "No failed bank transfer lines remain to retry for this payroll run.",
      400,
    );
  }

  const nowIso = params.nowIso || new Date().toISOString();
  const retryUserSet = new Set(
    failedLines.map((l) => String(l.employee_username || "").trim().toLowerCase()),
  );

  // Locate matching finance_payroll for authoritative per-employee split if present
  const payrollOrder = database
    .prepare(
      `SELECT * FROM finance_payroll
       WHERE period_key = ? OR (period_month = ? AND period_year = ?)
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(run.period_key, run.period_month, run.period_year) as any;

  let orderDetails: any[] = [];
  if (payrollOrder) {
    try {
      orderDetails = JSON.parse(payrollOrder.details_json || "[]");
    } catch {
      orderDetails = [];
    }
  }

  const retryDetails = orderDetails.filter((d) =>
    retryUserSet.has(String(d.username || d.employee_username || "").trim().toLowerCase()),
  );

  let retryNet = 0;
  let retryBpjs = 0;
  let retryPph21 = 0;
  let retryDirectLabor = 0;
  let retryOpex = 0;

  if (retryDetails.length > 0) {
    for (const d of retryDetails) {
      retryNet += Number(d.net_pay || 0);
      retryBpjs += Number(d.bpjs_deduction || 0);
      retryPph21 += Number(d.pph21_deduction || 0);
      const earned = Number(d.net_pay || 0) + Number(d.bpjs_deduction || 0) + Number(d.pph21_deduction || 0);
      if (d.cost_category === "DIRECT_LABOR") retryDirectLabor += earned;
      else retryOpex += earned;
    }
  } else {
    // Fallback sum directly from failed earning lines
    retryNet = failedLines.reduce((s, l) => s + Number(l.amount || 0), 0);
    retryOpex = retryNet;
  }

  // Mark ONLY the FAILED lines as SETTLED (is_bank_paid = 1); already-SETTLED lines remain untouched!
  database
    .prepare(
      `UPDATE payroll_earning_lines
       SET bank_transfer_status = 'SETTLED', is_bank_paid = 1
       WHERE payroll_run_id = ? AND bank_transfer_status = 'FAILED' AND is_bank_paid = 0`,
    )
    .run(params.runId);

  const markSlipPaid = database.prepare(
    `UPDATE hr_payslips
     SET status = 'PAID', period_key = ?
     WHERE LOWER(employee_username) = LOWER(?)
       AND (payroll_run_id = ? OR period_key = ?)
       AND supersedes_payslip_id IS NULL`,
  );
  for (const uname of retryUserSet) {
    markSlipPaid.run(run.period_key, uname, params.runId, run.period_key);
  }

  const remainingFailed = database
    .prepare(
      `SELECT COUNT(*) as cnt FROM payroll_earning_lines
       WHERE payroll_run_id = ? AND bank_transfer_status IN ('FAILED', 'PENDING') AND is_bank_paid = 0`,
    )
    .get(params.runId) as { cnt: number };

  const allSettled = Number(remainingFailed?.cnt || 0) === 0;
  if (allSettled) {
    database.prepare("UPDATE payroll_runs SET status = 'PAID' WHERE id = ?").run(params.runId);
    if (payrollOrder) {
      database
        .prepare("UPDATE finance_payroll SET status = 'PAID', paid_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(payrollOrder.id);
    }
  }

  const txId = `TX-PRL-RETRY-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  if (retryNet > 0) {
    database
      .prepare(
        "INSERT INTO finance_transactions (id, type, category, reference_id, amount, payment_method, notes, transaction_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        txId,
        "OUT",
        "PAYROLL",
        payrollOrder?.id || run.id,
        retryNet,
        "BANK TRANSFER",
        `Retry Failed Payroll Bank Settlement (${Array.from(retryUserSet).join(", ")}) for ${run.period_key}`,
        nowIso,
        params.actor,
      );

    postPayrollDisbursementJournal(database, {
      payroll_id: payrollOrder?.id || run.id,
      voucher_number: `${payrollOrder?.voucher_number || run.run_number}-RETRY`,
      period_name: `${run.period_key} (Retry Settlement)`,
      entry_date: nowIso,
      total_direct_labor: retryDirectLabor,
      total_opex: retryOpex,
      total_net: retryNet,
      total_bpjs: retryBpjs,
      total_pph21: retryPph21,
      user: params.actor,
    });
  }

  return {
    payroll_run_id: run.id,
    run_status: allSettled ? "PAID" : "PARTIALLY_PAID",
    retried_usernames: Array.from(retryUserSet),
    retried_net: retryNet,
    tx_id: txId,
  };
}

export function createPostPaymentAdjustmentRun(
  database: Database.Database,
  params: {
    originalRunId: string;
    adjustments: Array<{
      employee_username: string;
      component_code?: string;
      component_name: string;
      delta_amount: number;
      supersedes_line_id?: string | null;
      project_id?: string | null;
      wot_id?: string | null;
      work_date?: string | null;
      minutes?: number;
    }>;
    actor: string;
    reason?: string;
  },
) {
  const origRun = database
    .prepare("SELECT * FROM payroll_runs WHERE id = ?")
    .get(params.originalRunId) as any;
  if (!origRun) {
    throw new PayrollRunError("PAYROLL_RUN_NOT_FOUND", "Original payroll run not found", 404);
  }
  if (!Array.isArray(params.adjustments) || params.adjustments.length === 0) {
    throw new PayrollRunError("EMPTY_ADJUSTMENTS", "At least one adjustment line is required", 400);
  }

  const adjRunId = `PRUN-ADJ-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const adjRunNumber = `${origRun.run_number}-ADJ-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const totalDelta = params.adjustments.reduce((s, a) => s + Number(a.delta_amount || 0), 0);

  database
    .prepare(
      `INSERT INTO payroll_runs (
        id, run_number, period_key, period_month, period_year, is_final_tax_period,
        policy_version_id, status, total_gross, total_overtime, total_tax,
        total_bpjs_emp, total_bpjs_company, total_net, ruleset_errors_json,
        calculated_by, approved_by, approved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?, 0, 0, 0, 0, ?, '[]', ?, ?, CURRENT_TIMESTAMP)`,
    )
    .run(
      adjRunId,
      adjRunNumber,
      origRun.period_key,
      origRun.period_month,
      origRun.period_year,
      origRun.is_final_tax_period || 0,
      origRun.policy_version_id,
      totalDelta,
      totalDelta,
      params.actor,
      params.actor,
    );

  const insertLineStmt = database.prepare(
    `INSERT INTO payroll_earning_lines (
      id, payroll_run_id, employee_username, employee_id, component_code, component_name,
      source_type, source_id, work_date, minutes, multiplier, amount,
      is_bank_paid, bank_transfer_status, supersedes_line_id
    ) VALUES (?, ?, ?, NULL, ?, ?, 'ADJUSTMENT', ?, ?, ?, 1, ?, 0, 'PENDING', ?)`,
  );

  const createdLines: any[] = [];
  const perEmployeeDelta = new Map<string, number>();

  for (const adj of params.adjustments) {
    const uname = String(adj.employee_username || "").trim();
    const delta = Number(adj.delta_amount || 0);
    if (!uname || delta === 0) continue;

    // Auto-find a line on origRun to link supersedes_line_id if not explicitly provided
    let refLineId = adj.supersedes_line_id || null;
    if (!refLineId) {
      const existingLine = database
        .prepare(
          `SELECT id FROM payroll_earning_lines
           WHERE payroll_run_id = ? AND LOWER(employee_username) = LOWER(?)
           ORDER BY created_at ASC LIMIT 1`,
        )
        .get(origRun.id, uname) as any;
      refLineId = existingLine?.id || null;
    }

    const lineId = `PEL-ADJ-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    insertLineStmt.run(
      lineId,
      adjRunId,
      uname,
      adj.component_code || "ADJUSTMENT_DELTA",
      adj.component_name || params.reason || "Post-Payment Payroll Adjustment",
      origRun.id,
      adj.work_date || `${origRun.period_key}-01`,
      Number(adj.minutes || 0),
      delta,
      refLineId,
    );
    createdLines.push({ id: lineId, employee_username: uname, amount: delta, supersedes_line_id: refLineId });
    perEmployeeDelta.set(uname, (perEmployeeDelta.get(uname) || 0) + delta);
  }

  // Create NEW delta hr_payslips rows referencing supersedes_payslip_id — NEVER mutating paid original payslip!
  const findOrigSlip = database.prepare(
    `SELECT id, period_month FROM hr_payslips
     WHERE LOWER(employee_username) = LOWER(?)
       AND (payroll_run_id = ? OR period_key = ?)
       AND supersedes_payslip_id IS NULL
     ORDER BY created_at ASC LIMIT 1`,
  );
  const insertDeltaSlip = database.prepare(
    `INSERT INTO hr_payslips (
      id, employee_username, period_month, period_key,
      basic_salary, allowances, deductions, net_salary, status,
      payroll_run_id, policy_version_id, supersedes_payslip_id
    ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, 'PUBLISHED', ?, ?, ?)`,
  );

  const createdPayslips: any[] = [];
  for (const [uname, delta] of perEmployeeDelta.entries()) {
    const origSlip = findOrigSlip.get(uname, origRun.id, origRun.period_key) as any;
    const slipId = `SLIP-ADJ-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const allow = delta > 0 ? delta : 0;
    const ded = delta < 0 ? Math.abs(delta) : 0;
    insertDeltaSlip.run(
      slipId,
      uname,
      origSlip?.period_month || `${origRun.period_key} (ADJ)`,
      origRun.period_key,
      allow,
      ded,
      delta,
      adjRunId,
      origRun.policy_version_id,
      origSlip?.id || null,
    );
    createdPayslips.push({
      id: slipId,
      employee_username: uname,
      net_salary: delta,
      supersedes_payslip_id: origSlip?.id || null,
    });
  }

  return {
    adjustment_run_id: adjRunId,
    adjustment_run_number: adjRunNumber,
    original_run_id: origRun.id,
    total_delta: totalDelta,
    lines: createdLines,
    payslips: createdPayslips,
  };
}
