import crypto from "crypto";
import type Database from "better-sqlite3";
import defaultDb from "../../db/database.ts";
import { toMinorUnits } from "../../domain/manufacturing/quantity.ts";

export type LegacyEvidenceClass = "CLASS_A" | "CLASS_B" | "CLASS_C";

export interface ProjectReconciliationAuditResult {
  projectId: string;
  classAReconciledCount: number;
  classBQuarantinedCount: number;
  classCQuarantinedCount: number;
  pendingQueueCount: number;
  strictEnforcementMode: string;
}

/**
 * Classifies and safely reconciles pre-existing supply/WIP evidence on a project:
 * - Class A (strong physical proof: verified stock_movements ISSUE_TO_WIP, received material_dispatches
 *   from warehouse, or completed lot_routing_executions / wip_movements with verifiable WOT/BOP links):
 *   Auto-seeded into canonical `shopfloor_material_events` / `project_floor_balance` or `wip_transfer_events`
 *   with `evidence_class = 'RECONCILED_LEGACY_CLASS_A'`.
 * - Class B (ambiguous legacy completion without movement trail or unverified IN_TRANSIT dispatch):
 *   Placed in `legacy_reconciliation_queue` as `PENDING_OPERATOR_VERIFICATION`.
 * - Class C (proxy-only PR/PO/inventory_reservations without physical warehouse issue):
 *   Recorded in `legacy_reconciliation_queue` as `CLASS_C` requiring physical warehouse terminal issue
 *   or supervisor rejection (does NOT unlock execution).
 */
