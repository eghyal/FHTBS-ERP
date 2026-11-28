import { isValidDailyAuthKey } from "../utils/auth.ts";
import { Router } from "express";
import db from "../db/database.ts";
import { requireRole, getActor } from "../middleware/auth.ts";
import { validateBody } from "../middleware/validate.ts";
import { CreateJournalEntrySchema, COAAccountSchema, InvoicePaymentSchema } from "../schemas/index.ts";
import { financeService } from "../services/financeService.ts";
import { logAudit } from "../utils/audit.ts";
import { syncCollectionToFirestore } from "../db/firebaseSync.ts";
import { normalizeDepartmentToRole } from "../constants/rbac.ts";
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
} from "../utils/accountingBridge.ts";
import {
  assertClosingWindowOpen,
  buildFullClosingWorkspaceState,
  computePeriodFinancialPackage,
  createClosingSnapshot,
  resolvePeriodKey,
} from "../utils/closingEngine.ts";
import { calculateFinancialBreakdown } from "../lib/financialEngine.ts";
import {
  computeThreeWayMatchSummary,
  assertUniqueVendorInvoice,
} from "../services/isa95GateService.ts";
import bcrypt from "bcrypt";
import crypto from "crypto";

export const router = Router();

const EXEC_ROLES_SET = new Set(["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE"]);

function isExecutiveActor(req: any): boolean {
  const role = (req.userRole || req.user?.role || "").toString().trim().toUpperCase();
  const level = (req.userLevel || req.user?.level || "").toString().trim().toUpperCase();
  return EXEC_ROLES_SET.has(role) || level === "SUPER_ADMIN";
}

function requireFinanceManager(req: any, res: any): boolean {
  const role = (req.userRole || req.user?.role || "").toString().trim().toUpperCase();
  const level = (req.userLevel || req.user?.level || "").toString().trim().toUpperCase();
  if (isExecutiveActor(req)) return true;
  if (role === "FINANCE" && level === "MANAGER") return true;
  res.status(403).json({
    error: "Access denied: This operation requires Finance Manager or Full Control authorization.",
  });
  return false;
}

