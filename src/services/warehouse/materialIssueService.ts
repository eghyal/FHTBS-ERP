import crypto from "crypto";
import type Database from "better-sqlite3";
import defaultDb from "../../db/database.ts";
import { toMinorUnits } from "../../domain/manufacturing/quantity.ts";
import { postMaterialIssuanceJournal } from "../../utils/accountingBridge.ts";
import {
  lookupCommandReceipt,
  storeCommandReceipt,
} from "../production/commandReceiptService.ts";
import { recomputeProjectFloorBalanceForItem } from "../production/legacyReconciliationService.ts";
import { onProjectMaterialChanged } from "../production/materialReadinessService.ts";
import { adjustLocationStockDelta, resolveLocationId } from "./ledgerLocationService.ts";
import { WarehouseDomainError } from "./locationService.ts";

const NON_MFG_PROJECTS = new Set(["GENERAL", "CONSUMABLE", "TRANSPORTATION", "OTHERS"]);

export interface ProjectIssueLineInput {
  item_id: string;
  qty: number;
  uom?: string;
  bom_id?: string | null;
  lot_label_id?: string | null;
  source_location_id?: string | null;
  floor_location_id?: string | null;
  bop_id?: string | null;
  station_id?: string | null;
  wot_id?: string | null;
}

export interface ConfirmProjectMaterialIssueInput {
  project_id: string;
  terminal_id: string;
  actor: string;
  command_id?: string;
  lines: ProjectIssueLineInput[];
  notes?: string;
  allow_excess_concession?: boolean;
}

/**
 * Authoritative Warehouse Terminal ISSUE_TO_PROJECT transaction:
 * Single atomic `.immediate()` write transaction that:
 * 1) Checks idempotency (`domain_command_receipts`),
 * 2) Validates active manufacturing project + valid terminal + QA-released stock + BOM quota,
 * 3) Deducts warehouse stock (`inventory`, `inventory_labels`, `warehouse_stock`, `inventory_reservations`),
 * 4) Writes immutable `stock_movements` (`ISSUE_TO_WIP`) & `shopfloor_material_events` (`WAREHOUSE_TERMINAL_ISSUED`),
 * 5) Recomputes `project_floor_balance` & posts balanced WIP GL journal (Dr 1105 / Cr 1104),
 * 6) Post-commit executes strictly targeted NDP re-evaluation for affected project + items.
 */
