import crypto from "crypto";
import db from "../../db/database.ts";
import { assertGrnEligibleForPutaway } from "../isa95GateService.ts";
import {
  WarehouseDomainError,
  resolveActor,
  runInTx,
  type ActorInput,
} from "./locationService.ts";
import { outboxService } from "../outboxService.ts";

/**
 * Resolves the first existing & non-deleted location ID from candidate preferences.
 */
export function resolveLocationId(
  targetDb: any,
  candidates: Array<string | null | undefined>,
): string | null {
  try {
    const stmt = targetDb.prepare(
      "SELECT id FROM locations WHERE id = ? AND deleted_at IS NULL LIMIT 1",
    );
    for (const candidate of candidates) {
      const id = candidate ? String(candidate).trim() : "";
      if (!id) continue;
      const row = stmt.get(id) as { id: string } | undefined;
      if (row?.id) return row.id;
    }
    const anyLoc = targetDb
      .prepare("SELECT id FROM locations WHERE deleted_at IS NULL ORDER BY CASE WHEN id = 'MAIN' THEN 0 ELSE 1 END, created_at ASC LIMIT 1")
      .get() as { id: string } | undefined;
    return anyLoc?.id || null;
  } catch {
    return null;
  }
}

/**
 * Adjusts `warehouse_stock` safely for bulk inventory changes.
 * For negative deltas, deducts from preferredLocationId first, then cascades through fallback locations
 * (such as legacy `'MAIN'`) so location totals stay synchronized with `inventory.free_stock`.
 */
export function adjustLocationStockDelta(
  targetDb: any,
  params: {
    itemId: string;
    preferredLocationId?: string | null;
    fallbackLocationIds?: string[];
    delta: number;
  },
): { resolvedLocationId: string | null } {
  const { itemId, preferredLocationId, fallbackLocationIds = ["LOC-MAIN-STORAGE", "MAIN"], delta } = params;
  if (!Number.isFinite(delta) || Math.abs(delta) < 0.0001) {
    return {
      resolvedLocationId: resolveLocationId(targetDb, [preferredLocationId, ...fallbackLocationIds]),
    };
  }

  try {
    const itemMeta = targetDb
      .prepare("SELECT COALESCE(tracking_type, 'bulk') AS tracking_type FROM items WHERE id = ?")
      .get(itemId) as { tracking_type?: string } | undefined;
    if (itemMeta && itemMeta.tracking_type !== "bulk") {
      return {
        resolvedLocationId: resolveLocationId(targetDb, [preferredLocationId, ...fallbackLocationIds]),
      };
    }
  } catch {
    // Minimal schemas without tracking_type treat items as bulk
  }

  const resolvedLoc = resolveLocationId(targetDb, [preferredLocationId, ...fallbackLocationIds]);
  if (!resolvedLoc) return { resolvedLocationId: null };

  if (delta > 0) {
    targetDb
      .prepare(
        `INSERT INTO warehouse_stock (warehouse_id, item_id, quantity, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(warehouse_id, item_id) DO UPDATE SET
           quantity = COALESCE(warehouse_stock.quantity, 0) + excluded.quantity,
           updated_at = CURRENT_TIMESTAMP`,
      )
      .run(resolvedLoc, itemId, delta);
    return { resolvedLocationId: resolvedLoc };
  }

  // Negative delta: deduct FIFO starting from preferred location, then fallbacks, then any non-quarantine bulk stock
  let remainingToDeduct = Math.abs(delta);
  const candidateOrder = Array.from(
    new Set([preferredLocationId, ...fallbackLocationIds, resolvedLoc].filter((v): v is string => Boolean(v))),
  );

  for (const locId of candidateOrder) {
    if (remainingToDeduct <= 0.0001) break;
    const row = targetDb
      .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = ? AND item_id = ?")
      .get(locId, itemId) as { quantity?: number } | undefined;
    const avail = Math.max(0, Number(row?.quantity || 0));
    if (avail > 0) {
      const deduct = Math.min(avail, remainingToDeduct);
      targetDb
        .prepare(
          `UPDATE warehouse_stock
           SET quantity = MAX(0, quantity - ?), updated_at = CURRENT_TIMESTAMP
           WHERE warehouse_id = ? AND item_id = ?`,
        )
        .run(deduct, locId, itemId);
      remainingToDeduct -= deduct;
    }
  }

  if (remainingToDeduct > 0.0001) {
    const otherRows = targetDb
      .prepare(
        `SELECT ws.warehouse_id, ws.quantity
         FROM warehouse_stock ws
         LEFT JOIN locations l ON l.id = ws.warehouse_id
         WHERE ws.item_id = ? AND ws.quantity > 0 AND COALESCE(l.location_type, 'zone') != 'quarantine'
         ORDER BY ws.quantity DESC`,
      )
      .all(itemId) as Array<{ warehouse_id: string; quantity: number }>;

    for (const row of otherRows) {
      if (remainingToDeduct <= 0.0001) break;
      const deduct = Math.min(Number(row.quantity || 0), remainingToDeduct);
      targetDb
        .prepare(
          `UPDATE warehouse_stock
           SET quantity = MAX(0, quantity - ?), updated_at = CURRENT_TIMESTAMP
           WHERE warehouse_id = ? AND item_id = ?`,
        )
        .run(deduct, row.warehouse_id, itemId);
      remainingToDeduct -= deduct;
    }
  }

  return { resolvedLocationId: resolvedLoc };
}

