import db from "../db/database.ts";
import { outboxService } from "../services/outboxService.ts";
import { cacheService } from "../services/cacheService.ts";
import { postJournalEntry, assertAccountingPeriodOpen } from "../utils/accountingBridge.ts";
import { assertGrnEligibleForPutaway } from "../services/isa95GateService.ts";
import {
  WarehouseDomainError,
  resolveActor,
  runInTx,
  recordAuditSafe,
  type ActorInput,
} from "../services/warehouse/locationService.ts";
import {
  getNextCategorySequence,
  generateSmartSku,
} from "../utils/autoCoding.ts";
import crypto from "crypto";

export interface StockAdjustmentDto {
  item_id: string;
  warehouse_id?: string;
  adjustment_type: "INCREASE" | "DECREASE" | "SET";
  quantity: number;
  reason: string;
  cost_per_unit?: number;
}

export interface StockTransferDto {
  item_id: string;
  source_warehouse_id?: string;
  target_warehouse_id?: string;
  quantity?: number;
  notes?: string;
  from_location_id?: string;
  to_location_id?: string;
  qty?: number;
  serial_or_lot_id?: string | null;
  reference_no?: string;
  reason_code?: string | null;
  grn_id?: string | null;
  actor?: ActorInput;
}

export interface StockDisposeDto {
  item_id: string;
  location_id: string;
  qty: number;
  instance_id?: string | null;
  movement_type: "SCRAP" | "DISPOSE";
  reason_code: string;
  reference_no: string;
  actor?: ActorInput;
}

export interface RegisterItemInstanceDto {
  item_id: string;
  serial_number: string;
  asset_code?: string | null;
  location_id?: string;
  status?: "available" | "reserved" | "quarantine" | "in_transit" | "consumed" | "scrapped" | "disposed";
  reference_no?: string | null;
  opt_in_serialized?: boolean;
}

const QUARANTINE_RELEASE_ROLES = new Set([
  "QA_QC",
  "FC",
  "ADMIN",
  "SUPERADMIN",
  "SUPER_ADMIN",
  "BOD",
  "DIRECTOR",
  "GOD_MODE",
]);

export class InventoryRepository {
  /**
   * Get list of items with cached master data support
   */
  getItems(filter: { search?: string; type?: string; limit?: number }) {
    // If no specific search filter is provided, use cache
    const isGenericQuery = !filter.search && (!filter.type || filter.type === "ALL");
    const cacheKey = `items:generic_list_${filter.limit || 500}`;

    if (isGenericQuery) {
      const cached = cacheService.get<any[]>(cacheKey);
      if (cached) return cached;
    }

    let query = `
      SELECT
        i.id,
        i.item_code,
        i.name,
        i.dimension,
        i.spec,
        i.type,
        i.uom,
        i.unit_price,
        i.lead_time_days,
        COALESCE(i.tracking_type, 'bulk') as tracking_type,
        COALESCE(inv.free_stock, 0) as free_stock,
        COALESCE(inv.allocated_stock, 0) as allocated_stock,
        COALESCE(inv.physical_qty, COALESCE(inv.free_stock, 0) + COALESCE(inv.allocated_stock, 0)) as physical_qty,
        COALESCE(inv.available_qty, COALESCE(inv.free_stock, 0)) as available_qty,
        (COALESCE(inv.free_stock, 0) + COALESCE(inv.allocated_stock, 0)) as total_stock
      FROM items i
      LEFT JOIN inventory inv ON i.id = inv.item_id
      WHERE i.deleted_at IS NULL
    `;

    const params: any[] = [];

    if (filter.type && filter.type !== "ALL") {
      query += " AND i.type = ?";
      params.push(filter.type);
    }

    if (filter.search && filter.search.trim()) {
      const s = `%${filter.search.trim()}%`;
      query += " AND (i.item_code LIKE ? OR i.name LIKE ?)";
      params.push(s, s);
    }

    query += ` ORDER BY i.name ASC LIMIT ${Math.min(filter.limit || 500, 1000)}`;

    const items = db.prepare(query).all(...params) as any[];

    if (isGenericQuery) {
      cacheService.set(cacheKey, items, 180, "items");
    }

    return items;
  }

