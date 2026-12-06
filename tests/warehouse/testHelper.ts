import Database from "better-sqlite3";
import { runWarehouseLocationsMigrations } from "../../src/db/migrations/11_warehouse_locations.ts";

export function createInMemoryWarehouseDb() {
  const mem = new Database(":memory:");
  mem.pragma("foreign_keys = ON");

  mem.exec(`
    CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      due_date TEXT,
      customer TEXT,
      status TEXT DEFAULT 'ACTIVE',
      deleted_at TEXT
    );

    CREATE TABLE items (
      id TEXT PRIMARY KEY,
      item_code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      dimension TEXT,
      spec TEXT,
      type TEXT CHECK (type IN ('RAW', 'WIP', 'FINISHED', 'TOOL', 'MACHINE')) DEFAULT 'RAW',
      item_type TEXT DEFAULT 'MATERIAL',
      uom TEXT NOT NULL DEFAULT 'PCS',
      unit_price REAL DEFAULT 0,
      lead_time_days INTEGER DEFAULT 0,
      stock_quantity REAL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      deleted_at DATETIME
    );

    CREATE TABLE inventory (
      item_id TEXT PRIMARY KEY,
      physical_qty REAL DEFAULT 0,
      reserved_qty REAL DEFAULT 0,
      available_qty REAL DEFAULT 0,
      free_stock REAL DEFAULT 0,
      allocated_stock REAL DEFAULT 0,
      FOREIGN KEY (item_id) REFERENCES items(id)
    );

    CREATE TABLE warehouse_stock (
      warehouse_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      quantity REAL DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (warehouse_id, item_id),
      FOREIGN KEY (item_id) REFERENCES items(id)
    );

    CREATE TABLE inventory_labels (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      grn_id TEXT,
      original_qty REAL NOT NULL,
      current_qty REAL NOT NULL,
      project_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (item_id) REFERENCES items(id)
    );

    CREATE TABLE inventory_reservations (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      spk_id TEXT,
      qty REAL NOT NULL,
      status TEXT DEFAULT 'ACTIVE',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE grns (
      id TEXT PRIMARY KEY,
      po_id TEXT NOT NULL,
      received_date TEXT NOT NULL,
      qc_status TEXT CHECK (qc_status IN ('PASSED', 'REJECTED', 'CONDITIONAL')),
      iqc_verified INTEGER DEFAULT 1,
      inventory_updated_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE grn_items (
      id TEXT PRIMARY KEY,
      grn_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      qty_received REAL NOT NULL,
      qty_passed REAL,
      qty_rejected REAL DEFAULT 0,
      batch_lot_number TEXT
    );

    CREATE TABLE stock_movements (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      project_id TEXT,
      type TEXT CHECK (type IN ('ALLOCATION', 'GRN', 'CONSUMPTION', 'ADJUSTMENT', 'RELEASE', 'GRN_ALLOCATION', 'RETURN', 'TRANSFER', 'SCRAP', 'DISPOSE')),
      qty REAL NOT NULL,
      reference_id TEXT,
      recorded_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (item_id) REFERENCES items(id),
      FOREIGN KEY (project_id) REFERENCES projects(id)
    );

    CREATE TABLE outbox_events (
      id TEXT PRIMARY KEY,
      aggregate_type TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      destination TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 5,
      last_error TEXT,
      created_at TEXT NOT NULL,
      processed_at TEXT
    );

    CREATE TABLE audit_trail (
      id TEXT PRIMARY KEY,
      user_email TEXT,
      action TEXT,
      resource_type TEXT,
      resource_id TEXT,
      details TEXT,
      created_at TEXT
    );

    CREATE TABLE accounting_periods (
      id TEXT PRIMARY KEY,
      period_key TEXT UNIQUE NOT NULL,
      period_name TEXT,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN'
    );

    CREATE TABLE chart_of_accounts (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      type TEXT NOT NULL,
      normal_balance TEXT NOT NULL
    );

    CREATE TABLE journal_entries (
      id TEXT PRIMARY KEY,
      entry_number TEXT UNIQUE NOT NULL,
      entry_date DATETIME DEFAULT CURRENT_TIMESTAMP,
      reference_type TEXT NOT NULL,
      reference_id TEXT,
      reference_number TEXT,
      description TEXT NOT NULL,
      total_debit REAL DEFAULT 0,
      total_credit REAL DEFAULT 0,
      status TEXT DEFAULT 'POSTED',
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE journal_entry_lines (
      id TEXT PRIMARY KEY,
      entry_id TEXT NOT NULL,
      account_code TEXT NOT NULL,
      account_name TEXT NOT NULL,
      debit REAL DEFAULT 0,
      credit REAL DEFAULT 0,
      memo TEXT,
      FOREIGN KEY (entry_id) REFERENCES journal_entries(id) ON DELETE CASCADE
    );
  `);

  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  const periodKey = `${y}-${m}`;

  mem.prepare(
    `INSERT INTO accounting_periods (id, period_key, period_name, start_date, end_date, status)
     VALUES (?, ?, ?, ?, ?, 'OPEN')`,
  ).run(`PER-${periodKey}`, periodKey, `Period ${m}/${y}`, `${y}-${m}-01`, `${y}-${m}-${lastDay}`);

  mem.prepare(
    `INSERT INTO projects (id, name, due_date, customer, status)
     VALUES ('PRJ-TEST-1', 'Test Fabrication Project', '2026-12-31', 'PT Test', 'ACTIVE')`,
  ).run();

  runWarehouseLocationsMigrations(mem);
  return mem;
}

export function seedBulkItem(
  mem: any,
  opts: { id?: string; code?: string; name?: string; qty?: number; price?: number; locationId?: string } = {},
) {
  const id = opts.id || "ITM-BULK-1";
  const code = opts.code || "RW - STL - 001";
  const name = opts.name || "Mild Steel Plate 10mm";
  const qty = opts.qty ?? 100;
  const price = opts.price ?? 50000;
  const locationId = opts.locationId || "LOC-MAIN-STORAGE";

  mem.prepare(
    `INSERT INTO items (id, item_code, name, type, uom, unit_price, tracking_type)
     VALUES (?, ?, ?, 'RAW', 'PCS', ?, 'bulk')`,
  ).run(id, code, name, price);

  mem.prepare(
    `INSERT INTO inventory (item_id, physical_qty, reserved_qty, available_qty, free_stock, allocated_stock)
     VALUES (?, ?, 0, ?, ?, 0)`,
  ).run(id, qty, qty, qty);

  if (qty > 0) {
    mem.prepare(
      `INSERT INTO warehouse_stock (warehouse_id, item_id, quantity) VALUES (?, ?, ?)`,
    ).run(locationId, id, qty);
  }

  return id;
}
