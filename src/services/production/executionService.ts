import crypto from "crypto";
import type Database from "better-sqlite3";
import defaultDb from "../../db/database.ts";
import {
  evaluateOperationWotStartGate,
  fromMinorUnits,
  toMinorUnits,
  type BopEdgeKind,
  type GateBlocker,
  type GateBlockerCode,
  type OperationWotStartGateEvaluation,
} from "../../domain/manufacturing/index.ts";
import { findCommandReceipt, storeCommandReceipt } from "./commandReceiptService.ts";
import { recomputeProjectFloorBalanceForItem } from "./legacyReconciliationService.ts";
import { getActualShopFloorSupply } from "./materialReadinessService.ts";
import {
  ProductionExecutionError,
  ensureCanonicalWotsAndExecutions,
  getWipEdgeBalancesForOperation,
  syncBopDependencyEdges,
} from "./wipTransferService.ts";

export interface StartGateShortage {
  item_id: string;
  item_code: string;
  item_name: string;
  uom: string;
  required_qty: number;
  available_free_qty: number;
  shortage_qty: number;
  proxy_detected?: string | null;
}

export interface StartGateAssessment extends OperationWotStartGateEvaluation {
  shortages: StartGateShortage[];
  project_id: string;
  bop_id: string;
  wot_id: string;
  wip_edges: ReturnType<typeof getWipEdgeBalancesForOperation>;
  required_floor_materials: Array<{
    bom_id: string;
    item_id: string;
    item_code: string;
    item_name: string;
    uom: string;
    required_qty: number;
    required_minor: number;
  }>;
  resource_conflicts: Array<{
    resource_type: string;
    resource_id: string;
    held_by_wot_id: string;
    held_by_bop_id: string;
  }>;
}

function getRequiredFloorMaterialsForOperation(
  targetDb: Database.Database,
  projectId: string,
  bopId: string,
  wotQty: number,
) {
  const firstProc = targetDb
    .prepare(
      `SELECT id FROM bill_of_processes
       WHERE project_id = ? AND UPPER(COALESCE(node_type, 'PROCESS')) NOT IN ('PRODUCT', 'START', 'END')
       ORDER BY step_sequence ASC LIMIT 1`,
    )
    .get(projectId) as { id: string } | undefined;
  const isPrimary = !firstProc || firstProc.id === bopId;

  const boms = targetDb
    .prepare(
      `SELECT b.id as bom_id, b.item_id, b.required_qty, b.bop_process_id,
              COALESCE(b.engineering_concession_type, 'NONE') as engineering_concession_type,
              COALESCE(b.deferred_status, 'NONE') as deferred_status,
              b.substitute_item_id, COALESCE(b.substitute_qty_supplied, 0) as substitute_qty_supplied,
              i.item_code, COALESCE(i.name, i.item_code, b.item_id) as item_name, COALESCE(i.uom, 'PCS') as uom
       FROM boms b
       JOIN items i ON i.id = b.item_id
       WHERE b.project_id = ?`,
    )
    .all(projectId) as any[];

  const result: Array<{
    bom_id: string;
    item_id: string;
    item_code: string;
    item_name: string;
    uom: string;
    required_qty: number;
    required_minor: number;
  }> = [];

  for (const b of boms) {
    const matchesPou = b.bop_process_id ? b.bop_process_id === bopId : isPrimary;
    if (!matchesPou) continue;

    // Skip open deferred-fitment debt (governed at Final QC / FGR gate)
    if (
      String(b.engineering_concession_type).toUpperCase() === "DEFERRED_FITMENT" &&
      String(b.deferred_status).toUpperCase() === "OPEN_DEBT"
    ) {
      continue;
    }

    const perUnit = Math.max(0, Number(b.required_qty) || 0);
    if (perUnit <= 0) continue;

    const effectiveItemId =
      b.substitute_item_id && Number(b.substitute_qty_supplied) > 0
        ? b.substitute_item_id
        : b.item_id;
    const reqQty = Number((perUnit * Math.max(1, wotQty)).toFixed(4));
    const uom = b.uom || "PCS";
    result.push({
      bom_id: b.bom_id,
      item_id: effectiveItemId,
      item_code: b.item_code || effectiveItemId,
      item_name: b.item_name || b.item_code || effectiveItemId,
      uom,
      required_qty: reqQty,
      required_minor: toMinorUnits(reqQty, uom),
    });
  }

  return result;
}

/**
 * Evaluates full start gate for `(projectId, bopId, wotId)` against canonical floor material,
 * canonical transferred WIP, machine/operator exclusivity, DAG health, active NDPs, and legacy quarantine.
 */
export function evaluateExecutionStartReadiness(
  params: {
    project_id: string;
    bop_id: string;
    wot_id: string;
    machine_id?: string | null;
    operator_ids?: string[];
  },
  targetDb: Database.Database = defaultDb,
): StartGateAssessment {
  const step = targetDb
    .prepare(`SELECT * FROM bill_of_processes WHERE id = ? AND project_id = ?`)
    .get(params.bop_id, params.project_id) as any;
  if (!step) {
    throw new ProductionExecutionError(
      404,
      "BOP_NOT_FOUND",
      `BOP step '${params.bop_id}' not found on project '${params.project_id}'.`,
    );
  }

  const wot = targetDb
    .prepare(`SELECT * FROM work_order_tickets WHERE id = ? AND project_id = ?`)
    .get(params.wot_id, params.project_id) as any;
  if (!wot) {
    throw new ProductionExecutionError(
      404,
      "WOT_NOT_FOUND",
      `WOT '${params.wot_id}' not found on project '${params.project_id}'.`,
    );
  }

  const project = targetDb
    .prepare(`SELECT id, bom_status, bop_status, strict_enforcement_mode FROM projects WHERE id = ?`)
    .get(params.project_id) as any;

  // Ensure dependency edges & execution rows exist before reading balances
  const { edges, dag } = syncBopDependencyEdges(params.project_id, targetDb);
  const wotQty = Math.max(1, Number(wot.target_qty ?? wot.qty) || 1);

  const actualSupply = getActualShopFloorSupply(params.project_id, targetDb);
  const reqMaterials = getRequiredFloorMaterialsForOperation(
    targetDb,
    params.project_id,
    params.bop_id,
    wotQty,
  );
  const wipEdges = getWipEdgeBalancesForOperation(
    params.project_id,
    params.bop_id,
    params.wot_id,
    targetDb,
  );

  // Check active NDPs on step or assigned machine
  const machineId =
    params.machine_id !== undefined
      ? params.machine_id
      : step.assigned_machine_id || step.machine_id || wot.machine_id || null;

  const activeNdps = targetDb
    .prepare(
      `SELECT id, ndp_code, ndp_number, reason_category, reason_detail
       FROM notice_to_down_processes
       WHERE status IN ('ACTIVE', 'OPEN', 'BLOCKED_PENDING_PROCUREMENT')
         AND (
           bop_id = ?
           OR (machine_id IS NOT NULL AND machine_id = ?)
           OR (affected_machine_id IS NOT NULL AND affected_machine_id = ?)
         )`,
    )
    .all(
      params.bop_id,
      machineId || "__NONE__",
      machineId || "__NONE__",
    ) as any[];

  // Check machine status (BROKEN) & bypass flag
  const machineRow = machineId
    ? (targetDb
        .prepare(
          `SELECT id, name, operational_status, machine_status, COALESCE(bypass_multi_station, 0) as bypass_multi_station
           FROM items WHERE id = ?`,
        )
        .get(machineId) as any)
    : null;

  // Check resource conflicts against ACTIVE resource_reservations for other executions
  const thisExecId = `OPEX-${params.wot_id}-${params.bop_id}`;
  const resourceConflicts: Array<{
    resource_type: string;
    resource_id: string;
    held_by_wot_id: string;
    held_by_bop_id: string;
  }> = [];

  if (machineId && !Number(machineRow?.bypass_multi_station || 0)) {
    const conflicts = targetDb
      .prepare(
        `SELECT rr.*, oe.wot_id, oe.bop_id
         FROM resource_reservations rr
         LEFT JOIN operation_executions oe ON oe.id = rr.operation_execution_id
         WHERE rr.resource_type = 'MACHINE'
           AND rr.resource_id = ?
           AND rr.status = 'ACTIVE'
           AND COALESCE(rr.operation_execution_id, '') != ?`,
      )
      .all(machineId, thisExecId) as any[];
    for (const c of conflicts) {
      resourceConflicts.push({
        resource_type: "MACHINE",
        resource_id: machineId,
        held_by_wot_id: c.wot_id || "",
        held_by_bop_id: c.bop_id || c.bop_id,
      });
    }
  }

  for (const opId of params.operator_ids || []) {
    if (!opId) continue;
    const conflicts = targetDb
      .prepare(
        `SELECT rr.*, oe.wot_id, oe.bop_id
         FROM resource_reservations rr
         LEFT JOIN operation_executions oe ON oe.id = rr.operation_execution_id
         WHERE rr.resource_type = 'OPERATOR'
           AND rr.resource_id = ?
           AND rr.status = 'ACTIVE'
           AND COALESCE(rr.operation_execution_id, '') != ?`,
      )
      .all(opId, thisExecId) as any[];
    for (const c of conflicts) {
      resourceConflicts.push({
        resource_type: "OPERATOR",
        resource_id: opId,
        held_by_wot_id: c.wot_id || "",
        held_by_bop_id: c.bop_id || "",
      });
    }
  }

  // Check pending Class B/C reconciliation items touching this step or its BOM items
  const pendingReconRows = targetDb
    .prepare(
      `SELECT id, evidence_class, item_id, bop_id, reason
       FROM legacy_reconciliation_queue
       WHERE project_id = ? AND status = 'PENDING_OPERATOR_VERIFICATION'
         AND evidence_class IN ('CLASS_B', 'CLASS_C')`,
    )
    .all(params.project_id) as any[];

  const relevantRecon = pendingReconRows.filter(
    (r) =>
      r.bop_id === params.bop_id ||
      reqMaterials.some((m) => m.item_id === r.item_id),
  );

  const strictDraftBlock = Boolean(
    project &&
      String(project.strict_enforcement_mode || "STRICT").toUpperCase() === "STRICT" &&
      (String(project.bom_status || "").toUpperCase() === "DRAFT" ||
        String(project.bop_status || "").toUpperCase() === "DRAFT"),
  );

  const isMachineBroken = Boolean(
    machineRow &&
      (String(machineRow.operational_status || "").toUpperCase() === "BROKEN" ||
        String(machineRow.machine_status || "").toUpperCase() === "BROKEN"),
  );

  // Use canonical domain startGate kernel for material + WIP + NDP + DAG check
  const gateEval = evaluateOperationWotStartGate({
    projectId: params.project_id,
    wotNumber: String(wot.wot_number || params.wot_id),
    wotTargetQty: wotQty,
    isTailWot: Number(wot.is_tail || 0) === 1,
    bomAuthorized: !strictDraftBlock,
    bopAuthorized: !strictDraftBlock,
    isMasterLocked: true,
    bopDagValid: dag ? dag.valid : edges.length >= 0,
    legacyQuarantineCount: relevantRecon.length,
    activeBlockingNdps: activeNdps.map((n) => ({
      id: String(n.id),
      ndpCode: String(n.ndp_code || n.ndp_number || n.reason_category || ""),
      reasonCategory: String(n.reason_category || "DOWNTIME"),
      title: String(n.reason_detail || n.reason_category || "Active NDP"),
    })),
    requiredMaterials: reqMaterials.map((m) => ({
      itemId: m.item_id,
      itemCode: m.item_code,
      itemName: m.item_name,
      uom: m.uom,
      requiredForWotQty: m.required_qty,
      requiredForWotMinor: m.required_minor,
    })),
    actualFloorSupply: actualSupply,
    incomingWipEdges: wipEdges.map((e) => ({
      edge: {
        id: e.edgeId,
        fromStepId: e.fromBopId,
        toStepId: params.bop_id,
        edgeKind: (e.edgeKind || "CONSUMPTIVE") as BopEdgeKind,
        transferMode: e.transferMode,
        fixedBatchQty: e.fixedBatchQty,
        recipeNumerator: e.recipeNumerator,
        recipeDenominator: e.recipeDenominator,
        isIntraStation: e.isIntraStation,
      },
      predecessorProcessName: e.fromProcessName,
      predecessorCompletedQty: e.upstreamGoodQty,
      predecessorQcReleasedQty: e.upstreamQcReleasedQty,
      predecessorQcHoldQty: e.upstreamQcHoldQty,
      transferredToTargetQty: e.transferredQty,
      alreadyClaimedQty: e.claimedQty,
      availableUnclaimedWipQty: e.availableQty,
      predecessorWotStatus: e.upstreamStatus,
    })),
    hasResourceOrOperatorConfigured: true,
    hasActiveMachineConflict: resourceConflicts.length > 0,
  });

  const extraBlockers: GateBlocker[] = [...gateEval.blockers];

  if (isMachineBroken && machineRow) {
    extraBlockers.push({
      code: "ACTIVE_MACHINE_OR_QC_NDP",
      severity: "BLOCKING",
      message: `Mesin '${machineRow.name}' berstatus BROKEN dan tidak dapat dijalankan.`,
      actionHint: "Perbaiki mesin atau alihkan ke mesin pengganti melalui Engineering Reroute.",
    });
  }

  const dedupedBlockers: GateBlocker[] = [];
  const seen = new Set<string>();
  for (const b of extraBlockers) {
    const key = `${b.code}:${b.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      dedupedBlockers.push(b);
    }
  }

  // Build shortage telemetry for route/UI consumers
  const balanceByItem = new Map(actualSupply.itemBalances.map((b) => [b.itemId, b]));
  const proxyByItem = new Map((actualSupply.proxyOnlyDetectedItems || []).map((p) => [p.itemId, p]));
  const shortages: StartGateShortage[] = [];
  for (const m of reqMaterials) {
    const bal = balanceByItem.get(m.item_id);
    const freeMinor = Math.max(0, bal?.freeFloorMinor || 0);
    if (freeMinor < m.required_minor) {
      shortages.push({
        item_id: m.item_id,
        item_code: m.item_code,
        item_name: m.item_name,
        uom: m.uom,
        required_qty: m.required_qty,
        available_free_qty: fromMinorUnits(freeMinor, m.uom),
        shortage_qty: fromMinorUnits(m.required_minor - freeMinor, m.uom),
        proxy_detected: proxyByItem.get(m.item_id)?.proxyReason || null,
      });
    }
  }

  return {
    allowed: dedupedBlockers.length === 0,
    blockers: dedupedBlockers,
    requiredMaterialClaims: gateEval.requiredMaterialClaims,
    requiredWipClaims: gateEval.requiredWipClaims,
    shortages,
    project_id: params.project_id,
    bop_id: params.bop_id,
    wot_id: params.wot_id,
    wip_edges: wipEdges,
    required_floor_materials: reqMaterials,
    resource_conflicts: resourceConflicts,
  };
}

export interface StartOperationExecutionInput {
  project_id: string;
  bop_id: string;
  wot_id: string;
  actor: string;
  machine_id?: string | null;
  operator_ids?: string[];
  command_id?: string;
}

/**
 * Atomically starts a `(wot_id, bop_id)` execution inside `.immediate()` lock:
 * 1. Serializes concurrent starters via SQLite write lock.
 * 2. Claims floor materials (`shopfloor_material_claims`) & upstream WIP (`wip_input_claims`).
 * 3. Reserves exclusive machine/operators (`resource_reservations`).
 * 4. Marks `operation_executions.status = 'RUNNING'`, `work_order_tickets.status = 'IN_PROGRESS'`,
 *    and `bill_of_processes.status = 'RUNNING'`.
 */
export function startOperationExecution(
  input: StartOperationExecutionInput,
  targetDb: Database.Database = defaultDb,
) {
  const commandId =
    input.command_id || `OPSTART-${crypto.randomUUID()}`;

  const runImmediate = targetDb.transaction(() => {
    const cached = findCommandReceipt(targetDb, commandId, input);
    if (cached) return { ...cached, idempotent_replay: true };

    ensureCanonicalWotsAndExecutions(input.project_id, targetDb);

    const exec = targetDb
      .prepare(
        `SELECT * FROM operation_executions WHERE project_id = ? AND wot_id = ? AND bop_id = ?`,
      )
      .get(input.project_id, input.wot_id, input.bop_id) as any;

    if (!exec) {
      throw new ProductionExecutionError(
        404,
        "OPERATION_EXECUTION_NOT_FOUND",
        `Operation execution for WOT '${input.wot_id}' & BOP '${input.bop_id}' not found.`,
      );
    }

    if (exec.status === "RUNNING") {
      return {
        ok: true,
        already_running: true,
        execution_id: exec.id,
        command_id: commandId,
        idempotent_replay: false,
      };
    }

    if (exec.status === "COMPLETED") {
      throw new ProductionExecutionError(
        409,
        "ALREADY_COMPLETED",
        `Operation execution '${exec.id}' is already COMPLETED.`,
      );
    }

    const assessment = evaluateExecutionStartReadiness(
      {
        project_id: input.project_id,
        bop_id: input.bop_id,
        wot_id: input.wot_id,
        machine_id: input.machine_id,
        operator_ids: input.operator_ids,
      },
      targetDb,
    );

    if (!assessment.allowed) {
      const primaryCode: GateBlockerCode =
        assessment.blockers[0]?.code || "MATERIAL_NOT_ISSUED_TO_FLOOR";
      throw new ProductionExecutionError(
        409,
        primaryCode,
        assessment.blockers.map((b) => b.message).join(" | "),
        {
          blockers: assessment.blockers,
          shortages: assessment.shortages,
          resource_conflicts: assessment.resource_conflicts,
        },
      );
    }

    // Atomically create floor material claims & recompute balances
    for (const mat of assessment.required_floor_materials) {
      if (mat.required_minor <= 0) continue;
      targetDb
        .prepare(
          `INSERT INTO shopfloor_material_claims (
             id, project_id, operation_execution_id, bop_id, wot_id, item_id, uom, claimed_minor, status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
        )
        .run(
          `SFMC-${crypto.randomUUID()}`,
          input.project_id,
          exec.id,
          input.bop_id,
          input.wot_id,
          mat.item_id,
          mat.uom,
          mat.required_minor,
        );
      recomputeProjectFloorBalanceForItem(
        targetDb,
        input.project_id,
        mat.item_id,
        mat.uom,
      );
    }

    // Atomically claim required WIP from upstream confirmed transfers
    for (const edge of assessment.wip_edges) {
      if (edge.requiredMinQty <= 0) continue;
      targetDb
        .prepare(
          `INSERT INTO wip_input_claims (
             id, project_id, operation_execution_id, wot_id, from_bop_id, to_bop_id, claimed_qty, status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
        )
        .run(
          `WIC-${crypto.randomUUID()}`,
          input.project_id,
          exec.id,
          input.wot_id,
          edge.fromBopId,
          input.bop_id,
          edge.requiredMinQty,
        );
    }

    // Atomically reserve machine and operators
    const step = targetDb
      .prepare(`SELECT station_id, assigned_machine_id, machine_id FROM bill_of_processes WHERE id = ?`)
      .get(input.bop_id) as any;
    const effectiveMachineId =
      input.machine_id !== undefined
        ? input.machine_id
        : step?.assigned_machine_id || step?.machine_id || null;

    if (effectiveMachineId) {
      targetDb
        .prepare(
          `INSERT INTO resource_reservations (
             id, project_id, operation_execution_id, resource_type, resource_id, reservation_kind, status
           ) VALUES (?, ?, ?, 'MACHINE', ?, 'ACTIVE_EXECUTION', 'ACTIVE')`,
        )
        .run(
          `RRES-${crypto.randomUUID()}`,
          input.project_id,
          exec.id,
          effectiveMachineId,
        );
    }

    for (const opId of input.operator_ids || []) {
      if (!opId) continue;
      targetDb
        .prepare(
          `INSERT INTO resource_reservations (
             id, project_id, operation_execution_id, resource_type, resource_id, reservation_kind, status
           ) VALUES (?, ?, ?, 'OPERATOR', ?, 'ACTIVE_EXECUTION', 'ACTIVE')`,
        )
        .run(
          `RRES-${crypto.randomUUID()}`,
          input.project_id,
          exec.id,
          opId,
        );
    }

    // Transition operation_executions, BOP, WOT, and project status
    targetDb
      .prepare(
        `UPDATE operation_executions
         SET status = 'RUNNING',
             machine_id = COALESCE(?, machine_id),
             operator_id = COALESCE(?, operator_id),
             started_at = COALESCE(started_at, CURRENT_TIMESTAMP),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(
        effectiveMachineId,
        input.operator_ids?.[0] || input.actor,
        exec.id,
      );

    targetDb
      .prepare(
        `UPDATE bill_of_processes
         SET status = 'RUNNING',
             is_manual_pause = 0,
             pause_type = 'NONE',
             actual_start_date = COALESCE(actual_start_date, CURRENT_TIMESTAMP)
         WHERE id = ?`,
      )
      .run(input.bop_id);

    targetDb
      .prepare(
        `UPDATE work_order_tickets
         SET status = 'IN_PROGRESS',
             current_bop_id = ?,
             current_process_id = ?,
             current_station_id = COALESCE(?, current_station_id),
             machine_id = COALESCE(?, machine_id),
             started_at = COALESCE(started_at, CURRENT_TIMESTAMP),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(
        input.bop_id,
        input.bop_id,
        step?.station_id || null,
        effectiveMachineId,
        input.wot_id,
      );

    targetDb
      .prepare(
        `UPDATE projects
         SET status = CASE WHEN status IN ('DRAFT', 'PLANNED', 'PENDING') THEN 'IN_PROGRESS' ELSE status END,
             start_date = COALESCE(start_date, date('now'))
         WHERE id = ?`,
      )
      .run(input.project_id);

    const res = {
      ok: true,
      command_id: commandId,
      execution_id: exec.id,
      project_id: input.project_id,
      wot_id: input.wot_id,
      bop_id: input.bop_id,
      status: "RUNNING",
      claimed_materials_count: assessment.required_floor_materials.length,
      claimed_wip_edges_count: assessment.wip_edges.length,
      idempotent_replay: false,
    };

    storeCommandReceipt(
      targetDb,
      commandId,
      "START_OPERATION_EXECUTION",
      input.actor,
      input,
      res,
    );

    return res;
  });

  return runImmediate.immediate();
}

/**
 * Pauses or cancels an active operation execution and cleanly releases its held
 * floor material claims, WIP input claims, and exclusive resource reservations.
 */
export function pauseOrReleaseOperationExecution(
  params: {
    project_id: string;
    bop_id: string;
    wot_id: string;
    actor: string;
    reason?: string;
  },
  targetDb: Database.Database = defaultDb,
) {
  const runImmediate = targetDb.transaction(() => {
    const exec = targetDb
      .prepare(
        `SELECT * FROM operation_executions WHERE project_id = ? AND wot_id = ? AND bop_id = ?`,
      )
      .get(params.project_id, params.wot_id, params.bop_id) as any;

    if (!exec) {
      throw new ProductionExecutionError(
        404,
        "OPERATION_EXECUTION_NOT_FOUND",
        `Operation execution not found.`,
      );
    }

    const claimedItems = targetDb
      .prepare(
        `SELECT DISTINCT item_id, uom FROM shopfloor_material_claims
         WHERE operation_execution_id = ? AND status = 'ACTIVE'`,
      )
      .all(exec.id) as Array<{ item_id: string; uom: string }>;

    targetDb
      .prepare(
        `UPDATE shopfloor_material_claims
         SET status = 'RELEASED', released_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE operation_execution_id = ? AND status = 'ACTIVE'`,
      )
      .run(exec.id);

    targetDb
      .prepare(
        `UPDATE wip_input_claims
         SET status = 'RELEASED', updated_at = CURRENT_TIMESTAMP
         WHERE operation_execution_id = ? AND status = 'ACTIVE'`,
      )
      .run(exec.id);

    targetDb
      .prepare(
        `UPDATE resource_reservations
         SET status = 'RELEASED', released_at = CURRENT_TIMESTAMP
         WHERE operation_execution_id = ? AND status = 'ACTIVE'`,
      )
      .run(exec.id);

    for (const ci of claimedItems) {
      recomputeProjectFloorBalanceForItem(
        targetDb,
        params.project_id,
        ci.item_id,
        ci.uom || "PCS",
      );
    }

    targetDb
      .prepare(
        `UPDATE operation_executions
         SET status = 'PAUSED', updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(exec.id);

    targetDb
      .prepare(
        `UPDATE bill_of_processes
         SET status = 'PAUSED', is_manual_pause = 1, pause_type = 'MANUAL'
         WHERE id = ?`,
      )
      .run(params.bop_id);

    return {
      ok: true,
      execution_id: exec.id,
      status: "PAUSED",
      released_claims_items: claimedItems.length,
    };
  });

  return runImmediate.immediate();
}
