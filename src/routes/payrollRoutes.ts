import { isValidDailyAuthKey } from "../utils/auth.ts";
import { Router } from "express";
import db from "../db/database.ts";
import { requireRole, getActor } from "../middleware/auth.ts";
import { logAudit } from "../utils/audit.ts";
import {
  preparePayrollPeriodData,
  sanitizeAndComputePrqLines,
  createVersionedPayrollRunFromOrder,
} from "../services/payrollRunService.ts";
import { assertAccountingPeriodOpen } from "../utils/accountingBridge.ts";
import {
  assertClosingWindowOpen,
  evaluateClosingWindow,
  resolvePeriodKey,
  backfillPayrollPeriodKeys,
} from "../utils/bookClosingCalculator.ts";
import bcrypt from "bcrypt";
import crypto from "crypto";

export const router = Router();

    router.get(
      "/api/hr/payroll-requisitions",
      requireRole(["HR", "FINANCE", "FC", "BOD"]),
      (req, res) => {
        try {
          backfillPayrollPeriodKeys(db);
          const reqs = db
            .prepare(
              "SELECT * FROM payroll_requisitions ORDER BY created_at DESC",
            )
            .all();
          res.json(reqs);
        } catch (e: any) {
          console.error("Fetch PRq failed:", e);
          res.status(500).json({ error: "Failed to fetch payroll requisitions" });
        }
      },
    );

    router.get(
      "/api/hr/payroll-requisitions/:id",
      requireRole(["HR", "FINANCE", "FC", "BOD"]),
      (req, res) => {
        try {
          const row = db
            .prepare("SELECT * FROM payroll_requisitions WHERE id = ?")
            .get(req.params.id) as any;
          if (!row) {
            return res.status(404).json({ error: "Payroll requisition not found" });
          }
          let details = [];
          try {
            details = JSON.parse(row.details_json || "[]");
          } catch (err) {
            details = [];
          }
          res.json({ ...row, details });
        } catch (e: any) {
          console.error("Fetch single PRq failed:", e);
          res.status(500).json({ error: "Failed to fetch payroll requisition" });
        }
      },
    );

    router.post(
      "/api/hr/payroll-requisitions/prepare",
      requireRole(["HR", "FINANCE", "FC"]),
      (req, res) => {
        try {
          const month = Number(req.body.month) || (new Date().getMonth() + 1);
          const year = Number(req.body.year) || new Date().getFullYear();
          const prepared = preparePayrollPeriodData(db, { month, year });
          res.json(prepared);
        } catch (e: any) {
          console.error("Prepare PRq failed:", e);
          res.status(500).json({ error: "Failed to prepare payroll requisition" });
        }
      },
    );

    router.post(
      "/api/hr/payroll-requisitions",
      requireRole(["HR", "FINANCE", "FC"]),
      (req, res) => {
        try {
          const { period_month, period_year, notes, details, submit } = req.body;
          const pMonth = Number(period_month) || new Date().getMonth() + 1;
          const pYear = Number(period_year) || new Date().getFullYear();

          const monthNames = [
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December"
          ];
          const periodName = `${monthNames[pMonth - 1] || pMonth} ${pYear}`;
          const periodKey = resolvePeriodKey(pMonth, pYear, periodName);

          // Strict 15th-24th monthly closing window & accounting period open check
          assertClosingWindowOpen();
          assertAccountingPeriodOpen(db, `${periodKey}-01`);

          const existing = db
            .prepare(
              "SELECT id, requisition_number, status FROM payroll_requisitions WHERE (period_key = ? OR (period_month = ? AND period_year = ?)) AND status NOT IN ('REJECTED', 'CANCELLED') LIMIT 1",
            )
            .get(periodKey, pMonth, pYear) as any;

          if (existing) {
            return res.status(400).json({
              error: `Payroll Requisition untuk periode ${periodName} sudah terdaftar (${existing.requisition_number} - Status: ${existing.status}). Silakan edit dokumen tersebut.`,
            });
          }

          const userEmail = getActor(req);

          if (submit && (!req.body.pin || !isValidDailyAuthKey(userEmail, req.body.pin))) {
            return res.status(400).json({
              error: "PIN Otorisasi / Auth Key Harian wajib diisi dan valid saat mengajukan PRq.",
            });
          }

          const id = "PRQ-" + Date.now() + "-" + Math.floor(1000 + Math.random() * 9000);
          const reqNum = `PRQ/HR/${pYear}/${String(pMonth).padStart(2, "0")}/${Math.floor(100 + Math.random() * 900)}`;

          const computed = sanitizeAndComputePrqLines(db, {
            month: pMonth,
            year: pYear,
            rawDetails: details || [],
            enforceStrict: Boolean(submit),
          });

          if (submit && computed.rulesetErrors.length > 0) {
            return res.status(422).json({
              error: `RULESET_INCOMPLETE: ${computed.rulesetErrors.join("; ")}`,
              code: "RULESET_INCOMPLETE",
              ruleset_errors: computed.rulesetErrors,
            });
          }

          const {
            sanitizedDetails,
            totalGross,
            totalDeductions,
            totalNet,
            totalDirectLabor,
            totalOpex,
          } = computed;

          const status = submit ? "SUBMITTED" : "DRAFT";
          const submittedAt = submit ? new Date().toISOString() : null;

          db.prepare(
            `
            INSERT INTO payroll_requisitions (
              id, requisition_number, period_month, period_year, period_name, period_key,
              submitted_by, submitted_at, status, total_gross, total_deductions,
              total_net, notes, details_json, total_direct_labor, total_opex
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          ).run(
            id,
            reqNum,
            pMonth,
            pYear,
            periodName,
            periodKey,
            userEmail,
            submittedAt,
            status,
            totalGross,
            totalDeductions,
            totalNet,
            notes || "",
            JSON.stringify(sanitizedDetails),
            totalDirectLabor,
            totalOpex,
          );

          logAudit(
            userEmail,
            submit ? "SUBMIT_PAYROLL_REQUISITION" : "CREATE_PAYROLL_REQUISITION",
            "HR",
            id,
            `Created Payroll Requisition ${reqNum} (${periodName}) - Total Net: ${totalNet}`,
          );

          res.json({
            success: true,
            id,
            period_key: periodKey,
            requisition_number: reqNum,
            status,
            total_net: totalNet,
          });
        } catch (e: any) {
          console.error("Create PRq failed:", e);
          const msg = e?.message || "Failed to create payroll requisition";
          res.status(msg.startsWith("CLOSING_WINDOW_LOCKED") ? 403 : msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    router.put(
      "/api/hr/payroll-requisitions/:id",
      requireRole(["HR", "FINANCE", "FC"]),
      (req, res) => {
        try {
          const { notes, details, submit } = req.body;
          const prq = db
            .prepare("SELECT * FROM payroll_requisitions WHERE id = ?")
            .get(req.params.id) as any;

          if (!prq) return res.status(404).json({ error: "PRq not found" });

          const periodKey = prq.period_key || resolvePeriodKey(prq.period_month, prq.period_year, prq.period_name);
          assertClosingWindowOpen();
          assertAccountingPeriodOpen(db, `${periodKey}-01`);

          const computed = sanitizeAndComputePrqLines(db, {
            month: Number(prq.period_month) || new Date().getMonth() + 1,
            year: Number(prq.period_year) || new Date().getFullYear(),
            rawDetails: details || [],
            enforceStrict: Boolean(submit),
          });

          if (submit && computed.rulesetErrors.length > 0) {
            return res.status(422).json({
              error: `RULESET_INCOMPLETE: ${computed.rulesetErrors.join("; ")}`,
              code: "RULESET_INCOMPLETE",
              ruleset_errors: computed.rulesetErrors,
            });
          }

          const {
            sanitizedDetails,
            totalGross,
            totalDeductions,
            totalNet,
            totalDirectLabor,
            totalOpex,
          } = computed;

          const status = submit ? "SUBMITTED" : "DRAFT";
          const userEmail = getActor(req);

          if (submit && (!req.body.pin || !isValidDailyAuthKey(userEmail, req.body.pin))) {
            return res.status(400).json({
              error: "PIN Otorisasi / Auth Key Harian wajib diisi dan valid saat mengajukan PRq.",
            });
          }

          db.prepare(
            `
            UPDATE payroll_requisitions
            SET notes = ?,
                details_json = ?,
                period_key = ?,
                total_gross = ?,
                total_deductions = ?,
                total_net = ?,
                total_direct_labor = ?,
                total_opex = ?,
                status = ?,
                submitted_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE submitted_at END,
                rejection_reason = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `,
          ).run(
            notes || "",
            JSON.stringify(sanitizedDetails),
            periodKey,
            totalGross,
            totalDeductions,
            totalNet,
            totalDirectLabor,
            totalOpex,
            status,
            submit ? 1 : 0,
            req.params.id,
          );

          logAudit(
            userEmail,
            "UPDATE_PAYROLL_REQUISITION",
            "HR",
            req.params.id,
            `Updated PRq ${prq.requisition_number} to status ${status}`,
          );

          res.json({ success: true, status });
        } catch (e: any) {
          console.error("Update PRq failed:", e);
          const msg = e?.message || "Failed to update payroll requisition";
          res.status(msg.startsWith("CLOSING_WINDOW_LOCKED") ? 403 : msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    router.post(
      "/api/hr/payroll-requisitions/:id/reject",
      requireRole(["FC", "FINANCE", "BOD", "HR", "ADMIN"]),
      (req, res) => {
        try {
          const reasonText = req.body.rejection_reason || req.body.reason;
          if (!reasonText) {
            return res.status(400).json({ error: "Alasan penolakan harus diisi." });
          }

          db.prepare(
            `
            UPDATE payroll_requisitions
            SET status = 'REJECTED',
                rejection_reason = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `,
          ).run(reasonText, req.params.id);

          res.json({ success: true, message: "Pengajuan PRq berhasil ditolak." });
        } catch (e: any) {
          console.error("Reject PRq failed:", e);
          res.status(500).json({ error: "Failed to reject payroll requisition" });
        }
      },
    );

    router.post(
      "/api/hr/payroll-requisitions/:id/cancel",
      requireRole(["HR", "FINANCE", "FC", "BOD", "ADMIN"]),
      (req, res) => {
        try {
          const userEmail = getActor(req);
          const { pin } = req.body;
          if (pin && !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({
              error: "PIN Otorisasi / Auth Key Harian tidak valid.",
            });
          }

          const reasonText = req.body.cancel_reason || req.body.reason || "Dibatalkan oleh HR/Pemohon";
          const prq = db
            .prepare("SELECT * FROM payroll_requisitions WHERE id = ?")
            .get(req.params.id) as any;

          if (!prq) {
            return res.status(404).json({ error: "PRq tidak ditemukan." });
          }
          if (prq.status === "CONVERTED") {
            return res.status(400).json({
              error: "PRq yang sudah diterbitkan ke order pencairan Finance tidak dapat dibatalkan.",
            });
          }

          db.prepare(
            `
            UPDATE payroll_requisitions
            SET status = 'CANCELLED',
                rejection_reason = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `,
          ).run(`[CANCELED] ${reasonText}`, req.params.id);

          res.json({ success: true, message: "Pengajuan PRq berhasil dibatalkan." });
        } catch (e: any) {
          console.error("Cancel PRq failed:", e);
          res.status(500).json({ error: "Gagal membatalkan pengajuan PRq" });
        }
      },
    );

    router.delete(
      "/api/hr/payroll-requisitions/:id",
      requireRole(["HR", "FINANCE", "FC", "BOD", "ADMIN"]),
      (req, res) => {
        try {
          const prq = db
            .prepare("SELECT * FROM payroll_requisitions WHERE id = ?")
            .get(req.params.id) as any;

          if (!prq) {
            return res.status(404).json({ error: "PRq tidak ditemukan." });
          }

          if (prq.status !== "DRAFT" && prq.status !== "CANCELLED" && prq.status !== "REJECTED") {
            return res.status(400).json({
              error: "Hanya Draf atau PRq yang Dibatalkan/Ditolak yang dapat dihapus dari basis data.",
            });
          }

          db.prepare("DELETE FROM payroll_requisitions WHERE id = ?").run(req.params.id);
          res.json({ success: true, message: "Pengajuan PRq berhasil dihapus." });
        } catch (e: any) {
          console.error("Delete PRq failed:", e);
          res.status(500).json({ error: "Gagal menghapus pengajuan PRq" });
        }
      },
    );

    router.post(
      "/api/hr/payroll-requisitions/:id/convert",
      requireRole(["FC", "FINANCE", "BOD"]),
      (req, res) => {
        try {
          const { pin } = req.body;
          const userEmail = getActor(req);

          // Strict Closing Window 15-24 & Mandatory Daily Auth PIN
          assertClosingWindowOpen();
          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "PIN Otorisasi Harian wajib diisi dan valid untuk menyetujui PRq." });
          }

          const prq = db
            .prepare("SELECT * FROM payroll_requisitions WHERE id = ?")
            .get(req.params.id) as any;

          if (!prq) {
            return res.status(404).json({ error: "Payroll requisition not found" });
          }
          if (prq.status !== "SUBMITTED" && prq.status !== "APPROVED") {
            return res.status(400).json({
              error: "Hanya pengajuan dengan status SUBMITTED yang dapat dikonversi ke Order Pencairan Finance.",
            });
          }

          const periodKey = prq.period_key || resolvePeriodKey(prq.period_month, prq.period_year, prq.period_name);
          assertAccountingPeriodOpen(db, `${periodKey}-01`);

          const payrollId = "PAY-" + Date.now() + "-" + Math.floor(1000 + Math.random() * 9000);
          const voucherNumber = `PDV/FIN/${prq.period_year}/${String(prq.period_month).padStart(2, "0")}/${Math.floor(100 + Math.random() * 900)}`;

          let details = [];
          try {
            details = JSON.parse(prq.details_json || "[]");
          } catch (e) {
            details = [];
          }

            let createdRun: { runId: string; runNumber: string; policyVersionId: string } | null = null;
            db.transaction(() => {
              // 1. Atomically mark PRq as CONVERTED first to guard against concurrent double-click conversion
              const updPrq = db
                .prepare(
                  "UPDATE payroll_requisitions SET status = 'CONVERTED', period_key = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('SUBMITTED', 'APPROVED')",
                )
                .run(periodKey, prq.id);

              if (updPrq.changes === 0) {
                throw new Error(
                  "Pengajuan PRq ini sudah dikonversi sebelumnya atau statusnya tidak valid.",
                );
              }

              // 2. Create Finance Payroll Disbursement Order (PDV) with canonical period_key
              db.prepare(
                `
                INSERT INTO finance_payroll (
                  id, prq_id, voucher_number, period_name, period_month, period_year, period_key,
                  total_amount, details_json, status, total_direct_labor, total_opex
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFTED', ?, ?)
              `,
              ).run(
                payrollId,
                prq.id,
                voucherNumber,
                prq.period_name,
                prq.period_month,
                prq.period_year,
                periodKey,
                prq.total_net,
                prq.details_json,
                prq.total_direct_labor || 0,
                prq.total_opex || 0,
              );

              // 3. Create versioned payroll_runs + payroll_earning_lines + labor_cost_allocations
              createdRun = createVersionedPayrollRunFromOrder(db, {
                payrollId,
                periodKey,
                periodMonth: Number(prq.period_month || 1),
                periodYear: Number(prq.period_year || new Date().getFullYear()),
                periodName: prq.period_name || periodKey,
                details,
                actor: userEmail,
                initialBankStatus: "PENDING",
              });

              // 4. Generate or update unpublished employee payslips without overwriting PAID payslips
              const findExistingUnpaidSlip = db.prepare(`
                SELECT id FROM hr_payslips
                WHERE LOWER(employee_username) = LOWER(?)
                  AND (period_key = ? OR LOWER(TRIM(period_month)) = LOWER(TRIM(?)))
                  AND status != 'PAID'
                  AND supersedes_payslip_id IS NULL
                LIMIT 1
              `);
              const updatePayslip = db.prepare(`
                UPDATE hr_payslips
                SET period_key = ?, basic_salary = ?, allowances = ?, deductions = ?, net_salary = ?,
                    status = 'PUBLISHED', payroll_run_id = ?, policy_version_id = ?
                WHERE id = ?
              `);
              const insertPayslip = db.prepare(`
                INSERT INTO hr_payslips (
                  id, employee_username, period_month, period_key,
                  basic_salary, allowances, deductions, net_salary, status,
                  payroll_run_id, policy_version_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PUBLISHED', ?, ?)
              `);

              details.forEach((d: any) => {
                const basicVal = d.basic_salary || 0;
                const allowVal = d.gross_pay ? d.gross_pay - basicVal : 0;
                const dedVal = d.total_deductions || 0;
                const netVal = d.net_pay || 0;

                const existingSlip = findExistingUnpaidSlip.get(
                  d.username,
                  periodKey,
                  prq.period_name,
                ) as any;
                if (existingSlip) {
                  updatePayslip.run(
                    periodKey,
                    basicVal,
                    allowVal,
                    dedVal,
                    netVal,
                    createdRun!.runId,
                    createdRun!.policyVersionId,
                    existingSlip.id,
                  );
                } else {
                  const slipId =
                    "SLIP-" +
                    Math.random().toString(36).substr(2, 9).toUpperCase();
                  insertPayslip.run(
                    slipId,
                    d.username,
                    prq.period_name,
                    periodKey,
                    basicVal,
                    allowVal,
                    dedVal,
                    netVal,
                    createdRun!.runId,
                    createdRun!.policyVersionId,
                  );
                }
              });

              logAudit(
                userEmail,
                "CONVERT_PRQ_TO_PAYROLL_ORDER",
                "FINANCE",
                payrollId,
                `Converted PRq ${prq.requisition_number} to Finance Order ${voucherNumber} (${createdRun.runNumber})`,
              );
            })();

            res.json({
              success: true,
              id: payrollId,
              payroll_run_id: (createdRun as any)?.runId,
              payroll_run_number: (createdRun as any)?.runNumber,
              period_key: periodKey,
              voucher_number: voucherNumber,
              total_amount: prq.total_net,
            });
        } catch (e: any) {
          console.error("Convert PRq failed:", e);
          const msg = e?.message || "Failed to convert PRq to payroll order";
          if (msg.startsWith("CLOSING_WINDOW_LOCKED")) {
            return res.status(403).json({ error: msg });
          }
          if (msg.includes("sudah dikonversi") || msg.includes("PERIOD")) {
            return res.status(400).json({ error: msg });
          }
          res.status(500).json({ error: msg });
        }
      },
    );

    // Cross-Module HRIS <-> ERP Production ManPower & Payroll Integrity Audit
    router.post(
      "/api/hr/sync-integrity",
      requireRole(["HR", "FINANCE", "FC", "BOD", "ADMIN", "DIRECTOR", "SUPERADMIN"]),
      (req, res) => {
        try {
          const actor = getActor(req);
          const todayStr = new Date().toISOString().slice(0, 10);

          let syncedSalaries = 0;
          let syncedManpower = 0;
          let activeLeaveSyncs = 0;

          const activeUsers = db
            .prepare(
              `SELECT id, username, name, role, level, status
               FROM users
               WHERE status = 'APPROVED' OR status = 'ACTIVE' OR status IS NULL`,
            )
            .all() as any[];

          const inactiveUsers = db
            .prepare(
              `SELECT username FROM users WHERE status IN ('INACTIVE', 'REJECTED', 'SUSPENDED')`,
            )
            .all() as any[];

          const activeLeavesToday = db
            .prepare(
              `SELECT employee_username FROM hr_leaves
               WHERE status = 'APPROVED' AND start_date <= ? AND end_date >= ?`,
            )
            .all(todayStr, todayStr) as any[];
          const onLeaveSet = new Set(
            activeLeavesToday.map((l) => String(l.employee_username || "").toLowerCase()),
          );

          // Pre-fetch salaries and manpower in bulk to avoid N+1 queries inside transaction loop
          const allSalaries = db
            .prepare("SELECT employee_username, basic_salary FROM hr_salaries")
            .all() as any[];
          const salaryByUsername = new Map(
            allSalaries.map((s) => [String(s.employee_username || "").toLowerCase(), s]),
          );

          const allManpower = db
            .prepare("SELECT id, user_username, status FROM production_manpower")
            .all() as any[];
          const manpowerByUsername = new Map(
            allManpower.map((m) => [String(m.user_username || "").toLowerCase(), m]),
          );

          db.transaction(() => {
            const insertSalaryStmt = db.prepare(
              `INSERT INTO hr_salaries (employee_username, basic_salary, allowances, deductions, updated_at)
               VALUES (?, ?, ?, 0, CURRENT_TIMESTAMP)`,
            );
            const insertMpStmt = db.prepare(
              `INSERT INTO production_manpower (id, user_username, name, role, skill_level, status, hourly_rate)
               VALUES (?, ?, ?, 'Operator Produksi', ?, ?, ?)`,
            );
            const updateMpStmt = db.prepare(
              `UPDATE production_manpower SET status = ?, name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            );
            const deactivateMpStmt = db.prepare(
              `UPDATE production_manpower SET status = 'INACTIVE', updated_at = CURRENT_TIMESTAMP
               WHERE LOWER(user_username) = LOWER(?) AND status != 'INACTIVE'`,
            );

            for (const u of activeUsers) {
              const uLower = String(u.username || "").toLowerCase();
              const sal = salaryByUsername.get(uLower);

              const defaultSalary =
                u.level === "MANAGER" ? 8500000 : u.role === "OPERATOR" ? 4800000 : 5500000;
              const defaultAllowance = u.level === "MANAGER" ? 1500000 : 500000;

              if (!sal) {
                insertSalaryStmt.run(u.username, defaultSalary, defaultAllowance);
                syncedSalaries++;
              }

              if (u.role === "OPERATOR") {
                const mp = manpowerByUsername.get(uLower);
                const isOnLeave = onLeaveSet.has(uLower);
                const targetMpStatus = isOnLeave ? "ON_LEAVE" : "AVAILABLE";
                const baseSal = Number(sal?.basic_salary || defaultSalary);
                const hrRate = Math.max(25000, Math.round(baseSal / 173));

                if (!mp) {
                  const mpId = "MP-" + Math.random().toString(36).substr(2, 9).toUpperCase();
                  insertMpStmt.run(
                    mpId,
                    u.username,
                    u.name || u.username,
                    u.level === "MANAGER" ? "Supervisor" : "Senior",
                    targetMpStatus,
                    hrRate,
                  );
                  syncedManpower++;
                } else if (mp.status !== "BUSY" && mp.status !== "ON_DUTY" && mp.status !== targetMpStatus) {
                  updateMpStmt.run(targetMpStatus, u.name || u.username, mp.id);
                  if (isOnLeave) activeLeaveSyncs++;
                  else syncedManpower++;
                }
              } else {
                const staleMp = manpowerByUsername.get(uLower);
                if (staleMp) {
                  db.prepare(`DELETE FROM production_manpower_assignments WHERE manpower_id = ?`).run(staleMp.id);
                  db.prepare(`DELETE FROM production_manpower WHERE id = ?`).run(staleMp.id);
                }
              }
            }

            for (const iu of inactiveUsers) {
              const resMp = deactivateMpStmt.run(iu.username);
              if (resMp.changes > 0) syncedManpower += resMp.changes;
            }
          })();

          logAudit(
            actor,
            "HR_ERP_SYNC_INTEGRITY",
            "HR",
            "ALL",
            `HR-ERP Integrity Audit: ${activeUsers.length} active staff, ${syncedSalaries} salaries initialized, ${syncedManpower} ManPower synced, ${activeLeaveSyncs} leave statuses updated.`,
          );

          res.json({
            success: true,
            active_workforce: activeUsers.length,
            synced_salaries: syncedSalaries,
            synced_manpower: syncedManpower,
            active_leave_syncs: activeLeaveSyncs,
            message: `Audit & Sinkronisasi HR-ERP selesai: ${activeUsers.length} karyawan aktif diverifikasi (${syncedSalaries} master gaji dilengkapi, ${syncedManpower} ManPower Produksi disinkronkan).`,
          });
        } catch (e: any) {
          console.error("HR Sync Integrity failed:", e);
          res.status(500).json({ error: e.message || "Gagal menjalankan audit integritas HR-ERP" });
        }
      },
    );


