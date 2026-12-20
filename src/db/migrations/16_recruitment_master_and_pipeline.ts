import { safeExec } from "./runner.ts";

/**
 * Migration 16: Recruitment Overhaul
 * - Master `hr_positions` + `hr_position_map` single source of truth
 * - Expanded `hr_jobs` (`DRAFT`, `PUBLISHED`, `OPEN`, `CLOSED`, `position_id`, `grade_level`, `work_schedule`, `salary_override_reason`, `target_join_date`)
 * - Expanded `hr_applications` state machine (`APPLIED`, `SCREENING`, `SHORTLISTED`, `INTERVIEW`, `OFFER_MADE`, `OFFERED`, `ACCEPTED`, `HIRED`, `ONBOARDING`, `ACTIVE`, `REJECTED`, `OFFER_DECLINED`, `WITHDRAWN`, `BLACKLISTED`)
 * - Onboarding task checklists (`hr_onboarding_tasks`)
 * - Careers OTP auth (`career_candidate_otps`, `career_candidate_sessions`)
 * - Employee referral tracking (`hr_referral_links`)
 */
export function runRecruitmentOverhaulMigrations(db: any) {
  // 1. Master Positions & Position Mapping Bridge
  db.exec(`
    CREATE TABLE IF NOT EXISTS hr_positions (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      description_template TEXT NOT NULL DEFAULT '',
      requirements_template TEXT NOT NULL DEFAULT '[]',
      benefits_template TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS hr_position_map (
      id TEXT PRIMARY KEY,
      position_id TEXT UNIQUE NOT NULL,
      default_department TEXT NOT NULL,
      default_grade TEXT NOT NULL DEFAULT 'G2',
      default_level TEXT NOT NULL DEFAULT 'STAFF',
      default_contract_type TEXT NOT NULL DEFAULT 'PKWT',
      default_work_schedule TEXT NOT NULL DEFAULT 'Full-time',
      salary_band_min REAL NOT NULL DEFAULT 4500000,
      salary_band_max REAL NOT NULL DEFAULT 7500000,
      default_allowances REAL NOT NULL DEFAULT 500000,
      erp_role_id TEXT NOT NULL DEFAULT 'PRODUCTION',
      payroll_component_set TEXT NOT NULL DEFAULT 'OFFICE_REGULAR',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (position_id) REFERENCES hr_positions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS hr_onboarding_tasks (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL,
      employee_username TEXT NOT NULL,
      category TEXT NOT NULL,
      task_title TEXT NOT NULL,
      assigned_to_role TEXT NOT NULL,
      status TEXT CHECK(status IN ('PENDING', 'COMPLETED')) DEFAULT 'PENDING',
      completed_by TEXT,
      completed_at DATETIME,
      due_date TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS career_candidate_otps (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      target_raw TEXT NOT NULL,
      target_normalized TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at DATETIME NOT NULL,
      consumed_at DATETIME,
      requester_ip TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS career_candidate_sessions (
      id TEXT PRIMARY KEY,
      email_normalized TEXT,
      phone_normalized TEXT,
      target_normalized TEXT NOT NULL,
      auth_channel TEXT NOT NULL,
      token_expires_at DATETIME NOT NULL,
      revoked_at DATETIME,
      last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS hr_referral_links (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      job_id TEXT NOT NULL,
      referrer_username TEXT NOT NULL,
      referrer_name TEXT,
      forum_post_id TEXT,
      clicks INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 2. Rebuild `hr_jobs` if CHECK constraint restricts status to ('OPEN', 'CLOSED')
  try {
    const jobSchema = db
      .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='hr_jobs'")
      .get() as { sql?: string } | undefined;
    const needsJobRebuild =
      jobSchema?.sql &&
      jobSchema.sql.includes("CHECK(status IN ('OPEN', 'CLOSED'))") &&
      !jobSchema.sql.includes("'PUBLISHED'");

    if (needsJobRebuild) {
      db.pragma("foreign_keys = OFF");
      db.transaction(() => {
        db.exec(`
          CREATE TABLE hr_jobs_v2 (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            department TEXT NOT NULL,
            location TEXT DEFAULT 'Head Office',
            status TEXT CHECK(status IN ('DRAFT', 'PUBLISHED', 'OPEN', 'CLOSED')) DEFAULT 'DRAFT',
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
            closing_date TEXT,
            position_id TEXT,
            grade_level TEXT DEFAULT 'G2',
            work_schedule TEXT DEFAULT 'Full-time',
            salary_override_reason TEXT,
            target_join_date TEXT
          );
          INSERT INTO hr_jobs_v2 (
            id, title, department, location, status, type, description, requirements, benefits,
            salary_string, pamphlet_bg_color, pamphlet_accent_color, created_at, archived_at,
            headcount_quota, hired_count, salary_min, salary_max, employment_type_default,
            target_work_center_id, closing_date
          )
          SELECT
            id, title, department, location, status, type, description, requirements, benefits,
            salary_string, pamphlet_bg_color, pamphlet_accent_color, created_at, archived_at,
            COALESCE(headcount_quota, 1), COALESCE(hired_count, 0), COALESCE(salary_min, 0),
            COALESCE(salary_max, 0), COALESCE(employment_type_default, 'PKWT'),
            target_work_center_id, closing_date
          FROM hr_jobs;
          DROP TABLE hr_jobs;
          ALTER TABLE hr_jobs_v2 RENAME TO hr_jobs;
        `);
      })();
      db.pragma("foreign_keys = ON");
    }
  } catch (err) {
    console.warn("[Migration 16] hr_jobs rebuild warning:", err);
    db.pragma("foreign_keys = ON");
  }

  safeExec(db, "ALTER TABLE hr_jobs ADD COLUMN position_id TEXT;");
  safeExec(db, "ALTER TABLE hr_jobs ADD COLUMN grade_level TEXT DEFAULT 'G2';");
  safeExec(db, "ALTER TABLE hr_jobs ADD COLUMN work_schedule TEXT DEFAULT 'Full-time';");
  safeExec(db, "ALTER TABLE hr_jobs ADD COLUMN salary_override_reason TEXT;");
  safeExec(db, "ALTER TABLE hr_jobs ADD COLUMN target_join_date TEXT;");

  // 3. Rebuild `hr_applications` if CHECK constraint restricts status to legacy 6 statuses
  try {
    const appSchema = db
      .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='hr_applications'")
      .get() as { sql?: string } | undefined;
    const needsAppRebuild =
      appSchema?.sql &&
      !appSchema.sql.includes("'SHORTLISTED'") &&
      !appSchema.sql.includes("'ONBOARDING'");

    if (needsAppRebuild) {
      db.pragma("foreign_keys = OFF");
      db.transaction(() => {
        db.exec(`
          CREATE TABLE hr_applications_v2 (
            id TEXT PRIMARY KEY,
            job_id TEXT NOT NULL,
            name TEXT NOT NULL,
            email TEXT NOT NULL,
            phone TEXT NOT NULL,
            linkedin_url TEXT,
            experience TEXT,
            resume_text TEXT,
            status TEXT CHECK(status IN (
              'APPLIED', 'SCREENING', 'SHORTLISTED', 'INTERVIEW',
              'OFFER_MADE', 'OFFERED', 'ACCEPTED', 'HIRED', 'ONBOARDING', 'ACTIVE',
              'REJECTED', 'OFFER_DECLINED', 'WITHDRAWN', 'BLACKLISTED'
            )) DEFAULT 'APPLIED',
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
            stage_entered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            sla_due_at DATETIME,
            rejection_reason TEXT,
            rejection_stage TEXT,
            last_transition_reason TEXT,
            last_transition_by TEXT,
            offer_letter_status TEXT DEFAULT 'DRAFT',
            offer_authorized_by TEXT,
            offer_authorized_at DATETIME,
            offer_stamp_hash TEXT,
            talent_pool_status TEXT DEFAULT 'NONE',
            skill_tags TEXT DEFAULT '[]',
            source_channel TEXT DEFAULT 'CAREERS_DIRECT',
            referral_employee_username TEXT,
            referral_code TEXT,
            hired_user_id TEXT,
            hired_username TEXT,
            work_center_id TEXT,
            FOREIGN KEY (job_id) REFERENCES hr_jobs(id) ON DELETE CASCADE
          );
          INSERT INTO hr_applications_v2 (
            id, job_id, name, email, phone, linkedin_url, experience, resume_text, status,
            applied_at, notes, onboarding_token, token_used, archived_at,
            interview_date, interviewer_name, score_technical, score_communication,
            score_reliability, score_culture_fit, interview_overall_score,
            offered_basic_salary, offered_allowances, contract_type, contract_duration_months,
            planned_join_date, nik_ktp, npwp, ptkp_status, bank_name, bank_account_number
          )
          SELECT
            id, job_id, name, email, phone, linkedin_url, experience, resume_text, status,
            applied_at, notes, onboarding_token, COALESCE(token_used, 0), archived_at,
            interview_date, interviewer_name, COALESCE(score_technical, 0), COALESCE(score_communication, 0),
            COALESCE(score_reliability, 0), COALESCE(score_culture_fit, 0), COALESCE(interview_overall_score, 0),
            COALESCE(offered_basic_salary, 0), COALESCE(offered_allowances, 0), COALESCE(contract_type, 'PKWT'),
            COALESCE(contract_duration_months, 12), planned_join_date, nik_ktp, npwp,
            COALESCE(ptkp_status, 'TK/0'), bank_name, bank_account_number
          FROM hr_applications;
          DROP TABLE hr_applications;
          ALTER TABLE hr_applications_v2 RENAME TO hr_applications;
        `);
      })();
      db.pragma("foreign_keys = ON");
    }
  } catch (err) {
    console.warn("[Migration 16] hr_applications rebuild warning:", err);
    db.pragma("foreign_keys = ON");
  }

  // Ensure new application columns exist if table already existed in v2 shape
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN stage_entered_at DATETIME DEFAULT CURRENT_TIMESTAMP;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN sla_due_at DATETIME;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN rejection_reason TEXT;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN rejection_stage TEXT;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN last_transition_reason TEXT;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN last_transition_by TEXT;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN offer_letter_status TEXT DEFAULT 'DRAFT';");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN offer_authorized_by TEXT;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN offer_authorized_at DATETIME;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN offer_stamp_hash TEXT;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN talent_pool_status TEXT DEFAULT 'NONE';");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN skill_tags TEXT DEFAULT '[]';");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN source_channel TEXT DEFAULT 'CAREERS_DIRECT';");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN referral_employee_username TEXT;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN referral_code TEXT;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN hired_user_id TEXT;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN hired_username TEXT;");
  safeExec(db, "ALTER TABLE hr_applications ADD COLUMN work_center_id TEXT;");

  // Backfill `stage_entered_at` & `sla_due_at` cleanly for existing active rows
  safeExec(
    db,
    `UPDATE hr_applications
     SET stage_entered_at = COALESCE(stage_entered_at, applied_at, CURRENT_TIMESTAMP),
         sla_due_at = COALESCE(sla_due_at, datetime(COALESCE(applied_at, CURRENT_TIMESTAMP), '+48 hours'))
     WHERE stage_entered_at IS NULL OR sla_due_at IS NULL;`,
  );

  // Indexes
  safeExec(db, "CREATE INDEX IF NOT EXISTS idx_hr_positions_code ON hr_positions(code);");
  safeExec(db, "CREATE INDEX IF NOT EXISTS idx_hr_pos_map_pos ON hr_position_map(position_id);");
  safeExec(db, "CREATE INDEX IF NOT EXISTS idx_hr_jobs_pos_status ON hr_jobs(position_id, status);");
  safeExec(db, "CREATE INDEX IF NOT EXISTS idx_hr_apps_status_sla ON hr_applications(status, sla_due_at);");
  safeExec(db, "CREATE INDEX IF NOT EXISTS idx_hr_apps_email ON hr_applications(email);");
  safeExec(db, "CREATE INDEX IF NOT EXISTS idx_hr_apps_talent ON hr_applications(talent_pool_status);");
  safeExec(db, "CREATE INDEX IF NOT EXISTS idx_hr_onboard_app ON hr_onboarding_tasks(application_id, status);");
  safeExec(db, "CREATE INDEX IF NOT EXISTS idx_career_otp_target ON career_candidate_otps(target_normalized, created_at);");
  safeExec(db, "CREATE INDEX IF NOT EXISTS idx_hr_referral_code ON hr_referral_links(code, job_id);");

  // 4. Seed Default Manufacturing & Corporate Position Blueprints
  const seedPositions: Array<{
    id: string;
    code: string;
    title: string;
    desc: string;
    reqs: string[];
    bens: string[];
    dept: string;
    grade: string;
    level: string;
    contract: string;
    schedule: string;
    minSal: number;
    maxSal: number;
    allowances: number;
    erpRole: string;
    compSet: string;
  }> = [
    {
      id: "POS-OP-VIBRO",
      code: "PROD-OP-01",
      title: "Operator Produksi Vibro & Hydraulic Press",
      desc: "Mengoperasikan mesin press hidraulik paving & batako sesuai target batch harian, menjaga kualitas dimensi serta kepatuhan standar K3 lantai produksi.",
      reqs: [
        "Pengalaman minimal 1 tahun mengoperasikan mesin press atau manufaktur beton",
        "Memahami dasar perawatan harian mesin dan keselamatan kerja (HSE)",
        "Siap bekerja dalam sistem shift pabrik di Gambiran, Banyuwangi",
      ],
      bens: [
        "BPJS Kesehatan & Ketenagakerjaan penuh",
        "Tunjangan shift, uang makan & insentif target output produksi",
      ],
      dept: "PRODUCTION",
      grade: "G1",
      level: "STAFF",
      contract: "PKWT",
      schedule: "Shift Worker",
      minSal: 4200000,
      maxSal: 5600000,
      allowances: 650000,
      erpRole: "OPERATOR",
      compSet: "PLANT_SHIFT_OPERATOR",
    },
    {
      id: "POS-PROD-SPV",
      code: "PROD-SPV-01",
      title: "Supervisor Lantai Produksi & Batching",
      desc: "Mengkoordinasikan lini produksi, validasi Work Order Ticket (WOT), pemenuhan KPI output harian, dan pemantauan efisiensi work center.",
      reqs: [
        "Minimal D3/S1 Teknik Sipil/Industri atau pengalaman 3 tahun sebagai leader pabrik",
        "Terbiasa mengelola jadwal shift, absensi tim, dan pengendalian scrap",
      ],
      bens: [
        "Gaji kompetitif sesuai grade & tunjangan jabatan struktural",
        "BPJS lengkap dan bonus pencapaian Factory Factor KPI",
      ],
      dept: "PRODUCTION",
      grade: "G3",
      level: "SUPERVISOR",
      contract: "PKWTT",
      schedule: "Shift Worker",
      minSal: 6800000,
      maxSal: 9500000,
      allowances: 1200000,
      erpRole: "PRODUCTION",
      compSet: "PRODUCTION_SUPERVISORY",
    },
    {
      id: "POS-QA-INSP",
      code: "QA-INSP-01",
      title: "Quality Control Inspector & Lab Mutu",
      desc: "Melakukan inspeksi Incoming GRN, uji kuat tekan material beton, verifikasi In-Process WIP serta release Finished Goods (FGR).",
      reqs: [
        "Minimal SMK Teknik / D3 Teknik Sipil atau berpengalaman QC material konstruksi",
        "Teliti dalam pencatatan NCR dan pengukuran toleransi dimensi",
      ],
      bens: [
        "Tunjangan laboratorium & BPJS Kesehatan/TK",
        "Jenjang karir menuju QA Lead",
      ],
      dept: "QA_QC",
      grade: "G2",
      level: "STAFF",
      contract: "PKWT",
      schedule: "Shift Worker",
      minSal: 4800000,
      maxSal: 6800000,
      allowances: 700000,
      erpRole: "QA_QC",
      compSet: "QA_LAB_SPECIALIST",
    },
    {
      id: "POS-WH-ADM",
      code: "WH-ADM-01",
      title: "Admin Gudang & Pengendalian Material",
      desc: "Mengelola penerimaan barang (GRN), label QR lokasi rak, stock opname berkala, dan dispatch material ke lantai produksi.",
      reqs: [
        "Berpengalaman mengelola administrasi gudang atau sistem ERP inventori",
        "Jujur, teliti dalam rekonsiliasi stok fisik vs sistem",
      ],
      bens: [
        "BPJS Kesehatan & Ketenagakerjaan",
        "Tunjangan makan & operasional gudang",
      ],
      dept: "WAREHOUSE",
      grade: "G2",
      level: "STAFF",
      contract: "PKWT",
      schedule: "Full-time",
      minSal: 4500000,
      maxSal: 6200000,
      allowances: 500000,
      erpRole: "WAREHOUSE",
      compSet: "OFFICE_REGULAR",
    },
    {
      id: "POS-ENG-SPEC",
      code: "ENG-SPEC-01",
      title: "Engineering & BOM/BOP Process Specialist",
      desc: "Menyusun standar Bill of Materials (BOM), routing Bill of Processes (BOP), kalibrasi cycle time, dan perbaikan teknis produksi.",
      reqs: [
        "S1 Teknik Industri / Mesin / Sipil dengan kemampuan analisis proses",
        "Menguasai perancangan BOM dan evaluasi efisiensi lini produksi",
      ],
      bens: [
        "Skema PKWTT setelah evaluasi awal",
        "Tunjangan teknis & BPJS penuh",
      ],
      dept: "ENGINEERING",
      grade: "G3",
      level: "STAFF",
      contract: "PKWTT",
      schedule: "Full-time",
      minSal: 6000000,
      maxSal: 9000000,
      allowances: 900000,
      erpRole: "ENGINEERING",
      compSet: "OFFICE_REGULAR",
    },
    {
      id: "POS-SLS-EXEC",
      code: "SLS-EXEC-01",
      title: "Sales Executive & B2B Project Commercial",
      desc: "Mengembangkan prospek proyek konstruksi, menyusun quotation penawaran harga, serta menjaga kepuasan pengiriman pelanggan B2B.",
      reqs: [
        "Berpengalaman B2B sales bahan bangunan, proyek konstruksi, atau kontraktor",
        "Memiliki kemampuan negosiasi dan komunikasi persuasif",
      ],
      bens: [
        "Gaji pokok + komisi penjualan bulanan",
        "Tunjangan transport lapangan & BPJS",
      ],
      dept: "SALES",
      grade: "G2",
      level: "STAFF",
      contract: "PKWT",
      schedule: "Roster Field",
      minSal: 5000000,
      maxSal: 8000000,
      allowances: 1000000,
      erpRole: "SALES",
      compSet: "FIELD_COMMERCIAL",
    },
    {
      id: "POS-FIN-OFF",
      code: "FIN-OFF-01",
      title: "Finance, AR/AP & Payroll Officer",
      desc: "Mengelola penagihan piutang, verifikasi pembayaran vendor, pencatatan jurnal akuntansi, serta rekonsiliasi payroll bulanan.",
      reqs: [
        "S1 Akuntansi / Keuangan dengan pemahaman perpajakan PPh 21 & PPN",
        "Terbiasa melakukan book closing bulanan secara akurat",
      ],
      bens: [
        "Gaji pokok sesuai grade & tunjangan keahlian",
        "BPJS Kesehatan & Ketenagakerjaan",
      ],
      dept: "FINANCE",
      grade: "G3",
      level: "STAFF",
      contract: "PKWTT",
      schedule: "Full-time",
      minSal: 5500000,
      maxSal: 8500000,
      allowances: 750000,
      erpRole: "FINANCE",
      compSet: "OFFICE_REGULAR",
    },
    {
      id: "POS-HR-GEN",
      code: "HR-GEN-01",
      title: "Human Resources & Talent Acquisition Staff",
      desc: "Menjalankan rekrutmen end-to-end, pengelolaan absensi & cuti, administrasi kontrak PKWT/PKWTT, dan koordinasi program onboarding.",
      reqs: [
        "S1 Psikologi / Manajemen SDM dengan pemahaman ketenagakerjaan Indonesia",
        "Terbiasa menangani proses rekrutmen hingga payroll requisition",
      ],
      bens: [
        "Tunjangan reguler & BPJS lengkap",
        "Pengembangan karir HRIS corporate",
      ],
      dept: "HR",
      grade: "G2",
      level: "STAFF",
      contract: "PKWTT",
      schedule: "Full-time",
      minSal: 5000000,
      maxSal: 7200000,
      allowances: 650000,
      erpRole: "HR",
      compSet: "OFFICE_REGULAR",
    },
  ];

  const insertPosStmt = db.prepare(`
    INSERT OR IGNORE INTO hr_positions (
      id, code, title, description_template, requirements_template, benefits_template, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, 1)
  `);

  const insertMapStmt = db.prepare(`
    INSERT OR IGNORE INTO hr_position_map (
      id, position_id, default_department, default_grade, default_level,
      default_contract_type, default_work_schedule, salary_band_min, salary_band_max,
      default_allowances, erp_role_id, payroll_component_set
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const p of seedPositions) {
    insertPosStmt.run(
      p.id,
      p.code,
      p.title,
      p.desc,
      JSON.stringify(p.reqs),
      JSON.stringify(p.bens),
    );
    insertMapStmt.run(
      `PMAP-${p.id}`,
      p.id,
      p.dept,
      p.grade,
      p.level,
      p.contract,
      p.schedule,
      p.minSal,
      p.maxSal,
      p.allowances,
      p.erpRole,
      p.compSet,
    );
  }

  // 5. Idempotent backfill of existing `hr_jobs` rows without `position_id`
  try {
    const legacyJobs = db
      .prepare("SELECT * FROM hr_jobs WHERE position_id IS NULL OR position_id = ''")
      .all() as any[];

    for (const job of legacyJobs) {
      const lowerTitle = String(job.title || "").toLowerCase();
      const match = seedPositions.find(
        (p) =>
          p.title.toLowerCase() === lowerTitle ||
          (p.dept === String(job.department || "").toUpperCase() &&
            (lowerTitle.includes("operator") ? p.erpRole === "OPERATOR" : true)),
      );

      if (match) {
        db.prepare(
          `UPDATE hr_jobs
           SET position_id = ?,
               grade_level = ?,
               work_schedule = COALESCE(NULLIF(work_schedule, ''), type, ?)
           WHERE id = ?`,
        ).run(match.id, match.grade, match.schedule, job.id);
      } else {
        const cleanSlug = String(job.title || job.id)
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, "-")
          .slice(0, 16);
        const autoPosId = `POS-LEG-${cleanSlug || job.id}`;
        const deptUpper = String(job.department || "PRODUCTION").toUpperCase();
        const inferredRole =
          lowerTitle.includes("operator") && deptUpper === "PRODUCTION"
            ? "OPERATOR"
            : deptUpper;
        const salMin = Number(job.salary_min) > 0 ? Number(job.salary_min) : 5000000;
        const salMax = Math.max(salMin, Number(job.salary_max) || salMin + 2000000);

        insertPosStmt.run(
          autoPosId,
          `LEG-${cleanSlug || job.id}`,
          job.title || "Legacy Position",
          job.description || "",
          job.requirements || "[]",
          job.benefits || "[]",
        );
        insertMapStmt.run(
          `PMAP-${autoPosId}`,
          autoPosId,
          deptUpper,
          "G2",
          "STAFF",
          job.employment_type_default || "PKWT",
          job.type || "Full-time",
          salMin,
          salMax,
          500000,
          inferredRole,
          inferredRole === "OPERATOR" ? "PLANT_SHIFT_OPERATOR" : "OFFICE_REGULAR",
        );

        db.prepare(
          `UPDATE hr_jobs
           SET position_id = ?,
               grade_level = COALESCE(NULLIF(grade_level, ''), 'G2'),
               work_schedule = COALESCE(NULLIF(work_schedule, ''), type, 'Full-time')
           WHERE id = ?`,
        ).run(autoPosId, job.id);
      }
    }
  } catch (backfillErr) {
    console.warn("[Migration 16] Legacy hr_jobs backfill warning:", backfillErr);
  }
}
