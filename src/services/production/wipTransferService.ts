import crypto from "crypto";
import type Database from "better-sqlite3";
import defaultDb from "../../db/database.ts";
import {
  buildWotsFromOrder,
  computeRequiredEdgeInputQty,
  validateBopDag,
  type BopEdgeKind,
  type BopGraphEdge,
  type BopGraphNode,
  type WipTransferMode,
} from "../../domain/manufacturing/index.ts";
import {
  findCommandReceipt,
  storeCommandReceipt,
} from "./commandReceiptService.ts";
import { recomputeProjectFloorBalanceForItem } from "./legacyReconciliationService.ts";
import { toMinorUnits } from "../../domain/manufacturing/quantity.ts";

export interface BopEdgeRecord {
  id: string;
  from_bop_id: string;
  to_bop_id: string;
  edge_kind: BopEdgeKind | "INTRA_STATION" | "INTER_STATION";
  dependency_mode?: "CONSUMPTIVE" | "CONTROL_ONLY";
  transfer_mode: WipTransferMode;
  fixed_batch_qty: number | null;
  allow_tail_flush: number;
}

export class ProductionExecutionError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ProductionExecutionError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function parsePredecessorIds(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function stepRequiresQcGate(bopStep: any): boolean {
  if (!bopStep) return false;
  if (Number(bopStep.qc_required || 0) === 1) return true;
  if (bopStep.qc_parameters_json) {
    try {
      const parsed = JSON.parse(String(bopStep.qc_parameters_json));
      if (
        Array.isArray(parsed) &&
        parsed.some((p: any) => p && p.is_mandatory_gate !== false)
      ) {
        return true;
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return false;
}

/**
 * Synchronizes canonical `bop_dependency_edges` from `bill_of_processes`
 * and validates that the process DAG is cycle-free.
 * Default transfer_mode = FULL_WOT for BOTH intra-station and inter-station edges
 * (opt-in overrides in `bop_dependency_edges` or `bill_of_processes.transfer_mode` are preserved).
 */
export function syncBopDependencyEdges(
  projectId: string,
  targetDb: Database.Database = defaultDb,
) {
  const steps = targetDb
    .prepare(
      `SELECT id, project_id, process_name, step_sequence, node_type, station_id, predecessor_ids, transfer_mode, transfer_batch_qty
       FROM bill_of_processes
       WHERE project_id = ?
         AND UPPER(COALESCE(node_type, 'PROCESS')) NOT IN ('START', 'END')
       ORDER BY step_sequence ASC`,
    )
    .all(projectId) as any[];

  const stepMap = new Map<string, any>();
  for (const s of steps) {
    stepMap.set(s.id, s);
  }

  const processSteps = steps.filter(
    (s) => String(s.node_type || "PROCESS").toUpperCase() !== "PRODUCT",
  );

  // Preserve any existing explicit edge configurations
  const existingEdges = targetDb
    .prepare(`SELECT * FROM bop_dependency_edges WHERE project_id = ?`)
    .all(projectId) as any[];
  const existingEdgeMap = new Map<string, any>();
  for (const e of existingEdges) {
    existingEdgeMap.set(`${e.from_bop_id}::${e.to_bop_id}`, e);
  }

  const normalizedEdges: BopEdgeRecord[] = [];

  for (let i = 0; i < processSteps.length; i++) {
    const step = processSteps[i];
    const rawPreds = parsePredecessorIds(step.predecessor_ids);
    const validProcessPreds: string[] = [];

    for (const pid of rawPreds) {
      const predNode = stepMap.get(pid);
      if (!predNode) continue;
      if (String(predNode.node_type || "PROCESS").toUpperCase() === "PRODUCT") {
        // Resolve upstream processes feeding this intermediate Product node
        const productPreds = parsePredecessorIds(predNode.predecessor_ids);
        for (const ppid of productPreds) {
          const pp = stepMap.get(ppid);
          if (pp && String(pp.node_type || "PROCESS").toUpperCase() !== "PRODUCT") {
            validProcessPreds.push(pp.id);
          }
        }
      } else {
        validProcessPreds.push(predNode.id);
      }
    }

    // Fallback linear sequence ONLY when no explicit predecessors were specified on non-first step
    if (validProcessPreds.length === 0 && rawPreds.length === 0 && i > 0) {
      validProcessPreds.push(processSteps[i - 1].id);
    }

    for (const fromId of Array.from(new Set(validProcessPreds))) {
      const fromStep = stepMap.get(fromId);
      if (!fromStep) continue;

      const sameStation = Boolean(
        (fromStep.station_id &&
          step.station_id &&
          fromStep.station_id === step.station_id) ||
          (!fromStep.station_id && !step.station_id),
      );

      const prev = existingEdgeMap.get(`${fromId}::${step.id}`);
      const configuredMode = String(
        prev?.transfer_mode || step.transfer_mode || "FULL_WOT",
      ).toUpperCase();
      const transferMode: WipTransferMode =
        configuredMode === "PIECE_FLOW" || configuredMode === "FIXED_BATCH"
          ? configuredMode
          : "FULL_WOT";

      const fixedBatchQty =
        transferMode === "FIXED_BATCH"
          ? Math.max(
              1,
              Number(
                prev?.fixed_batch_qty ?? step.transfer_batch_qty ?? 1,
              ),
            )
          : null;

      const edgeKind =
        prev?.edge_kind === "CONTROL_ONLY"
          ? ("CONTROL_ONLY" as BopEdgeRecord["edge_kind"])
          : ((sameStation ? "INTRA_STATION" : "INTER_STATION") as BopEdgeRecord["edge_kind"]);
      const dependencyMode: "CONSUMPTIVE" | "CONTROL_ONLY" =
        String(prev?.dependency_mode || (edgeKind === "CONTROL_ONLY" ? "CONTROL_ONLY" : "CONSUMPTIVE")).toUpperCase() ===
        "CONTROL_ONLY"
          ? "CONTROL_ONLY"
          : "CONSUMPTIVE";

      normalizedEdges.push({
        id: prev?.id || `EDGE-${fromId}-${step.id}`,
        from_bop_id: fromId,
        to_bop_id: step.id,
        edge_kind: edgeKind,
        dependency_mode: dependencyMode,
        transfer_mode: transferMode,
        fixed_batch_qty: fixedBatchQty,
        allow_tail_flush: prev?.allow_tail_flush ?? 1,
      });
    }
  }

  // Validate acyclic graph via domain kernel
  const dagNodes: BopGraphNode[] = processSteps.map((s) => ({
    id: String(s.id),
    processName: String(s.process_name || s.id),
    nodeType: String(s.node_type || "PROCESS"),
    stationId: s.station_id ? String(s.station_id) : null,
    stepSequence: Number(s.step_sequence || 0),
    isQcGate: stepRequiresQcGate(s),
    predecessorIds: normalizedEdges
      .filter((e) => e.to_bop_id === s.id)
      .map((e) => e.from_bop_id),
    transferMode: (s.transfer_mode || "FULL_WOT") as WipTransferMode,
  }));

  const dagResult = validateBopDag(dagNodes);

  if (!dagResult.valid) {
    const errors: string[] = [];
    for (const c of dagResult.cycles) {
      errors.push(`Cycle detected: ${c.join(" -> ")}`);
    }
    for (const m of dagResult.missingNodeIds) {
      errors.push(`Missing predecessor '${m.missingPredecessorId}' on step '${m.stepId}'`);
    }
    for (const sl of dagResult.selfLoopIds) {
      errors.push(`Self-loop detected on step '${sl}'`);
    }
    throw new ProductionExecutionError(
      400,
      "BOP_CYCLE_DETECTED",
      `BOP Routing DAG invalid: ${errors.join("; ")}`,
      {
        cycles: dagResult.cycles,
        missingNodeIds: dagResult.missingNodeIds,
        selfLoopIds: dagResult.selfLoopIds,
        errors,
      },
    );
  }

  targetDb.transaction(() => {
    targetDb
      .prepare(`DELETE FROM bop_dependency_edges WHERE project_id = ?`)
      .run(projectId);

    const ins = targetDb.prepare(
      `INSERT INTO bop_dependency_edges (
         id, project_id, from_bop_id, to_bop_id, edge_kind, dependency_mode, transfer_mode, fixed_batch_qty, allow_tail_flush
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const e of normalizedEdges) {
      ins.run(
        e.id,
        projectId,
        e.from_bop_id,
        e.to_bop_id,
        e.edge_kind,
        e.dependency_mode || "CONSUMPTIVE",
        e.transfer_mode,
        e.fixed_batch_qty,
        e.allow_tail_flush,
      );
    }
  })();

  return {
    edges: normalizedEdges,
    topologicalOrder: dagResult.topologicalOrder,
    dag: dagResult,
  };
}

/**
 * Ensures canonical WOTs (including explicit `is_tail` flag) and per-(WOT, BOP)
 * `operation_executions` rows exist for a project.
 */
export function ensureCanonicalWotsAndExecutions(
  projectId: string,
  targetDb: Database.Database = defaultDb,
) {
  const project = targetDb
    .prepare(`SELECT id, spk_number, qty, lot_size FROM projects WHERE id = ?`)
    .get(projectId) as any;
  if (!project) {
    throw new ProductionExecutionError(
      404,
      "PROJECT_NOT_FOUND",
      `Project '${projectId}' not found.`,
    );
  }

  const processSteps = targetDb
    .prepare(
      `SELECT id, step_sequence, station_id, assigned_machine_id, qc_required, qc_parameters_json
       FROM bill_of_processes
       WHERE project_id = ? AND UPPER(COALESCE(node_type, 'PROCESS')) NOT IN ('PRODUCT', 'START', 'END')
       ORDER BY step_sequence ASC`,
    )
    .all(projectId) as any[];

  const totalQty = Math.max(1, Number(project.qty) || 1);
  const lotSize = Math.max(
    1,
    Number(project.lot_size) || Math.min(10, totalQty),
  );
  const firstStep = processSteps[0] || null;
  const spkClean = String(project.spk_number || project.id)
    .replace(/[^A-Z0-9-]/gi, "")
    .slice(0, 12);

  targetDb.transaction(() => {
    let existingWots = targetDb
      .prepare(
        `SELECT * FROM work_order_tickets WHERE project_id = ? ORDER BY created_at ASC, lot_number ASC`,
      )
      .all(projectId) as any[];

    if (existingWots.length === 0) {
      const specs = buildWotsFromOrder(totalQty, lotSize);
      const insWot = targetDb.prepare(
        `INSERT INTO work_order_tickets (
           id, wot_number, lot_number, project_id, bop_id, current_bop_id,
           station_id, current_station_id, machine_id, qty, target_qty, is_tail, sequence_num,
           good_units, reject_units, rework_units, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 'PENDING')`,
      );
      for (const spec of specs) {
        const wotNumber = `WOT-${spkClean}-${String(spec.sequence).padStart(3, "0")}`;
        const wotId = `wot_${projectId}_${spec.sequence}`;
        insWot.run(
          wotId,
          wotNumber,
          wotNumber,
          projectId,
          firstStep?.id || null,
          firstStep?.id || null,
          firstStep?.station_id || null,
          firstStep?.station_id || null,
          firstStep?.assigned_machine_id || null,
          spec.targetQty,
          spec.targetQty,
          spec.isTail ? 1 : 0,
          spec.sequence,
        );
      }
      existingWots = targetDb
        .prepare(
          `SELECT * FROM work_order_tickets WHERE project_id = ? ORDER BY created_at ASC, lot_number ASC`,
        )
        .all(projectId) as any[];
    }

    const insExec = targetDb.prepare(
      `INSERT OR IGNORE INTO operation_executions (
         id, project_id, wot_id, wot_number, bop_id, station_id, machine_id,
         attempt_no, target_qty, planned_qty, is_tail, status, good_qty, scrap_qty, rework_qty
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'PLANNED', 0, 0, 0)`,
    );

    for (let wi = 0; wi < existingWots.length; wi++) {
      const wot = existingWots[wi];
      const wotQty = Math.max(1, Number(wot.target_qty || wot.qty) || 1);
      const isTail =
        Number(wot.is_tail || 0) === 1 ||
        (wi === existingWots.length - 1 && wotQty < lotSize)
          ? 1
          : 0;
      const wotNum = String(wot.wot_number || wot.lot_number || wot.id);
      for (const step of processSteps) {
        insExec.run(
          `OPEX-${wot.id}-${step.id}`,
          projectId,
          wot.id,
          wotNum,
          step.id,
          step.station_id || null,
          step.assigned_machine_id || null,
          wotQty,
          wotQty,
          isTail,
        );
      }
    }
  })();

  if (processSteps.length > 0) {
    syncBopDependencyEdges(projectId, targetDb);
  }
}

/**
 * Returns real WIP transfer & claim balance across all edges of a project.
 */
export function getWipEdgeBalancesForOperation(
  projectId: string,
  targetBopId: string,
  wotId: string,
  targetDb: Database.Database = defaultDb,
) {
  const edges = targetDb
    .prepare(
      `SELECT e.*, fb.process_name as from_process_name, fb.station_id as from_station_id,
              fb.qc_required as from_qc_required, fb.qc_parameters_json as from_qc_params
       FROM bop_dependency_edges e
       JOIN bill_of_processes fb ON fb.id = e.from_bop_id
       WHERE e.project_id = ? AND e.to_bop_id = ?`,
    )
    .all(projectId, targetBopId) as any[];

  const wot = targetDb
    .prepare(`SELECT * FROM work_order_tickets WHERE id = ? AND project_id = ?`)
    .get(wotId, projectId) as any;

  const wotQty = Math.max(1, Number(wot?.qty) || 1);
  const isTail = Number(wot?.is_tail || 0) === 1;

  return edges.map((edge) => {
    const transferMode = (edge.transfer_mode || "FULL_WOT") as WipTransferMode;
    const mappedEdgeKind: BopGraphEdge["edgeKind"] =
      edge.edge_kind === "CONTROL_ONLY"
        ? "CONTROL_ONLY"
        : edge.edge_kind === "COMPONENT"
          ? "COMPONENT"
          : edge.edge_kind === "QC_GATE"
            ? "QC_GATE"
            : "CONSUMPTIVE";
    const recipeNumerator = Number(edge.recipe_numerator || 1);
    const recipeDenominator = Number(edge.recipe_denominator || 1);
    const fixedBatchQty = edge.fixed_batch_qty ?? undefined;

    const requiredMinQty = computeRequiredEdgeInputQty(wotQty, {
      edgeKind: mappedEdgeKind,
      transferMode,
      fixedBatchQty,
      recipeNumerator,
      recipeDenominator,
    });

    const transferredRow = targetDb
      .prepare(
        `SELECT COALESCE(SUM(transfer_qty), 0) as total
         FROM wip_transfer_events
         WHERE project_id = ? AND wot_id = ? AND from_bop_id = ? AND to_bop_id = ? AND status = 'CONFIRMED'`,
      )
      .get(projectId, wotId, edge.from_bop_id, targetBopId) as {
      total: number;
    };

    const claimedRow = targetDb
      .prepare(
        `SELECT COALESCE(SUM(claimed_qty), 0) as total
         FROM wip_input_claims
         WHERE project_id = ? AND wot_id = ? AND from_bop_id = ? AND to_bop_id = ? AND status IN ('ACTIVE', 'CONSUMED')`,
      )
      .get(projectId, wotId, edge.from_bop_id, targetBopId) as { total: number };

    const upstreamExec = targetDb
      .prepare(
        `SELECT * FROM operation_executions WHERE project_id = ? AND wot_id = ? AND bop_id = ?`,
      )
      .get(projectId, wotId, edge.from_bop_id) as any;

    let upstreamQcReleasedQty = Number(upstreamExec?.good_qty || 0);
    let upstreamQcHoldQty = 0;
    if (upstreamExec?.id) {
      const qcAgg = targetDb
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN qc_disposition IN ('PASSED', 'NOT_REQUIRED') THEN qty ELSE 0 END), 0) as released_qty,
             COALESCE(SUM(CASE WHEN qc_disposition = 'PENDING' THEN qty ELSE 0 END), 0) as hold_qty
           FROM operation_output_events
           WHERE operation_execution_id = ?
             AND output_type IN ('GOOD', 'REWORK_PASSED')`,
        )
        .get(upstreamExec.id) as { released_qty?: number; hold_qty?: number } | undefined;
      if (qcAgg) {
        upstreamQcReleasedQty = Number(qcAgg.released_qty || 0);
        upstreamQcHoldQty = Number(qcAgg.hold_qty || 0);
      }
    }

    const transferredQty = Number(transferredRow?.total || 0);
    const claimedQty = Number(claimedRow?.total || 0);
    const unclaimedTransferredQty = Math.max(
      0,
      Number((transferredQty - claimedQty).toFixed(4)),
    );

    return {
      edgeId: edge.id,
      fromBopId: edge.from_bop_id,
      fromProcessName: edge.from_process_name,
      edgeKind: mappedEdgeKind,
      rawEdgeKind: edge.edge_kind,
      isIntraStation: edge.edge_kind === "INTRA_STATION",
      transferMode,
      fixedBatchQty,
      recipeNumerator,
      recipeDenominator,
      wotQty,
      isTail,
      requiredMinQty,
      upstreamGoodQty: Number(upstreamExec?.good_qty || 0),
      upstreamQcReleasedQty,
      upstreamQcHoldQty,
      upstreamStatus: upstreamExec?.status || "PLANNED",
      upstreamQcStatus: upstreamExec?.qc_status || "NOT_REQUIRED",
      transferredQty,
      claimedQty,
      availableQty: unclaimedTransferredQty,
      satisfied: unclaimedTransferredQty >= requiredMinQty,
    };
  });
}

function recalculateBopStepTotalsFromExecutions(
  targetDb: Database.Database,
  projectId: string,
  bopId: string,
) {
  const project = targetDb
    .prepare(`SELECT qty FROM projects WHERE id = ?`)
    .get(projectId) as { qty?: number } | undefined;
  const targetQty = Math.max(1, Number(project?.qty) || 1);

  const agg = targetDb
    .prepare(
      `SELECT COALESCE(SUM(good_qty), 0) as total_good,
              COALESCE(SUM(CASE WHEN status = 'RUNNING' THEN 1 ELSE 0 END), 0) as running_cnt,
              COUNT(*) as total_execs,
              COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END), 0) as completed_cnt
       FROM operation_executions
       WHERE project_id = ? AND bop_id = ?`,
    )
    .get(projectId, bopId) as any;

  const totalGood = Math.min(targetQty, Number(agg?.total_good || 0));
  const progress = Math.min(100, Math.round((totalGood / targetQty) * 100));
  const allExecCompleted =
    Number(agg?.total_execs || 0) > 0 &&
    Number(agg?.completed_cnt || 0) >= Number(agg?.total_execs || 0);
  const newStatus =
    totalGood >= targetQty || allExecCompleted
      ? "COMPLETED"
      : Number(agg?.running_cnt || 0) > 0 || totalGood > 0
        ? "RUNNING"
        : "PENDING";

  targetDb
    .prepare(
      `UPDATE bill_of_processes
       SET completed_qty = ?,
           progress = ?,
           status = ?,
           actual_start_date = CASE WHEN ? IN ('RUNNING', 'COMPLETED') THEN COALESCE(actual_start_date, CURRENT_TIMESTAMP) ELSE actual_start_date END,
           actual_end_date = CASE WHEN ? = 'COMPLETED' THEN COALESCE(actual_end_date, CURRENT_TIMESTAMP) ELSE actual_end_date END
       WHERE id = ?`,
    )
    .run(totalGood, progress, newStatus, newStatus, newStatus, bopId);

  targetDb
    .prepare(
      `UPDATE project_tasks
       SET progress = ?, status = ?
       WHERE id = ?`,
    )
    .run(progress, newStatus, bopId);

  return { totalGood, progress, newStatus };
}

function performBomBackflushInsideTx(
  targetDb: Database.Database,
  projectId: string,
  bopId: string,
  wotId: string,
  deltaGood: number,
  deltaScrap: number,
  actor: string,
) {
  const totalDeltaUnits = Math.max(0, deltaGood) + Math.max(0, deltaScrap);
  if (totalDeltaUnits <= 0) return [];

  const projectRow = targetDb
    .prepare(`SELECT qty FROM projects WHERE id = ?`)
    .get(projectId) as { qty?: number } | undefined;
  const totalProjectQty = Math.max(1, Number(projectRow?.qty) || 1);

  const firstProc = targetDb
    .prepare(
      `SELECT id FROM bill_of_processes
       WHERE project_id = ? AND UPPER(COALESCE(node_type, 'PROCESS')) NOT IN ('PRODUCT', 'START', 'END')
       ORDER BY step_sequence ASC LIMIT 1`,
    )
    .get(projectId) as { id: string } | undefined;
  const isPrimaryStep = !firstProc || firstProc.id === bopId;

  const boms = targetDb
    .prepare(
      `SELECT b.id as bom_id, b.item_id, b.required_qty, b.bop_process_id, b.substitute_item_id,
              COALESCE(b.substitute_qty_supplied, 0) as substitute_qty_supplied,
              COALESCE(i.uom, 'PCS') as uom
       FROM boms b
       LEFT JOIN items i ON i.id = b.item_id
       WHERE b.project_id = ?`,
    )
    .all(projectId) as any[];

  const backflushed: Array<{
    bom_id: string;
    item_id: string;
    qty_consumed: number;
  }> = [];

  for (const bom of boms) {
    const matchesPou = bom.bop_process_id
      ? bom.bop_process_id === bopId
      : isPrimaryStep;
    if (!matchesPou) continue;

    const unitRatio = Math.max(0, Number(bom.required_qty) || 0);
    if (unitRatio <= 0) continue;

    const totalReqQty = Number((unitRatio * totalProjectQty).toFixed(4));
    const existingRow = targetDb
      .prepare(
        `SELECT COALESCE(SUM(qty_consumed), 0) as already_consumed FROM bom_item_consumption WHERE bom_id = ?`,
      )
      .get(bom.bom_id) as { already_consumed: number };
    const alreadyConsumed = Number(existingRow?.already_consumed || 0);
    const requestedQty = Number((unitRatio * totalDeltaUnits).toFixed(4));
    const cappedConsume = Math.max(
      0,
      Math.min(requestedQty, Number((totalReqQty - alreadyConsumed).toFixed(4))),
    );
    if (cappedConsume <= 0) continue;

    const effectiveItemId =
      bom.substitute_item_id && Number(bom.substitute_qty_supplied) > 0
        ? bom.substitute_item_id
        : bom.item_id;
    const scrapQty = Number(
      (unitRatio * Math.max(0, deltaScrap)).toFixed(4),
    );
    const bicId = `BIC-${crypto.randomUUID()}`;

    targetDb
      .prepare(
        `INSERT INTO bom_item_consumption (id, bom_id, qty_consumed, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(bom_id) DO UPDATE SET
           qty_consumed = bom_item_consumption.qty_consumed + excluded.qty_consumed,
           updated_at = CURRENT_TIMESTAMP`,
      )
      .run(bicId, bom.bom_id, cappedConsume);

    const uom = bom.uom || "PCS";
    const goodConsumeQty = Math.max(
      0,
      Number((cappedConsume - scrapQty).toFixed(4)),
    );
    const goodMinor = toMinorUnits(goodConsumeQty, uom);
    const scrapMinor = toMinorUnits(scrapQty, uom);

    if (goodMinor > 0) {
      targetDb
        .prepare(
          `INSERT INTO shopfloor_material_events (
             id, project_id, item_id, bom_id, bop_id, wot_id, event_type, uom,
             quantity_minor, qty, terminal_id, source_command_id, source_line_no,
             evidence_class, actor, notes
           ) VALUES (?, ?, ?, ?, ?, ?, 'CONSUMED', ?, ?, ?, 'FLOOR_BACKFLUSH', ?, 1, 'CANONICAL_EXECUTION', ?, 'Operation execution output backflush')`,
        )
        .run(
          `SFME-${crypto.randomUUID()}`,
          projectId,
          effectiveItemId,
          bom.bom_id,
          bopId,
          wotId,
          uom,
          goodMinor,
          goodConsumeQty,
          `OP-BF-G-${bicId}`,
          actor,
        );
    }

    if (scrapMinor > 0) {
      targetDb
        .prepare(
          `INSERT INTO shopfloor_material_events (
             id, project_id, item_id, bom_id, bop_id, wot_id, event_type, uom,
             quantity_minor, qty, terminal_id, source_command_id, source_line_no,
             evidence_class, actor, notes
           ) VALUES (?, ?, ?, ?, ?, ?, 'SCRAPPED', ?, ?, ?, 'FLOOR_BACKFLUSH', ?, 2, 'CANONICAL_EXECUTION', ?, 'Operation execution scrap backflush')`,
        )
        .run(
          `SFME-${crypto.randomUUID()}`,
          projectId,
          effectiveItemId,
          bom.bom_id,
          bopId,
          wotId,
          uom,
          scrapMinor,
          scrapQty,
          `OP-BF-S-${bicId}`,
          actor,
        );
    }

    const totalMinorConsumed = goodMinor + scrapMinor;
    if (totalMinorConsumed > 0) {
      targetDb
        .prepare(
          `UPDATE shopfloor_material_claims
           SET consumed_minor = MIN(claimed_minor, consumed_minor + ?),
               status = CASE WHEN consumed_minor + ? >= claimed_minor THEN 'CONSUMED' ELSE status END,
               updated_at = CURRENT_TIMESTAMP
           WHERE project_id = ? AND item_id = ? AND (wot_id = ? OR bop_id = ?) AND status = 'ACTIVE'`,
        )
        .run(
          totalMinorConsumed,
          totalMinorConsumed,
          projectId,
          effectiveItemId,
          wotId,
          bopId,
        );
    }

    recomputeProjectFloorBalanceForItem(
      targetDb,
      projectId,
      effectiveItemId,
      uom,
    );
    backflushed.push({
      bom_id: bom.bom_id,
      item_id: effectiveItemId,
      qty_consumed: cappedConsume,
    });
  }

  return backflushed;
}

export interface RecordOperationOutputInput {
  project_id: string;
  bop_id: string;
  wot_id: string;
  delta_good_qty: number;
  delta_scrap_qty?: number;
  delta_rework_qty?: number;
  actor: string;
  command_id?: string;
  auto_transfer_to_bop_id?: string;
  auto_transfer_all_downstream?: boolean;
  notes?: string;
}

/**
 * Records unit/lot production output atomically (`operation_output_events`),
 * enforces strict output mass balance (`good + scrap <= planned_qty`),
 * triggers BOM floor backflush + claim settlement, and optionally executes
 * an atomic `Complete & Transfer` inside the same `.immediate()` transaction.
 */
export function recordOperationOutput(
  input: RecordOperationOutputInput,
  targetDb: Database.Database = defaultDb,
) {
  const commandId =
    input.command_id || `OPOUT-${crypto.randomUUID()}`;
  const deltaGood = Math.max(0, Number(input.delta_good_qty) || 0);
  const deltaScrap = Math.max(0, Number(input.delta_scrap_qty) || 0);
  const deltaRework = Math.max(0, Number(input.delta_rework_qty) || 0);

  if (deltaGood + deltaScrap + deltaRework <= 0) {
    throw new ProductionExecutionError(
      400,
      "INVALID_OUTPUT_QTY",
      "delta_good_qty, delta_scrap_qty, or delta_rework_qty must be > 0.",
    );
  }

  const runImmediate = targetDb.transaction(() => {
    const cached = findCommandReceipt(targetDb, commandId, input);
    if (cached) return { ...cached, idempotent_replay: true };

    ensureCanonicalWotsAndExecutions(input.project_id, targetDb);

    const exec = targetDb
      .prepare(
        `SELECT oe.*, bp.process_name, bp.qc_required, bp.qc_parameters_json, bp.station_id as bop_station_id
         FROM operation_executions oe
         JOIN bill_of_processes bp ON bp.id = oe.bop_id
         WHERE oe.project_id = ? AND oe.wot_id = ? AND oe.bop_id = ?`,
      )
      .get(input.project_id, input.wot_id, input.bop_id) as any;

    if (!exec) {
      throw new ProductionExecutionError(
        404,
        "OPERATION_EXECUTION_NOT_FOUND",
        `Operation execution for WOT '${input.wot_id}' and BOP '${input.bop_id}' not found.`,
      );
    }

    if (exec.status !== "RUNNING" && exec.status !== "COMPLETED") {
      throw new ProductionExecutionError(
        409,
        "OPERATION_NOT_RUNNING",
        `Operation '${exec.process_name}' for WOT '${input.wot_id}' is '${exec.status}'. Start execution first before recording output.`,
        { status: exec.status },
      );
    }

    const plannedQty = Math.max(1, Number(exec.planned_qty ?? exec.target_qty) || 1);
    const currentGood = Number(exec.good_qty || 0);
    const currentScrap = Number(exec.scrap_qty || 0);
    const nextGood = Number((currentGood + deltaGood).toFixed(4));
    const nextScrap = Number((currentScrap + deltaScrap).toFixed(4));
    const nextRework = Number((Number(exec.rework_qty || 0) + deltaRework).toFixed(4));

    if (nextGood + nextScrap > plannedQty + 1e-6) {
      throw new ProductionExecutionError(
        409,
        "OUTPUT_EXCEEDS_PLANNED_QTY",
        `Mass-balance violation: cumulative good (${nextGood}) + scrap (${nextScrap}) exceeds WOT planned qty (${plannedQty}).`,
        { plannedQty, currentGood, currentScrap, requestedGood: deltaGood, requestedScrap: deltaScrap },
      );
    }

    const requiresQc = stepRequiresQcGate(exec);
    const qcDisposition = requiresQc ? "PENDING" : "NOT_REQUIRED";

    if (deltaGood > 0) {
      targetDb
        .prepare(
          `INSERT INTO operation_output_events (
             id, operation_execution_id, project_id, wot_id, bop_id,
             output_type, qty, qc_disposition, actor, notes, command_id
           ) VALUES (?, ?, ?, ?, ?, 'GOOD', ?, ?, ?, ?, ?)`,
        )
        .run(
          `OOE-${crypto.randomUUID()}`,
          exec.id,
          input.project_id,
          input.wot_id,
          input.bop_id,
          deltaGood,
          qcDisposition,
          input.actor,
          input.notes || null,
          `${commandId}-G`,
        );
    }

    if (deltaScrap > 0) {
      targetDb
        .prepare(
          `INSERT INTO operation_output_events (
             id, operation_execution_id, project_id, wot_id, bop_id,
             output_type, qty, qc_disposition, actor, notes, command_id
           ) VALUES (?, ?, ?, ?, ?, 'SCRAP', ?, 'FAILED', ?, ?, ?)`,
        )
        .run(
          `OOE-${crypto.randomUUID()}`,
          exec.id,
          input.project_id,
          input.wot_id,
          input.bop_id,
          deltaScrap,
          input.actor,
          input.notes || null,
          `${commandId}-S`,
        );
    }

    if (deltaRework > 0) {
      targetDb
        .prepare(
          `INSERT INTO operation_output_events (
             id, operation_execution_id, project_id, wot_id, bop_id,
             output_type, qty, qc_disposition, actor, notes, command_id
           ) VALUES (?, ?, ?, ?, ?, 'REWORK_REQUIRED', ?, 'REWORK', ?, ?, ?)`,
        )
        .run(
          `OOE-${crypto.randomUUID()}`,
          exec.id,
          input.project_id,
          input.wot_id,
          input.bop_id,
          deltaRework,
          input.actor,
          input.notes || null,
          `${commandId}-R`,
        );
    }

    const isCompleted = nextGood + nextScrap >= plannedQty;
    const nextOpStatus = isCompleted ? "COMPLETED" : "RUNNING";
    const nextQcStatus = requiresQc ? "PENDING" : "NOT_REQUIRED";

    targetDb
      .prepare(
        `UPDATE operation_executions
         SET good_qty = ?,
             scrap_qty = ?,
             rework_qty = ?,
             status = ?,
             qc_status = ?,
             completed_at = CASE WHEN ? = 'COMPLETED' THEN COALESCE(completed_at, CURRENT_TIMESTAMP) ELSE completed_at END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(
        nextGood,
        nextScrap,
        nextRework,
        nextOpStatus,
        nextQcStatus,
        nextOpStatus,
        exec.id,
      );

    // If completed, release active claims & machine/operator reservations on this execution
    if (isCompleted) {
      targetDb
        .prepare(
          `UPDATE wip_input_claims SET status = 'CONSUMED', updated_at = CURRENT_TIMESTAMP
           WHERE operation_execution_id = ? AND status = 'ACTIVE'`,
        )
        .run(exec.id);
      targetDb
        .prepare(
          `UPDATE resource_reservations SET status = 'RELEASED', released_at = CURRENT_TIMESTAMP
           WHERE operation_execution_id = ? AND status = 'ACTIVE'`,
        )
        .run(exec.id);
    }

    // Perform BOM floor backflush
    const backflushed = performBomBackflushInsideTx(
      targetDb,
      input.project_id,
      input.bop_id,
      input.wot_id,
      deltaGood,
      deltaScrap,
      input.actor,
    );

    // Update WOT progress metadata & aggregate BOP step totals
    const wotRow = targetDb
      .prepare(`SELECT process_progress_json FROM work_order_tickets WHERE id = ?`)
      .get(input.wot_id) as { process_progress_json?: string } | undefined;
    let progressMap: Record<string, number> = {};
    try {
      progressMap = wotRow?.process_progress_json
        ? JSON.parse(wotRow.process_progress_json)
        : {};
    } catch {
      progressMap = {};
    }
    progressMap[input.bop_id] = nextGood;

    targetDb
      .prepare(
        `UPDATE work_order_tickets
         SET process_progress_json = ?,
             good_units = ?,
             reject_units = COALESCE(reject_units, 0) + ?,
             rework_units = COALESCE(rework_units, 0) + ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(
        JSON.stringify(progressMap),
        nextGood,
        deltaScrap,
        deltaRework,
        input.wot_id,
      );

    const bopTotals = recalculateBopStepTotalsFromExecutions(
      targetDb,
      input.project_id,
      input.bop_id,
    );

    // Optional atomic Complete & Transfer in the SAME transaction
    const transfers: any[] = [];
    if (
      input.auto_transfer_to_bop_id ||
      (input.auto_transfer_all_downstream && isCompleted)
    ) {
      if (requiresQc) {
        throw new ProductionExecutionError(
          409,
          "QC_HOLD_PENDING",
          `Output '${exec.process_name}' requires QC inspection before transfer. Pass QC first, then confirm WIP transfer.`,
        );
      }

      const targetEdges = input.auto_transfer_to_bop_id
        ? targetDb
            .prepare(
              `SELECT * FROM bop_dependency_edges
               WHERE project_id = ? AND from_bop_id = ? AND to_bop_id = ?`,
            )
            .all(
              input.project_id,
              input.bop_id,
              input.auto_transfer_to_bop_id,
            )
        : targetDb
            .prepare(
              `SELECT * FROM bop_dependency_edges
               WHERE project_id = ? AND from_bop_id = ?`,
            )
            .all(input.project_id, input.bop_id);

      for (const edge of targetEdges as any[]) {
        const resTransfer = confirmWipTransferInsideTx(targetDb, {
          project_id: input.project_id,
          wot_id: input.wot_id,
          from_bop_id: input.bop_id,
          to_bop_id: edge.to_bop_id,
          transfer_qty: deltaGood,
          actor: input.actor,
          command_id: `${commandId}-XFER-${edge.to_bop_id}`,
          notes: input.notes || "Atomic Complete & Transfer",
        });
        transfers.push(resTransfer);
      }
    }

    const result = {
      ok: true,
      command_id: commandId,
      execution_id: exec.id,
      project_id: input.project_id,
      wot_id: input.wot_id,
      bop_id: input.bop_id,
      good_qty: nextGood,
      scrap_qty: nextScrap,
      rework_qty: nextRework,
      planned_qty: plannedQty,
      status: nextOpStatus,
      qc_status: nextQcStatus,
      bop_totals: bopTotals,
      backflushed,
      transfers,
      idempotent_replay: false,
    };

    storeCommandReceipt(
      targetDb,
      commandId,
      "RECORD_OPERATION_OUTPUT",
      input.actor,
      input,
      result,
    );

    return result;
  });

  return runImmediate.immediate();
}

export function recordOperationQcDisposition(
  params: {
    project_id: string;
    wot_id: string;
    bop_id: string;
    disposition: "PASSED" | "WAIVED" | "FAILED" | "REWORK";
    actor: string;
    notes?: string;
    command_id?: string;
  },
  targetDb: Database.Database = defaultDb,
) {
  const commandId =
    params.command_id || `OPQC-${crypto.randomUUID()}`;

  const runImmediate = targetDb.transaction(() => {
    const cached = findCommandReceipt(targetDb, commandId, params);
    if (cached) return { ...cached, idempotent_replay: true };

    const exec = targetDb
      .prepare(
        `SELECT * FROM operation_executions WHERE project_id = ? AND wot_id = ? AND bop_id = ?`,
      )
      .get(params.project_id, params.wot_id, params.bop_id) as any;
    if (!exec) {
      throw new ProductionExecutionError(
        404,
        "OPERATION_EXECUTION_NOT_FOUND",
        "Operation execution not found for QC disposition.",
      );
    }

    targetDb
      .prepare(
        `UPDATE operation_output_events
         SET qc_disposition = ?
         WHERE operation_execution_id = ? AND output_type IN ('GOOD', 'REWORK_PASSED') AND qc_disposition = 'PENDING'`,
      )
      .run(params.disposition, exec.id);

    targetDb
      .prepare(
        `UPDATE operation_executions
         SET qc_status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(params.disposition, exec.id);

    const res = {
      ok: true,
      command_id: commandId,
      execution_id: exec.id,
      project_id: params.project_id,
      wot_id: params.wot_id,
      bop_id: params.bop_id,
      qc_status: params.disposition,
      idempotent_replay: false,
    };
    storeCommandReceipt(
      targetDb,
      commandId,
      "RECORD_OPERATION_QC",
      params.actor,
      params,
      res,
    );
    return res;
  });

  return runImmediate.immediate();
}

export interface ConfirmWipTransferInput {
  project_id: string;
  wot_id: string;
  from_bop_id: string;
  to_bop_id: string;
  transfer_qty?: number;
  actor: string;
  command_id?: string;
  notes?: string;
}

function confirmWipTransferInsideTx(
  targetDb: Database.Database,
  input: ConfirmWipTransferInput,
) {
  const edge = targetDb
    .prepare(
      `SELECT e.*, fb.process_name as from_name, fb.station_id as from_station_id,
              tb.process_name as to_name, tb.station_id as to_station_id
       FROM bop_dependency_edges e
       JOIN bill_of_processes fb ON fb.id = e.from_bop_id
       JOIN bill_of_processes tb ON tb.id = e.to_bop_id
       WHERE e.project_id = ? AND e.from_bop_id = ? AND e.to_bop_id = ?`,
    )
    .get(input.project_id, input.from_bop_id, input.to_bop_id) as any;

  if (!edge) {
    throw new ProductionExecutionError(
      400,
      "INVALID_WIP_EDGE",
      `No dependency edge exists between '${input.from_bop_id}' and '${input.to_bop_id}'.`,
    );
  }

  const fromExec = targetDb
    .prepare(
      `SELECT * FROM operation_executions WHERE project_id = ? AND wot_id = ? AND bop_id = ?`,
    )
    .get(input.project_id, input.wot_id, input.from_bop_id) as any;

  if (!fromExec) {
    throw new ProductionExecutionError(
      404,
      "OPERATION_EXECUTION_NOT_FOUND",
      `Upstream operation execution '${input.from_bop_id}' for WOT '${input.wot_id}' not found.`,
    );
  }

  const wot = targetDb
    .prepare(`SELECT * FROM work_order_tickets WHERE id = ? AND project_id = ?`)
    .get(input.wot_id, input.project_id) as any;
  const wotQty = Math.max(1, Number(wot?.qty || fromExec.planned_qty || 1));
  const isTail =
    Number(wot?.is_tail || fromExec.is_tail_lot || 0) === 1;

  // Query QC-cleared good output minus already-transferred qty (strict conservation)
  const qcClearedRow = targetDb
    .prepare(
      `SELECT COALESCE(SUM(qty), 0) as total
       FROM operation_output_events
       WHERE operation_execution_id = ?
         AND output_type IN ('GOOD', 'REWORK_PASSED')
         AND qc_disposition IN ('PASSED', 'WAIVED', 'NOT_REQUIRED')`,
    )
    .get(fromExec.id) as { total: number };

  const pendingQcRow = targetDb
    .prepare(
      `SELECT COALESCE(SUM(qty), 0) as total
       FROM operation_output_events
       WHERE operation_execution_id = ?
         AND output_type IN ('GOOD', 'REWORK_PASSED')
         AND qc_disposition = 'PENDING'`,
    )
    .get(fromExec.id) as { total: number };

  const depMode = String(
    edge.dependency_mode ||
      (String(edge.edge_kind || "").toUpperCase() === "CONTROL_ONLY"
        ? "CONTROL_ONLY"
        : "CONSUMPTIVE"),
  ).toUpperCase();

  // For CONSUMPTIVE edges (the default for all physical WIP routing), conserve total output across
  // ALL outgoing CONSUMPTIVE branches from (project_id, wot_id, from_bop_id) so branching cannot double-spend!
  const alreadyTransferredThisEdgeRow = targetDb
    .prepare(
      `SELECT COALESCE(SUM(transfer_qty), 0) as total
       FROM wip_transfer_events
       WHERE project_id = ? AND wot_id = ? AND from_bop_id = ? AND to_bop_id = ? AND status = 'CONFIRMED'`,
    )
    .get(input.project_id, input.wot_id, input.from_bop_id, input.to_bop_id) as {
    total: number;
  };

  const alreadyTransferredPoolRow =
    depMode === "CONTROL_ONLY"
      ? alreadyTransferredThisEdgeRow
      : (targetDb
          .prepare(
            `SELECT COALESCE(SUM(wte.transfer_qty), 0) as total
             FROM wip_transfer_events wte
             LEFT JOIN bop_dependency_edges e
               ON e.project_id = wte.project_id
              AND e.from_bop_id = wte.from_bop_id
              AND e.to_bop_id = wte.to_bop_id
             WHERE wte.project_id = ?
               AND wte.wot_id = ?
               AND wte.from_bop_id = ?
               AND wte.status = 'CONFIRMED'
               AND UPPER(COALESCE(e.dependency_mode, CASE WHEN UPPER(COALESCE(wte.edge_kind, '')) = 'CONTROL_ONLY' THEN 'CONTROL_ONLY' ELSE 'CONSUMPTIVE' END)) != 'CONTROL_ONLY'`,
          )
          .get(input.project_id, input.wot_id, input.from_bop_id) as {
          total: number;
        });

  const qcClearedTotal = Number(qcClearedRow?.total || 0);
  const alreadyTransferredOnEdge = Number(alreadyTransferredThisEdgeRow?.total || 0);
  const alreadyTransferredFromPool = Number(alreadyTransferredPoolRow?.total || 0);
  const transferableBalance = Math.max(
    0,
    Number((qcClearedTotal - alreadyTransferredFromPool).toFixed(4)),
  );

  if (transferableBalance <= 0 && Number(pendingQcRow?.total || 0) > 0) {
    throw new ProductionExecutionError(
      409,
      "QC_HOLD_PENDING",
      `Cannot transfer WIP from '${edge.from_name}': ${pendingQcRow.total} unit(s) still awaiting QC approval.`,
      { pendingQcQty: pendingQcRow.total },
    );
  }

  const requiredThreshold = computeRequiredEdgeInputQty(wotQty, {
    edgeKind: (depMode === "CONTROL_ONLY" ? "CONTROL_ONLY" : "CONSUMPTIVE") as BopGraphEdge["edgeKind"],
    transferMode: edge.transfer_mode as WipTransferMode,
    fixedBatchQty: edge.fixed_batch_qty ?? undefined,
    recipeNumerator: Number(edge.recipe_numerator || 1),
    recipeDenominator: Number(edge.recipe_denominator || 1),
  });

  const requestedTransferQty =
    input.transfer_qty !== undefined
      ? Number(input.transfer_qty)
      : transferableBalance;

  if (!Number.isFinite(requestedTransferQty) || requestedTransferQty <= 0) {
    throw new ProductionExecutionError(
      409,
      "INSUFFICIENT_WIP_OUTPUT",
      `No QC-cleared output available to transfer from '${edge.from_name}' (cleared=${qcClearedTotal}, transferred_pool=${alreadyTransferredFromPool}).`,
      { qcClearedTotal, alreadyTransferred: alreadyTransferredFromPool, transferableBalance },
    );
  }

  if (requestedTransferQty > transferableBalance + 1e-6) {
    throw new ProductionExecutionError(
      409,
      "WIP_MASS_BALANCE_EXCEEDED",
      `Transfer qty (${requestedTransferQty}) exceeds available QC-cleared output pool (${transferableBalance}) for '${edge.from_name}' (cleared=${qcClearedTotal}, already_transferred_branches=${alreadyTransferredFromPool}).`,
      {
        requestedTransferQty,
        transferableBalance,
        qcClearedTotal,
        alreadyTransferred: alreadyTransferredFromPool,
        dependencyMode: depMode,
      },
    );
  }

  const cumulativeAfter = Number((alreadyTransferredOnEdge + requestedTransferQty).toFixed(4));
  if (cumulativeAfter + 1e-6 < requiredThreshold) {
    throw new ProductionExecutionError(
      409,
      "FULL_WOT_HANDOFF_REQUIRED",
      `Edge '${edge.from_name} -> ${edge.to_name}' (${edge.edge_kind}, mode=${edge.transfer_mode}) requires ${requiredThreshold} units before release (cumulative after transfer would be ${cumulativeAfter}/${requiredThreshold}${isTail ? " [tail lot]" : ""}).`,
      {
        edgeKind: edge.edge_kind,
        transferMode: edge.transfer_mode,
        requiredThreshold,
        cumulativeAfter,
        isTail,
      },
    );
  }

  const transferId = `WTE-${crypto.randomUUID()}`;
  targetDb
    .prepare(
      `INSERT INTO wip_transfer_events (
         id, project_id, wot_id, from_bop_id, to_bop_id,
         from_station_id, to_station_id, edge_kind, transfer_mode,
         transfer_qty, status, actor, command_id, notes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?)`,
    )
    .run(
      transferId,
      input.project_id,
      input.wot_id,
      input.from_bop_id,
      input.to_bop_id,
      edge.from_station_id || null,
      edge.to_station_id || null,
      edge.edge_kind,
      edge.transfer_mode,
      requestedTransferQty,
      input.actor,
      input.command_id || transferId,
      input.notes || null,
    );

  // Move active WOT pointer to downstream step if all planned qty is transferred
  if (cumulativeAfter >= wotQty - 1e-6 || edge.transfer_mode === "PIECE_FLOW") {
    const nextStatus =
      edge.edge_kind === "INTER_STATION" ? "TRANSFERRED" : "QUEUED";
    targetDb
      .prepare(
        `UPDATE work_order_tickets
         SET current_bop_id = ?,
             current_process_id = ?,
             current_station_id = COALESCE(?, current_station_id),
             source_station_id = ?,
             target_station_id = COALESCE(?, target_station_id),
             status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(
        input.to_bop_id,
        input.to_bop_id,
        edge.to_station_id || null,
        edge.from_station_id || null,
        edge.to_station_id || null,
        nextStatus,
        input.wot_id,
      );
  }

  try {
    targetDb
      .prepare(
        `INSERT INTO wot_travel_logs (
           id, wot_id, event_type, station_id, process_id, user_name, metadata
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        `WTL-${crypto.randomUUID()}`,
        input.wot_id,
        edge.edge_kind === "INTER_STATION"
          ? "INTER_STATION_TRANSFER"
          : "INTRA_STATION_WOT_TRANSFER",
        edge.to_station_id || edge.from_station_id || null,
        input.to_bop_id,
        input.actor,
        JSON.stringify({
          transfer_id: transferId,
          from_bop_id: input.from_bop_id,
          to_bop_id: input.to_bop_id,
          transfer_qty: requestedTransferQty,
          transfer_mode: edge.transfer_mode,
          is_tail: isTail,
        }),
      );
  } catch {
    // non-fatal audit log
  }

  return {
    transfer_id: transferId,
    from_bop_id: input.from_bop_id,
    to_bop_id: input.to_bop_id,
    edge_kind: edge.edge_kind,
    transfer_mode: edge.transfer_mode,
    transfer_qty: requestedTransferQty,
    is_tail: isTail,
  };
}

export function confirmWipTransfer(
  input: ConfirmWipTransferInput,
  targetDb: Database.Database = defaultDb,
) {
  const commandId =
    input.command_id || `WIPXFER-${crypto.randomUUID()}`;

  const runImmediate = targetDb.transaction(() => {
    const cached = findCommandReceipt(targetDb, commandId, input);
    if (cached) return { ...cached, idempotent_replay: true };

    ensureCanonicalWotsAndExecutions(input.project_id, targetDb);
    const transfer = confirmWipTransferInsideTx(targetDb, {
      ...input,
      command_id: commandId,
    });
    const res = {
      ok: true,
      command_id: commandId,
      ...transfer,
      idempotent_replay: false,
    };
    storeCommandReceipt(
      targetDb,
      commandId,
      "CONFIRM_WIP_TRANSFER",
      input.actor,
      input,
      res,
    );
    return res;
  });

  return runImmediate.immediate();
}