export function reconcileLegacyProjectEvidence(
  projectId: string,
  targetDb: Database.Database = defaultDb,
): ProjectReconciliationAuditResult {
  const project = targetDb
    .prepare("SELECT id, strict_enforcement_mode FROM projects WHERE id = ?")
    .get(projectId) as { id: string; strict_enforcement_mode?: string } | undefined;

  if (!project) {
    throw new Error(`Project '${projectId}' not found for reconciliation.`);
  }

  let classAReconciledCount = 0;
  let classBQuarantinedCount = 0;
  let classCQuarantinedCount = 0;

  targetDb.transaction(() => {
    // 1. Inspect existing verified warehouse -> WIP stock_movements for this project (Class A)
    const verifiedMovements = targetDb
      .prepare(
        `SELECT sm.id, sm.item_id, sm.qty, sm.recorded_by, sm.created_at, COALESCE(i.uom, 'PCS') as uom
         FROM stock_movements sm
         LEFT JOIN items i ON i.id = sm.item_id
         WHERE sm.project_id = ? AND UPPER(sm.type) = 'ISSUE_TO_WIP' AND COALESCE(sm.qty, 0) > 0`,
      )
      .all(projectId) as any[];

    for (const mov of verifiedMovements) {
      const cmdId = `LEGACY-SM-${mov.id}`;
      const existingEvent = targetDb
        .prepare(
          `SELECT id FROM shopfloor_material_events
           WHERE source_command_id = ? AND source_line_no = 1 AND event_type = 'WAREHOUSE_TERMINAL_ISSUED'`,
        )
        .get(cmdId);

      if (!existingEvent) {
        const qtyMinor = Math.max(1, toMinorUnits(Number(mov.qty), mov.uom));
        targetDb
          .prepare(
            `INSERT INTO shopfloor_material_events (
               id, project_id, item_id, event_type, uom, quantity_minor, qty,
               terminal_id, source_location_id, floor_location_id, stock_movement_id,
               source_command_id, source_line_no, evidence_class, actor, notes, created_at
             ) VALUES (?, ?, ?, 'WAREHOUSE_TERMINAL_ISSUED', ?, ?, ?, 'LEGACY_RECON', 'WH-LEGACY', 'FLOOR-LEGACY', ?, ?, 1, 'RECONCILED_LEGACY_CLASS_A', ?, 'Auto-reconciled Class A from stock_movements ISSUE_TO_WIP', ?)`,
          )
          .run(
            `SFME-${crypto.randomUUID()}`,
            projectId,
            mov.item_id,
            mov.uom || "PCS",
            qtyMinor,
            Number(mov.qty),
            mov.id,
            cmdId,
            mov.recorded_by || "SYSTEM_MIGRATION",
            mov.created_at || new Date().toISOString(),
          );

        recomputeProjectFloorBalanceForItem(targetDb, projectId, mov.item_id, mov.uom || "PCS");

        targetDb
          .prepare(
            `INSERT OR IGNORE INTO legacy_reconciliation_queue (
               id, project_id, evidence_domain, evidence_class, item_id,
               legacy_source_table, legacy_source_id, proposed_qty, uom, reason,
               status, verified_by, verified_at, resolution_notes
             ) VALUES (?, ?, 'MATERIAL_FLOOR', 'CLASS_A', ?, 'stock_movements', ?, ?, ?, 'Verified ISSUE_TO_WIP movement migrated to canonical floor ledger', 'AUTO_RECONCILED', 'SYSTEM_MIGRATION', CURRENT_TIMESTAMP, 'Auto-reconciled Class A')`,
          )
          .run(
            `LRQ-${crypto.randomUUID()}`,
            projectId,
            mov.item_id,
            mov.id,
            Number(mov.qty),
            mov.uom || "PCS",
          );
        classAReconciledCount++;
      }
    }

    // 2. Inspect received material_dispatches that have NO corresponding stock_movement (Class B ambiguous)
    const dispatches = targetDb
      .prepare(
        `SELECT md.id, md.item_id, md.dispatch_qty, md.status, md.received_by_production, COALESCE(i.uom, 'PCS') as uom
         FROM material_dispatches md
         LEFT JOIN items i ON i.id = md.item_id
         WHERE md.project_id = ? AND COALESCE(md.dispatch_qty, 0) > 0`,
      )
      .all(projectId) as any[];

    for (const disp of dispatches) {
      const hasStockMovement = verifiedMovements.some((m) => m.item_id === disp.item_id);
      if (hasStockMovement) continue;

      const isReceived =
        String(disp.status || "").toUpperCase().includes("RECEIVED") &&
        Boolean(disp.received_by_production);
      const evClass: LegacyEvidenceClass = isReceived ? "CLASS_B" : "CLASS_C";
      const inserted = targetDb
        .prepare(
          `INSERT OR IGNORE INTO legacy_reconciliation_queue (
             id, project_id, evidence_domain, evidence_class, item_id,
             legacy_source_table, legacy_source_id, proposed_qty, uom, reason, status
           ) VALUES (?, ?, 'MATERIAL_FLOOR', ?, ?, 'material_dispatches', ?, ?, ?, ?, 'PENDING_OPERATOR_VERIFICATION')`,
        )
        .run(
          `LRQ-${crypto.randomUUID()}`,
          projectId,
          evClass,
          disp.item_id,
          disp.id,
          Number(disp.dispatch_qty),
          disp.uom || "PCS",
          isReceived
            ? "Legacy material_dispatch marked RECEIVED without stock_movement audit trail — requires Warehouse/Production verification"
            : `Legacy material_dispatch in status '${disp.status || "IN_TRANSIT"}' without physical handover confirmation`,
        );
      if (inserted.changes > 0) {
        if (evClass === "CLASS_B") classBQuarantinedCount++;
        else classCQuarantinedCount++;
      }
    }

    // 3. Inspect active inventory_reservations lacking floor issue events (Class C proxy-only)
    const reservations = targetDb
      .prepare(
        `SELECT ir.id, ir.item_id, ir.qty, ir.status, COALESCE(i.uom, 'PCS') as uom
         FROM inventory_reservations ir
         LEFT JOIN items i ON i.id = ir.item_id
         WHERE ir.project_id = ?
           AND UPPER(COALESCE(ir.status, 'ACTIVE')) IN ('ACTIVE', 'RESERVED', 'ALLOCATED')
           AND COALESCE(ir.qty, 0) > 0`,
      )
      .all(projectId) as any[];

    for (const resv of reservations) {
      const hasFloorEvent = targetDb
        .prepare(
          `SELECT 1 FROM shopfloor_material_events WHERE project_id = ? AND item_id = ? LIMIT 1`,
        )
        .get(projectId, resv.item_id);
      if (hasFloorEvent) continue;

      const inserted = targetDb
        .prepare(
          `INSERT OR IGNORE INTO legacy_reconciliation_queue (
             id, project_id, evidence_domain, evidence_class, item_id,
             legacy_source_table, legacy_source_id, proposed_qty, uom, reason, status
           ) VALUES (?, ?, 'MATERIAL_FLOOR', 'CLASS_C', ?, 'inventory_reservations', ?, ?, ?, 'Warehouse reservation proxy only (never physically issued via Warehouse Terminal)', 'PENDING_OPERATOR_VERIFICATION')`,
        )
        .run(
          `LRQ-${crypto.randomUUID()}`,
          projectId,
          resv.item_id,
          resv.id,
          Number(resv.qty),
          resv.uom || "PCS",
        );
      if (inserted.changes > 0) classCQuarantinedCount++;
    }

    // 4. Inspect legacy BOP steps with completed_qty > 0 but missing operation_executions / wip_transfer_events (Class B)
    const legacyBops = targetDb
      .prepare(
        `SELECT id, process_name, completed_qty
         FROM bill_of_processes
         WHERE project_id = ?
           AND UPPER(COALESCE(node_type, 'PROCESS')) NOT IN ('PRODUCT', 'START', 'END')
           AND COALESCE(completed_qty, 0) > 0`,
      )
      .all(projectId) as any[];

    for (const bop of legacyBops) {
      const hasExec = targetDb
        .prepare(
          `SELECT 1 FROM operation_executions WHERE project_id = ? AND bop_id = ? AND good_qty > 0 LIMIT 1`,
        )
        .get(projectId, bop.id);
      if (hasExec) continue;

      const inserted = targetDb
        .prepare(
          `INSERT OR IGNORE INTO legacy_reconciliation_queue (
             id, project_id, evidence_domain, evidence_class, bop_id,
             legacy_source_table, legacy_source_id, proposed_qty, uom, reason, status
           ) VALUES (?, ?, 'WIP_EXECUTION', 'CLASS_B', ?, 'bill_of_processes', ?, ?, 'UNIT', ?, 'PENDING_OPERATOR_VERIFICATION')`,
        )
        .run(
          `LRQ-${crypto.randomUUID()}`,
          projectId,
          bop.id,
          bop.id,
          Number(bop.completed_qty),
          `BOP '${bop.process_name}' has legacy completed_qty=${bop.completed_qty} without canonical operation_executions/QC ledger`,
        );
      if (inserted.changes > 0) classBQuarantinedCount++;
    }
  })();

  const pendingCountRow = targetDb
    .prepare(
      `SELECT COUNT(*) as cnt FROM legacy_reconciliation_queue
       WHERE project_id = ? AND status = 'PENDING_OPERATOR_VERIFICATION'`,
    )
    .get(projectId) as { cnt: number } | undefined;

  return {
    projectId,
    classAReconciledCount,
    classBQuarantinedCount,
    classCQuarantinedCount,
    pendingQueueCount: Number(pendingCountRow?.cnt || 0),
    strictEnforcementMode: project.strict_enforcement_mode || "STRICT",
  };
}