export function confirmProjectMaterialIssue(
  input: ConfirmProjectMaterialIssueInput,
  targetDb: Database.Database = defaultDb,
) {
  const projectId = String(input.project_id || "").trim();
  const terminalId = String(input.terminal_id || "").trim();
  const actor = String(input.actor || "WAREHOUSE_TERMINAL").trim();
  const commandId =
    String(input.command_id || "").trim() || `WH-ISS-${crypto.randomUUID()}`;

  if (!projectId || NON_MFG_PROJECTS.has(projectId.toUpperCase())) {
    throw new WarehouseDomainError(
      400,
      "PROJECT_REQUIRED_FOR_TERMINAL_ISSUE",
      "Warehouse ISSUE_TO_PROJECT wajib memilih proyek manufaktur aktif.",
    );
  }
  if (!terminalId) {
    throw new WarehouseDomainError(
      400,
      "TERMINAL_ID_REQUIRED",
      "Terminal ID wajib diisi saat konfirmasi pengeluaran material ke lantai produksi.",
    );
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new WarehouseDomainError(400, "EMPTY_ISSUE_LINES", "Minimal 1 baris material harus dikeluarkan.");
  }

  let responsePayload: any = null;
  let replayed = false;
  const affectedItemIds = new Set<string>();

  const tx = targetDb.transaction(() => {
    const existingReceipt = lookupCommandReceipt<any>(
      targetDb,
      commandId,
      "WAREHOUSE_TERMINAL_ISSUE_TO_PROJECT",
      { project_id: projectId, terminal_id: terminalId, lines: input.lines },
    );
    if (existingReceipt) {
      responsePayload = existingReceipt.body;
      replayed = true;
      return;
    }

    const project = targetDb
      .prepare(`SELECT id, name, spk_number, qty, status, deleted_at, archived_at FROM projects WHERE id = ?`)
      .get(projectId) as any;

    if (!project || project.deleted_at || project.archived_at) {
      throw new WarehouseDomainError(404, "PROJECT_NOT_FOUND", `Project '${projectId}' tidak ditemukan.`);
    }
    const statusUpper = String(project.status || "").toUpperCase();
    if (["FINISHED", "COMPLETED", "CLOSED", "CANCELLED"].includes(statusUpper)) {
      throw new WarehouseDomainError(
        400,
        "PROJECT_INACTIVE",
        `Tidak dapat mengeluarkan material ke proyek berstatus ${project.status}.`,
      );
    }

    const totalSpkQty = Math.max(1, Number(project.qty || 1));
    const issuedResults: any[] = [];
    let totalIssuedCost = 0;

    for (let idx = 0; idx < input.lines.length; idx++) {
      const line = input.lines[idx];
      const itemId = String(line.item_id || "").trim();
      const qty = Number(line.qty || 0);
      if (!itemId || !Number.isFinite(qty) || qty <= 0) {
        throw new WarehouseDomainError(400, "INVALID_LINE_QTY", `Kuantitas pengeluaran baris #${idx + 1} tidak valid.`);
      }

      const item = targetDb
        .prepare(`SELECT id, item_code, name, uom, COALESCE(unit_price, 0) as unit_price FROM items WHERE id = ? OR item_code = ? LIMIT 1`)
        .get(itemId, itemId) as any;
      if (!item) {
        throw new WarehouseDomainError(404, "ITEM_NOT_FOUND", `Material '${itemId}' tidak ditemukan.`);
      }

      const canonicalItemId = item.id;
      const uom = line.uom || item.uom || "PCS";
      const qtyMinor = Math.max(1, toMinorUnits(qty, uom));
      affectedItemIds.add(canonicalItemId);

      // Verify BOM membership & remaining unissued engineering quota
      const bomRow = targetDb
        .prepare(
          `SELECT id, required_qty, COALESCE(substitute_item_id, '') as substitute_item_id, bop_process_id, station_id
           FROM boms
           WHERE project_id = ? AND (item_id = ? OR substitute_item_id = ?)
           LIMIT 1`,
        )
        .get(projectId, canonicalItemId, canonicalItemId) as any;

      if (!bomRow && !line.bom_id) {
        throw new WarehouseDomainError(
          400,
          "ITEM_NOT_IN_PROJECT_BOM",
          `Material [${item.item_code}] ${item.name} tidak terdaftar di BOM proyek ${project.name || projectId}.`,
        );
      }

      if (bomRow && !input.allow_excess_concession) {
        const bomRequiredTotal = Number(bomRow.required_qty || 0) * totalSpkQty;
        const bomRequiredMinor = toMinorUnits(bomRequiredTotal, uom);
        const existingBal = targetDb
          .prepare(`SELECT issued_minor, returned_minor FROM project_floor_balance WHERE project_id = ? AND item_id = ?`)
          .get(projectId, canonicalItemId) as { issued_minor: number; returned_minor: number } | undefined;

        const netAlreadyIssuedMinor = Math.max(
          0,
          Number(existingBal?.issued_minor || 0) - Number(existingBal?.returned_minor || 0),
        );
        const remainingMinorAllowed = Math.max(0, bomRequiredMinor - netAlreadyIssuedMinor);

        if (qtyMinor > remainingMinorAllowed) {
          throw new WarehouseDomainError(
            400,
            "BOM_QUOTA_EXCEEDED",
            `Pengeluaran ${qty} ${uom} untuk [${item.item_code}] melebihi sisa kuota BOM SPK (kebutuhan ${bomRequiredTotal} ${uom}, sudah di floor ${(netAlreadyIssuedMinor / 1000).toFixed(4)} ${uom}).`,
          );
        }
      }

      // If lot_label_id supplied, validate QA status & location & quantity
      let resolvedSourceLoc = resolveLocationId(targetDb, [
        line.source_location_id,
        "LOC-MAIN-STORAGE",
        "MAIN",
      ]);

      if (line.lot_label_id) {
        const lbl = targetDb
          .prepare(
            `SELECT il.*, g.qc_status, COALESCE(g.iqc_verified, 1) as iqc_verified, l.location_type
             FROM inventory_labels il
             LEFT JOIN grns g ON il.grn_id = g.id
             LEFT JOIN locations l ON l.id = il.location_id
             WHERE il.id = ? AND il.item_id = ?`,
          )
          .get(line.lot_label_id, canonicalItemId) as any;

        if (!lbl) {
          throw new WarehouseDomainError(404, "LOT_LABEL_NOT_FOUND", `Label lot '${line.lot_label_id}' tidak ditemukan.`);
        }
        if (Number(lbl.iqc_verified) === 0 || String(lbl.qc_status || "").toUpperCase() === "REJECTED" || String(lbl.location_type || "").toLowerCase() === "quarantine") {
          throw new WarehouseDomainError(
            400,
            "QUARANTINED_LOT_BLOCKED",
            `Lot '${line.lot_label_id}' masih berada dalam karantina / belum lolos IQC dan tidak boleh dikeluarkan ke produksi.`,
          );
        }
        if (Number(lbl.current_qty || 0) + 1e-6 < qty) {
          throw new WarehouseDomainError(
            400,
            "INSUFFICIENT_LOT_QTY",
            `Stok pada label lot '${line.lot_label_id}' tidak mencukupi (${lbl.current_qty} < ${qty}).`,
          );
        }
        targetDb
          .prepare(`UPDATE inventory_labels SET current_qty = MAX(0, current_qty - ?) WHERE id = ?`)
          .run(qty, line.lot_label_id);
        if (lbl.location_id) {
          resolvedSourceLoc = lbl.location_id;
        }
      }

      // Deduct from project ACTIVE reservations first, then from Free Stock
      const inv = targetDb
        .prepare(
          `SELECT COALESCE(free_stock, 0) as free_stock,
                  COALESCE(allocated_stock, 0) as allocated_stock,
                  COALESCE(reserved_qty, 0) as reserved_qty,
                  COALESCE(physical_qty, 0) as physical_qty
           FROM inventory WHERE item_id = ?`,
        )
        .get(canonicalItemId) as any;

      if (!inv) {
        throw new WarehouseDomainError(400, "INSUFFICIENT_WAREHOUSE_STOCK", `Stok gudang untuk [${item.item_code}] kosong.`);
      }

      const activeResRows = targetDb
        .prepare(
          `SELECT id, qty FROM inventory_reservations
           WHERE project_id = ? AND item_id = ? AND status = 'ACTIVE'
           ORDER BY rowid ASC`,
        )
        .all(projectId, canonicalItemId) as Array<{ id: string; qty: number }>;

      const activeReservedSum = activeResRows.reduce((s, r) => s + Math.max(0, Number(r.qty || 0)), 0);
      const takeFromReserved = Math.min(qty, activeReservedSum);
      const takeFromFree = Math.max(0, Number((qty - takeFromReserved).toFixed(4)));

      if (takeFromFree > 0 && Number(inv.free_stock || 0) + 1e-6 < takeFromFree) {
        throw new WarehouseDomainError(
          400,
          "INSUFFICIENT_WAREHOUSE_STOCK",
          `Stok gudang tidak cukup untuk [${item.item_code}] ${item.name} (butuh ${qty}, tereservasi ${activeReservedSum}, bebas ${inv.free_stock}).`,
        );
      }

      const invUpd = targetDb
        .prepare(
          `UPDATE inventory
           SET physical_qty = physical_qty - ?,
               allocated_stock = MAX(0, COALESCE(allocated_stock, 0) - ?),
               reserved_qty = MAX(0, COALESCE(reserved_qty, 0) - ?),
               free_stock = free_stock - ?,
               available_qty = MAX(0, COALESCE(available_qty, free_stock) - ?)
           WHERE item_id = ? AND physical_qty >= ? AND free_stock >= ?`,
        )
        .run(
          qty,
          takeFromReserved,
          takeFromReserved,
          takeFromFree,
          takeFromFree,
          canonicalItemId,
          qty - 1e-6,
          takeFromFree - 1e-6,
        );

      if (invUpd.changes === 0) {
        throw new WarehouseDomainError(
          409,
          "CONCURRENT_STOCK_CONFLICT",
          `Stok fisik [${item.item_code}] berubah secara konkuren atau tidak mencukupi.`,
        );
      }

      // Consume active reservations proportionally
      let remRes = takeFromReserved;
      for (const rRow of activeResRows) {
        if (remRes <= 1e-6) break;
        const rQty = Math.max(0, Number(rRow.qty || 0));
        if (rQty <= remRes + 1e-6) {
          targetDb.prepare(`UPDATE inventory_reservations SET status = 'ISSUED' WHERE id = ?`).run(rRow.id);
          remRes -= rQty;
        } else {
          targetDb
            .prepare(`UPDATE inventory_reservations SET qty = ? WHERE id = ?`)
            .run(Number((rQty - remRes).toFixed(4)), rRow.id);
          targetDb
            .prepare(
              `INSERT INTO inventory_reservations (id, item_id, project_id, spk_id, qty, status)
               VALUES (?, ?, ?, ?, ?, 'ISSUED')`,
            )
            .run(
              `RES-ISS-${crypto.randomUUID().slice(0, 8)}`,
              canonicalItemId,
              projectId,
              project.spk_number || projectId,
              Number(remRes.toFixed(4)),
            );
          remRes = 0;
        }
      }

      // Deduct location stock if locations table is active
      adjustLocationStockDelta(targetDb, {
        itemId: canonicalItemId,
        preferredLocationId: resolvedSourceLoc,
        fallbackLocationIds: ["LOC-MAIN-STORAGE", "MAIN"],
        delta: -qty,
      });

      const floorLocationId = resolveLocationId(targetDb, [
        line.floor_location_id,
        "LOC-MAIN-WIP",
      ]);

      const movId = `MOV-ISS-${crypto.randomUUID().slice(0, 10).toUpperCase()}`;
      targetDb
        .prepare(
          `INSERT INTO stock_movements (
             id, item_id, project_id, type, qty, reference_id, recorded_by,
             from_location_id, to_location_id, reason_code
           ) VALUES (?, ?, ?, 'CONSUMPTION', ?, ?, ?, ?, ?, 'TERMINAL_ISSUE_TO_PROJECT')`,
        )
        .run(
          movId,
          canonicalItemId,
          projectId,
          qty,
          commandId,
          actor,
          resolvedSourceLoc,
          floorLocationId,
        );

      const eventId = `SFME-${crypto.randomUUID()}`;
      targetDb
        .prepare(
          `INSERT INTO shopfloor_material_events (
             id, project_id, item_id, wot_id, bop_id, station_id,
             event_type, uom, quantity_minor, qty,
             terminal_id, source_location_id, floor_location_id, lot_label_id,
             stock_movement_id, source_command_id, source_line_no,
             evidence_class, actor, notes
           ) VALUES (?, ?, ?, ?, ?, ?, 'WAREHOUSE_TERMINAL_ISSUED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TERMINAL_VERIFIED', ?, ?)`,
        )
        .run(
          eventId,
          projectId,
          canonicalItemId,
          line.wot_id || null,
          line.bop_id || bomRow?.bop_process_id || null,
          line.station_id || bomRow?.station_id || null,
          uom,
          qtyMinor,
          qty,
          terminalId,
          resolvedSourceLoc || "WH-MAIN",
          floorLocationId || "FLOOR-WIP",
          line.lot_label_id || null,
          movId,
          commandId,
          idx + 1,
          actor,
          input.notes || `Physical handoff confirmed at terminal ${terminalId}`,
        );

      const balance = recomputeProjectFloorBalanceForItem(targetDb, projectId, canonicalItemId, uom);

      try {
        targetDb
          .prepare(`INSERT INTO material_dispatches (id, project_id, bop_step_id, bom_id, item_id, station_id, dispatch_qty, dispatched_by, received_by_production, received_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, 'RECEIVED_BY_PRODUCTION')`)
          .run(
            `MDSP-${crypto.randomUUID().slice(0, 8)}`,
            projectId,
            line.bop_id || bomRow?.bop_process_id || null,
            bomRow?.id || line.bom_id || null,
            canonicalItemId,
            line.station_id || bomRow?.station_id || null,
            qty,
            actor,
            actor,
          );
      } catch {}

      try {
        if (bomRow?.id) {
          const totalDelivered = balance.issuedMinor - balance.returnedMinor;
          targetDb
            .prepare(`UPDATE boms SET received_by_production = ? WHERE id = ?`)
            .run(Math.max(0, totalDelivered / 1000), bomRow.id);
        }
      } catch {}

      totalIssuedCost += qty * Number(item.unit_price || 0);
      issuedResults.push({
        event_id: eventId,
        movement_id: movId,
        item_id: canonicalItemId,
        item_code: item.item_code,
        item_name: item.name,
        qty,
        uom,
        balance,
      });
    }

    if (totalIssuedCost > 0) {
      try {
        postMaterialIssuanceJournal(targetDb, {
          project_id: projectId,
          spk_number: project.spk_number || projectId,
          material_cost: Math.round(totalIssuedCost),
          reference_id: commandId,
          item_summary: issuedResults.map((r) => `${r.item_code} x${r.qty}`).join(", ").slice(0, 120),
          user: actor,
        });
      } catch (jeErr: any) {
        if (String(jeErr?.message || "").includes("PERIOD")) throw jeErr;
      }
    }

    responsePayload = {
      ok: true,
      success: true,
      command_id: commandId,
      project_id: projectId,
      terminal_id: terminalId,
      issued_lines: issuedResults,
      status: "PHYSICAL_HANDOFF_CONFIRMED",
    };

    storeCommandReceipt(
      targetDb,
      commandId,
      "WAREHOUSE_TERMINAL_ISSUE_TO_PROJECT",
      { project_id: projectId, terminal_id: terminalId, lines: input.lines },
      200,
      responsePayload,
      actor,
    );
  });

  tx.immediate();

  // Strictly post-commit targeted NDP & WOT readiness re-evaluation (only if not replayed)
  const ndpResult = !replayed
    ? onProjectMaterialChanged(projectId, Array.from(affectedItemIds), actor, targetDb)
    : { resolvedNdpIds: [] };

  return {
    ...responsePayload,
    replayed,
    resolved_shortage_ndp_ids: ndpResult.resolvedNdpIds,
  };
}

