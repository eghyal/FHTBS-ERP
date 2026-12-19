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
import bcrypt from "bcrypt";
import crypto from "crypto";

import { isExecutiveActor, requireFinanceManager, requireOperationalAuthAccess } from "./financeAuthHelpers.ts";
import {
  DeliveryArError,
  computeCanonicalInvoiceBalance,
  createArDunningReminder,
  getUnifiedArControlSummary,
  quarantineLegacyWaveDeliveries,
} from "../../services/sales/deliveryManifestArService.ts";

export const financeLedgerPeriodsRouter = Router();

    financeLedgerPeriodsRouter.get(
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

    financeLedgerPeriodsRouter.get(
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

    financeLedgerPeriodsRouter.post(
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

    financeLedgerPeriodsRouter.post(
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
    financeLedgerPeriodsRouter.get(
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

    financeLedgerPeriodsRouter.post(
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
    financeLedgerPeriodsRouter.get(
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
    financeLedgerPeriodsRouter.get(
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

    financeLedgerPeriodsRouter.post(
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

    financeLedgerPeriodsRouter.put(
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
            if (updated) syncCollectionToCloud("accounting_periods", req.params.id, updated);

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
          if (updatedPeriod) syncCollectionToCloud("accounting_periods", req.params.id, updatedPeriod);
          if (snapshotMeta) {
            const snap = db.prepare("SELECT * FROM closing_snapshots WHERE id = ?").get(snapshotMeta.id) as any;
            if (snap) syncCollectionToCloud("closing_snapshots", snapshotMeta.id, snap);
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
    financeLedgerPeriodsRouter.get(
      "/api/finance/ar-aging",
      requireRole(["FC", "SALES", "BOD", "ADMIN", "FINANCE"]),
      (_req, res) => {
        try {
          quarantineLegacyWaveDeliveries();
          const invoices = db.prepare(`
            SELECT 
              ci.*,
              c.name as customer_name,
              c.phone as customer_phone,
              c.email as customer_email,
              dn.dn_number,
              COALESCE(dn.is_legacy_quarantined, 0) as is_legacy_quarantined,
              dn.legacy_audit_status
            FROM commercial_invoices ci
            LEFT JOIN customers c ON ci.customer_id = c.id
            LEFT JOIN delivery_notes dn ON ci.dn_id = dn.id
            WHERE ci.status NOT IN ('PAID', 'VOID', 'CANCELLED')
              AND ci.payment_status != 'PAID'
              AND COALESCE(ci.invoice_category, 'STANDARD') != 'DOWN_PAYMENT'
            ORDER BY ci.created_at ASC
          `).all() as any[];

          const today = new Date();
          let currentTotal = 0;
          let bucket1_30 = 0;
          let bucket31_60 = 0;
          let bucket61_90 = 0;
          let bucketOver90 = 0;

          const detailedInvoices: any[] = [];
          const quarantinedInvoices: any[] = [];

          for (const inv of invoices) {
            const canonical = computeCanonicalInvoiceBalance(inv);
            const outstanding = canonical.openArBalance;
            if (outstanding <= 0) continue;

            let termDays = 30;
            if (inv.payment_terms === "Net 14") termDays = 14;
            else if (inv.payment_terms === "Net 45") termDays = 45;
            else if (inv.payment_terms === "Net 60") termDays = 60;
            else if (inv.payment_terms === "Due on Receipt") termDays = 0;

            const issueDate = new Date(inv.created_at || Date.now());
            const dueDate = inv.due_date ? new Date(inv.due_date) : new Date(issueDate.getTime() + termDays * 86400000);
            const diffTime = today.getTime() - dueDate.getTime();
            const daysOverdue = Math.floor(diffTime / (1000 * 60 * 60 * 24));

            let agingBucket = "CURRENT";
            let dunningLevel = "NORMAL_REMINDER";
            if (daysOverdue <= 0) {
              agingBucket = "CURRENT";
              dunningLevel = "NORMAL_REMINDER";
            } else if (daysOverdue <= 30) {
              agingBucket = "1-30_DAYS";
              dunningLevel = "FIRST_NOTICE";
            } else if (daysOverdue <= 60) {
              agingBucket = "31-60_DAYS";
              dunningLevel = "SECOND_WARNING";
            } else if (daysOverdue <= 90) {
              agingBucket = "61-90_DAYS";
              dunningLevel = "LEGAL_PRE_NOTICE";
            } else {
              agingBucket = "OVER_90_DAYS";
              dunningLevel = "CREDIT_HOLD_LEGAL";
            }

            const isQuarantined = Number(inv.is_legacy_quarantined || 0) === 1;
            const enrichedRow = {
              ...inv,
              gross_billed: canonical.grossBilled,
              dp_deducted: canonical.dpDeducted,
              grand_total: canonical.netBilledAfterDp,
              amount_paid: canonical.amountPaid,
              disputed_amount: canonical.disputedAmount,
              outstanding_amount: outstanding,
              collectible_balance: canonical.collectibleBalance,
              days_overdue: Math.max(0, daysOverdue),
              due_date: dueDate.toISOString().split("T")[0],
              aging_bucket: agingBucket,
              dunning_level: canonical.disputedAmount > 0 || isQuarantined ? "NONE" : dunningLevel,
              dunning_blocked_reason: isQuarantined
                ? "LEGACY_QUARANTINED_BLOCKED"
                : canonical.disputedAmount > 0
                  ? "ACTIVE_DISPUTE"
                  : null,
            };

            if (isQuarantined) {
              quarantinedInvoices.push(enrichedRow);
            } else {
              if (daysOverdue <= 0) currentTotal += outstanding;
              else if (daysOverdue <= 30) bucket1_30 += outstanding;
              else if (daysOverdue <= 60) bucket31_60 += outstanding;
              else if (daysOverdue <= 90) bucket61_90 += outstanding;
              else bucketOver90 += outstanding;
              detailedInvoices.push(enrichedRow);
            }
          }

          const controlSummary = getUnifiedArControlSummary(db);

          res.json({
            success: true,
            total_outstanding: currentTotal + bucket1_30 + bucket31_60 + bucket61_90 + bucketOver90,
            control_summary: controlSummary,
            buckets: {
              current: currentTotal,
              days_1_30: bucket1_30,
              days_31_60: bucket31_60,
              days_61_90: bucket61_90,
              days_over_90: bucketOver90,
            },
            invoices: detailedInvoices,
            quarantined_invoices: quarantinedInvoices,
          });
        } catch (e: any) {
          res.status(500).json({ error: "Failed to generate AR aging report: " + e.message });
        }
      }
    );

    financeLedgerPeriodsRouter.get(
      "/api/finance/ar-control-summary",
      requireRole(["FC", "SALES", "BOD", "ADMIN", "FINANCE"]),
      (_req, res) => {
        try {
          quarantineLegacyWaveDeliveries();
          res.json({ success: true, data: getUnifiedArControlSummary(db) });
        } catch (e: any) {
          res.status(500).json({ error: e.message || "Failed to fetch AR control summary" });
        }
      },
    );

    financeLedgerPeriodsRouter.post(
      "/api/finance/ar-reminders",
      requireRole(["FC", "SALES", "BOD", "ADMIN", "FINANCE"]),
      (req, res) => {
        try {
          const actor = getActor(req);
          const { invoice_id, channel } = req.body || {};
          if (!invoice_id) return res.status(400).json({ error: "invoice_id is required" });
          const out = createArDunningReminder({ invoice_id, channel, actor });
          logAudit(actor, "SEND_AR_REMINDER", "COMMERCIAL_INVOICE", invoice_id, `Reminder ${out.reminder_id} (${out.status})`);
          res.json({ success: true, ...out });
        } catch (e: any) {
          if (e instanceof DeliveryArError) {
            return res.status(e.status).json({ code: e.code, error: e.message, details: e.details });
          }
          res.status(500).json({ error: e.message || "Failed to create AR reminder" });
        }
      },
    );

    // --- CASHFLOW FORECASTING ENGINE API ---
    financeLedgerPeriodsRouter.get(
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
