import crypto from "crypto";
import db from "../../db/database.ts";
import { outboxService } from "../outboxService.ts";
import { runWarehouseLayoutsMigrations } from "../../db/migrations/12_warehouse_layouts.ts";
import {
  WarehouseDomainError,
  getLocationTree,
  recordAuditSafe,
  resolveActor,
  runInTx,
  type ActorInput,
  type LocationRow,
  type LocationType,
} from "./locationService.ts";

export type LayoutCellType =
  | "empty"
  | "aisle"
  | "pathway"
  | "rack"
  | "incoming"
  | "serviceable"
  | "custom"
  | "gate"
  | "quarantine"
  | "wip"
  | "staging";

export type RackOrientation = "NS" | "EW";

export interface WarehouseLayoutRow {
  id: string;
  warehouse_id: string;
  name: string;
  grid_cols: number;
  grid_rows: number;
  cell_size_m: number;
  default_rack_levels: number;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface WarehouseLayoutCellInput {
  col_x: number;
  row_y: number;
  cell_type: LayoutCellType;
  label?: string | null;
  zone_color?: string | null;
  rack_levels?: number;
  orientation?: RackOrientation;
}

export interface WarehouseLayoutCellRow {
  id: string;
  layout_id: string;
  col_x: number;
  row_y: number;
  cell_type: LayoutCellType;
  label: string | null;
  zone_color?: string | null;
  rack_levels: number;
  orientation: RackOrientation;
  location_id: string | null;
}

export interface BinStatusMetric {
  location_id: string;
  parent_id: string | null;
  code: string;
  name: string;
  location_type: LocationType;
  item_count: number;
  total_qty: number;
  status: "Available" | "Reserved" | "Quarantine" | "Empty";
  top_item_code: string | null;
  top_item_name: string | null;
}

function rowToLetter(rowY: number): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  if (rowY >= 0 && rowY < letters.length) return letters[rowY];
  return `R${rowY + 1}`;
}

