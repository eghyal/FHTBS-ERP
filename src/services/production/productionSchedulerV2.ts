import crypto from "crypto";
import db from "../../db/database.ts";
import {
  addWorkingDaysJakarta,
  createJakartaShiftCalendar,
  getTodayJakartaIso,
  jakartaDateToWorkingMinuteStart,
  snapToWorkingDayJakarta,
  workingMinutesOffsetToJakartaInstant,
  type FactoryShiftCalendar,
} from "../../domain/manufacturing/calendar.ts";
import {
  buildWotsFromOrder,
  type CanonicalWotSpec,
} from "../../domain/manufacturing/wot.ts";
import {
  allocateByWeightsMinor,
  fromMinorUnits,
  toMinorUnits,
} from "../../domain/manufacturing/quantity.ts";
import {
  computeTimePhasedNetRequirements,
  type OperationWotMaterialNeed,
} from "../../domain/manufacturing/materialRequirements.ts";
import {
  syncBopDependencyEdges,
  type BopEdgeRecord,
} from "./wipTransferService.ts";

export interface ScheduledOperationWotRow {
  id: string;
  plan_version_id: string;
  project_id: string;
  bop_id: string;
  process_name: string;
  step_sequence: number;
  station_id: string | null;
  machine_id: string | null;
  wot_number: string;
  wot_sequence: number;
  wot_target_qty: number;
  is_tail: boolean;
  start_min: number;
  end_min: number;
  planned_start_wib: string;
  planned_end_wib: string;
  planned_start_date: string;
  planned_end_date: string;
  setup_minutes: number;
  run_minutes: number;
  teardown_minutes: number;
  wait_material_minutes: number;
  is_critical_path: boolean;
  slack_minutes: number;
}

export interface MaterialNeedRow {
  id: string;
  plan_version_id: string;
  project_id: string;
  bop_id: string;
  process_name: string;
  station_id: string | null;
  wot_number: string;
  wot_sequence: number;
  is_tail: boolean;
  item_id: string;
  item_code: string;
  item_name: string;
  uom: string;
  gross_need_qty: number;
  gross_need_minor: number;
  need_date_iso: string;
  need_wib_timestamp: string;
}

export interface ScheduleSimulationV2Result {
  plan_version_id: string;
  version_number: number;
  project_id: string;
  project_name: string;
  status: "SIMULATED" | "COMMITTED";
  input_hash: string;
  total_order_qty: number;
  lot_size: number;
  total_wots: number;
  wots: CanonicalWotSpec[];
  shift_hours: number;
  factory_factor: number;
  planned_start_date: string;
  planned_end_date: string;
  makespan_working_hours: number;
  replan_iterations: number;
  converged: boolean;
  has_material_delays: boolean;
  delayed_items: Array<{
    item_id: string;
    item_code: string;
    item_name: string;
    need_date_iso: string;
    feasible_qc_ready_date_iso: string;
    delay_working_days: number;
  }>;
  machine_contentions_avoided: number;
  downtime_shifts_applied: number;
  operations: ScheduledOperationWotRow[];
  material_needs: MaterialNeedRow[];
}

function safeJsonArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map(String).filter(Boolean);
  if (typeof val === "string" && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export class SchedulerV2Error extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "SchedulerV2Error";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Computes a deterministic SHA-256 hash over a project's live engineering/supply/capacity inputs:
 * project qty/lot/shift/start_date, BOMs, supplier lead times & MOQs, inventory & floor stock,
 * BOP steps & edges, active machine NDPs & broken machines, committed OWO overtime, and
 * cross-project active/frozen resource reservations.
 */
export function computeProjectPlanningInputHash(projectId: string, database: any = db): string {
  const proj = database
    .prepare(
      `SELECT id, qty, lot_size, shift_hours, factory_factor, start_date, due_date, planned_completion_date, bom_status, bop_status
       FROM projects WHERE id = ? OR spk_number = ? LIMIT 1`,
    )
    .get(projectId, projectId) as any;

  const actualProjectId = proj?.id || projectId;

  const boms = database
    .prepare(
      `SELECT b.id, b.item_id, b.required_qty, b.bop_process_id, COALESCE(b.reference, '') as bom_ref,
              COALESCE(i.lead_time_days, 4) as item_lt, COALESCE(i.moq, 1) as item_moq,
              COALESCE(i.order_multiple, 1) as item_mult
       FROM boms b
       LEFT JOIN items i ON i.id = b.item_id
       WHERE b.project_id = ?
       ORDER BY b.id ASC`,
    )
    .all(actualProjectId) as any[];

  const bops = database
    .prepare(
      `SELECT b.id, b.process_name, b.step_sequence, b.node_type, b.station_id, b.assigned_machine_id, b.machine_id,
              b.cycle_time_minutes, b.setup_time_minutes, b.teardown_time_minutes, b.predecessor_ids,
              b.transfer_mode, b.bom_allocations,
              m.operational_status as machine_op_status, m.machine_status as machine_hw_status
       FROM bill_of_processes b
       LEFT JOIN items m ON m.id = COALESCE(b.assigned_machine_id, b.machine_id)
       WHERE b.project_id = ?
       ORDER BY b.step_sequence ASC, b.id ASC`,
    )
    .all(actualProjectId) as any[];

  const edges = database
    .prepare(
      `SELECT COALESCE(from_bop_id, from_step_id) as from_bop_id,
              COALESCE(to_bop_id, to_step_id) as to_bop_id,
              edge_kind, COALESCE(dependency_mode, 'CONSUMPTIVE') as dependency_mode,
              transfer_mode, fixed_batch_qty, recipe_numerator, recipe_denominator
       FROM bop_dependency_edges
       WHERE project_id = ?
       ORDER BY from_bop_id ASC, to_bop_id ASC`,
    )
    .all(actualProjectId) as any[];

  const openPos = database
    .prepare(
      `SELECT po.id, po.status, po.expected_date, pri.item_id, pri.qty
       FROM pr_items pri
       JOIN purchase_orders po ON pri.po_id = po.id
       LEFT JOIN purchase_requests pr ON pri.pr_id = pr.id
       WHERE COALESCE(po.archived, 0) = 0 AND po.status IN ('DRAFTED','PENDING','ISSUED','PARTIAL')
         AND (pr.project_id = ? OR COALESCE(pr.project_id, 'GENERAL') = 'GENERAL')
       ORDER BY po.id ASC, pri.item_id ASC`,
    )
    .all(actualProjectId) as any[];

  const itemIds = Array.from(new Set(boms.map((b) => String(b.item_id)).filter(Boolean)));
  const stockSignals =
    itemIds.length > 0
      ? (database
          .prepare(
            `SELECT i.item_id, COALESCE(SUM(i.free_stock), 0) as free_stock, COALESCE(MAX(i.min_stock), 0) as min_stock
             FROM inventory i
             WHERE i.item_id IN (${itemIds.map(() => "?").join(",")})
             GROUP BY i.item_id
             ORDER BY i.item_id ASC`,
          )
          .all(...itemIds) as any[])
      : [];

  const supplierLeadTimes =
    itemIds.length > 0
      ? (database
          .prepare(
            `SELECT isp.item_id, isp.supplier_id, COALESCE(isp.lead_time_days, s.lead_time_days, 4) as lt,
                    COALESCE(isp.moq, 1) as moq, COALESCE(isp.order_multiple, 1) as mult
             FROM item_supplier_prices isp
             LEFT JOIN suppliers s ON isp.supplier_id = s.id
             WHERE isp.item_id IN (${itemIds.map(() => "?").join(",")})
             ORDER BY isp.item_id ASC, isp.supplier_id ASC`,
          )
          .all(...itemIds) as any[])
      : [];

  const activeNdps = database
    .prepare(
      `SELECT id, machine_id, affected_machine_id, estimated_down_hours, status
       FROM notice_to_down_processes
       WHERE status IN ('ACTIVE', 'BLOCKED_PENDING_PROCUREMENT')
       ORDER BY id ASC`,
    )
    .all() as any[];

  let committedOt: any[] = [];
  try {
    committedOt = database
      .prepare(
        `SELECT o.id, o.revision, o.total_man_hours, o.total_machine_hours,
                a.shift_date, a.start_time_wib, a.end_time_wib, a.planned_minutes, a.workday_pattern
         FROM overtime_orders o
         JOIN overtime_assignments a ON a.order_id = o.id
         WHERE o.status = 'COMMITTED'
           AND a.assignment_status IN ('ACCEPTED', 'CONFIRMED')
           AND o.project_id = ?
         ORDER BY a.shift_date ASC, o.id ASC, a.id ASC`,
      )
      .all(actualProjectId) as any[];
  } catch {
    committedOt = [];
  }

  const otherReservations = database
    .prepare(
      `SELECT resource_id, start_epoch_min, end_epoch_min, status, is_frozen
       FROM resource_reservations
       WHERE project_id != ? AND status IN ('PLANNED', 'FROZEN', 'ACTIVE')
       ORDER BY resource_id ASC, start_epoch_min ASC`,
    )
    .all(actualProjectId) as any[];

  const payload = {
    project: proj || { id: actualProjectId },
    boms,
    bops,
    edges,
    openPos,
    stockSignals,
    supplierLeadTimes,
    activeNdps,
    committedOt,
    otherReservations,
  };

  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex")
    .slice(0, 24);
}

interface BusyInterval {
  startMin: number;
  endMin: number;
}

function findNextAvailableSlot(
  earliestMin: number,
  durationMin: number,
  busyIntervals: BusyInterval[],
): number {
  const sorted = [...busyIntervals].sort((a, b) => a.startMin - b.startMin);
  let candidate = Math.max(0, Math.round(earliestMin));
  for (const iv of sorted) {
    if (candidate + durationMin <= iv.startMin) {
      break;
    }
    if (candidate < iv.endMin) {
      candidate = iv.endMin;
    }
  }
  return candidate;
}

/**
 * Finite-Capacity Discrete-Event Production Scheduler V2
 * Schedules every (Operation x WOT) respecting:
 * - Asia/Jakarta working-day & break shift calendar
 * - Explicit setup/run/teardown minutes
 * - Machine contention across concurrent steps AND frozen reservations from other projects
 * - Active machine NDPs / BROKEN machine statuses
 * - BOP dependency DAG edges & canonical transfer modes (FULL_WOT default incl. intra-station)
 * - Bounded material-feedback replan loop (max 5 iterations)
 */
export function runFiniteCapacitySchedulerV2(params: {
  projectId: string;
  startDateOverride?: string;
  lotSizeOverride?: number;
  shiftHoursOverride?: number;
  factoryFactorOverride?: number;
  persistMode?: "NONE" | "SIMULATED" | "COMMITTED";
  actor?: string;
  maxReplanIterations?: number;
}): ScheduleSimulationV2Result {
  const project = db
    .prepare(
      `SELECT p.*, COALESCE(p.spk_number, p.id) as spk_ref
       FROM projects p WHERE p.id = ? OR p.spk_number = ? LIMIT 1`,
    )
    .get(params.projectId, params.projectId) as any;

  if (!project) {
    throw new Error(`Project not found: ${params.projectId}`);
  }

  const actualProjectId = String(project.id);
  const totalOrderQty = Math.max(1, Number(project.qty || 10));
  const lotSize = Math.max(
    1,
    Number(params.lotSizeOverride || project.lot_size || 10),
  );
  const shiftHours = Math.max(
    1,
    Math.min(24, Number(params.shiftHoursOverride || project.shift_hours || 8)),
  );
  const rawFf = Number(params.factoryFactorOverride ?? project.factory_factor ?? 85);
  const ffRatio = Math.max(0.2, Math.min(1.5, rawFf > 2 ? rawFf / 100 : rawFf || 0.85));
  const ffPercent = Math.round(ffRatio * 100);

  const cal: FactoryShiftCalendar = createJakartaShiftCalendar({
    shiftHoursPerDay: shiftHours,
  });
  const todayIso = getTodayJakartaIso();
  const anchorStartDate = snapToWorkingDayJakarta(
    String(params.startDateOverride || project.start_date || todayIso).slice(0, 10),
    "FORWARD",
    cal,
  );

  const wots = buildWotsFromOrder(totalOrderQty, lotSize, {
    projectCode: `WOT-${String(project.spk_ref || actualProjectId).replace(/[^a-zA-Z0-9-]/g, "")}`,
  });

  // Sync canonical BOP dependency edges & validate DAG
  const syncedEdges = syncBopDependencyEdges(actualProjectId, db);
  const edgeByPair = new Map<string, BopEdgeRecord>();
  for (const e of syncedEdges.edges) {
    edgeByPair.set(`${e.from_bop_id}::${e.to_bop_id}`, e);
  }

  // Fetch all PROCESS steps in topological/sequence order
  const rawSteps = db
    .prepare(
      `SELECT b.*,
              i.operational_status as machine_op_status,
              i.machine_status as machine_hw_status,
              COALESCE(i.bypass_multi_station, 0) as bypass_multi_station
       FROM bill_of_processes b
       LEFT JOIN items i ON COALESCE(b.assigned_machine_id, b.machine_id) = i.id
       WHERE (b.project_id = ? OR b.project_id = ?)
       ORDER BY b.step_sequence ASC, b.id ASC`,
    )
    .all(actualProjectId, project.spk_ref) as any[];

  const processStepsRaw = rawSteps.filter(
    (s) => !["PRODUCT", "START", "END"].includes(String(s.node_type || "PROCESS").toUpperCase()),
  );
  const productStepsRaw = rawSteps.filter(
    (s) => String(s.node_type || "").toUpperCase() === "PRODUCT",
  );

  const isCommitMode = params.persistMode === "COMMITTED";

  // In COMMITTED mode, refuse synthetic fallback routing or unconfigured cycle times
  let stepsToSchedule = processStepsRaw;
  if (stepsToSchedule.length === 0) {
    if (isCommitMode) {
      throw new SchedulerV2Error(
        400,
        "NO_PROCESS_STEPS_CONFIGURED",
        `Cannot commit Master Production Plan for '${actualProjectId}': no Bill of Processes steps configured.`,
      );
    }
    const stations = db
      .prepare("SELECT * FROM stations ORDER BY station_sequence ASC")
      .all() as any[];
    stepsToSchedule = (stations.length > 0 ? stations : [{ id: "STN-01", station_name: "Primary Manufacturing", station_sequence: 1 }]).map(
      (st, idx) => ({
        id: `SYNTH-${actualProjectId}-${idx + 1}`,
        project_id: actualProjectId,
        process_name: st.station_name || `Process ${idx + 1}`,
        step_sequence: Number(st.station_sequence || idx + 1),
        station_id: st.id,
        assigned_machine_id: null,
        machine_id: null,
        cycle_time_minutes: 20,
        setup_time_minutes: 15,
        teardown_time_minutes: 10,
        manpower_count: 1,
        machine_efficiency_multiplier: 1,
        predecessor_ids: idx > 0 ? JSON.stringify([`SYNTH-${actualProjectId}-${idx}`]) : "[]",
        transfer_mode: "FULL_WOT",
        bypass_multi_station: 0,
      }),
    );
  }

  if (isCommitMode) {
    if (!syncedEdges.dag.valid) {
      throw new SchedulerV2Error(
        400,
        "INVALID_BOP_DAG",
        `Cannot commit Master Production Plan: BOP dependency graph contains cycles or missing predecessors.`,
      );
    }
    const invalidTimingSteps = stepsToSchedule.filter(
      (s) => s.cycle_time_minutes === null || s.cycle_time_minutes === undefined || Number(s.cycle_time_minutes) <= 0,
    );
    if (invalidTimingSteps.length > 0) {
      throw new SchedulerV2Error(
        400,
        "MISSING_STANDARD_CYCLE_TIME",
        `Cannot commit Master Production Plan: process step(s) missing valid cycle_time_minutes: ${invalidTimingSteps.map((s) => s.process_name || s.id).join(", ")}.`,
        { stepIds: invalidTimingSteps.map((s) => s.id) },
      );
    }
  }

  // Topological sort of process steps
  const stepById = new Map(stepsToSchedule.map((s) => [String(s.id), s]));
  const processOrder: any[] = [];
  if (syncedEdges.dag.valid && syncedEdges.dag.topologicalOrder.length > 0) {
    for (const sid of syncedEdges.dag.topologicalOrder) {
      if (stepById.has(sid)) {
        processOrder.push(stepById.get(sid)!);
      }
    }
  }
  for (const s of stepsToSchedule) {
    if (!processOrder.some((p) => p.id === s.id)) {
      processOrder.push(s);
    }
  }

  // Map BOM items allocated to each PROCESS step (directly or via upstream PRODUCT card)
  const projectBoms = db
    .prepare(
      `SELECT b.*, i.item_code, i.name as item_name, COALESCE(i.uom, 'PCS') as uom,
              COALESCE(i.lead_time_days, 4) as lead_time_days,
              COALESCE(i.moq, 1) as moq,
              COALESCE(i.order_multiple, 1) as order_multiple
       FROM boms b
       JOIN items i ON b.item_id = i.id
       WHERE b.project_id = ? OR b.project_id = ?`,
    )
    .all(actualProjectId, project.spk_ref) as any[];
  const bomById = new Map(projectBoms.map((b) => [String(b.id), b]));

  interface StepItemReq {
    itemId: string;
    itemCode: string;
    itemName: string;
    uom: string;
    totalQtyForProject: number;
    leadTimeDays: number;
    moqQty: number;
    orderMultipleQty: number;
    supplierId: string | null;
    supplierName: string;
  }

  const itemReqsByProcessId = new Map<string, StepItemReq[]>();
  const addReqToProcess = (procId: string, req: StepItemReq) => {
    const list = itemReqsByProcessId.get(procId) || [];
    const existing = list.find((r) => r.itemId === req.itemId);
    if (existing) {
      existing.totalQtyForProject = Number(
        (existing.totalQtyForProject + req.totalQtyForProject).toFixed(4),
      );
    } else {
      list.push(req);
    }
    itemReqsByProcessId.set(procId, list);
  };

  // Resolve preferred suppliers & LT from item_supplier_prices
  const supMetaByItemId = new Map<
    string,
    { supplierId: string | null; supplierName: string; leadTimeDays: number; moq: number; orderMultiple: number }
  >();
  for (const b of projectBoms) {
    const isp = db
      .prepare(
        `SELECT isp.supplier_id, s.name as supplier_name,
                COALESCE(isp.lead_time_days, s.lead_time_days, i.lead_time_days, 4) as lt,
                COALESCE(isp.moq, i.moq, 1) as moq,
                COALESCE(isp.order_multiple, i.order_multiple, 1) as mult
         FROM item_supplier_prices isp
         LEFT JOIN suppliers s ON isp.supplier_id = s.id
         LEFT JOIN items i ON isp.item_id = i.id
         WHERE isp.item_id = ?
         ORDER BY COALESCE(isp.is_preferred, 0) DESC, isp.unit_price ASC
         LIMIT 1`,
      )
      .get(b.item_id) as any;
    supMetaByItemId.set(String(b.item_id), {
      supplierId: isp?.supplier_id || null,
      supplierName: isp?.supplier_name || "Preferred Supplier",
      leadTimeDays: Math.max(1, Number(isp?.lt || b.lead_time_days || 4)),
      moq: Math.max(1, Number(isp?.moq || b.moq || 1)),
      orderMultiple: Math.max(1, Number(isp?.mult || b.order_multiple || 1)),
    });
  }

  // Walk PRODUCT cards and PROCESS steps for BOM allocations
  for (const rawNode of [...productStepsRaw, ...processOrder]) {
    let allocs: any[] = [];
    try {
      allocs =
        typeof rawNode.bom_allocations === "string"
          ? JSON.parse(rawNode.bom_allocations || "[]")
          : Array.isArray(rawNode.bom_allocations)
            ? rawNode.bom_allocations
            : [];
    } catch {
      allocs = [];
    }
    if (allocs.length === 0) continue;

    let targetProcId = String(rawNode.id);
    if (String(rawNode.node_type || "").toUpperCase() === "PRODUCT") {
      const consumer = processOrder.find((p) => {
        const preds = safeJsonArray(p.predecessor_ids);
        return preds.includes(String(rawNode.id)) || preds.includes(String(rawNode.process_name));
      });
      if (consumer) {
        targetProcId = String(consumer.id);
      } else if (processOrder[0]) {
        targetProcId = String(processOrder[0].id);
      }
    }

    for (const al of allocs) {
      const bomRow = al.bom_id ? bomById.get(String(al.bom_id)) : projectBoms.find((b) => String(b.item_id) === String(al.item_id));
      if (!bomRow) continue;
      const itemId = String(al.item_id || bomRow.item_id);
      const grossBomQty = Math.max(0, Number(bomRow.required_qty || bomRow.qty || 1) * totalOrderQty);
      const frac =
        al.fraction !== undefined && Number(al.fraction) > 0
          ? Math.min(1, Number(al.fraction))
          : al.qty !== undefined && grossBomQty > 0
            ? Math.min(1, Number(al.qty) / grossBomQty)
            : 1;
      const meta = supMetaByItemId.get(itemId);
      addReqToProcess(targetProcId, {
        itemId,
        itemCode: bomRow.item_code || itemId,
        itemName: bomRow.item_name || "Material",
        uom: bomRow.uom || "PCS",
        totalQtyForProject: Number((grossBomQty * frac).toFixed(4)),
        leadTimeDays: meta?.leadTimeDays || 4,
        moqQty: meta?.moq || 1,
        orderMultipleQty: meta?.orderMultiple || 1,
        supplierId: meta?.supplierId || null,
        supplierName: meta?.supplierName || "Preferred Supplier",
      });
    }
  }

  // Honor explicit boms.bop_process_id POU mappings first, then verify multi-step mapping in COMMITTED mode
  const assignedItemIds = new Set<string>();
  for (const list of itemReqsByProcessId.values()) {
    for (const req of list) assignedItemIds.add(req.itemId);
  }
  const processStepIds = new Set(processOrder.map((p) => String(p.id)));
  const unmappedBoms: any[] = [];
  for (const b of projectBoms) {
    if (assignedItemIds.has(String(b.item_id))) continue;
    const explicitProcId = b.bop_process_id && processStepIds.has(String(b.bop_process_id))
      ? String(b.bop_process_id)
      : null;
    if (explicitProcId) {
      const meta = supMetaByItemId.get(String(b.item_id));
      addReqToProcess(explicitProcId, {
        itemId: String(b.item_id),
        itemCode: b.item_code || String(b.item_id),
        itemName: b.item_name || "Material",
        uom: b.uom || "PCS",
        totalQtyForProject: Math.max(0, Number(b.required_qty || b.qty || 1) * totalOrderQty),
        leadTimeDays: meta?.leadTimeDays || 4,
        moqQty: meta?.moq || 1,
        orderMultipleQty: meta?.orderMultiple || 1,
        supplierId: meta?.supplierId || null,
        supplierName: meta?.supplierName || "Preferred Supplier",
      });
      assignedItemIds.add(String(b.item_id));
    } else {
      unmappedBoms.push(b);
    }
  }

  if (unmappedBoms.length > 0 && isCommitMode && processOrder.length > 1) {
    throw new SchedulerV2Error(
      400,
      "UNMAPPED_BOM_POU_ERROR",
      `Cannot commit Master Production Plan: ${unmappedBoms.length} BOM item(s) lack Point-of-Use (bop_process_id / bom_allocations) mapping across multi-step routing: ${unmappedBoms.map((b) => b.item_code || b.item_id).join(", ")}.`,
      { unmappedItemIds: unmappedBoms.map((b) => b.item_id) },
    );
  }

  if (processOrder[0]) {
    for (const b of unmappedBoms) {
      const meta = supMetaByItemId.get(String(b.item_id));
      addReqToProcess(String(processOrder[0].id), {
        itemId: String(b.item_id),
        itemCode: b.item_code || String(b.item_id),
        itemName: b.item_name || "Material",
        uom: b.uom || "PCS",
        totalQtyForProject: Math.max(0, Number(b.required_qty || b.qty || 1) * totalOrderQty),
        leadTimeDays: meta?.leadTimeDays || 4,
        moqQty: meta?.moq || 1,
        orderMultipleQty: meta?.orderMultiple || 1,
        supplierId: meta?.supplierId || null,
        supplierName: meta?.supplierName || "Preferred Supplier",
      });
    }
  }

  // Active Machine NDPs & Frozen Other-Project Resource Reservations
  const activeNdps = db
    .prepare(
      `SELECT machine_id, affected_machine_id, estimated_down_hours, down_started_at, created_at
       FROM notice_to_down_processes
       WHERE status IN ('ACTIVE', 'BLOCKED_PENDING_PROCUREMENT')`,
    )
    .all() as any[];

  const anchorEpochMin = Math.floor(Date.parse(`${anchorStartDate}T08:00:00+07:00`) / 60000);
  const downtimeMinByMachine = new Map<string, number>();
  for (const ndp of activeNdps) {
    const mId = String(ndp.machine_id || ndp.affected_machine_id || "");
    if (!mId) continue;
    const downHours = Math.max(1, Number(ndp.estimated_down_hours || 24));
    const downMins = Math.round(downHours * 60);
    const prev = downtimeMinByMachine.get(mId) || 0;
    if (downMins > prev) downtimeMinByMachine.set(mId, downMins);
  }

  // Load existing reservations of OTHER projects so scheduler respects cross-project capacity!
  const otherReservations = db
    .prepare(
      `SELECT resource_id, start_epoch_min, end_epoch_min
       FROM resource_reservations
       WHERE project_id != ? AND status IN ('PLANNED', 'FROZEN', 'ACTIVE')`,
    )
    .all(actualProjectId) as Array<{
      resource_id: string;
      start_epoch_min: number;
      end_epoch_min: number;
    }>;

  const baseBusyByMachine = new Map<string, BusyInterval[]>();
  for (const r of otherReservations) {
    const relStart = Math.max(0, Number(r.start_epoch_min) - anchorEpochMin);
    const relEnd = Math.max(relStart, Number(r.end_epoch_min) - anchorEpochMin);
    if (relEnd <= 0) continue;
    const list = baseBusyByMachine.get(r.resource_id) || [];
    list.push({ startMin: relStart, endMin: relEnd });
    baseBusyByMachine.set(r.resource_id, list);
  }

  // Query warehouse free stock & incoming confirmed POs once for replan loop
  const freeStockByItem: Record<string, number> = {};
  const floorCreditByItem: Record<string, number> = {};
  const incomingPoList: Array<{ itemId: string; qty: number; etaDateIso: string }> = [];

  for (const b of projectBoms) {
    const iid = String(b.item_id);
    const invRow = db
      .prepare(
        `SELECT COALESCE(SUM(free_stock), 0) as free_stock, COALESCE(MAX(min_stock), 0) as min_stock
         FROM inventory WHERE item_id = ?`,
      )
      .get(iid) as any;
    const floorRow = db
      .prepare(
        `SELECT COALESCE(free_floor_minor, 0) as free_floor_minor, uom
         FROM project_floor_balance WHERE project_id = ? AND item_id = ?`,
      )
      .get(actualProjectId, iid) as any;
    const freeAboveSafety = Math.max(
      0,
      Number(invRow?.free_stock || 0) - Number(invRow?.min_stock || 0),
    );
    const floorFree = floorRow
      ? fromMinorUnits(Number(floorRow.free_floor_minor || 0), floorRow.uom || b.uom)
      : 0;
    floorCreditByItem[iid] = floorFree;
    freeStockByItem[iid] = Number((freeAboveSafety + floorFree).toFixed(4));
  }

  const poRows = db
    .prepare(
      `SELECT pri.item_id, pri.qty, COALESCE(po.expected_date, pri.expected_delivery_date) as eta
       FROM pr_items pri
       JOIN purchase_orders po ON pri.po_id = po.id
       LEFT JOIN purchase_requests pr ON pri.pr_id = pr.id
       WHERE COALESCE(po.archived, 0) = 0
         AND po.status IN ('ISSUED', 'PARTIAL', 'DRAFTED', 'PENDING')
         AND (pr.project_id = ? OR COALESCE(pr.project_id, 'GENERAL') = 'GENERAL')`,
    )
    .all(actualProjectId) as any[];
  for (const p of poRows) {
    if (p.item_id && Number(p.qty || 0) > 0 && p.eta) {
      incomingPoList.push({
        itemId: String(p.item_id),
        qty: Number(p.qty),
        etaDateIso: String(p.eta).slice(0, 10),
      });
    }
  }

  // Replan loop: converge material arrival dates with finite-capacity operations
  const maxIter = Math.max(1, Math.min(5, Number(params.maxReplanIterations || 5)));
  const materialReadyMinByItem = new Map<string, number>();
  let lastScheduleHash = "";
  let converged = false;
  let iterationsRun = 0;

  let latestOps: ScheduledOperationWotRow[] = [];
  let latestNeeds: MaterialNeedRow[] = [];
  let latestDelayedItems: ScheduleSimulationV2Result["delayed_items"] = [];
  let latestContentionsAvoided = 0;
  let latestDowntimeShifts = 0;
  let latestMakespanMin = 0;

  const nextVersionNumber = Number(
    (
      db
        .prepare(
          `SELECT COALESCE(MAX(version_number), 0) as max_v FROM manufacturing_plan_versions WHERE project_id = ?`,
        )
        .get(actualProjectId) as any
    )?.max_v || 0,
  ) + 1;

  const planVersionId = `MPV-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  for (let iter = 1; iter <= maxIter; iter++) {
    iterationsRun = iter;
    const machineBusy = new Map<string, BusyInterval[]>();
    for (const [mId, ivs] of baseBusyByMachine.entries()) {
      machineBusy.set(mId, ivs.map((x) => ({ ...x })));
    }
    const lastProcessOnMachine = new Map<string, string>();
    const opWotTimes = new Map<string, { startMin: number; endMin: number; firstPieceEndMin: number }>();

    let contentionsAvoided = 0;
    let downtimeShifts = 0;
    const opsResult: ScheduledOperationWotRow[] = [];

    for (const step of processOrder) {
      const stepId = String(step.id);
      const preds = safeJsonArray(step.predecessor_ids).filter((pid) => stepById.has(pid));
      const fallbackPredIds =
        preds.length > 0
          ? preds
          : processOrder.indexOf(step) > 0
            ? [String(processOrder[processOrder.indexOf(step) - 1].id)]
            : [];

      const machineIds = safeJsonArray(step.assigned_machine_ids_json);
      if (machineIds.length === 0 && (step.assigned_machine_id || step.machine_id)) {
        machineIds.push(String(step.assigned_machine_id || step.machine_id));
      }
      const primaryMachineId = machineIds[0] || null;
      const mCount = Math.max(1, machineIds.length);
      const speedMult =
        mCount > 1 ? Math.max(1, Number(step.machine_efficiency_multiplier || 1.5)) : 1;
      const compoundDivisor = mCount > 1 ? Math.pow(speedMult, mCount - 1) : 1;

      const baseCt = Math.max(
        1,
        Number(step.cycle_time_minutes !== null && step.cycle_time_minutes !== undefined ? step.cycle_time_minutes : 20),
      );
      const effectiveUnitMin = baseCt / (compoundDivisor * ffRatio);
      const stepSetupMin = Math.max(
        0,
        Number(step.setup_time_minutes !== null && step.setup_time_minutes !== undefined ? step.setup_time_minutes : 0),
      );
      const stepTeardownMin = Math.max(
        0,
        Number(step.teardown_time_minutes !== null && step.teardown_time_minutes !== undefined ? step.teardown_time_minutes : 0),
      );

      const stepItems = itemReqsByProcessId.get(stepId) || [];

      for (const wot of wots) {
        // 1. Predecessor WOT readiness respecting edge transfer_mode
        let predReadyMin = 0;
        for (const pId of fallbackPredIds) {
          const predData = opWotTimes.get(`${pId}::${wot.sequence}`);
          if (!predData) continue;
          const edge = edgeByPair.get(`${pId}::${stepId}`);
          const mode = edge?.transfer_mode || "FULL_WOT";
          if (mode === "PIECE_FLOW") {
            predReadyMin = Math.max(predReadyMin, predData.firstPieceEndMin);
          } else if (mode === "FIXED_BATCH" && edge?.fixed_batch_qty) {
            const predDur = Math.max(1, predData.endMin - predData.startMin);
            const ratio = Math.min(1, Number(edge.fixed_batch_qty) / Math.max(1, wot.targetQty));
            predReadyMin = Math.max(predReadyMin, Math.round(predData.startMin + predDur * ratio));
          } else {
            // FULL_WOT (default for both inter-station and intra-station, including tail lot)
            predReadyMin = Math.max(predReadyMin, predData.endMin);
          }
        }

        // 2. Material availability wait from previous replan iteration (0 in iter 1)
        let matReadyMin = 0;
        for (const req of stepItems) {
          const mr = materialReadyMinByItem.get(req.itemId) || 0;
          if (mr > matReadyMin) matReadyMin = mr;
        }
        const waitMatMin = Math.max(0, matReadyMin - predReadyMin);

        // 3. Machine downtime (NDP / BROKEN)
        let machineDownMin = 0;
        if (primaryMachineId) {
          const ndpMin = downtimeMinByMachine.get(primaryMachineId) || 0;
          if (ndpMin > 0) {
            machineDownMin = ndpMin;
          } else if (
            String(step.machine_op_status || "").toUpperCase() === "BROKEN" ||
            String(step.machine_hw_status || "").toUpperCase() === "BROKEN"
          ) {
            machineDownMin = shiftHours * 60;
          }
          if (machineDownMin > predReadyMin) downtimeShifts += 1;
        }

        // 4. Operation duration: Setup applies on changeover / first WOT on machine for this process
        const needsSetup =
          !primaryMachineId
            ? wot.sequence === 1
            : lastProcessOnMachine.get(primaryMachineId) !== stepId;
        const setupMin = needsSetup ? stepSetupMin : 0;
        const runMin = Math.max(5, Math.round(effectiveUnitMin * wot.targetQty));
        const teardownMin = wot.sequence === wots.length ? stepTeardownMin : 0;
        const totalDurMin = setupMin + runMin + teardownMin;

        const earliestStart = Math.max(predReadyMin, matReadyMin, machineDownMin);

        let actualStart = earliestStart;
        if (primaryMachineId && !Boolean(step.bypass_multi_station)) {
          const busyList = machineBusy.get(primaryMachineId) || [];
          const slottedStart = findNextAvailableSlot(earliestStart, totalDurMin, busyList);
          if (slottedStart > earliestStart) {
            contentionsAvoided += 1;
          }
          actualStart = slottedStart;
          busyList.push({ startMin: actualStart, endMin: actualStart + totalDurMin });
          machineBusy.set(primaryMachineId, busyList);
          lastProcessOnMachine.set(primaryMachineId, stepId);
        }

        const actualEnd = actualStart + totalDurMin;
        const firstPieceEndMin = actualStart + setupMin + Math.max(1, Math.round(effectiveUnitMin));

        opWotTimes.set(`${stepId}::${wot.sequence}`, {
          startMin: actualStart,
          endMin: actualEnd,
          firstPieceEndMin,
        });

        const startInst = workingMinutesOffsetToJakartaInstant(anchorStartDate, actualStart, cal);
        const endInst = workingMinutesOffsetToJakartaInstant(anchorStartDate, actualEnd, cal);

        opsResult.push({
          id: `OWS-${planVersionId}-${stepId}-${wot.sequence}`,
          plan_version_id: planVersionId,
          project_id: actualProjectId,
          bop_id: stepId,
          process_name: step.process_name || `Step ${step.step_sequence}`,
          step_sequence: Number(step.step_sequence || 1),
          station_id: step.station_id || null,
          machine_id: primaryMachineId,
          wot_number: wot.wotNumber,
          wot_sequence: wot.sequence,
          wot_target_qty: wot.targetQty,
          is_tail: wot.isTail,
          start_min: actualStart,
          end_min: actualEnd,
          planned_start_wib: startInst.timestampWib,
          planned_end_wib: endInst.timestampWib,
          planned_start_date: startInst.dateIso,
          planned_end_date: endInst.dateIso,
          setup_minutes: setupMin,
          run_minutes: runMin,
          teardown_minutes: teardownMin,
          wait_material_minutes: waitMatMin,
          is_critical_path: false,
          slack_minutes: 0,
        });
      }
    }

    const makespanMin = opsResult.reduce((m, o) => Math.max(m, o.end_min), 0);
    // Mark critical path nodes whose slack to makespan / direct successors <= 15 mins
    const lastWotSeq = wots[wots.length - 1]?.sequence || 1;
    for (const op of opsResult) {
      const nextStepSameWot = opsResult.find(
        (cand) =>
          cand.wot_sequence === op.wot_sequence &&
          (edgeByPair.has(`${op.bop_id}::${cand.bop_id}`) || cand.step_sequence > op.step_sequence),
      );
      const nextSameStep = opsResult.find(
        (cand) => cand.bop_id === op.bop_id && cand.wot_sequence === op.wot_sequence + 1,
      );
      const boundEnd = Math.min(
        nextStepSameWot ? nextStepSameWot.start_min : makespanMin,
        nextSameStep ? nextSameStep.start_min : makespanMin,
      );
      const slack = Math.max(0, boundEnd - op.end_min);
      op.slack_minutes = slack;
      op.is_critical_path =
        slack <= 5 || (op.wot_sequence === lastWotSeq && makespanMin - op.end_min <= 5);
    }

    // Build exact per-(operation, WOT, item) material needs using WOT target weights (handles tail lot accurately)
    const needsResult: MaterialNeedRow[] = [];
    const mrpInputs: OperationWotMaterialNeed[] = [];
    const weights = wots.map((w) => w.targetMinor);

    for (const step of processOrder) {
      const stepId = String(step.id);
      const reqs = itemReqsByProcessId.get(stepId) || [];
      for (const req of reqs) {
        const totalMinor = toMinorUnits(req.totalQtyForProject, req.uom);
        const perWotMinors = allocateByWeightsMinor(totalMinor, weights);
        wots.forEach((w, wIdx) => {
          const opRow = opsResult.find(
            (o) => o.bop_id === stepId && o.wot_sequence === w.sequence,
          );
          if (!opRow) return;
          const minor = perWotMinors[wIdx] || 0;
          if (minor <= 0) return;
          const qty = fromMinorUnits(minor, req.uom);
          needsResult.push({
            id: `OMN-${planVersionId}-${stepId}-${w.sequence}-${req.itemId}`,
            plan_version_id: planVersionId,
            project_id: actualProjectId,
            bop_id: stepId,
            process_name: opRow.process_name,
            station_id: opRow.station_id,
            wot_number: w.wotNumber,
            wot_sequence: w.sequence,
            is_tail: w.isTail,
            item_id: req.itemId,
            item_code: req.itemCode,
            item_name: req.itemName,
            uom: req.uom,
            gross_need_qty: qty,
            gross_need_minor: minor,
            need_date_iso: opRow.planned_start_date,
            need_wib_timestamp: opRow.planned_start_wib,
          });
          mrpInputs.push({
            operationId: stepId,
            operationName: opRow.process_name,
            stationId: opRow.station_id,
            wotNumber: w.wotNumber,
            wotSequence: w.sequence,
            wotTargetQty: w.targetQty,
            isTailWot: w.isTail,
            itemId: req.itemId,
            itemCode: req.itemCode,
            itemName: req.itemName,
            uom: req.uom,
            grossNeedQty: qty,
            grossNeedMinor: minor,
            needDateIso: opRow.planned_start_date,
            leadTimeDays: req.leadTimeDays,
            qcBufferDays: 1,
            safetyBufferDays: 1,
            moqQty: req.moqQty,
            orderMultipleQty: req.orderMultipleQty,
            supplierId: req.supplierId,
            supplierName: req.supplierName,
          });
        });
      }
    }

    // Check material feasibility via time-phased MRP netting
    const proposals = computeTimePhasedNetRequirements({
      needs: mrpInputs,
      initialFreeStockByItem: freeStockByItem,
      confirmedIncomingByItem: incomingPoList,
      todayIso,
      calendar: cal,
    });

    const delayedItems: ScheduleSimulationV2Result["delayed_items"] = [];
    let pushedAnyMaterial = false;

    for (const p of proposals) {
      if (p.delayWorkingDays > 0) {
        delayedItems.push({
          item_id: p.itemId,
          item_code: p.itemCode,
          item_name: p.itemName,
          need_date_iso: p.needDateIso,
          feasible_qc_ready_date_iso: p.feasibleQcReadyDateIso,
          delay_working_days: p.delayWorkingDays,
        });
        const readyDateAfterSafety = addWorkingDaysJakarta(p.feasibleQcReadyDateIso, 1, cal);
        const readyMin = Math.max(0, jakartaDateToWorkingMinuteStart(readyDateAfterSafety, anchorStartDate, cal));
        const prevMatReady = materialReadyMinByItem.get(p.itemId) || 0;
        if (readyMin > prevMatReady) {
          materialReadyMinByItem.set(p.itemId, readyMin);
          pushedAnyMaterial = true;
        }
      }
    }

    const scheduleHash = crypto
      .createHash("sha256")
      .update(
        JSON.stringify(
          opsResult.map((o) => [o.bop_id, o.wot_sequence, o.start_min, o.end_min]),
        ),
      )
      .digest("hex");

    latestOps = opsResult;
    latestNeeds = needsResult;
    latestDelayedItems = delayedItems;
    latestContentionsAvoided = contentionsAvoided;
    latestDowntimeShifts = downtimeShifts;
    latestMakespanMin = makespanMin;

    if (iter > 1 && scheduleHash === lastScheduleHash) {
      converged = true;
      break;
    }
    lastScheduleHash = scheduleHash;
    if (!pushedAnyMaterial) {
      converged = true;
      break;
    }
  }

  const endInstant = workingMinutesOffsetToJakartaInstant(anchorStartDate, latestMakespanMin, cal);
  const plannedStartDate = latestOps[0]?.planned_start_date || anchorStartDate;
  const plannedEndDate = latestOps.reduce(
    (mx, o) => (o.planned_end_date > mx ? o.planned_end_date : mx),
    endInstant.dateIso,
  );
  const makespanWorkingHours = Number((latestMakespanMin / 60).toFixed(2));
  const inputHash = computeProjectPlanningInputHash(actualProjectId);

  const persistMode = params.persistMode || "NONE";
  if (persistMode === "COMMITTED" && !converged) {
    throw new SchedulerV2Error(
      409,
      "SCHEDULER_DID_NOT_CONVERGE",
      `Master Production Plan did not converge within ${iterationsRun} material-feedback iterations; resolve material bottlenecks before committing.`,
      { delayedItems: latestDelayedItems },
    );
  }
  const resultStatus: "SIMULATED" | "COMMITTED" =
    persistMode === "COMMITTED" ? "COMMITTED" : "SIMULATED";

  const result: ScheduleSimulationV2Result = {
    plan_version_id: planVersionId,
    version_number: nextVersionNumber,
    project_id: actualProjectId,
    project_name: project.name || actualProjectId,
    status: resultStatus,
    input_hash: inputHash,
    total_order_qty: totalOrderQty,
    lot_size: lotSize,
    total_wots: wots.length,
    wots,
    shift_hours: shiftHours,
    factory_factor: ffPercent,
    planned_start_date: plannedStartDate,
    planned_end_date: plannedEndDate,
    makespan_working_hours: makespanWorkingHours,
    replan_iterations: iterationsRun,
    converged,
    has_material_delays: latestDelayedItems.length > 0,
    delayed_items: latestDelayedItems,
    machine_contentions_avoided: latestContentionsAvoided,
    downtime_shifts_applied: latestDowntimeShifts,
    operations: latestOps,
    material_needs: latestNeeds,
  };

  if (persistMode === "SIMULATED" || persistMode === "COMMITTED") {
    persistScheduleVersionV2(result, {
      commit: persistMode === "COMMITTED",
      actor: params.actor || "PPIC Planner",
      anchorStartDate,
      cal,
    });
  }

  return result;
}

export function persistScheduleVersionV2(
  sim: ScheduleSimulationV2Result,
  options: {
    commit: boolean;
    actor: string;
    anchorStartDate: string;
    cal: FactoryShiftCalendar;
    allowFrozenOverride?: boolean;
    lockWindowHours?: number;
  },
) {
  const anchorEpochMin = Math.floor(
    Date.parse(`${options.anchorStartDate}T08:00:00+07:00`) / 60000,
  );
  const lockWindowHours = Math.max(1, Number(options.lockWindowHours ?? 48));
  const nowEpochMin = Math.floor(Date.now() / 60000);
  const lockHorizonEpochMin = nowEpochMin + lockWindowHours * 60;

  db.transaction(() => {
    if (options.commit) {
      // Guard frozen / active / within-48h locked commitments against silent shifts
      if (!options.allowFrozenOverride) {
        const lockedReservations = db
          .prepare(
            `SELECT id, resource_id, bop_id, wot_number, start_wib, end_wib,
                    start_epoch_min, end_epoch_min, is_frozen, status
             FROM resource_reservations
             WHERE project_id = ?
               AND status IN ('PLANNED', 'FROZEN', 'ACTIVE')
               AND (
                 status IN ('FROZEN', 'ACTIVE')
                 OR COALESCE(is_frozen, 0) = 1
                 OR start_epoch_min <= ?
               )`,
          )
          .all(sim.project_id, lockHorizonEpochMin) as any[];

        const newOpByKey = new Map(
          sim.operations.map((o) => [`${o.bop_id}::${o.wot_number}`, o]),
        );
        const conflicts: any[] = [];
        for (const r of lockedReservations) {
          const match = newOpByKey.get(`${r.bop_id}::${r.wot_number}`);
          const newStartMin = match
            ? Math.floor(Date.parse(match.planned_start_wib) / 60000)
            : null;
          const newEndMin = match
            ? Math.floor(Date.parse(match.planned_end_wib) / 60000)
            : null;
          const shifted =
            !match ||
            String(match.machine_id || "") !== String(r.resource_id || "") ||
            newStartMin !== Number(r.start_epoch_min) ||
            newEndMin !== Number(r.end_epoch_min);
          if (shifted) {
            conflicts.push({
              reservation_id: r.id,
              bop_id: r.bop_id,
              wot_number: r.wot_number,
              resource_id: r.resource_id,
              locked_start_wib: r.start_wib,
              locked_end_wib: r.end_wib,
              proposed_start_wib: match?.planned_start_wib || null,
              proposed_end_wib: match?.planned_end_wib || null,
            });
          }
        }
        if (conflicts.length > 0) {
          throw new SchedulerV2Error(
            409,
            "FROZEN_COMMITMENT_CONFLICT",
            `Cannot silently shift ${conflicts.length} frozen or within-${lockWindowHours}h locked machine reservation(s). Create an approved Urgent OWO or schedule revision override instead.`,
            { conflicts, lockWindowHours },
          );
        }
      }

      db.prepare(
        `UPDATE manufacturing_plan_versions
         SET status = 'SUPERSEDED', is_frozen = 0
         WHERE project_id = ? AND status = 'COMMITTED'`,
      ).run(sim.project_id);

      db.prepare(
        `UPDATE resource_reservations
         SET status = 'CANCELLED'
         WHERE project_id = ? AND status IN ('PLANNED', 'FROZEN')`,
      ).run(sim.project_id);
    }

    db.prepare(
      `INSERT INTO manufacturing_plan_versions (
         id, project_id, version_number, scheduler_mode, input_hash,
         total_order_qty, lot_size, total_wots, shift_hours, factory_factor,
         planned_start_date, planned_end_date, makespan_working_hours,
         replan_iterations, converged, is_frozen, status, summary_json, created_by
       ) VALUES (?, ?, ?, 'FINITE_CAPACITY_V2', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      sim.plan_version_id,
      sim.project_id,
      sim.version_number,
      sim.input_hash,
      sim.total_order_qty,
      sim.lot_size,
      sim.total_wots,
      sim.shift_hours,
      sim.factory_factor,
      sim.planned_start_date,
      sim.planned_end_date,
      sim.makespan_working_hours,
      sim.replan_iterations,
      sim.converged ? 1 : 0,
      options.commit ? 1 : 0,
      options.commit ? "COMMITTED" : "SIMULATED",
      JSON.stringify({
        machine_contentions_avoided: sim.machine_contentions_avoided,
        downtime_shifts_applied: sim.downtime_shifts_applied,
        has_material_delays: sim.has_material_delays,
        delayed_items: sim.delayed_items,
      }),
      options.actor,
    );

    const insertOp = db.prepare(
      `INSERT INTO operation_wot_schedule (
         id, plan_version_id, project_id, bop_id, process_name, step_sequence,
         station_id, machine_id, wot_number, wot_sequence, wot_target_qty, is_tail,
         planned_start_wib, planned_end_wib, planned_start_date, planned_end_date,
         setup_minutes, run_minutes, teardown_minutes, wait_material_minutes,
         is_critical_path, slack_minutes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const insertResv = db.prepare(
      `INSERT INTO resource_reservations (
         id, plan_version_id, project_id, resource_type, resource_id,
         bop_id, wot_number, execution_id, start_wib, end_wib,
         start_epoch_min, end_epoch_min, is_frozen, locked_at, status
       ) VALUES (?, ?, ?, 'MACHINE', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const op of sim.operations) {
      insertOp.run(
        op.id,
        sim.plan_version_id,
        sim.project_id,
        op.bop_id,
        op.process_name,
        op.step_sequence,
        op.station_id,
        op.machine_id,
        op.wot_number,
        op.wot_sequence,
        op.wot_target_qty,
        op.is_tail ? 1 : 0,
        op.planned_start_wib,
        op.planned_end_wib,
        op.planned_start_date,
        op.planned_end_date,
        op.setup_minutes,
        op.run_minutes,
        op.teardown_minutes,
        op.wait_material_minutes,
        op.is_critical_path ? 1 : 0,
        op.slack_minutes,
      );

      if (options.commit && op.machine_id) {
        const parsedStart = Math.floor(Date.parse(op.planned_start_wib) / 60000);
        const parsedEnd = Math.floor(Date.parse(op.planned_end_wib) / 60000);
        const startEpochMin = Number.isFinite(parsedStart) ? parsedStart : anchorEpochMin + op.start_min;
        const endEpochMin = Number.isFinite(parsedEnd) ? parsedEnd : anchorEpochMin + op.end_min;
        const withinLockWindow = startEpochMin <= lockHorizonEpochMin ? 1 : 0;
        insertResv.run(
          `RESV-${sim.plan_version_id}-${op.bop_id}-${op.wot_sequence}`,
          sim.plan_version_id,
          sim.project_id,
          op.machine_id,
          op.bop_id,
          op.wot_number,
          op.planned_start_wib,
          op.planned_end_wib,
          startEpochMin,
          endEpochMin,
          withinLockWindow,
          withinLockWindow ? new Date().toISOString() : null,
          withinLockWindow ? "FROZEN" : "PLANNED",
        );
      }
    }

    const insertNeed = db.prepare(
      `INSERT INTO operation_material_needs (
         id, plan_version_id, project_id, bop_id, process_name, station_id,
         wot_number, wot_sequence, is_tail, item_id, item_code, item_name,
         uom, gross_need_qty, gross_need_minor, need_date_iso, need_wib_timestamp
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const nd of sim.material_needs) {
      insertNeed.run(
        nd.id,
        sim.plan_version_id,
        sim.project_id,
        nd.bop_id,
        nd.process_name,
        nd.station_id,
        nd.wot_number,
        nd.wot_sequence,
        nd.is_tail ? 1 : 0,
        nd.item_id,
        nd.item_code,
        nd.item_name,
        nd.uom,
        nd.gross_need_qty,
        nd.gross_need_minor,
        nd.need_date_iso,
        nd.need_wib_timestamp,
      );
    }

    if (options.commit) {
      db.prepare(
        `UPDATE projects
         SET active_plan_version_id = ?,
             master_input_hash = ?,
             planned_completion_date = COALESCE(NULLIF(?, ''), planned_completion_date),
             planned_total_hours = ?
         WHERE id = ?`,
      ).run(
        sim.plan_version_id,
        sim.input_hash,
        sim.planned_end_date,
        sim.makespan_working_hours,
        sim.project_id,
      );
    }
  })();
}

export function getLatestScheduleVersionV2(projectId: string) {
  const version = db
    .prepare(
      `SELECT * FROM manufacturing_plan_versions
       WHERE project_id = ?
       ORDER BY CASE WHEN status = 'COMMITTED' THEN 0 ELSE 1 END ASC, version_number DESC
       LIMIT 1`,
    )
    .get(projectId) as any;
  if (!version) return null;

  const operations = db
    .prepare(
      `SELECT * FROM operation_wot_schedule
       WHERE plan_version_id = ?
       ORDER BY step_sequence ASC, wot_sequence ASC`,
    )
    .all(version.id) as any[];

  const material_needs = db
    .prepare(
      `SELECT * FROM operation_material_needs
       WHERE plan_version_id = ?
       ORDER BY need_date_iso ASC, wot_sequence ASC`,
    )
    .all(version.id) as any[];

  let summaryParsed: any = {};
  try {
    summaryParsed = version.summary_json ? JSON.parse(version.summary_json) : {};
  } catch {
    summaryParsed = {};
  }

  const liveInputHash = computeProjectPlanningInputHash(projectId);

  return {
    ...version,
    converged: Boolean(version.converged),
    is_frozen: Boolean(version.is_frozen),
    is_stale: liveInputHash !== version.input_hash,
    live_input_hash: liveInputHash,
    summary: summaryParsed,
    operations: operations.map((o) => ({
      ...o,
      is_tail: Boolean(o.is_tail),
      is_critical_path: Boolean(o.is_critical_path),
    })),
    material_needs: material_needs.map((n) => ({
      ...n,
      is_tail: Boolean(n.is_tail),
    })),
  };
}