export interface IntakeGrnInput {
  grn_id: string;
  target_location_id?: string | null;
  from_location_id?: string | null;
  recorded_by?: ActorInput;
  serial_numbers?: Record<string, Array<string | { serial_number: string; asset_code?: string | null }>>;
}

/**
 * Transactional GRN physical putaway & location-aware ledger writer.
 * Preserves ISA-95 gate enforcement, project reservation allocation, and lot labels with `location_id`.
 */
export function intakeGrnToLocations(
  input: IntakeGrnInput,
  targetDb: any = db,
) {
  const { grn_id } = input;
  const { actorId } = resolveActor(input.recorded_by);

  const grn = targetDb.prepare("SELECT * FROM grns WHERE id = ?").get(grn_id) as any;
  const items = grn
    ? (targetDb.prepare("SELECT * FROM grn_items WHERE grn_id = ?").all(grn_id) as any[])
    : [];

  const putawayGate = assertGrnEligibleForPutaway(grn, items);
  if (!putawayGate.allowed) {
    throw new WarehouseDomainError(
      putawayGate.code === "ISA95_GRN_NOT_FOUND" ? 404 : 400,
      putawayGate.code || "ISA95_IQC_GATE_BLOCKED",
      putawayGate.error || "GRN is not eligible for putaway.",
    );
  }

  const fromLocationId = resolveLocationId(targetDb, [
    input.from_location_id,
    "LOC-MAIN-INCOMING",
    "MAIN",
  ]);
  const toLocationId = resolveLocationId(targetDb, [
    input.target_location_id,
    "LOC-MAIN-STORAGE",
    "MAIN",
  ]);

  const createdLabels: any[] = [];
  const createdInstances: any[] = [];

  runInTx(targetDb, () => {
    const updGrn = targetDb
      .prepare(
        "UPDATE grns SET inventory_updated_at = CURRENT_TIMESTAMP WHERE id = ? AND inventory_updated_at IS NULL",
      )
      .run(grn_id);
    if (updGrn.changes === 0) {
      throw new WarehouseDomainError(400, "GRN_ALREADY_INTAKEN", "GRN already intaken into inventory.");
    }

    try {
      targetDb
        .prepare(
          `UPDATE notice_to_down_processes
           SET status = 'RESOLVED', resumed_at = CURRENT_TIMESTAMP, reason_detail = reason_detail || ' [AUTO-RESOLVED by Warehouse Scan]'
           WHERE reason_category = 'MATERIAL_SHORTAGE' AND status = 'ACTIVE'
           AND project_id IN (SELECT project_id FROM purchase_orders WHERE id = ?)`,
        )
        .run(grn.po_id);
    } catch {
      // Optional table in minimal test setups
    }

    const updateInventory = targetDb.prepare(
      `INSERT INTO inventory (item_id, physical_qty, reserved_qty, available_qty, free_stock, allocated_stock)
       VALUES (?, ?, 0, ?, ?, 0)
       ON CONFLICT(item_id) DO UPDATE SET
         physical_qty = COALESCE(inventory.physical_qty, 0) + excluded.physical_qty,
         available_qty = COALESCE(inventory.available_qty, 0) + excluded.available_qty,
         free_stock = COALESCE(inventory.free_stock, 0) + excluded.free_stock`,
    );

    const insertMovement = targetDb.prepare(
      `INSERT INTO stock_movements (
         id, item_id, project_id, type, qty, reference_id, recorded_by,
         from_location_id, to_location_id, reason_code
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const insertLabel = targetDb.prepare(
      `INSERT INTO inventory_labels (
         id, item_id, grn_id, original_qty, current_qty, project_id, location_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const item of items) {
      let prevReceivedTotal = 0;
      try {
        const prevReceivedResult = targetDb
          .prepare(
            `SELECT COALESCE(SUM(COALESCE(gi.qty_passed, CASE WHEN g.qc_status = 'REJECTED' THEN 0 ELSE gi.qty_received END)), 0) as total
             FROM grn_items gi
             JOIN grns g ON gi.grn_id = g.id
             WHERE g.po_id = ? AND gi.item_id = ? AND g.id != ? AND g.qc_status IN ('PASSED', 'CONDITIONAL')`,
          )
          .get(grn.po_id, item.item_id, grn_id) as { total: number } | undefined;
        prevReceivedTotal = Number(prevReceivedResult?.total || 0);
      } catch {
        prevReceivedTotal = 0;
      }

      let remainingToSkip = prevReceivedTotal;
      let remainingQty =
        item.qty_passed !== undefined && item.qty_passed !== null
          ? Number(item.qty_passed)
          : Number(item.qty_received || 0);

      let prItems: Array<{ id: string; qty: number; project_id: string }> = [];
      try {
        prItems = targetDb
          .prepare(
            `SELECT pri.id, pri.qty, pr.project_id
             FROM pr_items pri
             JOIN purchase_requests pr ON pri.pr_id = pr.id
             WHERE pri.po_id = ? AND pri.item_id = ?
             ORDER BY pr.created_at ASC`,
          )
          .all(grn.po_id, item.item_id) as Array<{ id: string; qty: number; project_id: string }>;
      } catch {
        prItems = [];
      }

      let totalIntakenForItem = 0;

      for (const prItem of prItems) {
        if (remainingQty <= 0) break;

        let prItemRemainingQty = prItem.qty;
        if (remainingToSkip > 0) {
          const skipAmount = Math.min(remainingToSkip, prItemRemainingQty);
          prItemRemainingQty -= skipAmount;
          remainingToSkip -= skipAmount;
        }

        if (prItemRemainingQty > 0) {
          const allocateQty = Math.min(remainingQty, prItemRemainingQty);
          const labelId = "LBL-" + crypto.randomBytes(4).toString("hex").toUpperCase();

          const isProjectSpecific =
            Boolean(prItem.project_id) &&
            !["GENERAL", "CONSUMABLE", "TRANSPORTATION", "OTHERS"].includes(
              String(prItem.project_id).toUpperCase(),
            );

          if (isProjectSpecific) {
            targetDb
              .prepare(
                `INSERT INTO inventory (item_id, physical_qty, reserved_qty, available_qty, free_stock, allocated_stock)
                 VALUES (?, ?, ?, 0, 0, ?)
                 ON CONFLICT(item_id) DO UPDATE SET
                   physical_qty = COALESCE(inventory.physical_qty, 0) + excluded.physical_qty,
                   reserved_qty = COALESCE(inventory.reserved_qty, 0) + excluded.reserved_qty,
                   allocated_stock = COALESCE(inventory.allocated_stock, 0) + excluded.allocated_stock`,
              )
              .run(item.item_id, allocateQty, allocateQty, allocateQty);

            targetDb
              .prepare(
                `INSERT INTO inventory_reservations (id, item_id, project_id, spk_id, qty, status)
                 VALUES (?, ?, ?, ?, ?, 'ACTIVE')`,
              )
              .run(
                `RES-GRN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
                item.item_id,
                prItem.project_id,
                grn_id,
                allocateQty,
              );
          } else {
            updateInventory.run(item.item_id, allocateQty, allocateQty, allocateQty);
          }

          insertMovement.run(
            "MOV-" + crypto.randomBytes(5).toString("hex").toUpperCase(),
            item.item_id,
            prItem.project_id || null,
            isProjectSpecific ? "GRN_ALLOCATION" : "GRN",
            allocateQty,
            grn_id,
            actorId,
            fromLocationId,
            toLocationId,
            "GRN_PUTAWAY",
          );

          insertLabel.run(
            labelId,
            item.item_id,
            grn_id,
            allocateQty,
            allocateQty,
            prItem.project_id || null,
            toLocationId,
          );

          createdLabels.push({
            id: labelId,
            item_id: item.item_id,
            qty: allocateQty,
            project_id: prItem.project_id || null,
            location_id: toLocationId,
          });
          totalIntakenForItem += allocateQty;
          remainingQty -= allocateQty;
        }
      }

      if (remainingQty > 0) {
        updateInventory.run(item.item_id, remainingQty, remainingQty, remainingQty);
        insertMovement.run(
          "MOV-" + crypto.randomBytes(5).toString("hex").toUpperCase(),
          item.item_id,
          null,
          "GRN",
          remainingQty,
          grn_id,
          actorId,
          fromLocationId,
          toLocationId,
          "GRN_PUTAWAY",
        );

        const labelId = "LBL-" + crypto.randomBytes(4).toString("hex").toUpperCase();
        insertLabel.run(
          labelId,
          item.item_id,
          grn_id,
          remainingQty,
          remainingQty,
          null,
          toLocationId,
        );
        createdLabels.push({
          id: labelId,
          item_id: item.item_id,
          qty: remainingQty,
          project_id: null,
          location_id: toLocationId,
        });
        totalIntakenForItem += remainingQty;
      }

      if (totalIntakenForItem > 0) {
        adjustLocationStockDelta(targetDb, {
          itemId: item.item_id,
          preferredLocationId: toLocationId,
          fallbackLocationIds: ["LOC-MAIN-STORAGE", "MAIN"],
          delta: totalIntakenForItem,
        });

        const providedSerials = input.serial_numbers?.[item.item_id];
        if (Array.isArray(providedSerials) && providedSerials.length > 0 && toLocationId) {
          for (const entry of providedSerials) {
            const serialNum =
              typeof entry === "string" ? entry.trim() : String(entry.serial_number || "").trim();
            if (!serialNum) continue;
            const assetCode =
              typeof entry === "string" ? null : entry.asset_code ? String(entry.asset_code).trim() : null;
            const instId = `INST-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
            targetDb
              .prepare(
                `INSERT INTO item_instances (
                   id, item_id, serial_number, asset_code, location_id, status, reference_no, acquired_at
                 ) VALUES (?, ?, ?, ?, ?, 'available', ?, datetime('now'))`,
              )
              .run(instId, item.item_id, serialNum, assetCode, toLocationId, grn_id);
            const instRow = targetDb.prepare("SELECT * FROM item_instances WHERE id = ?").get(instId);
            outboxService.enqueue(targetDb, "item_instances", instId, "CREATE", instRow, "BOTH");
            createdInstances.push(instRow);
          }
        }
      }
    }

    try {
      const linkedPrIds = targetDb
        .prepare("SELECT DISTINCT pr_id FROM pr_items WHERE po_id = ?")
        .all(grn.po_id) as { pr_id: string }[];

      for (const { pr_id } of linkedPrIds) {
        const unreceivedItems = targetDb
          .prepare(
            `SELECT COUNT(*) as cnt
             FROM pr_items pri
             LEFT JOIN purchase_orders po ON pri.po_id = po.id
             WHERE pri.pr_id = ?
               AND (pri.po_id IS NULL OR po.status NOT IN ('RECEIVED', 'FINISHED'))`,
          )
          .get(pr_id) as { cnt: number };

        if ((unreceivedItems?.cnt || 0) === 0) {
          targetDb
            .prepare("UPDATE purchase_requests SET status = 'RECEIVED' WHERE id = ?")
            .run(pr_id);
        }
      }

      targetDb
        .prepare(
          `UPDATE general_requests
           SET status = 'COMPLETED',
               grn_id = ?,
               received_at = COALESCE(received_at, CURRENT_TIMESTAMP),
               updated_at = CURRENT_TIMESTAMP
           WHERE po_id = ?
              OR pr_id IN (SELECT pr_id FROM pr_items WHERE po_id = ?)
              OR id IN (SELECT general_request_id FROM purchase_requests WHERE id IN (SELECT pr_id FROM pr_items WHERE po_id = ?))`,
        )
        .run(grn_id, grn.po_id, grn.po_id, grn.po_id);
    } catch {
      // Optional procurement tables may not exist in minimal tests
    }
  });

  return {
    grn,
    items,
    createdLabels,
    createdInstances,
    fromLocationId,
    toLocationId,
  };
}

export interface ReturnStockInput {
  item_id: string;
  qty: number;
  project_id?: string | null;
  recorded_by?: string | null;
  from_location_id?: string | null;
  to_location_id?: string | null;
  reason_code?: string | null;
}

/**
 * Location-aware stock return from production / WIP back to warehouse storage.
 */
export function returnStockWithLocation(
  input: ReturnStockInput,
  targetDb: any = db,
) {
  const { item_id, project_id, recorded_by } = input;
  const qty = Number(input.qty || 0);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new WarehouseDomainError(400, "INVALID_QTY", "Return quantity must be greater than 0.");
  }

  const fromLocationId = resolveLocationId(targetDb, [
    input.from_location_id,
    "LOC-MAIN-WIP",
    "MAIN",
  ]);
  const toLocationId = resolveLocationId(targetDb, [
    input.to_location_id,
    "LOC-MAIN-STORAGE",
    "MAIN",
  ]);
  const movId = "MOV-" + crypto.randomBytes(5).toString("hex").toUpperCase();

  runInTx(targetDb, () => {
    if (project_id) {
      const project = targetDb
        .prepare("SELECT status FROM projects WHERE id = ?")
        .get(project_id) as { status: string } | undefined;
      if (project && project.status === "FINISHED") {
        throw new Error("Cannot return items for a finished project.");
      }
    }

    targetDb
      .prepare(
        `UPDATE inventory
         SET free_stock = COALESCE(free_stock, 0) + ?,
             available_qty = COALESCE(available_qty, 0) + ?,
             physical_qty = COALESCE(physical_qty, 0) + ?
         WHERE item_id = ?`,
      )
      .run(qty, qty, qty, item_id);

    adjustLocationStockDelta(targetDb, {
      itemId: item_id,
      preferredLocationId: toLocationId,
      fallbackLocationIds: ["LOC-MAIN-STORAGE", "MAIN"],
      delta: qty,
    });

    targetDb
      .prepare(
        `INSERT INTO stock_movements (
           id, item_id, project_id, type, qty, recorded_by,
           from_location_id, to_location_id, reason_code
         ) VALUES (?, ?, ?, 'RETURN', ?, ?, ?, ?, ?)`,
      )
      .run(
        movId,
        item_id,
        project_id || null,
        qty,
        recorded_by || "SHOP_FLOOR",
        fromLocationId,
        toLocationId,
        input.reason_code || "PRODUCTION_RETURN",
      );

    if (project_id) {
      try {
        const bom = targetDb
          .prepare("SELECT id FROM boms WHERE project_id = ? AND item_id = ?")
          .get(project_id, item_id) as { id: string } | undefined;
        if (bom) {
          targetDb
            .prepare(
              "UPDATE bom_item_consumption SET qty_consumed = MAX(0, qty_consumed - ?), updated_at = CURRENT_TIMESTAMP WHERE bom_id = ?",
            )
            .run(qty, bom.id);

          targetDb
            .prepare(
              "UPDATE boms SET received_by_production = MAX(0, COALESCE(received_by_production, 0) - ?) WHERE id = ?",
            )
            .run(qty, bom.id);
        }
      } catch {
        // Optional BOM tables in unit tests
      }
    }
  });

  return { movementId: movId, fromLocationId, toLocationId };
}

export interface ConsumeStockInput {
  item_id: string;
  qty: number;
  project_id?: string | null;
  recorded_by?: string | null;
  from_location_id?: string | null;
  to_location_id?: string | null;
  reason_code?: string | null;
}

/**
 * Location-aware stock consumption (issuing material to shop floor / WIP).
 */
export function consumeStockWithLocation(
  input: ConsumeStockInput,
  targetDb: any = db,
) {
  const { item_id, project_id, recorded_by } = input;
  const qty = Number(input.qty || 0);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new WarehouseDomainError(400, "INVALID_QTY", "Consumption quantity must be greater than 0.");
  }

  const fromLocationId = resolveLocationId(targetDb, [
    input.from_location_id,
    "LOC-MAIN-STORAGE",
    "MAIN",
  ]);
  const toLocationId =
    input.to_location_id !== undefined
      ? resolveLocationId(targetDb, [input.to_location_id])
      : project_id
        ? resolveLocationId(targetDb, ["LOC-MAIN-WIP"])
        : null;
  const movId = "MOV-" + crypto.randomBytes(5).toString("hex").toUpperCase();

  runInTx(targetDb, () => {
    if (project_id) {
      const project = targetDb
        .prepare("SELECT id, name, qty, status FROM projects WHERE id = ?")
        .get(project_id) as { id: string; name: string; qty?: number; status: string } | undefined;
      if (!project) {
        throw new Error("Target project not found.");
      }
      if (project.status === "FINISHED") {
        throw new Error("Cannot consume items for a finished project.");
      }

      try {
        const bom = targetDb
          .prepare(
            `SELECT b.id, b.required_qty, COALESCE(i.name, i.item_code, b.item_id) as item_name, COALESCE(i.uom, 'PCS') as uom
             FROM boms b
             LEFT JOIN items i ON (b.item_id = i.id OR b.item_id = i.item_code)
             WHERE b.project_id = ? AND (b.item_id = ? OR b.item_id = (SELECT item_code FROM items WHERE id = ?))`,
          )
          .get(project_id, item_id, item_id) as
          | { id: string; required_qty: number; item_name: string; uom: string }
          | undefined;

        if (!bom) {
          throw new Error(
            `Item is not allocated in the Bill of Materials (BOM) for Project ${project.name || project_id}. Checkout is restricted.`,
          );
        }

        const spkQty = Number(project.qty) || 1;
        const totalSpkRequired = Number(bom.required_qty) * spkQty;
        const bic = targetDb
          .prepare("SELECT qty_consumed FROM bom_item_consumption WHERE bom_id = ?")
          .get(bom.id) as { qty_consumed: number } | undefined;
        const currentConsumed = Number(bic?.qty_consumed || 0);
        const remainingAllowed = Math.max(0, totalSpkRequired - currentConsumed);

        if (qty > remainingAllowed) {
          throw new Error(
            `Checkout of ${qty} ${bom.uom} exceeds SPK engineering limit! Total SPK required: ${totalSpkRequired} ${bom.uom} (BOM ${bom.required_qty} × ${spkQty} SPK Qty), already consumed: ${currentConsumed} ${bom.uom}. Maximum remaining allowed: ${remainingAllowed} ${bom.uom}.`,
          );
        }
      } catch (err: any) {
        if (!String(err?.message || "").includes("no such table")) {
          throw err;
        }
      }
    }

    const inv = targetDb
      .prepare(
        "SELECT COALESCE(free_stock, 0) as free_stock, COALESCE(allocated_stock, 0) as allocated_stock FROM inventory WHERE item_id = ?",
      )
      .get(item_id) as { free_stock: number; allocated_stock: number } | undefined;

    if (!inv) {
      throw new Error(`Insufficient stock for item ${item_id}`);
    }

    let remainingQtyToConsume = qty;

    if (project_id) {
      const labelAllocations = targetDb
        .prepare("SELECT SUM(current_qty) as total FROM inventory_labels WHERE item_id = ? AND project_id = ?")
        .get(item_id, project_id) as { total: number };

      const allocAvailable = Math.min(inv.allocated_stock, labelAllocations?.total || 0);

      if (allocAvailable > 0) {
        const toConsumeFromAlloc = Math.min(allocAvailable, remainingQtyToConsume);
        targetDb
          .prepare(
            `UPDATE inventory
             SET allocated_stock = MAX(0, COALESCE(allocated_stock, 0) - ?),
                 reserved_qty = MAX(0, COALESCE(reserved_qty, 0) - ?),
                 physical_qty = MAX(0, COALESCE(physical_qty, 0) - ?)
             WHERE item_id = ?`,
          )
          .run(toConsumeFromAlloc, toConsumeFromAlloc, toConsumeFromAlloc, item_id);

        const labels = targetDb
          .prepare(
            "SELECT id, current_qty FROM inventory_labels WHERE item_id = ? AND project_id = ? AND current_qty > 0 ORDER BY created_at ASC",
          )
          .all(item_id, project_id) as any[];

        let labelDeduct = toConsumeFromAlloc;
        for (const lbl of labels) {
          if (labelDeduct <= 0) break;
          const deduct = Math.min(lbl.current_qty, labelDeduct);
          targetDb
            .prepare("UPDATE inventory_labels SET current_qty = current_qty - ? WHERE id = ?")
            .run(deduct, lbl.id);
          labelDeduct -= deduct;
        }

        remainingQtyToConsume -= toConsumeFromAlloc;
      }
    }

    if (remainingQtyToConsume > 0) {
      const info = targetDb
        .prepare(
          `UPDATE inventory
           SET free_stock = free_stock - ?,
               available_qty = MAX(0, COALESCE(available_qty, free_stock) - ?),
               physical_qty = MAX(0, COALESCE(physical_qty, free_stock) - ?)
           WHERE item_id = ? AND free_stock >= ?`,
        )
        .run(
          remainingQtyToConsume,
          remainingQtyToConsume,
          remainingQtyToConsume,
          item_id,
          remainingQtyToConsume,
        );
      if (info.changes === 0) {
        throw new Error(`Insufficient stock for item ${item_id}`);
      }
    }

    adjustLocationStockDelta(targetDb, {
      itemId: item_id,
      preferredLocationId: fromLocationId,
      fallbackLocationIds: ["LOC-MAIN-STORAGE", "MAIN"],
      delta: -qty,
    });

    targetDb
      .prepare(
        `INSERT INTO stock_movements (
           id, item_id, project_id, type, qty, recorded_by,
           from_location_id, to_location_id, reason_code
         ) VALUES (?, ?, ?, 'CONSUMPTION', ?, ?, ?, ?, ?)`,
      )
      .run(
        movId,
        item_id,
        project_id || null,
        -qty,
        recorded_by || "SHOP_FLOOR",
        fromLocationId,
        toLocationId,
        input.reason_code || "PRODUCTION_CONSUME",
      );

    if (project_id) {
      try {
        const bom = targetDb
          .prepare(
            "SELECT id FROM boms WHERE project_id = ? AND (item_id = ? OR item_id = (SELECT item_code FROM items WHERE id = ?))",
          )
          .get(project_id, item_id, item_id) as { id: string } | undefined;
        if (bom) {
          const bicId = "BIC-" + crypto.randomBytes(4).toString("hex").toUpperCase();
          targetDb
            .prepare(
              `INSERT INTO bom_item_consumption (id, bom_id, qty_consumed, updated_at)
               VALUES (?, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(bom_id) DO UPDATE SET qty_consumed = qty_consumed + excluded.qty_consumed, updated_at = CURRENT_TIMESTAMP`,
            )
            .run(bicId, bom.id, qty);

          targetDb
            .prepare(
              "UPDATE boms SET received_by_production = COALESCE(received_by_production, 0) + ? WHERE id = ?",
            )
            .run(qty, bom.id);
        }
      } catch {
        // Optional BOM tables in unit tests
      }
    }
  });

  return { movementId: movId, fromLocationId, toLocationId };
}
