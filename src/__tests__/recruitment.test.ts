import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runRecruitmentOverhaulMigrations } from "../db/migrations/16_recruitment_master_and_pipeline.ts";
import { registerServerDailyPinHooks } from "../utils/auth.ts";
import {
  evaluateStageTransition,
  normalizeRecruitmentStatus,
  normalizeScoreToFiveScale,
  normalizeScoreToHundredScale,
} from "../constants/recruitment.ts";
import {
  authorizeCandidateOfferLetter,
  buildRecruitmentAnalytics,
  listMasterPositions,
  provisionEmployeeFromApplication,
  requestCareerPortalOtp,
  toggleOnboardingTaskStatus,
  transitionCandidateStage,
  upsertMasterPosition,
  verifyCareerPortalOtp,
} from "../services/recruitmentService.ts";

function createTestRecruitmentDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      level TEXT DEFAULT 'STAFF',
      status TEXT DEFAULT 'APPROVED',
      is_approved INTEGER DEFAULT 1,
      employee_no TEXT,
      nik_ktp TEXT,
      npwp TEXT,
      ptkp_status TEXT DEFAULT 'TK/0',
      bank_name TEXT,
      bank_account_number TEXT,
      contract_type TEXT DEFAULT 'PKWT',
      join_date TEXT,
      contract_end_date TEXT,
      work_center_id TEXT
    );

    CREATE TABLE hr_jobs (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      department TEXT NOT NULL,
      location TEXT DEFAULT 'Head Office',
      status TEXT CHECK(status IN ('OPEN', 'CLOSED')) DEFAULT 'OPEN',
      type TEXT DEFAULT 'Full-time',
      description TEXT NOT NULL,
      requirements TEXT,
      benefits TEXT,
      salary_string TEXT,
      pamphlet_bg_color TEXT DEFAULT '#1c1917',
      pamphlet_accent_color TEXT DEFAULT '#ca8a04',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      archived_at DATETIME,
      headcount_quota INTEGER DEFAULT 1,
      hired_count INTEGER DEFAULT 0,
      salary_min REAL DEFAULT 0,
      salary_max REAL DEFAULT 0,
      employment_type_default TEXT DEFAULT 'PKWT',
      target_work_center_id TEXT,
      closing_date TEXT
    );

    CREATE TABLE hr_applications (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      linkedin_url TEXT,
      experience TEXT,
      resume_text TEXT,
      status TEXT CHECK(status IN ('APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER_MADE', 'ACCEPTED', 'REJECTED')) DEFAULT 'APPLIED',
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      notes TEXT,
      onboarding_token TEXT,
      token_used INTEGER DEFAULT 0,
      archived_at DATETIME,
      interview_date TEXT,
      interviewer_name TEXT,
      score_technical INTEGER DEFAULT 0,
      score_communication INTEGER DEFAULT 0,
      score_reliability INTEGER DEFAULT 0,
      score_culture_fit INTEGER DEFAULT 0,
      interview_overall_score REAL DEFAULT 0,
      offered_basic_salary REAL DEFAULT 0,
      offered_allowances REAL DEFAULT 0,
      contract_type TEXT DEFAULT 'PKWT',
      contract_duration_months INTEGER DEFAULT 12,
      planned_join_date TEXT,
      nik_ktp TEXT,
      npwp TEXT,
      ptkp_status TEXT DEFAULT 'TK/0',
      bank_name TEXT,
      bank_account_number TEXT,
      FOREIGN KEY (job_id) REFERENCES hr_jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE hr_salaries (
      employee_username TEXT PRIMARY KEY,
      basic_salary REAL DEFAULT 0,
      allowances REAL DEFAULT 0,
      deductions REAL DEFAULT 0,
      ptkp_status TEXT DEFAULT 'TK/0',
      bpjs_kesehatan_active INTEGER DEFAULT 1,
      bpjs_tk_active INTEGER DEFAULT 1,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE production_manpower (
      id TEXT PRIMARY KEY,
      user_username TEXT,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      skill_level TEXT DEFAULT 'Junior',
      status TEXT DEFAULT 'AVAILABLE',
      hourly_rate REAL DEFAULT 0,
      work_center_id TEXT
    );

    CREATE TABLE hr_kpis (
      id TEXT PRIMARY KEY,
      employee_username TEXT NOT NULL,
      evaluator_username TEXT NOT NULL,
      period_name TEXT NOT NULL,
      score_communication INTEGER DEFAULT 0,
      score_productivity INTEGER DEFAULT 0,
      score_reliability INTEGER DEFAULT 0,
      score_leadership INTEGER DEFAULT 0,
      score_technical INTEGER DEFAULT 0,
      overall_score REAL DEFAULT 0,
      evaluation_notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  db.prepare(
    `INSERT INTO users (id, username, password, name, role, level, status)
     VALUES ('USR-HR-1', 'hrmanager', 'hashed', 'Rina HR Manager', 'HR', 'MANAGER', 'APPROVED')`,
  ).run();

  // Seed a legacy job prior to migration to verify legacy backfill
  db.prepare(
    `INSERT INTO hr_jobs (id, title, department, location, status, type, description, salary_min, salary_max, headcount_quota)
     VALUES ('JOB-LEGACY-1', 'Operator Mesin Paving Hydraulik', 'PRODUCTION', 'Plant Gambiran', 'OPEN', 'Shift Worker', 'Legacy open job', 4800000, 6200000, 2)`,
  ).run();

  runRecruitmentOverhaulMigrations(db);
  return db;
}

registerServerDailyPinHooks({
  verify: (_username, pin) => String(pin).trim() === "654321",
  hasPin: () => true,
});

test("Migration 16 seeds 8 Master Position Blueprints idempotently and backfills legacy jobs", () => {
  const db = createTestRecruitmentDb();
  const positions = listMasterPositions(db);
  assert.equal(positions.length, 8);

  const legacyJob = db.prepare("SELECT * FROM hr_jobs WHERE id = 'JOB-LEGACY-1'").get() as any;
  assert.ok(legacyJob.position_id, "Legacy job should have backfilled position_id");
  assert.equal(legacyJob.grade_level, "G1");

  // Re-running migration should remain idempotent
  runRecruitmentOverhaulMigrations(db);
  assert.equal(listMasterPositions(db).length, 8);
});

test("upsertMasterPosition stores blueprint & role mapping accurately", () => {
  const db = createTestRecruitmentDb();
  const created = upsertMasterPosition(
    db,
    {
      code: "POS-QA-SPC",
      title: "QA Concrete Lab Specialist",
      default_department: "QA_QC",
      default_grade: "G3",
      default_level: "SUPERVISOR",
      default_contract_type: "PKWTT",
      default_work_schedule: "Full-time",
      salary_band_min: 6500000,
      salary_band_max: 9000000,
      default_allowances: 850000,
      erp_role_id: "QA_QC",
      payroll_component_set: "QA_LAB_SPECIALIST",
    },
    "hrmanager",
  ) as any;

  assert.equal(created.code, "POS-QA-SPC");
  assert.equal(created.default_department, "QA_QC");
  assert.equal(created.default_contract_type, "PKWTT");
  assert.equal(Number(created.salary_band_min), 6500000);
});

test("Stage transition guard rails enforce sequential flow and HR Manager PIN override", () => {
  const db = createTestRecruitmentDb();
  db.prepare(
    `INSERT INTO hr_applications (id, job_id, name, email, phone, status)
     VALUES ('APP-TEST-1', 'JOB-LEGACY-1', 'Budi Santoso', 'budi@example.com', '081234567890', 'APPLIED')`,
  ).run();

  const hrStaffReq = { userRole: "HR", userLevel: "STAFF", username: "hrstaff", headers: { "x-username": "hrstaff" } };
  const hrMgrReq = { userRole: "HR", userLevel: "MANAGER", username: "hrmanager", headers: { "x-username": "hrmanager" } };

  // Sequential step APPLIED -> SCREENING succeeds without PIN
  const step1 = transitionCandidateStage(db, hrStaffReq, "APP-TEST-1", {
    status: "SCREENING",
    transition_reason: "CV passed initial screening",
  });
  assert.equal(step1.status, "SCREENING");
  assert.equal(step1.pin_override_used, false);

  // Skip jump SCREENING -> OFFERED by HR Staff fails (HR_MANAGER_REQUIRED)
  assert.throws(
    () =>
      transitionCandidateStage(db, hrStaffReq, "APP-TEST-1", {
        status: "OFFERED",
        transition_reason: "Urgent hiring need",
        pin: "654321",
      }),
    (err: any) => err.code === "HR_MANAGER_REQUIRED",
  );

  // Skip jump by HR Manager without PIN throws PIN_OVERRIDE_REQUIRED
  assert.throws(
    () =>
      transitionCandidateStage(db, hrMgrReq, "APP-TEST-1", {
        status: "OFFERED",
        transition_reason: "Urgent executive fast-track",
        pin: "000000",
      }),
    (err: any) => err.code === "PIN_OVERRIDE_REQUIRED",
  );

  // Skip jump by HR Manager with valid PIN succeeds
  const stepSkip = transitionCandidateStage(db, hrMgrReq, "APP-TEST-1", {
    status: "OFFERED",
    transition_reason: "Urgent executive fast-track approved by Board",
    pin: "654321",
    score_technical: 5,
    score_communication: 4,
    score_reliability: 5,
    score_culture_fit: 4,
    offered_basic_salary: 6200000,
    offered_allowances: 750000,
  });
  assert.equal(stepSkip.status, "OFFERED");
  assert.equal(stepSkip.pin_override_used, true);
  assert.equal(stepSkip.interview_overall_score, 4.5);

  // Terminal reject requires reason & supports Talent Pool silver-medalist tagging
  const evalCheck = evaluateStageTransition("SHORTLISTED", "REJECTED");
  assert.equal(evalCheck.requiresReason, true);
  db.prepare(
    `INSERT INTO hr_applications (id, job_id, name, email, phone, status)
     VALUES ('APP-POOL-1', 'JOB-LEGACY-1', 'Siti Aminah', 'siti@example.com', '081299998888', 'SHORTLISTED')`,
  ).run();
  transitionCandidateStage(db, hrMgrReq, "APP-POOL-1", {
    status: "REJECTED",
    rejection_reason: "POSITION_FILLED_QUOTA_MET",
    save_to_talent_pool: true,
    skill_tags: ["Hydraulics", "K3 Pabrik"],
  });
  const poolRow = db.prepare("SELECT status, talent_pool_status, skill_tags FROM hr_applications WHERE id = 'APP-POOL-1'").get() as any;
  assert.equal(poolRow.status, "REJECTED");
  assert.equal(poolRow.talent_pool_status, "POOL_ACTIVE");
  assert.ok(poolRow.skill_tags.includes("Hydraulics"));
});

test("Offer authorization stamp, atomic onboarding (OPERATOR manpower + KPI <= 5), and onboarding task activation", async () => {
  const db = createTestRecruitmentDb();
  const hrMgrReq = { userRole: "HR", userLevel: "MANAGER", username: "hrmanager", headers: { "x-username": "hrmanager" } };

  // Create vacancy with quota = 1
  db.prepare(
    `INSERT INTO hr_jobs (id, position_id, title, department, grade_level, status, type, work_schedule, description, salary_min, salary_max, headcount_quota, hired_count, employment_type_default)
     VALUES ('JOB-OP-1', 'POS-OP-PROD', 'Operator Produksi Mesin Paving', 'PRODUCTION', 'G1', 'PUBLISHED', 'Shift Worker', 'Shift Worker', 'Operate hydraulic paver', 4800000, 6200000, 1, 0, 'PKWT')`,
  ).run();

  db.prepare(
    `INSERT INTO hr_applications (
       id, job_id, name, email, phone, status,
       score_technical, score_communication, score_reliability, score_culture_fit, interview_overall_score,
       offered_basic_salary, offered_allowances, contract_type
     ) VALUES (
       'APP-OP-1', 'JOB-OP-1', 'Agus Pratama', 'agus.pratama@example.com', '081355556666', 'INTERVIEW',
       5, 4, 5, 4, 4.5, 6200000, 750000, 'PKWT'
     )`,
  ).run();

  // Digital Offer Stamp authorization
  const authRes = authorizeCandidateOfferLetter(db, hrMgrReq, "APP-OP-1", "654321");
  assert.equal(authRes.offer_letter_status, "AUTHORIZED");
  assert.equal(authRes.status, "OFFERED");
  assert.equal(authRes.offer_stamp_hash.length, 16);

  // Move to ACCEPTED cleanly
  transitionCandidateStage(db, hrMgrReq, "APP-OP-1", {
    status: "ACCEPTED",
    transition_reason: "Candidate signed digital offer",
  });

  const appRecord = db
    .prepare(
      `SELECT a.*, j.title as job_title, j.department, j.salary_min as job_salary_min,
              j.employment_type_default as job_contract_type, j.target_work_center_id as job_work_center_id,
              pm.erp_role_id as pos_erp_role_id, pm.default_level as pos_default_level,
              pm.default_contract_type as pos_default_contract_type, pm.salary_band_min as pos_salary_band_min,
              pm.default_allowances as pos_default_allowances
       FROM hr_applications a
       JOIN hr_jobs j ON a.job_id = j.id
       LEFT JOIN hr_position_map pm ON j.position_id = pm.position_id
       WHERE a.id = 'APP-OP-1'`,
    )
    .get() as any;

  const onboardRes = await provisionEmployeeFromApplication(db, {
    application: appRecord,
    actor: "hrmanager",
    role: "OPERATOR",
    work_center_id: "WC-PRESS-01",
    nik_ktp: "3510010101950001",
  });

  assert.equal(onboardRes.status, "ONBOARDING");
  assert.equal(onboardRes.work_center_id, "WC-PRESS-01");
  assert.equal(onboardRes.job_auto_closed, true, "Vacancy should auto-close when hired_count reaches quota");
  assert.equal(onboardRes.initial_kpi_created, true);

  // Check salary persisted accurately (never hardcoded 5M)
  const sal = db.prepare("SELECT * FROM hr_salaries WHERE employee_username = ?").get(onboardRes.username) as any;
  assert.equal(Number(sal.basic_salary), 6200000);
  assert.equal(Number(sal.allowances), 750000);

  // Check OPERATOR synced into production_manpower with work_center_id assigned during onboarding
  const mp = db.prepare("SELECT * FROM production_manpower WHERE user_username = ?").get(onboardRes.username) as any;
  assert.ok(mp, "OPERATOR role must be synced into production_manpower");
  assert.equal(mp.work_center_id, "WC-PRESS-01");

  // Check KPI scale fix: overall_score must be strictly <= 5.0
  const kpi = db.prepare("SELECT * FROM hr_kpis WHERE employee_username = ?").get(onboardRes.username) as any;
  assert.ok(kpi.overall_score > 0 && kpi.overall_score <= 5.0, `Expected KPI <= 5.0, got ${kpi.overall_score}`);

  // Check vacancy closed automatically
  const job = db.prepare("SELECT status, hired_count FROM hr_jobs WHERE id = 'JOB-OP-1'").get() as any;
  assert.equal(job.status, "CLOSED");
  assert.equal(job.hired_count, 1);

  // Check onboarding tasks completion promotes ONBOARDING -> ACTIVE automatically
  const tasks = db.prepare("SELECT id FROM hr_onboarding_tasks WHERE application_id = 'APP-OP-1'").all() as Array<{ id: string }>;
  assert.ok(tasks.length >= 3);
  for (let i = 0; i < tasks.length; i++) {
    const toggle = toggleOnboardingTaskStatus(db, tasks[i].id, true, "hrmanager");
    assert.equal(toggle.application_activated, i === tasks.length - 1);
  }
  const activeApp = db.prepare("SELECT status FROM hr_applications WHERE id = 'APP-OP-1'").get() as any;
  assert.equal(activeApp.status, "ACTIVE");
});

test("Sprint 4: Careers OTP authentication and Recruitment Analytics accuracy", async () => {
  const db = createTestRecruitmentDb();
  db.prepare(
    `INSERT INTO hr_applications (id, job_id, name, email, phone, status, source_channel)
     VALUES ('APP-OTP-1', 'JOB-LEGACY-1', 'Dian Putri', 'dian.putri@example.com', '081277778888', 'INTERVIEW', 'REFERRAL')`,
  ).run();

  const reqRes = await requestCareerPortalOtp(db, {
    channel: "EMAIL",
    target: "dian.putri@example.com",
  });
  assert.ok(reqRes.challenge_id);
  assert.ok(reqRes.preview_code, "Test environment OTP delivery should expose dev preview_code");

  const verifyRes = verifyCareerPortalOtp(db, {
    challenge_id: reqRes.challenge_id,
    channel: "EMAIL",
    target: "dian.putri@example.com",
    otp_code: String(reqRes.preview_code),
  });
  assert.ok(verifyRes.session_token.startsWith("CSESS-"));
  assert.equal(verifyRes.applications.length, 1);
  assert.equal(verifyRes.applications[0].id, "APP-OTP-1");

  const analytics = buildRecruitmentAnalytics(db);
  assert.equal(analytics.summary.totalApplicants, 1);
  assert.equal(analytics.sources.find((s) => s.source === "REFERRAL")?.count, 1);
  assert.equal(analytics.funnel.find((f) => f.stage === "INTERVIEW")?.count, 1);

  // Also sanity-check shared normalization helpers
  assert.equal(normalizeRecruitmentStatus("offer_made"), "OFFERED");
  assert.equal(normalizeScoreToFiveScale(90), 4.5);
  assert.equal(normalizeScoreToHundredScale(4.5), 90);
});