/**
 * Resolves a quarantined Class B/C item:
 * - APPROVE: promotes verified material or WIP quantity into canonical ledger (only allowed for Class B or physical confirmation).
 * - REJECT: clears quarantined ambiguity (Class C reservation proxy should be rejected so Warehouse issues physically).
 */
export function resolveLegacyQueueEntry(
  params: {
    queueId: string;
    action: "APPROVE" | "REJECT";
    actor?: string;
    verified_by?: string;
    notes?: string;
    db?: Database.Database;
  },
  explicitDb?: Database.Database,
) {
  const targetDb = explicitDb || params.db || defaultDb;
  const actor = params.actor || params.verified_by || "OPERATOR";
  const row = targetDb
    .prepare(`SELECT * FROM legacy_reconciliation_queue WHERE id = ?`)
    .get(params.queueId) as any;
  if (!row) {
    throw new Error("Reconciliation queue item not found.");
  }
  if (row.status !== "PENDING_OPERATOR_VERIFICATION") {
    return { ok: true, alreadyResolved: true, item: row };
  }

  targetDb.transaction(() => {
    if (params.action === "APPROVE") {
      if (row.evidence_domain === "MATERIAL_FLOOR" && row.item_id && Number(row.proposed_qty) > 0) {
        const uom = row.uom || "PCS";
        const qtyMinor = Math.max(1, toMinorUnits(Number(row.proposed_qty), uom));
        const cmdId = `LEGACY-VERIFY-${row.id}`;
        targetDb
          .prepare(
            `INSERT OR IGNORE INTO shopfloor_material_events (
               id, project_id, item_id, event_type, uom, quantity_minor, qty,
               terminal_id, source_location_id, floor_location_id,
               source_command_id, source_line_no, evidence_class, actor, notes
             ) VALUES (?, ?, ?, 'WAREHOUSE_TERMINAL_ISSUED', ?, ?, ?, 'LEGACY_VERIFIED', 'WH-RECON', 'FLOOR-RECON', ?, 1, 'VERIFIED_LEGACY_CLASS_B', ?, ?)`,
          )
          .run(
            `SFME-${crypto.randomUUID()}`,
            row.project_id,
            row.item_id,
            uom,
            qtyMinor,
            Number(row.proposed_qty),
            cmdId,
            actor,
            params.notes || "Operator verified physical balance on shop floor",
          );
        recomputeProjectFloorBalanceForItem(targetDb, row.project_id, row.item_id, uom);
      }

      targetDb
        .prepare(
          `UPDATE legacy_reconciliation_queue
           SET status = 'VERIFIED_APPROVED', verified_by = ?, verified_at = CURRENT_TIMESTAMP, resolution_notes = ?
           WHERE id = ?`,
        )
        .run(actor, params.notes || "Verified by supervisor", row.id);
    } else {
      targetDb
        .prepare(
          `UPDATE legacy_reconciliation_queue
           SET status = 'REJECTED_CLEARED', verified_by = ?, verified_at = CURRENT_TIMESTAMP, resolution_notes = ?
           WHERE id = ?`,
        )
        .run(actor, params.notes || "Rejected proxy record; awaiting physical Warehouse Terminal issue", row.id);
    }
  })();

  const updated = targetDb
    .prepare(`SELECT * FROM legacy_reconciliation_queue WHERE id = ?`)
    .get(row.id) as any;
  return { ok: true, alreadyResolved: false, status: updated?.status, item: updated };
}

