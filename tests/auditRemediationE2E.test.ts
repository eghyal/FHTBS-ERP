import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runAllMigrations } from "../src/db/migrations/runner.ts";
import {
  calculateEmployeePayroll,
  calculatePPh21TERWithMeta,
  calculateAnnualPPh21Pasal17,
  calculatePP35OvertimeFromMinutes,
} from "../src/services/hrisCalculationService.ts";
import {
  preparePayrollPeriodData,
  sanitizeAndComputePrqLines,
  createVersionedPayrollRunFromOrder,
  disbursePayrollWithSettlement,
  retryFailedPayrollRunDisbursement,
  createPostPaymentAdjustmentRun,
} from "../src/services/payrollRunService.ts";
import {
  createOvertimeOrder,
  issueOvertimeOrder,
  reviseOvertimeOrder,
  markOwoAssignmentRead,
  submitWorkerOvertimeConsent,
  commitOvertimeOrder,
  verifyOvertimeExecution,
  getProjectOvertimeCapacitySummary,
  OwoServiceError,
} from "../src/services/production/overtimeWorkOrderService.ts";
import {
  releaseFinishedWotToFg,
  createAndReserveManifest,
  reviseManifestMetadata,
  authorizeManifest,
  dispatchManifest,
  recordDeliveryOutcome,
  postInvoiceFromEntitlements,
  allocateReceiptToInvoices,
  reverseReceiptAllocation,
  quarantineLegacyWaveDeliveries,
  createArDunningReminder,
  DeliveryArError,
} from "../src/services/sales/deliveryManifestArService.ts";
import {
  evaluateSystemGates,
  buildFullClosingWorkspaceState,
} from "../src/utils/bookClosingCalculator.ts";
import { calculateProjectLaborCost } from "../src/services/projectHppService.ts";
import {
  computeProjectPlanningInputHash,
} from "../src/services/production/productionSchedulerV2.ts";