function sanitizeCodePart(raw: string): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function sanitizeHexColor(raw?: string | null): string | null {
  const s = String(raw || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : null;
}

function buildDefaultRackLabel(colX: number, rowY: number): string {
  const rowLetter = rowToLetter(rowY);
  const colStr = String(colX + 1).padStart(2, "0");
  return `R-${rowLetter}${colStr}`;
}

function getOrCreateWarehouseRoot(targetDb: any, warehouseId: string): LocationRow {
  const trimmed = String(warehouseId || "MAIN").trim();
  const existing = targetDb
    .prepare(
      "SELECT * FROM locations WHERE (id = ? OR UPPER(code) = UPPER(?)) AND deleted_at IS NULL LIMIT 1",
    )
    .get(trimmed, trimmed) as LocationRow | undefined;
  if (existing) return existing;

  const code = sanitizeCodePart(trimmed) || "MAIN";
  const id = code;
  targetDb
    .prepare(
      `INSERT INTO locations (id, parent_id, code, name, location_type, is_active, created_at, updated_at)
       VALUES (?, NULL, ?, ?, 'warehouse', 1, datetime('now'), datetime('now'))`,
    )
    .run(id, code, `${code} Warehouse`);

  const created = targetDb.prepare("SELECT * FROM locations WHERE id = ?").get(id) as LocationRow;
  outboxService.enqueue(targetDb, "locations", id, "CREATE", created, "BOTH");
  return created;
}

function ensureZoneForWarehouse(
  targetDb: any,
  whRoot: LocationRow,
  zoneType: "zone" | "incoming" | "quarantine" | "wip" | "staging",
): LocationRow {
  const existing = targetDb
    .prepare(
      `SELECT * FROM locations
       WHERE parent_id = ? AND location_type = ? AND deleted_at IS NULL
       ORDER BY created_at ASC LIMIT 1`,
    )
    .get(whRoot.id, zoneType) as LocationRow | undefined;
  if (existing) return existing;

  const whCode = sanitizeCodePart(whRoot.code) || "MAIN";
  const suffixMap: Record<typeof zoneType, { suffix: string; name: string }> = {
    zone: { suffix: "STORAGE", name: "General Storage" },
    incoming: { suffix: "INCOMING", name: "Incoming / Receiving Bay" },
    quarantine: { suffix: "QUARANTINE", name: "Quarantine / QC Hold" },
    wip: { suffix: "WIP", name: "Work In Progress (WIP)" },
    staging: { suffix: "STAGING", name: "Dispatch Staging" },
  };
  const meta = suffixMap[zoneType];
  const candidateId = `LOC-${whCode}-${meta.suffix}`;
  const candidateCode = `${whCode}-${meta.suffix}`;

  const byCode = targetDb
    .prepare("SELECT * FROM locations WHERE UPPER(code) = UPPER(?) LIMIT 1")
    .get(candidateCode) as LocationRow | undefined;

  if (byCode) {
    if (byCode.deleted_at) {
      targetDb
        .prepare(
          "UPDATE locations SET deleted_at = NULL, is_active = 1, parent_id = ?, updated_at = datetime('now') WHERE id = ?",
        )
        .run(whRoot.id, byCode.id);
    }
    return targetDb.prepare("SELECT * FROM locations WHERE id = ?").get(byCode.id) as LocationRow;
  }

  targetDb
    .prepare(
      `INSERT INTO locations (id, parent_id, code, name, location_type, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))`,
    )
    .run(candidateId, whRoot.id, candidateCode, meta.name, zoneType);

  const created = targetDb.prepare("SELECT * FROM locations WHERE id = ?").get(candidateId) as LocationRow;
  outboxService.enqueue(targetDb, "locations", candidateId, "CREATE", created, "BOTH");
  return created;
}

function ensureNamedZoneLocation(
  targetDb: any,
  whRoot: LocationRow,
  suffixRaw: string,
  displayName: string,
): LocationRow {
  const whCode = sanitizeCodePart(whRoot.code) || "MAIN";
  const suffix = sanitizeCodePart(suffixRaw).slice(0, 28) || "CUSTOM";
  const candidateId = `LOC-${whCode}-${suffix}`;
  const candidateCode = `${whCode}-${suffix}`;

  const byIdOrCode = targetDb
    .prepare(
      `SELECT * FROM locations
       WHERE id = ? OR UPPER(code) = UPPER(?)
       LIMIT 1`,
    )
    .get(candidateId, candidateCode) as LocationRow | undefined;

  if (byIdOrCode) {
    if (byIdOrCode.deleted_at || byIdOrCode.name !== displayName) {
      targetDb
        .prepare(
          `UPDATE locations
           SET deleted_at = NULL, is_active = 1, parent_id = ?, name = ?, updated_at = datetime('now')
           WHERE id = ?`,
        )
        .run(whRoot.id, displayName, byIdOrCode.id);
    }
    return targetDb.prepare("SELECT * FROM locations WHERE id = ?").get(byIdOrCode.id) as LocationRow;
  }

  targetDb
    .prepare(
      `INSERT INTO locations (id, parent_id, code, name, location_type, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'zone', 1, datetime('now'), datetime('now'))`,
    )
    .run(candidateId, whRoot.id, candidateCode, displayName);

  const created = targetDb.prepare("SELECT * FROM locations WHERE id = ?").get(candidateId) as LocationRow;
  outboxService.enqueue(targetDb, "locations", candidateId, "CREATE", created, "BOTH");
  return created;
}

function checkLocationEmptyOrThrow(targetDb: any, loc: LocationRow) {
  const hasChild = targetDb
    .prepare("SELECT 1 FROM locations WHERE parent_id = ? AND deleted_at IS NULL LIMIT 1")
    .get(loc.id);
  if (hasChild) {
    throw new WarehouseDomainError(
      409,
      "LOCATION_NOT_EMPTY",
      `Cannot remove location [${loc.code}]: child bins still exist.`,
    );
  }
  try {
    const hasBulk = targetDb
      .prepare("SELECT 1 FROM warehouse_stock WHERE warehouse_id = ? AND quantity > 0 LIMIT 1")
      .get(loc.id);
    if (hasBulk) {
      throw new WarehouseDomainError(
        409,
        "LOCATION_NOT_EMPTY",
        `Cannot remove [${loc.code}]: active bulk stock still stored inside. Transfer stock first.`,
      );
    }
  } catch (err) {
    if (err instanceof WarehouseDomainError) throw err;
  }
  try {
    const hasLot = targetDb
      .prepare("SELECT 1 FROM inventory_labels WHERE location_id = ? AND current_qty > 0 LIMIT 1")
      .get(loc.id);
    if (hasLot) {
      throw new WarehouseDomainError(
        409,
        "LOCATION_NOT_EMPTY",
        `Cannot remove [${loc.code}]: active lot labels remain inside. Transfer stock first.`,
      );
    }
  } catch (err) {
    if (err instanceof WarehouseDomainError) throw err;
  }
  try {
    const hasInstance = targetDb
      .prepare(
        `SELECT 1 FROM item_instances
         WHERE location_id = ? AND deleted_at IS NULL AND status NOT IN ('consumed', 'scrapped', 'disposed')
         LIMIT 1`,
      )
      .get(loc.id);
    if (hasInstance) {
      throw new WarehouseDomainError(
        409,
        "LOCATION_NOT_EMPTY",
        `Cannot remove [${loc.code}]: active serialized units remain inside. Transfer units first.`,
      );
    }
  } catch (err) {
    if (err instanceof WarehouseDomainError) throw err;
  }
}

function softDeleteLocationNodeSafe(targetDb: any, loc: LocationRow, actorId: string) {
  checkLocationEmptyOrThrow(targetDb, loc);
  targetDb
    .prepare(
      "UPDATE locations SET deleted_at = datetime('now'), is_active = 0, updated_at = datetime('now') WHERE id = ?",
    )
    .run(loc.id);
  const deleted = targetDb.prepare("SELECT * FROM locations WHERE id = ?").get(loc.id) as LocationRow;
  outboxService.enqueue(targetDb, "locations", loc.id, "UPDATE", deleted, "BOTH");
  recordAuditSafe(
    targetDb,
    actorId,
    "DELETE",
    "locations",
    loc.id,
    `Removed empty rack/bin [${loc.code}] during floorplan layout update`,
  );
}

/**
 * Generates an architectural 12x8 starter floorplan for any warehouse that does not have one yet.
 * Includes green pathways for the 3D Room Tour, red incoming & blue serviceable zones, and multi-tier racks.
 */
function buildStarterCells(): WarehouseLayoutCellInput[] {
  const cells: WarehouseLayoutCellInput[] = [];

  // Incoming bay (top-left 2x2, Red)
  for (let r = 0; r <= 1; r++) {
    for (let c = 0; c <= 1; c++) {
      cells.push({
        col_x: c,
        row_y: r,
        cell_type: "incoming",
        label: "INCOMING",
        zone_color: "#DC2626",
        rack_levels: 1,
        orientation: "NS",
      });
    }
  }

  // Serviceable / Ready-for-Use bay (bottom-right 2x2, Blue)
  for (let r = 6; r <= 7; r++) {
    for (let c = 10; c <= 11; c++) {
      cells.push({
        col_x: c,
        row_y: r,
        cell_type: "serviceable",
        label: "SERVICEABLE",
        zone_color: "#2563EB",
        rack_levels: 1,
        orientation: "NS",
      });
    }
  }

  // Primary Warehouse Entrance (Gate-A, South-West adjacent to main pathway)
  cells.push({
    col_x: 1,
    row_y: 7,
    cell_type: "gate",
    label: "GATE-A",
    zone_color: "#0891B2",
    rack_levels: 1,
    orientation: "NS",
  });

  // Cross-aisle walkways (Pathway — Green)
  const pathwaySet = new Set<string>();
  for (let r = 0; r < 8; r++) {
    pathwaySet.add(`2:${r}`);
    pathwaySet.add(`9:${r}`);
    if (r >= 1 && r <= 6) pathwaySet.add(`6:${r}`);
  }
  for (let c = 2; c <= 9; c++) {
    pathwaySet.add(`${c}:2`);
    pathwaySet.add(`${c}:5`);
  }

  for (const key of pathwaySet) {
    const [cStr, rStr] = key.split(":");
    cells.push({
      col_x: Number(cStr),
      row_y: Number(rStr),
      cell_type: "pathway",
      label: "PATHWAY",
      zone_color: "#16A34A",
      rack_levels: 1,
      orientation: "NS",
    });
  }

  // Painted Rack Banks (East-West aligned along central aisles)
  const rackCoords: Array<{ c: number; r: number; label: string; levels: number }> = [
    // North Bank Left & Right
    { c: 3, r: 1, label: "R-A01", levels: 4 },
    { c: 4, r: 1, label: "R-A02", levels: 4 },
    { c: 5, r: 1, label: "R-A03", levels: 4 },
    { c: 7, r: 1, label: "R-A04", levels: 4 },
    { c: 8, r: 1, label: "R-A05", levels: 4 },

    // Mid-North Rack Row
    { c: 3, r: 3, label: "R-B01", levels: 4 },
    { c: 4, r: 3, label: "R-B02", levels: 4 },
    { c: 5, r: 3, label: "R-B03", levels: 4 },
    { c: 7, r: 3, label: "R-B04", levels: 4 },
    { c: 8, r: 3, label: "R-B05", levels: 4 },

    // Mid-South Rack Row (back-to-back)
    { c: 3, r: 4, label: "R-C01", levels: 4 },
    { c: 4, r: 4, label: "R-C02", levels: 4 },
    { c: 5, r: 4, label: "R-C03", levels: 4 },
    { c: 7, r: 4, label: "R-C04", levels: 4 },
    { c: 8, r: 4, label: "R-C05", levels: 4 },

    // South Bank
    { c: 3, r: 6, label: "R-D01", levels: 3 },
    { c: 4, r: 6, label: "R-D02", levels: 3 },
    { c: 5, r: 6, label: "R-D03", levels: 3 },
    { c: 7, r: 6, label: "R-D04", levels: 3 },
    { c: 8, r: 6, label: "R-D05", levels: 3 },
  ];

  for (const rc of rackCoords) {
    cells.push({
      col_x: rc.c,
      row_y: rc.r,
      cell_type: "rack",
      label: rc.label,
      rack_levels: rc.levels,
      orientation: "EW",
    });
  }

  return cells;
}

/**
 * Computes real-time occupancy & status metrics per location ID (racks, bins, zones).
 */
export function getLocationOccupancyMetrics(targetDb: any = db): Record<string, BinStatusMetric> {
  const locs = targetDb
    .prepare(
      "SELECT id, parent_id, code, name, location_type FROM locations WHERE deleted_at IS NULL",
    )
    .all() as Array<{
    id: string;
    parent_id: string | null;
    code: string;
    name: string;
    location_type: LocationType;
  }>;

  const reservedItemIds = new Set<string>();
  try {
    const resRows = targetDb
      .prepare(
        `SELECT item_id
         FROM inventory_reservations
         WHERE COALESCE(UPPER(status), 'ACTIVE') IN ('ACTIVE', 'RESERVED', 'PARTIAL')
         GROUP BY item_id`,
      )
      .all() as Array<{ item_id: string }>;
    for (const r of resRows) reservedItemIds.add(r.item_id);
  } catch {
    // Ignore if absent
  }

  const metrics: Record<string, BinStatusMetric> = {};
  const itemTrackers = new Map<
    string,
    {
      items: Set<string>;
      qty: number;
      hasQuarantine: boolean;
      hasReserved: boolean;
      topCode: string | null;
      topName: string | null;
      topQty: number;
    }
  >();

  const touchLocation = (
    locId: string,
    itemId: string,
    itemCode: string,
    itemName: string,
    qty: number,
    opts: { isQuarantine?: boolean; isReserved?: boolean } = {},
  ) => {
    const bucket = itemTrackers.get(locId) || {
      items: new Set<string>(),
      qty: 0,
      hasQuarantine: false,
      hasReserved: false,
      topCode: null,
      topName: null,
      topQty: -1,
    };
    bucket.items.add(itemId);
    bucket.qty += qty;
    if (opts.isQuarantine) bucket.hasQuarantine = true;
    if (opts.isReserved) bucket.hasReserved = true;
    if (qty > bucket.topQty) {
      bucket.topQty = qty;
      bucket.topCode = itemCode;
      bucket.topName = itemName;
    }
    itemTrackers.set(locId, bucket);
  };

  try {
    const bulkRows = targetDb
      .prepare(
        `SELECT ws.warehouse_id AS location_id, ws.item_id, COALESCE(ws.quantity, 0) AS qty,
                i.item_code, i.name AS item_name, COALESCE(inv.free_stock, 0) AS free_stock
         FROM warehouse_stock ws
         JOIN items i ON i.id = ws.item_id
         LEFT JOIN inventory inv ON inv.item_id = i.id
         WHERE i.deleted_at IS NULL
           AND COALESCE(i.tracking_type, 'bulk') = 'bulk'
           AND COALESCE(ws.quantity, 0) > 0`,
      )
      .all() as any[];

    for (const r of bulkRows) {
      const isRes = reservedItemIds.has(r.item_id) && Number(r.free_stock || 0) <= 0;
      touchLocation(r.location_id, r.item_id, r.item_code, r.item_name, Number(r.qty || 0), {
        isReserved: isRes,
      });
    }
  } catch {
    // Ignore if absent
  }

  try {
    const lotRows = targetDb
      .prepare(
        `SELECT il.location_id, il.item_id, COALESCE(il.current_qty, 0) AS qty,
                i.item_code, i.name AS item_name, COALESCE(g.iqc_verified, 1) AS iqc_verified
         FROM inventory_labels il
         JOIN items i ON i.id = il.item_id
         LEFT JOIN grns g ON g.id = il.grn_id
         WHERE i.deleted_at IS NULL AND il.location_id IS NOT NULL AND COALESCE(il.current_qty, 0) > 0`,
      )
      .all() as any[];

    for (const r of lotRows) {
      touchLocation(r.location_id, r.item_id, r.item_code, r.item_name, Number(r.qty || 0), {
        isQuarantine: Number(r.iqc_verified ?? 1) === 0,
      });
    }
  } catch {
    // Ignore if absent
  }

  try {
    const instRows = targetDb
      .prepare(
        `SELECT ii.location_id, ii.item_id, ii.status, i.item_code, i.name AS item_name
         FROM item_instances ii
         JOIN items i ON i.id = ii.item_id
         WHERE ii.deleted_at IS NULL
           AND i.deleted_at IS NULL
           AND ii.status NOT IN ('consumed', 'scrapped', 'disposed')`,
      )
      .all() as any[];

    for (const r of instRows) {
      const st = String(r.status || "").toLowerCase();
      touchLocation(r.location_id, r.item_id, r.item_code, r.item_name, 1, {
        isQuarantine: st === "quarantine",
        isReserved: st === "reserved",
      });
    }
  } catch {
    // Ignore if absent
  }

  for (const loc of locs) {
    const tracker = itemTrackers.get(loc.id);
    let status: BinStatusMetric["status"] = "Empty";
    if (tracker && tracker.qty > 0) {
      if (loc.location_type === "quarantine" || tracker.hasQuarantine) {
        status = "Quarantine";
      } else if (tracker.hasReserved) {
        status = "Reserved";
      } else {
        status = "Available";
      }
    }
    metrics[loc.id] = {
      location_id: loc.id,
      parent_id: loc.parent_id,
      code: loc.code,
      name: loc.name,
      location_type: loc.location_type,
      item_count: tracker ? tracker.items.size : 0,
      total_qty: tracker ? tracker.qty : 0,
      status,
      top_item_code: tracker?.topCode || null,
      top_item_name: tracker?.topName || null,
    };
  }

  return metrics;
}

export function listWarehouseLayouts(targetDb: any = db) {
  runWarehouseLayoutsMigrations(targetDb);
  const warehouses = targetDb
    .prepare(
      `SELECT id, code, name, location_type
       FROM locations
       WHERE location_type = 'warehouse' AND deleted_at IS NULL
       ORDER BY CASE WHEN UPPER(code) = 'MAIN' THEN 0 ELSE 1 END, code ASC`,
    )
    .all() as Array<{ id: string; code: string; name: string; location_type: LocationType }>;

  const layouts = targetDb
    .prepare("SELECT * FROM warehouse_layouts ORDER BY updated_at DESC")
    .all() as WarehouseLayoutRow[];
  const layoutByWh = new Map(layouts.map((l) => [l.warehouse_id, l]));

  return warehouses.map((wh) => {
    const layout = layoutByWh.get(wh.id) || null;
    return {
      warehouse_id: wh.id,
      code: wh.code,
      name: wh.name,
      has_layout: Boolean(layout),
      grid_cols: layout?.grid_cols ?? 12,
      grid_rows: layout?.grid_rows ?? 8,
      default_rack_levels: layout?.default_rack_levels ?? 4,
    };
  });
}

export function saveWarehouseLayout(
  warehouseId: string,
  input: {
    name?: string;
    grid_cols: number;
    grid_rows: number;
    cell_size_m?: number;
    default_rack_levels?: number;
    cells: WarehouseLayoutCellInput[];
    actor?: ActorInput;
  },
  targetDb: any = db,
) {
  runWarehouseLayoutsMigrations(targetDb);
  const { actorId } = resolveActor(input.actor);

  const gridCols = Math.min(32, Math.max(4, Math.round(Number(input.grid_cols || 12))));
  const gridRows = Math.min(32, Math.max(4, Math.round(Number(input.grid_rows || 8))));
  const cellSizeM = Math.min(8, Math.max(1.2, Number(input.cell_size_m || 2.4)));
  const defaultLevels = Math.min(
    6,
    Math.max(1, Math.round(Number(input.default_rack_levels || 4))),
  );

  return runInTx(targetDb, () => {
    const whRoot = getOrCreateWarehouseRoot(targetDb, warehouseId);
    const whCode = sanitizeCodePart(whRoot.code) || "MAIN";
    const layoutId = `LAYOUT-${whCode}`;
    const layoutName = (input.name || `${whRoot.name} Blueprint`).trim();

    const storageZone = ensureZoneForWarehouse(targetDb, whRoot, "zone");
    const incomingZone = ensureZoneForWarehouse(targetDb, whRoot, "incoming");
    const serviceableZone = ensureNamedZoneLocation(
      targetDb,
      whRoot,
      "SERVICEABLE",
      "Serviceable (Ready for Use)",
    );
    const quarantineZone = ensureZoneForWarehouse(targetDb, whRoot, "quarantine");
    const wipZone = ensureZoneForWarehouse(targetDb, whRoot, "wip");
    const stagingZone = ensureZoneForWarehouse(targetDb, whRoot, "staging");

    const existingCells = targetDb
      .prepare("SELECT * FROM warehouse_layout_cells WHERE layout_id = ?")
      .all(layoutId) as WarehouseLayoutCellRow[];
    const existingCellByCoord = new Map(
      existingCells.map((c) => [`${c.col_x}:${c.row_y}`, c]),
    );

    // Deduplicate incoming cells inside bounds
    const incomingMap = new Map<string, WarehouseLayoutCellInput>();
    for (const rawCell of input.cells || []) {
      const colX = Math.round(Number(rawCell.col_x));
      const rowY = Math.round(Number(rawCell.row_y));
      if (colX < 0 || colX >= gridCols || rowY < 0 || rowY >= gridRows) continue;
      if (rawCell.cell_type === "empty") continue;
      incomingMap.set(`${colX}:${rowY}`, {
        col_x: colX,
        row_y: rowY,
        cell_type: rawCell.cell_type,
        label: rawCell.label?.trim() || null,
        zone_color: sanitizeHexColor(rawCell.zone_color),
        rack_levels: Math.min(
          6,
          Math.max(1, Math.round(Number(rawCell.rack_levels || defaultLevels))),
        ),
        orientation: rawCell.orientation === "EW" ? "EW" : "NS",
      });
    }

    // Track used rack codes to guarantee uniqueness within the warehouse
    const usedRackCodes = new Set<string>();
    const activeRackLocationIds = new Set<string>();

    // Upsert warehouse_layouts header
    targetDb
      .prepare(
        `INSERT INTO warehouse_layouts (
          id, warehouse_id, name, grid_cols, grid_rows, cell_size_m, default_rack_levels,
          updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
        ON CONFLICT(warehouse_id) DO UPDATE SET
          name = excluded.name,
          grid_cols = excluded.grid_cols,
          grid_rows = excluded.grid_rows,
          cell_size_m = excluded.cell_size_m,
          default_rack_levels = excluded.default_rack_levels,
          updated_by = excluded.updated_by,
          updated_at = datetime('now')`,
      )
      .run(layoutId, whRoot.id, layoutName, gridCols, gridRows, cellSizeM, defaultLevels, actorId);

    const resolvedCellsToInsert: Array<{
      id: string;
      col_x: number;
      row_y: number;
      cell_type: LayoutCellType;
      label: string | null;
      zone_color: string | null;
      rack_levels: number;
      orientation: RackOrientation;
      location_id: string | null;
    }> = [];

    for (const [coordKey, cell] of incomingMap.entries()) {
      const prevCell = existingCellByCoord.get(coordKey);
      let linkedLocationId: string | null = null;
      let resolvedLabel = cell.label || null;
      let resolvedColor: string | null = cell.zone_color || null;

      if (cell.cell_type === "pathway" || cell.cell_type === "aisle") {
        linkedLocationId = null;
        resolvedLabel = resolvedLabel || "PATHWAY";
        resolvedColor = resolvedColor || "#16A34A";
      } else if (cell.cell_type === "incoming") {
        linkedLocationId = incomingZone.id;
        resolvedLabel = resolvedLabel || "INCOMING";
        resolvedColor = resolvedColor || "#DC2626";
      } else if (cell.cell_type === "serviceable") {
        linkedLocationId = serviceableZone.id;
        resolvedLabel = resolvedLabel || "SERVICEABLE";
        resolvedColor = resolvedColor || "#2563EB";
      } else if (cell.cell_type === "custom") {
        resolvedLabel = (resolvedLabel || "CUSTOM").slice(0, 40);
        resolvedColor = resolvedColor || "#D97706";
        linkedLocationId = ensureNamedZoneLocation(
          targetDb,
          whRoot,
          `Z-${sanitizeCodePart(resolvedLabel) || "CUSTOM"}`,
          resolvedLabel,
        ).id;
      } else if (cell.cell_type === "gate") {
        resolvedLabel = (resolvedLabel || "GATE-A").slice(0, 40);
        resolvedColor = resolvedColor || "#0891B2";
        linkedLocationId = ensureNamedZoneLocation(
          targetDb,
          whRoot,
          `G-${sanitizeCodePart(resolvedLabel) || "GATE"}`,
          resolvedLabel,
        ).id;
      } else if (cell.cell_type === "quarantine") {
        linkedLocationId = quarantineZone.id;
        resolvedLabel = resolvedLabel || "QUARANTINE";
      } else if (cell.cell_type === "wip") {
        linkedLocationId = wipZone.id;
        resolvedLabel = resolvedLabel || "WIP";
      } else if (cell.cell_type === "staging") {
        linkedLocationId = stagingZone.id;
        resolvedLabel = resolvedLabel || "STAGING";
      } else if (cell.cell_type === "rack") {
        const baseShortLabel =
          sanitizeCodePart(cell.label || "") || buildDefaultRackLabel(cell.col_x, cell.row_y);
        let candidateShort = baseShortLabel;
        let suffixCounter = 2;
        while (usedRackCodes.has(candidateShort)) {
          candidateShort = `${baseShortLabel}-${suffixCounter++}`;
        }
        usedRackCodes.add(candidateShort);
        resolvedLabel = candidateShort;

        const fullRackCode = candidateShort.startsWith(`${whCode}-`)
          ? candidateShort
          : `${whCode}-${candidateShort}`;

        // Locate existing rack node by previous cell location_id or code
        let rackLoc: LocationRow | undefined;
        if (prevCell?.cell_type === "rack" && prevCell.location_id) {
          rackLoc = targetDb
            .prepare("SELECT * FROM locations WHERE id = ? AND deleted_at IS NULL")
            .get(prevCell.location_id) as LocationRow | undefined;
        }
        if (!rackLoc) {
          rackLoc = targetDb
            .prepare("SELECT * FROM locations WHERE UPPER(code) = UPPER(?) LIMIT 1")
            .get(fullRackCode) as LocationRow | undefined;
        }

        if (rackLoc) {
          // Reactivate or update existing rack node
          targetDb
            .prepare(
              `UPDATE locations
               SET deleted_at = NULL, is_active = 1, parent_id = ?, location_type = 'rack',
                   name = ?, capacity_notes = ?, updated_at = datetime('now')
               WHERE id = ?`,
            )
            .run(
              storageZone.id,
              `Rack ${candidateShort} (${cell.rack_levels} Tiers)`,
              `${cell.rack_levels} tiers · ${cell.orientation} · Grid (${cell.col_x + 1},${cell.row_y + 1})`,
              rackLoc.id,
            );
          rackLoc = targetDb
            .prepare("SELECT * FROM locations WHERE id = ?")
            .get(rackLoc.id) as LocationRow;
          outboxService.enqueue(targetDb, "locations", rackLoc.id, "UPDATE", rackLoc, "BOTH");
        } else {
          const newRackId = `LOC-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
          targetDb
            .prepare(
              `INSERT INTO locations (
                id, parent_id, code, name, location_type, is_active, capacity_notes,
                created_at, updated_at, deleted_at
              ) VALUES (?, ?, ?, ?, 'rack', 1, ?, datetime('now'), datetime('now'), NULL)`,
            )
            .run(
              newRackId,
              storageZone.id,
              fullRackCode,
              `Rack ${candidateShort} (${cell.rack_levels} Tiers)`,
              `${cell.rack_levels} tiers · ${cell.orientation} · Grid (${cell.col_x + 1},${cell.row_y + 1})`,
            );
          rackLoc = targetDb
            .prepare("SELECT * FROM locations WHERE id = ?")
            .get(newRackId) as LocationRow;
          outboxService.enqueue(targetDb, "locations", rackLoc.id, "CREATE", rackLoc, "BOTH");
        }

        linkedLocationId = rackLoc.id;
        activeRackLocationIds.add(rackLoc.id);

        // Reconcile level bins L1 .. L{rack_levels}
        const targetLevels = cell.rack_levels || defaultLevels;
        const activeBinCodes = new Set<string>();

        for (let lv = 1; lv <= targetLevels; lv++) {
          const binCode = `${rackLoc.code}-L${lv}`;
          activeBinCodes.add(binCode.toUpperCase());

          const existingBin = targetDb
            .prepare("SELECT * FROM locations WHERE UPPER(code) = UPPER(?) LIMIT 1")
            .get(binCode) as LocationRow | undefined;

          if (existingBin) {
            targetDb
              .prepare(
                `UPDATE locations
                 SET deleted_at = NULL, is_active = 1, parent_id = ?, location_type = 'bin',
                     name = ?, updated_at = datetime('now')
                 WHERE id = ?`,
              )
              .run(rackLoc.id, `${candidateShort} · Level ${lv}`, existingBin.id);
            const updatedBin = targetDb
              .prepare("SELECT * FROM locations WHERE id = ?")
              .get(existingBin.id) as LocationRow;
            outboxService.enqueue(targetDb, "locations", updatedBin.id, "UPDATE", updatedBin, "BOTH");
          } else {
            const binId = `LOC-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
            targetDb
              .prepare(
                `INSERT INTO locations (
                  id, parent_id, code, name, location_type, is_active, capacity_notes,
                  created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, 'bin', 1, ?, datetime('now'), datetime('now'), NULL)`,
              )
              .run(
                binId,
                rackLoc.id,
                binCode,
                `${candidateShort} · Level ${lv}`,
                `Tier ${lv} of ${targetLevels}`,
              );
            const createdBin = targetDb
              .prepare("SELECT * FROM locations WHERE id = ?")
              .get(binId) as LocationRow;
            outboxService.enqueue(targetDb, "locations", binId, "CREATE", createdBin, "BOTH");
          }
        }

        // Soft-delete excess bins if rack_levels shrunk
        const childBins = targetDb
          .prepare(
            "SELECT * FROM locations WHERE parent_id = ? AND location_type = 'bin' AND deleted_at IS NULL",
          )
          .all(rackLoc.id) as LocationRow[];
        for (const childBin of childBins) {
          if (!activeBinCodes.has(childBin.code.toUpperCase())) {
            softDeleteLocationNodeSafe(targetDb, childBin, actorId);
          }
        }
      }

      resolvedCellsToInsert.push({
        id: `CELL-${whCode}-${cell.col_x}-${cell.row_y}`,
        col_x: cell.col_x,
        row_y: cell.row_y,
        cell_type: cell.cell_type,
        label: resolvedLabel,
        zone_color: resolvedColor,
        rack_levels: cell.rack_levels || defaultLevels,
        orientation: cell.orientation || "NS",
        location_id: linkedLocationId,
      });
    }

    // Reconcile racks that were previously mapped in layout_cells and are now removed
    for (const prev of existingCells) {
      if (
        prev.cell_type === "rack" &&
        prev.location_id &&
        !activeRackLocationIds.has(prev.location_id)
      ) {
        const oldRack = targetDb
          .prepare("SELECT * FROM locations WHERE id = ? AND deleted_at IS NULL")
          .get(prev.location_id) as LocationRow | undefined;
        if (oldRack) {
          const oldBins = targetDb
            .prepare("SELECT * FROM locations WHERE parent_id = ? AND deleted_at IS NULL")
            .all(oldRack.id) as LocationRow[];
          for (const b of oldBins) {
            softDeleteLocationNodeSafe(targetDb, b, actorId);
          }
          softDeleteLocationNodeSafe(targetDb, oldRack, actorId);
        }
      }
    }

    // Persist layout cells
    targetDb.prepare("DELETE FROM warehouse_layout_cells WHERE layout_id = ?").run(layoutId);
    const insertCellStmt = targetDb.prepare(
      `INSERT INTO warehouse_layout_cells (
        id, layout_id, col_x, row_y, cell_type, label, zone_color, rack_levels, orientation, location_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const c of resolvedCellsToInsert) {
      insertCellStmt.run(
        c.id,
        layoutId,
        c.col_x,
        c.row_y,
        c.cell_type,
        c.label,
        c.zone_color,
        c.rack_levels,
        c.orientation,
        c.location_id,
      );
    }

    const savedLayout = targetDb
      .prepare("SELECT * FROM warehouse_layouts WHERE id = ?")
      .get(layoutId) as WarehouseLayoutRow;
    const savedCells = targetDb
      .prepare("SELECT * FROM warehouse_layout_cells WHERE layout_id = ? ORDER BY row_y ASC, col_x ASC")
      .all(layoutId) as WarehouseLayoutCellRow[];

    outboxService.enqueue(
      targetDb,
      "warehouse_layouts",
      layoutId,
      "UPSERT",
      {
        ...savedLayout,
        cells: savedCells,
      },
      "BOTH",
    );

    recordAuditSafe(
      targetDb,
      actorId,
      "UPDATE",
      "warehouse_layouts",
      layoutId,
      `Saved ${gridCols}x${gridRows} warehouse blueprint (${savedCells.filter((c) => c.cell_type === "rack").length} racks synced to ERP locations)`,
    );

    return {
      layout: savedLayout,
      cells: savedCells,
      binMetrics: getLocationOccupancyMetrics(targetDb),
      tree: getLocationTree(targetDb),
    };
  });
}

export function getWarehouseLayout(warehouseId: string = "MAIN", targetDb: any = db) {
  runWarehouseLayoutsMigrations(targetDb);
  const whRoot = getOrCreateWarehouseRoot(targetDb, warehouseId);
  const whCode = sanitizeCodePart(whRoot.code) || "MAIN";
  const layoutId = `LAYOUT-${whCode}`;

  const existing = targetDb
    .prepare("SELECT * FROM warehouse_layouts WHERE warehouse_id = ? LIMIT 1")
    .get(whRoot.id) as WarehouseLayoutRow | undefined;

  if (!existing) {
    // Auto-seed clean architectural starter layout & sync its racks/bins to ERP locations
    return saveWarehouseLayout(
      whRoot.id,
      {
        name: `${whRoot.name} Floorplan`,
        grid_cols: 12,
        grid_rows: 8,
        cell_size_m: 2.4,
        default_rack_levels: 4,
        cells: buildStarterCells(),
        actor: "SYSTEM",
      },
      targetDb,
    );
  }

  const cells = targetDb
    .prepare("SELECT * FROM warehouse_layout_cells WHERE layout_id = ? ORDER BY row_y ASC, col_x ASC")
    .all(layoutId) as WarehouseLayoutCellRow[];

  return {
    layout: existing,
    cells,
    binMetrics: getLocationOccupancyMetrics(targetDb),
    tree: getLocationTree(targetDb),
  };
}

export const layoutService = {
  listWarehouseLayouts,
  getWarehouseLayout,
  saveWarehouseLayout,
  getLocationOccupancyMetrics,
};
