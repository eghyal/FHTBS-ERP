import { safeExec } from "./runner.ts";

/**
 * 3D Warehouse Racking Floorplan & Elevation Schema (Migration 12)
 * - `warehouse_layouts`: per-warehouse grid dimensions (cols x rows), bay size, default rack tiers
 * - `warehouse_layout_cells`: individual cell grid coordinates mapped to ERP `locations`
 */
export function runWarehouseLayoutsMigrations(targetDb: any) {
  safeExec(
    targetDb,
    `
    CREATE TABLE IF NOT EXISTS warehouse_layouts (
      id TEXT PRIMARY KEY,
      warehouse_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      grid_cols INTEGER NOT NULL DEFAULT 12 CHECK (grid_cols >= 4 AND grid_cols <= 32),
      grid_rows INTEGER NOT NULL DEFAULT 8 CHECK (grid_rows >= 4 AND grid_rows <= 32),
      cell_size_m REAL NOT NULL DEFAULT 2.4,
      default_rack_levels INTEGER NOT NULL DEFAULT 4 CHECK (default_rack_levels >= 1 AND default_rack_levels <= 6),
      updated_by TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS warehouse_layout_cells (
      id TEXT PRIMARY KEY,
      layout_id TEXT NOT NULL REFERENCES warehouse_layouts(id) ON DELETE CASCADE,
      col_x INTEGER NOT NULL,
      row_y INTEGER NOT NULL,
      cell_type TEXT NOT NULL CHECK (
        cell_type IN ('empty', 'aisle', 'pathway', 'rack', 'incoming', 'serviceable', 'custom', 'gate', 'quarantine', 'wip', 'staging')
      ),
      label TEXT NULL,
      zone_color TEXT NULL,
      rack_levels INTEGER NOT NULL DEFAULT 4 CHECK (rack_levels >= 1 AND rack_levels <= 6),
      orientation TEXT NOT NULL DEFAULT 'NS' CHECK (orientation IN ('NS', 'EW')),
      location_id TEXT NULL REFERENCES locations(id),
      UNIQUE(layout_id, col_x, row_y)
    );

    CREATE INDEX IF NOT EXISTS idx_warehouse_layout_cells_layout
      ON warehouse_layout_cells(layout_id);
    CREATE INDEX IF NOT EXISTS idx_warehouse_layout_cells_location
      ON warehouse_layout_cells(location_id);
  `,
  );

  // Upgrade existing SQLite warehouse_layout_cells table if it lacks pathway/serviceable/custom/gate or zone_color
  try {
    const row = targetDb
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'warehouse_layout_cells'")
      .get() as { sql?: string } | undefined;

    if (
      row?.sql &&
      (!row.sql.includes("'pathway'") ||
        !row.sql.includes("'serviceable'") ||
        !row.sql.includes("'custom'") ||
        !row.sql.includes("'gate'") ||
        !row.sql.includes("zone_color"))
    ) {
      const hasZoneColor = row.sql.includes("zone_color");
      targetDb.exec(`
        DROP TABLE IF EXISTS warehouse_layout_cells_v2;
        CREATE TABLE warehouse_layout_cells_v2 (
          id TEXT PRIMARY KEY,
          layout_id TEXT NOT NULL REFERENCES warehouse_layouts(id) ON DELETE CASCADE,
          col_x INTEGER NOT NULL,
          row_y INTEGER NOT NULL,
          cell_type TEXT NOT NULL CHECK (
            cell_type IN ('empty', 'aisle', 'pathway', 'rack', 'incoming', 'serviceable', 'custom', 'gate', 'quarantine', 'wip', 'staging')
          ),
          label TEXT NULL,
          zone_color TEXT NULL,
          rack_levels INTEGER NOT NULL DEFAULT 4 CHECK (rack_levels >= 1 AND rack_levels <= 6),
          orientation TEXT NOT NULL DEFAULT 'NS' CHECK (orientation IN ('NS', 'EW')),
          location_id TEXT NULL REFERENCES locations(id),
          UNIQUE(layout_id, col_x, row_y)
        );
        INSERT OR IGNORE INTO warehouse_layout_cells_v2 (
          id, layout_id, col_x, row_y, cell_type, label, zone_color, rack_levels, orientation, location_id
        )
        SELECT id, layout_id, col_x, row_y, cell_type, label, ${hasZoneColor ? "zone_color" : "NULL"}, rack_levels, orientation, location_id
        FROM warehouse_layout_cells;
        DROP TABLE warehouse_layout_cells;
        ALTER TABLE warehouse_layout_cells_v2 RENAME TO warehouse_layout_cells;
        CREATE INDEX IF NOT EXISTS idx_warehouse_layout_cells_layout
          ON warehouse_layout_cells(layout_id);
        CREATE INDEX IF NOT EXISTS idx_warehouse_layout_cells_location
          ON warehouse_layout_cells(location_id);
      `);
    }
  } catch (err) {
    console.warn("warehouse_layout_cells migration check warning:", err);
  }
}
