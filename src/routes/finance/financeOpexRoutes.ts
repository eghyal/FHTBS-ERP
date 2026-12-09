import { isValidDailyAuthKey } from "../../utils/auth.ts";
import { Router } from "express";
import db from "../../db/database.ts";
import { requireRole, getActor } from "../../middleware/auth.ts";
import { validateBody } from "../../middleware/validate.ts";
import { CreateJournalEntrySchema, COAAccountSchema, InvoicePaymentSchema } from "../../schemas/index.ts";
import { financeService } from "../../services/financeService.ts";
import { logAudit } from "../../utils/audit.ts";
import { syncCollectionToFirestore } from "../../db/firebaseSync.ts";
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
import bcrypt from "bcrypt";
import crypto from "crypto";

import { isExecutiveActor, requireFinanceManager, requireOperationalAuthAccess } from "./financeAuthHelpers.ts";

export const financeOpexRouter = Router();

    // ============================================================================
    // UNIFIED OPERATIONAL EXPENSE (OPEX) HUB API (Direct OPEX -> Finance Approval / Accrual -> Settlement / Void -> Book Closing)
    // ============================================================================
    financeOpexRouter.get(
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
    financeOpexRouter.post(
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
    financeOpexRouter.put(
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
    financeOpexRouter.post(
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
    financeOpexRouter.post(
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
    financeOpexRouter.delete(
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
    financeOpexRouter.post(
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
    financeOpexRouter.post(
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
    financeOpexRouter.post(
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
