import { safeExec } from "./runner.ts";

export function runManufacturingIntegrityV2Migrations(db: any) {
  db.exec(`
    -- =========================================================================
    -- 1. CANONICAL SHOP-FLOOR MATERIAL LEDGER & READ MODEL
    -- =========================================================================
    CREATE TABLE IF NOT EXISTS shopfloor_material_events (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      bom_id TEXT,
      wot_id TEXT,
      bop_id TEXT,
      station_id TEXT,
      event_type TEXT NOT NULL CHECK (
        event_type IN (
          'WAREHOUSE_TERMINAL_ISSUED',
          'RETURNED',
          'CONSUMED',
          'SCRAPPED',
          'QUARANTINED',
          'HOLD_RELEASED',
          'REVERSED'
        )
      ),
      uom TEXT NOT NULL DEFAULT 'PCS',
      quantity_minor INTEGER NOT NULL CHECK (quantity_minor > 0),
      qty REAL NOT NULL CHECK (qty > 0),
      terminal_id TEXT,
      source_location_id TEXT,
      floor_location_id TEXT,
      lot_label_id TEXT,
      grn_id TEXT,
      stock_movement_id TEXT,
      journal_entry_id TEXT,
      source_command_id TEXT NOT NULL,
      source_line_no INTEGER NOT NULL DEFAULT 1,
      reversed_event_id TEXT,
      evidence_class TEXT DEFAULT 'TERMINAL_VERIFIED',
      actor TEXT NOT NULL,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(source_command_id, source_line_no, event_type)
    );

    CREATE TABLE IF NOT EXISTS shopfloor_material_claims (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      wot_id TEXT NOT NULL,
      bop_id TEXT NOT NULL,
      execution_id TEXT,
      operation_execution_id TEXT,
      uom TEXT NOT NULL DEFAULT 'PCS',
      claimed_minor INTEGER NOT NULL CHECK (claimed_minor > 0),
      claimed_qty REAL DEFAULT 0,
      consumed_minor INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
        status IN ('ACTIVE', 'CONSUMED', 'RELEASED')
      ),
      created_by TEXT DEFAULT 'SYSTEM',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      released_at DATETIME,
      UNIQUE(operation_execution_id, item_id, status)
    );

    CREATE TABLE IF NOT EXISTS project_floor_balance (
      project_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      uom TEXT NOT NULL DEFAULT 'PCS',
      issued_minor INTEGER NOT NULL DEFAULT 0,
      returned_minor INTEGER NOT NULL DEFAULT 0,
      consumed_minor INTEGER NOT NULL DEFAULT 0,
      scrapped_minor INTEGER NOT NULL DEFAULT 0,
      quarantined_minor INTEGER NOT NULL DEFAULT 0,
      active_claimed_minor INTEGER NOT NULL DEFAULT 0,
      physical_on_hand_minor INTEGER NOT NULL DEFAULT 0,
      free_floor_minor INTEGER NOT NULL DEFAULT 0,
      last_terminal_issue_at DATETIME,
      last_command_id TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (project_id, item_id)
    );

    -- =========================================================================
    -- 2. OPERATION x WOT EXECUTION STATE, OUTPUT, QC & PER-EDGE WIP TRANSFER
    -- =========================================================================
    CREATE TABLE IF NOT EXISTS bop_dependency_edges (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      from_bop_id TEXT NOT NULL,
      to_bop_id TEXT NOT NULL,
      from_step_id TEXT,
      to_step_id TEXT,
      edge_kind TEXT NOT NULL DEFAULT 'INTER_STATION' CHECK (
        edge_kind IN ('INTRA_STATION', 'INTER_STATION', 'CONSUMPTIVE', 'CONTROL_ONLY', 'COMPONENT', 'QC_GATE')
      ),
      transfer_mode TEXT NOT NULL DEFAULT 'FULL_WOT' CHECK (
        transfer_mode IN ('FULL_WOT', 'FIXED_BATCH', 'PIECE_FLOW')
      ),
      fixed_batch_qty REAL,
      allow_tail_flush INTEGER NOT NULL DEFAULT 1,
      recipe_numerator REAL NOT NULL DEFAULT 1,
      recipe_denominator REAL NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(project_id, from_bop_id, to_bop_id)
    );

    CREATE TABLE IF NOT EXISTS operation_executions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      wot_id TEXT NOT NULL,
      wot_number TEXT,
      bop_id TEXT NOT NULL,
      station_id TEXT,
      machine_id TEXT,
      operator_id TEXT,
      attempt_no INTEGER NOT NULL DEFAULT 1,
      target_qty REAL NOT NULL,
      planned_qty REAL,
      is_tail INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PLANNED' CHECK (
        status IN (
          'PLANNED',
          'QUEUED',
          'WAITING',
          'READY',
          'RUNNING',
          'PAUSED',
          'QC_HOLD',
          'OUTPUT_READY',
          'TRANSFERRED',
          'COMPLETED',
          'REWORK_REQUIRED',
          'CANCELLED'
        )
      ),
      qc_status TEXT DEFAULT 'NOT_REQUIRED',
      good_qty REAL NOT NULL DEFAULT 0,
      scrap_qty REAL NOT NULL DEFAULT 0,
      rework_qty REAL NOT NULL DEFAULT 0,
      qc_released_qty REAL NOT NULL DEFAULT 0,
      qc_hold_qty REAL NOT NULL DEFAULT 0,
      transferred_qty REAL NOT NULL DEFAULT 0,
      operator_name TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      started_at DATETIME,
      paused_at DATETIME,
      completed_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(project_id, wot_id, bop_id, attempt_no)
    );

    CREATE TABLE IF NOT EXISTS operation_output_events (
      id TEXT PRIMARY KEY,
      execution_id TEXT,
      operation_execution_id TEXT,
      project_id TEXT NOT NULL,
      wot_id TEXT NOT NULL,
      bop_id TEXT NOT NULL,
      station_id TEXT,
      event_kind TEXT DEFAULT 'OUTPUT_RECORDED',
      output_type TEXT DEFAULT 'GOOD',
      qty REAL NOT NULL CHECK (qty >= 0),
      qc_disposition TEXT DEFAULT 'NOT_REQUIRED',
      source_command_id TEXT,
      command_id TEXT,
      actor TEXT NOT NULL,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS wip_transfer_events (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      wot_id TEXT NOT NULL,
      wot_number TEXT,
      from_bop_id TEXT NOT NULL,
      to_bop_id TEXT NOT NULL,
      from_execution_id TEXT,
      from_station_id TEXT,
      to_station_id TEXT,
      edge_id TEXT,
      edge_kind TEXT DEFAULT 'INTER_STATION',
      transfer_mode TEXT NOT NULL DEFAULT 'FULL_WOT',
      qty REAL DEFAULT 0,
      transfer_qty REAL NOT NULL DEFAULT 0 CHECK (transfer_qty >= 0),
      status TEXT NOT NULL DEFAULT 'CONFIRMED',
      source_command_id TEXT,
      command_id TEXT,
      evidence_class TEXT DEFAULT 'OPERATOR_TRANSFER',
      actor TEXT NOT NULL,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS wip_input_claims (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      wot_id TEXT NOT NULL,
      from_bop_id TEXT NOT NULL,
      to_bop_id TEXT NOT NULL,
      target_execution_id TEXT,
      operation_execution_id TEXT,
      edge_id TEXT,
      claimed_qty REAL NOT NULL CHECK (claimed_qty > 0),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
        status IN ('ACTIVE', 'CONSUMED', 'RELEASED')
      ),
      created_by TEXT DEFAULT 'SYSTEM',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      released_at DATETIME,
      UNIQUE(operation_execution_id, from_bop_id, status)
    );

    -- =========================================================================
    -- 3. PLANNING V2: FINITE-CAPACITY SCHEDULER SNAPSHOTS & RESOURCE RESERVATIONS
    -- =========================================================================
    CREATE TABLE IF NOT EXISTS manufacturing_plan_versions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      version_number INTEGER NOT NULL DEFAULT 1,
      scheduler_mode TEXT NOT NULL DEFAULT 'FINITE_CAPACITY_V2',
      input_hash TEXT NOT NULL,
      total_order_qty REAL NOT NULL,
      lot_size REAL NOT NULL,
      total_wots INTEGER NOT NULL,
      shift_hours REAL NOT NULL DEFAULT 8,
      factory_factor REAL NOT NULL DEFAULT 85,
      planned_start_date TEXT NOT NULL,
      planned_end_date TEXT NOT NULL,
      makespan_working_hours REAL NOT NULL DEFAULT 0,
      replan_iterations INTEGER NOT NULL DEFAULT 1,
      converged INTEGER NOT NULL DEFAULT 1,
      is_frozen INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'SIMULATED' CHECK (
        status IN ('SIMULATED', 'COMMITTED', 'SUPERSEDED')
      ),
      summary_json TEXT,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS operation_wot_schedule (
      id TEXT PRIMARY KEY,
      plan_version_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      bop_id TEXT NOT NULL,
      process_name TEXT NOT NULL,
      step_sequence INTEGER NOT NULL DEFAULT 1,
      station_id TEXT,
      machine_id TEXT,
      wot_number TEXT NOT NULL,
      wot_sequence INTEGER NOT NULL,
      wot_target_qty REAL NOT NULL,
      is_tail INTEGER NOT NULL DEFAULT 0,
      planned_start_wib TEXT NOT NULL,
      planned_end_wib TEXT NOT NULL,
      planned_start_date TEXT NOT NULL,
      planned_end_date TEXT NOT NULL,
      setup_minutes REAL NOT NULL DEFAULT 0,
      run_minutes REAL NOT NULL DEFAULT 0,
      teardown_minutes REAL NOT NULL DEFAULT 0,
      wait_material_minutes REAL NOT NULL DEFAULT 0,
      is_critical_path INTEGER NOT NULL DEFAULT 0,
      slack_minutes REAL NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS operation_material_needs (
      id TEXT PRIMARY KEY,
      plan_version_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      bop_id TEXT NOT NULL,
      process_name TEXT NOT NULL,
      station_id TEXT,
      wot_number TEXT NOT NULL,
      wot_sequence INTEGER NOT NULL,
      is_tail INTEGER NOT NULL DEFAULT 0,
      item_id TEXT NOT NULL,
      item_code TEXT,
      item_name TEXT,
      uom TEXT NOT NULL DEFAULT 'PCS',
      gross_need_qty REAL NOT NULL,
      gross_need_minor INTEGER NOT NULL,
      need_date_iso TEXT NOT NULL,
      need_wib_timestamp TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS resource_reservations (
      id TEXT PRIMARY KEY,
      plan_version_id TEXT,
      project_id TEXT NOT NULL,
      resource_type TEXT NOT NULL CHECK (resource_type IN ('MACHINE', 'OPERATOR', 'STATION')),
      resource_id TEXT NOT NULL,
      bop_id TEXT,
      wot_number TEXT,
      execution_id TEXT,
      operation_execution_id TEXT,
      reservation_kind TEXT DEFAULT 'PLANNED',
      start_wib TEXT,
      end_wib TEXT,
      start_epoch_min INTEGER,
      end_epoch_min INTEGER,
      status TEXT NOT NULL DEFAULT 'PLANNED' CHECK (
        status IN ('PLANNED', 'FROZEN', 'ACTIVE', 'RELEASED', 'CANCELLED')
      ),
      released_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- =========================================================================
    -- 4. IDEMPOTENCY RECEIPTS & LEGACY RECONCILIATION QUEUE
    -- =========================================================================
    CREATE TABLE IF NOT EXISTS domain_command_receipts (
      command_key TEXT PRIMARY KEY,
      command_type TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      status_code INTEGER NOT NULL DEFAULT 200,
      response_json TEXT NOT NULL,
      actor TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS legacy_reconciliation_queue (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      evidence_domain TEXT NOT NULL CHECK (evidence_domain IN ('MATERIAL_FLOOR', 'WIP_EXECUTION')),
      evidence_class TEXT NOT NULL CHECK (evidence_class IN ('CLASS_A', 'CLASS_B', 'CLASS_C')),
      item_id TEXT,
      bop_id TEXT,
      wot_id TEXT,
      legacy_source_table TEXT NOT NULL,
      legacy_source_id TEXT NOT NULL,
      proposed_qty REAL NOT NULL DEFAULT 0,
      uom TEXT DEFAULT 'PCS',
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING_OPERATOR_VERIFICATION' CHECK (
        status IN ('AUTO_RECONCILED', 'PENDING_OPERATOR_VERIFICATION', 'VERIFIED_APPROVED', 'REJECTED_CLEARED')
      ),
      verified_by TEXT,
      verified_at DATETIME,
      resolution_notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(project_id, evidence_domain, legacy_source_table, legacy_source_id)
    );

    -- Ensure BOM consumption table exists outside request handlers
    CREATE TABLE IF NOT EXISTS bom_item_consumption (
      id TEXT PRIMARY KEY,
      bom_id TEXT NOT NULL,
      project_id TEXT,
      bop_id TEXT,
      wot_id TEXT,
      item_id TEXT,
      qty_consumed REAL DEFAULT 0,
      scrap_qty REAL DEFAULT 0,
      recorded_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Ensure Finish Good Records table has full schema outside request handlers
    CREATE TABLE IF NOT EXISTS finish_good_records (
      id TEXT PRIMARY KEY,
      fgr_number TEXT UNIQUE NOT NULL,
      project_id TEXT NOT NULL,
      item_code TEXT NOT NULL,
      item_name TEXT,
      serial_number TEXT,
      quantity REAL DEFAULT 1,
      uom TEXT DEFAULT 'UNIT',
      status TEXT DEFAULT 'APPROVED',
      notes TEXT,
      inspected_by TEXT,
      target_warehouse TEXT DEFAULT 'WAREHOUSE_FG_1',
      is_partial INTEGER DEFAULT 0,
      wot_ids_json TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Safe column additions on existing tables
  safeExec(db, "ALTER TABLE boms ADD COLUMN bop_process_id TEXT;");
  safeExec(db, "ALTER TABLE boms ADD COLUMN station_id TEXT;");
  safeExec(db, "ALTER TABLE boms ADD COLUMN engineering_concession_type TEXT DEFAULT 'NONE';");
  safeExec(db, "ALTER TABLE boms ADD COLUMN substitute_item_id TEXT;");
  safeExec(db, "ALTER TABLE boms ADD COLUMN substitute_item_code TEXT;");
  safeExec(db, "ALTER TABLE boms ADD COLUMN substitute_item_name TEXT;");
  safeExec(db, "ALTER TABLE boms ADD COLUMN substitute_qty_supplied REAL DEFAULT 0;");
  safeExec(db, "ALTER TABLE boms ADD COLUMN deferred_status TEXT DEFAULT 'NONE';");
  safeExec(db, "ALTER TABLE boms ADD COLUMN concession_notes TEXT;");
  safeExec(db, "ALTER TABLE boms ADD COLUMN concession_authorized_by TEXT;");
  safeExec(db, "ALTER TABLE boms ADD COLUMN concession_authorized_at DATETIME;");

  safeExec(db, "ALTER TABLE bill_of_processes ADD COLUMN material_allocations TEXT DEFAULT '[]';");
  safeExec(db, "ALTER TABLE bill_of_processes ADD COLUMN bom_allocations TEXT DEFAULT '[]';");
  safeExec(db, "ALTER TABLE bill_of_processes ADD COLUMN transfer_mode TEXT DEFAULT 'FULL_WOT';");
  safeExec(db, "ALTER TABLE bill_of_processes ADD COLUMN qc_required INTEGER DEFAULT 0;");
  safeExec(db, "ALTER TABLE bill_of_processes ADD COLUMN transfer_batch_qty REAL DEFAULT 1;");

  safeExec(db, "ALTER TABLE work_order_tickets ADD COLUMN fgr_id TEXT;");
  safeExec(db, "ALTER TABLE work_order_tickets ADD COLUMN target_qty REAL;");
  safeExec(db, "ALTER TABLE work_order_tickets ADD COLUMN is_tail INTEGER DEFAULT 0;");
  safeExec(db, "ALTER TABLE work_order_tickets ADD COLUMN sequence_num INTEGER;");

  safeExec(db, "ALTER TABLE finish_good_records ADD COLUMN is_partial INTEGER DEFAULT 0;");
  safeExec(db, "ALTER TABLE finish_good_records ADD COLUMN wot_ids_json TEXT;");

  safeExec(db, "ALTER TABLE projects ADD COLUMN strict_enforcement_mode TEXT DEFAULT 'STRICT';");
  safeExec(db, "ALTER TABLE projects ADD COLUMN active_plan_version_id TEXT;");
  safeExec(db, "ALTER TABLE projects ADD COLUMN master_input_hash TEXT;");

  safeExec(db, "ALTER TABLE shopfloor_material_events ADD COLUMN bom_id TEXT;");
  safeExec(db, "ALTER TABLE procurement_plans ADD COLUMN schedule_version_id TEXT;");
  safeExec(db, "ALTER TABLE procurement_plans ADD COLUMN input_hash TEXT;");

  // Indexes for fast lookups
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sf_mat_events_proj_item ON shopfloor_material_events(project_id, item_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_sf_mat_claims_proj_item_status ON shopfloor_material_claims(project_id, item_id, status);
    CREATE INDEX IF NOT EXISTS idx_op_exec_proj_bop_wot ON operation_executions(project_id, bop_id, wot_id);
    CREATE INDEX IF NOT EXISTS idx_wip_xfer_proj_edge_wot ON wip_transfer_events(project_id, from_bop_id, to_bop_id, wot_id);
    CREATE INDEX IF NOT EXISTS idx_wip_claims_proj_from_status ON wip_input_claims(project_id, from_bop_id, wot_id, status);
    CREATE INDEX IF NOT EXISTS idx_mfg_plan_proj ON manufacturing_plan_versions(project_id, version_number DESC);
    CREATE INDEX IF NOT EXISTS idx_op_wot_sched_ver ON operation_wot_schedule(plan_version_id, step_sequence, wot_sequence);
    CREATE INDEX IF NOT EXISTS idx_op_mat_needs_ver ON operation_material_needs(plan_version_id, need_date_iso, item_id);
    CREATE INDEX IF NOT EXISTS idx_res_resv_resource_epoch ON resource_reservations(resource_type, resource_id, status, start_epoch_min, end_epoch_min);
    CREATE INDEX IF NOT EXISTS idx_legacy_recon_proj_status ON legacy_reconciliation_queue(project_id, status);
  `);
}
