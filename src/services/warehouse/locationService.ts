import crypto from "crypto";
import db from "../../db/database.ts";
import { outboxService } from "../outboxService.ts";
import { logAudit } from "../../utils/audit.ts";

export type LocationType =
  | "warehouse"
  | "zone"
  | "rack"
  | "bin"
  | "staging"
  | "quarantine"
  | "wip"
  | "incoming";

export interface ActorIdentity {
  id: string;
  username?: string;
  role?: string;
}

export type ActorInput = string | ActorIdentity | null | undefined;

export class WarehouseDomainError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "WarehouseDomainError";
    this.status = status;
    this.code = code;
  }
}

export function resolveActor(actor: ActorInput): { actorId: string; actorRole: string } {
  if (!actor) {
    return { actorId: "SYSTEM", actorRole: "" };
  }
  if (typeof actor === "string") {
    return { actorId: actor.trim() || "SYSTEM", actorRole: "" };
  }
  return {
    actorId: (actor.username || actor.id || "SYSTEM").trim(),
    actorRole: (actor.role || "").trim().toUpperCase(),
  };
}

export function runInTx<T>(targetDb: any, fn: () => T): T {
  if (targetDb?.inTransaction) {
    return fn();
  }
  if (typeof targetDb?.transaction === "function") {
    return targetDb.transaction(fn)();
  }
  return fn();
}

