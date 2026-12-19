import { isValidDailyAuthKey } from "../../utils/auth.ts";
import { Router } from "express";
import db from "../../db/database.ts";
import { requireRole, getActor } from "../../middleware/auth.ts";
import { validateBody } from "../../middleware/validate.ts";
import { CreateJournalEntrySchema, COAAccountSchema, InvoicePaymentSchema } from "../../schemas/index.ts";
import { financeService } from "../../services/financeService.ts";
import { logAudit } from "../../utils/audit.ts";
import { syncCollectionToCloud } from "../../db/cloudSync.ts";
import { normalizeDepartmentToRole } from "../../constants/rbac.ts";
import {
  postInvoicePaymentJournal,
  postPurchaseOrderPaymentJournal,
  postPayrollDisbursementJournal,
  postExpenseJournal,
  postAccrualSettlementJournal,
  postVendorBillJournal,
  postVoidReversalJournal,
  assertAccountingPeriodOpen,
  resolveOpexCoaMeta,
} from "../../utils/accountingBridge.ts";
import {
  assertClosingWindowOpen,
  buildFullClosingWorkspaceState,
  computePeriodFinancialPackage,
  createClosingSnapshot,
  resolvePeriodKey,
} from "../../utils/bookClosingCalculator.ts";
import { calculateFinancialBreakdown } from "../../services/financialCalculationService.ts";
import {
  computeThreeWayMatchSummary,
  assertUniqueVendorInvoice,
} from "../../services/isa95GateService.ts";
import {
  DeliveryArError,
  computeCanonicalInvoiceBalance,
  recomputeInvoiceArState,
  allocateReceiptToInvoices,
  reverseReceiptAllocation,
  quarantineLegacyWaveDeliveries,
} from "../../services/sales/deliveryManifestArService.ts";
import {
  PayrollRunError,
  disbursePayrollWithSettlement,
  retryFailedPayrollRunDisbursement,
  createPostPaymentAdjustmentRun,
} from "../../services/payrollRunService.ts";
import bcrypt from "bcrypt";
import crypto from "crypto";

import { isExecutiveActor, requireFinanceManager, requireOperationalAuthAccess } from "./financeAuthHelpers.ts";

