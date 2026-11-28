/**
 * ISA-95 / APICS End-to-End Manufacturing Value Stream Non-Destructive Schema Hardening
 *
 * Adds:
 * 1. Idempotent traceability columns (`grns.iqc_verified`, `grns.qc_inspected_at`, `purchase_requests.source_type`)
 * 2. Safe non-destructive SQLite BEFORE INSERT / BEFORE UPDATE integrity triggers
 * 3. Partial unique index preventing duplicate vendor invoices per supplier (conditional on clean data)
 * 4. High-performance composite indexes for ISA-95 stage-gate checks and compliance audits
 */

const safeRun = (targetDb: any, sql: string) => {
  try {
    if (typeof targetDb.exec === "function") {
      targetDb.exec(sql);
    } else if (typeof targetDb.prepare === "function") {
      targetDb.prepare(sql).run();
    }
  } catch (e: any) {
    const msg = String(e?.message || "");
    if (
      msg.includes("duplicate column name") ||
      msg.includes("already exists") ||
      msg.includes("no such table") ||
      msg.includes("no such column")
    ) {
      return;
    }
    console.warn("[ISA-95 Hardening Migration] Notice:", msg);
  }
};

export function runIsa95HardeningMigrations(targetDb: any) {
  // 1. Idempotent Traceability Columns (Non-Destructive)
  safeRun(targetDb, "ALTER TABLE grns ADD COLUMN iqc_verified INTEGER DEFAULT 1;");
  safeRun(targetDb, "ALTER TABLE grns ADD COLUMN qc_inspected_at DATETIME;");
  safeRun(targetDb, "ALTER TABLE grn_items ADD COLUMN qty_passed REAL;");
  safeRun(targetDb, "ALTER TABLE grn_items ADD COLUMN qty_rejected REAL DEFAULT 0;");
  safeRun(targetDb, "ALTER TABLE grn_items ADD COLUMN batch_lot_number TEXT;");

  safeRun(targetDb, "ALTER TABLE purchase_requests ADD COLUMN source_type TEXT DEFAULT 'LEGACY';");

  // Backfill historical GRNs so legacy already-inspected records remain valid without disruption
  safeRun(
    targetDb,
    `UPDATE grns
     SET iqc_verified = 1,
         qc_inspected_at = COALESCE(qc_inspected_at, inventory_updated_at, created_at)
     WHERE iqc_verified IS NULL;`
  );

  // Backfill purchase_requests.source_type deterministically
  safeRun(
    targetDb,
    `UPDATE purchase_requests
     SET source_type = CASE
       WHEN general_request_id IS NOT NULL OR pr_number LIKE 'PR-GEN-%' THEN 'GENERAL_REQUEST'
       WHEN id IN (SELECT DISTINCT pr_id FROM procurement_plan_waves WHERE pr_id IS NOT NULL)
            OR pr_number LIKE 'PR-WAVE-%'
            OR pr_number LIKE 'PR-MRP-%'
            OR pr_number LIKE 'MPR-%' THEN 'MRP_WAVE'
       WHEN project_id IN ('GENERAL', 'CONSUMABLE', 'TRANSPORTATION', 'OTHERS') THEN 'GENERAL_REQUEST'
       ELSE 'MRP_NETTING'
     END
     WHERE source_type IS NULL OR source_type = 'LEGACY';`
  );

  // 2. Non-Destructive SQLite Integrity Triggers (Enforcing ISA-95 / APICS Invariants at DB Layer)
  // 2a. Inventory Non-Negative Stock Guard (prevents negative physical/free/allocated stock)
  safeRun(
    targetDb,
    `CREATE TRIGGER IF NOT EXISTS trg_isa95_inventory_non_negative_insert
     BEFORE INSERT ON inventory
     FOR EACH ROW
     WHEN COALESCE(NEW.free_stock, 0) < -0.0001
       OR COALESCE(NEW.physical_qty, 0) < -0.0001
       OR COALESCE(NEW.allocated_stock, 0) < -0.0001
     BEGIN
       SELECT RAISE(ABORT, 'ISA-95 Inventory Invariant Violation: Stock quantities cannot be negative.');
     END;`
  );

  safeRun(
    targetDb,
    `CREATE TRIGGER IF NOT EXISTS trg_isa95_inventory_non_negative_update
     BEFORE UPDATE ON inventory
     FOR EACH ROW
     WHEN COALESCE(NEW.free_stock, 0) < -0.0001
       OR COALESCE(NEW.physical_qty, 0) < -0.0001
       OR COALESCE(NEW.allocated_stock, 0) < -0.0001
     BEGIN
       SELECT RAISE(ABORT, 'ISA-95 Inventory Invariant Violation: Stock quantities cannot be negative.');
     END;`
  );

  // 2b. GRN Item IQC Split Integrity Guard (qty_passed + qty_rejected <= qty_received, non-negative)
  safeRun(
    targetDb,
    `CREATE TRIGGER IF NOT EXISTS trg_isa95_grn_items_split_insert
     BEFORE INSERT ON grn_items
     FOR EACH ROW
     WHEN COALESCE(NEW.qty_received, 0) < 0
       OR COALESCE(NEW.qty_passed, 0) < 0
       OR COALESCE(NEW.qty_rejected, 0) < 0
       OR (COALESCE(NEW.qty_passed, 0) + COALESCE(NEW.qty_rejected, 0)) > (COALESCE(NEW.qty_received, 0) + 0.0001)
     BEGIN
       SELECT RAISE(ABORT, 'ISA-95 IQC Invariant Violation: Passed + Rejected quantity exceeds Received quantity or is negative.');
     END;`
  );

  safeRun(
    targetDb,
    `CREATE TRIGGER IF NOT EXISTS trg_isa95_grn_items_split_update
     BEFORE UPDATE ON grn_items
     FOR EACH ROW
     WHEN COALESCE(NEW.qty_received, 0) < 0
       OR COALESCE(NEW.qty_passed, 0) < 0
       OR COALESCE(NEW.qty_rejected, 0) < 0
       OR (COALESCE(NEW.qty_passed, 0) + COALESCE(NEW.qty_rejected, 0)) > (COALESCE(NEW.qty_received, 0) + 0.0001)
     BEGIN
       SELECT RAISE(ABORT, 'ISA-95 IQC Invariant Violation: Passed + Rejected quantity exceeds Received quantity or is negative.');
     END;`
  );

  // 2c. PR-to-PO Binding Lock Guard (prevents silent qty mutation or deletion of PR items already bound to an active PO)
  safeRun(
    targetDb,
    `CREATE TRIGGER IF NOT EXISTS trg_isa95_pr_item_po_lock_update
     BEFORE UPDATE OF qty ON pr_items
     FOR EACH ROW
     WHEN OLD.po_id IS NOT NULL
       AND NEW.po_id IS NOT NULL
       AND ABS(COALESCE(NEW.qty, 0) - COALESCE(OLD.qty, 0)) > 0.0001
     BEGIN
       SELECT RAISE(ABORT, 'ISA-95 Procurement Invariant Violation: Cannot alter quantity of a PR item already bound to an active Purchase Order.');
     END;`
  );

  safeRun(
    targetDb,
    `CREATE TRIGGER IF NOT EXISTS trg_isa95_pr_item_po_lock_delete
     BEFORE DELETE ON pr_items
     FOR EACH ROW
     WHEN OLD.po_id IS NOT NULL
     BEGIN
       SELECT RAISE(ABORT, 'ISA-95 Procurement Invariant Violation: Cannot delete a PR item that is bound to a Purchase Order.');
     END;`
  );

  // 3. Partial Unique Index for AP 3-Way Match Duplicate Vendor Invoice Prevention
  // Only create if no historical duplicates currently exist; runtime service also enforces strictly.
  try {
    const dupRow = targetDb
      .prepare(
        `SELECT supplier_id, UPPER(TRIM(vendor_invoice_number)) as norm_inv, COUNT(*) as cnt
         FROM purchase_orders
         WHERE vendor_invoice_number IS NOT NULL
           AND TRIM(vendor_invoice_number) != ''
           AND COALESCE(status, '') != 'CANCELLED'
         GROUP BY supplier_id, UPPER(TRIM(vendor_invoice_number))
         HAVING cnt > 1
         LIMIT 1`
      )
      .get() as any;

    if (!dupRow) {
      safeRun(
        targetDb,
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_isa95_po_unique_vendor_invoice
         ON purchase_orders(COALESCE(supplier_id, supplier_name), UPPER(TRIM(vendor_invoice_number)))
         WHERE vendor_invoice_number IS NOT NULL
           AND TRIM(vendor_invoice_number) != ''
           AND COALESCE(status, '') != 'CANCELLED';`
      );
    }
  } catch (_) {}

  // 4. Composite Indexes for Fast Stage-Gate Queries & ISA-95 Audit Telemetry
  safeRun(
    targetDb,
    `CREATE INDEX IF NOT EXISTS idx_isa95_grns_po_iqc_putaway
       ON grns(po_id, iqc_verified, qc_status, inventory_updated_at);
     CREATE INDEX IF NOT EXISTS idx_isa95_pr_project_status_arch
       ON purchase_requests(project_id, status, archived);
     CREATE INDEX IF NOT EXISTS idx_isa95_pr_source_status
       ON purchase_requests(source_type, status, created_at DESC);
     CREATE INDEX IF NOT EXISTS idx_isa95_wot_project_status
       ON work_order_tickets(project_id, status);
     CREATE INDEX IF NOT EXISTS idx_isa95_dn_proj_fgr_status
       ON delivery_notes(project_id, fgr_id, status);`
  );
}