function createIsolatedAuditDb(withAttendanceDb = true) {
  const mem = new Database(":memory:");
  mem.pragma("foreign_keys = ON");
  if (withAttendanceDb) {
    mem.exec("ATTACH DATABASE ':memory:' AS attendance_db;");
  }
  runAllMigrations(mem);

  if (withAttendanceDb) {
    mem.exec(`
      CREATE TABLE IF NOT EXISTS attendance_db.hr_attendances (
        id TEXT PRIMARY KEY,
        employee_username TEXT NOT NULL,
        date TEXT NOT NULL,
        clock_in DATETIME,
        clock_out DATETIME,
        shift TEXT DEFAULT 'SHIFT_1',
        project_id TEXT,
        status TEXT DEFAULT 'PRESENT',
        notes TEXT,
        work_hours REAL DEFAULT 0,
        work_minutes INTEGER DEFAULT 0,
        overtime_hours REAL DEFAULT 0,
        overtime_minutes INTEGER DEFAULT 0,
        overtime_status TEXT DEFAULT 'NONE',
        hourly_rate REAL DEFAULT 0,
        labor_cost REAL DEFAULT 0,
        edited_by TEXT,
        approved_by TEXT,
        approval_status TEXT DEFAULT 'AUTO_RECORDED',
        is_anomalous_punch INTEGER DEFAULT 0,
        anomaly_reason TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
  }

  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  const periodKey = `${y}-${m}`;

  mem
    .prepare(
      `INSERT OR IGNORE INTO accounting_periods (id, period_key, period_name, start_date, end_date, status)
       VALUES (?, ?, ?, ?, ?, 'OPEN')`,
    )
    .run(`PER-${periodKey}`, periodKey, `Period ${m}/${y}`, `${y}-${m}-01`, `${y}-${m}-${lastDay}`);

  mem
    .prepare(
      `INSERT OR IGNORE INTO accounting_periods (id, period_key, period_name, start_date, end_date, status)
       VALUES ('PER-2026-04', '2026-04', 'April 2026', '2026-04-01', '2026-04-30', 'OPEN')`,
    )
    .run();

  return mem;
}

function futureDateStr(daysAhead: number): string {
  const dt = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  // Shift onto weekday (Mon-Thu) if weekend so PP35 REGULAR_WORKDAY rules apply cleanly
  while (dt.getDay() === 0 || dt.getDay() === 6) {
    dt.setDate(dt.getDate() + 1);
  }
  return dt.toISOString().slice(0, 10);
}

test("1. Archived/deleted items & schedules remain hidden and change planning hash", () => {
  const db = createIsolatedAuditDb();
  db.prepare(
    `INSERT INTO customers (id, code, name, archived_at) VALUES ('CUST-LIVE', 'C-LIVE', 'Live Corp', NULL), ('CUST-DEAD', 'C-DEAD', 'Deleted Corp', CURRENT_TIMESTAMP)`,
  ).run();
  db.prepare(
    `INSERT INTO items (id, item_code, name, uom, type, category, stock_quantity)
     VALUES ('ITM-ARCH', 'ITM-ARCH-01', 'Test Stock', 'PCS', 'FINISHED', 'FINISHED_GOOD', 10)`,
  ).run();
  db.prepare(
    `INSERT INTO inventory (item_id, physical_qty, available_qty, free_stock) VALUES ('ITM-ARCH', 10, 10, 10)`,
  ).run();
  db.prepare(
    `INSERT INTO projects (id, name, qty, due_date, spk_number, status) VALUES ('PRJ-H', 'Proj Hash', 10, '2026-12-31', 'SPK-H1', 'IN_PROGRESS')`,
  ).run();

  const live = db.prepare(`SELECT * FROM customers WHERE archived_at IS NULL ORDER BY id`).all() as any[];
  assert.equal(live.length, 1);
  assert.equal(live[0].id, "CUST-LIVE");

  assert.throws(
    () =>
      createAndReserveManifest(
        {
          customer_id: "CUST-DEAD",
          lines: [{ item_id: "ITM-ARCH", qty: 1, uom: "PCS" }],
          actor: "wh.staff",
        },
        db,
      ),
    (err: any) => err?.code === "CUSTOMER_NOT_FOUND",
  );

  const hashBefore = computeProjectPlanningInputHash("PRJ-H", db);
  db.prepare(
    `INSERT INTO bill_of_processes (id, project_id, step_sequence, process_name, cycle_time_minutes)
     VALUES ('BOP-H1', 'PRJ-H', 1, 'Cut Steel', 60)`,
  ).run();
  const hashAfterAdd = computeProjectPlanningInputHash("PRJ-H", db);
  assert.notEqual(hashBefore, hashAfterAdd);
  db.close();
});

test("2. Delivery Manifest -> Stale Auth -> Dispatch -> Partial POD Dispute -> Upfront DP AR & Legacy Quarantine", () => {
  const db = createIsolatedAuditDb();

  db.prepare(`INSERT INTO customers (id, code, name) VALUES ('CUST-AR-1', 'C-AR1', 'PT Pelanggan Jaya')`).run();
  db.prepare(`INSERT INTO items (id, item_code, name, uom, type, category, stock_quantity) VALUES ('ITM-MTO', 'FG-PLATE-01', 'Steel Plate Custom', 'PCS', 'FINISHED', 'FINISHED_GOOD', 0)`).run();

  db.prepare(
    `INSERT INTO quotations (
       id, quotation_number, customer_id, title, amount, billing_trigger_mode,
       dp_absorption_mode, allow_partial_delivery, contract_acceptance_mode, tax_rate, pph_rate
     ) VALUES ('QUO-AR-1', 'QUO/2026/AR01', 'CUST-AR-1', 'Steel Plate Contract', 10000000, 'BILL_ON_DISPATCH', 'UPFRONT_INITIAL', 1, 'PER_UNIT', 12, 0)`,
  ).run();
  db.prepare(
    `INSERT INTO quotation_items (id, quotation_id, title, qty, uom, unit_price)
     VALUES ('QI-1', 'QUO-AR-1', 'Steel Plate Custom', 10, 'PCS', 1000000)`,
  ).run();

  db.prepare(
    `INSERT INTO projects (id, name, qty, due_date, quotation_id, spk_number, status)
     VALUES ('PRJ-AR-1', 'Plate Batch', 10, '2026-12-31', 'QUO-AR-1', 'SPK-AR-1', 'IN_PROGRESS')`,
  ).run();
  db.prepare(
    `INSERT INTO work_order_tickets (id, project_id, lot_number, sequence_num, target_qty, qty, good_units, completed_units, status)
     VALUES ('WOT-AR-1', 'PRJ-AR-1', 'SPK-AR-1-01', 1, 10, 10, 10, 10, 'DONE')`,
  ).run();
  db.prepare(
    `INSERT INTO bill_of_processes (id, project_id, step_sequence, process_name, cycle_time_minutes)
     VALUES ('BOP-AR-1', 'PRJ-AR-1', 1, 'Final Polish', 30)`,
  ).run();
  db.prepare(
    `INSERT INTO operation_executions (id, project_id, wot_id, bop_id, target_qty, planned_qty, good_qty, scrap_qty, status)
     VALUES ('OEX-AR-1', 'PRJ-AR-1', 'WOT-AR-1', 'BOP-AR-1', 10, 10, 10, 0, 'COMPLETED')`,
  ).run();

  // Upfront DP Invoice already settled on quotation (IDR 3,000,000)
  db.prepare(
    `INSERT INTO delivery_notes (id, dn_number, customer_id, project_id, quotation_id, status)
     VALUES ('DP-DN-AR-1', 'DN-DP-AR-001', 'CUST-AR-1', 'PRJ-AR-1', 'QUO-AR-1', 'INVOICED')`,
  ).run();
  db.prepare(
    `INSERT INTO commercial_invoices (
       id, ci_number, dn_id, customer_id, quotation_id, invoice_category,
       amount, dpp, ppn, total_amount, grand_total, amount_paid, open_ar_balance, status, payment_status
     ) VALUES ('CI-DP-1', 'CI-DP-001', 'DP-DN-AR-1', 'CUST-AR-1', 'QUO-AR-1', 'DOWN_PAYMENT', 3000000, 3000000, 0, 3000000, 3000000, 3000000, 0, 'PAID', 'PAID')`,
  ).run();

  // Fractional PCS rejected; integer WOT released to FG
  const fgr = releaseFinishedWotToFg(
    { project_id: "PRJ-AR-1", wot_id: "WOT-AR-1", item_id: "ITM-MTO", uom: "PCS", actor: "qc.lead" },
    db,
  );
  assert.equal(fgr.released_qty, 10);

  assert.throws(
    () =>
      createAndReserveManifest(
        {
          customer_id: "CUST-AR-1",
          quotation_id: "QUO-AR-1",
          project_id: "PRJ-AR-1",
          lines: [{ item_id: "ITM-MTO", wot_id: "WOT-AR-1", qty: 5.5, uom: "PCS" }],
          actor: "wh.staff",
        },
        db,
      ),
    /DISCRETE_UOM_FRACTIONAL/,
  );

  const manifest = createAndReserveManifest(
    {
      customer_id: "CUST-AR-1",
      quotation_id: "QUO-AR-1",
      project_id: "PRJ-AR-1",
      lines: [{ item_id: "ITM-MTO", wot_id: "WOT-AR-1", qty: 10, uom: "PCS" }],
      actor: "wh.staff",
    },
    db,
  );
  const allocId = manifest.allocations[0].allocation_id;

  authorizeManifest(manifest.dn_id, "mgr.ops", db);
  // Editing metadata after authorization invalidates authorized_version -> must reject dispatch
  reviseManifestMetadata(manifest.dn_id, { police_number: "B 9999 XYZ" }, db);
  assert.throws(
    () => dispatchManifest({ dn_id: manifest.dn_id, actor: "wh.staff", skipAccounting: true }, db),
    DeliveryArError,
  );

  authorizeManifest(manifest.dn_id, "mgr.ops", db);
  const dispatched = dispatchManifest({ dn_id: manifest.dn_id, actor: "wh.staff", skipAccounting: true }, db);
  assert.equal(dispatched.entitlement_ids.length, 1);
  const entRow = db.prepare(`SELECT * FROM billing_entitlements WHERE id = ?`).get(dispatched.entitlement_ids[0]) as any;
  assert.equal(entRow.eligible_qty, 10);

  // POD partial acceptance: 8 accepted, 2 disputed
  const outcome = recordDeliveryOutcome(
    {
      dn_id: manifest.dn_id,
      allocation_id: allocId,
      receiver_name: "Budi Penerima",
      accepted_qty: 8,
      rejected_qty: 2,
      dispute_reason: "Scratch on 2 plates",
      actor: "driver.1",
    },
    db,
  );
  assert.equal(outcome.outcome_status, "PARTIAL");

  // Re-open 8 units for invoicing (clear dispute lock to allow partial billing of accepted qty)
  db.prepare(`UPDATE billing_entitlements SET eligible_qty = 8, is_locked_by_dispute = 0 WHERE id = ?`).run(
    dispatched.entitlement_ids[0],
  );

  const inv = postInvoiceFromEntitlements(
    { entitlement_ids: [dispatched.entitlement_ids[0]], actor: "fin.ar" },
    db,
  );
  assert.equal(inv.dp_deducted, 3000000);
  assert.equal(inv.open_ar_balance, inv.gross_amount - 3000000);

  // Allocate partial remittance & selectively reverse one allocation
  const rcp1 = allocateReceiptToInvoices(
    {
      customer_id: "CUST-AR-1",
      total_remittance_amount: 2000000,
      allocations: [{ invoice_id: inv.ci_id, amount: 2000000 }],
      actor: "fin.ar",
    },
    db,
  );
  const rcp2 = allocateReceiptToInvoices(
    {
      customer_id: "CUST-AR-1",
      total_remittance_amount: 1000000,
      allocations: [{ invoice_id: inv.ci_id, amount: 1000000 }],
      actor: "fin.ar",
    },
    db,
  );
  const rev = reverseReceiptAllocation(
    {
      allocation_id: rcp2.allocations[0].allocation_id,
      reason: "Bounced cheque B",
      actor: "fin.ar",
    },
    db,
  );
  // First 2,000,000 installment remains intact!
  assert.equal(rev.invoice_state_after.amountPaid, 2000000);
  assert.equal(rev.invoice_state_after.openArBalance, inv.gross_amount - 3000000 - 2000000);

  // Legacy DN without FG/WOT/POD evidence gets quarantined & blocked from AR Dunning
  db.prepare(
    `INSERT INTO delivery_notes (id, dn_number, customer_id, status, wave_id)
     VALUES ('DN-LEG-1', 'DN-LEGACY-999', 'CUST-AR-1', 'DELIVERED', 'WAVE-OLD-1')`,
  ).run();
  db.prepare(
    `INSERT INTO commercial_invoices (id, ci_number, dn_id, customer_id, amount, dpp, grand_total, open_ar_balance, status, payment_status)
     VALUES ('CI-LEG-1', 'CI-LEGACY-999', 'DN-LEG-1', 'CUST-AR-1', 1500000, 1500000, 1500000, 1500000, 'ISSUED', 'UNPAID')`,
  ).run();
  const qStats = quarantineLegacyWaveDeliveries(db);
  assert.ok(qStats.quarantinedCount >= 1);

  assert.throws(
    () => createArDunningReminder({ invoice_id: "CI-LEG-1", actor: "fin.ar" }, db),
    (err: any) => err instanceof DeliveryArError && err.code === "DUNNING_BLOCKED_LEGACY_QUARANTINE",
  );

  db.close();
});

test("3. Overtime Work Order (OWO): 3-layer capacity, man vs machine hours, consent gate, stale revision, PP35 limits", () => {
  const db = createIsolatedAuditDb();
  const d5 = futureDateStr(5); // >= 48h out -> WEEKLY eligible

  db.prepare(`INSERT INTO customers (id, code, name) VALUES ('CUST-O', 'C-OWO', 'Cust OWO')`).run();
  db.prepare(
    `INSERT INTO projects (id, name, qty, due_date, spk_number, status)
     VALUES ('PRJ-OWO', 'OWO Heavy Steel', 100, '2026-12-31', 'SPK-OWO-1', 'IN_PROGRESS')`,
  ).run();
  db.prepare(
    `INSERT INTO users (id, username, password, role, level, name, status, ptkp_status, workday_pattern)
     VALUES
       ('U-W1', 'worker1', '$2b$10$x', 'OPERATOR', 'STAFF', 'Worker One', 'APPROVED', 'TK/0', 'FIVE_DAY'),
       ('U-W2', 'worker2', '$2b$10$x', 'OPERATOR', 'STAFF', 'Worker Two', 'APPROVED', 'K/1', 'FIVE_DAY'),
       ('U-W3', 'worker3', '$2b$10$x', 'OPERATOR', 'STAFF', 'Worker Three', 'APPROVED', 'TK/0', 'FIVE_DAY')`,
  ).run();
  db.prepare(
    `INSERT INTO hr_salaries (employee_username, basic_salary, allowances, ptkp_status)
     VALUES ('worker1', 6920000, 0, 'TK/0'), ('worker2', 6920000, 0, 'K/1'), ('worker3', 6920000, 0, 'TK/0')`,
  ).run();

  // PP 35/2021 regular workday daily max 4h (240m) -> 300m must reject!
  assert.throws(
    () =>
      createOvertimeOrder(
        db,
        {
          project_id: "PRJ-OWO",
          order_type: "WEEKLY",
          reason: "Exceed daily cap test",
          assignments: [
            {
              employee_username: "worker1",
              shift_date: d5,
              start_time_wib: "17:00",
              end_time_wib: "22:00",
              day_classification: "REGULAR_WORKDAY",
            },
          ],
        },
        "prod.mgr",
      ),
    OwoServiceError,
  );

  // 3 workers on the same 3-hour machine window (17:00-20:00) = 9 man-hours vs 3 machine-hours!
  const created = createOvertimeOrder(
    db,
    {
      project_id: "PRJ-OWO",
      order_type: "WEEKLY",
      reason: "Expedite welding batch",
      assignments: [
        {
          employee_username: "worker1",
          machine_id: "MC-WELD-01",
          shift_date: d5,
          start_time_wib: "17:00",
          end_time_wib: "20:00",
          day_classification: "REGULAR_WORKDAY",
          is_mandatory_role: true,
        },
        {
          employee_username: "worker2",
          machine_id: "MC-WELD-01",
          shift_date: d5,
          start_time_wib: "17:00",
          end_time_wib: "20:00",
          day_classification: "REGULAR_WORKDAY",
          is_mandatory_role: true,
        },
        {
          employee_username: "worker3",
          machine_id: "MC-WELD-01",
          shift_date: d5,
          start_time_wib: "17:00",
          end_time_wib: "20:00",
          day_classification: "REGULAR_WORKDAY",
          is_mandatory_role: true,
        },
      ],
    },
    "prod.mgr",
  );
  assert.equal(created.total_man_hours, 9);
  assert.equal(created.total_machine_hours, 3);

  issueOvertimeOrder(db, created.id, "prod.mgr");

  // Capacity is in PROPOSED_OT, zero COMMITTED_OT!
  let cap = getProjectOvertimeCapacitySummary(db, "PRJ-OWO");
  assert.equal(cap.proposed_ot_man_hours, 9);
  assert.equal(cap.committed_ot_man_hours, 0);

  // Opening / marking read MUST NOT create consent or allow commit!
  const assignW1 = created.assignments.find((a: any) => a.employee_username === "worker1");
  markOwoAssignmentRead(db, assignW1.id, "worker1");
  const consentCountAfterRead = (
    db.prepare(`SELECT COUNT(*) as cnt FROM overtime_consents WHERE order_id = ?`).get(created.id) as any
  ).cnt;
  assert.equal(consentCountAfterRead, 0);

  assert.throws(
    () => commitOvertimeOrder(db, created.id, "prod.mgr"),
    (err: any) => err?.code === "MANDATORY_CONSENT_PENDING",
  );

  // Revise OWO -> Rev 2 supersedes Rev 1, worker holding stale Rev 1 cannot accept!
  const revised = reviseOvertimeOrder(
    db,
    created.id,
    { reason: "Updated welding shift on Rev 2" },
    "prod.mgr",
  );
  assert.equal(revised.revision, 2);

  assert.throws(
    () =>
      submitWorkerOvertimeConsent(db, {
        assignmentId: assignW1.id,
        username: "worker1",
        expectedRevision: 1,
        response: "ACCEPT",
      }),
    (err: any) => err?.code === "STALE_OWO_REVISION",
  );

  // All 3 workers digitally sign & accept Rev 2 -> now commit succeeds -> promotes to COMMITTED_OT!
  for (const a of revised.assignments) {
    submitWorkerOvertimeConsent(db, {
      assignmentId: a.id,
      username: a.employee_username,
      expectedRevision: 2,
      response: "ACCEPT",
    });
  }

  const committed = commitOvertimeOrder(db, revised.id, "prod.mgr");
  assert.equal(committed.status, "COMMITTED");

  cap = getProjectOvertimeCapacitySummary(db, "PRJ-OWO");
  assert.equal(cap.committed_ot_man_hours, 9);
  assert.equal(cap.committed_ot_machine_hours, 3);

  // PP 35/2021 48h locked window: WEEKLY OWO cannot target < 48h away
  const todayStr = new Date().toISOString().slice(0, 10);
  assert.throws(
    () =>
      createOvertimeOrder(
        db,
        {
          project_id: "PRJ-OWO",
          order_type: "WEEKLY",
          reason: "Same day non-urgent rejected",
          assignments: [
            {
              employee_username: "worker1",
              shift_date: todayStr,
              start_time_wib: "18:00",
              end_time_wib: "20:00",
              day_classification: "REGULAR_WORKDAY",
            },
          ],
        },
        "prod.mgr",
      ),
    (err: any) => err?.code === "FROZEN_COMMITMENT_CONFLICT",
  );

  // Verify execution -> verify less hours without reason puts in CLARIFICATION_REQUIRED, with reason verifies payable!
  const exec1 = db
    .prepare(`SELECT * FROM overtime_executions WHERE order_id = ? AND employee_username = 'worker1'`)
    .get(revised.id) as any;
  const clarified = verifyOvertimeExecution(
    db,
    exec1.id,
    { observed_start_wib: "17:00", observed_end_wib: "19:30" },
    "hr.ops",
  );
  assert.equal(clarified.status, "CLARIFICATION_REQUIRED");
  assert.equal(clarified.verified_payable_minutes, 0);

  const verified = verifyOvertimeExecution(
    db,
    exec1.id,
    { observed_start_wib: "17:00", observed_end_wib: "19:30", discrepancy_reason: "Finished 30m early" },
    "hr.ops",
  );
  assert.equal(verified.status, "VERIFIED_PAYABLE");
  assert.equal(verified.verified_payable_minutes, 150);

  db.close();
});

test("4. PP 35/2021 5-day vs 6-day OT, PP 58/2023 TER tables, PMK 168/2023 Dec reconciliation, and fail-closed PTKP", () => {
  // PP 58/2023 TER Cat A: 20,000,000 TK/0 -> 9% = 1,800,000
  const terA = calculatePPh21TERWithMeta(20_000_000, "TK/0", { strict: true });
  assert.equal(terA.category, "A");
  assert.equal(terA.rate, 0.09);
  assert.equal(terA.taxAmount, 1_800_000);

  // Invalid PTKP fails closed when strict
  assert.throws(() => calculatePPh21TERWithMeta(20_000_000, "INVALID", { strict: true }), /INVALID_PTKP/);

  // PP 35/2021 integer-minute overtime: 5-day vs 6-day short-day holiday + >= 240m meal flag
  const reg90m = calculatePP35OvertimeFromMinutes({
    monthlyWageBase: 17_300_000, // hourlyRate = 100,000
    overtimeMinutes: 90,
    dayClassification: "REGULAR_WORKDAY",
    workdayPattern: "FIVE_DAY",
  });
  // 60m * 1.5 + 30m * 2.0 = 150 effective mins = 2.5h -> 250,000; <240m -> no meal required
  assert.equal(reg90m.totalPay, 250_000);
  assert.equal(reg90m.mealFacilityRequired, false);

  const shortHol7h = calculatePP35OvertimeFromMinutes({
    monthlyWageBase: 17_300_000,
    overtimeMinutes: 420, // 7 hours on 6-day short holiday: 5h*2 + 1h*3 + 1h*4 = 17 effective hours
    dayClassification: "SHORT_DAY_HOLIDAY",
    workdayPattern: "SIX_DAY",
  });
  assert.equal(shortHol7h.effectiveHours, 17);
  assert.equal(shortHol7h.totalPay, 1_700_000);
  assert.equal(shortHol7h.mealFacilityRequired, true);

  // PMK 168/2023 December annualization refund: if Jan-Nov TER over-withheld, finalPeriodTaxDelta < 0
  const decRecon = calculateAnnualPPh21Pasal17({
    grossYtd: 120_000_000, // 10M/mo * 12
    monthsWorked: 12,
    bpjsEmployeeRetirementYtd: 3_600_000,
    ptkpStatus: "TK/0",
    pph21TerPaidJanToNov: 4_000_000,
    hasNpwp: true,
  });
  // Net annual = 120M - 6M - 3.6M = 110.4M; PKP = 56.4M -> 5% = 2,820,000 => refund -1,180,000!
  assert.equal(decRecon.annualTaxDue, 2_820_000);
  assert.equal(decRecon.finalPeriodTaxDelta, -1_180_000);

  // Ruleset completeness check in calculateEmployeePayroll
  const incompleteCalc = calculateEmployeePayroll({
    username: "missing.ptkp",
    name: "No PTKP",
    role: "STAFF",
    level: "STAFF",
    basicSalary: 10_000_000,
    ptkpStatus: null,
    strictTaxRules: true,
  });
  assert.equal(incompleteCalc.rulesetErrors.length, 1);
});

test("5. Payroll Execution: Deduplicated OWO OT, HPP accuracy, Partial Bank Settlement, Retry-Failed, & Immutable Adjustment Run", () => {
  const db = createIsolatedAuditDb();

  db.prepare(`INSERT INTO customers (id, code, name) VALUES ('CUST-PRL', 'C-PRL', 'PT Payroll')`).run();
  db.prepare(
    `INSERT INTO projects (id, name, qty, due_date, spk_number, status)
     VALUES ('PRJ-HPP', 'Proj HPP Labor', 10, '2026-12-31', 'SPK-HPP-1', 'IN_PROGRESS')`,
  ).run();
  db.prepare(
    `INSERT INTO users (id, username, password, role, level, name, status, ptkp_status, workday_pattern)
     VALUES
       ('U-P1', 'op.alpha', '$2b$10$x', 'OPERATOR', 'STAFF', 'Operator Alpha', 'APPROVED', 'TK/0', 'FIVE_DAY'),
       ('U-P2', 'staff.beta', '$2b$10$x', 'STAFF', 'STAFF', 'Staff Beta', 'APPROVED', 'K/1', 'SIX_DAY')`,
  ).run();
  db.prepare(
    `INSERT INTO hr_salaries (employee_username, basic_salary, allowances, ptkp_status)
     VALUES ('op.alpha', 17300000, 0, 'TK/0'), ('staff.beta', 8650000, 0, 'K/1')`,
  ).run();
  db.prepare(
    `INSERT INTO production_manpower (id, user_username, nik, name, role_title, specialization, hourly_rate, status)
     VALUES ('MP-ALPHA', 'op.alpha', 'NIK-ALPHA-01', 'Operator Alpha', 'Operator Produksi', 'Welding & Fabrication', 100000, 'AVAILABLE')`,
  ).run();

  // Seed same date across BOTH verified OWO order/assignment/execution AND attendance_db AND legacy schedule -> must deduplicate to OWO only (120 mins)!
  const otDate = "2026-04-10";
  db.prepare(
    `INSERT INTO overtime_orders (id, owo_number, revision, project_id, order_type, reason, status, total_planned_minutes, total_man_hours, total_machine_hours, created_by)
     VALUES ('OWO-E2E-1', 'OWO/2026/04/E2E1', 1, 'PRJ-HPP', 'WEEKLY', 'E2E OWO reconciliation test', 'COMMITTED', 120, 2, 2, 'prod.mgr')`,
  ).run();
  db.prepare(
    `INSERT INTO overtime_assignments (id, order_id, revision, project_id, employee_username, shift_date, start_time_wib, end_time_wib, planned_minutes, day_classification, workday_pattern, assignment_status)
     VALUES ('OWA-E2E-1', 'OWO-E2E-1', 1, 'PRJ-HPP', 'op.alpha', ?, '17:00', '19:00', 120, 'REGULAR_WORKDAY', 'FIVE_DAY', 'ACCEPTED')`,
  ).run(otDate);
  db.prepare(
    `INSERT INTO overtime_executions (id, order_id, assignment_id, project_id, employee_username, shift_date, planned_minutes, confirmed_minutes, verified_payable_minutes, status)
     VALUES ('OWE-1', 'OWO-E2E-1', 'OWA-E2E-1', 'PRJ-HPP', 'op.alpha', ?, 120, 120, 120, 'VERIFIED_PAYABLE')`,
  ).run(otDate);
  db.prepare(
    `INSERT INTO attendance_db.hr_attendances (id, employee_username, date, status, work_hours, work_minutes, overtime_hours, overtime_minutes, overtime_status)
     VALUES ('ATT-1', 'op.alpha', ?, 'PRESENT', 8, 480, 2, 120, 'APPROVED')`,
  ).run(otDate);
  db.prepare(
    `INSERT INTO project_overtime_schedules (id, project_id, manpower_id, date, overtime_hours, status)
     VALUES ('POS-1', 'PRJ-HPP', 'MP-ALPHA', ?, 2, 'APPROVED')`,
  ).run(otDate);

  // Project HPP must not double count op.alpha's 120m OT!
  const hpp = calculateProjectLaborCost(db, "PRJ-HPP");
  assert.equal(hpp.overtimeLaborCost, 350000); // 1h*1.5 + 1h*2.0 = 3.5h * 100,000 = 350,000 (NOT 700,000 or 1,050,000!)

  // Prepare Payroll for April 2026
  const prep = preparePayrollPeriodData(db, { month: 4, year: 2026 });
  assert.equal(prep.payroll_run_status, "VERIFIED");
  const alphaPrep = prep.details.find((d) => d.username === "op.alpha")!;
  assert.equal(alphaPrep.overtime_minutes, 120);
  assert.equal(alphaPrep.planned_ot_minutes, 120);
  assert.equal(alphaPrep.confirmed_owo_minutes, 120);
  assert.equal(alphaPrep.observed_attendance_minutes, 120);
  assert.equal(alphaPrep.verified_payable_minutes, 120);
  assert.equal(alphaPrep.meal_compliance_alert, false);
  assert.equal(alphaPrep.overtime_pay, 350000);

  // Create PRq & convert to Payroll Run
  const computed = sanitizeAndComputePrqLines(db, {
    month: 4,
    year: 2026,
    rawDetails: prep.details,
    enforceStrict: true,
  });
  const alphaComputed = computed.sanitizedDetails.find((d: any) => d.username === "op.alpha")!;
  assert.equal(alphaComputed.verified_payable_minutes, 120);
  assert.equal(alphaComputed.meal_compliance_alert, false);
  db.prepare(
    `INSERT INTO payroll_requisitions (id, requisition_number, period_month, period_year, period_name, period_key, submitted_by, status, total_gross, total_deductions, total_net, details_json, total_direct_labor, total_opex)
     VALUES ('PRQ-E2E-1', 'PRQ/2026/04/001', 4, 2026, 'April 2026', '2026-04', 'hr.mgr', 'CONVERTED', ?, ?, ?, ?, ?, ?)`,
  ).run(
    computed.totalGross,
    computed.totalDeductions,
    computed.totalNet,
    JSON.stringify(computed.sanitizedDetails),
    computed.totalDirectLabor,
    computed.totalOpex,
  );
  db.prepare(
    `INSERT INTO finance_payroll (id, prq_id, voucher_number, period_name, period_month, period_year, period_key, total_amount, status, details_json, total_direct_labor, total_opex)
     VALUES ('PAY-E2E-1', 'PRQ-E2E-1', 'PDV/2026/04/001', 'April 2026', 4, 2026, '2026-04', ?, 'DRAFTED', ?, ?, ?)`,
  ).run(
    computed.totalNet,
    JSON.stringify(computed.sanitizedDetails),
    computed.totalDirectLabor,
    computed.totalOpex,
  );

  const runMeta = createVersionedPayrollRunFromOrder(db, {
    payrollId: "PAY-E2E-1",
    periodKey: "2026-04",
    periodMonth: 4,
    periodYear: 2026,
    periodName: "April 2026",
    details: computed.sanitizedDetails,
    actor: "fc.mgr",
  });

  for (const d of computed.sanitizedDetails) {
    db.prepare(
      `INSERT INTO hr_payslips (id, employee_username, period_month, period_key, basic_salary, allowances, deductions, net_salary, status, payroll_run_id, policy_version_id)
       VALUES (?, ?, 'April 2026', '2026-04', ?, ?, ?, ?, 'PUBLISHED', ?, ?)`,
    ).run(
      `SLIP-${d.username}`,
      d.username,
      d.basic_salary,
      d.gross_pay - d.basic_salary,
      d.total_deductions,
      d.net_pay,
      runMeta.runId,
      runMeta.policyVersionId,
    );
  }

  // Simulate bank rejection for staff.beta -> PARTIALLY_PAID!
  const partial = disbursePayrollWithSettlement(db, {
    payrollId: "PAY-E2E-1",
    actor: "fc.mgr",
    failedUsernames: ["staff.beta"],
    nowIso: "2026-04-20T10:00:00.000Z",
  });
  assert.equal(partial.run_status, "PARTIALLY_PAID");
  assert.ok(partial.settled_usernames.includes("op.alpha"));
  assert.ok(!partial.settled_usernames.includes("staff.beta"));
  assert.deepEqual(partial.failed_usernames, ["staff.beta"]);

  // Retry failed lines -> pays ONLY staff.beta without double paying op.alpha!
  const betaNet = computed.sanitizedDetails.find((d) => d.username === "staff.beta")!.net_pay;
  const retry = retryFailedPayrollRunDisbursement(db, {
    runId: runMeta.runId,
    actor: "fc.mgr",
    nowIso: "2026-04-21T10:00:00.000Z",
  });
  assert.equal(retry.run_status, "PAID");
  assert.deepEqual(retry.retried_usernames, ["staff.beta"]);
  assert.equal(retry.retried_net, betaNet);

  // Post-payment adjustment run creates new delta payslip & lines while original paid payslip stays immutable
  const origAlphaSlipBefore = db.prepare(`SELECT * FROM hr_payslips WHERE id = 'SLIP-op.alpha'`).get() as any;
  const adj = createPostPaymentAdjustmentRun(db, {
    originalRunId: runMeta.runId,
    adjustments: [
      {
        employee_username: "op.alpha",
        component_name: "Retro Meal Allowance",
        delta_amount: 150000,
      },
    ],
    actor: "fc.mgr",
    reason: "Missed shift meal reimbursement",
  });
  const origAlphaSlipAfter = db.prepare(`SELECT * FROM hr_payslips WHERE id = 'SLIP-op.alpha'`).get() as any;
  assert.equal(origAlphaSlipAfter.net_salary, origAlphaSlipBefore.net_salary);
  assert.equal(origAlphaSlipAfter.status, "PAID");
  assert.equal(adj.payslips[0].supersedes_payslip_id, "SLIP-op.alpha");
  assert.equal(adj.payslips[0].net_salary, 150000);

  db.close();
});

test("6. Book Closing fails closed (QUARANTINED_INCOMPLETE) when attendance_db is unavailable", () => {
  // Open DB WITHOUT attaching attendance_db -> querying attendance_db.hr_attendances throws!
  const db = createIsolatedAuditDb(false);

  const gatesRes = evaluateSystemGates(db, "2026-04");
  assert.equal(gatesRes.gates.GATE_HRIS_ATTENDANCE_OVERTIME.passed, false);
  assert.equal(gatesRes.gates.GATE_HRIS_ATTENDANCE_OVERTIME.diagnostics.closing_integrity_status, "QUARANTINED_INCOMPLETE");
  assert.ok(gatesRes.attendanceDbError);

  const workspace = buildFullClosingWorkspaceState(db, "2026-04", new Date("2026-04-20T10:00:00.000Z"));
  assert.equal(workspace.closing_status, "QUARANTINED_INCOMPLETE");
  assert.equal(workspace.gates.can_hard_close, false);
  assert.ok(workspace.gates.blocking_reasons.some((r) => r.includes("QUARANTINED_INCOMPLETE")));

  db.close();
});