export function recordAuditSafe(
  targetDb: any,
  userEmail: string,
  action: string,
  resourceType: string,
  resourceId: string,
  details: string,
) {
  if (targetDb === db) {
    logAudit(userEmail, action, resourceType, resourceId, details);
    return;
  }
  try {
    const id = "AUD-" + crypto.randomBytes(5).toString("hex").toUpperCase();
    targetDb
      .prepare(
        `INSERT INTO audit_trail (id, user_email, action, resource_type, resource_id, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userEmail || "SYSTEM",
        action,
        resourceType,
        resourceId,
        details,
        new Date().toISOString(),
      );
  } catch {
    // Minimal test schemas may omit audit_trail; never fail business transaction
  }
}

export interface LocationRow {
  id: string;
  parent_id: string | null;
  code: string;
  name: string;
  location_type: LocationType;
  is_active: number;
  capacity_notes: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface LocationTreeNode extends LocationRow {
  direct_item_count: number;
  direct_qty_total: number;
  bulk_qty: number;
  lot_qty: number;
  serialized_count: number;
  total_item_count: number;
  total_qty: number;
  children: LocationTreeNode[];
}

export interface LocationContentRow {
  entry_id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  item_type: string;
  uom: string;
  unit_price: number;
  tracking_type: "bulk" | "lot" | "serialized";
  qty: number;
  location_id: string;
  location_code: string;
  location_name: string;
  location_type: LocationType;
  serial_or_lot_id: string | null;
  serial_number: string | null;
  asset_code: string | null;
  grn_id: string | null;
  derived_status:
    | "Quarantine"
    | "Reserved"
    | "Available"
    | "Consumed"
    | "Scrapped"
    | "Disposed"
    | "In Transit";
  raw_status: string;
  updated_at: string | null;
}

function getAllActiveLocations(targetDb: any): LocationRow[] {
  return targetDb
    .prepare(
      `SELECT id, parent_id, code, name, location_type, is_active, capacity_notes,
              created_at, updated_at, deleted_at
       FROM locations
       WHERE deleted_at IS NULL
       ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END, code ASC`,
    )
    .all() as LocationRow[];
}

function collectDescendantIds(locations: LocationRow[], rootId: string): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const loc of locations) {
    if (loc.parent_id) {
      const arr = childrenByParent.get(loc.parent_id) || [];
      arr.push(loc.id);
      childrenByParent.set(loc.parent_id, arr);
    }
  }
  const result: string[] = [];
  const queue = [rootId];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    result.push(curr);
    const kids = childrenByParent.get(curr) || [];
    for (const k of kids) {
      if (!visited.has(k)) queue.push(k);
    }
  }
  return result;
}

function buildBreadcrumb(locations: LocationRow[], targetId: string) {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const chain: Array<{ id: string; code: string; name: string; location_type: LocationType }> = [];
  let curr: LocationRow | undefined = byId.get(targetId);
  const visited = new Set<string>();
  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    chain.unshift({
      id: curr.id,
      code: curr.code,
      name: curr.name,
      location_type: curr.location_type,
    });
    curr = curr.parent_id ? byId.get(curr.parent_id) : undefined;
  }
  return chain;
}

/**
 * Returns full hierarchical location tree with direct & recursive stock/asset aggregations.
 */
export function getLocationTree(targetDb: any = db): LocationTreeNode[] {
  const rows = getAllActiveLocations(targetDb);

  const bulkMap = new Map<string, { items: Set<string>; qty: number }>();
  try {
    const bulkRows = targetDb
      .prepare(
        `SELECT ws.warehouse_id AS location_id, ws.item_id, COALESCE(ws.quantity, 0) AS qty
         FROM warehouse_stock ws
         JOIN items i ON i.id = ws.item_id
         WHERE i.deleted_at IS NULL
           AND COALESCE(i.tracking_type, 'bulk') = 'bulk'
           AND COALESCE(ws.quantity, 0) > 0`,
      )
      .all() as Array<{ location_id: string; item_id: string; qty: number }>;

    for (const r of bulkRows) {
      const bucket = bulkMap.get(r.location_id) || { items: new Set<string>(), qty: 0 };
      bucket.items.add(r.item_id);
      bucket.qty += Number(r.qty || 0);
      bulkMap.set(r.location_id, bucket);
    }
  } catch {
    // Ignore if warehouse_stock absent
  }

  const lotMap = new Map<string, { items: Set<string>; qty: number }>();
  try {
    const lotRows = targetDb
      .prepare(
        `SELECT il.location_id, il.item_id, COALESCE(il.current_qty, 0) AS qty
         FROM inventory_labels il
         JOIN items i ON i.id = il.item_id
         WHERE i.deleted_at IS NULL
           AND il.location_id IS NOT NULL
           AND COALESCE(il.current_qty, 0) > 0`,
      )
      .all() as Array<{ location_id: string; item_id: string; qty: number }>;

    for (const r of lotRows) {
      const bucket = lotMap.get(r.location_id) || { items: new Set<string>(), qty: 0 };
      bucket.items.add(r.item_id);
      bucket.qty += Number(r.qty || 0);
      lotMap.set(r.location_id, bucket);
    }
  } catch {
    // Ignore if inventory_labels lacks location_id
  }

  const serialMap = new Map<string, { items: Set<string>; count: number }>();
  try {
    const serialRows = targetDb
      .prepare(
        `SELECT ii.location_id, ii.item_id, COUNT(*) AS cnt
         FROM item_instances ii
         JOIN items i ON i.id = ii.item_id
         WHERE i.deleted_at IS NULL
           AND ii.deleted_at IS NULL
           AND ii.status NOT IN ('consumed', 'scrapped', 'disposed')
         GROUP BY ii.location_id, ii.item_id`,
      )
      .all() as Array<{ location_id: string; item_id: string; cnt: number }>;

    for (const r of serialRows) {
      const bucket = serialMap.get(r.location_id) || { items: new Set<string>(), count: 0 };
      bucket.items.add(r.item_id);
      bucket.count += Number(r.cnt || 0);
      serialMap.set(r.location_id, bucket);
    }
  } catch {
    // Ignore if item_instances absent
  }

  const nodeMap = new Map<string, LocationTreeNode>();
  for (const row of rows) {
    const bulk = bulkMap.get(row.id);
    const lot = lotMap.get(row.id);
    const serial = serialMap.get(row.id);

    const uniqueItems = new Set<string>();
    if (bulk) bulk.items.forEach((id) => uniqueItems.add(id));
    if (lot) lot.items.forEach((id) => uniqueItems.add(id));
    if (serial) serial.items.forEach((id) => uniqueItems.add(id));

    const bulkQty = bulk?.qty || 0;
    const lotQty = lot?.qty || 0;
    const serializedCount = serial?.count || 0;
    const directQty = bulkQty + lotQty + serializedCount;

    nodeMap.set(row.id, {
      ...row,
      direct_item_count: uniqueItems.size,
      direct_qty_total: directQty,
      bulk_qty: bulkQty,
      lot_qty: lotQty,
      serialized_count: serializedCount,
      total_item_count: uniqueItems.size,
      total_qty: directQty,
      children: [],
    });
  }

  const roots: LocationTreeNode[] = [];
  for (const node of nodeMap.values()) {
    if (node.parent_id && nodeMap.has(node.parent_id)) {
      nodeMap.get(node.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const aggregateSubtree = (node: LocationTreeNode): { itemCount: number; totalQty: number } => {
    let itemCount = node.direct_item_count;
    let totalQty = node.direct_qty_total;
    for (const child of node.children) {
      const childTotals = aggregateSubtree(child);
      itemCount += childTotals.itemCount;
      totalQty += childTotals.totalQty;
    }
    node.total_item_count = itemCount;
    node.total_qty = totalQty;
    return { itemCount, totalQty };
  };

  for (const root of roots) {
    aggregateSubtree(root);
  }

  return roots;
}

/**
 * Fetches items, lot labels, and serialized instances residing in a location (and optionally its descendants),
 * with derived read-only operational statuses and pagination.
 */
export function getLocationContents(
  locationId: string,
  filters: {
    search?: string;
    status?: string;
    tracking_type?: string;
    include_descendants?: boolean;
    include_empty?: boolean;
    page?: number;
    limit?: number;
  } = {},
  targetDb: any = db,
) {
  const allLocations = getAllActiveLocations(targetDb);
  const locMap = new Map(allLocations.map((l) => [l.id, l]));
  const currentLocation = locMap.get(locationId);
  if (!currentLocation) {
    throw new WarehouseDomainError(404, "LOCATION_NOT_FOUND", `Location '${locationId}' not found.`);
  }

  const includeDescendants = filters.include_descendants !== false;
  const targetLocationIds = includeDescendants
    ? collectDescendantIds(allLocations, locationId)
    : [locationId];
  const placeholders = targetLocationIds.map(() => "?").join(", ");

  // Preload active reservations per item_id for derived Reserved status
  const reservedItems = new Map<string, number>();
  try {
    const resRows = targetDb
      .prepare(
        `SELECT item_id, SUM(COALESCE(qty, 0)) AS reserved_qty
         FROM inventory_reservations
         WHERE COALESCE(UPPER(status), 'ACTIVE') IN ('ACTIVE', 'RESERVED', 'PARTIAL')
         GROUP BY item_id`,
      )
      .all() as Array<{ item_id: string; reserved_qty: number }>;
    for (const r of resRows) {
      reservedItems.set(r.item_id, Number(r.reserved_qty || 0));
    }
  } catch {
    // inventory_reservations may be absent in minimal tests
  }

  const combined: LocationContentRow[] = [];

  // 1. Bulk rows from warehouse_stock
  try {
    const bulkQuery = `
      SELECT
        ws.warehouse_id AS location_id,
        ws.item_id,
        COALESCE(ws.quantity, 0) AS qty,
        ws.updated_at,
        i.item_code,
        i.name AS item_name,
        COALESCE(i.type, 'RAW') AS item_type,
        COALESCE(i.uom, 'PCS') AS uom,
        COALESCE(i.unit_price, 0) AS unit_price,
        COALESCE(i.tracking_type, 'bulk') AS tracking_type,
        COALESCE(inv.free_stock, 0) AS free_stock
      FROM warehouse_stock ws
      JOIN items i ON i.id = ws.item_id
      LEFT JOIN inventory inv ON inv.item_id = i.id
      WHERE ws.warehouse_id IN (${placeholders})
        AND i.deleted_at IS NULL
        AND COALESCE(i.tracking_type, 'bulk') = 'bulk'
        ${filters.include_empty ? "" : "AND COALESCE(ws.quantity, 0) > 0"}
    `;
    const bulkRows = targetDb.prepare(bulkQuery).all(...targetLocationIds) as any[];
    for (const r of bulkRows) {
      const loc = locMap.get(r.location_id) || currentLocation;
      const hasReservation = (reservedItems.get(r.item_id) || 0) > 0 && Number(r.free_stock || 0) <= 0;
      const derivedStatus: LocationContentRow["derived_status"] =
        loc.location_type === "quarantine"
          ? "Quarantine"
          : hasReservation
            ? "Reserved"
            : Number(r.qty || 0) > 0
              ? "Available"
              : "Consumed";

      combined.push({
        entry_id: `BULK:${r.location_id}:${r.item_id}`,
        item_id: r.item_id,
        item_code: r.item_code,
        item_name: r.item_name,
        item_type: r.item_type,
        uom: r.uom,
        unit_price: Number(r.unit_price || 0),
        tracking_type: "bulk",
        qty: Number(r.qty || 0),
        location_id: loc.id,
        location_code: loc.code,
        location_name: loc.name,
        location_type: loc.location_type,
        serial_or_lot_id: null,
        serial_number: null,
        asset_code: null,
        grn_id: null,
        derived_status: derivedStatus,
        raw_status: derivedStatus.toLowerCase(),
        updated_at: r.updated_at || null,
      });
    }
  } catch {
    // Ignore if warehouse_stock absent
  }

  // 2. Lot rows from inventory_labels
  try {
    const lotQuery = `
      SELECT
        il.id AS label_id,
        il.location_id,
        il.item_id,
        il.grn_id,
        COALESCE(il.current_qty, 0) AS qty,
        il.created_at AS updated_at,
        i.item_code,
        i.name AS item_name,
        COALESCE(i.type, 'RAW') AS item_type,
        COALESCE(i.uom, 'PCS') AS uom,
        COALESCE(i.unit_price, 0) AS unit_price,
        g.qc_status,
        COALESCE(g.iqc_verified, 1) AS iqc_verified
      FROM inventory_labels il
      JOIN items i ON i.id = il.item_id
      LEFT JOIN grns g ON g.id = il.grn_id
      WHERE il.location_id IN (${placeholders})
        AND i.deleted_at IS NULL
        ${filters.include_empty ? "" : "AND COALESCE(il.current_qty, 0) > 0"}
    `;
    const lotRows = targetDb.prepare(lotQuery).all(...targetLocationIds) as any[];
    for (const r of lotRows) {
      const loc = locMap.get(r.location_id) || currentLocation;
      const isQuarantine =
        loc.location_type === "quarantine" ||
        (r.grn_id && Number(r.iqc_verified ?? 1) === 0);
      const derivedStatus: LocationContentRow["derived_status"] = isQuarantine
        ? "Quarantine"
        : Number(r.qty || 0) > 0
          ? "Available"
          : "Consumed";

      combined.push({
        entry_id: `LOT:${r.label_id}`,
        item_id: r.item_id,
        item_code: r.item_code,
        item_name: r.item_name,
        item_type: r.item_type,
        uom: r.uom,
        unit_price: Number(r.unit_price || 0),
        tracking_type: "lot",
        qty: Number(r.qty || 0),
        location_id: loc.id,
        location_code: loc.code,
        location_name: loc.name,
        location_type: loc.location_type,
        serial_or_lot_id: r.label_id,
        serial_number: null,
        asset_code: null,
        grn_id: r.grn_id || null,
        derived_status: derivedStatus,
        raw_status: derivedStatus.toLowerCase(),
        updated_at: r.updated_at || null,
      });
    }
  } catch {
    // Ignore if inventory_labels lacks location_id
  }

  // 3. Serialized asset units from item_instances
  try {
    const instQuery = `
      SELECT
        ii.id AS instance_id,
        ii.item_id,
        ii.serial_number,
        ii.asset_code,
        ii.location_id,
        ii.status,
        ii.reference_no,
        ii.acquired_at,
        ii.disposed_at,
        i.item_code,
        i.name AS item_name,
        COALESCE(i.type, 'MACHINE') AS item_type,
        COALESCE(i.uom, 'UNIT') AS uom,
        COALESCE(i.unit_price, 0) AS unit_price
      FROM item_instances ii
      JOIN items i ON i.id = ii.item_id
      WHERE ii.location_id IN (${placeholders})
        AND ii.deleted_at IS NULL
        AND i.deleted_at IS NULL
    `;
    const instRows = targetDb.prepare(instQuery).all(...targetLocationIds) as any[];
    for (const r of instRows) {
      const loc = locMap.get(r.location_id) || currentLocation;
      const rawStatus = String(r.status || "available").toLowerCase();
      let derivedStatus: LocationContentRow["derived_status"] = "Available";
      if (rawStatus === "quarantine" || (loc.location_type === "quarantine" && rawStatus === "available")) {
        derivedStatus = "Quarantine";
      } else if (rawStatus === "reserved") {
        derivedStatus = "Reserved";
      } else if (rawStatus === "consumed") {
        derivedStatus = "Consumed";
      } else if (rawStatus === "scrapped") {
        derivedStatus = "Scrapped";
      } else if (rawStatus === "disposed") {
        derivedStatus = "Disposed";
      } else if (rawStatus === "in_transit") {
        derivedStatus = "In Transit";
      }

      if (!filters.include_empty && ["consumed", "scrapped", "disposed"].includes(rawStatus) && filters.status?.toLowerCase() !== rawStatus) {
        continue;
      }

      combined.push({
        entry_id: `AST:${r.instance_id}`,
        item_id: r.item_id,
        item_code: r.item_code,
        item_name: r.item_name,
        item_type: r.item_type,
        uom: r.uom,
        unit_price: Number(r.unit_price || 0),
        tracking_type: "serialized",
        qty: ["consumed", "scrapped", "disposed"].includes(rawStatus) ? 0 : 1,
        location_id: loc.id,
        location_code: loc.code,
        location_name: loc.name,
        location_type: loc.location_type,
        serial_or_lot_id: r.instance_id,
        serial_number: r.serial_number,
        asset_code: r.asset_code || null,
        grn_id: null,
        derived_status: derivedStatus,
        raw_status: rawStatus,
        updated_at: r.disposed_at || r.acquired_at || null,
      });
    }
  } catch {
    // Ignore if item_instances absent
  }

  // Filtering
  const searchTerm = (filters.search || "").trim().toLowerCase();
  const statusFilter = (filters.status || "").trim().toLowerCase();
  const trackingFilter = (filters.tracking_type || "").trim().toLowerCase();

  const filtered = combined.filter((row) => {
    if (trackingFilter && trackingFilter !== "all" && row.tracking_type !== trackingFilter) {
      return false;
    }
    if (statusFilter && statusFilter !== "all") {
      const normalizedDerived = row.derived_status.toLowerCase();
      if (normalizedDerived !== statusFilter && row.raw_status !== statusFilter) {
        return false;
      }
    }
    if (searchTerm) {
      const haystack = [
        row.item_code,
        row.item_name,
        row.serial_number || "",
        row.asset_code || "",
        row.serial_or_lot_id || "",
        row.location_code,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(searchTerm)) {
        return false;
      }
    }
    return true;
  });

  filtered.sort((a, b) => a.item_code.localeCompare(b.item_code));

  const page = Math.max(1, Number(filters.page || 1));
  const limit = Math.min(200, Math.max(1, Number(filters.limit || 50)));
  const offset = (page - 1) * limit;
  const pagedItems = filtered.slice(offset, offset + limit);

  return {
    location: currentLocation,
    breadcrumbs: buildBreadcrumb(allLocations, locationId),
    items: pagedItems,
    total: filtered.length,
    page,
    limit,
  };
}

/**
 * Fetches chronological stock_movements ledger for a single item, including location breadcrumbs.
 */
export function getItemMovementHistory(
  itemId: string,
  options: { location_id?: string; limit?: number } = {},
  targetDb: any = db,
) {
  const item = targetDb
    .prepare(
      `SELECT i.id, i.item_code, i.name, i.type, i.uom, COALESCE(i.tracking_type, 'bulk') AS tracking_type,
              COALESCE(i.unit_price, 0) AS unit_price,
              COALESCE(inv.free_stock, 0) AS free_stock,
              COALESCE(inv.allocated_stock, 0) AS allocated_stock
       FROM items i
       LEFT JOIN inventory inv ON inv.item_id = i.id
       WHERE i.id = ? AND i.deleted_at IS NULL`,
    )
    .get(itemId);

  if (!item) {
    throw new WarehouseDomainError(404, "ITEM_NOT_FOUND", `Item '${itemId}' not found.`);
  }

  const limit = Math.min(200, Math.max(1, Number(options.limit || 50)));
  const params: any[] = [itemId];
  let locationClause = "";
  if (options.location_id) {
    locationClause = " AND (sm.from_location_id = ? OR sm.to_location_id = ?)";
    params.push(options.location_id, options.location_id);
  }
  params.push(limit);

  const movements = targetDb
    .prepare(
      `SELECT
         sm.id,
         sm.item_id,
         sm.project_id,
         sm.type,
         sm.qty,
         sm.reference_id,
         sm.recorded_by,
         sm.created_at,
         sm.from_location_id,
         sm.to_location_id,
         sm.reason_code,
         fl.code AS from_location_code,
         fl.name AS from_location_name,
         tl.code AS to_location_code,
         tl.name AS to_location_name
       FROM stock_movements sm
       LEFT JOIN locations fl ON fl.id = sm.from_location_id
       LEFT JOIN locations tl ON tl.id = sm.to_location_id
       WHERE sm.item_id = ? ${locationClause}
       ORDER BY sm.created_at DESC, sm.rowid DESC
       LIMIT ?`,
    )
    .all(...params);

  let instances: any[] = [];
  try {
    instances = targetDb
      .prepare(
        `SELECT ii.*, l.code AS location_code, l.name AS location_name
         FROM item_instances ii
         LEFT JOIN locations l ON l.id = ii.location_id
         WHERE ii.item_id = ? AND ii.deleted_at IS NULL
         ORDER BY ii.acquired_at DESC`,
      )
      .all(itemId);
  } catch {
    instances = [];
  }

  return { item, movements, instances };
}

/**
 * Creates a new hierarchical location node (`LOC-*`).
 */
export function createLocation(
  input: {
    parent_id?: string | null;
    code: string;
    name: string;
    location_type: LocationType;
    capacity_notes?: string | null;
    actor?: ActorInput;
  },
  targetDb: any = db,
): LocationRow {
  const { actorId } = resolveActor(input.actor);
  const normalizedCode = String(input.code || "").trim().toUpperCase();
  const normalizedName = String(input.name || "").trim();
  const parentId = input.parent_id ? String(input.parent_id).trim() : null;

  if (!normalizedCode || !normalizedName) {
    throw new WarehouseDomainError(400, "INVALID_LOCATION_INPUT", "Location code and name are required.");
  }

  const dup = targetDb
    .prepare("SELECT id, deleted_at FROM locations WHERE UPPER(code) = UPPER(?)")
    .get(normalizedCode) as { id: string; deleted_at: string | null } | undefined;

  if (dup) {
    throw new WarehouseDomainError(
      409,
      "LOCATION_CODE_EXISTS",
      `Location code '${normalizedCode}' already exists.`,
    );
  }

  if (parentId !== null) {
    const parentRow = targetDb
      .prepare("SELECT id, deleted_at FROM locations WHERE id = ? AND deleted_at IS NULL")
      .get(parentId);
    if (!parentRow) {
      throw new WarehouseDomainError(
        404,
        "PARENT_LOCATION_NOT_FOUND",
        `Parent location '${parentId}' not found or deleted.`,
      );
    }
  }

  const id = `LOC-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

  return runInTx(targetDb, () => {
    targetDb
      .prepare(
        `INSERT INTO locations (
          id, parent_id, code, name, location_type, is_active, capacity_notes,
          created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, 1, ?, datetime('now'), datetime('now'), NULL)`,
      )
      .run(id, parentId, normalizedCode, normalizedName, input.location_type, input.capacity_notes || null);

    const created = targetDb.prepare("SELECT * FROM locations WHERE id = ?").get(id) as LocationRow;
    outboxService.enqueue(targetDb, "locations", id, "CREATE", created, "BOTH");
    recordAuditSafe(
      targetDb,
      actorId,
      "CREATE",
      "locations",
      id,
      `Created location [${created.code}] ${created.name} (${created.location_type})`,
    );
    return created;
  });
}

/**
 * Updates an existing location node while strictly guarding against circular hierarchy links.
 */
export function updateLocation(
  id: string,
  input: {
    name?: string;
    parent_id?: string | null;
    is_active?: boolean | number;
    capacity_notes?: string | null;
    location_type?: LocationType;
    actor?: ActorInput;
  },
  targetDb: any = db,
): LocationRow {
  const { actorId } = resolveActor(input.actor);
  const existing = targetDb
    .prepare("SELECT * FROM locations WHERE id = ? AND deleted_at IS NULL")
    .get(id) as LocationRow | undefined;

  if (!existing) {
    throw new WarehouseDomainError(404, "LOCATION_NOT_FOUND", `Location '${id}' not found.`);
  }

  let nextParentId = existing.parent_id;
  if (input.parent_id !== undefined) {
    nextParentId = input.parent_id ? String(input.parent_id).trim() : null;

    if (nextParentId === id) {
      throw new WarehouseDomainError(
        400,
        "CIRCULAR_LOCATION_REFERENCE",
        "Location cannot be assigned as its own parent.",
      );
    }

    if (nextParentId !== null) {
      const targetParent = targetDb
        .prepare("SELECT id FROM locations WHERE id = ? AND deleted_at IS NULL")
        .get(nextParentId);
      if (!targetParent) {
        throw new WarehouseDomainError(
          404,
          "PARENT_LOCATION_NOT_FOUND",
          `Parent location '${nextParentId}' not found.`,
        );
      }

      // Cycle detection upward to root
      let curr: string | null = nextParentId;
      const visited = new Set<string>();
      while (curr !== null) {
        if (curr === id) {
          throw new WarehouseDomainError(
            400,
            "CIRCULAR_LOCATION_REFERENCE",
            "Cannot move a location inside one of its own descendants.",
          );
        }
        if (visited.has(curr)) break;
        visited.add(curr);
        const ancestor = targetDb
          .prepare("SELECT parent_id FROM locations WHERE id = ? AND deleted_at IS NULL")
          .get(curr) as { parent_id: string | null } | undefined;
        curr = ancestor?.parent_id ?? null;
      }
    }
  }

  const nextName = input.name !== undefined ? String(input.name).trim() || existing.name : existing.name;
  const nextActive =
    input.is_active !== undefined ? (input.is_active ? 1 : 0) : existing.is_active;
  const nextNotes =
    input.capacity_notes !== undefined ? input.capacity_notes : existing.capacity_notes;
  const nextType = input.location_type || existing.location_type;

  return runInTx(targetDb, () => {
    targetDb
      .prepare(
        `UPDATE locations
         SET name = ?, parent_id = ?, is_active = ?, capacity_notes = ?, location_type = ?,
             updated_at = datetime('now')
         WHERE id = ?`,
      )
      .run(nextName, nextParentId, nextActive, nextNotes, nextType, id);

    const updated = targetDb.prepare("SELECT * FROM locations WHERE id = ?").get(id) as LocationRow;
    outboxService.enqueue(targetDb, "locations", id, "UPDATE", updated, "BOTH");
    recordAuditSafe(
      targetDb,
      actorId,
      "UPDATE",
      "locations",
      id,
      `Updated location [${updated.code}] ${updated.name}`,
    );
    return updated;
  });
}

/**
 * Soft-deletes an empty location node (`deleted_at = datetime('now')`).
 * Rejects with `409 LOCATION_NOT_EMPTY` if children, bulk stock, lot labels, or active instances exist.
 */
export function softDeleteLocation(
  id: string,
  actor?: ActorInput,
  targetDb: any = db,
): LocationRow {
  const { actorId } = resolveActor(actor);
  const existing = targetDb
    .prepare("SELECT * FROM locations WHERE id = ? AND deleted_at IS NULL")
    .get(id) as LocationRow | undefined;

  if (!existing) {
    throw new WarehouseDomainError(404, "LOCATION_NOT_FOUND", `Location '${id}' not found.`);
  }

  const hasChild = targetDb
    .prepare("SELECT 1 FROM locations WHERE parent_id = ? AND deleted_at IS NULL LIMIT 1")
    .get(id);
  if (hasChild) {
    throw new WarehouseDomainError(
      409,
      "LOCATION_NOT_EMPTY",
      "Cannot delete location: active child folders still exist.",
    );
  }

  try {
    const hasBulk = targetDb
      .prepare("SELECT 1 FROM warehouse_stock WHERE warehouse_id = ? AND quantity > 0 LIMIT 1")
      .get(id);
    if (hasBulk) {
      throw new WarehouseDomainError(
        409,
        "LOCATION_NOT_EMPTY",
        "Cannot delete location: bulk stock balance is greater than zero.",
      );
    }
  } catch (err) {
    if (err instanceof WarehouseDomainError) throw err;
  }

  try {
    const hasLot = targetDb
      .prepare("SELECT 1 FROM inventory_labels WHERE location_id = ? AND current_qty > 0 LIMIT 1")
      .get(id);
    if (hasLot) {
      throw new WarehouseDomainError(
        409,
        "LOCATION_NOT_EMPTY",
        "Cannot delete location: active lot labels remain in this location.",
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
      .get(id);
    if (hasInstance) {
      throw new WarehouseDomainError(
        409,
        "LOCATION_NOT_EMPTY",
        "Cannot delete location: active serialized items remain in this location.",
      );
    }
  } catch (err) {
    if (err instanceof WarehouseDomainError) throw err;
  }

  return runInTx(targetDb, () => {
    targetDb
      .prepare(
        `UPDATE locations
         SET deleted_at = datetime('now'), is_active = 0, updated_at = datetime('now')
         WHERE id = ?`,
      )
      .run(id);

    const deleted = targetDb.prepare("SELECT * FROM locations WHERE id = ?").get(id) as LocationRow;
    outboxService.enqueue(targetDb, "locations", id, "UPDATE", deleted, "BOTH");
    recordAuditSafe(
      targetDb,
      actorId,
      "DELETE",
      "locations",
      id,
      `Soft-deleted empty location [${deleted.code}] ${deleted.name}`,
    );
    return deleted;
  });
}

export const locationService = {
  getLocationTree,
  getLocationContents,
  getItemMovementHistory,
  createLocation,
  updateLocation,
  softDeleteLocation,
};