function requireOperationalAuthAccess(req: any, res: any): boolean {
  const role = (req.userRole || req.user?.role || "").toString().trim().toUpperCase();
  const level = (req.userLevel || req.user?.level || "").toString().trim().toUpperCase();
  if (isExecutiveActor(req)) return true;
  if (role === "HR" && (level === "SUPERVISOR" || level === "MANAGER")) {
    return true;
  }
  res.status(403).json({
    error: "Access denied: Departmental authorization requires HR Supervisor or HR Manager privileges.",
  });
  return false;
}

    router.put(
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

            syncCollectionToFirestore("finance_payroll", req.params.id, { id: req.params.id, status: 'DRAFTED', paid_at: null });
            syncCollectionToFirestore("finance_transactions", txId, {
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

    router.get("/api/finance/payrolls", requireRole(["FC", "HR", "FINANCE"]), (req, res) => {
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

          return {
            ...p,
            period_month: pm || 1,
            period_year: py || new Date().getFullYear(),
          };
        });

        res.json(enriched);
      } catch (e: any) {
        res.status(500).json({ error: "Failed to fetch payrolls" });
      }
    });

    router.get(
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
          res.json(payroll);
        } catch (e: any) {
          res.status(500).json({ error: "Failed to fetch payroll details" });
        }
      },
    );

    router.delete(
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

    router.delete(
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

    router.put(
      "/api/finance/payrolls/:id/pay",
      requireRole(["FC", "FINANCE"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin } = req.body;
          if (
            !pin ||
            !isValidDailyAuthKey(getActor(req), pin)
          ) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }
          const payroll = db
            .prepare("SELECT * FROM finance_payroll WHERE id = ?")
            .get(req.params.id) as any;
          if (!payroll)
            return res.status(404).json({ error: "Payroll not found" });
          if (payroll.status === "PAID") {
            return res.status(400).json({ error: "Payroll has already been disbursed (PAID)." });
          }

          const userEmail = getActor(req);
          const nowIso = new Date().toISOString();
          const payrollPeriodKey =
            payroll.period_key || resolvePeriodKey(payroll.period_month, payroll.period_year, payroll.period_name);

          assertAccountingPeriodOpen(db, `${payrollPeriodKey}-01`);
          assertAccountingPeriodOpen(db, nowIso);

          db.transaction(() => {
            const upd = db.prepare(
              "UPDATE finance_payroll SET status = 'PAID', paid_at = CURRENT_TIMESTAMP, period_key = ? WHERE id = ? AND status != 'PAID'",
            ).run(payrollPeriodKey, req.params.id);
            if (upd.changes === 0) {
              throw new Error("Payroll has already been disbursed (PAID).");
            }

            // PIPE: Mark HR payslips as PAID for this canonical period_key OR period_month
            db.prepare(
              "UPDATE hr_payslips SET status = 'PAID', period_key = ? WHERE period_key = ? OR LOWER(TRIM(period_month)) = LOWER(TRIM(?))",
            ).run(payrollPeriodKey, payrollPeriodKey, payroll.period_name || "");

            // INSERT GL TRANSACTION
            const txId =
              "TX-PRL-" + Date.now() + "-" + Math.floor(Math.random() * 1000);
            db.prepare(
              "INSERT INTO finance_transactions (id, type, category, reference_id, amount, payment_method, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            ).run(
              txId,
              "OUT",
              "PAYROLL",
              payroll.id,
              payroll.total_amount,
              "BANK TRANSFER",
              "Payroll Disbursement for " + payroll.period_name,
              userEmail,
            );

            // POST BALANCED DOUBLE ENTRY JOURNAL ATOMICALLY (HPP Direct Labor vs OPEX)
            let details: any[] = [];
            try { details = JSON.parse(payroll.details_json || "[]"); } catch {}
            const totalDirectLabor = Number(payroll.total_direct_labor) || details.filter((d: any) => d.cost_category === "DIRECT_LABOR").reduce((sum: number, d: any) => sum + (Number(d.gross_pay) || 0), 0);
            const totalOpex = Number(payroll.total_opex) || details.filter((d: any) => d.cost_category !== "DIRECT_LABOR").reduce((sum: number, d: any) => sum + (Number(d.gross_pay) || 0), 0);
            const totalBpjs = details.reduce((sum: number, d: any) => sum + (Number(d.bpjs_deduction) || 0), 0);
            const totalPph21 = details.reduce((sum: number, d: any) => sum + (Number(d.pph21_deduction) || 0), 0);

            postPayrollDisbursementJournal(db, {
              payroll_id: payroll.id,
              voucher_number: payroll.voucher_number || payroll.id,
              period_name: payroll.period_name || "Payroll",
              entry_date: nowIso,
              total_direct_labor: totalDirectLabor,
              total_opex: totalOpex,
              total_net: Number(payroll.total_amount) || 0,
              total_bpjs: totalBpjs,
              total_pph21: totalPph21,
              user: userEmail,
            });

            syncCollectionToFirestore("finance_payroll", req.params.id, { id: req.params.id, status: 'PAID', paid_at: nowIso, period_key: payrollPeriodKey });
            syncCollectionToFirestore("finance_transactions", txId, {
              id: txId,
              type: "OUT",
              category: "PAYROLL",
              reference_id: payroll.id,
              amount: payroll.total_amount,
              payment_method: "BANK TRANSFER",
              notes: "Payroll Disbursement for " + payroll.period_name,
              created_by: userEmail,
              created_at: nowIso
            });
          })();

          logAudit(
            getActor(req),
            "PAYROLL_PAID",
            "FINANCE",
            req.params.id,
            "Payroll marked as disbursed (PAID)",
          );

          res.json({ success: true });
        } catch (e: any) {
          const msg = e?.message || "Failed to process payroll disbursement";
          res
            .status(msg.includes("PERIOD") || msg.includes("disbursed") ? 400 : 500)
            .json({ error: msg });
        }
      },
    );

    router.put(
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

    router.post(
      "/api/finance/expenses",
      requireRole(["FC", "BOD", "FINANCE", "ADMIN", "SUPERADMIN"]),
      (_req, res) => {
        return res.status(410).json({
          error:
            "Direct Finance expense entry is retired. Submit all non-procurement OPEX vouchers via HR Operational (/operational) with Four-Eyes PIN authorization.",
        });
      },
    );

    router.get(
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

          const invAgg = db
            .prepare(`
              SELECT
                COALESCE(SUM(CASE WHEN status NOT IN ('VOID', 'CANCELLED') THEN COALESCE(NULLIF(dpp, 0), amount, 0) ELSE 0 END), 0) as total_billed,
                COALESCE(SUM(CASE WHEN status NOT IN ('VOID', 'CANCELLED') THEN COALESCE(ppn, 0) ELSE 0 END), 0) as total_tax,
                COALESCE(SUM(CASE WHEN status NOT IN ('VOID', 'CANCELLED') THEN COALESCE(amount_paid, 0) ELSE 0 END), 0) as total_paid,
                COALESCE(SUM(CASE WHEN status NOT IN ('VOID', 'CANCELLED') AND payment_status != 'PAID' THEN MAX(0, COALESCE(NULLIF(grand_total, 0), total_amount, 0) - COALESCE(amount_paid, 0)) ELSE 0 END), 0) as total_receivable
              FROM commercial_invoices
            `)
            .get() as any;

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

    router.put(
      "/api/finance/invoices/:id/pay",
      requireRole(["FC", "SALES", "BOD", "ADMIN", "FINANCE"]),
      validateBody(InvoicePaymentSchema),
      (req, res) => {
        try {
          const { pin, amount, payment_method, notes } = req.body;
          const userEmail = getActor(req);

          if (
            !pin ||
            !isValidDailyAuthKey(userEmail, pin)
          ) {
            return res.status(400).json({ error: "Invalid authorization PIN" });
          }

          const invoice = db
            .prepare("SELECT * FROM commercial_invoices WHERE id = ?")
            .get(req.params.id) as any;
          if (!invoice)
            return res.status(404).json({ error: "Invoice not found" });

          // Reject settlement if invoice is already PAID, VOID, or CANCELLED
          if (invoice.status === "PAID" || invoice.payment_status === "PAID") {
            return res.status(400).json({ error: "Invoice is already fully settled." });
          }
          if (invoice.status === "VOID" || invoice.status === "CANCELLED") {
            return res.status(400).json({ error: "Cannot settle a voided or cancelled invoice." });
          }

          const dpp = Number(invoice.dpp ?? invoice.amount) || 0;
          const ppnRate = invoice.ppn_rate !== undefined && invoice.ppn_rate !== null ? Number(invoice.ppn_rate) : 12;
          const pphRate = invoice.pph_rate !== undefined && invoice.pph_rate !== null ? Number(invoice.pph_rate) : 0;
          const breakdown = calculateFinancialBreakdown({
            dpp,
            taxRate: ppnRate,
            pphRate,
            taxScheme: invoice.tax_scheme || "DPP_NILAI_LAIN",
            roundingFactor: Number(invoice.rounding_factor) || 0,
          });

          const totalAmount = breakdown.grandTotal;
          const targetPayable = breakdown.pphRate > 0 ? breakdown.netPayable : breakdown.grandTotal;
          const currentPaid = Number(invoice.amount_paid) || 0;
          const remainingDue = Math.max(0, targetPayable - currentPaid);

          if (remainingDue <= 0) {
            return res.status(400).json({ error: "Invoice has zero outstanding payable balance." });
          }

          const requestedAmount = Number(amount) > 0 ? Number(amount) : remainingDue;
          if (requestedAmount > remainingDue + 10) { // Reject overpayment
            return res.status(400).json({
              error: `Payment amount (${requestedAmount}) exceeds outstanding balance (${remainingDue}). Overpayment is not allowed.`,
            });
          }

          const payAmount = Math.min(requestedAmount, remainingDue);
          const newPaid = currentPaid + payAmount;
          let paymentStatus = "PARTIAL";
          let mainStatus = invoice.status;

          const isFullySettled = newPaid >= targetPayable - 1; // 1 Rupiah margin for rounding
          if (isFullySettled) {
            paymentStatus = "PAID";
            mainStatus = "PAID";
          }

          const nowIso = new Date().toISOString();
          assertAccountingPeriodOpen(db, nowIso);

          db.transaction(() => {
            const paidAtClause = isFullySettled ? ", paid_at = CURRENT_TIMESTAMP" : "";
            db.prepare(
              `UPDATE commercial_invoices SET amount_paid = ?, total_amount = ?, grand_total = ?, ppn = ?, pph = ?, payment_status = ?, status = ?${paidAtClause} WHERE id = ?`,
            ).run(newPaid, totalAmount, totalAmount, breakdown.ppnAmount, breakdown.pphAmount, paymentStatus, mainStatus, req.params.id);

            const txId =
              "TX-INV-" + Date.now() + "-" + Math.floor(Math.random() * 1000);
            
            // Record actual cash/bank receipt (the actual money entering accounts)
            db.prepare(
              "INSERT INTO finance_transactions (id, type, category, reference_id, amount, payment_method, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            ).run(
              txId,
              "IN",
              "RECEIVABLE",
              invoice.id,
              payAmount, // Actual cash received into company accounts
              payment_method || "BANK TRANSFER",
              (notes ? notes + " - " : "") + `Pelunasan Invoice ${invoice.ci_number} (Uang Diterima: ${payAmount}, Sisa: ${Math.max(0, remainingDue - payAmount)})`,
              userEmail,
            );

            // Atomic Automated Accounting Bridge: Post Customer Payment Journal (Debit Bank/Cash, Credit Accounts Receivable)
            postInvoicePaymentJournal(db, {
              ci_id: invoice.id,
              ci_number: invoice.ci_number || invoice.id,
              payment_amount: payAmount,
              user: userEmail,
            });

            syncCollectionToFirestore("commercial_invoices", req.params.id, {
              id: req.params.id,
              amount_paid: newPaid,
              total_amount: totalAmount,
              grand_total: totalAmount,
              ppn: breakdown.ppnAmount,
              pph: breakdown.pphAmount,
              payment_status: paymentStatus,
              status: mainStatus,
              paid_at: nowIso
            });
            syncCollectionToFirestore("finance_transactions", txId, {
              id: txId,
              type: "IN",
              category: "RECEIVABLE",
              reference_id: invoice.id,
              amount: payAmount,
              payment_method: payment_method || "BANK TRANSFER",
              notes: (notes ? notes + " - " : "") + "Pelunasan Invoice " + invoice.ci_number,
              created_by: userEmail,
              created_at: nowIso
            });
          })();

          logAudit(
            userEmail,
            "INVOICE_PAID",
            "FINANCE",
            req.params.id,
            `Commercial Invoice payment recorded: ${payAmount}`,
          );
          res.json({ success: true, payment_status: paymentStatus });
        } catch (e: any) {
          console.error("Mark invoice paid failed:", e);
          const msg = e?.message || "Internal server error";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg.includes("PERIOD") ? msg : "Failed to mark as paid: " + msg });
        }
      },
    );

    router.put(
      "/api/finance/invoices/:id/void",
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

          const invoice = db
            .prepare("SELECT * FROM commercial_invoices WHERE id = ?")
            .get(req.params.id) as any;
          if (!invoice)
            return res.status(404).json({ error: "Invoice not found" });
          if (
            invoice.status !== "PAID" &&
            invoice.payment_status !== "PARTIAL"
          ) {
            return res
              .status(400)
              .json({
                error:
                  "Can only void paid or partially paid invoices to reverse transactions.",
              });
          }

          const userEmail = getActor(req);
          const nowIso = new Date().toISOString();
          assertAccountingPeriodOpen(db, nowIso);

          db.transaction(() => {
            // 1. Revert Invoice Status
            db.prepare(
              "UPDATE commercial_invoices SET amount_paid = 0, payment_status = 'UNPAID', status = 'SENT' WHERE id = ?",
            ).run(req.params.id);

            // 2. Insert Compensating Transaction (OUT) to reverse the IN
            db.prepare(
              `
             INSERT INTO finance_transactions (
                id, type, amount, category, reference_id, notes, created_by
             ) VALUES (?, ?, ?, ?, ?, ?, ?)
           `,
            ).run(
              "TX-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
              "OUT",
              invoice.amount_paid || invoice.amount, // Reverse exactly what was paid
              "GENERAL",
              req.params.id,
              "Void/Reversal of Invoice " +
                invoice.ci_number +
                (notes ? " - " + notes : ""),
              userEmail,
            );

            // 3. Post Atomic Reversal Journal Entry (Dr 1102 AR, Cr 1101 Bank/Cash)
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
          console.error("Void invoice failed:", e);
          const msg = e?.message || "Failed to void invoice";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    router.get(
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

    router.post(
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

          syncCollectionToFirestore("purchase_orders", req.params.id, {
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

    router.put(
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

            syncCollectionToFirestore("purchase_orders", req.params.id, {
              id: req.params.id,
              amount_paid: newPaid,
              payment_status: paymentStatus,
              status: mainStatus,
              payment_source: effectiveSource,
              vendor_invoice_number: vendor_invoice_number || null,
              vendor_invoice_amount: vendor_invoice_amount || null,
              bill_journal_entry_number: billJournalNumber,
            });
            syncCollectionToFirestore("finance_transactions", txId, {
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

    router.get(
      "/api/finance/journals",
      requireRole(["FC", "BOD", "SALES", "PURCHASING", "ADMIN", "FINANCE"]),
      async (req, res) => {
        try {
          const { reference_type, search, limit = 150 } = req.query;
          const result = await financeService.getJournalEntries({
            category: (reference_type as string) || "ALL",
            search: (search as string) || "",
            limit: Number(limit) || 150,
          });
          res.json({ success: true, data: result });
        } catch (e: any) {
          console.error("Fetch journals error:", e);
          res.status(500).json({ error: "Failed to fetch journal entries: " + (e as any).message });
        }
      }
    );

    router.get(
      "/api/finance/journal-entries",
      requireRole(["FC", "BOD", "SALES", "PURCHASING", "ADMIN", "FINANCE"]),
      async (req, res) => {
        try {
          const { category, search, limit = 150 } = req.query;
          const result = await financeService.getJournalEntries({
            category: (category as string) || "ALL",
            search: (search as string) || "",
            limit: Number(limit) || 150,
          });
          res.json({ success: true, data: result });
        } catch (e: any) {
          console.error("Fetch journal entries error:", e);
          res.status(500).json({ error: "Failed to fetch journal entries: " + (e as any).message });
        }
      }
    );

    router.post(
      "/api/finance/journal-entries",
      requireRole(["FC", "BOD", "ADMIN", "FINANCE"]),
      validateBody(CreateJournalEntrySchema),
      async (req, res) => {
        try {
          const userEmail = getActor(req);
          const result = await financeService.postJournalEntry(req.body, userEmail);
          logAudit(
            userEmail,
            "CREATE_JOURNAL_ENTRY",
            "FINANCE",
            result.id,
            `Manual journal entry created: ${result.entry_number} (Debit: ${result.total_debit})`
          );
          res.status(201).json({ success: true, data: result });
        } catch (e: any) {
          res.status(400).json({ error: e.message || "Failed to create journal entry" });
        }
      }
    );

    router.post(
      "/api/finance/journals",
      requireRole(["FC", "BOD", "ADMIN", "FINANCE"]),
      validateBody(CreateJournalEntrySchema),
      async (req, res) => {
        try {
          const userEmail = getActor(req);
          const result = await financeService.postJournalEntry(req.body, userEmail);
          res.status(201).json({ success: true, data: result });
        } catch (e: any) {
          res.status(400).json({ error: e.message || "Failed to create journal entry" });
        }
      }
    );

    // --- CHART OF ACCOUNTS (COA) API ---
    router.get(
      "/api/finance/chart-of-accounts",
      requireRole(["FC", "BOD", "ADMIN", "SALES", "PURCHASING", "FINANCE"]),
      async (req, res) => {
        try {
          const accounts = await financeService.getChartOfAccounts();
          res.json({ success: true, data: accounts });
        } catch (e: any) {
          res.status(500).json({ error: "Failed to fetch chart of accounts: " + e.message });
        }
      }
    );

    router.post(
      "/api/finance/chart-of-accounts",
      requireRole(["FC", "BOD", "ADMIN", "FINANCE"]),
      validateBody(COAAccountSchema),
      async (req, res) => {
        try {
          const userEmail = getActor(req);
          const result = await financeService.createAccount(req.body);
          logAudit(userEmail, "CREATE_COA", "FINANCE", result.id, `Created COA account ${req.body.code} - ${req.body.name}`);
          res.status(201).json({ success: true, data: result });
        } catch (e: any) {
          res.status(400).json({ error: e.message || "Failed to create COA account" });
        }
      }
    );

    // --- TRIAL BALANCE & FINANCIAL STATEMENTS API ---
    router.get(
      "/api/finance/trial-balance",
      requireRole(["FC", "BOD", "ADMIN", "FINANCE"]),
      (req, res) => {
        try {
          const periodKeyParam = String(req.query.period_key || "").trim();
          if (periodKeyParam && periodKeyParam !== "ALL") {
            const normalizedKey = resolvePeriodKey(null, null, periodKeyParam);
            const pkg = computePeriodFinancialPackage(db, normalizedKey);
            return res.json({
              success: true,
              period_key: normalizedKey,
              data: pkg.trial_balance.map((r: any) => ({
                ...r,
                total_debit: r.period_debit,
                total_credit: r.period_credit,
              })),
              summary: {
                total_debit: pkg.trial_balance_summary.period_debit,
                total_credit: pkg.trial_balance_summary.period_credit,
                closing_debit: pkg.trial_balance_summary.closing_debit,
                closing_credit: pkg.trial_balance_summary.closing_credit,
                is_balanced: pkg.trial_balance_summary.is_balanced,
              },
            });
          }

          const rows = db.prepare(`
            SELECT 
              coa.code, 
              coa.name, 
              coa.category, 
              coa.type, 
              coa.normal_balance,
              COALESCE(SUM(jel.debit), 0) as total_debit,
              COALESCE(SUM(jel.credit), 0) as total_credit
            FROM chart_of_accounts coa
            LEFT JOIN journal_entry_lines jel ON coa.code = jel.account_code
            GROUP BY coa.code, coa.name, coa.category, coa.type, coa.normal_balance
            ORDER BY coa.code ASC
          `).all() as any[];

          let totalDebit = 0;
          let totalCredit = 0;

          const trialBalance = rows.map((r) => {
            const rawDebit = Number(r.total_debit) || 0;
            const rawCredit = Number(r.total_credit) || 0;
            totalDebit += rawDebit;
            totalCredit += rawCredit;

            let balanceDebit = 0;
            let balanceCredit = 0;
            if (r.normal_balance === "DEBIT") {
              const diff = rawDebit - rawCredit;
              if (diff >= 0) balanceDebit = diff;
              else balanceCredit = Math.abs(diff);
            } else {
              const diff = rawCredit - rawDebit;
              if (diff >= 0) balanceCredit = diff;
              else balanceDebit = Math.abs(diff);
            }

            return {
              ...r,
              balance_debit: balanceDebit,
              balance_credit: balanceCredit,
            };
          });

          res.json({
            success: true,
            period_key: "ALL",
            data: trialBalance,
            summary: {
              total_debit: totalDebit,
              total_credit: totalCredit,
              is_balanced: Math.abs(totalDebit - totalCredit) < 1,
            },
          });
        } catch (e: any) {
          res.status(500).json({ error: "Failed to generate trial balance: " + e.message });
        }
      }
    );

    // --- ACCOUNTING PERIODS & LOCKING API ---
    router.get(
      "/api/finance/periods",
      requireRole(["FC", "BOD", "ADMIN", "FINANCE"]),
      (req, res) => {
        try {
          const periods = db.prepare(`
            SELECT ap.*,
              (SELECT COUNT(*) FROM journal_entries je WHERE strftime('%Y-%m', je.entry_date) = ap.period_key) as journal_count,
              (SELECT COALESCE(SUM(je.total_debit), 0) FROM journal_entries je WHERE strftime('%Y-%m', je.entry_date) = ap.period_key) as total_volume
            FROM accounting_periods ap
            ORDER BY ap.period_key DESC
          `).all();
          res.json({ success: true, data: periods });
        } catch (e: any) {
          res.status(500).json({ error: "Failed to fetch periods: " + e.message });
        }
      }
    );

    router.post(
      "/api/finance/periods",
      requireRole(["FC", "BOD", "ADMIN", "FINANCE"]),
      (req, res) => {
        try {
          const { period_key, period_name, start_date, end_date, notes } = req.body;
          if (!period_key || !period_name || !start_date || !end_date) {
            return res.status(400).json({ error: "Semua data periode wajib diisi (key, name, start, end)." });
          }

          const id = `PER-${period_key}`;
          db.prepare(`
            INSERT INTO accounting_periods (id, period_key, period_name, start_date, end_date, status, notes)
            VALUES (?, ?, ?, ?, ?, 'OPEN', ?)
          `).run(id, period_key, period_name, start_date, end_date, notes || null);

          logAudit(
            getActor(req),
            "CREATE_PERIOD",
            "ACCOUNTING_PERIOD",
            id,
            `Created accounting period ${period_name} (${period_key})`
          );

          res.json({ success: true, id });
        } catch (e: any) {
          res.status(500).json({ error: "Failed to create period: " + e.message });
        }
      }
    );

    router.put(
      "/api/finance/periods/:id/status",
      requireRole(["FC", "BOD", "ADMIN", "FINANCE"]),
      (req: any, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { status, pin, notes, reopen_reason } = req.body;
          const userEmail = getActor(req);
          const actorRole = String(req.userRole || req.user?.role || "").trim().toUpperCase();

          if (!["OPEN", "SOFT_LOCKED", "HARD_CLOSED"].includes(status)) {
            return res.status(400).json({ error: "Invalid status: Must be OPEN, SOFT_LOCKED, or HARD_CLOSED" });
          }

          const period = db.prepare("SELECT * FROM accounting_periods WHERE id = ?").get(req.params.id) as any;
          if (!period) return res.status(404).json({ error: "Periode akuntansi tidak ditemukan." });

          // Governance 1: Reopening a HARD_CLOSED period is strictly restricted to BOD / FC / DIRECTOR with audit reason + PIN
          if (period.status === "HARD_CLOSED" && status !== "HARD_CLOSED") {
            if (!["BOD", "FC", "DIRECTOR"].includes(actorRole)) {
              return res.status(403).json({
                error: "Akses ditolak: Periode HARD_CLOSED terkunci total. Hanya BOD atau Finance Controller (FC) yang dapat membuka kembali periode.",
              });
            }
            if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
              return res.status(400).json({ error: "PIN otorisasi harian BOD/FC tidak valid." });
            }
            const cleanReason = String(reopen_reason || notes || "").trim();
            if (cleanReason.length < 10) {
              return res.status(400).json({
                error: "Alasan pembukaan kembali periode HARD_CLOSED wajib diisi minimal 10 karakter.",
              });
            }

            const nowIso = new Date().toISOString();
            db.prepare(`
              UPDATE accounting_periods
              SET status = 'SOFT_LOCKED',
                  reopened_by = ?,
                  reopened_at = ?,
                  reopen_reason = ?,
                  reopen_count = COALESCE(reopen_count, 0) + 1
              WHERE id = ?
            `).run(userEmail, nowIso, cleanReason, req.params.id);

            const updated = db.prepare("SELECT * FROM accounting_periods WHERE id = ?").get(req.params.id) as any;
            if (updated) syncCollectionToFirestore("accounting_periods", req.params.id, updated);

            logAudit(
              userEmail,
              "REOPEN_HARD_CLOSED_PERIOD",
              "ACCOUNTING_PERIOD",
              req.params.id,
              `BOD/FC (${actorRole}) reopened HARD_CLOSED period ${period.period_key} -> SOFT_LOCKED. Reason: ${cleanReason}`,
            );

            return res.json({ success: true, status: "SOFT_LOCKED", period: updated });
          }

          // Governance 2: Hard-closing requires active 15-24 window + PIN + 100% Required Items + Trial Balance equilibrium + Immutable Snapshot
          if (status === "HARD_CLOSED") {
            assertClosingWindowOpen();
            if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
              return res.status(400).json({ error: "PIN otorisasi harian tidak valid untuk Hard Close." });
            }
            const state = buildFullClosingWorkspaceState(db, period.period_key);
            if (!state.checklist_summary.all_required_satisfied) {
              return res.status(403).json({
                error: `HARD CLOSE DITOLAK: Masih ada ${state.checklist_summary.required_pending} Required Items belum terisi/terverifikasi.`,
                missing_items: state.checklist_summary.pending_titles,
              });
            }
            if (!state.financial_preview.trial_balance_summary.is_balanced) {
              return res.status(400).json({
                error: "HARD CLOSE DITOLAK: Neraca Saldo (Trial Balance) periode tidak seimbang.",
              });
            }
          }

          // Governance 3: Moving OPEN -> SOFT_LOCKED also enforces the 15-24 monthly closing schedule
          if (status === "SOFT_LOCKED" && period.status === "OPEN") {
            assertClosingWindowOpen();
          }

          if (status === "OPEN" && (!pin || !isValidDailyAuthKey(userEmail, pin))) {
            return res.status(400).json({ error: "PIN otorisasi harian tidak valid untuk membuka kunci periode." });
          }

          const now = new Date().toISOString();
          let lockedBy = period.locked_by;
          let lockedAt = period.locked_at;
          let closedBy = period.closed_by;
          let closedAt = period.closed_at;

          if (status === "SOFT_LOCKED") {
            lockedBy = userEmail;
            lockedAt = now;
          } else if (status === "HARD_CLOSED") {
            lockedBy = lockedBy || userEmail;
            lockedAt = lockedAt || now;
            closedBy = userEmail;
            closedAt = now;
          } else if (status === "OPEN") {
            lockedBy = null;
            lockedAt = null;
            closedBy = null;
            closedAt = null;
          }

          let snapshotMeta: any = null;
          db.transaction(() => {
            if (status === "HARD_CLOSED") {
              snapshotMeta = createClosingSnapshot(db, period.period_key, userEmail, notes);
            }
            db.prepare(`
              UPDATE accounting_periods 
              SET status = ?, locked_by = ?, locked_at = ?, closed_by = ?, closed_at = ?, notes = COALESCE(?, notes)
              WHERE id = ?
            `).run(status, lockedBy, lockedAt, closedBy, closedAt, notes || null, req.params.id);
          })();

          const updatedPeriod = db.prepare("SELECT * FROM accounting_periods WHERE id = ?").get(req.params.id) as any;
          if (updatedPeriod) syncCollectionToFirestore("accounting_periods", req.params.id, updatedPeriod);
          if (snapshotMeta) {
            const snap = db.prepare("SELECT * FROM closing_snapshots WHERE id = ?").get(snapshotMeta.id) as any;
            if (snap) syncCollectionToFirestore("closing_snapshots", snapshotMeta.id, snap);
          }

          logAudit(
            userEmail,
            "CHANGE_PERIOD_STATUS",
            "ACCOUNTING_PERIOD",
            req.params.id,
            `Status periode ${period.period_key} diubah ke ${status}${snapshotMeta ? ` (Snapshot ${snapshotMeta.id})` : ""}`
          );

          res.json({ success: true, status, snapshot: snapshotMeta });
        } catch (e: any) {
          const msg = e?.message || "Failed to update period status";
          res.status(msg.startsWith("CLOSING_WINDOW_LOCKED") ? 403 : 400).json({ error: msg });
        }
      }
    );

    // --- AR AGING & INTELLIGENT DUNNING API ---
    router.get(
      "/api/finance/ar-aging",
      requireRole(["FC", "SALES", "BOD", "ADMIN", "FINANCE"]),
      (req, res) => {
        try {
          const invoices = db.prepare(`
            SELECT 
              ci.*,
              c.name as customer_name,
              c.phone as customer_phone,
              c.email as customer_email,
              dn.dn_number
            FROM commercial_invoices ci
            LEFT JOIN customers c ON ci.customer_id = c.id
            LEFT JOIN delivery_notes dn ON ci.dn_id = dn.id
            WHERE ci.status != 'PAID' AND ci.payment_status != 'PAID'
            ORDER BY ci.created_at ASC
          `).all() as any[];

          const today = new Date();
          let currentTotal = 0;
          let bucket1_30 = 0;
          let bucket31_60 = 0;
          let bucket61_90 = 0;
          let bucketOver90 = 0;

          const detailedInvoices = invoices.map(inv => {
            const grandTotal = Number(inv.grand_total || inv.total_amount || 0);
            const paid = Number(inv.amount_paid || 0);
            const outstanding = Math.max(0, grandTotal - paid);

            // Calculate due date based on payment terms
            let termDays = 30;
            if (inv.payment_terms === "Net 14") termDays = 14;
            else if (inv.payment_terms === "Net 45") termDays = 45;
            else if (inv.payment_terms === "Net 60") termDays = 60;
            else if (inv.payment_terms === "Due on Receipt") termDays = 0;

            const issueDate = new Date(inv.created_at || Date.now());
            const dueDate = new Date(issueDate);
            dueDate.setDate(dueDate.getDate() + termDays);

            const diffTime = today.getTime() - dueDate.getTime();
            const daysOverdue = Math.floor(diffTime / (1000 * 60 * 60 * 24));

            let agingBucket = "CURRENT";
            let dunningLevel = "NONE";

            if (daysOverdue <= 0) {
              agingBucket = "CURRENT";
              currentTotal += outstanding;
              dunningLevel = "NORMAL_REMINDER";
            } else if (daysOverdue <= 30) {
              agingBucket = "1-30_DAYS";
              bucket1_30 += outstanding;
              dunningLevel = "FIRST_NOTICE";
            } else if (daysOverdue <= 60) {
              agingBucket = "31-60_DAYS";
              bucket31_60 += outstanding;
              dunningLevel = "SECOND_WARNING";
            } else if (daysOverdue <= 90) {
              agingBucket = "61-90_DAYS";
              bucket61_90 += outstanding;
              dunningLevel = "LEGAL_PRE_NOTICE";
            } else {
              agingBucket = "OVER_90_DAYS";
              bucketOver90 += outstanding;
              dunningLevel = "CREDIT_HOLD_LEGAL";
            }

            return {
              ...inv,
              grand_total: grandTotal,
              amount_paid: paid,
              outstanding_amount: outstanding,
              days_overdue: Math.max(0, daysOverdue),
              due_date: dueDate.toISOString().split("T")[0],
              aging_bucket: agingBucket,
              dunning_level: dunningLevel,
            };
          });

          res.json({
            success: true,
            total_outstanding: currentTotal + bucket1_30 + bucket31_60 + bucket61_90 + bucketOver90,
            buckets: {
              current: currentTotal,
              days_1_30: bucket1_30,
              days_31_60: bucket31_60,
              days_61_90: bucket61_90,
              days_over_90: bucketOver90,
            },
            invoices: detailedInvoices,
          });
        } catch (e: any) {
          res.status(500).json({ error: "Failed to generate AR aging report: " + e.message });
        }
      }
    );

    // --- CASHFLOW FORECASTING ENGINE API ---
    router.get(
      "/api/finance/cashflow-forecast",
      requireRole(["FC", "BOD", "ADMIN", "FINANCE"]),
      (req, res) => {
        try {
          // 1. Current Cash & Bank Balance
          const bankBalanceRow = db.prepare(`
            SELECT COALESCE(SUM(debit) - SUM(credit), 0) as current_cash
            FROM journal_entry_lines
            WHERE account_code = '1101'
          `).get() as any;
          const startingCash = Number(bankBalanceRow?.current_cash || 0);

          // 2. Expected Inflows (Unpaid Invoices)
          const unpaidInvoices = db.prepare(`
            SELECT id, ci_number, customer_id, total_amount, grand_total, amount_paid, payment_terms, created_at
            FROM commercial_invoices
            WHERE status != 'PAID' AND payment_status != 'PAID'
          `).all() as any[];

          // 3. Expected Outflows (Unpaid Approved/Finished POs)
          const unpaidPos = db.prepare(`
            SELECT id, po_number, supplier_id, total_amount, grand_total, amount_paid, payment_terms, created_at
            FROM purchase_orders
            WHERE status IN ('APPROVED', 'RECEIVED', 'FINISHED') AND payment_status != 'PAID'
          `).all() as any[];

          // 4. Pending Payroll Obligations
          const pendingPayrolls = db.prepare(`
            SELECT id, voucher_number, period_name, total_amount, created_at
            FROM finance_payroll
            WHERE status IN ('DRAFTED', 'AUTHORIZED')
          `).all() as any[];

          const weeks = [
            { week_label: "Current Week (W+1)", inflows: 0, outflows: 0, net: 0, projected_balance: startingCash },
            { week_label: "Week 2 (W+2)", inflows: 0, outflows: 0, net: 0, projected_balance: 0 },
            { week_label: "Week 3 (W+3)", inflows: 0, outflows: 0, net: 0, projected_balance: 0 },
            { week_label: "Week 4 (W+4)", inflows: 0, outflows: 0, net: 0, projected_balance: 0 },
          ];

          const now = Date.now();
          const oneWeekMs = 7 * 24 * 60 * 60 * 1000;

          // Bucket Inflows
          for (const inv of unpaidInvoices) {
            const outstanding = Math.max(0, Number(inv.grand_total || inv.total_amount) - Number(inv.amount_paid || 0));
            const ageDays = (now - new Date(inv.created_at || now).getTime()) / (1000 * 60 * 60 * 24);
            if (ageDays > 30) {
              weeks[0].inflows += outstanding * 0.8; // High probability this week
            } else if (ageDays > 14) {
              weeks[1].inflows += outstanding;
            } else {
              weeks[2].inflows += outstanding;
            }
          }

          // Bucket Outflows (POs)
          for (const po of unpaidPos) {
            const remaining = Math.max(0, Number(po.grand_total || po.total_amount) - Number(po.amount_paid || 0));
            weeks[0].outflows += remaining * 0.5;
            weeks[1].outflows += remaining * 0.5;
          }

          // Bucket Payrolls (usually due end of month / W+1 or W+2)
          for (const pay of pendingPayrolls) {
            weeks[0].outflows += Number(pay.total_amount || 0);
          }

          // Cumulative Projection
          let runningBalance = startingCash;
          for (let i = 0; i < weeks.length; i++) {
            weeks[i].net = weeks[i].inflows - weeks[i].outflows;
            runningBalance += weeks[i].net;
            weeks[i].projected_balance = runningBalance;
          }

          res.json({
            success: true,
            starting_cash: startingCash,
            forecast: weeks,
            burn_rate_weekly: Math.round((weeks[0].outflows + weeks[1].outflows) / 2),
            runway_weeks: runningBalance > 0 ? Math.round(startingCash / ((weeks[0].outflows || 1) / 2)) : 0,
          });
        } catch (e: any) {
          res.status(500).json({ error: "Failed to generate cashflow forecast: " + e.message });
        }
      }
    );

    // ============================================================================
    // UNIFIED OPERATIONAL EXPENSE (OPEX) HUB API (Direct OPEX -> Finance Approval / Accrual -> Settlement / Void -> Book Closing)
    // ============================================================================
    router.get(
      "/api/finance/opex",
      requireRole(["HR", "FINANCE", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"]),
      (req: any, res) => {
        try {
          const callerRole = String(req.userRole || req.user?.role || "").trim().toUpperCase();
          const canViewTreasury = callerRole === "FINANCE" || isExecutiveActor(req);

          const requestedPeriod = String(req.query.period_key || "").trim();
          const isAllPeriods = requestedPeriod.toUpperCase() === "ALL";
          const includeDrafts =
            String(req.query.include_drafts || "").trim() === "1" ||
            String(req.query.include_drafts || "").trim().toLowerCase() === "true";
          const periodKey = isAllPeriods
            ? "ALL"
            : /^\d{4}-\d{2}$/.test(requestedPeriod)
              ? requestedPeriod
              : resolvePeriodKey(null, null, requestedPeriod);
          const effectiveMonthKey = isAllPeriods ? resolvePeriodKey(null, null, "") : periodKey;
          const [yStr, mStr] = effectiveMonthKey.split("-");
          const pYear = Number(yStr);
          const pMonth = Number(mStr);

          // 0. Purge legacy ghost PENDING_FINANCE rows auto-created from General PRs to close the double-pay loophole permanently
          try {
            db.prepare(
              "DELETE FROM operational_expenses WHERE pr_id IS NOT NULL AND pr_id != '' AND status = 'PENDING_FINANCE'",
            ).run();
          } catch {
            // ignore cleanup errors
          }

          // 1. Fetch direct OPEX vouchers/requests (pure Direct OPEX, never duplicated PRs)
          const draftFilterSql = includeDrafts ? "" : "AND oe.status NOT IN ('DRAFTED', 'REVISION')";
          const periodFilterSql = isAllPeriods ? "" : "AND oe.period_key = ?";
          const requestsStmt = db.prepare(`
              SELECT oe.*
              FROM operational_expenses oe
              WHERE (oe.pr_id IS NULL OR oe.pr_id = '')
                ${periodFilterSql}
                ${draftFilterSql}
              ORDER BY
                CASE
                  WHEN oe.status = 'REVISION' THEN 0
                  WHEN oe.status = 'DRAFTED' THEN 1
                  WHEN oe.status = 'PENDING_FINANCE' THEN 2
                  WHEN oe.status = 'ACCRUED' THEN 3
                  WHEN oe.status = 'APPROVED_PAID' THEN 4
                  ELSE 5
                END,
                oe.created_at DESC
            `);
          const requests = (isAllPeriods ? requestsStmt.all() : requestsStmt.all(periodKey)) as any[];

          // 1b. Read-only Linked Procurement Commitments (Finance & Executive only)
          let linkedPoCommitments: any[] = [];
          if (canViewTreasury && !isAllPeriods) {
            try {
              linkedPoCommitments = db
                .prepare(`
                  SELECT
                    pr.id as pr_id,
                    pr.pr_number,
                    pr.department,
                    pr.category,
                    pr.title,
                    pr.status as pr_status,
                    pr.created_at,
                    COALESCE(NULLIF(pr.total_estimated_cost, 0), (SELECT COALESCE(SUM(pri.qty * COALESCE(pri.unit_price, 0)), 0) FROM pr_items pri WHERE pri.pr_id = pr.id), 0) as estimated_cost,
                    po.id as po_id,
                    po.po_number,
                    po.supplier_name,
                    po.status as po_status,
                    po.payment_status as po_payment_status,
                    COALESCE(NULLIF(po.grand_total, 0), po.total_amount, 0) as po_total,
                    COALESCE(po.amount_paid, 0) as amount_paid,
                    po.expense_coa_code,
                    po.bill_verified_at,
                    po.bill_journal_entry_number,
                    (SELECT g.qc_status FROM grns g WHERE g.po_id = po.id ORDER BY g.created_at DESC LIMIT 1) as grn_status
                  FROM purchase_requests pr
                  LEFT JOIN (
                    SELECT DISTINCT pr_id, po_id FROM pr_items WHERE po_id IS NOT NULL
                  ) link ON link.pr_id = pr.id
                  LEFT JOIN purchase_orders po ON po.id = link.po_id
                  WHERE pr.project_id IN ('GENERAL', 'CONSUMABLE', 'TRANSPORTATION', 'OTHERS')
                    AND COALESCE(pr.archived, 0) = 0
                    AND pr.status != 'CANCELLED'
                    AND strftime('%Y-%m', pr.created_at) = ?
                  ORDER BY pr.created_at DESC
                `)
                .all(periodKey) as any[];
            } catch (poErr) {
              console.warn("Linked PO commitments query warning:", poErr);
            }
          }

          // 2. Synced Payroll & Legacy Transactions (Finance & Executive only)
          let prqRow: any = null;
          let pdvRow: any = null;
          let legacyTxs: any[] = [];
          if (canViewTreasury && !isAllPeriods) {
            prqRow = db
              .prepare(`
                SELECT * FROM payroll_requisitions
                WHERE (period_key = ? OR (period_month = ? AND period_year = ?))
                  AND status NOT IN ('REJECTED', 'CANCELLED')
                ORDER BY created_at DESC LIMIT 1
              `)
              .get(periodKey, pMonth, pYear) as any;

            pdvRow = db
              .prepare(`
                SELECT * FROM finance_payroll
                WHERE (prq_id = ? OR period_key = ? OR (period_month = ? AND period_year = ?))
                ORDER BY created_at DESC LIMIT 1
              `)
              .get(prqRow?.id || "__NONE__", periodKey, pMonth, pYear) as any;

            legacyTxs = db
              .prepare(`
                SELECT ft.*
                FROM finance_transactions ft
                WHERE ft.type = 'OUT'
                  AND ft.category IN ('CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL')
                  AND strftime('%Y-%m', COALESCE(ft.transaction_date, ft.created_at)) = ?
                  AND NOT EXISTS (
                    SELECT 1 FROM operational_expenses oe
                    WHERE oe.finance_tx_id = ft.id OR oe.settled_tx_id = ft.id OR oe.expense_number = ft.reference_id
                  )
                ORDER BY ft.transaction_date DESC
              `)
              .all(periodKey) as any[];
          }

          const payrollOpexSalary = canViewTreasury ? Number(prqRow?.total_opex || pdvRow?.total_opex || 0) : 0;
          const payrollDirectLabor = canViewTreasury ? Number(prqRow?.total_direct_labor || pdvRow?.total_direct_labor || 0) : 0;
          const payrollNetTotal = canViewTreasury ? Number(prqRow?.total_net || pdvRow?.total_amount || 0) : 0;
          const payrollStatus = canViewTreasury ? (pdvRow?.status || prqRow?.status || "NOT_GENERATED") : "REDACTED";

          let utilitiesAmount = 0;
          let unexpectedAmount = 0;
          let logisticsAmount = 0;
          let maintenanceAmount = 0;
          let rndAmount = 0;
          let consumableOtherAmount = 0;
          let draftCount = 0;
          let revisionCount = 0;
          let pendingCount = 0;
          let pendingAmount = 0;
          let accruedCount = 0;
          let accruedAmount = 0;
          let approvedPaidCount = 0;
          let approvedPaidAmount = 0;
          let rejectedCount = 0;
          let voidedCount = 0;
          let voidedAmount = 0;
          let vatInTotal = 0;
          let whtTotal = 0;
          let pettyCashTotal = 0;
          let bankTotal = 0;

          for (const r of requests) {
            const dppExpense = Number(r.dpp_amount > 0 ? r.dpp_amount : r.amount) || 0;
            const grossOrNet = Number(r.amount || 0);
            const coaOrCat = String(r.coa_code || r.category || "").toUpperCase();
            if (r.status === "DRAFTED") {
              draftCount++;
            } else if (r.status === "REVISION") {
              revisionCount++;
            } else if (r.status === "PENDING_FINANCE") {
              pendingCount++;
              pendingAmount += dppExpense;
            } else if (r.status === "REJECTED") {
              rejectedCount++;
            } else if (r.status === "VOIDED") {
              voidedCount++;
              voidedAmount += dppExpense;
            } else if (r.status === "APPROVED_PAID" || r.status === "ACCRUED") {
              if (r.status === "ACCRUED") {
                accruedCount++;
                accruedAmount += grossOrNet;
              }
              vatInTotal += Number(r.vat_in_amount || 0);
              whtTotal += Number(r.wht_amount || 0);
              if (r.status === "APPROVED_PAID") {
                approvedPaidCount++;
                approvedPaidAmount += grossOrNet;
                if (String(r.payment_source || "").toUpperCase() === "PETTY_CASH_1109") {
                  pettyCashTotal += grossOrNet;
                } else {
                  bankTotal += grossOrNet;
                }
              }

              if (coaOrCat === "UTILITIES" || coaOrCat === "6104") utilitiesAmount += dppExpense;
              else if (coaOrCat === "UNEXPECTED" || coaOrCat === "6105") unexpectedAmount += dppExpense;
              else if (coaOrCat === "TRANSPORTATION" || coaOrCat === "6103") logisticsAmount += dppExpense;
              else if (coaOrCat === "MAINTENANCE" || coaOrCat === "TOOLING" || coaOrCat === "INFRASTRUCTURE" || coaOrCat === "6106")
                maintenanceAmount += dppExpense;
              else if (coaOrCat === "RND" || coaOrCat === "SPECIAL_DESIGN" || coaOrCat === "6107")
                rndAmount += dppExpense;
              else consumableOtherAmount += dppExpense;
            }
          }

          for (const ltx of legacyTxs) {
            const amt = Number(ltx.amount || 0);
            if (ltx.category === "TRANSPORTATION") logisticsAmount += amt;
            else consumableOtherAmount += amt;
          }

          const totalRealizedOpex =
            (payrollStatus === "PAID" || payrollStatus === "FINISHED" ? payrollOpexSalary : 0) +
            utilitiesAmount +
            unexpectedAmount +
            logisticsAmount +
            maintenanceAmount +
            rndAmount +
            consumableOtherAmount;

          const poCommitmentTotal = canViewTreasury
            ? linkedPoCommitments.reduce(
                (sum, p) => sum + Number(p.po_id ? p.po_total : p.estimated_cost || 0),
                0,
              )
            : 0;

          // Live GL balances for key cash/accrual accounts (strictly Finance/Executive only)
          const cashBalances = canViewTreasury
            ? (db
                .prepare(`
                  SELECT
                    COALESCE(SUM(CASE WHEN jel.account_code = '1101' THEN jel.debit - jel.credit ELSE 0 END), 0) as bank_1101,
                    COALESCE(SUM(CASE WHEN jel.account_code = '1109' THEN jel.debit - jel.credit ELSE 0 END), 0) as petty_cash_1109,
                    COALESCE(SUM(CASE WHEN jel.account_code = '2107' THEN jel.credit - jel.debit ELSE 0 END), 0) as accrued_2107,
                    COALESCE(SUM(CASE WHEN jel.account_code = '1106' THEN jel.debit - jel.credit ELSE 0 END), 0) as vat_in_1106,
                    COALESCE(SUM(CASE WHEN jel.account_code = '2108' THEN jel.credit - jel.debit ELSE 0 END), 0) as wht_2108
                  FROM journal_entry_lines jel
                `)
                .get() as any)
            : null;

          res.json({
            success: true,
            period_key: periodKey,
            treasury_redacted: !canViewTreasury,
            payroll_sync: canViewTreasury
              ? {
                  opex_salary_cost: payrollOpexSalary,
                  direct_labor_cost: payrollDirectLabor,
                  total_gross: payrollNetTotal,
                  payroll_status: payrollStatus,
                  prq_status: prqRow?.status || "DRAFT",
                  requisition_number: prqRow?.requisition_number || null,
                  voucher_number: pdvRow?.voucher_number || pdvRow?.id || null,
                  headcount: Number(prqRow?.headcount || pdvRow?.total_employees || 0),
                }
              : null,
            summary: {
              payroll_opex: payrollOpexSalary,
              payroll_opex_amount: payrollOpexSalary,
              payroll_direct_labor_amount: payrollDirectLabor,
              payroll_net_total: payrollNetTotal,
              payroll_status: payrollStatus,
              prq_number: canViewTreasury ? prqRow?.requisition_number || null : null,
              voucher_number: canViewTreasury ? pdvRow?.voucher_number || pdvRow?.id || null : null,
              utilities: utilitiesAmount,
              utilities_amount: utilitiesAmount,
              unexpected: unexpectedAmount,
              unexpected_amount: unexpectedAmount,
              logistics: logisticsAmount,
              logistics_amount: logisticsAmount,
              maintenance: maintenanceAmount,
              maintenance_amount: maintenanceAmount,
              rnd: rndAmount,
              rnd_amount: rndAmount,
              consumable: consumableOtherAmount,
              others: 0,
              consumable_other_amount: consumableOtherAmount,
              total_approved_opex: totalRealizedOpex,
              total_realized_opex: totalRealizedOpex,
              total_projected_opex:
                payrollOpexSalary +
                utilitiesAmount +
                unexpectedAmount +
                logisticsAmount +
                maintenanceAmount +
                rndAmount +
                consumableOtherAmount +
                pendingAmount,
              draft_count: draftCount,
              revision_count: revisionCount,
              draft_and_revision_count: draftCount + revisionCount,
              pending_count: pendingCount,
              pending_amount: pendingAmount,
              accrued_count: accruedCount,
              accrued_amount: accruedAmount,
              approved_paid_count: approvedPaidCount,
              approved_paid_amount: approvedPaidAmount,
              rejected_count: rejectedCount,
              voided_count: voidedCount,
              voided_amount: voidedAmount,
              vat_in_total: vatInTotal,
              wht_total: whtTotal,
              petty_cash_total: pettyCashTotal,
              bank_total: bankTotal,
              po_commitment_total: poCommitmentTotal,
              gl_bank_1101: canViewTreasury ? Number(cashBalances?.bank_1101 || 0) : null,
              gl_petty_cash_1109: canViewTreasury ? Number(cashBalances?.petty_cash_1109 || 0) : null,
              gl_accrued_2107: canViewTreasury ? Number(cashBalances?.accrued_2107 || 0) : null,
              gl_vat_in_1106: canViewTreasury ? Number(cashBalances?.vat_in_1106 || 0) : null,
              gl_wht_2108: canViewTreasury ? Number(cashBalances?.wht_2108 || 0) : null,
            },
            requests,
            linked_po_commitments: linkedPoCommitments,
            legacy_transactions: legacyTxs,
          });
        } catch (e: any) {
          console.error("Fetch OPEX hub error:", e);
          res.status(500).json({ error: e?.message || "Failed to load OPEX hub" });
        }
      },
    );

    // Submit a new Operational OPEX Voucher strictly via HR Operational (always initialized as DRAFTED)
    router.post(
      "/api/finance/opex",
      requireRole(["HR", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"]),
      (req: any, res) => {
        try {
          const {
            department,
            category,
            coa_code,
            title,
            amount,
            dpp_amount,
            vat_in_amount = 0,
            wht_amount = 0,
            tax_scheme = "NON_PKP",
            vendor_name,
            invoice_number,
            payment_method = "BANK TRANSFER",
            payment_source = "BANK_1101",
            settlement_mode = "IMMEDIATE_CASH",
            expense_date,
            posting_date,
            notes,
            attachment_url,
          } = req.body;

          const userEmail = getActor(req);
          const numAmount = Number(amount);
          const safeVat = Math.round(Math.max(0, Number(vat_in_amount) || 0) * 100) / 100;
          const safeWht = Math.round(Math.max(0, Number(wht_amount) || 0) * 100) / 100;
          const hasExplicitDpp = dpp_amount !== undefined && Number(dpp_amount) > 0;
          const effectiveDpp = hasExplicitDpp
            ? Math.round(Number(dpp_amount) * 100) / 100
            : Math.round(Math.max(0, (numAmount || 0) - safeVat + safeWht) * 100) / 100;

          if (effectiveDpp <= 0) {
            return res.status(400).json({ error: "Base amount / DPP must be greater than 0." });
          }
          if (safeWht > effectiveDpp) {
            return res.status(400).json({ error: "Withholding tax (WHT) cannot exceed base amount (DPP)." });
          }
          if (safeVat > Math.round(effectiveDpp * 0.25)) {
            return res.status(400).json({ error: "Input VAT exceeds statutory limit (max 25% of base amount)." });
          }

          const netCashAmount = Math.round(Math.max(0, effectiveDpp + safeVat - safeWht) * 100) / 100;
          if (netCashAmount <= 0) {
            return res.status(400).json({ error: "Net payable amount must be greater than 0." });
          }

          // Duplicate billing guard: block duplicate active Vendor + Invoice Number entries
          const cleanVendor = String(vendor_name || "").trim();
          const cleanInvoice = String(invoice_number || "").trim();
          if (cleanVendor && cleanInvoice) {
            const dup = db
              .prepare(`
                SELECT id, expense_number, status, vendor_name, invoice_number
                FROM operational_expenses
                WHERE (pr_id IS NULL OR pr_id = '')
                  AND status NOT IN ('VOIDED', 'REJECTED')
                  AND LOWER(TRIM(COALESCE(vendor_name, ''))) = LOWER(?)
                  AND LOWER(TRIM(COALESCE(invoice_number, ''))) = LOWER(?)
                LIMIT 1
              `)
              .get(cleanVendor, cleanInvoice) as any;
            if (dup) {
              return res.status(409).json({
                error: `Duplicate invoice detected: Vendor "${dup.vendor_name}" with Invoice #${dup.invoice_number} is already recorded under ${dup.expense_number} (${dup.status}).`,
              });
            }
          }

          const validCategories = [
            "UTILITIES",
            "UNEXPECTED",
            "TRANSPORTATION",
            "CONSUMABLE",
            "MAINTENANCE",
            "RND",
            "TOOLING",
            "INFRASTRUCTURE",
            "SPECIAL_DESIGN",
            "OTHERS",
          ];
          const cleanCat = String(category || "OTHERS").trim().toUpperCase();
          if (!validCategories.includes(cleanCat)) {
            return res.status(400).json({ error: "Invalid OPEX category." });
          }

          const coaMeta = resolveOpexCoaMeta(coa_code || cleanCat);
          const resolvedCoaCode = coa_code && String(coa_code).trim() ? String(coa_code).trim() : coaMeta.code;
          const validCoa = db.prepare("SELECT code FROM chart_of_accounts WHERE code = ?").get(resolvedCoaCode);
          if (!validCoa) {
            return res.status(400).json({ error: `COA code '${resolvedCoaCode}' does not exist in Chart of Accounts.` });
          }

          const cleanTitle = String(title || notes || "").trim();
          if (!cleanTitle) {
            return res.status(400).json({ error: "Voucher title / purpose is required." });
          }

          const nowIso = new Date().toISOString();
          const targetDate =
            expense_date && /^\d{4}-\d{2}-\d{2}/.test(String(expense_date))
              ? String(expense_date).slice(0, 10)
              : nowIso.slice(0, 10);
          const effectivePostDate =
            posting_date && /^\d{4}-\d{2}-\d{2}/.test(String(posting_date))
              ? String(posting_date).slice(0, 10)
              : targetDate;
          const periodKey = effectivePostDate.slice(0, 7);

          assertAccountingPeriodOpen(db, effectivePostDate);

          const isAccrual =
            String(settlement_mode).toUpperCase() === "ACCRUE_2107" ||
            String(payment_source).toUpperCase() === "ACCRUAL_2107";
          const effectiveSource = isAccrual
            ? "ACCRUAL_2107"
            : String(payment_source).toUpperCase() === "PETTY_CASH_1109"
              ? "PETTY_CASH_1109"
              : "BANK_1101";
          const finalPayMethod =
            effectiveSource === "PETTY_CASH_1109"
              ? "PETTY CASH"
              : effectiveSource === "ACCRUAL_2107"
                ? "ACCRUAL 2107"
                : payment_method || "BANK TRANSFER";

          const opexId = "OPEX-" + crypto.randomUUID();
          const ymPrefix = `OPX-${periodKey.replace("-", "")}-`;
          const existingNums = db
            .prepare("SELECT expense_number FROM operational_expenses WHERE expense_number LIKE ?")
            .all(`${ymPrefix}%`) as Array<{ expense_number: string }>;
          let maxSeq = 0;
          for (const row of existingNums) {
            const tail = String(row.expense_number || "").slice(ymPrefix.length);
            const parsed = parseInt(tail, 10);
            if (Number.isFinite(parsed) && parsed > maxSeq) maxSeq = parsed;
          }
          const opexNumber = `${ymPrefix}${String(maxSeq + 1).padStart(4, "0")}`;
          // All direct operational vouchers submitted via Operational belong strictly to HR
          const cleanDept = "HR";

          // Single point of governance: every non-procurement OPEX voucher starts as DRAFTED
          // and must pass HR Four-Eyes Daily PIN authorization before routing to Finance Hub.
          db.prepare(`
            INSERT INTO operational_expenses (
              id, expense_number, period_key, expense_date, posting_date, department, category, coa_code,
              request_mode, payment_source, dpp_amount, vat_in_amount, wht_amount, tax_scheme,
              vendor_name, invoice_number, title, amount, payment_method, status, requested_by, requested_at, attachment_url, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DIRECT_OPEX', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFTED', ?, ?, ?, ?)
          `).run(
            opexId,
            opexNumber,
            periodKey,
            targetDate,
            effectivePostDate,
            cleanDept,
            cleanCat,
            resolvedCoaCode,
            effectiveSource,
            effectiveDpp,
            safeVat,
            safeWht,
            tax_scheme || "NON_PKP",
            cleanVendor || null,
            cleanInvoice || null,
            cleanTitle,
            netCashAmount,
            finalPayMethod,
            userEmail,
            nowIso,
            String(attachment_url || "").trim() || null,
            String(notes || "").trim() || null,
          );

          logAudit(
            userEmail,
            "OPEX_DRAFT_SUBMITTED",
            "HR",
            opexId,
            `Submitted OPEX voucher ${opexNumber} as DRAFTED (${resolvedCoaCode} · ${cleanCat} - ${cleanDept}) Rp ${netCashAmount}`,
          );

          res.json({
            success: true,
            id: opexId,
            expense_number: opexNumber,
            status: "DRAFTED",
          });
        } catch (e: any) {
          console.error("Submit OPEX error:", e);
          const msg = e?.message || "Failed to submit operational expense";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    // Edit & Resubmit a DRAFTED or REVISION Operational OPEX Voucher back to DRAFTED
    router.put(
      "/api/finance/opex/:id",
      requireRole(["HR", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"]),
      (req: any, res) => {
        try {
          const existing = db
            .prepare("SELECT * FROM operational_expenses WHERE id = ?")
            .get(req.params.id) as any;
          if (!existing) {
            return res.status(404).json({ error: "OPEX voucher not found." });
          }
          if (existing.pr_id) {
            return res.status(400).json({ error: "Procurement-linked OPEX rows cannot be edited directly." });
          }
          if (!["DRAFTED", "REVISION"].includes(existing.status)) {
            return res.status(400).json({
              error: `Only DRAFTED or REVISION vouchers can be edited (current status: ${existing.status}).`,
            });
          }

          const userEmail = getActor(req);
          const level = (req.userLevel || req.user?.level || "STAFF").toString().trim().toUpperCase();
          if (
            !isExecutiveActor(req) &&
            level === "STAFF" &&
            String(existing.requested_by || "").trim().toLowerCase() !== String(userEmail || "").trim().toLowerCase()
          ) {
            return res.status(403).json({
              error: "Staff users can only edit drafts or revisions they created themselves.",
            });
          }

          const {
            department,
            category,
            coa_code,
            title,
            amount,
            dpp_amount,
            vat_in_amount = 0,
            wht_amount = 0,
            tax_scheme = "NON_PKP",
            vendor_name,
            invoice_number,
            payment_method,
            payment_source = "BANK_1101",
            settlement_mode = "IMMEDIATE_CASH",
            expense_date,
            posting_date,
            notes,
            attachment_url,
          } = req.body;

          const safeVat = Math.round(Math.max(0, Number(vat_in_amount) || 0) * 100) / 100;
          const safeWht = Math.round(Math.max(0, Number(wht_amount) || 0) * 100) / 100;
          const numAmount = Number(amount);
          const hasExplicitDpp = dpp_amount !== undefined && Number(dpp_amount) > 0;
          const effectiveDpp = hasExplicitDpp
            ? Math.round(Number(dpp_amount) * 100) / 100
            : Math.round(Math.max(0, (numAmount || 0) - safeVat + safeWht) * 100) / 100;

          if (effectiveDpp <= 0) {
            return res.status(400).json({ error: "Base amount / DPP must be greater than 0." });
          }
          if (safeWht > effectiveDpp) {
            return res.status(400).json({ error: "Withholding tax (WHT) cannot exceed base amount (DPP)." });
          }
          if (safeVat > Math.round(effectiveDpp * 0.25)) {
            return res.status(400).json({ error: "Input VAT exceeds statutory limit (max 25% of base amount)." });
          }

          const netCashAmount = Math.round(Math.max(0, effectiveDpp + safeVat - safeWht) * 100) / 100;
          if (netCashAmount <= 0) {
            return res.status(400).json({ error: "Net payable amount must be greater than 0." });
          }

          // Duplicate billing guard (excluding self)
          const cleanVendor = String(vendor_name || "").trim();
          const cleanInvoice = String(invoice_number || "").trim();
          if (cleanVendor && cleanInvoice) {
            const dup = db
              .prepare(`
                SELECT id, expense_number, status, vendor_name, invoice_number
                FROM operational_expenses
                WHERE id != ?
                  AND (pr_id IS NULL OR pr_id = '')
                  AND status NOT IN ('VOIDED', 'REJECTED')
                  AND LOWER(TRIM(COALESCE(vendor_name, ''))) = LOWER(?)
                  AND LOWER(TRIM(COALESCE(invoice_number, ''))) = LOWER(?)
                LIMIT 1
              `)
              .get(existing.id, cleanVendor, cleanInvoice) as any;
            if (dup) {
              return res.status(409).json({
                error: `Duplicate invoice detected: Vendor "${dup.vendor_name}" with Invoice #${dup.invoice_number} is already recorded under ${dup.expense_number} (${dup.status}).`,
              });
            }
          }

          const validCategories = [
            "UTILITIES",
            "UNEXPECTED",
            "TRANSPORTATION",
            "CONSUMABLE",
            "MAINTENANCE",
            "RND",
            "TOOLING",
            "INFRASTRUCTURE",
            "SPECIAL_DESIGN",
            "OTHERS",
          ];
          const cleanCat = String(category || existing.category || "OTHERS").trim().toUpperCase();
          if (!validCategories.includes(cleanCat)) {
            return res.status(400).json({ error: "Invalid OPEX category." });
          }

          const coaMeta = resolveOpexCoaMeta(coa_code || cleanCat);
          const resolvedCoaCode = coa_code && String(coa_code).trim() ? String(coa_code).trim() : coaMeta.code;
          const validCoa = db.prepare("SELECT code FROM chart_of_accounts WHERE code = ?").get(resolvedCoaCode);
          if (!validCoa) {
            return res.status(400).json({ error: `COA code '${resolvedCoaCode}' was not found.` });
          }

          const cleanTitle = String(title || notes || existing.title || "").trim();
          if (!cleanTitle) {
            return res.status(400).json({ error: "Voucher title / purpose is required." });
          }

          const targetDate =
            expense_date && /^\d{4}-\d{2}-\d{2}/.test(String(expense_date))
              ? String(expense_date).slice(0, 10)
              : existing.expense_date;
          const effectivePostDate =
            posting_date && /^\d{4}-\d{2}-\d{2}/.test(String(posting_date))
              ? String(posting_date).slice(0, 10)
              : targetDate;
          const periodKey = effectivePostDate.slice(0, 7);

          assertAccountingPeriodOpen(db, effectivePostDate);

          const isAccrual =
            String(settlement_mode).toUpperCase() === "ACCRUE_2107" ||
            String(payment_source).toUpperCase() === "ACCRUAL_2107";
          const effectiveSource = isAccrual
            ? "ACCRUAL_2107"
            : String(payment_source).toUpperCase() === "PETTY_CASH_1109"
              ? "PETTY_CASH_1109"
              : "BANK_1101";
          const finalPayMethod =
            effectiveSource === "PETTY_CASH_1109"
              ? "PETTY CASH"
              : effectiveSource === "ACCRUAL_2107"
                ? "ACCRUAL 2107"
                : payment_method || "BANK TRANSFER";
          // Enforce HR liability on all Operational OPEX vouchers
          const cleanDept = "HR";

          db.prepare(`
            UPDATE operational_expenses
            SET period_key = ?,
                expense_date = ?,
                posting_date = ?,
                department = ?,
                category = ?,
                coa_code = ?,
                payment_source = ?,
                dpp_amount = ?,
                vat_in_amount = ?,
                wht_amount = ?,
                tax_scheme = ?,
                vendor_name = ?,
                invoice_number = ?,
                title = ?,
                amount = ?,
                payment_method = ?,
                attachment_url = ?,
                notes = ?,
                status = 'DRAFTED',
                dept_authorized_by = NULL,
                dept_authorized_at = NULL,
                dept_authorized_doc = NULL,
                revision_note = NULL,
                revised_by = NULL,
                revised_at = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status IN ('DRAFTED', 'REVISION')
          `).run(
            periodKey,
            targetDate,
            effectivePostDate,
            cleanDept,
            cleanCat,
            resolvedCoaCode,
            effectiveSource,
            effectiveDpp,
            safeVat,
            safeWht,
            tax_scheme || "NON_PKP",
            cleanVendor || null,
            cleanInvoice || null,
            cleanTitle,
            netCashAmount,
            finalPayMethod,
            String(attachment_url || "").trim() || null,
            String(notes || "").trim() || null,
            existing.id,
          );

          logAudit(
            userEmail,
            "OPEX_VOUCHER_UPDATED",
            "HR",
            existing.id,
            `Updated & resubmitted OPEX ${existing.expense_number} (${resolvedCoaCode}) Rp ${netCashAmount} -> DRAFTED`,
          );

          res.json({
            success: true,
            id: existing.id,
            expense_number: existing.expense_number,
            status: "DRAFTED",
          });
        } catch (e: any) {
          console.error("Update OPEX error:", e);
          const msg = e?.message || "Failed to update OPEX voucher";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    // Departmental Four-Eyes PIN Authorization (DRAFTED -> PENDING_FINANCE for Finance Hub GL Processing)
    router.post(
      "/api/finance/opex/:id/dept-authorize",
      requireRole(["HR", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"]),
      (req: any, res) => {
        try {
          if (!requireOperationalAuthAccess(req, res)) return;
          const { pin, authorized_doc } = req.body;
          const userEmail = getActor(req);

          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "Invalid Daily Authorization PIN." });
          }

          const opex = db
            .prepare("SELECT * FROM operational_expenses WHERE id = ?")
            .get(req.params.id) as any;
          if (!opex) {
            return res.status(404).json({ error: "OPEX voucher not found." });
          }
          if (opex.pr_id) {
            return res.status(400).json({ error: "Procurement-linked PRs are authorized in General Requests." });
          }
          if (opex.status !== "DRAFTED") {
            return res.status(400).json({
              error: `Only DRAFTED vouchers can receive departmental authorization (current: ${opex.status}).`,
            });
          }

          // Four-Eyes Segregation of Duties: Creator cannot self-authorize unless Executive override (FC/BOD/DIRECTOR/ADMIN/SUPERADMIN)
          if (
            !isExecutiveActor(req) &&
            String(opex.requested_by || "").trim().toLowerCase() === String(userEmail || "").trim().toLowerCase()
          ) {
            return res.status(403).json({
              error:
                "Four-eyes rule violation: voucher creator cannot self-authorize. Another HR Supervisor/Manager or FC/BOD must authorize this voucher.",
            });
          }

          // Mandatory Supporting Evidence Gate before HR PIN Authorization
          const missingEvidence: string[] = [];
          if (!String(opex.vendor_name || "").trim()) {
            missingEvidence.push("Vendor / Payee");
          }
          if (!String(opex.attachment_url || "").trim()) {
            missingEvidence.push("Supporting Receipt attachment");
          }
          if (missingEvidence.length > 0) {
            return res.status(400).json({
              error: `HR authorization blocked: missing ${missingEvidence.join(" and ")}. Please edit the draft to attach required evidence first.`,
            });
          }

          // Period Lock Check before releasing to Finance queue
          const effectiveDate = opex.posting_date || opex.expense_date || new Date().toISOString().slice(0, 10);
          assertAccountingPeriodOpen(db, effectiveDate);

          const nowIso = new Date().toISOString();
          const sigDoc =
            authorized_doc ||
            `Digitally Authorized by ${userEmail} (${req.userRole || "HR"}) on ${nowIso}`;

          const upd = db.prepare(`
            UPDATE operational_expenses
            SET status = 'PENDING_FINANCE',
                dept_authorized_by = ?,
                dept_authorized_at = ?,
                dept_authorized_doc = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'DRAFTED'
          `).run(userEmail, nowIso, sigDoc, opex.id);

          if (upd.changes === 0) {
            return res.status(409).json({ error: "Voucher status changed concurrently." });
          }

          logAudit(
            userEmail,
            "OPEX_DEPT_AUTHORIZED",
            "HR",
            opex.id,
            `Four-Eyes authorized OPEX ${opex.expense_number} (${opex.coa_code}) Rp ${opex.amount} -> PENDING_FINANCE`,
          );

          res.json({
            success: true,
            status: "PENDING_FINANCE",
            dept_authorized_by: userEmail,
            dept_authorized_at: nowIso,
          });
        } catch (e: any) {
          console.error("Dept authorize OPEX error:", e);
          const msg = e?.message || "Failed to authorize OPEX voucher";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    // Departmental Revision Return (DRAFTED -> REVISION with mandatory note)
    router.post(
      "/api/finance/opex/:id/dept-revise",
      requireRole(["HR", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"]),
      (req: any, res) => {
        try {
          if (!requireOperationalAuthAccess(req, res)) return;
          const { revision_note } = req.body;
          const userEmail = getActor(req);
          const cleanNote = String(revision_note || "").trim();

          if (cleanNote.length < 3) {
            return res.status(400).json({ error: "Revision note is required (minimum 3 characters)." });
          }

          const opex = db
            .prepare("SELECT * FROM operational_expenses WHERE id = ?")
            .get(req.params.id) as any;
          if (!opex) {
            return res.status(404).json({ error: "OPEX voucher not found." });
          }
          if (opex.pr_id) {
            return res.status(400).json({ error: "Procurement-linked PRs are revised in General Requests." });
          }
          if (opex.status !== "DRAFTED") {
            return res.status(400).json({
              error: `Only DRAFTED vouchers can be returned for revision (current: ${opex.status}).`,
            });
          }

          const nowIso = new Date().toISOString();
          const upd = db.prepare(`
            UPDATE operational_expenses
            SET status = 'REVISION',
                revision_note = ?,
                revised_by = ?,
                revised_at = ?,
                dept_authorized_by = NULL,
                dept_authorized_at = NULL,
                dept_authorized_doc = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'DRAFTED'
          `).run(cleanNote, userEmail, nowIso, opex.id);

          if (upd.changes === 0) {
            return res.status(409).json({ error: "Voucher status changed concurrently." });
          }

          logAudit(
            userEmail,
            "OPEX_DEPT_REVISED",
            "HR",
            opex.id,
            `Returned OPEX ${opex.expense_number} for revision: ${cleanNote}`,
          );

          res.json({
            success: true,
            status: "REVISION",
            revision_note: cleanNote,
            revised_by: userEmail,
          });
        } catch (e: any) {
          console.error("Dept revise OPEX error:", e);
          res.status(500).json({ error: e?.message || "Failed to return OPEX voucher for revision" });
        }
      },
    );

    // Delete DRAFTED or REVISION OPEX Voucher prior to Finance submission
    router.delete(
      "/api/finance/opex/:id",
      requireRole(["HR", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"]),
      (req: any, res) => {
        try {
          const opex = db
            .prepare("SELECT * FROM operational_expenses WHERE id = ?")
            .get(req.params.id) as any;
          if (!opex) {
            return res.status(404).json({ error: "OPEX voucher not found." });
          }
          if (opex.pr_id) {
            return res.status(400).json({ error: "Procurement-linked rows cannot be deleted here." });
          }
          if (!["DRAFTED", "REVISION"].includes(opex.status)) {
            return res.status(400).json({
              error: `Only DRAFTED or REVISION vouchers can be deleted (current status: ${opex.status}).`,
            });
          }

          const userEmail = getActor(req);
          const level = (req.userLevel || req.user?.level || "STAFF").toString().trim().toUpperCase();
          if (
            !isExecutiveActor(req) &&
            level === "STAFF" &&
            String(opex.requested_by || "").trim().toLowerCase() !== String(userEmail || "").trim().toLowerCase()
          ) {
            return res.status(403).json({
              error: "Staff users can only delete drafts they created themselves.",
            });
          }

          db.prepare("DELETE FROM operational_expenses WHERE id = ? AND status IN ('DRAFTED', 'REVISION')").run(opex.id);
          logAudit(userEmail, "OPEX_DRAFT_DELETED", "HR", opex.id, `Deleted draft OPEX ${opex.expense_number}`);
          res.json({ success: true });
        } catch (e: any) {
          console.error("Delete OPEX draft error:", e);
          res.status(500).json({ error: e?.message || "Failed to delete OPEX draft" });
        }
      },
    );

    // Finance Approval & Disbursement / Accrual, Return to HR Revision, or PIN-authorized Terminal Rejection
    router.post(
      "/api/finance/opex/:id/authorize",
      requireRole(["FC", "BOD", "FINANCE", "ADMIN", "SUPERADMIN"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const {
            action = "APPROVE",
            pin,
            payment_method,
            payment_source,
            settlement_mode = "IMMEDIATE_CASH",
            posting_date,
            coa_code,
            rejection_reason,
            revision_note,
          } = req.body;
          const userEmail = getActor(req);
          const upperAction = String(action || "APPROVE").trim().toUpperCase();

          const opex = db
            .prepare("SELECT * FROM operational_expenses WHERE id = ?")
            .get(req.params.id) as any;
          if (!opex) {
            return res.status(404).json({ error: "OPEX voucher not found." });
          }
          if (opex.pr_id) {
            return res.status(400).json({
              error: `This item is linked to Procurement PR ${opex.pr_number || opex.pr_id}. Approval and payment are processed via PO -> Payables.`,
            });
          }
          if (opex.status !== "PENDING_FINANCE") {
            return res.status(400).json({ error: `OPEX voucher is already in status ${opex.status}.` });
          }

          const nowIso = new Date().toISOString();

          // Return to HR Operational for correction -> resets HR PIN signature (Four-Eyes re-auth required on resubmit)
          if (upperAction === "RETURN_REVISION" || upperAction === "REVISION") {
            const cleanNote = String(revision_note || rejection_reason || "").trim();
            if (cleanNote.length < 3) {
              return res.status(400).json({ error: "Revision note is required (minimum 3 characters)." });
            }

            const upd = db.prepare(`
              UPDATE operational_expenses
              SET status = 'REVISION',
                  revision_note = ?,
                  revised_by = ?,
                  revised_at = ?,
                  dept_authorized_by = NULL,
                  dept_authorized_at = NULL,
                  dept_authorized_doc = NULL,
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND status = 'PENDING_FINANCE'
            `).run(cleanNote, userEmail, nowIso, opex.id);

            if (upd.changes === 0) {
              return res.status(409).json({ error: "Voucher status changed concurrently." });
            }

            logAudit(
              userEmail,
              "OPEX_RETURNED_FOR_REVISION",
              "FINANCE",
              opex.id,
              `Returned OPEX ${opex.expense_number} back to HR Operational (REVISION): ${cleanNote}`,
            );

            return res.json({
              success: true,
              status: "REVISION",
              revision_note: cleanNote,
              revised_by: userEmail,
            });
          }

          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "Invalid Daily Authorization PIN." });
          }

          if (upperAction === "REJECT") {
            const cleanReason = String(rejection_reason || "Rejected by Finance").trim();
            db.prepare(`
              UPDATE operational_expenses
              SET status = 'REJECTED',
                  approved_by = ?,
                  approved_at = ?,
                  rejection_reason = ?,
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND status = 'PENDING_FINANCE'
            `).run(userEmail, nowIso, cleanReason, opex.id);

            logAudit(
              userEmail,
              "OPEX_REQUEST_REJECTED",
              "FINANCE",
              opex.id,
              `Rejected OPEX ${opex.expense_number}: ${cleanReason}`,
            );

            return res.json({ success: true, status: "REJECTED" });
          }

          const effectivePostDate =
            posting_date && /^\d{4}-\d{2}-\d{2}/.test(String(posting_date))
              ? String(posting_date).slice(0, 10)
              : opex.posting_date && /^\d{4}-\d{2}-\d{2}/.test(String(opex.posting_date))
                ? String(opex.posting_date).slice(0, 10)
                : opex.expense_date
                  ? String(opex.expense_date).slice(0, 10)
                  : nowIso.slice(0, 10);
          const entryDateIso = `${effectivePostDate}T12:00:00.000Z`;
          const effectivePeriodKey = effectivePostDate.slice(0, 7);

          assertAccountingPeriodOpen(db, entryDateIso);

          const isAccrual =
            String(settlement_mode).toUpperCase() === "ACCRUE_2107" ||
            String(payment_source || "").toUpperCase() === "ACCRUAL_2107";
          const effectiveSource = isAccrual
            ? "ACCRUAL_2107"
            : String(payment_source || opex.payment_source || "BANK_1101").toUpperCase() === "PETTY_CASH_1109"
              ? "PETTY_CASH_1109"
              : "BANK_1101";

          const resolvedCoaCode = coa_code && String(coa_code).trim()
            ? String(coa_code).trim()
            : opex.coa_code || resolveOpexCoaMeta(opex.category).code;

          const txId = isAccrual ? null : "TX-EXP-" + Date.now() + "-" + Math.floor(Math.random() * 1000);
          const txCategory =
            opex.category === "UTILITIES" ||
            opex.category === "MAINTENANCE" ||
            opex.category === "RND" ||
            opex.category === "TOOLING" ||
            opex.category === "INFRASTRUCTURE" ||
            opex.category === "SPECIAL_DESIGN"
              ? "CONSUMABLE"
              : opex.category === "UNEXPECTED"
                ? "OTHERS"
                : opex.category;
          const finalPayMethod =
            effectiveSource === "PETTY_CASH_1109"
              ? "PETTY CASH"
              : effectiveSource === "ACCRUAL_2107"
                ? "ACCRUAL 2107"
                : payment_method || opex.payment_method || "BANK TRANSFER";
          const nextStatus = isAccrual ? "ACCRUED" : "APPROVED_PAID";

          let journalNumber: string | null = null;
          db.transaction(() => {
            const upd = db.prepare(`
              UPDATE operational_expenses
              SET status = ?,
                  period_key = ?,
                  posting_date = ?,
                  coa_code = ?,
                  payment_source = ?,
                  payment_method = ?,
                  approved_by = ?,
                  approved_at = ?,
                  finance_tx_id = ?,
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND status = 'PENDING_FINANCE'
            `).run(
              nextStatus,
              effectivePeriodKey,
              effectivePostDate,
              resolvedCoaCode,
              effectiveSource,
              finalPayMethod,
              userEmail,
              nowIso,
              txId,
              opex.id,
            );

            if (upd.changes === 0) {
              throw new Error("Pengajuan OPEX sudah diproses sebelumnya.");
            }

            if (txId) {
              db.prepare(
                "INSERT INTO finance_transactions (id, type, category, reference_id, amount, payment_method, notes, transaction_date, created_by) VALUES (?, 'OUT', ?, ?, ?, ?, ?, ?, ?)",
              ).run(
                txId,
                txCategory,
                opex.expense_number,
                Number(opex.amount),
                finalPayMethod,
                `[${opex.expense_number}] [${opex.department}] ${opex.title}`,
                entryDateIso,
                userEmail,
              );
            }

            journalNumber = postExpenseJournal(db, {
              tx_id: txId || opex.id,
              reference_number: opex.expense_number,
              category: opex.category,
              coa_code: resolvedCoaCode,
              amount: Number(opex.amount),
              dpp_amount: opex.dpp_amount ? Number(opex.dpp_amount) : undefined,
              vat_in_amount: Number(opex.vat_in_amount || 0),
              wht_amount: Number(opex.wht_amount || 0),
              payment_source: effectiveSource,
              notes: `[${opex.department}] ${opex.title}${opex.notes ? " - " + opex.notes : ""}`,
              entry_date: entryDateIso,
              user: userEmail,
            });

            db.prepare(
              "UPDATE operational_expenses SET journal_entry_number = ? WHERE id = ?",
            ).run(journalNumber, opex.id);
          })();

          logAudit(
            userEmail,
            isAccrual ? "OPEX_REQUEST_ACCRUED" : "OPEX_REQUEST_APPROVED",
            "FINANCE",
            opex.id,
            `${isAccrual ? "Accrued (2107)" : "Approved & disbursed"} OPEX ${opex.expense_number} (${resolvedCoaCode}) Rp ${opex.amount} -> GL ${journalNumber}`,
          );

          res.json({
            success: true,
            status: nextStatus,
            finance_tx_id: txId,
            journal_entry_number: journalNumber,
          });
        } catch (e: any) {
          console.error("Authorize OPEX error:", e);
          const msg = e?.message || "Failed to authorize OPEX request";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    // Settle an ACCRUED OPEX voucher (Dr 2107 Accrued Expenses / Cr 1101 Bank or 1109 Petty Cash)
    router.post(
      "/api/finance/opex/:id/settle",
      requireRole(["FC", "BOD", "FINANCE", "ADMIN", "SUPERADMIN"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin, payment_source = "BANK_1101", payment_method, posting_date, notes } = req.body;
          const userEmail = getActor(req);

          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "PIN Otorisasi Harian tidak valid." });
          }

          const opex = db
            .prepare("SELECT * FROM operational_expenses WHERE id = ?")
            .get(req.params.id) as any;
          if (!opex) return res.status(404).json({ error: "Voucher OPEX tidak ditemukan." });
          if (opex.status !== "ACCRUED") {
            return res.status(400).json({ error: `Hanya OPEX berstatus ACCRUED yang dapat dilunasi (status saat ini: ${opex.status}).` });
          }

          const nowIso = new Date().toISOString();
          const settleDate =
            posting_date && /^\d{4}-\d{2}-\d{2}/.test(String(posting_date))
              ? String(posting_date).slice(0, 10)
              : nowIso.slice(0, 10);
          const settleDateIso = `${settleDate}T12:00:00.000Z`;
          assertAccountingPeriodOpen(db, settleDateIso);

          const effectiveSource =
            String(payment_source || "").toUpperCase() === "PETTY_CASH_1109"
              ? "PETTY_CASH_1109"
              : "BANK_1101";
          const finalPayMethod =
            effectiveSource === "PETTY_CASH_1109"
              ? "PETTY CASH"
              : payment_method || "BANK TRANSFER";

          const txId = "TX-STL-" + Date.now() + "-" + Math.floor(Math.random() * 1000);
          let settleJournal: string | null = null;

          db.transaction(() => {
            const upd = db.prepare(`
              UPDATE operational_expenses
              SET status = 'APPROVED_PAID',
                  payment_source = ?,
                  payment_method = ?,
                  settled_tx_id = ?,
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND status = 'ACCRUED'
            `).run(effectiveSource, finalPayMethod, txId, opex.id);

            if (upd.changes === 0) {
              throw new Error("Voucher akrual OPEX sudah dilunasi sebelumnya.");
            }

            db.prepare(
              "INSERT INTO finance_transactions (id, type, category, reference_id, amount, payment_method, notes, transaction_date, created_by) VALUES (?, 'OUT', 'PAYABLE', ?, ?, ?, ?, ?, ?)",
            ).run(
              txId,
              opex.expense_number,
              Number(opex.amount),
              finalPayMethod,
              `Pelunasan Akrual [${opex.expense_number}] ${opex.title}${notes ? " - " + notes : ""}`,
              settleDateIso,
              userEmail,
            );

            settleJournal = postAccrualSettlementJournal(db, {
              tx_id: txId,
              reference_number: opex.expense_number,
              amount: Number(opex.amount),
              payment_source: effectiveSource,
              notes: `${opex.title}${notes ? " · " + notes : ""}`,
              entry_date: settleDateIso,
              user: userEmail,
            });

            db.prepare(
              "UPDATE operational_expenses SET settled_journal_number = ? WHERE id = ?",
            ).run(settleJournal, opex.id);
          })();

          logAudit(
            userEmail,
            "OPEX_ACCRUAL_SETTLED",
            "FINANCE",
            opex.id,
            `Settled accrued OPEX ${opex.expense_number} (${effectiveSource}) Rp ${opex.amount} -> GL ${settleJournal}`,
          );

          res.json({
            success: true,
            status: "APPROVED_PAID",
            settled_tx_id: txId,
            settled_journal_number: settleJournal,
          });
        } catch (e: any) {
          console.error("Settle OPEX error:", e);
          const msg = e?.message || "Failed to settle accrued OPEX";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

    // Void / Reverse a Posted OPEX Voucher (APPROVED_PAID or ACCRUED -> VOIDED + Symmetric Reversal GL)
    router.post(
      "/api/finance/opex/:id/void",
      requireRole(["FC", "BOD", "FINANCE", "ADMIN", "SUPERADMIN"]),
      (req, res) => {
        try {
          if (!requireFinanceManager(req, res)) return;
          const { pin, void_reason, void_date } = req.body;
          const userEmail = getActor(req);

          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "PIN Otorisasi Harian tidak valid untuk Void/Reversal OPEX." });
          }

          const cleanReason = String(void_reason || "").trim();
          if (cleanReason.length < 5) {
            return res.status(400).json({ error: "Alasan Void / Reversal wajib diisi minimal 5 karakter." });
          }

          const opex = db
            .prepare("SELECT * FROM operational_expenses WHERE id = ?")
            .get(req.params.id) as any;
          if (!opex) {
            return res.status(404).json({ error: "Voucher OPEX tidak ditemukan." });
          }
          if (!["APPROVED_PAID", "ACCRUED"].includes(opex.status)) {
            return res.status(400).json({ error: `Hanya OPEX berstatus APPROVED_PAID atau ACCRUED yang bisa di-void (status: ${opex.status}).` });
          }

          const nowIso = new Date().toISOString();
          const effectiveVoidDate =
            void_date && /^\d{4}-\d{2}-\d{2}/.test(String(void_date))
              ? `${String(void_date).slice(0, 10)}T12:00:00.000Z`
              : nowIso;

          assertAccountingPeriodOpen(db, effectiveVoidDate);

          let reversalJournal: string | null = null;
          let settleReversalJournal: string | null = null;

          db.transaction(() => {
            const upd = db.prepare(`
              UPDATE operational_expenses
              SET status = 'VOIDED',
                  voided_by = ?,
                  voided_at = ?,
                  void_reason = ?,
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND status IN ('APPROVED_PAID', 'ACCRUED')
            `).run(userEmail, nowIso, cleanReason, opex.id);

            if (upd.changes === 0) {
              throw new Error("Voucher OPEX sudah di-void atau berubah status.");
            }

            // 1. Reverse original EXPENSE journal (matched via finance_tx_id or opex.id)
            const origRefId = opex.finance_tx_id || opex.id;
            const coaMeta = resolveOpexCoaMeta(opex.coa_code || opex.category);
            const isPettyCash = String(opex.payment_source || "").toUpperCase() === "PETTY_CASH_1109";

            reversalJournal = postVoidReversalJournal(db, {
              reference_type: "VOID_REVERSAL",
              reference_id: origRefId,
              reference_number: opex.expense_number,
              original_reference_type: "EXPENSE",
              fallback_debit_account: {
                code: opex.status === "ACCRUED" ? "2107" : isPettyCash ? "1109" : "1101",
                name:
                  opex.status === "ACCRUED"
                    ? "Beban Yang Masih Harus Dibayar (Accrued Expenses)"
                    : isPettyCash
                      ? "Kas Kecil Operasional (Petty Cash)"
                      : "Kas & Rekening Bank (Cash & Bank)",
              },
              fallback_credit_account: { code: opex.coa_code || coaMeta.code, name: coaMeta.name },
              fallback_amount: Number(opex.amount) || 0,
              description: `Void/Reversal OPEX ${opex.expense_number}: ${cleanReason}`,
              entry_date: effectiveVoidDate,
              user: userEmail,
            });

            // 2. If originally paid in cash (initial or via accrual settlement), insert compensating cash IN transaction
            const cashTxIdToReverse = opex.settled_tx_id || opex.finance_tx_id;
            if (cashTxIdToReverse) {
              db.prepare(
                "INSERT INTO finance_transactions (id, type, category, reference_id, amount, payment_method, notes, transaction_date, created_by) VALUES (?, 'IN', 'GENERAL', ?, ?, ?, ?, ?, ?)",
              ).run(
                "TX-VOID-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
                opex.expense_number,
                Number(opex.amount),
                opex.payment_method || "BANK TRANSFER",
                `Void/Reversal [${opex.expense_number}]: ${cleanReason}`,
                effectiveVoidDate,
                userEmail,
              );
            }

            // 3. If it was ACCRUED first and then SETTLED later, also reverse the settlement journal (Dr 1101/1109 / Cr 2107)
            if (opex.settled_tx_id) {
              settleReversalJournal = postVoidReversalJournal(db, {
                reference_type: "VOID_REVERSAL",
                reference_id: opex.settled_tx_id,
                reference_number: opex.expense_number,
                original_reference_type: "EXPENSE",
                fallback_debit_account: {
                  code: isPettyCash ? "1109" : "1101",
                  name: isPettyCash ? "Kas Kecil Operasional (Petty Cash)" : "Kas & Rekening Bank (Cash & Bank)",
                },
                fallback_credit_account: {
                  code: "2107",
                  name: "Beban Yang Masih Harus Dibayar (Accrued Expenses)",
                },
                fallback_amount: Number(opex.amount) || 0,
                description: `Void/Reversal Settlement OPEX ${opex.expense_number}: ${cleanReason}`,
                entry_date: effectiveVoidDate,
                user: userEmail,
              });
            }

            const combinedRev = [reversalJournal, settleReversalJournal].filter(Boolean).join(" / ");
            db.prepare(
              "UPDATE operational_expenses SET reversal_journal_number = ? WHERE id = ?",
            ).run(combinedRev || null, opex.id);
          })();

          logAudit(
            userEmail,
            "OPEX_VOID_REVERSED",
            "FINANCE",
            opex.id,
            `Voided OPEX ${opex.expense_number} (${opex.amount}). Reversal GL: ${reversalJournal || "-"}`,
          );

          res.json({
            success: true,
            status: "VOIDED",
            reversal_journal_number: [reversalJournal, settleReversalJournal].filter(Boolean).join(" / "),
          });
        } catch (e: any) {
          console.error("Void OPEX error:", e);
          const msg = e?.message || "Failed to void OPEX";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );



