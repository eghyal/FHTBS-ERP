import crypto from "crypto";
import bcrypt from "bcrypt";
import { getActor, JWT_SECRET } from "../middleware/auth.ts";
import { logAudit } from "../utils/audit.ts";
import { verifyDailyPinForRequest } from "./masterSetupPlanningService.ts";
import {
  dispatchOtpMessage,
  generateNumericOtp,
  hashOtpChallenge,
  maskOtpTarget,
  normalizeShopEmail,
  normalizeShopPhone,
  OTP_EXPIRY_MS,
  OTP_MAX_VERIFY_ATTEMPTS,
  verifyOtpHashConstantTime,
} from "./shopCustomerAuthService.ts";
import {
  evaluateStageTransition,
  getStageSlaHours,
  isFactoryManpowerRole,
  normalizeRecruitmentStatus,
  normalizeScoreToFiveScale,
  normalizeScoreToHundredScale,
} from "../constants/recruitment.ts";

export class RecruitmentError extends Error {
  status: number;
  code: string;
  meta?: Record<string, any>;

  constructor(
    status: number,
    code: string,
    message: string,
    meta?: Record<string, any>,
  ) {
    super(message);
    this.name = "RecruitmentError";
    this.status = status;
    this.code = code;
    this.meta = meta;
  }
}

export function listMasterPositions(db: any) {
  return db
    .prepare(
      `SELECT p.*,
              pm.id as map_id,
              pm.default_department,
              pm.default_grade,
              pm.default_level,
              pm.default_contract_type,
              pm.default_work_schedule,
              pm.salary_band_min,
              pm.salary_band_max,
              pm.default_allowances,
              pm.erp_role_id,
              pm.payroll_component_set
       FROM hr_positions p
       JOIN hr_position_map pm ON pm.position_id = p.id
       WHERE p.is_active = 1
       ORDER BY pm.default_department ASC, p.title ASC`,
    )
    .all();
}

export function upsertMasterPosition(
  db: any,
  payload: any,
  actor: string,
) {
  const title = String(payload?.title || "").trim();
  const code = String(
    payload?.code ||
      `POS-${title.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 12)}`,
  )
    .trim()
    .toUpperCase();
  if (!title) {
    throw new RecruitmentError(400, "TITLE_REQUIRED", "Position title is required.");
  }

  const positionId =
    String(payload?.id || "").trim() ||
    `POS-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  const mapId = `PMAP-${positionId}`;

  const reqs = Array.isArray(payload?.requirements_template)
    ? JSON.stringify(payload.requirements_template)
    : typeof payload?.requirements_template === "string"
      ? payload.requirements_template
      : "[]";
  const bens = Array.isArray(payload?.benefits_template)
    ? JSON.stringify(payload.benefits_template)
    : typeof payload?.benefits_template === "string"
      ? payload.benefits_template
      : "[]";

  const minSal = Math.max(0, Number(payload?.salary_band_min) || 4500000);
  const maxSal = Math.max(minSal, Number(payload?.salary_band_max) || minSal);
  const allowances = Math.max(0, Number(payload?.default_allowances) || 500000);

  db.transaction(() => {
    db.prepare(
      `INSERT INTO hr_positions (
         id, code, title, description_template, requirements_template, benefits_template, is_active, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET
         code = excluded.code,
         title = excluded.title,
         description_template = excluded.description_template,
         requirements_template = excluded.requirements_template,
         benefits_template = excluded.benefits_template,
         is_active = 1,
         updated_at = CURRENT_TIMESTAMP`,
    ).run(
      positionId,
      code,
      title,
      String(payload?.description_template || "").trim(),
      reqs,
      bens,
    );

    db.prepare(
      `INSERT INTO hr_position_map (
         id, position_id, default_department, default_grade, default_level,
         default_contract_type, default_work_schedule, salary_band_min, salary_band_max,
         default_allowances, erp_role_id, payroll_component_set, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(position_id) DO UPDATE SET
         default_department = excluded.default_department,
         default_grade = excluded.default_grade,
         default_level = excluded.default_level,
         default_contract_type = excluded.default_contract_type,
         default_work_schedule = excluded.default_work_schedule,
         salary_band_min = excluded.salary_band_min,
         salary_band_max = excluded.salary_band_max,
         default_allowances = excluded.default_allowances,
         erp_role_id = excluded.erp_role_id,
         payroll_component_set = excluded.payroll_component_set,
         updated_at = CURRENT_TIMESTAMP`,
    ).run(
      mapId,
      positionId,
      String(payload?.default_department || "PRODUCTION").toUpperCase(),
      String(payload?.default_grade || "G2").toUpperCase(),
      String(payload?.default_level || "STAFF").toUpperCase(),
      String(payload?.default_contract_type || "PKWT").toUpperCase(),
      String(payload?.default_work_schedule || "Full-time"),
      minSal,
      maxSal,
      allowances,
      String(payload?.erp_role_id || payload?.default_department || "PRODUCTION").toUpperCase(),
      String(payload?.payroll_component_set || "OFFICE_REGULAR"),
    );
  })();

  logAudit(
    actor,
    "UPSERT_HR_POSITION",
    "POSITION",
    positionId,
    `Saved Position Blueprint ${title} (${code}) -> Dept ${payload?.default_department}, Grade ${payload?.default_grade}, Role ${payload?.erp_role_id}`,
  );

  return db
    .prepare(
      `SELECT p.*, pm.default_department, pm.default_grade, pm.default_level,
              pm.default_contract_type, pm.default_work_schedule,
              pm.salary_band_min, pm.salary_band_max, pm.default_allowances,
              pm.erp_role_id, pm.payroll_component_set
       FROM hr_positions p
       JOIN hr_position_map pm ON pm.position_id = p.id
       WHERE p.id = ?`,
    )
    .get(positionId);
}

export function isAuthorizedHrOverrideActor(req: any): boolean {
  const role = String(req?.userRole || req?.user?.role || "").toUpperCase();
  const level = String(req?.userLevel || req?.user?.level || "").toUpperCase();
  if (["FC", "BOD", "ADMIN", "DIRECTOR", "SUPERADMIN"].includes(role)) return true;
  if (role === "HR" && ["MANAGER", "HEAD", "DIRECTOR"].includes(level)) return true;
  return false;
}

export function transitionCandidateStage(
  db: any,
  req: any,
  applicationId: string,
  payload: any,
) {
  const existing = db
    .prepare(
      `SELECT a.*, j.title as job_title, j.department as job_department
       FROM hr_applications a
       LEFT JOIN hr_jobs j ON a.job_id = j.id
       WHERE a.id = ?`,
    )
    .get(applicationId) as any;

  if (!existing) {
    throw new RecruitmentError(404, "APPLICATION_NOT_FOUND", "Candidate application not found.");
  }

  const actor = getActor(req);
  const requestedStatus = payload?.status
    ? normalizeRecruitmentStatus(payload.status)
    : normalizeRecruitmentStatus(existing.status);

  const transition = evaluateStageTransition(existing.status, requestedStatus);
  const reasonText = String(
    payload?.transition_reason || payload?.rejection_reason || payload?.reason || "",
  ).trim();

  if (transition.requiresReason && !reasonText) {
    throw new RecruitmentError(
      400,
      "TRANSITION_REASON_REQUIRED",
      transition.reasonPrompt || "Written reason is mandatory for this status transition.",
      {
        requiresPinOverride: transition.requiresPinOverride,
        fromStatus: transition.normalizedFrom,
        toStatus: transition.normalizedTo,
      },
    );
  }

  if (transition.requiresPinOverride) {
    const pin = String(payload?.pin || payload?.auth_pin || "").trim();
    if (!isAuthorizedHrOverrideActor(req)) {
      throw new RecruitmentError(
        403,
        "HR_MANAGER_REQUIRED",
        "Hanya HR Manager atau Factory Controller (FC) yang berwenang melakukan override lompat tahap.",
        { requiresPinOverride: true },
      );
    }
    if (!pin || !verifyDailyPinForRequest(req, pin)) {
      throw new RecruitmentError(
        403,
        "PIN_OVERRIDE_REQUIRED",
        "Lompat tahap rekrutmen wajib diotorisasi menggunakan 6-digit Daily Auth PIN Manager HR / FC yang valid.",
        { requiresPinOverride: true },
      );
    }
  }

  // Evaluation scores (normalize seamlessly between 1-5 and 1-100 scales -> store consistent 1-5 or 0-5?
  // Note: UI collects 1-5; store normalized 1-5 values & overall /5, and convert to /100 cleanly where needed)
  const parseFive = (incoming: any, prev: any) => {
    if (incoming === undefined) return normalizeScoreToFiveScale(prev);
    return normalizeScoreToFiveScale(incoming);
  };
  const sTech = parseFive(payload?.score_technical, existing.score_technical);
  const sComm = parseFive(payload?.score_communication, existing.score_communication);
  const sRel = parseFive(payload?.score_reliability, existing.score_reliability);
  const sCult = parseFive(payload?.score_culture_fit, existing.score_culture_fit);
  const hasScores = sTech > 0 || sComm > 0 || sRel > 0 || sCult > 0;
  const overallFive = hasScores
    ? Number(((sTech + sComm + sRel + sCult) / 4).toFixed(2))
    : normalizeScoreToFiveScale(existing.interview_overall_score);

  const stageChanged =
    normalizeRecruitmentStatus(existing.status) !== transition.normalizedTo;

  const slaHours = getStageSlaHours(transition.normalizedTo);
  const slaDueAt =
    slaHours > 0
      ? new Date(Date.now() + slaHours * 3600000).toISOString()
      : null;

  const token =
    ["OFFERED", "OFFER_MADE", "ACCEPTED", "HIRED", "ONBOARDING"].includes(
      transition.normalizedTo,
    ) && !existing.onboarding_token
      ? "TKN-" + Math.random().toString(36).slice(2, 11).toUpperCase()
      : existing.onboarding_token;

  const isTerminalReject =
    transition.normalizedTo === "REJECTED" ||
    transition.normalizedTo === "OFFER_DECLINED";
  const talentPoolStatus =
    payload?.save_to_talent_pool === true || payload?.talent_pool_status === "POOL_ACTIVE"
      ? "POOL_ACTIVE"
      : payload?.talent_pool_status || existing.talent_pool_status || "NONE";

  const skillTags = Array.isArray(payload?.skill_tags)
    ? JSON.stringify(payload.skill_tags)
    : typeof payload?.skill_tags === "string"
      ? payload.skill_tags
      : existing.skill_tags || "[]";

  const auditLine = stageChanged
    ? `[${new Date().toISOString().slice(0, 16).replace("T", " ")}] ${transition.normalizedFrom} -> ${transition.normalizedTo} oleh ${actor}${reasonText ? ` | Alasan: ${reasonText}` : ""}${transition.requiresPinOverride ? " [PIN OVERRIDE]" : ""}`
    : "";

  const mergedNotes =
    payload?.notes !== undefined
      ? auditLine && !String(payload.notes).includes(auditLine)
        ? [payload.notes, auditLine].filter(Boolean).join("\n")
        : payload.notes
      : auditLine
        ? [existing.notes, auditLine].filter(Boolean).join("\n")
        : existing.notes;

  db.prepare(
    `UPDATE hr_applications
     SET status = ?,
         notes = ?,
         onboarding_token = ?,
         interview_date = COALESCE(?, interview_date),
         interviewer_name = COALESCE(?, interviewer_name),
         score_technical = ?,
         score_communication = ?,
         score_reliability = ?,
         score_culture_fit = ?,
         interview_overall_score = ?,
         offered_basic_salary = COALESCE(?, offered_basic_salary),
         offered_allowances = COALESCE(?, offered_allowances),
         contract_type = COALESCE(?, contract_type),
         contract_duration_months = COALESCE(?, contract_duration_months),
         planned_join_date = COALESCE(?, planned_join_date),
         nik_ktp = COALESCE(NULLIF(?, ''), nik_ktp),
         npwp = COALESCE(NULLIF(?, ''), npwp),
         ptkp_status = COALESCE(NULLIF(?, ''), ptkp_status),
         bank_name = COALESCE(NULLIF(?, ''), bank_name),
         bank_account_number = COALESCE(NULLIF(?, ''), bank_account_number),
         stage_entered_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE stage_entered_at END,
         sla_due_at = CASE WHEN ? THEN ? ELSE sla_due_at END,
         rejection_reason = CASE WHEN ? THEN ? ELSE rejection_reason END,
         rejection_stage = CASE WHEN ? THEN ? ELSE rejection_stage END,
         last_transition_reason = COALESCE(NULLIF(?, ''), last_transition_reason),
         last_transition_by = CASE WHEN ? THEN ? ELSE last_transition_by END,
         talent_pool_status = ?,
         skill_tags = ?
     WHERE id = ?`,
  ).run(
    transition.normalizedTo,
    mergedNotes,
    token,
    payload?.interview_date ?? null,
    payload?.interviewer_name ?? null,
    sTech,
    sComm,
    sRel,
    sCult,
    overallFive,
    payload?.offered_basic_salary !== undefined ? Number(payload.offered_basic_salary) : null,
    payload?.offered_allowances !== undefined ? Number(payload.offered_allowances) : null,
    payload?.contract_type ?? null,
    payload?.contract_duration_months !== undefined
      ? Number(payload.contract_duration_months)
      : null,
    payload?.planned_join_date ?? null,
    payload?.nik_ktp ?? "",
    payload?.npwp ?? "",
    payload?.ptkp_status ?? "",
    payload?.bank_name ?? "",
    payload?.bank_account_number ?? "",
    stageChanged ? 1 : 0,
    stageChanged ? 1 : 0,
    slaDueAt,
    isTerminalReject ? 1 : 0,
    reasonText || existing.rejection_reason || null,
    isTerminalReject ? 1 : 0,
    transition.normalizedFrom,
    reasonText,
    stageChanged ? 1 : 0,
    actor,
    talentPoolStatus,
    skillTags,
    applicationId,
  );

  logAudit(
    actor,
    transition.requiresPinOverride
      ? "RECRUITMENT_STAGE_PIN_OVERRIDE"
      : stageChanged
        ? "UPDATE_APPLICATION_STATUS"
        : "EVALUATE_CANDIDATE",
    "APPLICATION",
    applicationId,
    `${existing.name}: ${transition.normalizedFrom} -> ${transition.normalizedTo}${overallFive > 0 ? ` (Score ${overallFive}/5.0)` : ""}${reasonText ? ` | Reason: ${reasonText}` : ""}`,
  );

  return {
    success: true,
    status: transition.normalizedTo,
    interview_overall_score: overallFive,
    sla_due_at: slaDueAt,
    pin_override_used: transition.requiresPinOverride,
  };
}

export function authorizeCandidateOfferLetter(
  db: any,
  req: any,
  applicationId: string,
  pin: string,
) {
  const actor = getActor(req);
  if (!pin || !verifyDailyPinForRequest(req, pin)) {
    throw new RecruitmentError(
      403,
      "INVALID_DAILY_PIN",
      "6-digit Daily Auth PIN tidak valid untuk otorisasi Offering Letter.",
    );
  }

  const app = db
    .prepare(
      `SELECT a.*, j.title as job_title, j.department,
              pm.salary_band_min, pm.salary_band_max
       FROM hr_applications a
       JOIN hr_jobs j ON a.job_id = j.id
       LEFT JOIN hr_position_map pm ON j.position_id = pm.position_id
       WHERE a.id = ?`,
    )
    .get(applicationId) as any;

  if (!app) {
    throw new RecruitmentError(404, "APPLICATION_NOT_FOUND", "Application not found.");
  }

  const stampHash = crypto
    .createHmac("sha256", JWT_SECRET)
    .update(
      `${app.id}|${app.offered_basic_salary}|${app.contract_type}|${actor}|${new Date().toISOString().slice(0, 10)}`,
    )
    .digest("hex")
    .slice(0, 16)
    .toUpperCase();

  const currentNorm = normalizeRecruitmentStatus(app.status);
  const nextStatus =
    currentNorm === "INTERVIEW" || currentNorm === "SHORTLISTED"
      ? "OFFERED"
      : currentNorm;

  const token =
    app.onboarding_token ||
    "TKN-" + Math.random().toString(36).slice(2, 11).toUpperCase();

  const slaHours = getStageSlaHours("OFFERED");
  const slaDueAt = new Date(Date.now() + slaHours * 3600000).toISOString();

  db.prepare(
    `UPDATE hr_applications
     SET offer_letter_status = 'AUTHORIZED',
         offer_authorized_by = ?,
         offer_authorized_at = CURRENT_TIMESTAMP,
         offer_stamp_hash = ?,
         status = ?,
         onboarding_token = ?,
         stage_entered_at = CURRENT_TIMESTAMP,
         sla_due_at = ?
     WHERE id = ?`,
  ).run(actor, stampHash, nextStatus, token, slaDueAt, applicationId);

  logAudit(
    actor,
    "AUTHORIZE_OFFER_LETTER",
    "APPLICATION",
    applicationId,
    `Authorized Offering Letter for ${app.name} (${app.job_title}) with Digital Stamp ${stampHash} — Package Rp ${Number(app.offered_basic_salary || 0).toLocaleString("id-ID")}`,
  );

  return {
    success: true,
    offer_letter_status: "AUTHORIZED",
    offer_authorized_by: actor,
    offer_stamp_hash: stampHash,
    status: nextStatus,
  };
}

/**
 * Shared atomic onboarding & employee provisioning transaction used by BOTH:
 * 1) POST /api/hr/applications/:id/onboard (1-Click HR Hire & Placement)
 * 2) POST /api/auth/exchange-token (Self-Service Candidate Token Exchange)
 */
export async function provisionEmployeeFromApplication(
  db: any,
  params: {
    application: any;
    actor: string;
    username?: string;
    password?: string;
    role?: string;
    level?: string;
    basic_salary?: number;
    allowances?: number;
    hourly_rate?: number;
    contract_type?: string;
    contract_duration_months?: number;
    join_date?: string;
    contract_end_date?: string;
    work_center_id?: string | null;
    employee_no?: string;
    nik_ktp?: string;
    npwp?: string;
    ptkp_status?: string;
    bank_name?: string;
    bank_account_number?: string;
  },
) {
  const { application, actor } = params;
  if (!application) {
    throw new RecruitmentError(404, "APPLICATION_NOT_FOUND", "Application not found.");
  }
  if (application.hired_user_id || Number(application.token_used) === 1) {
    throw new RecruitmentError(
      400,
      "ALREADY_ONBOARDED",
      "Kandidat ini sudah di-provision ke Master Karyawan ERP.",
    );
  }

  // Enforce guard rail: candidate must at least reach OFFERED or ACCEPTED before provisioning
  const normStatus = normalizeRecruitmentStatus(application.status);
  if (!["ACCEPTED", "OFFERED", "HIRED"].includes(normStatus)) {
    throw new RecruitmentError(
      400,
      "INVALID_ONBOARD_STAGE",
      `Onboarding hanya dapat diproses setelah kandidat menerima penawaran (ACCEPTED/OFFERED). Status saat ini: ${normStatus}.`,
    );
  }

  const rawUsername = String(
    params.username ||
      application.email?.split("@")[0] ||
      application.name?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
      "staff",
  )
    .trim()
    .toLowerCase();

  const existingUser = db
    .prepare("SELECT id, username FROM users WHERE LOWER(username) = LOWER(?)")
    .get(rawUsername) as any;
  if (existingUser) {
    throw new RecruitmentError(
      400,
      "USERNAME_EXISTS",
      `Account with username '${rawUsername}' already exists in Directory.`,
    );
  }

  let role = String(params.role || application.pos_erp_role_id || "").trim().toUpperCase();
  if (!role) {
    const dept = String(application.department || "").toUpperCase();
    if (dept.includes("ENG")) role = "ENGINEERING";
    else if (dept.includes("SALES")) role = "SALES";
    else if (dept.includes("PURCHAS") || dept.includes("PROC")) role = "PURCHASING";
    else if (dept.includes("WARE") || dept.includes("GUDANG") || dept.includes("LOGIST")) role = "WAREHOUSE";
    else if (dept.includes("QA") || dept.includes("QC")) role = "QA_QC";
    else if (dept.includes("PPIC")) role = "PPIC";
    else if (dept.includes("FIN")) role = "FINANCE";
    else if (dept.includes("HR") || dept.includes("SDM")) role = "HR";
    else if (String(application.job_title || "").toLowerCase().includes("operator")) role = "OPERATOR";
    else role = "PRODUCTION";
  }

  const level = String(params.level || application.pos_default_level || "STAFF").toUpperCase();

  const basicSalary =
    Number(params.basic_salary) ||
    Number(application.offered_basic_salary) ||
    Number(application.job_salary_min) ||
    Number(application.pos_salary_band_min) ||
    5000000;

  const allowances =
    params.allowances !== undefined
      ? Number(params.allowances)
      : Number(application.offered_allowances) ||
        Number(application.pos_default_allowances) ||
        500000;

  const hourlyRate =
    Number(params.hourly_rate) || Math.round(basicSalary / 173);

  const year = new Date().getFullYear();
  const totalUsersCount =
    ((db.prepare("SELECT COUNT(*) as cnt FROM users").get() as any)?.cnt || 0) + 1;
  const employeeNo =
    String(params.employee_no || "").trim() ||
    `EMP-${year}-${String(totalUsersCount).padStart(4, "0")}`;

  const nikKtp = String(params.nik_ktp ?? application.nik_ktp ?? "").trim();
  const npwp = String(params.npwp ?? application.npwp ?? "").trim();
  const ptkpStatus = String(
    params.ptkp_status || application.ptkp_status || "TK/0",
  ).trim();
  const bankName = String(params.bank_name ?? application.bank_name ?? "").trim();
  const bankAccountNumber = String(
    params.bank_account_number ?? application.bank_account_number ?? "",
  ).trim();
  const contractType = String(
    params.contract_type ||
      application.contract_type ||
      application.pos_default_contract_type ||
      application.job_contract_type ||
      "PKWT",
  ).trim();
  const contractDurationMonths = Math.max(
    1,
    Number(
      params.contract_duration_months ??
        application.contract_duration_months ??
        12,
    ) || 12,
  );
  const joinDate = String(
    params.join_date ||
      application.planned_join_date ||
      new Date().toISOString().split("T")[0],
  ).trim();

  let contractEndDate = String(params.contract_end_date || "").trim();
  if (
    !contractEndDate &&
    (contractType === "PKWT" || contractType === "PROBATION")
  ) {
    const d = new Date(joinDate);
    if (!isNaN(d.getTime())) {
      d.setMonth(d.getMonth() + contractDurationMonths);
      contractEndDate = d.toISOString().split("T")[0];
    }
  }

  const needsManpowerSync = isFactoryManpowerRole(role);
  const workCenterId = needsManpowerSync
    ? String(
        params.work_center_id ||
          application.work_center_id ||
          application.job_work_center_id ||
          "WC-FAB",
      ).trim()
    : params.work_center_id
      ? String(params.work_center_id).trim()
      : null;

  const defaultPassword = params.password || "paving123";
  const hashedPassword = await bcrypt.hash(defaultPassword, 12);
  const userId = "USR-" + Math.random().toString(36).slice(2, 11).toUpperCase();

  let jobAutoClosed = false;
  let initialKpiCreated = false;
  let createdTasksCount = 0;

  db.transaction(() => {
    // 1. Master Employee in users
    db.prepare(
      `INSERT INTO users (
         id, username, password, name, role, level, status, is_approved,
         employee_no, nik_ktp, npwp, ptkp_status, bank_name, bank_account_number,
         contract_type, join_date, contract_end_date, work_center_id
       )
       VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      userId,
      rawUsername,
      hashedPassword,
      application.name,
      role,
      level,
      employeeNo,
      nikKtp || null,
      npwp || null,
      ptkpStatus,
      bankName || null,
      bankAccountNumber || null,
      contractType,
      joinDate,
      contractEndDate || null,
      workCenterId,
    );

    // 2. Compensation & Tax Profile in hr_salaries
    db.prepare(
      `INSERT INTO hr_salaries (
         employee_username, basic_salary, allowances, deductions,
         ptkp_status, bpjs_kesehatan_active, bpjs_tk_active, updated_at
       )
       VALUES (?, ?, ?, 0, ?, 1, 1, CURRENT_TIMESTAMP)
       ON CONFLICT(employee_username) DO UPDATE SET
         basic_salary = excluded.basic_salary,
         allowances = excluded.allowances,
         ptkp_status = excluded.ptkp_status,
         updated_at = CURRENT_TIMESTAMP`,
    ).run(rawUsername, basicSalary, allowances, ptkpStatus);

    // 3. Register Shop Floor ManPower for BOTH OPERATOR and PRODUCTION roles
    if (needsManpowerSync) {
      const mpId = "MP-" + Math.random().toString(36).slice(2, 11).toUpperCase();
      db.prepare(
        `INSERT INTO production_manpower (
           id, user_username, name, role, skill_level, status, hourly_rate, work_center_id
         )
         VALUES (?, ?, ?, ?, ?, 'AVAILABLE', ?, ?)
         ON CONFLICT(id) DO NOTHING`,
      ).run(
        mpId,
        rawUsername,
        application.name,
        application.job_title || "Operator Produksi",
        level === "MANAGER" || level === "SUPERVISOR" ? "Supervisor" : "Senior",
        hourlyRate,
        workCenterId || "WC-FAB",
      );
    }

    // 4. Initial Probation Baseline KPI with unified score scaling (1-5 & /100)
    const sTechFive = normalizeScoreToFiveScale(application.score_technical);
    const sCommFive = normalizeScoreToFiveScale(application.score_communication);
    const sRelFive = normalizeScoreToFiveScale(application.score_reliability);
    const sCultFive = normalizeScoreToFiveScale(application.score_culture_fit);
    if (sTechFive > 0 || sCommFive > 0 || sRelFive > 0 || sCultFive > 0) {
      const kpiComm = Math.round(sCommFive || 4);
      const kpiTech = Math.round(sTechFive || 4);
      const kpiRel = Math.round(sRelFive || 4);
      const kpiProd = Math.round(((sTechFive || 4) + (sRelFive || 4)) / 2);
      const kpiLead = Math.round(sCultFive || 4);
      const kpiOverall = Number(
        ((kpiComm + kpiProd + kpiRel + kpiLead + kpiTech) / 5).toFixed(2),
      );
      const hundredScore = normalizeScoreToHundredScale(
        application.interview_overall_score || kpiOverall,
      );

      const validEvaluator =
        (
          db
            .prepare("SELECT username FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1")
            .get(actor) as any
        )?.username ||
        (
          db
            .prepare("SELECT username FROM users WHERE role IN ('HR', 'FC', 'ADMIN') LIMIT 1")
            .get() as any
        )?.username ||
        rawUsername;

      const kpiId = "KPI-" + Math.random().toString(36).slice(2, 11).toUpperCase();
      db.prepare(
        `INSERT INTO hr_kpis (
           id, employee_username, evaluator_username, period_name,
           score_communication, score_productivity, score_reliability, score_leadership, score_technical,
           overall_score, evaluation_notes
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        kpiId,
        rawUsername,
        validEvaluator,
        `Initial Onboarding Baseline (${year})`,
        kpiComm,
        kpiProd,
        kpiRel,
        kpiLead,
        kpiTech,
        kpiOverall,
        `Otomatis dikonversi dari Scorecard Interview Rekrutmen (${kpiOverall}/5.0 · ${hundredScore}/100) untuk evaluasi masa percobaan (${contractType}).`,
      );
      initialKpiCreated = true;
    }

    // 5. Seed Role-Based Onboarding Task Checklist
    const checklistTemplates: Array<{
      category: string;
      title: string;
      assignedTo: string;
    }> = [
      {
        category: "HR_INDUCTION",
        title: `Penandatanganan Kontrak ${contractType} & Verifikasi KTP/NPWP`,
        assignedTo: "HR",
      },
      {
        category: "IT_ACCESS",
        title: `Aktivasi Akun ERP (@${rawUsername}) & Pembuatan 6-Digit Daily Auth PIN`,
        assignedTo: "FC",
      },
      ...(needsManpowerSync
        ? [
            {
              category: "PRODUCTION_PLACEMENT",
              title: `Induksi K3 / HSE & Penempatan Mesin di Work Center ${workCenterId || "WC-FAB"}`,
              assignedTo: "PRODUCTION",
            },
          ]
        : [
            {
              category: "ASSET_DEVICE",
              title: `Serah Terima Perangkat Kerja & Akses Modul ${role}`,
              assignedTo: role,
            },
          ]),
    ];

    const insertTask = db.prepare(
      `INSERT INTO hr_onboarding_tasks (
         id, application_id, employee_username, category, task_title, assigned_to_role, status, due_date
       ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
    );

    const taskDueDate = joinDate;
    for (const tpl of checklistTemplates) {
      const taskId = "OBT-" + Math.random().toString(36).slice(2, 10).toUpperCase();
      insertTask.run(
        taskId,
        application.id,
        rawUsername,
        tpl.category,
        tpl.title,
        tpl.assignedTo,
        taskDueDate,
      );
      createdTasksCount++;
    }

    // 6. Move Application to ONBOARDING (atomic HIRED -> ONBOARDING) and link user
    const slaHours = getStageSlaHours("ONBOARDING");
    const slaDueAt = new Date(Date.now() + slaHours * 3600000).toISOString();

    db.prepare(
      `UPDATE hr_applications
       SET status = 'ONBOARDING',
           token_used = 1,
           hired_user_id = ?,
           hired_username = ?,
           work_center_id = ?,
           offered_basic_salary = ?,
           offered_allowances = ?,
           contract_type = ?,
           planned_join_date = ?,
           nik_ktp = COALESCE(NULLIF(?, ''), nik_ktp),
           npwp = COALESCE(NULLIF(?, ''), npwp),
           ptkp_status = COALESCE(NULLIF(?, ''), ptkp_status),
           bank_name = COALESCE(NULLIF(?, ''), bank_name),
           bank_account_number = COALESCE(NULLIF(?, ''), bank_account_number),
           stage_entered_at = CURRENT_TIMESTAMP,
           sla_due_at = ?
       WHERE id = ?`,
    ).run(
      userId,
      rawUsername,
      workCenterId,
      basicSalary,
      allowances,
      contractType,
      joinDate,
      nikKtp,
      npwp,
      ptkpStatus,
      bankName,
      bankAccountNumber,
      slaDueAt,
      application.id,
    );

    // 7. Increment Vacancy hired_count & Auto-Close when Quota Reached
    const currentJob = db
      .prepare(
        "SELECT id, headcount_quota, hired_count, status FROM hr_jobs WHERE id = ?",
      )
      .get(application.job_id) as any;
    if (currentJob) {
      const quota = Math.max(1, Number(currentJob.headcount_quota) || 1);
      const newHired = (Number(currentJob.hired_count) || 0) + 1;
      const isLive = currentJob.status === "OPEN" || currentJob.status === "PUBLISHED";
      const nextJobStatus = newHired >= quota ? "CLOSED" : currentJob.status;
      if (nextJobStatus === "CLOSED" && isLive) {
        jobAutoClosed = true;
      }
      db.prepare(`UPDATE hr_jobs SET hired_count = ?, status = ? WHERE id = ?`).run(
        newHired,
        nextJobStatus,
        currentJob.id,
      );
    }
  })();

  logAudit(
    actor,
    "ONBOARD_CANDIDATE",
    "APPLICATION",
    application.id,
    `Atomic Hire (${application.name} -> @${rawUsername}, NIP ${employeeNo}, Role ${role}, Basic Rp ${basicSalary.toLocaleString("id-ID")}, ${createdTasksCount} onboarding tasks scheduled)${jobAutoClosed ? " [VACANCY AUTO-CLOSED]" : ""}`,
  );

  return {
    success: true,
    user_id: userId,
    username: rawUsername,
    employee_no: employeeNo,
    role,
    work_center_id: workCenterId,
    onboarding_tasks_created: createdTasksCount,
    job_auto_closed: jobAutoClosed,
    initial_kpi_created: initialKpiCreated,
    status: "ONBOARDING",
    message: `Kandidat ${application.name} (@${rawUsername} • ${employeeNo}) berhasil diproses ke Directory, Payroll${needsManpowerSync ? `, ManPower (${workCenterId})` : ""}, & ${createdTasksCount} Checklist Onboarding!${jobAutoClosed ? " Kuota lowongan terpenuhi dan otomatis ditutup (CLOSED)." : ""}`,
  };
}

export function toggleOnboardingTaskStatus(
  db: any,
  taskId: string,
  completed: boolean,
  actor: string,
) {
  const task = db
    .prepare("SELECT * FROM hr_onboarding_tasks WHERE id = ?")
    .get(taskId) as any;
  if (!task) {
    throw new RecruitmentError(404, "TASK_NOT_FOUND", "Onboarding task not found.");
  }

  let applicationActivated = false;

  db.transaction(() => {
    db.prepare(
      `UPDATE hr_onboarding_tasks
       SET status = ?,
           completed_by = ?,
           completed_at = CASE WHEN ? = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE NULL END
       WHERE id = ?`,
    ).run(
      completed ? "COMPLETED" : "PENDING",
      completed ? actor : null,
      completed ? "COMPLETED" : "PENDING",
      taskId,
    );

    const pendingCount = (
      db
        .prepare(
          "SELECT COUNT(*) as cnt FROM hr_onboarding_tasks WHERE application_id = ? AND status = 'PENDING'",
        )
        .get(task.application_id) as any
    )?.cnt;

    if (Number(pendingCount) === 0) {
      db.prepare(
        `UPDATE hr_applications
         SET status = 'ACTIVE',
             stage_entered_at = CURRENT_TIMESTAMP,
             sla_due_at = NULL
         WHERE id = ? AND status IN ('HIRED', 'ONBOARDING')`,
      ).run(task.application_id);
      applicationActivated = true;
    }
  })();

  logAudit(
    actor,
    completed ? "COMPLETE_ONBOARDING_TASK" : "REOPEN_ONBOARDING_TASK",
    "APPLICATION",
    task.application_id,
    `${completed ? "Completed" : "Reopened"} onboarding task: ${task.task_title}${applicationActivated ? " -> Employee is now ACTIVE!" : ""}`,
  );

  return {
    success: true,
    application_activated: applicationActivated,
  };
}

/**
 * Sprint 4: Careers Candidate Passwordless OTP Login
 */
export async function requestCareerPortalOtp(
  db: any,
  params: { channel?: string; target: string; requesterIp?: string },
) {
  const channel = String(params.channel || "EMAIL").toUpperCase() === "WHATSAPP"
    ? "WHATSAPP"
    : "EMAIL";
  const targetNormalized =
    channel === "EMAIL"
      ? normalizeShopEmail(params.target)
      : normalizeShopPhone(params.target);

  if (!targetNormalized) {
    throw new RecruitmentError(
      400,
      "INVALID_TARGET",
      channel === "EMAIL"
        ? "Format email kandidat tidak valid."
        : "Format nomor WhatsApp tidak valid.",
    );
  }

  const code = generateNumericOtp();
  const challengeId =
    "COTP-" + Math.random().toString(36).slice(2, 11).toUpperCase();
  const otpHash = hashOtpChallenge(
    challengeId,
    "SIGN_IN",
    channel,
    targetNormalized,
    code,
  );
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MS).toISOString();

  db.prepare(
    `INSERT INTO career_candidate_otps (
       id, channel, target_raw, target_normalized, otp_hash, attempt_count, max_attempts, expires_at, requester_ip
     ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
  ).run(
    challengeId,
    channel,
    params.target,
    targetNormalized,
    otpHash,
    OTP_MAX_VERIFY_ATTEMPTS,
    expiresAt,
    params.requesterIp || null,
  );

  const delivery = await dispatchOtpMessage({
    channel,
    targetNormalized,
    code,
    purpose: "SIGN_IN",
    customerName: "Kandidat Karir FHTBS",
  });

  return {
    challenge_id: challengeId,
    channel,
    masked_target: maskOtpTarget(channel, targetNormalized),
    expires_in_seconds: Math.round(OTP_EXPIRY_MS / 1000),
    delivery_mode: delivery.deliveryMode,
    preview_code: delivery.previewCode,
  };
}

export function verifyCareerPortalOtp(
  db: any,
  params: { challenge_id?: string; channel?: string; target: string; otp_code: string },
) {
  const channel = String(params.channel || "EMAIL").toUpperCase() === "WHATSAPP"
    ? "WHATSAPP"
    : "EMAIL";
  const targetNormalized =
    channel === "EMAIL"
      ? normalizeShopEmail(params.target)
      : normalizeShopPhone(params.target);
  const otpCode = String(params.otp_code || "").trim();

  if (!targetNormalized || !/^\d{6}$/.test(otpCode)) {
    throw new RecruitmentError(400, "INVALID_OTP", "Masukkan kode OTP 6 digit yang valid.");
  }

  const challenge = params.challenge_id
    ? (db
        .prepare("SELECT * FROM career_candidate_otps WHERE id = ?")
        .get(params.challenge_id) as any)
    : (db
        .prepare(
          `SELECT * FROM career_candidate_otps
           WHERE target_normalized = ? AND channel = ? AND consumed_at IS NULL
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(targetNormalized, channel) as any);

  if (!challenge) {
    throw new RecruitmentError(404, "OTP_NOT_FOUND", "Permintaan OTP tidak ditemukan.");
  }
  if (challenge.consumed_at) {
    throw new RecruitmentError(400, "OTP_ALREADY_USED", "Kode OTP sudah digunakan.");
  }
  if (new Date(challenge.expires_at).getTime() < Date.now()) {
    throw new RecruitmentError(400, "OTP_EXPIRED", "Kode OTP telah kedaluwarsa.");
  }
  if (Number(challenge.attempt_count || 0) >= Number(challenge.max_attempts || 5)) {
    throw new RecruitmentError(429, "OTP_MAX_ATTEMPTS", "Terlalu banyak percobaan salah.");
  }

  const candidateHash = hashOtpChallenge(
    challenge.id,
    "SIGN_IN",
    channel,
    targetNormalized,
    otpCode,
  );
  if (!verifyOtpHashConstantTime(challenge.otp_hash, candidateHash)) {
    db.prepare(
      "UPDATE career_candidate_otps SET attempt_count = attempt_count + 1 WHERE id = ?",
    ).run(challenge.id);
    throw new RecruitmentError(401, "OTP_MISMATCH", "Kode OTP salah.");
  }

  const sessionId = "CSESS-" + crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();

  db.transaction(() => {
    db.prepare(
      "UPDATE career_candidate_otps SET consumed_at = CURRENT_TIMESTAMP WHERE id = ?",
    ).run(challenge.id);
    db.prepare(
      `INSERT INTO career_candidate_sessions (
         id, email_normalized, phone_normalized, target_normalized, auth_channel, token_expires_at
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      sessionId,
      channel === "EMAIL" ? targetNormalized : null,
      channel === "WHATSAPP" ? targetNormalized : null,
      targetNormalized,
      channel,
      expiresAt,
    );
  })();

  const applications = findApplicationsForCareerTarget(db, channel, targetNormalized);

  return {
    session_token: sessionId,
    channel,
    target: targetNormalized,
    expires_at: expiresAt,
    applications,
  };
}

export function findApplicationsForCareerTarget(
  db: any,
  channel: "EMAIL" | "WHATSAPP",
  targetNormalized: string,
) {
  if (channel === "EMAIL") {
    return db
      .prepare(
        `SELECT a.*, j.title as job_title, j.department, j.location, j.type as job_type,
                j.salary_string, j.salary_min, j.salary_max, j.employment_type_default
         FROM hr_applications a
         JOIN hr_jobs j ON a.job_id = j.id
         WHERE LOWER(TRIM(a.email)) = LOWER(TRIM(?))
           AND a.archived_at IS NULL
         ORDER BY a.applied_at DESC`,
      )
      .all(targetNormalized);
  }
  const tail = targetNormalized.slice(-8);
  return db
    .prepare(
      `SELECT a.*, j.title as job_title, j.department, j.location, j.type as job_type,
              j.salary_string, j.salary_min, j.salary_max, j.employment_type_default
       FROM hr_applications a
       JOIN hr_jobs j ON a.job_id = j.id
       WHERE REPLACE(REPLACE(REPLACE(REPLACE(a.phone, '+', ''), '-', ''), ' ', ''), '08', '628') LIKE ?
         AND a.archived_at IS NULL
       ORDER BY a.applied_at DESC`,
    )
    .all(`%${tail}`);
}

/**
 * Sprint 4: Recruitment Analytics & Conversion Funnel
 */
export function buildRecruitmentAnalytics(db: any) {
  const apps = db
    .prepare(
      `SELECT a.*, j.title as job_title, j.department as job_department, j.headcount_quota, j.hired_count
       FROM hr_applications a
       LEFT JOIN hr_jobs j ON a.job_id = j.id
       WHERE a.archived_at IS NULL`,
    )
    .all() as any[];

  const jobs = db
    .prepare("SELECT * FROM hr_jobs WHERE archived_at IS NULL")
    .all() as any[];

  const funnelStages = [
    "APPLIED",
    "SCREENING",
    "SHORTLISTED",
    "INTERVIEW",
    "OFFERED",
    "ACCEPTED",
    "HIRED",
    "ONBOARDING",
    "ACTIVE",
  ];

  const reachedCounts: Record<string, number> = {};
  for (const s of funnelStages) reachedCounts[s] = 0;

  let totalHireDays = 0;
  let hiredSamples = 0;
  let slaBreaches = 0;
  const nowMs = Date.now();

  const sourceCounts: Record<string, number> = {
    CAREERS_DIRECT: 0,
    REFERRAL: 0,
    TALENT_POOL: 0,
    DIRECT_HR: 0,
  };

  const deptStats: Record<
    string,
    { department: string; applicants: number; hired: number; openQuota: number; filledQuota: number }
  > = {};

  for (const job of jobs) {
    const dept = String(job.department || "PRODUCTION").toUpperCase();
    if (!deptStats[dept]) {
      deptStats[dept] = {
        department: dept,
        applicants: 0,
        hired: 0,
        openQuota: 0,
        filledQuota: 0,
      };
    }
    deptStats[dept].openQuota += Math.max(1, Number(job.headcount_quota) || 1);
    deptStats[dept].filledQuota += Math.max(0, Number(job.hired_count) || 0);
  }

  for (const app of apps) {
    const norm = normalizeRecruitmentStatus(app.status);
    const dept = String(app.job_department || "PRODUCTION").toUpperCase();
    if (!deptStats[dept]) {
      deptStats[dept] = {
        department: dept,
        applicants: 0,
        hired: 0,
        openQuota: 0,
        filledQuota: 0,
      };
    }
    deptStats[dept].applicants++;

    const src = String(app.source_channel || "CAREERS_DIRECT").toUpperCase();
    sourceCounts[src] = (sourceCounts[src] || 0) + 1;

    const currentIdx = funnelStages.indexOf(norm);
    if (currentIdx >= 0) {
      for (let i = 0; i <= currentIdx; i++) {
        reachedCounts[funnelStages[i]]++;
      }
    } else if (norm === "REJECTED" || norm === "OFFER_DECLINED") {
      reachedCounts.APPLIED++;
      const rejIdx = funnelStages.indexOf(
        normalizeRecruitmentStatus(app.rejection_stage || "SCREENING"),
      );
      if (rejIdx > 0) {
        for (let i = 1; i <= rejIdx; i++) {
          reachedCounts[funnelStages[i]]++;
        }
      }
    }

    if (["HIRED", "ONBOARDING", "ACTIVE"].includes(norm)) {
      deptStats[dept].hired++;
      const appliedAt = new Date(app.applied_at).getTime();
      const enteredAt = new Date(app.stage_entered_at || app.applied_at).getTime();
      if (!isNaN(appliedAt) && !isNaN(enteredAt) && enteredAt >= appliedAt) {
        totalHireDays += Math.max(1, Math.round((enteredAt - appliedAt) / 86400000));
        hiredSamples++;
      }
    }

    if (
      app.sla_due_at &&
      !["ACTIVE", "REJECTED", "OFFER_DECLINED", "WITHDRAWN", "BLACKLISTED"].includes(norm)
    ) {
      const dueMs = new Date(app.sla_due_at).getTime();
      if (!isNaN(dueMs) && nowMs > dueMs) {
        slaBreaches++;
      }
    }
  }

  const totalApplicants = apps.length;
  const talentPoolCount = apps.filter(
    (a) => a.talent_pool_status === "POOL_ACTIVE",
  ).length;

  return {
    summary: {
      totalApplicants,
      totalVacancies: jobs.length,
      publishedVacancies: jobs.filter(
        (j) => j.status === "PUBLISHED" || j.status === "OPEN",
      ).length,
      totalHires: reachedCounts.HIRED,
      activeEmployeesConverted: reachedCounts.ACTIVE,
      avgTimeToHireDays:
        hiredSamples > 0 ? Number((totalHireDays / hiredSamples).toFixed(1)) : 0,
      overallConversionPct:
        totalApplicants > 0
          ? Number(((reachedCounts.HIRED / totalApplicants) * 100).toFixed(1))
          : 0,
      slaBreaches,
      talentPoolCount,
    },
    funnel: funnelStages.map((stage) => ({
      stage,
      count: reachedCounts[stage],
      ratePct:
        totalApplicants > 0
          ? Number(((reachedCounts[stage] / totalApplicants) * 100).toFixed(1))
          : 0,
    })),
    sources: Object.entries(sourceCounts).map(([source, count]) => ({
      source,
      count,
    })),
    departments: Object.values(deptStats),
  };
}