  /**
   * Insert new Inventory Item with Transactional Outbox and Cache Invalidation
   */
  createItem(item: {
    item_code?: string;
    name: string;
    type?: string;
    uom?: string;
    dimension?: string | null;
    spec?: string | null;
    unit_price?: number;
    lead_time_days?: number;
    initial_stock?: number;
    tracking_type?: "bulk" | "lot" | "serialized";
    warehouse_id?: string;
  }) {
    const rawType = (item.type || "RAW").toUpperCase();
    const allActiveItems = db
      .prepare("SELECT item_code, type, item_type, category FROM items WHERE deleted_at IS NULL")
      .all() as any[];

    let seq = getNextCategorySequence(rawType, allActiveItems);
    let finalCode = generateSmartSku(rawType, item.name, seq);

    while (
      db.prepare("SELECT id FROM items WHERE item_code = ? COLLATE NOCASE").get(finalCode)
    ) {
      seq++;
      finalCode = generateSmartSku(rawType, item.name, seq);
    }

    const id = "ITM-" + crypto.randomBytes(4).toString("hex").toUpperCase();
    const nowIso = new Date().toISOString();
    const trackingType = item.tracking_type || "bulk";
    const initialLocationId = item.warehouse_id || "MAIN";

    const result = db.transaction(() => {
      // 1. Insert Item
      db.prepare(`
        INSERT INTO items (
          id, item_code, name, dimension, spec, type, uom, unit_price, lead_time_days, tracking_type
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        finalCode,
        item.name,
        item.dimension || null,
        item.spec || null,
        item.type || "RAW",
        item.uom || "PCS",
        item.unit_price || 0,
        item.lead_time_days || 0,
        trackingType
      );

      // 2. Insert Inventory baseline & initial warehouse_stock if provided
      const initialStock = Math.max(0, item.initial_stock || 0);
      db.prepare(`
        INSERT INTO inventory (item_id, free_stock, allocated_stock, physical_qty, available_qty)
        VALUES (?, ?, 0, ?, ?)
      `).run(id, initialStock, initialStock, initialStock);

      if (initialStock > 0 && trackingType === "bulk") {
        db.prepare(`
          INSERT INTO warehouse_stock (warehouse_id, item_id, quantity, updated_at)
          VALUES (?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(warehouse_id, item_id) DO UPDATE SET
            quantity = excluded.quantity,
            updated_at = CURRENT_TIMESTAMP
        `).run(initialLocationId, id, initialStock);
      }

      // 3. Outbox Event
      outboxService.enqueue(
        db,
        "INVENTORY_ITEMS",
        id,
        "CREATE",
        {
          id,
          item_code: finalCode,
          name: item.name,
          type: item.type || "RAW",
          tracking_type: trackingType,
          uom: item.uom || "PCS",
          unit_price: item.unit_price || 0,
          created_at: nowIso,
        },
        "BOTH"
      );

      return { id, item_code: finalCode, name: item.name, tracking_type: trackingType };
    })();

    // Invalidate Items Cache
    cacheService.invalidateNamespace("items");

    return result;
  }

  /**
   * Atomic stock adjustment with ledger recording and outbox event
   */
  adjustStock(dto: StockAdjustmentDto, userEmail: string, targetDb: any = db) {
    const item = targetDb
      .prepare("SELECT id, name, item_code, type, unit_price FROM items WHERE id = ?")
      .get(dto.item_id) as any;
    if (!item) {
      throw new Error("Item tidak ditemukan.");
    }

    const nowIso = new Date().toISOString();
    const ledgerId = "STK-" + Date.now() + "-" + crypto.randomBytes(3).toString("hex").toUpperCase();
    const locationId = dto.warehouse_id || "MAIN";

    const result = runInTx(targetDb, () => {
      const currentInv = (targetDb
        .prepare("SELECT free_stock, allocated_stock FROM inventory WHERE item_id = ?")
        .get(dto.item_id) as any) || {
        free_stock: 0,
        allocated_stock: 0,
      };

      let newFreeStock = Number(currentInv.free_stock || 0);
      let qtyDelta = 0;

      if (dto.adjustment_type === "INCREASE") {
        qtyDelta = dto.quantity;
        newFreeStock += dto.quantity;
      } else if (dto.adjustment_type === "DECREASE") {
        if (currentInv.free_stock < dto.quantity) {
          throw new Error(`Insufficient stock for deduction. Available stock: ${currentInv.free_stock}`);
        }
        qtyDelta = -dto.quantity;
        newFreeStock -= dto.quantity;
      } else if (dto.adjustment_type === "SET") {
        qtyDelta = dto.quantity - Number(currentInv.free_stock || 0);
        newFreeStock = dto.quantity;
      }

      // 1. Update inventory
      targetDb.prepare(`
        INSERT INTO inventory (item_id, free_stock, allocated_stock, physical_qty, available_qty)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(item_id) DO UPDATE SET
          free_stock = ?,
          physical_qty = ?,
          available_qty = ?
      `).run(
        dto.item_id,
        newFreeStock,
        currentInv.allocated_stock,
        newFreeStock + Number(currentInv.allocated_stock || 0),
        newFreeStock,
        newFreeStock,
        newFreeStock + Number(currentInv.allocated_stock || 0),
        newFreeStock
      );

      // 1b. Synchronize items.stock_quantity if column exists
      try {
        targetDb
          .prepare("UPDATE items SET stock_quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(newFreeStock, dto.item_id);
      } catch (_) {}

      // 1c. Synchronize warehouse_stock at target location
      try {
        const wsRow = targetDb
          .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = ? AND item_id = ?")
          .get(locationId, dto.item_id) as { quantity?: number } | undefined;
        const currentLocQty = Number(wsRow?.quantity ?? currentInv.free_stock ?? 0);
        const nextLocQty =
          dto.adjustment_type === "SET"
            ? Math.max(0, newFreeStock)
            : Math.max(0, currentLocQty + qtyDelta);

        targetDb
          .prepare(
            `INSERT INTO warehouse_stock (warehouse_id, item_id, quantity, updated_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(warehouse_id, item_id) DO UPDATE SET
               quantity = excluded.quantity,
               updated_at = CURRENT_TIMESTAMP`,
          )
          .run(locationId, dto.item_id, nextLocQty);
      } catch (_) {}

      // 2. Always insert into stock_movements (canonical movement table) with location metadata
      const fromLocId = qtyDelta < 0 ? locationId : null;
      const toLocId = qtyDelta >= 0 ? locationId : null;
      try {
        targetDb.prepare(`
          INSERT INTO stock_movements (
            id, item_id, type, qty, reference_id, recorded_by, created_at,
            from_location_id, to_location_id, reason_code
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          ledgerId,
          dto.item_id,
          "ADJUSTMENT",
          qtyDelta,
          dto.reason || "ADJUST",
          userEmail || "SYSTEM",
          nowIso,
          fromLocId,
          toLocId,
          "ADJUSTMENT"
        );
      } catch (e2) {
        targetDb.prepare(`
          INSERT INTO stock_movements (
            id, item_id, type, qty, reference_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          ledgerId,
          dto.item_id,
          "ADJUSTMENT",
          qtyDelta,
          dto.reason || "ADJUST",
          nowIso
        );
      }

      // Also insert into stock_ledger if present
      try {
        targetDb.prepare(`
          INSERT INTO stock_ledger (
            id, item_id, warehouse_id, movement_type, qty, unit_cost, notes, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          ledgerId,
          dto.item_id,
          locationId,
          "ADJUSTMENT_" + dto.adjustment_type,
          qtyDelta,
          dto.cost_per_unit || item.unit_price || 0,
          dto.reason,
          userEmail,
          nowIso
        );
      } catch (_) {}

      // 2b. Post Accounting Journal Entry for stock adjustment value
      const unitCost = Number(dto.cost_per_unit || item.unit_price || 0);
      const adjVal = Math.round(Math.abs(qtyDelta) * unitCost);
      if (qtyDelta !== 0 && adjVal > 0) {
        const invAccount = item.type === "FINISHED" ? "1103" : "1104";
        const invAccountName =
          item.type === "FINISHED"
            ? "Finished Goods Inventory (Persediaan Barang Jadi)"
            : "Raw Materials Inventory (Persediaan Bahan Baku)";
        try {
          postJournalEntry(targetDb, {
            reference_type: "MANUAL_ADJUSTMENT",
            reference_id: ledgerId,
            reference_number: ledgerId,
            description: `Stock Adjustment (${qtyDelta > 0 ? "+" : ""}${qtyDelta}) ${item.name} - ${dto.reason}`,
            created_by: userEmail || "WAREHOUSE",
            lines: qtyDelta > 0
              ? [
                  { account_code: invAccount, account_name: invAccountName, debit: adjVal, credit: 0, memo: `Stock increase ${item.item_code}` },
                  { account_code: "5101", account_name: "Cost of Goods Sold - Direct Materials (HPP Bahan Baku)", debit: 0, credit: adjVal, memo: `Inventory opname gain adjustment` },
                ]
              : [
                  { account_code: "5101", account_name: "Cost of Goods Sold - Direct Materials (HPP Bahan Baku)", debit: adjVal, credit: 0, memo: `Inventory shrinkage / adjustment loss` },
                  { account_code: invAccount, account_name: invAccountName, debit: 0, credit: adjVal, memo: `Stock decrease ${item.item_code}` },
                ],
          });
        } catch (jeErr) {
          console.warn("Could not post stock adjustment journal:", jeErr);
        }
      }

      // 3. Outbox Event
      outboxService.enqueue(
        targetDb,
        "INVENTORY_STOCK",
        dto.item_id,
        "UPDATE",
        {
          item_id: dto.item_id,
          free_stock: newFreeStock,
          allocated_stock: currentInv.allocated_stock,
          delta: qtyDelta,
          location_id: locationId,
          reason: dto.reason,
          updated_by: userEmail,
          updated_at: nowIso,
        },
        "BOTH"
      );

      return {
        item_id: dto.item_id,
        item_name: item.name,
        previous_stock: currentInv.free_stock,
        new_stock: newFreeStock,
        delta: qtyDelta,
      };
    });

    // Invalidate items cache
    cacheService.invalidateNamespace("items");

    return result;
  }

  /**
   * Atomic location-aware stock & serialized asset transfer with ISA-95/Quarantine gates,
   * ledger recording (`TRANSFER`), transactional outbox, cache invalidation, and audit logging.
   */
  transferStock(
    dto: StockTransferDto,
    actorOrEmail: ActorInput,
    targetDb: any = db,
  ) {
    const fromLocationId = (dto.from_location_id ?? dto.source_warehouse_id ?? "").trim();
    const toLocationId = (dto.to_location_id ?? dto.target_warehouse_id ?? "").trim();
    const rawQty = Number(dto.qty ?? dto.quantity ?? 0);
    const referenceNo = (dto.reference_no || dto.notes || `${fromLocationId}->${toLocationId}`).trim();
    const reasonCode = dto.reason_code ? String(dto.reason_code).trim() : null;
    const { actorId, actorRole } = resolveActor(dto.actor ?? actorOrEmail);

    if (!fromLocationId || !toLocationId) {
      throw new WarehouseDomainError(
        400,
        "LOCATION_REQUIRED",
        "Source and destination location IDs are required.",
      );
    }

    if (fromLocationId === toLocationId) {
      throw new WarehouseDomainError(
        400,
        "SAME_LOCATION",
        "Target location cannot be the same as source location.",
      );
    }

    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      throw new WarehouseDomainError(400, "INVALID_QTY", "Transfer quantity must be greater than 0.");
    }

    const item = targetDb
      .prepare(
        `SELECT id, name, item_code, type, COALESCE(tracking_type, 'bulk') AS tracking_type
         FROM items
         WHERE id = ? AND deleted_at IS NULL`,
      )
      .get(dto.item_id) as any;
    if (!item) {
      throw new WarehouseDomainError(404, "ITEM_NOT_FOUND", "Item not found.");
    }

    const fromLoc = targetDb
      .prepare("SELECT * FROM locations WHERE id = ? AND deleted_at IS NULL")
      .get(fromLocationId) as any;
    const toLoc = targetDb
      .prepare("SELECT * FROM locations WHERE id = ? AND deleted_at IS NULL")
      .get(toLocationId) as any;

    if (!fromLoc || !toLoc) {
      throw new WarehouseDomainError(
        404,
        "LOCATION_NOT_FOUND",
        !fromLoc
          ? `Source location '${fromLocationId}' not found or inactive.`
          : `Destination location '${toLocationId}' not found or inactive.`,
      );
    }

    // Quarantine release PBAC gate
    if (String(fromLoc.location_type).toLowerCase() === "quarantine") {
      if (!QUARANTINE_RELEASE_ROLES.has(actorRole)) {
        throw new WarehouseDomainError(
          403,
          "QUARANTINE_RELEASE_FORBIDDEN",
          `Role '${actorRole || "UNKNOWN"}' cannot transfer stock out of Quarantine. QA_QC, FC, or ADMIN authorization required.`,
        );
      }
    }

    // Incoming GRN putaway gate check when grn_id is supplied
    if (String(fromLoc.location_type).toLowerCase() === "incoming" && dto.grn_id) {
      const grn = targetDb.prepare("SELECT * FROM grns WHERE id = ?").get(dto.grn_id) as any;
      const grnItems = targetDb
        .prepare("SELECT * FROM grn_items WHERE grn_id = ?")
        .all(dto.grn_id) as any[];
      const gate = assertGrnEligibleForPutaway(grn, grnItems);
      if (!gate.allowed) {
        throw new WarehouseDomainError(
          400,
          gate.code || "ISA95_IQC_GATE_BLOCKED",
          gate.error || "GRN has not passed IQC inspection for putaway.",
        );
      }
    }

    const nowIso = new Date().toISOString();
    const transferId = "TRF-" + Date.now() + "-" + crypto.randomBytes(3).toString("hex").toUpperCase();
    const trackingType = String(item.tracking_type || "bulk").toLowerCase();

    const result = runInTx(targetDb, () => {
      targetDb.exec(`
        CREATE TABLE IF NOT EXISTS warehouse_stock (
          warehouse_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          quantity REAL DEFAULT 0,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (warehouse_id, item_id)
        );
      `);

      let executedQty = rawQty;
      let movedSerialOrLotId = dto.serial_or_lot_id || null;

      if (trackingType === "serialized") {
        executedQty = 1;
        if (!dto.serial_or_lot_id) {
          throw new WarehouseDomainError(
            400,
            "SERIAL_REQUIRED",
            "serial_or_lot_id is required when transferring serialized items.",
          );
        }

        const instance = targetDb
          .prepare(
            `SELECT * FROM item_instances
             WHERE (id = ? OR serial_number = ?) AND item_id = ? AND deleted_at IS NULL`,
          )
          .get(dto.serial_or_lot_id, dto.serial_or_lot_id, dto.item_id) as any;

        if (!instance) {
          throw new WarehouseDomainError(
            404,
            "INSTANCE_NOT_FOUND",
            `Serialized unit '${dto.serial_or_lot_id}' not found for item '${item.item_code}'.`,
          );
        }

        if (instance.location_id !== fromLocationId) {
          throw new WarehouseDomainError(
            409,
            "INSTANCE_NOT_IN_LOCATION",
            `Serialized unit '${instance.serial_number}' is currently at '${instance.location_id}', not '${fromLocationId}'.`,
          );
        }

        const allowedFromStatuses =
          fromLoc.location_type === "quarantine"
            ? ["available", "quarantine"]
            : ["available"];
        if (!allowedFromStatuses.includes(String(instance.status).toLowerCase())) {
          throw new WarehouseDomainError(
            409,
            "INSTANCE_NOT_AVAILABLE",
            `Serialized unit '${instance.serial_number}' cannot be transferred because status is '${instance.status}'.`,
          );
        }

        const nextStatus =
          toLoc.location_type === "quarantine"
            ? "quarantine"
            : instance.status === "quarantine"
              ? "available"
              : instance.status;

        targetDb
          .prepare(
            `UPDATE item_instances
             SET location_id = ?, status = ?, reference_no = ?
             WHERE id = ?`,
          )
          .run(toLocationId, nextStatus, referenceNo, instance.id);

        const updatedInstance = targetDb
          .prepare("SELECT * FROM item_instances WHERE id = ?")
          .get(instance.id);
        outboxService.enqueue(
          targetDb,
          "item_instances",
          instance.id,
          "UPDATE",
          updatedInstance,
          "BOTH",
        );
        movedSerialOrLotId = instance.id;
      } else if (trackingType === "lot") {
        if (!dto.serial_or_lot_id) {
          throw new WarehouseDomainError(
            400,
            "LOT_REQUIRED",
            "serial_or_lot_id (label ID) is required when transferring lot-tracked items.",
          );
        }

        const label = targetDb
          .prepare("SELECT * FROM inventory_labels WHERE id = ? AND item_id = ?")
          .get(dto.serial_or_lot_id, dto.item_id) as any;

        if (!label) {
          throw new WarehouseDomainError(
            404,
            "LOT_NOT_FOUND",
            `Inventory lot label '${dto.serial_or_lot_id}' not found for item '${item.item_code}'.`,
          );
        }

        const currentLabelLoc = label.location_id || "MAIN";
        if (currentLabelLoc !== fromLocationId) {
          throw new WarehouseDomainError(
            409,
            "LOT_NOT_IN_LOCATION",
            `Lot label '${label.id}' is located at '${currentLabelLoc}', not '${fromLocationId}'.`,
          );
        }

        const labelQty = Number(label.current_qty || 0);
        if (labelQty < rawQty) {
          throw new WarehouseDomainError(
            409,
            "INSUFFICIENT_STOCK",
            `Insufficient quantity in lot '${label.id}'. Available: ${labelQty}, requested: ${rawQty}.`,
          );
        }

        if (Math.abs(labelQty - rawQty) < 0.0001) {
          targetDb
            .prepare("UPDATE inventory_labels SET location_id = ? WHERE id = ?")
            .run(toLocationId, label.id);
          movedSerialOrLotId = label.id;
        } else {
          targetDb
            .prepare("UPDATE inventory_labels SET current_qty = current_qty - ? WHERE id = ?")
            .run(rawQty, label.id);
          const childLabelId = `LBL-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
          targetDb
            .prepare(
              `INSERT INTO inventory_labels (
                id, item_id, grn_id, original_qty, current_qty, project_id, location_id, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              childLabelId,
              dto.item_id,
              label.grn_id || null,
              rawQty,
              rawQty,
              label.project_id || null,
              toLocationId,
              nowIso,
            );
          movedSerialOrLotId = childLabelId;
        }
      } else {
        // Bulk stock transfer
        const sourceStock = targetDb
          .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = ? AND item_id = ?")
          .get(fromLocationId, dto.item_id) as { quantity?: number } | undefined;

        let availableInSource = 0;
        if (sourceStock !== undefined) {
          availableInSource = Number(sourceStock.quantity || 0);
        } else if (fromLocationId === "MAIN") {
          const anyWsRow = targetDb
            .prepare("SELECT 1 FROM warehouse_stock WHERE item_id = ? LIMIT 1")
            .get(dto.item_id);
          if (!anyWsRow) {
            const currentInv = targetDb
              .prepare("SELECT free_stock FROM inventory WHERE item_id = ?")
              .get(dto.item_id) as { free_stock?: number } | undefined;
            availableInSource = Number(currentInv?.free_stock || 0);
          }
        }

        if (availableInSource < rawQty) {
          throw new WarehouseDomainError(
            409,
            "INSUFFICIENT_STOCK",
            `Insufficient stock in location [${fromLocationId}] for transfer. Available: ${availableInSource}, requested: ${rawQty}.`,
          );
        }

        const nextSourceQty = Math.max(0, availableInSource - rawQty);
        targetDb
          .prepare(
            `INSERT INTO warehouse_stock (warehouse_id, item_id, quantity, updated_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(warehouse_id, item_id) DO UPDATE SET
               quantity = ?,
               updated_at = CURRENT_TIMESTAMP`,
          )
          .run(fromLocationId, dto.item_id, nextSourceQty, nextSourceQty);

        targetDb
          .prepare(
            `INSERT INTO warehouse_stock (warehouse_id, item_id, quantity, updated_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(warehouse_id, item_id) DO UPDATE SET
               quantity = warehouse_stock.quantity + excluded.quantity,
               updated_at = CURRENT_TIMESTAMP`,
          )
          .run(toLocationId, dto.item_id, rawQty);
      }

      // Insert TRANSFER movement with from_location_id, to_location_id, and reason_code
      targetDb
        .prepare(
          `INSERT INTO stock_movements (
            id, item_id, type, qty, reference_id, recorded_by, created_at,
            from_location_id, to_location_id, reason_code
          ) VALUES (?, ?, 'TRANSFER', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          transferId,
          dto.item_id,
          executedQty,
          referenceNo,
          actorId,
          nowIso,
          fromLocationId,
          toLocationId,
          reasonCode,
        );

      const movementPayload = {
        id: transferId,
        transfer_id: transferId,
        item_id: dto.item_id,
        item_code: item.item_code,
        item_name: item.name,
        tracking_type: trackingType,
        from_location_id: fromLocationId,
        to_location_id: toLocationId,
        source_warehouse: fromLocationId,
        target_warehouse: toLocationId,
        qty: executedQty,
        quantity: executedQty,
        serial_or_lot_id: movedSerialOrLotId,
        reference_id: referenceNo,
        reason_code: reasonCode,
        transferred_by: actorId,
        transferred_at: nowIso,
      };

      outboxService.enqueue(targetDb, "stock_movements", transferId, "CREATE", movementPayload, "BOTH");
      recordAuditSafe(
        targetDb,
        actorId,
        "STOCK_TRANSFER",
        "stock_movements",
        transferId,
        `Transferred ${executedQty} (${trackingType}) of ${item.item_code} from ${fromLocationId} to ${toLocationId}`,
      );

      return {
        transfer_id: transferId,
        item_id: dto.item_id,
        item_code: item.item_code,
        item_name: item.name,
        tracking_type: trackingType,
        from_location_id: fromLocationId,
        to_location_id: toLocationId,
        source_warehouse_id: fromLocationId,
        target_warehouse_id: toLocationId,
        qty: executedQty,
        quantity: executedQty,
        serial_or_lot_id: movedSerialOrLotId,
        reference_no: referenceNo,
        reason_code: reasonCode,
      };
    });

    cacheService.invalidateNamespace("items");
    return result;
  }

  /**
   * Registers an individual serialized unit (`item_instances`) inside a warehouse location.
   */
  registerItemInstance(
    dto: RegisterItemInstanceDto,
    actorOrEmail: ActorInput,
    targetDb: any = db,
  ) {
    const { actorId } = resolveActor(actorOrEmail);
    const serialNumber = String(dto.serial_number || "").trim();
    const locationId = String(dto.location_id || "LOC-MAIN-STORAGE").trim();
    if (!serialNumber) {
      throw new WarehouseDomainError(400, "SERIAL_REQUIRED", "Serial number is required.");
    }

    const item = targetDb
      .prepare("SELECT id, item_code, name, COALESCE(tracking_type, 'bulk') AS tracking_type FROM items WHERE id = ? AND deleted_at IS NULL")
      .get(dto.item_id) as any;
    if (!item) {
      throw new WarehouseDomainError(404, "ITEM_NOT_FOUND", "Item not found.");
    }

    const loc = targetDb
      .prepare("SELECT id, code, name, location_type FROM locations WHERE id = ? AND deleted_at IS NULL")
      .get(locationId) as any;
    if (!loc) {
      throw new WarehouseDomainError(404, "LOCATION_NOT_FOUND", `Location '${locationId}' not found.`);
    }

    const existingSerial = targetDb
      .prepare("SELECT id FROM item_instances WHERE UPPER(serial_number) = UPPER(?)")
      .get(serialNumber) as { id: string } | undefined;
    if (existingSerial) {
      throw new WarehouseDomainError(
        409,
        "SERIAL_ALREADY_EXISTS",
        `Serial number '${serialNumber}' is already registered.`,
      );
    }

    const instanceId = "INST-" + crypto.randomBytes(5).toString("hex").toUpperCase();
    const resolvedStatus =
      dto.status || (String(loc.location_type).toLowerCase() === "quarantine" ? "quarantine" : "available");

    const created = runInTx(targetDb, () => {
      if (dto.opt_in_serialized !== false && item.tracking_type !== "serialized") {
        targetDb
          .prepare("UPDATE items SET tracking_type = 'serialized', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(dto.item_id);
      }

      targetDb
        .prepare(
          `INSERT INTO item_instances (
            id, item_id, serial_number, asset_code, location_id, status, reference_no, acquired_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        )
        .run(
          instanceId,
          dto.item_id,
          serialNumber,
          dto.asset_code ? String(dto.asset_code).trim() : null,
          locationId,
          resolvedStatus,
          dto.reference_no ? String(dto.reference_no).trim() : null,
        );

      const row = targetDb.prepare("SELECT * FROM item_instances WHERE id = ?").get(instanceId);
      outboxService.enqueue(targetDb, "item_instances", instanceId, "CREATE", row, "BOTH");
      recordAuditSafe(
        targetDb,
        actorId,
        "REGISTER_INSTANCE",
        "item_instances",
        instanceId,
        `Registered serialized unit ${serialNumber} for [${item.item_code}] in ${loc.code}`,
      );
      return row;
    });

    cacheService.invalidateNamespace("items");
    return created;
  }

  /**
   * Opts an item into `'bulk'`, `'lot'`, or `'serialized'` tracking mode.
   */
  updateItemTrackingType(
    itemId: string,
    trackingType: "bulk" | "lot" | "serialized",
    actorOrEmail: ActorInput,
    targetDb: any = db,
  ) {
    const { actorId } = resolveActor(actorOrEmail);
    const existing = targetDb
      .prepare("SELECT id, item_code, name, COALESCE(tracking_type, 'bulk') AS tracking_type FROM items WHERE id = ? AND deleted_at IS NULL")
      .get(itemId) as any;
    if (!existing) {
      throw new WarehouseDomainError(404, "ITEM_NOT_FOUND", "Item not found.");
    }

    runInTx(targetDb, () => {
      targetDb
        .prepare("UPDATE items SET tracking_type = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(trackingType, itemId);
      recordAuditSafe(
        targetDb,
        actorId,
        "UPDATE_TRACKING_TYPE",
        "items",
        itemId,
        `Updated [${existing.item_code}] tracking_type from ${existing.tracking_type} to ${trackingType}`,
      );
    });

    cacheService.invalidateNamespace("items");
    return { item_id: itemId, item_code: existing.item_code, tracking_type: trackingType };
  }

  /**
   * Executes terminal SCRAP or DISPOSE with mandatory reason_code, immutable movement record,
   * accounting period validation, balanced GL write-off entry, outbox sync, and audit trail.
   */
  disposeStock(
    dto: StockDisposeDto,
    actorOrEmail: ActorInput,
    targetDb: any = db,
  ) {
    const { actorId } = resolveActor(dto.actor ?? actorOrEmail);
    const reasonCode = String(dto.reason_code || "").trim();
    const referenceNo = String(dto.reference_no || "").trim();
    const locationId = String(dto.location_id || "").trim();
    const qty = Number(dto.qty || 0);
    const movementType = String(dto.movement_type || "").toUpperCase() as "SCRAP" | "DISPOSE";

    if (!reasonCode) {
      throw new WarehouseDomainError(400, "REASON_REQUIRED", "A mandatory reason_code is required for SCRAP/DISPOSE.");
    }
    if (!referenceNo) {
      throw new WarehouseDomainError(400, "REFERENCE_REQUIRED", "A reference_no is required for SCRAP/DISPOSE.");
    }
    if (!["SCRAP", "DISPOSE"].includes(movementType)) {
      throw new WarehouseDomainError(400, "INVALID_MOVEMENT_TYPE", "movement_type must be SCRAP or DISPOSE.");
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new WarehouseDomainError(400, "INVALID_QTY", "Disposal quantity must be greater than 0.");
    }

    const nowIso = new Date().toISOString();
    try {
      assertAccountingPeriodOpen(targetDb, nowIso);
    } catch (periodErr: any) {
      throw new WarehouseDomainError(
        400,
        String(periodErr?.message || "").includes("HARD_CLOSED") ? "PERIOD_CLOSED" : "PERIOD_LOCKED",
        periodErr?.message || "Accounting period is locked or closed.",
      );
    }

    const item = targetDb
      .prepare(
        `SELECT id, item_code, name, type, COALESCE(unit_price, 0) AS unit_price,
                COALESCE(tracking_type, 'bulk') AS tracking_type
         FROM items WHERE id = ? AND deleted_at IS NULL`,
      )
      .get(dto.item_id) as any;
    if (!item) {
      throw new WarehouseDomainError(404, "ITEM_NOT_FOUND", "Item not found.");
    }

    const loc = targetDb
      .prepare("SELECT * FROM locations WHERE id = ? AND deleted_at IS NULL")
      .get(locationId) as any;
    if (!loc) {
      throw new WarehouseDomainError(404, "LOCATION_NOT_FOUND", `Location '${locationId}' not found.`);
    }

    const trackingType = String(item.tracking_type || "bulk").toLowerCase();
    const movId = `${movementType === "SCRAP" ? "SCR" : "DSP"}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    const result = runInTx(targetDb, () => {
      let executedQty = qty;
      let disposedInstanceId: string | null = dto.instance_id || null;

      if (trackingType === "serialized") {
        executedQty = 1;
        if (!dto.instance_id) {
          throw new WarehouseDomainError(
            400,
            "INSTANCE_REQUIRED",
            "instance_id is required when scrapping or disposing a serialized unit.",
          );
        }

        const instance = targetDb
          .prepare(
            `SELECT * FROM item_instances
             WHERE (id = ? OR serial_number = ?) AND item_id = ? AND deleted_at IS NULL`,
          )
          .get(dto.instance_id, dto.instance_id, dto.item_id) as any;

        if (!instance) {
          throw new WarehouseDomainError(
            404,
            "INSTANCE_NOT_FOUND",
            `Serialized unit '${dto.instance_id}' not found for item '${item.item_code}'.`,
          );
        }

        if (instance.location_id !== locationId) {
          throw new WarehouseDomainError(
            409,
            "INSTANCE_NOT_IN_LOCATION",
            `Serialized unit '${instance.serial_number}' is currently in '${instance.location_id}', not '${locationId}'.`,
          );
        }

        if (["consumed", "scrapped", "disposed"].includes(String(instance.status).toLowerCase())) {
          throw new WarehouseDomainError(
            409,
            "INSTANCE_ALREADY_TERMINAL",
            `Serialized unit '${instance.serial_number}' is already marked as '${instance.status}'.`,
          );
        }

        const nextStatus = movementType === "SCRAP" ? "scrapped" : "disposed";
        targetDb
          .prepare(
            `UPDATE item_instances
             SET status = ?, reason_code = ?, reference_no = ?, disposed_at = datetime('now')
             WHERE id = ?`,
          )
          .run(nextStatus, reasonCode, referenceNo, instance.id);

        const updatedInstance = targetDb
          .prepare("SELECT * FROM item_instances WHERE id = ?")
          .get(instance.id);
        outboxService.enqueue(targetDb, "item_instances", instance.id, "UPDATE", updatedInstance, "BOTH");
        disposedInstanceId = instance.id;

        targetDb
          .prepare(
            `UPDATE inventory
             SET free_stock = MAX(0, COALESCE(free_stock, 0) - 1),
                 available_qty = MAX(0, COALESCE(available_qty, 0) - 1),
                 physical_qty = MAX(0, COALESCE(physical_qty, 0) - 1)
             WHERE item_id = ?`,
          )
          .run(dto.item_id);
      } else if (trackingType === "lot") {
        const label = dto.instance_id
          ? (targetDb
              .prepare("SELECT * FROM inventory_labels WHERE id = ? AND item_id = ?")
              .get(dto.instance_id, dto.item_id) as any)
          : (targetDb
              .prepare(
                `SELECT * FROM inventory_labels
                 WHERE item_id = ? AND location_id = ? AND current_qty >= ?
                 ORDER BY created_at ASC LIMIT 1`,
              )
              .get(dto.item_id, locationId, qty) as any);

        if (!label) {
          throw new WarehouseDomainError(
            404,
            "LOT_NOT_FOUND",
            `No active lot label with sufficient quantity found in location '${locationId}'.`,
          );
        }
        const labelLoc = label.location_id || "MAIN";
        if (labelLoc !== locationId) {
          throw new WarehouseDomainError(
            409,
            "LOT_NOT_IN_LOCATION",
            `Lot label '${label.id}' is in '${labelLoc}', not '${locationId}'.`,
          );
        }
        if (Number(label.current_qty || 0) < qty) {
          throw new WarehouseDomainError(
            409,
            "INSUFFICIENT_STOCK",
            `Insufficient quantity in lot '${label.id}'. Available: ${label.current_qty}, requested: ${qty}.`,
          );
        }

        targetDb
          .prepare("UPDATE inventory_labels SET current_qty = current_qty - ? WHERE id = ?")
          .run(qty, label.id);
        disposedInstanceId = label.id;

        targetDb
          .prepare(
            `UPDATE inventory
             SET free_stock = MAX(0, COALESCE(free_stock, 0) - ?),
                 available_qty = MAX(0, COALESCE(available_qty, 0) - ?),
                 physical_qty = MAX(0, COALESCE(physical_qty, 0) - ?)
             WHERE item_id = ?`,
          )
          .run(qty, qty, qty, dto.item_id);
      } else {
        // Bulk disposal
        const wsRow = targetDb
          .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = ? AND item_id = ?")
          .get(locationId, dto.item_id) as { quantity?: number } | undefined;

        let available = Number(wsRow?.quantity || 0);
        if (wsRow === undefined && locationId === "MAIN") {
          const invRow = targetDb
            .prepare("SELECT free_stock FROM inventory WHERE item_id = ?")
            .get(dto.item_id) as { free_stock?: number } | undefined;
          available = Number(invRow?.free_stock || 0);
        }

        if (available < qty) {
          throw new WarehouseDomainError(
            409,
            "INSUFFICIENT_STOCK",
            `Insufficient stock in location [${locationId}] for disposal. Available: ${available}, requested: ${qty}.`,
          );
        }

        const nextLocQty = Math.max(0, available - qty);
        targetDb
          .prepare(
            `INSERT INTO warehouse_stock (warehouse_id, item_id, quantity, updated_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(warehouse_id, item_id) DO UPDATE SET
               quantity = ?,
               updated_at = CURRENT_TIMESTAMP`,
          )
          .run(locationId, dto.item_id, nextLocQty, nextLocQty);

        targetDb
          .prepare(
            `UPDATE inventory
             SET free_stock = MAX(0, COALESCE(free_stock, 0) - ?),
                 available_qty = MAX(0, COALESCE(available_qty, 0) - ?),
                 physical_qty = MAX(0, COALESCE(physical_qty, 0) - ?)
             WHERE item_id = ?`,
          )
          .run(qty, qty, qty, dto.item_id);

        try {
          targetDb
            .prepare("UPDATE items SET stock_quantity = MAX(0, COALESCE(stock_quantity, 0) - ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?")
            .run(qty, dto.item_id);
        } catch {
          // Optional column in older schemas
        }
      }

      // Insert immutable stock_movements entry
      targetDb
        .prepare(
          `INSERT INTO stock_movements (
            id, item_id, type, qty, reference_id, recorded_by, created_at,
            from_location_id, to_location_id, reason_code
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        )
        .run(
          movId,
          dto.item_id,
          movementType,
          -executedQty,
          referenceNo,
          actorId,
          nowIso,
          locationId,
          reasonCode,
        );

      // Post balanced GL write-off journal if unit cost > 0
      const disposalValue = Math.round(Number(item.unit_price || 0) * executedQty * 100) / 100;
      let journalEntryNumber: string | null = null;
      if (disposalValue > 0) {
        const isFinished = String(item.type || "").toUpperCase() === "FINISHED";
        const invCode = isFinished ? "1103" : "1104";
        const invName = isFinished
          ? "Finished Goods Inventory (Persediaan Barang Jadi)"
          : "Raw Materials Inventory (Persediaan Bahan Baku)";

        journalEntryNumber = postJournalEntry(targetDb, {
          reference_type: "MANUAL_ADJUSTMENT",
          reference_id: movId,
          reference_number: referenceNo,
          description: `${movementType} Write-Off [${item.item_code}] (${executedQty} @ ${item.unit_price}) - ${reasonCode}`,
          entry_date: nowIso,
          created_by: actorId,
          lines: [
            {
              account_code: "5101",
              account_name: "Cost of Goods Sold - Scrap & Disposal Write-Off",
              debit: disposalValue,
              credit: 0,
              memo: `${movementType} write-off (${reasonCode}) at ${loc.code}`,
            },
            {
              account_code: invCode,
              account_name: invName,
              debit: 0,
              credit: disposalValue,
              memo: `Inventory reduction for ${item.item_code} (${referenceNo})`,
            },
          ],
        });
      }

      outboxService.enqueue(
        targetDb,
        "stock_movements",
        movId,
        "CREATE",
        {
          id: movId,
          item_id: dto.item_id,
          item_code: item.item_code,
          type: movementType,
          qty: -executedQty,
          from_location_id: locationId,
          to_location_id: null,
          reason_code: reasonCode,
          reference_id: referenceNo,
          instance_id: disposedInstanceId,
          journal_entry_number: journalEntryNumber,
          recorded_by: actorId,
          created_at: nowIso,
        },
        "BOTH",
      );

      recordAuditSafe(
        targetDb,
        actorId,
        `STOCK_${movementType}`,
        "stock_movements",
        movId,
        `${movementType} ${executedQty} (${trackingType}) of ${item.item_code} from ${loc.code} [${reasonCode}] Ref: ${referenceNo}`,
      );

      return {
        movement_id: movId,
        movement_type: movementType,
        item_id: dto.item_id,
        item_code: item.item_code,
        item_name: item.name,
        tracking_type: trackingType,
        location_id: locationId,
        qty: executedQty,
        instance_id: disposedInstanceId,
        reason_code: reasonCode,
        reference_no: referenceNo,
        disposal_value: disposalValue,
        journal_entry_number: journalEntryNumber,
      };
    });

    cacheService.invalidateNamespace("items");
    return result;
  }

  /**
   * Soft-deletes an item ONLY when it has zero stock_movements history, zero BOM links,
   * zero active inventory balance, and zero active serialized instances.
   */
  softDeleteItem(
    itemId: string,
    actorOrEmail: ActorInput,
    targetDb: any = db,
  ) {
    const { actorId } = resolveActor(actorOrEmail);
    const item = targetDb
      .prepare("SELECT * FROM items WHERE id = ? AND deleted_at IS NULL")
      .get(itemId) as any;

    if (!item) {
      throw new WarehouseDomainError(404, "ITEM_NOT_FOUND", "Item not found or already deleted.");
    }

    const hasMovements = targetDb
      .prepare("SELECT 1 FROM stock_movements WHERE item_id = ? LIMIT 1")
      .get(itemId);
    if (hasMovements) {
      throw new WarehouseDomainError(
        409,
        "ITEM_HAS_MOVEMENT_HISTORY",
        `Cannot delete item ${item.item_code}: Historical stock_movements ledger entries must remain immutable.`,
      );
    }

    try {
      const bomCount = targetDb
        .prepare("SELECT COUNT(*) as count FROM boms WHERE item_id = ?")
        .get(itemId) as { count: number } | undefined;
      if (bomCount && bomCount.count > 0) {
        throw new WarehouseDomainError(
          400,
          "ITEM_REFERENCED_IN_BOM",
          `Cannot delete item ${item.item_code}: Referenced in ${bomCount.count} Bill of Materials (BOM).`,
        );
      }
    } catch (err) {
      if (err instanceof WarehouseDomainError) throw err;
    }

    const stock = targetDb
      .prepare(
        `SELECT COALESCE(allocated_stock, 0) as allocated,
                COALESCE(reserved_qty, 0) as reserved,
                COALESCE(free_stock, 0) as free,
                COALESCE(physical_qty, 0) as physical
         FROM inventory WHERE item_id = ?`,
      )
      .get(itemId) as any;
    if (
      stock &&
      (Number(stock.allocated) > 0 ||
        Number(stock.reserved) > 0 ||
        Number(stock.free) > 0 ||
        Number(stock.physical) > 0)
    ) {
      throw new WarehouseDomainError(
        409,
        "ITEM_HAS_ACTIVE_STOCK",
        `Cannot delete item ${item.item_code}: Active stock balance exists.`,
      );
    }

    try {
      const activeInst = targetDb
        .prepare(
          `SELECT 1 FROM item_instances
           WHERE item_id = ? AND deleted_at IS NULL AND status NOT IN ('consumed', 'scrapped', 'disposed')
           LIMIT 1`,
        )
        .get(itemId);
      if (activeInst) {
        throw new WarehouseDomainError(
          409,
          "ITEM_HAS_ACTIVE_INSTANCES",
          `Cannot delete item ${item.item_code}: Active serialized units remain assigned.`,
        );
      }
    } catch (err) {
      if (err instanceof WarehouseDomainError) throw err;
    }

    runInTx(targetDb, () => {
      targetDb
        .prepare("UPDATE items SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(itemId);
      outboxService.enqueue(
        targetDb,
        "INVENTORY_ITEMS",
        itemId,
        "UPDATE",
        { id: itemId, item_code: item.item_code, deleted_at: new Date().toISOString() },
        "BOTH",
      );
      recordAuditSafe(
        targetDb,
        actorId,
        "SOFT_DELETE_ITEM",
        "items",
        itemId,
        `Soft-deleted item ${item.item_code} (${item.name})`,
      );
    });

    cacheService.invalidateNamespace("items");
    return { success: true, id: itemId, item_code: item.item_code };
  }
}

export const inventoryRepository = new InventoryRepository();