export const financePayrollsPayablesRouter = Router();

    financePayrollsPayablesRouter.put(
      "/api/finance/payrolls/:id/void",
      requireRole(["FC", "BOD", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin, notes } = req.body;
          if (
            pin &&
            !isValidDailyAuthKey(getActor(req), pin)
          ) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }

          const payroll = db
            .prepare("SELECT * FROM finance_payroll WHERE id = ?")
            .get(req.params.id) as any;
          if (!payroll)
            return res.status(404).json({ error: "Payroll not found" });
          if (payroll.status !== "PAID" && payroll.status !== "FINISHED") {
            return res
              .status(400)
              .json({ error: "Can only void paid payrolls." });
          }

          const userEmail = getActor(req);
          const nowIso = new Date().toISOString();
          const payrollPeriodKey =
            payroll.period_key || resolvePeriodKey(payroll.period_month, payroll.period_year, payroll.period_name);

          assertAccountingPeriodOpen(db, `${payrollPeriodKey}-01`);
          assertAccountingPeriodOpen(db, nowIso);

          db.transaction(() => {
            // 1. Revert Payroll Status
            db.prepare(
              "UPDATE finance_payroll SET status = 'DRAFTED', paid_at = NULL WHERE id = ?",
            ).run(req.params.id);

            // 2. Revert HR Payslips Status (match canonical period_key OR period_month)
            db.prepare(
              "UPDATE hr_payslips SET status = 'PUBLISHED' WHERE period_key = ? OR LOWER(TRIM(period_month)) = LOWER(TRIM(?))",
            ).run(payrollPeriodKey, payroll.period_name || "");

            // 3. Insert Compensating Transaction (IN) to reverse the OUT
            const txId = "TX-" + Date.now() + "-" + Math.floor(Math.random() * 1000);
            db.prepare(
              `
             INSERT INTO finance_transactions (
                id, type, amount, category, reference_id, notes, created_by
             ) VALUES (?, ?, ?, ?, ?, ?, ?)
           `,
            ).run(
              txId,
              "IN",
              payroll.total_amount,
              "PAYROLL",
              req.params.id,
              "Void/Reversal of Payroll " +
                payroll.period_name +
                (notes ? " - " + notes : ""),
              userEmail,
            );

            // 4. Atomic GL Reversal Journal Entry (mirrors original PAYROLL disbursement lines)
            postVoidReversalJournal(db, {
              reference_type: "VOID_REVERSAL",
              reference_id: payroll.id,
              reference_number: payroll.voucher_number || payroll.id,
              original_reference_type: "PAYROLL",
              fallback_debit_account: { code: "1101", name: "Kas & Rekening Bank (Cash & Bank)" },
              fallback_credit_account: { code: "6101", name: "Beban Gaji Operasional & Staff" },
              fallback_amount: Number(payroll.total_amount) || 0,
              description: `Void/Reversal of Payroll ${payroll.period_name}${notes ? " - " + notes : ""}`,
              entry_date: nowIso,
              user: userEmail,
            });

            syncCollectionToCloud("finance_payroll", req.params.id, { id: req.params.id, status: 'DRAFTED', paid_at: null });
            syncCollectionToCloud("finance_transactions", txId, {
              id: txId,
              type: "IN",
              amount: payroll.total_amount,
              category: "PAYROLL",
              reference_id: req.params.id,
              notes: "Void/Reversal of Payroll " + payroll.period_name + (notes ? " - " + notes : ""),
              created_by: userEmail,
              created_at: nowIso
            });

            logAudit(
              userEmail,
              "VOID_PAYROLL",
              "FINANCE",
              req.params.id,
              `Reversed Payroll payment of ${payroll.total_amount}`,
            );
          })();

          res.json({ success: true });
        } catch (e: any) {
          console.error("Void payroll failed:", e);
          const msg = e?.message || "Failed to void payroll";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    const enrichPayrollWithRunMetadata = (p: any, pm: number, py: number) => {
      const pKey = p.period_key || resolvePeriodKey(pm, py, p.period_name);
      let primaryRun = db
        .prepare(
          `SELECT id, run_number, period_key, status, total_gross, total_overtime, total_net, created_at
           FROM payroll_runs
           WHERE period_key = ? AND id NOT LIKE 'PRUN-ADJ-%'
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(pKey) as any;

      if (!primaryRun) {
        primaryRun = db
          .prepare(
            `SELECT id, run_number, period_key, status, total_gross, total_overtime, total_net, created_at
             FROM payroll_runs
             WHERE period_month = ? AND period_year = ? AND id NOT LIKE 'PRUN-ADJ-%'
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(pm, py) as any;
      }

      let failedUsernames: string[] = [];
      let settledUsernames: string[] = [];
      if (primaryRun) {
        const lineStatuses = db
          .prepare(
            `SELECT DISTINCT employee_username, bank_transfer_status, is_bank_paid
             FROM payroll_earning_lines
             WHERE payroll_run_id = ?`,
          )
          .all(primaryRun.id) as any[];
        const failedSet = new Set<string>();
        const settledSet = new Set<string>();
        for (const ls of lineStatuses) {
          const uname = String(ls.employee_username || "").trim();
          if (!uname) continue;
          if (ls.bank_transfer_status === "FAILED" && Number(ls.is_bank_paid || 0) === 0) {
            failedSet.add(uname);
          } else if (ls.bank_transfer_status === "SETTLED" || Number(ls.is_bank_paid || 0) === 1) {
            settledSet.add(uname);
          }
        }
        failedUsernames = Array.from(failedSet);
        settledUsernames = Array.from(settledSet);
      }

      const adjustmentRuns = db
        .prepare(
          `SELECT id, run_number, period_key, status, total_gross, total_net, calculated_by, approved_by, created_at
           FROM payroll_runs
           WHERE period_key = ? AND id LIKE 'PRUN-ADJ-%'
           ORDER BY created_at DESC`,
        )
        .all(pKey) as any[];

      const deltaPayslips = db
        .prepare(
          `SELECT id, employee_username, period_month, net_salary, status, payroll_run_id, supersedes_payslip_id, created_at
           FROM hr_payslips
           WHERE period_key = ? AND supersedes_payslip_id IS NOT NULL
           ORDER BY created_at DESC`,
        )
        .all(pKey) as any[];

      return {
        ...p,
        period_key: pKey,
        period_month: pm,
        period_year: py,
        payroll_run: primaryRun
          ? {
              id: primaryRun.id,
              run_number: primaryRun.run_number,
              status: primaryRun.status,
              total_net: Number(primaryRun.total_net || 0),
              failed_usernames: failedUsernames,
              settled_usernames: settledUsernames,
              failed_count: failedUsernames.length,
              settled_count: settledUsernames.length,
            }
          : null,
        adjustment_runs: adjustmentRuns,
        delta_payslips: deltaPayslips,
      };
    };

    financePayrollsPayablesRouter.get("/api/finance/payrolls", requireRole(["FC", "HR", "FINANCE"]), (req, res) => {
      try {
        const payrolls = db
          .prepare("SELECT * FROM finance_payroll ORDER BY created_at DESC")
          .all() as any[];

        const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
        const shortMonthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

        const enriched = payrolls.map((p) => {
          let pm = p.period_month;
          let py = p.period_year;

          if (!pm || !py) {
            if (p.period_name) {
              const parts = String(p.period_name).trim().split(/[\s-]+/);
              if (parts.length >= 2) {
                if (!isNaN(Number(parts[0])) && Number(parts[0]) > 1900) {
                  py = Number(parts[0]);
                  pm = Number(parts[1]);
                } else if (!isNaN(Number(parts[1])) && Number(parts[1]) > 1900) {
                  py = Number(parts[1]);
                  const mIdx1 = monthNames.findIndex(m => m.toLowerCase() === parts[0].toLowerCase());
                  const mIdx2 = shortMonthNames.findIndex(m => m.toLowerCase() === parts[0].toLowerCase());
                  if (mIdx1 !== -1) pm = mIdx1 + 1;
                  else if (mIdx2 !== -1) pm = mIdx2 + 1;
                  else if (!isNaN(Number(parts[0]))) pm = Number(parts[0]);
                }
              }
            }
          }

          return enrichPayrollWithRunMetadata(
            p,
            pm || 1,
            py || new Date().getFullYear(),
          );
        });

        res.json(enriched);
      } catch (e: any) {
        res.status(500).json({ error: "Failed to fetch payrolls" });
      }
    });

    financePayrollsPayablesRouter.get(
      ["/api/finance/payrolls/:id", "/api/finance/payrolls/:id/details"],
      requireRole(["FC", "HR", "FINANCE"]),
      (req, res) => {
        try {
          const payroll = db
            .prepare("SELECT * FROM finance_payroll WHERE id = ?")
            .get(req.params.id) as any;
          if (!payroll)
            return res.status(404).json({ error: "Payroll record not found" });
          try {
            payroll.details = JSON.parse(payroll.details_json || "[]");
          } catch (e) {
            payroll.details = [];
          }
          const enriched = enrichPayrollWithRunMetadata(
            payroll,
            Number(payroll.period_month || 1),
            Number(payroll.period_year || new Date().getFullYear()),
          );
          res.json(enriched);
        } catch (e: any) {
          res.status(500).json({ error: "Failed to fetch payroll details" });
        }
      },
    );

    financePayrollsPayablesRouter.delete(
      "/api/finance/payrolls/:id",
      requireRole(["FC", "HR", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const payroll = db
            .prepare("SELECT * FROM finance_payroll WHERE id = ?")
            .get(req.params.id) as any;
          if (!payroll)
            return res.status(404).json({ error: "Payroll not found" });
          if (payroll.status === "PAID")
            return res
              .status(400)
              .json({ error: "Cannot delete paid payrolls" });

          db.transaction(() => {
            db.prepare(
              "DELETE FROM hr_payslips WHERE period_month = ? AND status != 'PAID'",
            ).run(payroll.period_name);
            db.prepare("DELETE FROM finance_payroll WHERE id = ?").run(
              req.params.id,
            );
          })();

          logAudit(
            getActor(req),
            "DELETE_PAYROLL",
            "FINANCE",
            req.params.id,
            "Drafted payroll deleted",
          );
          res.json({ success: true });
        } catch (e: any) {
          res.status(500).json({ error: "Failed to delete payroll" });
        }
      },
    );

    financePayrollsPayablesRouter.delete(
      "/api/finance/payrolls",
      requireRole(["FC", "HR", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const draftedPayrolls = db
            .prepare(
              "SELECT period_name FROM finance_payroll WHERE status = 'DRAFTED'",
            )
            .all() as any[];

          db.transaction(() => {
            for (const p of draftedPayrolls) {
              db.prepare(
                "DELETE FROM hr_payslips WHERE period_month = ? AND status != 'PAID'",
              ).run(p.period_name);
            }
            db.prepare(
              "DELETE FROM finance_payroll WHERE status = 'DRAFTED'",
            ).run();
          })();

          logAudit(
            getActor(req),
            "CLEAR_PAYROLLS",
            "FINANCE",
            "ALL_DRAFTS",
            "All drafted payrolls cleared",
          );
          res.json({ success: true });
        } catch (e: any) {
          res.status(500).json({ error: "Failed to clear payrolls" });
        }
      },
    );

    financePayrollsPayablesRouter.put(
      "/api/finance/payrolls/:id/pay",
      requireRole(["FC", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin, failed_usernames } = req.body;
          if (!pin || !isValidDailyAuthKey(getActor(req), pin)) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }

          const payroll = db
            .prepare("SELECT * FROM finance_payroll WHERE id = ?")
            .get(req.params.id) as any;
          if (!payroll) {
            return res.status(404).json({ error: "Payroll not found" });
          }

          const userEmail = getActor(req);
          const nowIso = new Date().toISOString();
          const payrollPeriodKey =
            payroll.period_key || resolvePeriodKey(payroll.period_month, payroll.period_year, payroll.period_name);

          assertAccountingPeriodOpen(db, `${payrollPeriodKey}-01`);
          assertAccountingPeriodOpen(db, nowIso);

          const result = db.transaction(() => {
            const settlement = disbursePayrollWithSettlement(db, {
              payrollId: req.params.id,
              actor: userEmail,
              failedUsernames: Array.isArray(failed_usernames) ? failed_usernames : [],
              nowIso,
            });

            syncCollectionToCloud("finance_payroll", req.params.id, {
              id: req.params.id,
              status: settlement.payroll_status,
              paid_at: settlement.payroll_status === "PAID" ? nowIso : null,
              period_key: settlement.period_key,
            });
            if (settlement.tx_id) {
              syncCollectionToCloud("finance_transactions", settlement.tx_id, {
                id: settlement.tx_id,
                type: "OUT",
                category: "PAYROLL",
                reference_id: payroll.id,
                amount: settlement.settled_net,
                payment_method: "BANK TRANSFER",
                notes: `Payroll Disbursement (${settlement.run_status}) for ${payroll.period_name}`,
                created_by: userEmail,
                created_at: nowIso,
              });
            }

            return settlement;
          })();

          logAudit(
            userEmail,
            "PAYROLL_PAID",
            "FINANCE",
            req.params.id,
            `Payroll disbursement processed (${result.run_status}, settled ${result.settled_usernames.length}, failed ${result.failed_usernames.length})`,
          );

          res.json({ success: true, ...result });
        } catch (e: any) {
          if (e instanceof PayrollRunError) {
            return res.status(e.statusCode).json({ error: e.message, code: e.code });
          }
          const msg = e?.message || "Failed to process payroll disbursement";
          res
            .status(msg.includes("PERIOD") || msg.includes("disbursed") ? 400 : 500)
            .json({ error: msg });
        }
      },
    );

    financePayrollsPayablesRouter.post(
      "/api/finance/payroll-runs/:runId/retry-failed",
      requireRole(["FC", "FINANCE", "BOD"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin } = req.body;
          const userEmail = getActor(req);
          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }

          const nowIso = new Date().toISOString();
          assertAccountingPeriodOpen(db, nowIso);

          const result = db.transaction(() =>
            retryFailedPayrollRunDisbursement(db, {
              runId: req.params.runId,
              actor: userEmail,
              nowIso,
            }),
          )();

          logAudit(
            userEmail,
            "PAYROLL_RETRY_FAILED",
            "FINANCE",
            req.params.runId,
            `Retried failed payroll bank settlement for ${result.retried_usernames.join(", ")} (net ${result.retried_net})`,
          );

          res.json({ success: true, ...result });
        } catch (e: any) {
          if (e instanceof PayrollRunError) {
            return res.status(e.statusCode).json({ error: e.message, code: e.code });
          }
          res.status(500).json({ error: e?.message || "Failed to retry failed payroll lines" });
        }
      },
    );

    financePayrollsPayablesRouter.post(
      "/api/finance/payroll-runs/:runId/adjustment-run",
      requireRole(["FC", "FINANCE", "HR", "BOD"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin, adjustments, reason } = req.body;
          const userEmail = getActor(req);
          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }

          const result = db.transaction(() =>
            createPostPaymentAdjustmentRun(db, {
              originalRunId: req.params.runId,
              adjustments: adjustments || [],
              actor: userEmail,
              reason,
            }),
          )();

          logAudit(
            userEmail,
            "PAYROLL_ADJUSTMENT_RUN",
            "FINANCE",
            result.adjustment_run_id,
            `Created adjustment run ${result.adjustment_run_number} superseding run ${req.params.runId} (delta ${result.total_delta})`,
          );

          res.json({ success: true, ...result });
        } catch (e: any) {
          if (e instanceof PayrollRunError) {
            return res.status(e.statusCode).json({ error: e.message, code: e.code });
          }
          res.status(500).json({ error: e?.message || "Failed to create adjustment run" });
        }
      },
    );

    financePayrollsPayablesRouter.put(
      "/api/finance/payables/:id/void",
      requireRole(["FC", "BOD", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin, notes } = req.body;
          if (
            !pin ||
            !isValidDailyAuthKey(getActor(req), pin)
          ) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }

          const po = db
            .prepare("SELECT * FROM purchase_orders WHERE id = ?")
            .get(req.params.id) as any;
          if (!po) return res.status(404).json({ error: "PO not found" });
          if (po.payment_status !== "PAID") {
            return res
              .status(400)
              .json({ error: "Can only void paid payables." });
          }

            const userEmail = getActor(req);
            const nowIso = new Date().toISOString();
            assertAccountingPeriodOpen(db, nowIso);

            db.transaction(() => {
            // 1. Revert PO Status atomically
            const updPo = db.prepare(
              "UPDATE purchase_orders SET payment_status = 'UNPAID', amount_paid = 0 WHERE id = ? AND payment_status = 'PAID'",
            ).run(req.params.id);
            if (updPo.changes === 0) {
              throw new Error("Payable is already unpaid or voided.");
            }
            
            // Re-evaluate main status based on GRNs
            const totalOrderedResult = db
              .prepare("SELECT COALESCE(SUM(qty), 0) as total FROM pr_items WHERE po_id = ?")
              .get(req.params.id);
            const totalReceivedResult = db
              .prepare("SELECT COALESCE(SUM(gi.qty_received), 0) as total FROM grn_items gi JOIN grns g ON gi.grn_id = g.id WHERE g.po_id = ? AND g.qc_status IN ('PASSED', 'CONDITIONAL')")
              .get(req.params.id);

            let newStatus = "ISSUED";
            const recTotal = (totalReceivedResult as any)?.total || 0;
            const ordTotal = (totalOrderedResult as any)?.total || 0;
            if (recTotal >= ordTotal && ordTotal > 0) {
               newStatus = "RECEIVED";
            } else if (recTotal > 0) {
               newStatus = "PARTIAL";
            }
            db.prepare("UPDATE purchase_orders SET status = ? WHERE id = ?").run(newStatus, req.params.id);
            

            const paidReversedAmt = Number(po.amount_paid || po.total_amount) || 0;
            const voidCreditCode = String(po.payment_source || "").toUpperCase() === "PETTY_CASH_1109" ? "1109" : "1101";
            const voidCreditName =
              voidCreditCode === "1109"
                ? "Kas Kecil Operasional (Petty Cash)"
                : "Kas & Rekening Bank (Cash & Bank)";

            // 2. Insert Compensating Transaction (IN) to reverse the OUT
            db.prepare(
              `
             INSERT INTO finance_transactions (
                id, type, amount, category, reference_id, payment_method, notes, created_by
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           `,
            ).run(
              "TX-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
              "IN",
              paidReversedAmt,
              "GENERAL",
              req.params.id,
              voidCreditCode === "1109" ? "PETTY CASH" : "BANK TRANSFER",
              "Void/Reversal of PO " +
                po.po_number +
                (notes ? " - " + notes : ""),
              userEmail,
            );

            // 3. Post Atomic Reversal Journal Entry (Dr 1101/1109 Cash/Bank, Cr 2101 AP)
            postVoidReversalJournal(db, {
              reference_type: "VOID_REVERSAL",
              reference_id: po.id,
              reference_number: po.po_number || po.id,
              original_reference_type: "PO_PAYMENT",
              fallback_debit_account: { code: voidCreditCode, name: voidCreditName },
              fallback_credit_account: { code: "2101", name: "Hutang Usaha (Accounts Payable)" },
              fallback_amount: paidReversedAmt,
              description: `Void/Reversal of PO Payment ${po.po_number}${notes ? " - " + notes : ""}`,
              entry_date: nowIso,
              user: userEmail,
            });

            logAudit(
              userEmail,
              "VOID_PAYABLE",
              "FINANCE",
              req.params.id,
              `Reversed PO payment of ${paidReversedAmt}`,
            );
          })();

          res.json({ success: true });
        } catch (e: any) {
          console.error("Void payable failed:", e);
          const msg = e?.message || "Failed to void payable";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    financePayrollsPayablesRouter.post(
      "/api/finance/expenses",
      requireRole(["FC", "BOD", "FINANCE", "ADMIN", "SUPERADMIN"]),
      (_req, res) => {
        return res.status(410).json({
          error:
            "Direct Finance expense entry is retired. Submit all non-procurement OPEX vouchers via HR Operational (/operational) with Four-Eyes PIN authorization.",
        });
      },
    );

    financePayrollsPayablesRouter.get(
      "/api/finance/analytics",
      requireRole(["FC", "SALES", "BOD", "FINANCE"]),
      (req, res) => {
        try {
          const globalData = db.prepare("SELECT * FROM finance_global_summary WHERE id = 1").get() as any;
          const monthlyData = db.prepare("SELECT * FROM finance_monthly_summaries ORDER BY month_year ASC").all() as any[];

          // Real-time GL & Subledger aggregation so Finance Hub stays synchronized with General Ledger & Book Closing
          const glTotals = db
            .prepare(`
              SELECT
                COALESCE(SUM(CASE WHEN jel.account_code = '4101' THEN jel.credit - jel.debit ELSE 0 END), 0) as gl_revenue,
                COALESCE(SUM(CASE WHEN jel.account_code = '5101' THEN jel.debit - jel.credit ELSE 0 END), 0) as gl_material_cogs,
                COALESCE(SUM(CASE WHEN jel.account_code = '5102' THEN jel.debit - jel.credit ELSE 0 END), 0) as gl_labor_cogs,
                COALESCE(SUM(CASE WHEN jel.account_code LIKE '6%' THEN jel.debit - jel.credit ELSE 0 END), 0) as gl_opex,
                COALESCE(SUM(CASE WHEN jel.account_code = '2102' THEN jel.credit - jel.debit ELSE 0 END), 0) as gl_vat_out,
                COALESCE(SUM(CASE WHEN jel.account_code = '1106' THEN jel.debit - jel.credit ELSE 0 END), 0) as gl_vat_in
              FROM journal_entry_lines jel
              JOIN journal_entries je ON jel.entry_id = je.id
            `)
            .get() as any;

          quarantineLegacyWaveDeliveries();
          const allActiveInvs = db
            .prepare(`
              SELECT ci.*, dn.is_legacy_quarantined
              FROM commercial_invoices ci
              LEFT JOIN delivery_notes dn ON dn.id = ci.dn_id
              WHERE COALESCE(ci.status, '') NOT IN ('VOID', 'CANCELLED')
            `)
            .all() as any[];

          let totalBilledAgg = 0;
          let totalTaxAgg = 0;
          let totalPaidAgg = 0;
          let totalReceivableAgg = 0;
          for (const inv of allActiveInvs) {
            totalBilledAgg += Number(inv.dpp ?? inv.amount ?? 0);
            totalTaxAgg += Number(inv.ppn ?? 0);
            totalPaidAgg += Number(inv.amount_paid ?? 0);
            if (inv.invoice_category === "DOWN_PAYMENT" || Number(inv.is_legacy_quarantined || 0) === 1) {
              continue;
            }
            const canonical = computeCanonicalInvoiceBalance(inv);
            totalReceivableAgg += canonical.openArBalance;
          }
          const invAgg = {
            total_billed: totalBilledAgg,
            total_tax: totalTaxAgg,
            total_paid: totalPaidAgg,
            total_receivable: totalReceivableAgg,
          };

          const glMonthlyRows = db
            .prepare(`
              SELECT
                strftime('%Y-%m', je.entry_date) as month_key,
                COALESCE(SUM(CASE WHEN jel.account_code = '4101' THEN jel.credit - jel.debit ELSE 0 END), 0) as revenue,
                COALESCE(SUM(CASE WHEN jel.account_code = '2102' THEN jel.credit - jel.debit ELSE 0 END), 0) as tax,
                COALESCE(SUM(CASE WHEN jel.account_code = '5101' THEN jel.debit - jel.credit ELSE 0 END), 0) as material_cogs,
                COALESCE(SUM(CASE WHEN jel.account_code = '5102' THEN jel.debit - jel.credit ELSE 0 END), 0) as labor_cogs,
                COALESCE(SUM(CASE WHEN jel.account_code LIKE '6%' THEN jel.debit - jel.credit ELSE 0 END), 0) as opex
              FROM journal_entry_lines jel
              JOIN journal_entries je ON jel.entry_id = je.id
              GROUP BY strftime('%Y-%m', je.entry_date)
              ORDER BY month_key ASC
              LIMIT 12
            `)
            .all() as any[];

          const totalBilled = Number(invAgg?.total_billed || globalData?.total_billed || 0);
          const totalTaxCollected = Number(invAgg?.total_tax || glTotals?.gl_vat_out || globalData?.total_tax_collected || 0);
          const totalReceivable = Number(invAgg?.total_receivable ?? globalData?.total_receivable ?? 0);
          const totalRevenue = Number(glTotals?.gl_revenue || globalData?.total_revenue_realized || totalBilled || 0);
          const totalMaterialCogs = Number(glTotals?.gl_material_cogs ?? globalData?.total_material_cogs ?? globalData?.total_cogs ?? 0);
          const totalLaborCogs = Number(glTotals?.gl_labor_cogs ?? globalData?.total_labor_cogs ?? 0);
          const totalFullCogs = totalMaterialCogs + totalLaborCogs;
          const totalOpex = Number(glTotals?.gl_opex ?? globalData?.total_opex ?? 0);
          const grossMarginMat = totalRevenue - totalMaterialCogs;
          const grossMarginFull = totalRevenue - totalFullCogs;
          const netProfit = grossMarginFull - totalOpex;

          const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
          const formattedMonthly =
            glMonthlyRows.length > 0
              ? glMonthlyRows.map((m) => {
                  const [y, mo] = String(m.month_key || "").split("-");
                  const label = y && mo ? `${monthNames[Number(mo) - 1] || mo} ${y.slice(-2)}` : m.month_key;
                  const mCogs = Number(m.material_cogs || 0) + Number(m.labor_cogs || 0);
                  const rev = Number(m.revenue || 0);
                  const opex = Number(m.opex || 0);
                  return {
                    name: label,
                    revenue: rev,
                    tax: Number(m.tax || 0),
                    cogs: mCogs,
                    material_cogs: Number(m.material_cogs || 0),
                    labor_cogs: Number(m.labor_cogs || 0),
                    opex,
                    profit: rev - mCogs - opex,
                  };
                })
              : monthlyData.map((m) => ({
                  name: m.month_year,
                  revenue: m.revenue,
                  tax: m.tax,
                  cogs: m.cogs,
                  material_cogs: m.material_cogs || m.cogs,
                  labor_cogs: m.labor_cogs || 0,
                  opex: m.opex,
                  profit: m.profit,
                }));

          const recent_transactions = db
            .prepare(
              "SELECT * FROM finance_transactions ORDER BY transaction_date DESC LIMIT 50",
            )
            .all();

          res.json({
            total_billed: totalBilled,
            total_billed_gross: totalBilled + totalTaxCollected,
            total_received: Number(invAgg?.total_paid || 0) || totalRevenue + totalTaxCollected,
            total_receivable: totalReceivable,
            total_revenue_realized: totalRevenue,
            total_tax_collected: totalTaxCollected,
            total_vat_input: Number(glTotals?.gl_vat_in || 0),
            total_cogs: totalMaterialCogs,
            total_material_cogs: totalMaterialCogs,
            total_labor_cogs: totalLaborCogs,
            total_full_cogs: totalFullCogs,
            gross_margin_material: grossMarginMat,
            gross_margin_full: grossMarginFull,
            total_opex: totalOpex,
            gross_margin: grossMarginMat,
            net_profit: netProfit,
            chartData: formattedMonthly,
            recent_transactions,
          });
        } catch (e: any) {
          console.error("Analytics Error:", e);
          res.status(500).json({ error: "Failed to load analytics" });
        }
      },
    );

    financePayrollsPayablesRouter.put(
      "/api/finance/invoices/:id/pay",
      requireRole(["FC", "SALES", "BOD", "ADMIN", "FINANCE"]),
      validateBody(InvoicePaymentSchema),
      (req, res) => {
        try {
          const { pin, amount, payment_method, notes, bank_account_id, bank_ref, wht_deduction_amount, wht_evidence_ref } = req.body;
          const userEmail = getActor(req);

          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }

          const invoice = db
            .prepare("SELECT * FROM commercial_invoices WHERE id = ?")
            .get(req.params.id) as any;
          if (!invoice) return res.status(404).json({ error: "Invoice not found" });

          if (invoice.status === "PAID" || invoice.payment_status === "PAID") {
            return res.status(400).json({ error: "Invoice is already fully settled." });
          }
          if (invoice.status === "VOID" || invoice.status === "CANCELLED") {
            return res.status(400).json({ error: "Cannot settle a voided or cancelled invoice." });
          }

          const canonical = computeCanonicalInvoiceBalance(invoice);
          const remainingDue = canonical.openArBalance;
          if (remainingDue <= 0) {
            return res.status(400).json({ error: "Invoice has zero outstanding payable balance." });
          }

          const requestedAmount = Number(amount) > 0 ? Math.round(Number(amount)) : remainingDue;
          if (requestedAmount > remainingDue + 10) {
            return res.status(400).json({
              error: `Payment amount (${requestedAmount}) exceeds outstanding balance (${remainingDue}). Overpayment is not allowed.`,
            });
          }

          const nowIso = new Date().toISOString();
          assertAccountingPeriodOpen(db, nowIso);

          const allocResult = allocateReceiptToInvoices({
            customer_id: invoice.customer_id || "UNKNOWN",
            total_remittance_amount: Math.min(requestedAmount, remainingDue),
            bank_account_id: bank_account_id || invoice.bank_account_id || null,
            bank_ref: bank_ref || null,
            allocations: [
              {
                invoice_id: invoice.id,
                amount: Math.min(requestedAmount, remainingDue),
                wht_deduction_amount: Number(wht_deduction_amount || 0),
                wht_evidence_ref: wht_evidence_ref || undefined,
              },
            ],
            actor: userEmail,
            notes: notes || payment_method || "BANK TRANSFER",
          });

          const firstAlloc = allocResult.allocations[0];
          const paymentStatus = firstAlloc?.payment_status || "PARTIAL";

          try {
            postInvoicePaymentJournal(db, {
              ci_id: invoice.id,
              ci_number: invoice.ci_number || invoice.id,
              payment_amount: firstAlloc?.applied_amount || Math.min(requestedAmount, remainingDue),
              user: userEmail,
            });
          } catch (jeErr) {
            console.error("Automated Accounting postInvoicePaymentJournal error:", jeErr);
          }

          const refreshed = db.prepare("SELECT * FROM commercial_invoices WHERE id = ?").get(invoice.id) as any;
          if (refreshed) {
            syncCollectionToCloud("commercial_invoices", req.params.id, refreshed);
          }

          logAudit(
            userEmail,
            "INVOICE_PAID",
            "FINANCE",
            req.params.id,
            `Commercial Invoice payment recorded: ${firstAlloc?.applied_amount || 0} (Open AR after: ${firstAlloc?.open_ar_balance_after ?? 0})`,
          );
          res.json({
            success: true,
            payment_status: paymentStatus,
            open_ar_balance: firstAlloc?.open_ar_balance_after ?? 0,
            allocation_id: firstAlloc?.allocation_id || null,
          });
        } catch (e: any) {
          if (e instanceof DeliveryArError) {
            return res.status(e.status).json({ code: e.code, error: e.message, details: e.details });
          }
          console.error("Mark invoice paid failed:", e);
          const msg = e?.message || "Internal server error";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg.includes("PERIOD") ? msg : "Failed to mark as paid: " + msg });
        }
      },
    );

    financePayrollsPayablesRouter.post(
      "/api/finance/receipts/allocate",
      requireRole(["FC", "BOD", "ADMIN", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const actor = getActor(req);
          const { pin, customer_id, total_remittance_amount, bank_account_id, bank_ref, allocations, notes } = req.body || {};
          if (!pin || !isValidDailyAuthKey(actor, pin)) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }
          assertAccountingPeriodOpen(db);
          const result = allocateReceiptToInvoices({
            customer_id,
            total_remittance_amount,
            bank_account_id,
            bank_ref,
            allocations,
            actor,
            notes,
          });
          logAudit(actor, "ALLOCATE_RECEIPT", "FINANCE", result.payment_id, `Allocated ${result.total_applied_amount}, Unapplied ${result.unapplied_cash_amount}`);
          res.json({ success: true, ...result });
        } catch (e: any) {
          if (e instanceof DeliveryArError) {
            return res.status(e.status).json({ code: e.code, error: e.message, details: e.details });
          }
          res.status(e?.message?.includes("PERIOD") ? 400 : 500).json({ error: e.message || "Failed to allocate receipt" });
        }
      },
    );

    financePayrollsPayablesRouter.post(
      "/api/finance/receipts/:allocationId/reverse",
      requireRole(["FC", "BOD", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const actor = getActor(req);
          const { pin, reason } = req.body || {};
          if (!pin || !isValidDailyAuthKey(actor, pin)) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }
          assertAccountingPeriodOpen(db);
          const out = reverseReceiptAllocation({
            allocation_id: req.params.allocationId,
            reason: String(reason || "Selective installment reversal"),
            actor,
          });
          logAudit(actor, "REVERSE_RECEIPT_ALLOCATION", "FINANCE", req.params.allocationId, `Reversed installment: ${reason}`);
          res.json({ success: true, ...out });
        } catch (e: any) {
          if (e instanceof DeliveryArError) {
            return res.status(e.status).json({ code: e.code, error: e.message, details: e.details });
          }
          res.status(e?.message?.includes("PERIOD") ? 400 : 500).json({ error: e.message || "Failed to reverse allocation" });
        }
      },
    );

    financePayrollsPayablesRouter.put(
      "/api/finance/invoices/:id/void",
      requireRole(["FC", "BOD", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin, notes, allocation_id } = req.body;
          if (!pin || !isValidDailyAuthKey(getActor(req), pin)) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }

          const invoice = db
            .prepare("SELECT * FROM commercial_invoices WHERE id = ?")
            .get(req.params.id) as any;
          if (!invoice)
            return res.status(404).json({ error: "Invoice not found" });

          const userEmail = getActor(req);
          const nowIso = new Date().toISOString();
          assertAccountingPeriodOpen(db, nowIso);

          if (allocation_id) {
            const out = reverseReceiptAllocation({
              allocation_id,
              reason: notes || "Void selected installment",
              actor: userEmail,
            });
            return res.json({ success: true, ...out });
          }

          if (invoice.status !== "PAID" && invoice.payment_status !== "PARTIAL") {
            return res.status(400).json({
              error: "Can only void paid or partially paid invoices to reverse transactions.",
            });
          }

          db.transaction(() => {
            db.prepare(
              `UPDATE receipt_allocations
               SET status = 'REVERSED', reversed_at = CURRENT_TIMESTAMP, reversed_by = ?, reversal_reason = ?
               WHERE invoice_id = ? AND status = 'ACTIVE'`,
            ).run(userEmail, notes || "Full invoice payment void", req.params.id);

            db.prepare(
              "UPDATE commercial_invoices SET amount_paid = 0 WHERE id = ?",
            ).run(req.params.id);
            recomputeInvoiceArState(req.params.id, db);

            db.prepare(
              `
             INSERT INTO finance_transactions (
                id, type, amount, category, reference_id, notes, created_by
             ) VALUES (?, ?, ?, ?, ?, ?, ?)
           `,
            ).run(
              "TX-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
              "OUT",
              invoice.amount_paid || invoice.amount,
              "GENERAL",
              req.params.id,
              "Void/Reversal of Invoice " +
                invoice.ci_number +
                (notes ? " - " + notes : ""),
              userEmail,
            );

            postVoidReversalJournal(db, {
              reference_type: "VOID_REVERSAL",
              reference_id: invoice.id,
              reference_number: invoice.ci_number || invoice.id,
              original_reference_type: "INVOICE_PAYMENT",
              fallback_debit_account: { code: "1102", name: "Piutang Usaha (Accounts Receivable)" },
              fallback_credit_account: { code: "1101", name: "Kas & Rekening Bank (Cash & Bank)" },
              fallback_amount: Number(invoice.amount_paid || invoice.amount) || 0,
              description: `Void/Reversal of Invoice Payment ${invoice.ci_number}${notes ? " - " + notes : ""}`,
              entry_date: nowIso,
              user: userEmail,
            });

            logAudit(
              userEmail,
              "VOID_INVOICE",
              "FINANCE",
              req.params.id,
              `Reversed invoice payment of ${invoice.amount_paid}`,
            );
          })();

          res.json({ success: true });
        } catch (e: any) {
          if (e instanceof DeliveryArError) {
            return res.status(e.status).json({ code: e.code, error: e.message });
          }
          console.error("Void invoice failed:", e);
          const msg = e?.message || "Failed to void invoice";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    financePayrollsPayablesRouter.get(
      "/api/finance/payables",
      requireRole(["FC", "SALES", "PURCHASING", "FINANCE"]),
      (_req, res) => {
        try {
          const pos = db
            .prepare(`
              SELECT po.*,
                COALESCE(
                  NULLIF(po.grand_total, 0),
                  po.total_amount
                ) as total_amount
              FROM purchase_orders po
              ORDER BY po.created_at DESC
            `)
            .all() as any[];

          const enriched = pos.map((po) => {
            const match = computeThreeWayMatchSummary(db, po.id);
            return {
              ...po,
              received_amount: match ? match.intaken_payable_total : 0,
              qc_passed_amount: match ? match.qc_passed_gross_total : 0,
              pending_putaway_amount: match ? match.pending_putaway_dpp : 0,
              pending_iqc_grn_count: match ? match.pending_iqc_grn_count : 0,
              pending_putaway_grn_count: match ? match.pending_putaway_grn_count : 0,
              rejected_qty_total: match ? match.rejected_qty_total : 0,
              bill_verified: match ? match.bill_verified : false,
              three_way_match_status: match ? match.three_way_match_status : "AWAITING_GRN",
            };
          });

          res.json({ success: true, data: enriched });
        } catch (e: any) {
          console.error("Payables error:", e);
          res.status(500).json({ error: "Failed to load payables" });
        }
      },
    );

    financePayrollsPayablesRouter.post(
      "/api/finance/payables/:id/verify-bill",
      requireRole(["FC", "SALES", "PURCHASING", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin, vendor_invoice_number, vendor_invoice_amount, notes, posting_date } = req.body;
          const userEmail = getActor(req);
          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }
          if (!vendor_invoice_number || !String(vendor_invoice_number).trim()) {
            return res.status(400).json({ error: "Vendor invoice number is required" });
          }

          const po = db
            .prepare("SELECT * FROM purchase_orders WHERE id = ?")
            .get(req.params.id) as any;
          if (!po) return res.status(404).json({ error: "PO not found" });

          // ISA-95 Gate 4a: Prevent duplicate vendor invoice across the same supplier
          const dupCheck = assertUniqueVendorInvoice(
            db,
            po.id,
            po.supplier_id || null,
            po.supplier_name || "",
            String(vendor_invoice_number),
          );
          if (!dupCheck.allowed) {
            return res.status(400).json({ error: dupCheck.error, code: dupCheck.code });
          }

          // ISA-95 Gate 4b: Fan-out-safe 3-Way Match strictly based on IQC-Passed & Warehouse-Intaken quantities
          const matchSummary = computeThreeWayMatchSummary(db, po.id);
          const rawReceived = matchSummary ? matchSummary.intaken_dpp : 0;

          if (rawReceived === 0 && po.status !== "FINISHED") {
            if (matchSummary && matchSummary.pending_iqc_grn_count > 0) {
              return res.status(400).json({
                error: "HARD STOP (ISA-95 Gate 4 - 3-Way Match): GRN masih tertahan di karantina IQC (PENDING_QC). Selesaikan inspeksi QA/QC dan Warehouse Putaway terlebih dahulu.",
              });
            }
            if (matchSummary && matchSummary.pending_putaway_grn_count > 0) {
              return res.status(400).json({
                error: "HARD STOP (ISA-95 Gate 4 - 3-Way Match): GRN sudah lulus IQC namun belum diproses Warehouse Putaway. Selesaikan Putaway di Warehouse terlebih dahulu.",
              });
            }
            return res.status(400).json({
              error: "HARD STOP (ISA-95 Gate 4 - 3-Way Match): Belum ada Goods Receipt (GRN) lulus IQC dan masuk fisik Gudang untuk PO ini.",
            });
          }

          const grnBreakdown = calculateFinancialBreakdown({
            grossAmount: rawReceived,
            taxRate: po.ppn_rate,
            pphRate: po.pph_rate,
            taxScheme: po.tax_scheme || "DPP_NILAI_LAIN",
          });
          const receivedAmt = po.pph_rate > 0 ? grnBreakdown.netPayable : grnBreakdown.grandTotal;

          const billedAmt = vendor_invoice_amount !== undefined && vendor_invoice_amount !== null && vendor_invoice_amount !== ""
            ? Math.round(Number(vendor_invoice_amount) * 100) / 100
            : receivedAmt;

          const deviation = Math.abs(billedAmt - receivedAmt);
          const deviationPercent = (deviation / (receivedAmt || 1)) * 100;
          if (deviationPercent > 5) {
            return res.status(400).json({
              error: `HARD STOP (ISA-95 Gate 4 - 3-Way Match): Tagihan vendor (${billedAmt.toLocaleString("id-ID")}) menyimpang ${deviationPercent.toFixed(1)}% (>5%) dari nilai barang lolos IQC & Putaway (${receivedAmt.toLocaleString("id-ID")}). Verifikasi ditolak.`,
            });
          }

          const cleanInvNo = String(vendor_invoice_number).trim();
          const billEntryDate =
            posting_date && /^\d{4}-\d{2}-\d{2}/.test(String(posting_date))
              ? `${String(posting_date).slice(0, 10)}T12:00:00.000Z`
              : new Date().toISOString();

          assertAccountingPeriodOpen(db, billEntryDate);

          let billJournalNumber: string | null = po.bill_journal_entry_number || null;
          db.transaction(() => {
            if (!billJournalNumber && rawReceived > 0) {
              const varianceAmt = Math.round((billedAmt - receivedAmt) * 100) / 100;
              billJournalNumber = postVendorBillJournal(db, {
                po_id: po.id,
                po_number: po.po_number || po.id,
                vendor_invoice_number: cleanInvNo,
                grni_dpp_amount: rawReceived,
                vat_in_amount: grnBreakdown.ppnAmount || 0,
                wht_amount: grnBreakdown.pphAmount || 0,
                billed_variance_amount: varianceAmt,
                entry_date: billEntryDate,
                user: userEmail,
              });
            }

            db.prepare(
              `UPDATE purchase_orders
               SET vendor_invoice_number = ?,
                   vendor_invoice_amount = ?,
                   bill_verified_at = COALESCE(bill_verified_at, CURRENT_TIMESTAMP),
                   bill_verified_by = COALESCE(bill_verified_by, ?),
                   bill_journal_entry_number = COALESCE(bill_journal_entry_number, ?)
               WHERE id = ?`,
            ).run(cleanInvNo, billedAmt, userEmail, billJournalNumber, req.params.id);
          })();

          syncCollectionToCloud("purchase_orders", req.params.id, {
            id: req.params.id,
            vendor_invoice_number: cleanInvNo,
            vendor_invoice_amount: billedAmt,
            bill_journal_entry_number: billJournalNumber,
          });

          logAudit(
            userEmail,
            "PAYABLE_BILL_VERIFIED",
            "FINANCE",
            req.params.id,
            `3-Way Match verified invoice ${cleanInvNo} (${billedAmt})${billJournalNumber ? ` -> GL ${billJournalNumber}` : ""}${notes ? `: ${notes}` : ""}`,
          );

          res.json({
            success: true,
            vendor_invoice_number: cleanInvNo,
            vendor_invoice_amount: billedAmt,
            bill_journal_entry_number: billJournalNumber,
            breakdown: {
              dpp: rawReceived,
              ppn_in: grnBreakdown.ppnAmount || 0,
              pph_wht: grnBreakdown.pphAmount || 0,
              net_ap: billedAmt,
            },
          });
        } catch (e: any) {
          console.error("Verify bill error:", e);
          const msg = e?.message || "Failed to verify vendor bill";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    financePayrollsPayablesRouter.put(
      "/api/finance/payables/:id/pay",
      requireRole(["FC", "SALES", "PURCHASING", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin, amount, payment_method, payment_source = "BANK_1101", notes, vendor_invoice_number, vendor_invoice_amount, posting_date } = req.body;
          const userEmail = getActor(req);
          if (
            !pin ||
            !isValidDailyAuthKey(userEmail, pin)
          ) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }

          const po = db
            .prepare("SELECT * FROM purchase_orders WHERE id = ?")
            .get(req.params.id) as any;
          if (!po) return res.status(404).json({ error: "PO not found" });

          const poBreakdown = calculateFinancialBreakdown({
            grossAmount: po.total_amount || 0,
            taxRate: po.ppn_rate,
            pphRate: po.pph_rate,
            taxScheme: po.tax_scheme || "DPP_NILAI_LAIN",
            roundingFactor: Number(po.rounding_factor) || 0,
          });
          const poTargetTotal = po.pph_rate > 0 ? poBreakdown.netPayable : poBreakdown.grandTotal;

          // ISA-95 Gate 4c: Strictly enforce verified vendor bill & fan-out-safe IQC-passed + Putaway payable cap
          const matchSummary = computeThreeWayMatchSummary(db, po.id);
          const rawReceived = matchSummary ? matchSummary.intaken_dpp : 0;
          const receivedAmt = matchSummary ? matchSummary.intaken_payable_total : 0;

          if (rawReceived === 0 && po.status !== 'FINISHED') {
             return res.status(400).json({
               error: matchSummary && matchSummary.pending_putaway_grn_count > 0
                 ? "HARD STOP (ISA-95 Gate 4): GRN sudah lulus IQC namun belum diproses Warehouse Putaway. Pembayaran ditolak."
                 : matchSummary && matchSummary.pending_iqc_grn_count > 0
                   ? "HARD STOP (ISA-95 Gate 4): GRN masih dalam karantina IQC (PENDING_QC). Pembayaran ditolak."
                   : "HARD STOP (ISA-95 Gate 4): Belum ada barang lolos IQC & diterima fisik Gudang (Three-Way Matching gagal).",
             });
          }

          const effectiveInvNo = String(vendor_invoice_number || po.vendor_invoice_number || "").trim();
          if (!po.bill_verified_at && !effectiveInvNo) {
            return res.status(400).json({
              error: "HARD STOP (ISA-95 Gate 4 - 3-Way Match): Faktur vendor belum diverifikasi. Lakukan Verify Vendor Bill terlebih dahulu sebelum pencairan pembayaran AP.",
            });
          }

          if (effectiveInvNo) {
            const dupCheck = assertUniqueVendorInvoice(
              db,
              po.id,
              po.supplier_id || null,
              po.supplier_name || "",
              effectiveInvNo,
            );
            if (!dupCheck.allowed) {
              return res.status(400).json({ error: dupCheck.error, code: dupCheck.code });
            }
          }

          if (vendor_invoice_amount) {
            const billedAmt = Math.round(Number(vendor_invoice_amount) * 100) / 100;
            const deviation = Math.abs(billedAmt - receivedAmt);
            const deviationPercent = (deviation / (receivedAmt || 1)) * 100;
            if (deviationPercent > 5) {
               return res.status(400).json({ error: "HARD STOP (ISA-95 Gate 4): Nilai faktur vendor menyimpang lebih dari 5% dari nilai penerimaan lolos IQC & Putaway. Pembayaran ditolak." });
            }
          }

          const payAmount = Math.round((Number(amount) || (receivedAmt - (po.amount_paid || 0))) * 100) / 100;
          
          if (payAmount > receivedAmt - (po.amount_paid || 0) + 1) {
             return res.status(400).json({ error: `HARD STOP (ISA-95 Gate 4): Pembayaran (${payAmount.toLocaleString("id-ID")}) melebihi batas nilai barang lolos IQC & Putaway (${Math.max(0, receivedAmt - (po.amount_paid || 0)).toLocaleString("id-ID")}).` });
          }

          const newPaid = Math.round(((po.amount_paid || 0) + payAmount) * 100) / 100;
          let paymentStatus = "PARTIAL";
          let mainStatus = po.status;

          if (newPaid >= poTargetTotal - 1) {
            paymentStatus = "PAID";
            if (
              mainStatus !== "DRAFTED" &&
              mainStatus !== "REJECTED" &&
              mainStatus !== "CANCELLED"
            ) {
              mainStatus = "FINISHED";
            }
          }

          const nowIso =
            posting_date && /^\d{4}-\d{2}-\d{2}/.test(String(posting_date))
              ? `${String(posting_date).slice(0, 10)}T12:00:00.000Z`
              : new Date().toISOString();
          assertAccountingPeriodOpen(db, nowIso);

          const effectiveSource =
            String(payment_source || "").toUpperCase() === "PETTY_CASH_1109"
              ? "PETTY_CASH_1109"
              : "BANK_1101";
          const finalPayMethod =
            effectiveSource === "PETTY_CASH_1109"
              ? "PETTY CASH"
              : payment_method || "BANK TRANSFER";

          db.transaction(() => {
            // Ensure GRNI (2105) -> AP (2101) & Input VAT (1106) are posted if Verify Bill wasn't clicked separately
            let billJournalNumber = po.bill_journal_entry_number || null;
            const resolvedInvNo = String(vendor_invoice_number || po.vendor_invoice_number || po.po_number).trim();
            if (!billJournalNumber && rawReceived > 0) {
              const intakenBreakdown = calculateFinancialBreakdown({
                grossAmount: rawReceived,
                taxRate: po.ppn_rate,
                pphRate: po.pph_rate,
                taxScheme: po.tax_scheme || "DPP_NILAI_LAIN",
                roundingFactor: Number(po.rounding_factor) || 0,
              });
              billJournalNumber = postVendorBillJournal(db, {
                po_id: po.id,
                po_number: po.po_number || po.id,
                vendor_invoice_number: resolvedInvNo,
                grni_dpp_amount: rawReceived,
                vat_in_amount: intakenBreakdown.ppnAmount || 0,
                wht_amount: intakenBreakdown.pphAmount || 0,
                billed_variance_amount: 0,
                entry_date: nowIso,
                user: userEmail,
              });
            }

            db.prepare(
              `UPDATE purchase_orders
               SET amount_paid = ?,
                   payment_status = ?,
                   status = ?,
                   payment_source = ?,
                   vendor_invoice_number = COALESCE(?, vendor_invoice_number),
                   vendor_invoice_amount = COALESCE(?, vendor_invoice_amount),
                   bill_verified_at = COALESCE(bill_verified_at, CURRENT_TIMESTAMP),
                   bill_verified_by = COALESCE(bill_verified_by, ?),
                   bill_journal_entry_number = COALESCE(bill_journal_entry_number, ?)
               WHERE id = ?`,
            ).run(
              newPaid,
              paymentStatus,
              mainStatus,
              effectiveSource,
              vendor_invoice_number || null,
              vendor_invoice_amount || null,
              userEmail,
              billJournalNumber,
              req.params.id,
            );

            const txId =
              "TX-PO-" + Date.now() + "-" + Math.floor(Math.random() * 1000);

            const categoryRow = db.prepare(`
              SELECT pr.project_id, pr.category
              FROM purchase_orders po
              JOIN pr_items pri ON po.id = pri.po_id
              JOIN purchase_requests pr ON pri.pr_id = pr.id
              WHERE po.id = ?
              LIMIT 1
            `).get(po.id) as any;

            let txCategory = "PAYABLE";
            if (categoryRow) {
               if (categoryRow.project_id === 'CONSUMABLE' || categoryRow.category === 'CONSUMABLE') txCategory = 'CONSUMABLE';
               else if (categoryRow.project_id === 'TRANSPORTATION' || categoryRow.category === 'TRANSPORTATION') txCategory = 'TRANSPORTATION';
               else if (categoryRow.project_id === 'OTHERS' || categoryRow.category === 'OTHERS') txCategory = 'OTHERS';
            }

            db.prepare(
              "INSERT INTO finance_transactions (id, type, category, reference_id, amount, payment_method, notes, transaction_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ).run(
              txId,
              "OUT",
              txCategory,
              po.id,
              payAmount,
              finalPayMethod,
              notes || "Payment for PO " + po.po_number,
              nowIso,
              userEmail,
            );

            // Atomic Automated Accounting Bridge: Post Vendor Payment Journal (Dr 2101 AP / Cr 1101 Bank or 1109 Petty Cash)
            postPurchaseOrderPaymentJournal(db, {
              po_id: po.id,
              po_number: po.po_number || po.id,
              payment_amount: payAmount,
              payment_source: effectiveSource,
              entry_date: nowIso,
              user: userEmail,
            });

            syncCollectionToCloud("purchase_orders", req.params.id, {
              id: req.params.id,
              amount_paid: newPaid,
              payment_status: paymentStatus,
              status: mainStatus,
              payment_source: effectiveSource,
              vendor_invoice_number: vendor_invoice_number || null,
              vendor_invoice_amount: vendor_invoice_amount || null,
              bill_journal_entry_number: billJournalNumber,
            });
            syncCollectionToCloud("finance_transactions", txId, {
              id: txId,
              type: "OUT",
              category: txCategory,
              reference_id: po.id,
              amount: payAmount,
              payment_method: finalPayMethod,
              notes: notes || "Payment for PO " + po.po_number,
              created_by: userEmail,
              created_at: nowIso
            });
          })();

          logAudit(
            userEmail,
            "PO_PAID",
            "FINANCE",
            req.params.id,
            `Purchase Order payment recorded (${effectiveSource}): ${payAmount}`,
          );
          res.json({ success: true, payment_status: paymentStatus });
        } catch (e: any) {
          console.error("Mark PO paid failed:", e);
          const msg = e?.message || "Failed to mark as paid";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );
