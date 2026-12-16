import crypto from "crypto";
import type Database from "better-sqlite3";
import defaultDb from "../../db/database.ts";
import {
  fromMinorUnits,
  toMinorUnits,
  type ActualShopFloorSupply,
  type PlannedSupplySnapshot,
} from "../../domain/manufacturing/index.ts";
import { recomputeProjectFloorBalanceForItem } from "./legacyReconciliationService.ts";

/**
 * Loads strictly ACTUAL shop-floor supply from the canonical `project_floor_balance`
 * / `shopfloor_material_events` ledger. Warehouse free stock, active reservations,
 * and open POs are NEVER merged here — they are only surfaced in `proxyOnlyDetectedItems`
 * so the start gate gives explicit actionable blockers.
 */
export function getActualShopFloorSupply(
  projectId: string,
  targetDb: Database.Database = defaultDb,
): ActualShopFloorSupply {
  const balances = targetDb
    .prepare(
      `SELECT pfb.*, COALESCE(i.item_code, pfb.item_id) as item_code, COALESCE(i.name, pfb.item_id) as item_name, COALESCE(i.uom, pfb.uom, 'PCS') as resolved_uom
       FROM project_floor_balance pfb
       LEFT JOIN items i ON i.id = pfb.item_id
       WHERE pfb.project_id = ?`,
    )
    .all(projectId) as any[];

  const balanceByItem = new Map<string, any>();
  for (const row of balances) {
    balanceByItem.set(row.item_id, row);
  }

  // Detect any proxy-only items (reserved or open PO) that have 0 free floor balance
  const bomItems = targetDb
    .prepare(
      `SELECT b.item_id, i.item_code, i.name as item_name, COALESCE(i.uom, 'PCS') as uom
       FROM boms b
       JOIN items i ON b.item_id = i.id
       WHERE b.project_id = ?`,
    )
    .all(projectId) as any[];

  const proxyOnlyDetectedItems: Array<{ itemId: string; itemCode: string; proxyReason: string }> = [];

  for (const b of bomItems) {
    const bal = balanceByItem.get(b.item_id);
    if (bal && Number(bal.free_floor_minor || 0) > 0) continue;

    const activeRes = targetDb
      .prepare(
        `SELECT COALESCE(SUM(qty), 0) as qty
         FROM inventory_reservations
         WHERE project_id = ? AND item_id = ? AND UPPER(COALESCE(status, 'ACTIVE')) IN ('ACTIVE', 'RESERVED')`,
      )
      .get(projectId, b.item_id) as { qty: number } | undefined;

    if (Number(activeRes?.qty || 0) > 0) {
      proxyOnlyDetectedItems.push({
        itemId: b.item_id,
        itemCode: b.item_code,
        proxyReason: `Warehouse Reservation (${activeRes?.qty} ${b.uom}) belum di-Issue dari Terminal Gudang`,
      });
      continue;
    }

    const openPo = targetDb
      .prepare(
        `SELECT COALESCE(SUM(pri.qty), 0) as qty
         FROM pr_items pri
         JOIN purchase_requests pr ON pri.pr_id = pr.id
         WHERE pr.project_id = ? AND pri.item_id = ? AND pr.status NOT IN ('CANCELLED', 'REJECTED')`,
      )
      .get(projectId, b.item_id) as { qty: number } | undefined;

    if (Number(openPo?.qty || 0) > 0) {
      proxyOnlyDetectedItems.push({
        itemId: b.item_id,
        itemCode: b.item_code,
        proxyReason: `Dalam proses PR/PO (${openPo?.qty} ${b.uom}) — belum diterima & di-Issue ke Floor`,
      });
    }
  }

  return {
    _brand: "ACTUAL_SHOP_FLOOR_LEDGER",
    itemBalances: balances.map((b) => ({
      itemId: b.item_id,
      itemCode: b.item_code,
      itemName: b.item_name,
      uom: b.resolved_uom || b.uom || "PCS",
      issuedMinor: Number(b.issued_minor || 0),
      returnedMinor: Number(b.returned_minor || 0),
      consumedMinor: Number(b.consumed_minor || 0),
      scrappedMinor: Number(b.scrapped_minor || 0),
      quarantinedMinor: Number(b.quarantined_minor || 0),
      activeClaimedMinor: Number(b.active_claimed_minor || 0),
      freeFloorMinor: Number(b.free_floor_minor || 0),
    })),
    proxyOnlyDetectedItems,
  };
}

/**
 * Loads PLANNED supply snapshot (for PPIC / MRP planning simulations ONLY).
 * Type-incompatible with start gates.
 */
export function getPlannedSupplySnapshot(
  projectId: string,
  targetDb: Database.Database = defaultDb,
): PlannedSupplySnapshot {
  const warehouseFreeStock: Record<string, number> = {};
  const openPoQty: Record<string, number> = {};
  const expectedEtaDate: Record<string, string> = {};

  const invRows = targetDb
    .prepare(
      `SELECT DISTINCT b.item_id, COALESCE(inv.free_stock, inv.available_qty, 0) as free_stock
       FROM boms b
       LEFT JOIN inventory inv ON inv.item_id = b.item_id
       WHERE b.project_id = ?`,
    )
    .all(projectId) as Array<{ item_id: string; free_stock: number }>;

  for (const r of invRows) {
    warehouseFreeStock[r.item_id] = Math.max(0, Number(r.free_stock || 0));
  }

  const poRows = targetDb
    .prepare(
      `SELECT pri.item_id, COALESCE(SUM(pri.qty), 0) as po_qty, MIN(po.delivery_date) as eta_date
       FROM pr_items pri
       JOIN purchase_requests pr ON pri.pr_id = pr.id
       LEFT JOIN purchase_orders po ON pri.po_id = po.id
       WHERE pr.project_id = ?
         AND pr.status NOT IN ('CANCELLED', 'REJECTED')
         AND COALESCE(po.status, 'ISSUED') NOT IN ('CANCELLED', 'REJECTED', 'RECEIVED')
       GROUP BY pri.item_id`,
    )
    .all(projectId) as Array<{ item_id: string; po_qty: number; eta_date?: string }>;

  for (const r of poRows) {
    openPoQty[r.item_id] = Math.max(0, Number(r.po_qty || 0));
    if (r.eta_date) expectedEtaDate[r.item_id] = String(r.eta_date).slice(0, 10);
  }

  return {
    _brand: "PLANNED_SUPPLY_ONLY",
    warehouseFreeStock,
    openPoQty,
    expectedEtaDate,
  };
}

/**
 * Targeted post-commit NDP re-evaluation:
 * - Strictly resolves ONLY NDPs with `reason_category = 'MATERIAL_SHORTAGE'` on the target project
 *   whose affected item(s) now have verified floor balance > 0 (or sufficient required qty).
 * - NEVER resolves MACHINE_BREAKDOWN, QUALITY_REWORK, MANPOWER, or MANUAL NDPs.
 * - NEVER blindly forces BOP steps or stations directly into 'RUNNING'.
 */
export function onProjectMaterialChanged(
  projectId: string,
  affectedItemIds: string[],
  actor: string,
  targetDb: Database.Database = defaultDb,
): { resolvedNdpIds: string[] } {
  if (!projectId) return { resolvedNdpIds: [] };

  // Ensure materialized balance is synced for any affected items
  for (const itemId of affectedItemIds) {
    if (!itemId) continue;
    const itemMeta = targetDb.prepare("SELECT uom FROM items WHERE id = ?").get(itemId) as { uom?: string } | undefined;
    recomputeProjectFloorBalanceForItem(targetDb, projectId, itemId, itemMeta?.uom || "PCS");
  }

  const itemSet = new Set(affectedItemIds.filter(Boolean));
  const shortageNdps = targetDb
    .prepare(
      `SELECT id, ndp_code, affected_item_id, reason_category, status
       FROM notice_to_down_processes
       WHERE project_id = ?
         AND status IN ('BLOCKED_PENDING_PROCUREMENT', 'ACTIVE')
         AND UPPER(COALESCE(reason_category, '')) = 'MATERIAL_SHORTAGE'`,
    )
    .all(projectId) as Array<{
      id: string;
      ndp_code?: string;
      affected_item_id?: string | null;
      reason_category: string;
      status: string;
    }>;

  const resolvedNdpIds: string[] = [];
  const now = new Date().toISOString();

  for (const ndp of shortageNdps) {
    // If specific items changed and NDP points to another item, skip it
    if (ndp.affected_item_id && itemSet.size > 0 && !itemSet.has(ndp.affected_item_id)) {
      continue;
    }

    // Verify canonical ledger actually has positive physical floor balance for the NDP item (or all project items)
    let isPhysicallySatisfied = false;
    if (ndp.affected_item_id) {
      const bal = targetDb
        .prepare(
          `SELECT physical_on_hand_minor, free_floor_minor
           FROM project_floor_balance
           WHERE project_id = ? AND item_id = ?`,
        )
        .get(projectId, ndp.affected_item_id) as { physical_on_hand_minor: number; free_floor_minor: number } | undefined;
      isPhysicallySatisfied = Number(bal?.physical_on_hand_minor || 0) > 0;
    } else {
      const anyFloor = targetDb
        .prepare(
          `SELECT COUNT(*) as cnt
           FROM project_floor_balance
           WHERE project_id = ? AND physical_on_hand_minor > 0`,
        )
        .get(projectId) as { cnt: number } | undefined;
      isPhysicallySatisfied = Number(anyFloor?.cnt || 0) > 0;
    }

    if (!isPhysicallySatisfied) continue;

    targetDb
      .prepare(
        `UPDATE notice_to_down_processes
         SET status = 'RESOLVED',
             resolved_by = ?,
             resolved_at = ?,
             resumed_at = ?,
             resolution_notes = COALESCE(resolution_notes, '') || ' [Targeted Resolution: Verified Floor Material Issue]'
         WHERE id = ? AND status IN ('BLOCKED_PENDING_PROCUREMENT', 'ACTIVE') AND UPPER(COALESCE(reason_category, '')) = 'MATERIAL_SHORTAGE'`,
      )
      .run(actor || "WAREHOUSE_TERMINAL", now, now, ndp.id);
    resolvedNdpIds.push(ndp.id);
  }

  return { resolvedNdpIds };
}

/**
 * Evaluates comprehensive Material Readiness for a manufacturing project:
 * strictly uses `project_floor_balance` (from canonical Warehouse Terminal ledger)
 * for floor readiness, while surfacing Warehouse Free Stock / Reservations / Open POs
 * clearly as Planned/Warehouse Supply only.
 */
