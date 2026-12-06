import { safeExec } from "./runner.ts";

/**
 * Warehouse & Asset File Manager Schema & Deterministic Backfill (Fase 0)
 * - Creates hierarchical `locations` table (adjacency list with soft delete)
 * - Extends `items` with `tracking_type` ('bulk' | 'lot' | 'serialized')
 * - Extends `stock_movements` with `from_location_id`, `to_location_id`, `reason_code`,
 *   and ensures CHECK(type) supports 'TRANSFER', 'SCRAP', 'DISPOSE'
 * - Extends `inventory_labels` with `location_id`
 * - Creates `item_instances` table for serialized tracking
 * - Deterministically backfills root warehouses + MAIN default zones
 */
export function runWarehouseLocationsMigrations(targetDb: any) {
  // 1. Hierarchical locations table
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS locations (
      id TEXT PRIMARY KEY,
      parent_id TEXT NULL REFERENCES locations(id),
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      location_type TEXT NOT NULL CHECK (
        location_type IN ('warehouse', 'zone', 'rack', 'bin', 'staging', 'quarantine', 'wip', 'incoming')
      ),
      is_active INTEGER NOT NULL DEFAULT 1,
      capacity_notes TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_locations_parent_id
      ON locations(parent_id) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_locations_type
      ON locations(location_type) WHERE deleted_at IS NULL;
  `);

  // 2. Extend items with tracking_type (opt-in lot / serialized; existing rows default to 'bulk')
  safeExec(
    targetDb,
    `ALTER TABLE items ADD COLUMN tracking_type TEXT NOT NULL DEFAULT 'bulk'
      CHECK (tracking_type IN ('bulk', 'lot', 'serialized'));`,
  );

  // 3. Extend stock_movements and ensure CHECK(type) includes TRANSFER, SCRAP, DISPOSE
  try {
    const smSqlRow = targetDb
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'stock_movements'")
      .get() as { sql?: string } | undefined;

    if (
      smSqlRow?.sql &&
      (!smSqlRow.sql.includes("'TRANSFER'") ||
        !smSqlRow.sql.includes("'SCRAP'") ||
        !smSqlRow.sql.includes("'DISPOSE'"))
    ) {
      const existingCols = (
        targetDb.prepare("PRAGMA table_info(stock_movements)").all() as Array<{ name: string }>
      ).map((c) => c.name);

      const copyCols = [
        "id",
        "item_id",
        "project_id",
        "type",
        "qty",
        "reference_id",
        "recorded_by",
        "created_at",
        "from_location_id",
        "to_location_id",
        "reason_code",
      ].filter((c) => existingCols.includes(c));
      const copyColsSql = copyCols.join(", ");

      targetDb.exec(`
        DROP TABLE IF EXISTS stock_movements_v2;
        CREATE TABLE stock_movements_v2 (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL,
          project_id TEXT,
          type TEXT CHECK (type IN (
            'ALLOCATION', 'GRN', 'CONSUMPTION', 'ADJUSTMENT', 'RELEASE',
            'GRN_ALLOCATION', 'RETURN', 'TRANSFER', 'SCRAP', 'DISPOSE'
          )),
          qty REAL NOT NULL,
          reference_id TEXT,
          recorded_by TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          from_location_id TEXT NULL REFERENCES locations(id),
          to_location_id TEXT NULL REFERENCES locations(id),
          reason_code TEXT NULL,
          FOREIGN KEY (item_id) REFERENCES items(id),
          FOREIGN KEY (project_id) REFERENCES projects(id)
        );
        INSERT OR IGNORE INTO stock_movements_v2 (${copyColsSql})
        SELECT ${copyColsSql} FROM stock_movements;
        DROP TABLE stock_movements;
        ALTER TABLE stock_movements_v2 RENAME TO stock_movements;
        CREATE INDEX IF NOT EXISTS idx_movements_item ON stock_movements(item_id);
        CREATE INDEX IF NOT EXISTS idx_movements_project ON stock_movements(project_id);
        CREATE INDEX IF NOT EXISTS idx_stock_movements_item_created ON stock_movements(item_id, created_at DESC);
      `);
    }
  } catch (err) {
    console.warn("[WarehouseLocationsMigration] stock_movements check expansion notice:", err);
  }

  safeExec(targetDb, "ALTER TABLE stock_movements ADD COLUMN from_location_id TEXT NULL REFERENCES locations(id);");
  safeExec(targetDb, "ALTER TABLE stock_movements ADD COLUMN to_location_id TEXT NULL REFERENCES locations(id);");
  safeExec(targetDb, "ALTER TABLE stock_movements ADD COLUMN reason_code TEXT NULL;");
  safeExec(targetDb, "CREATE INDEX IF NOT EXISTS idx_stock_movements_from_loc ON stock_movements(from_location_id);");
  safeExec(targetDb, "CREATE INDEX IF NOT EXISTS idx_stock_movements_to_loc ON stock_movements(to_location_id);");

  // 4. Extend inventory_labels with location_id for lot tracking
  safeExec(targetDb, "ALTER TABLE inventory_labels ADD COLUMN location_id TEXT NULL REFERENCES locations(id);");
  safeExec(targetDb, "CREATE INDEX IF NOT EXISTS idx_inventory_labels_location_id ON inventory_labels(location_id);");

  // 5. Create item_instances table for serialized tracking (1 row = 1 physical unit)
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS item_instances (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES items(id),
      serial_number TEXT NOT NULL,
      asset_code TEXT NULL,
      location_id TEXT NOT NULL REFERENCES locations(id),
      status TEXT NOT NULL DEFAULT 'available' CHECK (
        status IN ('available', 'reserved', 'quarantine', 'in_transit', 'consumed', 'scrapped', 'disposed')
      ),
      reason_code TEXT NULL,
      reference_no TEXT NULL,
      acquired_at TEXT NOT NULL DEFAULT (datetime('now')),
      disposed_at TEXT NULL,
      deleted_at TEXT NULL,
      UNIQUE(item_id, serial_number)
    );

    CREATE INDEX IF NOT EXISTS idx_item_instances_location
      ON item_instances(location_id) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_item_instances_item_status
      ON item_instances(item_id, status) WHERE deleted_at IS NULL;
  `);

  // 6. Deterministic Idempotent Backfill (inside transaction if not already inside one)
  const runBackfill = () => {
    const warehouseIds = new Set<string>(["MAIN"]);
    try {
      const wsRows = targetDb
        .prepare(
          "SELECT DISTINCT warehouse_id FROM warehouse_stock WHERE warehouse_id IS NOT NULL AND TRIM(warehouse_id) != ''",
        )
        .all() as Array<{ warehouse_id: string }>;
      for (const row of wsRows) {
        warehouseIds.add(String(row.warehouse_id).trim());
      }
    } catch {
      // warehouse_stock might not exist in isolated test fixtures
    }

    const insertRootStmt = targetDb.prepare(`
      INSERT OR IGNORE INTO locations (
        id, parent_id, code, name, location_type, is_active
      ) VALUES (?, NULL, ?, ?, 'warehouse', 1)
    `);

    for (const whId of warehouseIds) {
      insertRootStmt.run(whId, whId.toUpperCase(), whId);
    }

    // Seed standard MAIN child zones idempotently
    const mainChildZones = [
      {
        id: "LOC-MAIN-INCOMING",
        code: "MAIN-INCOMING",
        name: "Incoming / Receiving Bay",
        location_type: "incoming",
        notes: "Default receiving dock for incoming supplier GRNs prior to IQC",
      },
      {
        id: "LOC-MAIN-QUARANTINE",
        code: "MAIN-QUARANTINE",
        name: "Quarantine / QC Hold",
        location_type: "quarantine",
        notes: "Hold area requiring QA/QC authorization for release",
      },
      {
        id: "LOC-MAIN-STORAGE",
        code: "MAIN-STORAGE",
        name: "General Storage",
        location_type: "zone",
        notes: "Primary released storage zone in MAIN warehouse",
      },
      {
        id: "LOC-MAIN-WIP",
        code: "MAIN-WIP",
        name: "Work In Progress (WIP)",
        location_type: "wip",
        notes: "Shop-floor staging & active production material zone",
      },
    ];

    const insertZoneStmt = targetDb.prepare(`
      INSERT OR IGNORE INTO locations (
        id, parent_id, code, name, location_type, is_active, capacity_notes
      ) VALUES (?, 'MAIN', ?, ?, ?, 1, ?)
    `);

    for (const zone of mainChildZones) {
      insertZoneStmt.run(zone.id, zone.code, zone.name, zone.location_type, zone.notes);
    }

    // Sync any legacy inventory rows with free_stock > 0 that lack warehouse_stock rows into MAIN
    try {
      targetDb.exec(`
        INSERT OR IGNORE INTO warehouse_stock (warehouse_id, item_id, quantity, updated_at)
        SELECT 'MAIN', inv.item_id, COALESCE(inv.free_stock, 0), CURRENT_TIMESTAMP
        FROM inventory inv
        JOIN items i ON i.id = inv.item_id
        WHERE COALESCE(inv.free_stock, 0) > 0
          AND i.deleted_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM warehouse_stock ws WHERE ws.item_id = inv.item_id
          );
      `);
    } catch {
      // Ignore if inventory table is absent in minimal schema tests
    }
  };

  if (targetDb.inTransaction) {
    runBackfill();
  } else {
    targetDb.transaction(runBackfill)();
  }
}