/**
 * Authoritative Warehouse Terminal RETURN_FROM_PROJECT transaction:
 * Only allows returning unclaimed `free_floor_minor` back to warehouse storage.
 * Already claimed or consumed material CANNOT be returned (prevents negative floor balances).
 */
export function confirmProjectMaterialReturn(
  input: {
    project_id: string;
    terminal_id: string;
    actor: string;
    command_id?: string;
    item_id: string;
    qty: number;
    uom?: string;
    to_location_id?: string | null;
    notes?: string;
  },
  targetDb: Database.Database = defaultDb,
) {
  const projectId = String(input.project_id || "").trim();
  const terminalId = String(input.terminal_id || "WH-TERM-RET").trim();
  const actor = String(input.actor || "WAREHOUSE_TERMINAL").trim();
  const commandId = String(input.command_id || "").trim() || `WH-RET-${crypto.randomUUID()}`;
  const qty = Number(input.qty || 0);

  if (!projectId) {
    throw new WarehouseDomainError(400, "PROJECT_REQUIRED", "Project ID wajib diisi untuk retur material.");
  }
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new WarehouseDomainError(400, "INVALID_QTY", "Kuantitas retur harus > 0.");
  }

  let responsePayload: any = null;
  let replayed = false;

  const tx = targetDb.transaction(() => {
    const existingReceipt = lookupCommandReceipt<any>(
      targetDb,
      commandId,
      "WAREHOUSE_TERMINAL_RETURN_FROM_PROJECT",
      { project_id: projectId, item_id: input.item_id, qty },
    );
    if (existingReceipt) {
      responsePayload = existingReceipt.body;
      replayed = true;
      return;
    }

    const project = targetDb
      .prepare(`SELECT id, status FROM projects WHERE id = ?`)
      .get(projectId) as { id: string; status: string } | undefined;
    if (!project) throw new WarehouseDomainError(404, "PROJECT_NOT_FOUND", "Project tidak ditemukan.");
    if (["FINISHED", "CLOSED", "CANCELLED"].includes(String(project.status || "").toUpperCase())) {
      throw new WarehouseDomainError(400, "PROJECT_INACTIVE", "Tidak dapat melakukan retur untuk proyek yang sudah selesai.");
    }

    const item = targetDb
      .prepare(`SELECT id, item_code, name, uom FROM items WHERE id = ? OR item_code = ? LIMIT 1`)
      .get(input.item_id, input.item_id) as any;
    if (!item) throw new WarehouseDomainError(404, "ITEM_NOT_FOUND", "Item tidak ditemukan.");

    const uom = input.uom || item.uom || "PCS";
    const qtyMinor = Math.max(1, toMinorUnits(qty, uom));
    const currentBal = recomputeProjectFloorBalanceForItem(targetDb, projectId, item.id, uom);

    if (currentBal.freeFloorMinor < qtyMinor) {
      throw new WarehouseDomainError(
        409,
        "FLOOR_BALANCE_CLAIMED_OR_INSUFFICIENT",
        `Tidak dapat meretur ${qty} ${uom} [${item.item_code}] karena saldo bebas di floor hanya ${(currentBal.freeFloorMinor / 1000).toFixed(4)} ${uom} (sisa sudah diklaim WOT atau dikonsumsi).`,
      );
    }

    const fromLocationId = resolveLocationId(targetDb, ["LOC-MAIN-WIP"]);
    const toLocationId = resolveLocationId(targetDb, [input.to_location_id, "LOC-MAIN-STORAGE", "MAIN"]);

    targetDb
      .prepare(
        `UPDATE inventory
         SET physical_qty = COALESCE(physical_qty, 0) + ?,
             free_stock = COALESCE(free_stock, 0) + ?,
             available_qty = COALESCE(available_qty, 0) + ?
         WHERE item_id = ?`,
      )
      .run(qty, qty, qty, item.id);

    adjustLocationStockDelta(targetDb, {
      itemId: item.id,
      preferredLocationId: toLocationId,
      fallbackLocationIds: ["LOC-MAIN-STORAGE", "MAIN"],
      delta: qty,
    });

    const movId = `MOV-RET-${crypto.randomUUID().slice(0, 10).toUpperCase()}`;
    targetDb
      .prepare(
        `INSERT INTO stock_movements (
           id, item_id, project_id, type, qty, reference_id, recorded_by,
           from_location_id, to_location_id, reason_code
         ) VALUES (?, ?, ?, 'RETURN', ?, ?, ?, ?, ?, 'TERMINAL_RETURN_FROM_PROJECT')`,
      )
      .run(movId, item.id, projectId, qty, commandId, actor, fromLocationId, toLocationId);

    const eventId = `SFME-${crypto.randomUUID()}`;
    targetDb
      .prepare(
        `INSERT INTO shopfloor_material_events (
           id, project_id, item_id, event_type, uom, quantity_minor, qty,
           terminal_id, source_location_id, floor_location_id, stock_movement_id,
           source_command_id, source_line_no, evidence_class, actor, notes
         ) VALUES (?, ?, ?, 'RETURNED', ?, ?, ?, ?, ?, ?, ?, ?, 1, 'TERMINAL_VERIFIED', ?, ?)`,
      )
      .run(
        eventId,
        projectId,
        item.id,
        uom,
        qtyMinor,
        qty,
        terminalId,
        toLocationId || "WH-MAIN",
        fromLocationId || "FLOOR-WIP",
        movId,
        commandId,
        actor,
        input.notes || "Returned unused floor material to warehouse",
      );

    const updatedBal = recomputeProjectFloorBalanceForItem(targetDb, projectId, item.id, uom);

    responsePayload = {
      ok: true,
      success: true,
      command_id: commandId,
      event_id: eventId,
      movement_id: movId,
      project_id: projectId,
      item_id: item.id,
      returned_qty: qty,
      balance: updatedBal,
    };

    storeCommandReceipt(
      targetDb,
      commandId,
      "WAREHOUSE_TERMINAL_RETURN_FROM_PROJECT",
      { project_id: projectId, item_id: input.item_id, qty },
      200,
      responsePayload,
      actor,
    );
  });

  tx.immediate();
  return { ...responsePayload, replayed };
}