export function evaluateProjectMaterialReadiness(
  projectId: string,
  targetDb: Database.Database = defaultDb,
) {
  const projectRow = targetDb
    .prepare(`SELECT id, name, qty, lot_size, spk_number, strict_enforcement_mode FROM projects WHERE id = ?`)
    .get(projectId) as any;
  const totalProjectQty = Math.max(1, Number(projectRow?.qty) || 1);
  const defaultLotSize = Math.max(1, Number(projectRow?.lot_size) || Math.min(10, totalProjectQty));

  const allSteps = targetDb
    .prepare(
      `SELECT id, process_name, step_sequence, station_id, completed_qty, status,
              COALESCE(NULLIF(material_allocations, '[]'), bom_allocations, '[]') as material_allocations,
              bom_allocations
       FROM bill_of_processes
       WHERE project_id = ? AND (node_type IS NULL OR UPPER(node_type) NOT IN ('PRODUCT', 'START', 'END'))
       ORDER BY step_sequence ASC`,
    )
    .all(projectId) as any[];

  const firstBopStep = allSteps[0] || null;

  const bomItems = targetDb
    .prepare(
      `SELECT b.id as bom_id, b.item_id, b.required_qty, b.dimension, b.spec,
              COALESCE(b.received_by_production, 0) as received_by_production,
              b.bop_process_id, b.station_id,
              COALESCE(b.engineering_concession_type, 'NONE') as engineering_concession_type,
              b.substitute_item_id, b.substitute_item_code, b.substitute_item_name,
              COALESCE(b.substitute_qty_supplied, 0) as substitute_qty_supplied,
              COALESCE(b.deferred_status, 'NONE') as deferred_status,
              b.concession_notes, b.concession_authorized_by, b.concession_authorized_at,
              i.item_code, i.name as item_name, COALESCE(i.uom, 'PCS') as uom,
              COALESCE(inv.free_stock, inv.available_qty, 0) as free_stock,
              COALESCE(inv.reserved_qty, inv.allocated_stock, 0) as item_reserved_qty
       FROM boms b
       JOIN items i ON b.item_id = i.id
       LEFT JOIN inventory inv ON b.item_id = inv.item_id
       WHERE b.project_id = ?`,
    )
    .all(projectId) as any[];

  const floorRows = targetDb
    .prepare(`SELECT * FROM project_floor_balance WHERE project_id = ?`)
    .all(projectId) as any[];
  const floorByItem = new Map(floorRows.map((r) => [r.item_id, r]));

  const quarantineRow = targetDb
    .prepare(
      `SELECT COUNT(*) as cnt FROM legacy_reconciliation_queue
       WHERE project_id = ? AND status = 'PENDING_OPERATOR_VERIFICATION'`,
    )
    .get(projectId) as { cnt: number } | undefined;

  const itemsStatus = bomItems.map((b) => {
    const uom = b.uom || "PCS";
    const reqQty = Number(((Number(b.required_qty) || 0) * totalProjectQty).toFixed(4));

    let pouStep: any = null;
    if (b.bop_process_id) {
      pouStep = allSteps.find((s) => s.id === b.bop_process_id);
    }
    if (!pouStep) {
      const matchedByAlloc = allSteps.find((s) => {
        const allocText = String(s.material_allocations || "[]");
        return allocText.includes(b.bom_id) || allocText.includes(b.item_id) || allocText.includes(b.item_code);
      });
      pouStep = matchedByAlloc || firstBopStep;
    }

    const pouBopId = pouStep?.id || b.bop_process_id || null;
    const pouProcessName = pouStep?.process_name || "Step #01 (Primary Fabrication)";
    const pouStepSequence = Number(pouStep?.step_sequence) || 1;
    const pouStationId = b.station_id || pouStep?.station_id || null;

    // CANONICAL FLOOR LEDGER ONLY
    const fBal = floorByItem.get(b.item_id);
    const issuedFloorQty = fBal ? fromMinorUnits(Number(fBal.issued_minor || 0), uom) : 0;
    const returnedFloorQty = fBal ? fromMinorUnits(Number(fBal.returned_minor || 0), uom) : 0;
    const consumedFloorQty = fBal ? fromMinorUnits(Number(fBal.consumed_minor || 0), uom) : 0;
    const scrappedFloorQty = fBal ? fromMinorUnits(Number(fBal.scrapped_minor || 0), uom) : 0;
    const activeClaimedQty = fBal ? fromMinorUnits(Number(fBal.active_claimed_minor || 0), uom) : 0;
    const physicalOnHandQty = fBal ? fromMinorUnits(Number(fBal.physical_on_hand_minor || 0), uom) : 0;
    const freeFloorQty = fBal ? fromMinorUnits(Number(fBal.free_floor_minor || 0), uom) : 0;

    // Net Delivered to floor = Issued - Returned (never inflated by MAX or reservations!)
    const netDeliveredToFloorQty = Math.max(0, Number((issuedFloorQty - returnedFloorQty).toFixed(4)));
    const substituteQtySupplied = Math.max(0, Number(b.substitute_qty_supplied) || 0);
    const effectiveSuppliedQty = Number((netDeliveredToFloorQty + substituteQtySupplied).toFixed(4));

    // Planned / Warehouse context ONLY (strictly separated from floor readiness)
    const resRow = targetDb
      .prepare(
        `SELECT COALESCE(SUM(qty), 0) as reserved_qty
         FROM inventory_reservations
         WHERE project_id = ? AND item_id = ? AND status = 'ACTIVE'`,
      )
      .get(projectId, b.item_id) as { reserved_qty: number } | undefined;

    const prRow = targetDb
      .prepare(
        `SELECT COALESCE(SUM(pri.qty), 0) as pr_qty,
                GROUP_CONCAT(DISTINCT pr.pr_number) as pr_numbers
         FROM pr_items pri
         JOIN purchase_requests pr ON pri.pr_id = pr.id
         WHERE pr.project_id = ? AND pri.item_id = ? AND pr.status NOT IN ('CANCELLED', 'REJECTED')`,
      )
      .get(projectId, b.item_id) as any;

    const activeReservedQty = Number(resRow?.reserved_qty || 0);
    const prQty = Number(prRow?.pr_qty || 0);
    const freeStock = Math.max(0, Number(b.free_stock || 0));

    const totalAvailableInWarehouseNow = activeReservedQty + freeStock;
    const totalWarehouseCoverage = effectiveSuppliedQty + totalAvailableInWarehouseNow;
    const unsuppliedToFloorQty = Math.max(0, Number((reqQty - effectiveSuppliedQty).toFixed(4)));
    const availableInWarehouseToIssue = Math.min(unsuppliedToFloorQty, totalAvailableInWarehouseNow);
    const uncoveredShortage = Math.max(0, reqQty - Math.max(effectiveSuppliedQty, activeReservedQty + substituteQtySupplied));
    const netDeficitAfterFree = Math.max(0, reqQty - totalWarehouseCoverage);

    const concessionType = String(b.engineering_concession_type || "NONE").toUpperCase();
    const deferredStatus = String(b.deferred_status || "NONE").toUpperCase();
    const isDeferredOpen = concessionType === "DEFERRED_FITMENT" && deferredStatus === "OPEN_DEBT";
    const isDeferredVerified = concessionType === "DEFERRED_FITMENT" && deferredStatus === "INSTALLED_VERIFIED";

    const rawProducibleUnits =
      reqQty <= 0
        ? totalProjectQty
        : Math.min(totalProjectQty, Math.floor(((effectiveSuppliedQty + 1e-6) / reqQty) * totalProjectQty));

    const effectiveStepProducibleUnits =
      isDeferredOpen || isDeferredVerified ? totalProjectQty : rawProducibleUnits;

    const waveCoveragePct =
      reqQty <= 0 ? 100 : Math.min(100, Math.round((effectiveSuppliedQty / reqQty) * 100));

    const scmStage:
      | "SUPPLIED_TO_FLOOR"
      | "PARTIAL_WAVE_SUPPLIED"
      | "DEFERRED_BYPASS_ACTIVE"
      | "READY_IN_WAREHOUSE_TO_ISSUE"
      | "AWAITING_PROCUREMENT_GRN" =
      reqQty <= 0 || effectiveSuppliedQty >= reqQty || isDeferredVerified
        ? "SUPPLIED_TO_FLOOR"
        : isDeferredOpen
        ? "DEFERRED_BYPASS_ACTIVE"
        : effectiveSuppliedQty > 0
        ? "PARTIAL_WAVE_SUPPLIED"
        : totalWarehouseCoverage >= reqQty || availableInWarehouseToIssue > 0
        ? "READY_IN_WAREHOUSE_TO_ISSUE"
        : "AWAITING_PROCUREMENT_GRN";

    return {
      bom_id: b.bom_id,
      item_id: b.item_id,
      item_code: b.item_code,
      item_name: b.item_name,
      uom,
      required_qty: reqQty,
      required_per_unit_qty: Number(b.required_qty || 0),
      reserved_qty: activeReservedQty,
      supplied_to_floor_qty: netDeliveredToFloorQty,
      actual_floor_balance: {
        issued_qty: issuedFloorQty,
        returned_qty: returnedFloorQty,
        consumed_qty: consumedFloorQty,
        scrapped_qty: scrappedFloorQty,
        physical_on_hand_qty: physicalOnHandQty,
        active_claimed_qty: activeClaimedQty,
        free_floor_qty: freeFloorQty,
        last_terminal_issue_at: fBal?.last_terminal_issue_at || null,
      },
      planned_warehouse_supply: {
        active_reserved_qty: activeReservedQty,
        free_stock: freeStock,
        pr_ordered_qty: prQty,
        available_in_warehouse_to_issue: Number(availableInWarehouseToIssue.toFixed(4)),
      },
      substitute_item_id: b.substitute_item_id || null,
      substitute_item_code: b.substitute_item_code || null,
      substitute_item_name: b.substitute_item_name || null,
      substitute_qty_supplied: substituteQtySupplied,
      effective_supplied_qty: effectiveSuppliedQty,
      unsupplied_to_floor_qty: unsuppliedToFloorQty,
      available_in_warehouse_to_issue: Number(availableInWarehouseToIssue.toFixed(4)),
      available_stock: Number(totalAvailableInWarehouseNow.toFixed(4)),
      shortage_to_floor_qty: unsuppliedToFloorQty,
      consumed_backflush_qty: Number((consumedFloorQty + scrappedFloorQty).toFixed(4)),
      remaining_wip_floor_qty: freeFloorQty,
      free_stock: freeStock,
      pr_ordered_qty: prQty,
      pr_numbers: prRow?.pr_numbers || null,
      uncovered_shortage: uncoveredShortage,
      net_deficit_to_procure: Math.max(0, netDeficitAfterFree - prQty),
      bop_process_id: pouBopId,
      bop_process_name: pouProcessName,
      bop_step_sequence: pouStepSequence,
      station_id: pouStationId,
      engineering_concession_type: concessionType,
      deferred_status: deferredStatus,
      concession_notes: b.concession_notes || null,
      concession_authorized_by: b.concession_authorized_by || null,
      concession_authorized_at: b.concession_authorized_at || null,
      wave_coverage_pct: waveCoveragePct,
      raw_producible_units: rawProducibleUnits,
      max_producible_units: effectiveStepProducibleUnits,
      scm_stage: scmStage,
      status:
        scmStage === "SUPPLIED_TO_FLOOR"
          ? "SUPPLIED_TO_FLOOR"
          : scmStage === "DEFERRED_BYPASS_ACTIVE"
          ? "DEFERRED_FITMENT_OPEN"
          : scmStage === "PARTIAL_WAVE_SUPPLIED"
          ? "PARTIAL_WAVE_SUPPLIED"
          : activeReservedQty >= reqQty
          ? "RESERVED_IN_WAREHOUSE_NOT_ISSUED"
          : totalWarehouseCoverage >= reqQty
          ? "AVAILABLE_TO_RESERVE"
          : prQty >= netDeficitAfterFree
          ? "PR_IN_PROCUREMENT"
          : "SHORTAGE_UNCOVERED",
    };
  });

  const processProducibleQuotas: Record<string, any> = {};

  allSteps.forEach((step, idx) => {
    const stepSeq = Number(step.step_sequence) || idx + 1;
    const stepCompletedQty = Number(step.completed_qty) || 0;
    const governingItems = itemsStatus.filter((it) => (Number(it.bop_step_sequence) || 1) <= stepSeq);
    const directItems = itemsStatus.filter(
      (it) => it.bop_process_id === step.id || (!it.bop_process_id && idx === 0),
    );

    const maxProdQty =
      governingItems.length === 0
        ? totalProjectQty
        : Math.min(totalProjectQty, ...governingItems.map((it) => it.max_producible_units));

    const blockingItems = governingItems.filter(
      (it) => it.max_producible_units <= stepCompletedQty && stepCompletedQty < totalProjectQty,
    );
    const deferredItems = governingItems.filter(
      (it) => it.engineering_concession_type === "DEFERRED_FITMENT" && it.deferred_status === "OPEN_DEBT",
    );

    processProducibleQuotas[step.id] = {
      bop_id: step.id,
      process_name: step.process_name,
      step_sequence: stepSeq,
      completed_qty: stepCompletedQty,
      target_qty: totalProjectQty,
      max_producible_qty: maxProdQty,
      remaining_producible_under_wave: Math.max(0, maxProdQty - stepCompletedQty),
      is_pou_unlocked: maxProdQty > stepCompletedQty || stepCompletedQty >= totalProjectQty || step.status === "COMPLETED",
      wave_ceiling_active: maxProdQty < totalProjectQty,
      pou_direct_items_count: directItems.length,
      blocking_items: blockingItems,
      deferred_items: deferredItems,
    };
  });

  const suppliedCount = itemsStatus.filter((it) => it.scm_stage === "SUPPLIED_TO_FLOOR").length;
  const partialSuppliedCount = itemsStatus.filter((it) => it.scm_stage === "PARTIAL_WAVE_SUPPLIED").length;
  const openDeferredFitments = itemsStatus.filter(
    (it) => it.engineering_concession_type === "DEFERRED_FITMENT" && it.deferred_status === "OPEN_DEBT",
  );
  const allStrictlySupplied =
    itemsStatus.length === 0 || itemsStatus.every((it) => it.scm_stage === "SUPPLIED_TO_FLOOR");

  const activeOrNextStep =
    allSteps.find((s) => s.status === "RUNNING" || s.status === "IN_PROGRESS") ||
    allSteps.find((s) => s.status !== "COMPLETED") ||
    allSteps[0];
  const activeStepQuota = activeOrNextStep ? processProducibleQuotas[activeOrNextStep.id] : null;
  const anyStepUnlocked =
    itemsStatus.length === 0 ||
    Object.values(processProducibleQuotas).some((q) => q.is_pou_unlocked && q.completed_qty < q.target_qty);

  const allReservedReady =
    itemsStatus.length === 0 ||
    itemsStatus.every(
      (it) =>
        it.scm_stage === "SUPPLIED_TO_FLOOR" ||
        it.scm_stage === "READY_IN_WAREHOUSE_TO_ISSUE" ||
        it.available_in_warehouse_to_issue >= it.unsupplied_to_floor_qty,
    );

  const canPartialWaveIssue = itemsStatus.some((it) => it.available_in_warehouse_to_issue > 0);
  const canIssueFromWarehouse =
    itemsStatus.length > 0 &&
    !allStrictlySupplied &&
    itemsStatus.every(
      (it) =>
        it.scm_stage === "SUPPLIED_TO_FLOOR" ||
        it.scm_stage === "DEFERRED_BYPASS_ACTIVE" ||
        it.available_in_warehouse_to_issue >= it.unsupplied_to_floor_qty,
    );

  const hasWarehouseShortage = itemsStatus.some(
    (it) =>
      it.unsupplied_to_floor_qty > it.available_in_warehouse_to_issue &&
      it.scm_stage !== "DEFERRED_BYPASS_ACTIVE",
  );
  const unsuppliedItemsCount = itemsStatus.filter((it) => it.scm_stage !== "SUPPLIED_TO_FLOOR").length;
  const shortageCount = itemsStatus.filter((it) => it.scm_stage === "AWAITING_PROCUREMENT_GRN").length;

  const projectProducibleCeiling =
    itemsStatus.length === 0
      ? totalProjectQty
      : Math.min(totalProjectQty, ...itemsStatus.map((it) => it.max_producible_units));

  const fgrGateReady =
    openDeferredFitments.length === 0 &&
    itemsStatus.every(
      (it) => it.effective_supplied_qty >= it.required_qty || it.deferred_status === "INSTALLED_VERIFIED",
    );

  return {
    ok: true,
    ledger_source: "CANONICAL_SHOPFLOOR_MATERIAL_EVENTS",
    project_id: projectId,
    target_project_qty: totalProjectQty,
    default_lot_size: defaultLotSize,
    pending_legacy_reconciliation_count: Number(quarantineRow?.cnt || 0),
    total_bom_items: itemsStatus.length,
    supplied_count: suppliedCount,
    partial_supplied_count: partialSuppliedCount,
    all_ready: allStrictlySupplied,
    all_supplied_to_floor: allStrictlySupplied,
    any_step_unlocked: anyStepUnlocked,
    active_step_unlocked: activeStepQuota ? activeStepQuota.is_pou_unlocked : anyStepUnlocked,
    active_step_producible_ceiling: activeStepQuota
      ? activeStepQuota.max_producible_qty
      : projectProducibleCeiling,
    project_producible_ceiling: projectProducibleCeiling,
    all_reserved_ready: allReservedReady,
    can_issue_from_warehouse: canIssueFromWarehouse,
    can_partial_wave_issue: canPartialWaveIssue,
    has_warehouse_shortage: hasWarehouseShortage,
    unsupplied_items_count: unsuppliedItemsCount,
    shortage_items_count: shortageCount,
    open_deferred_fitments: openDeferredFitments,
    fgr_gate_ready: fgrGateReady,
    process_producible_quotas: processProducibleQuotas,
    items: itemsStatus,
  };
}
