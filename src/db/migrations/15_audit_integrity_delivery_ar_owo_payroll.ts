import { safeExec } from "./runner.ts";

export function runAuditIntegrityDeliveryArOwoPayrollMigrations(db: any) {
  // 1. Standalone Procurement Plan tables & MRP columns (removes runtime HTTP route schema dependency)
  db.exec(`
    CREATE TABLE IF NOT EXISTS procurement_plans (
      id TEXT PRIMARY KEY,
      plan_code TEXT NOT NULL,
      project_id TEXT NOT NULL,
      project_name TEXT,
      spk_number TEXT,
      plan_name TEXT NOT NULL,
      source_type TEXT DEFAULT 'PR_QUEUE',
      strategy_mode TEXT DEFAULT 'BOP_STAGE_AND_WOT_LOT',
      total_waves INTEGER DEFAULT 1,
      lead_time_buffer_days INTEGER DEFAULT 3,
      wave_interval_days INTEGER DEFAULT 5,
      wot_lots_per_wave INTEGER DEFAULT 1,
      master_lot_size INTEGER DEFAULT 10,
      total_wot_lots INTEGER DEFAULT 1,
      shift_hours INTEGER DEFAULT 8,
      factory_factor REAL DEFAULT 85,
      total_items_count INTEGER DEFAULT 0,
      total_lot_qty REAL DEFAULT 0,
      total_estimated_budget REAL DEFAULT 0,
      status TEXT DEFAULT 'ACTIVE',
      notes TEXT,
      created_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS procurement_plan_waves (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      wave_number INTEGER NOT NULL,
      wave_name TEXT NOT NULL,
      station_focus TEXT,
      station_id TEXT,
      station_code TEXT,
      bop_process_summary TEXT,
      wot_lot_range TEXT,
      wot_batch_ratio REAL DEFAULT 1,
      priority_focus TEXT DEFAULT 'CRITICAL_MAIN',
      critical_items_count INTEGER DEFAULT 0,
      core_items_count INTEGER DEFAULT 0,
      supporting_items_count INTEGER DEFAULT 0,
      target_order_date TEXT NOT NULL,
      target_arrival_date TEXT NOT NULL,
      production_need_date TEXT NOT NULL,
      estimated_cost REAL DEFAULT 0,
      total_qty_units REAL DEFAULT 0,
      status TEXT DEFAULT 'PLANNED',
      generated_pr_id TEXT,
      generated_pr_number TEXT,
      generated_po_id TEXT,
      generated_po_number TEXT,
      generated_pos_json TEXT,
      executed_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (plan_id) REFERENCES procurement_plans(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS procurement_plan_items (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      wave_id TEXT NOT NULL,
      wave_number INTEGER NOT NULL,
      item_id TEXT NOT NULL,
      item_code TEXT,
      item_name TEXT NOT NULL,
      dimension TEXT,
      spec TEXT,
      uom TEXT DEFAULT 'PCS',
      total_project_qty REAL NOT NULL,
      allocated_wave_qty REAL NOT NULL,
      unit_price REAL DEFAULT 0,
      subtotal_cost REAL DEFAULT 0,
      lead_time_days INTEGER DEFAULT 4,
      process_step_name TEXT,
      step_sequence INTEGER DEFAULT 1,
      bop_step_id TEXT,
      station_id TEXT,
      station_name TEXT,
      bom_id TEXT,
      priority_tier TEXT DEFAULT 'CORE_PROCESS',
      priority_score INTEGER DEFAULT 50,
      priority_reason TEXT,
      downstream_process_count INTEGER DEFAULT 1,
      total_process_count INTEGER DEFAULT 1,
      float_hours REAL DEFAULT 0,
      is_priority_manual_override INTEGER DEFAULT 0,
      is_critical_path INTEGER DEFAULT 0,
      process_allocation_fraction REAL DEFAULT 1,
      station_need_date TEXT,
      preferred_supplier_id TEXT,
      preferred_supplier_name TEXT,
      source_pr_id TEXT,
      source_pr_number TEXT,
      source_pr_item_id TEXT,
      generated_po_id TEXT,
      generated_po_number TEXT,
      lot_split_label TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (plan_id) REFERENCES procurement_plans(id) ON DELETE CASCADE,
      FOREIGN KEY (wave_id) REFERENCES procurement_plan_waves(id) ON DELETE CASCADE
    );
  `);

  safeExec(db, "ALTER TABLE items ADD COLUMN moq REAL DEFAULT 1;");
  safeExec(db, "ALTER TABLE items ADD COLUMN lot_sizing_policy TEXT DEFAULT 'MOQ_MULTIPLE';");
  safeExec(db, "ALTER TABLE items ADD COLUMN order_multiple REAL DEFAULT 1;");
  safeExec(db, "ALTER TABLE items ADD COLUMN fixed_lot_qty REAL DEFAULT 0;");
  safeExec(db, "ALTER TABLE items ADD COLUMN uom_class TEXT DEFAULT 'INTEGER';");
  safeExec(db, "ALTER TABLE suppliers ADD COLUMN lead_time_days INTEGER;");
  safeExec(db, "ALTER TABLE item_supplier_prices ADD COLUMN lead_time_days INTEGER;");
  safeExec(db, "ALTER TABLE item_supplier_prices ADD COLUMN moq REAL DEFAULT 1;");
  safeExec(db, "ALTER TABLE item_supplier_prices ADD COLUMN is_preferred INTEGER DEFAULT 0;");
  safeExec(db, "ALTER TABLE item_supplier_prices ADD COLUMN order_multiple REAL DEFAULT 1;");
  safeExec(db, "ALTER TABLE item_supplier_prices ADD COLUMN lot_sizing_policy TEXT;");

  // 2. WOT Branching & Scheduler Lock Columns
  safeExec(db, "ALTER TABLE bop_dependency_edges ADD COLUMN dependency_mode TEXT DEFAULT 'CONSUMPTIVE';");
  safeExec(db, "ALTER TABLE resource_reservations ADD COLUMN is_frozen INTEGER DEFAULT 0;");
  safeExec(db, "ALTER TABLE resource_reservations ADD COLUMN locked_at DATETIME;");
  safeExec(db, "ALTER TABLE resource_reservations ADD COLUMN supersedes_reservation_id TEXT;");
  safeExec(db, "ALTER TABLE manufacturing_plan_versions ADD COLUMN calendar_version TEXT;");
  safeExec(db, "ALTER TABLE manufacturing_plan_versions ADD COLUMN committed_ot_hash TEXT;");
  safeExec(db, "ALTER TABLE manufacturing_plan_versions ADD COLUMN frozen_lock_window_hours INTEGER DEFAULT 48;");

  // 3. FG WOT Releases, Manifest Allocations, Delivery Outcomes & Billing / AR Ledger
  db.exec(`
    CREATE TABLE IF NOT EXISTS fg_wot_releases (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      wot_id TEXT NOT NULL,
      wot_number TEXT,
      contract_line_id TEXT,
      item_id TEXT NOT NULL,
      item_code TEXT,
      item_name TEXT,
      uom TEXT DEFAULT 'PCS',
      fgr_id TEXT,
      fgr_number TEXT,
      lot_number TEXT,
      serial_number TEXT,
      target_qty REAL NOT NULL,
      good_qty REAL NOT NULL,
      released_qty REAL NOT NULL,
      free_qty REAL NOT NULL,
      reserved_qty REAL NOT NULL DEFAULT 0,
      dispatched_qty REAL NOT NULL DEFAULT 0,
      qc_status TEXT NOT NULL DEFAULT 'PASSED',
      warehouse_received INTEGER NOT NULL DEFAULT 1,
      warehouse_location TEXT DEFAULT 'WAREHOUSE_FG_1',
      status TEXT NOT NULL DEFAULT 'RELEASED' CHECK (
        status IN ('RELEASED', 'PARTIALLY_RESERVED', 'RESERVED', 'DISPATCHED', 'ON_HOLD', 'CANCELLED')
      ),
      promise_date TEXT,
      released_by TEXT,
      released_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(wot_id, item_id)
    );

    CREATE TABLE IF NOT EXISTS fg_release_sources (
      id TEXT PRIMARY KEY,
      release_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      wot_id TEXT NOT NULL,
      operation_execution_id TEXT,
      output_event_id TEXT,
      fgr_id TEXT,
      qty REAL NOT NULL CHECK (qty > 0),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (release_id) REFERENCES fg_wot_releases(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS manifest_wot_allocations (
      id TEXT PRIMARY KEY,
      dn_id TEXT NOT NULL,
      delivery_item_id TEXT,
      release_id TEXT,
      wot_id TEXT,
      wot_number TEXT,
      contract_line_id TEXT,
      item_id TEXT NOT NULL,
      fulfillment_mode TEXT NOT NULL DEFAULT 'MTO' CHECK (fulfillment_mode IN ('MTO', 'MTS')),
      allocated_qty REAL NOT NULL CHECK (allocated_qty > 0),
      dispatched_qty REAL NOT NULL DEFAULT 0,
      accepted_qty REAL NOT NULL DEFAULT 0,
      rejected_qty REAL NOT NULL DEFAULT 0,
      shortage_qty REAL NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,
      expires_at DATETIME,
      status TEXT NOT NULL DEFAULT 'RESERVED' CHECK (
        status IN ('RESERVED', 'AUTHORIZED', 'DISPATCHED', 'PARTIAL_ACCEPTED', 'ACCEPTED', 'DISPUTED', 'CANCELLED')
      ),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS delivery_outcomes (
      id TEXT PRIMARY KEY,
      dn_id TEXT NOT NULL,
      allocation_id TEXT NOT NULL,
      pod_number TEXT,
      receiver_name TEXT NOT NULL,
      receiver_role TEXT,
      evidence_url TEXT,
      accepted_qty REAL NOT NULL DEFAULT 0 CHECK (accepted_qty >= 0),
      rejected_qty REAL NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
      shortage_qty REAL NOT NULL DEFAULT 0 CHECK (shortage_qty >= 0),
      dispute_reason TEXT,
      outcome_status TEXT NOT NULL DEFAULT 'ACCEPTED' CHECK (
        outcome_status IN ('ACCEPTED', 'PARTIAL', 'DISPUTED', 'REJECTED', 'RETURNED')
      ),
      corrects_outcome_id TEXT,
      recorded_by TEXT NOT NULL,
      recorded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS billing_entitlements (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      quotation_id TEXT,
      contract_line_id TEXT,
      dn_id TEXT NOT NULL,
      delivery_item_id TEXT,
      allocation_id TEXT,
      outcome_id TEXT,
      wot_id TEXT,
      item_id TEXT NOT NULL,
      item_code TEXT,
      item_name TEXT,
      uom TEXT DEFAULT 'PCS',
      trigger_mode TEXT NOT NULL DEFAULT 'BILL_ON_DISPATCH' CHECK (
        trigger_mode IN ('BILL_ON_DISPATCH', 'BILL_ON_ACCEPTANCE', 'BILL_ON_MILESTONE')
      ),
      eligible_qty REAL NOT NULL CHECK (eligible_qty >= 0),
      billed_qty REAL NOT NULL DEFAULT 0 CHECK (billed_qty >= 0),
      reserved_qty REAL NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
      unit_price REAL NOT NULL DEFAULT 0,
      currency TEXT DEFAULT 'IDR',
      tax_scheme TEXT DEFAULT 'DPP_NILAI_LAIN',
      tax_rate REAL DEFAULT 11,
      is_locked_by_dispute INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (
        status IN ('OPEN', 'PARTIAL', 'CONSUMED', 'ON_HOLD', 'CANCELLED')
      ),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS invoice_line_allocations (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      entitlement_id TEXT NOT NULL,
      dn_id TEXT NOT NULL,
      allocation_id TEXT,
      item_id TEXT NOT NULL,
      qty_billed REAL NOT NULL CHECK (qty_billed > 0),
      unit_price REAL NOT NULL DEFAULT 0,
      line_subtotal REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS advance_applications (
      id TEXT PRIMARY KEY,
      quotation_id TEXT NOT NULL,
      dp_invoice_id TEXT NOT NULL,
      commercial_invoice_id TEXT NOT NULL,
      dp_payment_ref TEXT,
      applied_amount REAL NOT NULL CHECK (applied_amount >= 0),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVERSED')),
      reversed_by_id TEXT,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS receipt_allocations (
      id TEXT PRIMARY KEY,
      payment_id TEXT NOT NULL,
      bank_account_id TEXT,
      bank_ref TEXT,
      customer_id TEXT,
      invoice_id TEXT,
      installment_id TEXT,
      allocated_amount REAL NOT NULL DEFAULT 0,
      unapplied_cash_amount REAL NOT NULL DEFAULT 0,
      wht_deduction_amount REAL NOT NULL DEFAULT 0,
      wht_evidence_ref TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVERSED')),
      reversed_at DATETIME,
      reversed_by TEXT,
      reversal_reason TEXT,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS ar_adjustments (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      adjustment_type TEXT NOT NULL CHECK (
        adjustment_type IN ('CREDIT_NOTE', 'DEBIT_NOTE', 'DISPUTE_HOLD', 'DISPUTE_RELEASE', 'WHT_DEDUCTION', 'PAYMENT_REVERSAL')
      ),
      amount REAL NOT NULL DEFAULT 0,
      reopens_entitlement INTEGER NOT NULL DEFAULT 0,
      reference_doc_id TEXT,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'REVERSED')),
      approved_by TEXT,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS legacy_delivery_audit_queue (
      id TEXT PRIMARY KEY,
      dn_id TEXT NOT NULL,
      dn_number TEXT NOT NULL,
      project_id TEXT,
      wave_id TEXT,
      commercial_invoice_id TEXT,
      issue_code TEXT NOT NULL,
      reason TEXT NOT NULL,
      amount_at_risk REAL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (
        status IN ('PENDING_REVIEW', 'VERIFIED_VALID', 'QUARANTINED_BLOCKED', 'RESOLVED')
      ),
      reviewed_by TEXT,
      reviewed_at DATETIME,
      resolution_notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(dn_id, issue_code)
    );

    CREATE TABLE IF NOT EXISTS ar_reminders (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      channel TEXT DEFAULT 'WHATSAPP',
      message_preview TEXT,
      open_ar_snapshot REAL DEFAULT 0,
      disputed_amount_snapshot REAL DEFAULT 0,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
        status IN ('DRAFT', 'APPROVED', 'SENT', 'BLOCKED_DISPUTE', 'BLOCKED_LEGACY')
      ),
      reviewed_by TEXT,
      sent_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  safeExec(db, "ALTER TABLE quotations ADD COLUMN billing_trigger_mode TEXT DEFAULT 'BILL_ON_DISPATCH';");
  safeExec(db, "ALTER TABLE quotations ADD COLUMN dp_absorption_mode TEXT DEFAULT 'UPFRONT_INITIAL';");
  safeExec(db, "ALTER TABLE quotations ADD COLUMN allow_partial_delivery INTEGER DEFAULT 1;");
  safeExec(db, "ALTER TABLE quotations ADD COLUMN contract_acceptance_mode TEXT DEFAULT 'PER_UNIT';");

  safeExec(db, "ALTER TABLE commercial_invoices ADD COLUMN gross_amount REAL DEFAULT 0;");
  safeExec(db, "ALTER TABLE commercial_invoices ADD COLUMN dp_deducted REAL DEFAULT 0;");
  safeExec(db, "ALTER TABLE commercial_invoices ADD COLUMN disputed_amount REAL DEFAULT 0;");
  safeExec(db, "ALTER TABLE commercial_invoices ADD COLUMN open_ar_balance REAL;");
  safeExec(db, "ALTER TABLE commercial_invoices ADD COLUMN due_date TEXT;");
  safeExec(db, "ALTER TABLE commercial_invoices ADD COLUMN billing_mode TEXT DEFAULT 'SINGLE_DO';");
  safeExec(db, "ALTER TABLE commercial_invoices ADD COLUMN consolidated_dn_ids_json TEXT;");
  safeExec(db, "ALTER TABLE commercial_invoices ADD COLUMN consolidated_dn_numbers_json TEXT;");
  safeExec(db, "ALTER TABLE commercial_invoices ADD COLUMN wave_ids_json TEXT;");

  safeExec(db, "ALTER TABLE delivery_notes ADD COLUMN legacy_audit_status TEXT DEFAULT 'VERIFIED';");
  safeExec(db, "ALTER TABLE delivery_notes ADD COLUMN is_legacy_quarantined INTEGER DEFAULT 0;");
  safeExec(db, "ALTER TABLE delivery_notes ADD COLUMN revision_version INTEGER DEFAULT 1;");
  safeExec(db, "ALTER TABLE delivery_notes ADD COLUMN authorized_version INTEGER DEFAULT 0;");
  safeExec(db, "ALTER TABLE delivery_notes ADD COLUMN is_partial INTEGER DEFAULT 0;");
  safeExec(db, "ALTER TABLE delivery_notes ADD COLUMN delivery_type TEXT DEFAULT 'FULL';");
  safeExec(db, "ALTER TABLE delivery_notes ADD COLUMN wave_id TEXT;");
  safeExec(db, "ALTER TABLE delivery_notes ADD COLUMN wave_number INTEGER;");
  safeExec(db, "ALTER TABLE delivery_notes ADD COLUMN wot_lot_range TEXT;");
  safeExec(db, "ALTER TABLE delivery_notes ADD COLUMN fgr_id TEXT;");

  // 4. Overtime Work Orders (OWO), HRIS Consents & Verified Executions
  db.exec(`
    CREATE TABLE IF NOT EXISTS overtime_orders (
      id TEXT PRIMARY KEY,
      owo_number TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      supersedes_order_id TEXT,
      project_id TEXT NOT NULL,
      order_type TEXT NOT NULL DEFAULT 'WEEKLY' CHECK (order_type IN ('WEEKLY', 'URGENT')),
      workweek_label TEXT,
      work_location TEXT,
      department TEXT DEFAULT 'PRODUCTION',
      supervisor_name TEXT,
      reason TEXT NOT NULL,
      purpose TEXT,
      impact_summary TEXT,
      rejected_alternatives_json TEXT DEFAULT '[]',
      plan_version_id TEXT,
      response_deadline TEXT,
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
        status IN ('DRAFT', 'PENDING_REVIEW', 'ISSUED', 'PARTIALLY_ACCEPTED', 'CONFIRMED', 'COMMITTED', 'CANCELLED', 'SUPERSEDED')
      ),
      total_planned_minutes INTEGER NOT NULL DEFAULT 0,
      total_man_hours REAL NOT NULL DEFAULT 0,
      total_machine_hours REAL NOT NULL DEFAULT 0,
      estimated_cost REAL NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      authorized_by TEXT,
      authorized_at DATETIME,
      committed_by TEXT,
      committed_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(owo_number, revision)
    );

    CREATE TABLE IF NOT EXISTS overtime_assignments (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      project_id TEXT NOT NULL,
      wot_id TEXT,
      wot_number TEXT,
      bop_id TEXT,
      station_id TEXT,
      machine_id TEXT,
      employee_username TEXT NOT NULL,
      employee_id TEXT,
      employee_name TEXT,
      shift_date TEXT NOT NULL,
      start_time_wib TEXT NOT NULL,
      end_time_wib TEXT NOT NULL,
      break_minutes INTEGER NOT NULL DEFAULT 0,
      planned_minutes INTEGER NOT NULL CHECK (planned_minutes > 0),
      day_classification TEXT NOT NULL DEFAULT 'REGULAR_WORKDAY' CHECK (
        day_classification IN ('REGULAR_WORKDAY', 'WEEKLY_REST', 'PUBLIC_HOLIDAY', 'SHORT_DAY_HOLIDAY')
      ),
      workday_pattern TEXT NOT NULL DEFAULT 'FIVE_DAY' CHECK (workday_pattern IN ('FIVE_DAY', 'SIX_DAY')),
      is_locked_window_48h INTEGER NOT NULL DEFAULT 0,
      assignment_status TEXT NOT NULL DEFAULT 'PENDING_RESPONSE' CHECK (
        assignment_status IN ('PENDING_RESPONSE', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CONFIRMED', 'CANCELLED')
      ),
      delivery_status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (delivery_status IN ('QUEUED', 'DELIVERED', 'READ')),
      is_mandatory_role INTEGER NOT NULL DEFAULT 1,
      meal_facility_required INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (order_id) REFERENCES overtime_orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS overtime_consents (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      assignment_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      employee_username TEXT NOT NULL,
      response TEXT NOT NULL CHECK (response IN ('ACCEPT', 'DECLINE')),
      reason TEXT,
      signature_hash TEXT,
      responded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      ip_address TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS overtime_executions (
      id TEXT PRIMARY KEY,
      order_id TEXT,
      assignment_id TEXT,
      project_id TEXT,
      wot_id TEXT,
      employee_username TEXT NOT NULL,
      shift_date TEXT NOT NULL,
      planned_minutes INTEGER NOT NULL DEFAULT 0,
      confirmed_minutes INTEGER NOT NULL DEFAULT 0,
      observed_start_wib TEXT,
      observed_end_wib TEXT,
      observed_break_minutes INTEGER NOT NULL DEFAULT 0,
      observed_minutes INTEGER NOT NULL DEFAULT 0,
      verified_payable_minutes INTEGER NOT NULL DEFAULT 0,
      discrepancy_minutes INTEGER NOT NULL DEFAULT 0,
      discrepancy_reason TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING_OBSERVATION' CHECK (
        status IN ('PENDING_OBSERVATION', 'CLARIFICATION_REQUIRED', 'VERIFIED_PAYABLE', 'REJECTED')
      ),
      meal_facility_provided INTEGER NOT NULL DEFAULT 0,
      verified_by TEXT,
      verified_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 5. Payroll Run Versioning, Pay Policy Versioning & Labor Cost Allocation
  db.exec(`
    CREATE TABLE IF NOT EXISTS pay_policy_versions (
      id TEXT PRIMARY KEY,
      version_code TEXT UNIQUE NOT NULL,
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      workday_pattern_default TEXT NOT NULL DEFAULT 'FIVE_DAY' CHECK (workday_pattern_default IN ('FIVE_DAY', 'SIX_DAY')),
      ter_rules_json TEXT NOT NULL,
      bpjs_rules_json TEXT NOT NULL,
      overtime_rules_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
      approved_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS employee_pay_components (
      id TEXT PRIMARY KEY,
      employee_username TEXT NOT NULL,
      component_code TEXT NOT NULL,
      component_name TEXT NOT NULL,
      component_type TEXT NOT NULL CHECK (
        component_type IN ('BASIC', 'FIXED_ALLOWANCE', 'VARIABLE_ALLOWANCE', 'REIMBURSEMENT', 'DEDUCTION')
      ),
      is_overtime_eligible INTEGER NOT NULL DEFAULT 0,
      is_taxable INTEGER NOT NULL DEFAULT 1,
      amount REAL NOT NULL,
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      authorized_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS payroll_runs (
      id TEXT PRIMARY KEY,
      run_number TEXT UNIQUE NOT NULL,
      period_key TEXT NOT NULL,
      period_month INTEGER NOT NULL,
      period_year INTEGER NOT NULL,
      is_final_tax_period INTEGER NOT NULL DEFAULT 0,
      policy_version_id TEXT,
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
        status IN ('DRAFT', 'RULESET_INCOMPLETE', 'VERIFIED', 'APPROVED', 'PARTIALLY_PAID', 'PAID', 'CLOSED')
      ),
      total_gross REAL NOT NULL DEFAULT 0,
      total_overtime REAL NOT NULL DEFAULT 0,
      total_tax REAL NOT NULL DEFAULT 0,
      total_bpjs_emp REAL NOT NULL DEFAULT 0,
      total_bpjs_company REAL NOT NULL DEFAULT 0,
      total_net REAL NOT NULL DEFAULT 0,
      ruleset_errors_json TEXT DEFAULT '[]',
      calculated_by TEXT,
      approved_by TEXT,
      approved_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS payroll_earning_lines (
      id TEXT PRIMARY KEY,
      payroll_run_id TEXT NOT NULL,
      employee_username TEXT NOT NULL,
      employee_id TEXT,
      component_code TEXT NOT NULL,
      component_name TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK (
        source_type IN ('SALARY', 'OVERTIME_VERIFIED', 'ADJUSTMENT', 'LEAVE', 'DEDUCTION', 'TAX', 'BPJS', 'REIMBURSEMENT')
      ),
      source_id TEXT,
      work_date TEXT,
      minutes INTEGER DEFAULT 0,
      multiplier REAL DEFAULT 1,
      amount REAL NOT NULL,
      is_bank_paid INTEGER NOT NULL DEFAULT 0,
      bank_transfer_status TEXT DEFAULT 'PENDING' CHECK (
        bank_transfer_status IN ('PENDING', 'INSTRUCTED', 'SETTLED', 'FAILED')
      ),
      supersedes_line_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (payroll_run_id) REFERENCES payroll_runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS labor_cost_allocations (
      id TEXT PRIMARY KEY,
      payroll_run_id TEXT NOT NULL,
      earning_line_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      wot_id TEXT,
      employee_username TEXT NOT NULL,
      work_date TEXT NOT NULL,
      minutes INTEGER NOT NULL DEFAULT 0,
      allocated_amount REAL NOT NULL DEFAULT 0,
      allocation_kind TEXT NOT NULL DEFAULT 'ACTUAL_POSTED' CHECK (
        allocation_kind IN ('ACTUAL_POSTED', 'REVERSAL')
      ),
      journal_entry_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  safeExec(db, "ALTER TABLE users ADD COLUMN workday_pattern TEXT DEFAULT 'FIVE_DAY';");
  safeExec(db, "ALTER TABLE users ADD COLUMN short_day_of_week INTEGER DEFAULT 6;");
  safeExec(db, "ALTER TABLE users ADD COLUMN weekly_rest_day INTEGER DEFAULT 0;");
  safeExec(db, "ALTER TABLE users ADD COLUMN hourly_or_daily_basis TEXT DEFAULT 'MONTHLY';");
  safeExec(db, "ALTER TABLE users ADD COLUMN pph21_has_npwp INTEGER DEFAULT 1;");
  safeExec(db, "ALTER TABLE users ADD COLUMN resign_date TEXT;");
  safeExec(db, "ALTER TABLE hr_payslips ADD COLUMN payroll_run_id TEXT;");
  safeExec(db, "ALTER TABLE hr_payslips ADD COLUMN policy_version_id TEXT;");
  safeExec(db, "ALTER TABLE hr_payslips ADD COLUMN supersedes_payslip_id TEXT;");
  safeExec(db, "ALTER TABLE payroll_requisitions ADD COLUMN total_direct_labor REAL DEFAULT 0;");
  safeExec(db, "ALTER TABLE payroll_requisitions ADD COLUMN total_opex REAL DEFAULT 0;");
  safeExec(db, "ALTER TABLE finance_payroll ADD COLUMN total_direct_labor REAL DEFAULT 0;");
  safeExec(db, "ALTER TABLE finance_payroll ADD COLUMN total_opex REAL DEFAULT 0;");

  // 6. Performance & Integrity Indexes
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_fg_wot_releases_proj_status ON fg_wot_releases(project_id, status);
    CREATE INDEX IF NOT EXISTS idx_manifest_alloc_dn ON manifest_wot_allocations(dn_id, status);
    CREATE INDEX IF NOT EXISTS idx_manifest_alloc_release ON manifest_wot_allocations(release_id, status);
    CREATE INDEX IF NOT EXISTS idx_billing_entitlement_dn_status ON billing_entitlements(dn_id, status);
    CREATE INDEX IF NOT EXISTS idx_invoice_line_alloc_inv ON invoice_line_allocations(invoice_id);
    CREATE INDEX IF NOT EXISTS idx_receipt_alloc_inv ON receipt_allocations(invoice_id, status);
    CREATE INDEX IF NOT EXISTS idx_owo_proj_status ON overtime_orders(project_id, status);
    CREATE INDEX IF NOT EXISTS idx_owo_assign_emp_date ON overtime_assignments(employee_username, shift_date, assignment_status);
    CREATE INDEX IF NOT EXISTS idx_owo_exec_emp_date ON overtime_executions(employee_username, shift_date, status);
    CREATE INDEX IF NOT EXISTS idx_payroll_runs_period ON payroll_runs(period_key, status);
    CREATE INDEX IF NOT EXISTS idx_payroll_lines_run_emp ON payroll_earning_lines(payroll_run_id, employee_username);
    CREATE INDEX IF NOT EXISTS idx_labor_cost_alloc_proj ON labor_cost_allocations(project_id, work_date);
  `);
}