/**
 * Deterministically rebuilds the materialized `project_floor_balance` row for `(projectId, itemId)`
 * from the append-only `shopfloor_material_events` and active `shopfloor_material_claims`.
 */
export function recomputeProjectFloorBalanceForItem(
  targetDb: Database.Database,
  projectId: string,
  itemId: string,
  uomFallback: string = "PCS",
) {
  const sums = targetDb
    .prepare(
      `SELECT
         COALESCE(MAX(uom), ?) as uom,
         COALESCE(SUM(CASE WHEN event_type = 'WAREHOUSE_TERMINAL_ISSUED' THEN quantity_minor ELSE 0 END), 0) as issued_minor,
         COALESCE(SUM(CASE WHEN event_type = 'RETURNED' THEN quantity_minor ELSE 0 END), 0) as returned_minor,
         COALESCE(SUM(CASE WHEN event_type = 'CONSUMED' THEN quantity_minor ELSE 0 END), 0) as consumed_minor,
         COALESCE(SUM(CASE WHEN event_type = 'SCRAPPED' THEN quantity_minor ELSE 0 END), 0) as scrapped_minor,
         COALESCE(SUM(CASE WHEN event_type = 'QUARANTINED' THEN quantity_minor ELSE 0 END), 0) as quarantined_minor,
         COALESCE(SUM(CASE WHEN event_type = 'HOLD_RELEASED' THEN quantity_minor ELSE 0 END), 0) as hold_released_minor,
         COALESCE(SUM(CASE WHEN event_type = 'REVERSED' THEN quantity_minor ELSE 0 END), 0) as reversed_minor,
         MAX(CASE WHEN event_type = 'WAREHOUSE_TERMINAL_ISSUED' THEN created_at ELSE NULL END) as last_issue_at,
         MAX(source_command_id) as last_cmd_id
       FROM shopfloor_material_events
       WHERE project_id = ? AND item_id = ?`,
    )
    .get(uomFallback, projectId, itemId) as any;

  const claimsRow = targetDb
    .prepare(
      `SELECT COALESCE(SUM(MAX(0, claimed_minor - consumed_minor)), 0) as active_claimed_minor
       FROM shopfloor_material_claims
       WHERE project_id = ? AND item_id = ? AND status = 'ACTIVE'`,
    )
    .get(projectId, itemId) as { active_claimed_minor: number } | undefined;

  const uom = sums?.uom || uomFallback;
  const issuedMinor = Number(sums?.issued_minor || 0);
  const returnedMinor = Number(sums?.returned_minor || 0);
  const consumedMinor = Number(sums?.consumed_minor || 0);
  const scrappedMinor = Number(sums?.scrapped_minor || 0);
  const netQuarantinedMinor = Math.max(
    0,
    Number(sums?.quarantined_minor || 0) - Number(sums?.hold_released_minor || 0),
  );
  const reversedMinor = Number(sums?.reversed_minor || 0);
  const activeClaimedMinor = Math.max(0, Number(claimsRow?.active_claimed_minor || 0));

  const physicalOnHandMinor = Math.max(
    0,
    issuedMinor - returnedMinor - consumedMinor - scrappedMinor - reversedMinor,
  );
  const freeFloorMinor = Math.max(
    0,
    physicalOnHandMinor - netQuarantinedMinor - activeClaimedMinor,
  );

  targetDb
    .prepare(
      `INSERT INTO project_floor_balance (
         project_id, item_id, uom, issued_minor, returned_minor, consumed_minor,
         scrapped_minor, quarantined_minor, active_claimed_minor, physical_on_hand_minor,
         free_floor_minor, last_terminal_issue_at, last_command_id, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(project_id, item_id) DO UPDATE SET
         uom = excluded.uom,
         issued_minor = excluded.issued_minor,
         returned_minor = excluded.returned_minor,
         consumed_minor = excluded.consumed_minor,
         scrapped_minor = excluded.scrapped_minor,
         quarantined_minor = excluded.quarantined_minor,
         active_claimed_minor = excluded.active_claimed_minor,
         physical_on_hand_minor = excluded.physical_on_hand_minor,
         free_floor_minor = excluded.free_floor_minor,
         last_terminal_issue_at = COALESCE(excluded.last_terminal_issue_at, project_floor_balance.last_terminal_issue_at),
         last_command_id = excluded.last_command_id,
         updated_at = CURRENT_TIMESTAMP`,
    )
    .run(
      projectId,
      itemId,
      uom,
      issuedMinor,
      returnedMinor,
      consumedMinor,
      scrappedMinor,
      netQuarantinedMinor,
      activeClaimedMinor,
      physicalOnHandMinor,
      freeFloorMinor,
      sums?.last_issue_at || null,
      sums?.last_cmd_id || null,
    );

  return {
    projectId,
    itemId,
    uom,
    issuedMinor,
    returnedMinor,
    consumedMinor,
    scrappedMinor,
    quarantinedMinor: netQuarantinedMinor,
    activeClaimedMinor,
    physicalOnHandMinor,
    freeFloorMinor,
  };
}
