/**
 * Shared Isomorphic Procurement Plan Calculation Engine
 * Used identically by Express backend routes and React frontend workspace/Gantt
 * to guarantee zero drift between live preview and persisted Master PR schedules.
 *
 * Implements:
 * - Monday–Friday Working-Day Calendar (skipping Saturdays & Sundays)
 * - Supplier Lead-Time Resolution (Supplier LT -> Item LT -> Default)
 * - Deterministic MOQ / Order-Multiple Rounding with Transparent Surplus Tracking
 * - Strict 100% BOM/PR Baseline Quantity Reconciliation Gate
 */

export function normalizeIsoDate(iso?: string | null): string {
  if (!iso) {
    return new Date().toISOString().split("T")[0];
  }
  const clean = String(iso).slice(0, 10);
  const d = new Date(`${clean}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().split("T")[0];
  }
  return d.toISOString().split("T")[0];
}

export function isWeekendIso(isoDate: string): boolean {
  const clean = normalizeIsoDate(isoDate);
  const d = new Date(`${clean}T00:00:00Z`);
  const day = d.getUTCDay();
  return day === 0 || day === 6;
}

/**
 * Snaps a weekend date to the nearest Monday–Friday working day.
 * - "PREV": Saturday/Sunday -> Friday (used when pulling orders/arrivals earlier)
 * - "NEXT": Saturday/Sunday -> Monday (used when pushing feasible arrivals forward)
 */
export function snapToWorkingDayIso(
  isoDate: string,
  direction: "PREV" | "NEXT" = "NEXT",
): string {
  const clean = normalizeIsoDate(isoDate);
  const d = new Date(`${clean}T00:00:00Z`);
  const day = d.getUTCDay();
  if (day === 6) {
    d.setUTCDate(d.getUTCDate() + (direction === "PREV" ? -1 : 2));
  } else if (day === 0) {
    d.setUTCDate(d.getUTCDate() + (direction === "PREV" ? -2 : 1));
  }
  return d.toISOString().split("T")[0];
}

/**
 * Adds or subtracts Monday–Friday working days from an ISO date.
 * Always returns a valid Monday–Friday ISO date string (YYYY-MM-DD).
 */
export function addWorkingDaysIso(isoDate: string, workingDays: number): string {
  const rounded = Math.round(Number(workingDays) || 0);
  const clean = normalizeIsoDate(isoDate);
  const d = new Date(`${clean}T00:00:00Z`);

  if (rounded === 0) {
    return snapToWorkingDayIso(clean, "NEXT");
  }

  const step = rounded > 0 ? 1 : -1;
  let remaining = Math.abs(rounded);
  let guard = 0;

  while (remaining > 0 && guard < 2000) {
    guard++;
    d.setUTCDate(d.getUTCDate() + step);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      remaining--;
    }
  }

  return d.toISOString().split("T")[0];
}

/**
 * Counts signed Monday–Friday working days between startIso and endIso.
 * Positive if endIso > startIso, negative if endIso < startIso, 0 if same date.
 */
export function workingDaysBetweenIso(startIso: string, endIso: string): number {
  const sStr = normalizeIsoDate(startIso);
  const eStr = normalizeIsoDate(endIso);
  if (sStr === eStr) return 0;

  const s = new Date(`${sStr}T00:00:00Z`);
  const e = new Date(`${eStr}T00:00:00Z`);
  const sign = e.getTime() >= s.getTime() ? 1 : -1;
  const cursor = new Date(sign === 1 ? s.getTime() : e.getTime());
  const target = new Date(sign === 1 ? e.getTime() : s.getTime());

  let count = 0;
  let guard = 0;
  while (cursor.getTime() < target.getTime() && guard < 2500) {
    guard++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      count++;
    }
  }

  return count * sign;
}

/**
 * Resolves effective procurement lead time in working days:
 * Priority: Supplier explicit lead_time_days > Item master lead_time_days > Fallback (4 working days)
 */
export function resolveEffectiveLeadTimeDays(
  supplierLeadTimeDays?: number | null,
  itemLeadTimeDays?: number | null,
  fallbackDays = 4,
): number {
  const supLt = Number(supplierLeadTimeDays);
  if (Number.isFinite(supLt) && supLt >= 1) {
    return Math.min(180, Math.round(supLt));
  }
  const itemLt = Number(itemLeadTimeDays);
  if (Number.isFinite(itemLt) && itemLt >= 1) {
    return Math.min(180, Math.round(itemLt));
  }
  return Math.max(1, Math.round(fallbackDays));
}

export interface MoqRoundingResult {
  netQty: number;
  moq: number;
  orderedQty: number;
  surplusQty: number;
  moqApplied: boolean;
}

/**
 * Deterministic MOQ rounding:
 * - If moq <= 1 (or invalid), returns exact netQty (rounded to 2 decimals) with 0 surplus.
 * - If moq > 1, rounds UP to the next valid MOQ / order multiple (>= moq).
 */
export function applyMoqRounding(
  netQtyRaw: number,
  moqRaw?: number | null,
): MoqRoundingResult {
  const netQty = Number(Math.max(0, Number(netQtyRaw) || 0).toFixed(2));
  const moq = Number(moqRaw) || 1;
  if (netQty <= 0 || moq <= 1) {
    return {
      netQty,
      moq: 1,
      orderedQty: netQty,
      surplusQty: 0,
      moqApplied: false,
    };
  }

  const orderedQty = Number(
    Math.max(moq, Math.ceil((netQty - 1e-9) / moq) * moq).toFixed(2),
  );
  const surplusQty = Number(Math.max(0, orderedQty - netQty).toFixed(2));

  return {
    netQty,
    moq,
    orderedQty,
    surplusQty,
    moqApplied: surplusQty > 0.001,
  };
}

export type LotSizingPolicy =
  | "LOT_FOR_LOT"
  | "MOQ_MULTIPLE"
  | "FIXED_ORDER_QTY"
  | "PERIOD_CONSOLIDATED";

export function normalizeLotSizingPolicy(raw?: string | null): LotSizingPolicy {
  const upper = String(raw || "").trim().toUpperCase();
  if (upper === "LOT_FOR_LOT") return "LOT_FOR_LOT";
  if (upper === "FIXED_ORDER_QTY") return "FIXED_ORDER_QTY";
  if (upper === "PERIOD_CONSOLIDATED") return "PERIOD_CONSOLIDATED";
  return "MOQ_MULTIPLE";
}

export interface LotSizingResult {
  netQty: number;
  orderedQty: number;
  surplusQty: number;
  effectivePolicy: LotSizingPolicy;
  ruleApplied: boolean;
  factorUsed: number;
}

export function applyLotSizingRule(params: {
  netQtyRaw: number;
  policy?: string | null;
  moqRaw?: number | null;
  orderMultipleRaw?: number | null;
  fixedLotQtyRaw?: number | null;
}): LotSizingResult {
  const netQty = Number(Math.max(0, Number(params.netQtyRaw) || 0).toFixed(2));
  const effectivePolicy = normalizeLotSizingPolicy(params.policy);
  const moq = Math.max(1, Number(params.moqRaw) || 1);
  const orderMultiple = Math.max(1, Number(params.orderMultipleRaw) || 1);
  const fixedLotQty = Math.max(0, Number(params.fixedLotQtyRaw) || 0);

  if (netQty <= 0) {
    return {
      netQty: 0,
      orderedQty: 0,
      surplusQty: 0,
      effectivePolicy,
      ruleApplied: false,
      factorUsed: 1,
    };
  }

  if (effectivePolicy === "LOT_FOR_LOT" || effectivePolicy === "PERIOD_CONSOLIDATED") {
    return {
      netQty,
      orderedQty: netQty,
      surplusQty: 0,
      effectivePolicy,
      ruleApplied: false,
      factorUsed: 1,
    };
  }

  if (effectivePolicy === "FIXED_ORDER_QTY") {
    const lotUnit = fixedLotQty > 1 ? fixedLotQty : moq;
    if (lotUnit <= 1) {
      return {
        netQty,
        orderedQty: netQty,
        surplusQty: 0,
        effectivePolicy,
        ruleApplied: false,
        factorUsed: 1,
      };
    }
    const lotCount = Math.max(1, Math.ceil((netQty - 1e-9) / lotUnit));
    const orderedQty = Number((lotCount * lotUnit).toFixed(2));
    const surplusQty = Number(Math.max(0, orderedQty - netQty).toFixed(2));
    return {
      netQty,
      orderedQty,
      surplusQty,
      effectivePolicy,
      ruleApplied: surplusQty > 0.001,
      factorUsed: lotUnit,
    };
  }

  // MOQ_MULTIPLE: ensure >= moq and rounded up to orderMultiple (or moq if orderMultiple <= 1)
  const step = orderMultiple > 1 ? orderMultiple : moq;
  if (moq <= 1 && step <= 1) {
    return {
      netQty,
      orderedQty: netQty,
      surplusQty: 0,
      effectivePolicy,
      ruleApplied: false,
      factorUsed: 1,
    };
  }

  const minFloor = Math.max(netQty, moq);
  const orderedQty = Number(
    (Math.ceil((minFloor - 1e-9) / step) * step).toFixed(2),
  );
  const surplusQty = Number(Math.max(0, orderedQty - netQty).toFixed(2));
  return {
    netQty,
    orderedQty,
    surplusQty,
    effectivePolicy,
    ruleApplied: surplusQty > 0.001,
    factorUsed: step,
  };
}

export function resolveQcBufferDays(
  bufferWorkingDays?: number | null,
  explicitQcBufferDays?: number | null,
): number {
  const bufferDays = Math.max(0, Math.round(Number(bufferWorkingDays ?? 3)));
  if (
    explicitQcBufferDays !== undefined &&
    explicitQcBufferDays !== null &&
    Number.isFinite(Number(explicitQcBufferDays))
  ) {
    return Math.max(0, Math.min(Math.max(0, bufferDays), Math.round(Number(explicitQcBufferDays))));
  }
  if (bufferDays <= 0) return 0;
  if (bufferDays >= 4) return 2;
  return 1;
}

/**
 * Returns the Monday working-day ISO date for the week containing `isoDate`.
 * Used to group purchasing items into cohesive weekly material order release cohorts.
 */
export function getOrderReleaseCohortIso(isoDate?: string | null): string {
  const clean = snapToWorkingDayIso(isoDate || new Date().toISOString().split("T")[0], "PREV");
  const d = new Date(`${clean}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return clean;
  const dow = d.getUTCDay(); // 1 = Mon .. 5 = Fri
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  d.setUTCDate(d.getUTCDate() + diffToMon);
  return d.toISOString().split("T")[0];
}

export interface ClampedItemDeliveryResult {
  target_order_date: string;
  target_arrival_date: string;
  target_qc_ready_date: string;
  qc_buffer_days: number;
  production_need_date: string;
  feasible_order_date: string;
  feasible_arrival_date: string;
  feasible_qc_ready_date: string;
  expected_delivery_date: string;
  delay_gap_days: number;
  is_expedite_required: boolean;
  is_bottleneck: boolean;
  bottleneck_severity: "CRITICAL" | "WARNING" | "OPTIMAL";
}

/**
 * Computes backward working-day 4-stage preparation dates for an item/line:
 * Order Release -> Vendor ETA (Dock) -> GRN/QC Buffer -> Floor Need Date,
 * clamping to today's working day + supplier lead time whenever the ideal
 * order date has already passed. Never returns a past or unfeasible ETA.
 */
export function resolveClampedItemDeliveryDate(params: {
  productionNeedDate: string;
  bufferWorkingDays?: number | null;
  qcBufferDays?: number | null;
  leadTimeDays?: number | null;
  todayIso?: string | null;
}): ClampedItemDeliveryResult {
  const today = snapToWorkingDayIso(
    params.todayIso || new Date().toISOString().split("T")[0],
    "NEXT",
  );
  const bufferDays = Math.max(
    0,
    Math.round(Number(params.bufferWorkingDays ?? 3)),
  );
  const qcBufferDays = resolveQcBufferDays(bufferDays, params.qcBufferDays);
  const ltDays = Math.max(1, Math.round(Number(params.leadTimeDays ?? 4)));
  const prodNeed = snapToWorkingDayIso(params.productionNeedDate, "NEXT");
  const targetArrival = addWorkingDaysIso(prodNeed, -bufferDays);
  const targetQcReady =
    qcBufferDays > 0 ? addWorkingDaysIso(targetArrival, qcBufferDays) : targetArrival;
  const targetOrder = addWorkingDaysIso(targetArrival, -ltDays);

  const isExpediteRequired = targetOrder < today;
  const feasibleOrder = isExpediteRequired ? today : targetOrder;
  const feasibleArrival = addWorkingDaysIso(feasibleOrder, ltDays);
  const expectedDelivery =
    feasibleArrival > targetArrival ? feasibleArrival : targetArrival;
  const feasibleQcReady =
    qcBufferDays > 0
      ? addWorkingDaysIso(expectedDelivery, qcBufferDays)
      : expectedDelivery;

  const delayGapDays = Math.max(
    0,
    workingDaysBetweenIso(prodNeed, feasibleQcReady),
  );
  const floorSlackDays = workingDaysBetweenIso(feasibleQcReady, prodNeed);
  const isBottleneck = feasibleQcReady > prodNeed || delayGapDays > 0;

  const severity: "CRITICAL" | "WARNING" | "OPTIMAL" = isBottleneck
    ? "CRITICAL"
    : isExpediteRequired || floorSlackDays < Math.max(0, bufferDays - qcBufferDays)
      ? "WARNING"
      : "OPTIMAL";

  return {
    target_order_date: targetOrder,
    target_arrival_date: targetArrival,
    target_qc_ready_date: targetQcReady,
    qc_buffer_days: qcBufferDays,
    production_need_date: prodNeed,
    feasible_order_date: feasibleOrder,
    feasible_arrival_date: feasibleArrival,
    feasible_qc_ready_date: feasibleQcReady,
    expected_delivery_date: expectedDelivery,
    delay_gap_days: delayGapDays,
    is_expedite_required: isExpediteRequired,
    is_bottleneck: isBottleneck,
    bottleneck_severity: severity,
  };
}

export interface WaveScheduleEvaluation {
  target_order_date: string;
  target_arrival_date: string;
  qc_ready_date: string;
  qc_buffer_days: number;
  production_need_date: string;
  feasible_order_date: string;
  feasible_arrival_date: string;
  feasible_qc_ready_date: string;
  planned_slack_days: number;
  feasible_slack_days: number;
  floor_slack_days: number;
  bottleneck_delay_days: number;
  is_expedite_required: boolean;
  is_bottleneck: boolean;
  bottleneck_severity: "CRITICAL" | "WARNING" | "OPTIMAL";
}

/**
 * Evaluates a wave's 4-stage working-day feasibility (Release -> Vendor ETA -> GRN/QC Ready -> Floor Need),
 * slack, expedite warning, and bottleneck severity.
 */
export function evaluateWaveWorkingDaySchedule(params: {
  orderDate: string;
  arrivalDate: string;
  productionNeedDate?: string | null;
  maxLeadTimeDays: number;
  bufferWorkingDays: number;
  qcBufferDays?: number | null;
  todayIso?: string;
}): WaveScheduleEvaluation {
  const today = snapToWorkingDayIso(
    params.todayIso || new Date().toISOString().split("T")[0],
    "NEXT",
  );
  const maxLt = Math.max(1, Math.round(Number(params.maxLeadTimeDays) || 4));
  const bufferDays = Math.max(1, Math.round(Number(params.bufferWorkingDays) || 3));
  const qcBufferDays = resolveQcBufferDays(bufferDays, params.qcBufferDays);

  const targetOrder = snapToWorkingDayIso(params.orderDate, "PREV");
  let targetArrival = snapToWorkingDayIso(params.arrivalDate, "PREV");
  if (targetArrival < targetOrder) {
    targetArrival = addWorkingDaysIso(targetOrder, maxLt);
  }
  const prodNeed = snapToWorkingDayIso(
    params.productionNeedDate || targetArrival,
    "NEXT",
  );

  const feasibleOrder = targetOrder < today ? today : targetOrder;
  const feasibleArrival = addWorkingDaysIso(feasibleOrder, maxLt);
  const effectiveDockArrival =
    feasibleArrival > targetArrival ? feasibleArrival : targetArrival;

  const qcReadyDate =
    qcBufferDays > 0 ? addWorkingDaysIso(targetArrival, qcBufferDays) : targetArrival;
  const feasibleQcReadyDate =
    qcBufferDays > 0
      ? addWorkingDaysIso(effectiveDockArrival, qcBufferDays)
      : effectiveDockArrival;

  const plannedSlack = workingDaysBetweenIso(qcReadyDate, prodNeed);
  const feasibleSlack = workingDaysBetweenIso(feasibleQcReadyDate, prodNeed);
  const dockSlack = workingDaysBetweenIso(effectiveDockArrival, prodNeed);
  const delayDays = Math.max(0, -feasibleSlack, -plannedSlack);
  const isBottleneck =
    feasibleQcReadyDate > prodNeed || qcReadyDate > prodNeed || delayDays > 0;
  const isExpediteRequired = targetOrder < today;

  const minFloorStagingDays = Math.max(0, bufferDays - qcBufferDays);
  const severity: "CRITICAL" | "WARNING" | "OPTIMAL" = isBottleneck
    ? "CRITICAL"
    : isExpediteRequired ||
        feasibleSlack < minFloorStagingDays ||
        dockSlack < bufferDays
      ? "WARNING"
      : "OPTIMAL";

  return {
    target_order_date: targetOrder,
    target_arrival_date: targetArrival,
    qc_ready_date: qcReadyDate,
    qc_buffer_days: qcBufferDays,
    production_need_date: prodNeed,
    feasible_order_date: feasibleOrder,
    feasible_arrival_date: effectiveDockArrival,
    feasible_qc_ready_date: feasibleQcReadyDate,
    planned_slack_days: plannedSlack,
    feasible_slack_days: feasibleSlack,
    floor_slack_days: feasibleSlack,
    bottleneck_delay_days: delayDays,
    is_expedite_required: isExpediteRequired,
    is_bottleneck: isBottleneck,
    bottleneck_severity: severity,
  };
}

export interface ReconciliationCheckRow {
  item_id?: string;
  item_code: string;
  item_name: string;
  uom: string;
  product_node_name?: string | null;
  baseline_required_qty: number;
  total_allocated_qty: number;
  moq: number;
  lot_sizing_policy?: LotSizingPolicy;
  expected_min_ordered_qty: number;
  moq_surplus_qty: number;
  variance_qty: number;
  is_balanced: boolean;
  balance_reason?: string;
  wave_splits: {
    wave_number: number;
    station_focus: string;
    allocated_qty: number;
    target_arrival_date: string;
    wave_status: string;
  }[];
}

export interface ProcurementReconciliationSummary {
  isFullyReconciled: boolean;
  unbalancedCount: number;
  shortfallCount: number;
  excessNonMoqCount: number;
  totalMoqSurplusQty: number;
  rows: ReconciliationCheckRow[];
  unbalancedRows: ReconciliationCheckRow[];
}

/**
 * Evaluates 100% baseline BOM/PR reconciliation across all waves.
 * - For LOT_FOR_LOT / non-MOQ items: requires exact match (|allocated - baseline| <= 0.01).
 * - For MOQ_MULTIPLE / FIXED_ORDER_QTY items: allows valid lot/MOQ rounded multiples >= baseline.
 */
export function evaluateProcurementReconciliation(
  waves: any[],
): ProcurementReconciliationSummary {
  const map = new Map<
    string,
    {
      item_id?: string;
      item_code: string;
      item_name: string;
      uom: string;
      product_node_name: string | null;
      baseline_required_qty: number;
      total_allocated_qty: number;
      moq: number;
      lot_sizing_policy: LotSizingPolicy;
      order_multiple: number;
      fixed_lot_qty: number;
      moq_surplus_qty: number;
      wave_splits: ReconciliationCheckRow["wave_splits"];
    }
  >();

  for (const w of waves || []) {
    for (const it of w.items || []) {
      const code = String(it.item_code || it.item_id || it.item_name || "ITEM");
      const alloc = Number(it.allocated_wave_qty || 0);
      const base = Number(
        it.total_project_qty ?? it.net_required_qty ?? it.allocated_wave_qty ?? 0,
      );
      const itemMoq = Math.max(1, Number(it.moq || it.min_order_qty || 1));
      const policy = normalizeLotSizingPolicy(it.lot_sizing_policy);
      const orderMultiple = Math.max(1, Number(it.order_multiple || 1));
      const fixedLotQty = Math.max(0, Number(it.fixed_lot_qty || 0));
      const lineSurplus = Number(it.moq_surplus_qty || 0);

      if (!map.has(code)) {
        map.set(code, {
          item_id: it.item_id,
          item_code: code,
          item_name: it.item_name || code,
          uom: it.uom || "PCS",
          product_node_name: it.product_node_name || null,
          baseline_required_qty: base,
          total_allocated_qty: 0,
          moq: itemMoq,
          lot_sizing_policy: policy,
          order_multiple: orderMultiple,
          fixed_lot_qty: fixedLotQty,
          moq_surplus_qty: 0,
          wave_splits: [],
        });
      }

      const entry = map.get(code)!;
      if (base > entry.baseline_required_qty) {
        entry.baseline_required_qty = base;
      }
      if (itemMoq > entry.moq) {
        entry.moq = itemMoq;
      }
      if (orderMultiple > entry.order_multiple) {
        entry.order_multiple = orderMultiple;
      }
      if (fixedLotQty > entry.fixed_lot_qty) {
        entry.fixed_lot_qty = fixedLotQty;
      }
      entry.total_allocated_qty = Number(
        (entry.total_allocated_qty + alloc).toFixed(2),
      );
      entry.moq_surplus_qty = Number(
        (entry.moq_surplus_qty + Math.max(0, lineSurplus)).toFixed(2),
      );
      entry.wave_splits.push({
        wave_number: Number(w.wave_number),
        station_focus: w.station_focus || `Wave ${w.wave_number}`,
        allocated_qty: alloc,
        target_arrival_date:
          it.feasible_delivery_date || w.feasible_arrival_date || w.target_arrival_date || "",
        wave_status: w.status || "PLANNED",
      });
    }
  }

  const rows: ReconciliationCheckRow[] = [];
  let shortfallCount = 0;
  let excessNonMoqCount = 0;
  let totalMoqSurplusQty = 0;

  for (const r of map.values()) {
    const variance = Number(
      (r.total_allocated_qty - r.baseline_required_qty).toFixed(2),
    );
    const splitCount = Math.max(1, r.wave_splits.length);
    const lotObj = applyLotSizingRule({
      netQtyRaw: r.baseline_required_qty,
      policy: r.lot_sizing_policy,
      moqRaw: r.moq,
      orderMultipleRaw: r.order_multiple,
      fixedLotQtyRaw: r.fixed_lot_qty,
    });
    const effectiveFactor = Math.max(1, lotObj.factorUsed);
    const maxAllowedLotSurplus =
      effectiveFactor > 1 ? Number((effectiveFactor * splitCount).toFixed(2)) : 0;

    let isBalanced = false;
    let balanceReason = "Exact 100% Match";
    let effectiveMoqSurplus = 0;

    if (variance < -0.01) {
      isBalanced = false;
      shortfallCount++;
      balanceReason = `Shortfall ${Math.abs(variance).toFixed(2)} ${r.uom}`;
    } else if (Math.abs(variance) <= 0.01) {
      isBalanced = true;
      balanceReason = "Exact 100% Match";
    } else if (
      effectiveFactor > 1 &&
      variance <= maxAllowedLotSurplus + 0.01 &&
      r.wave_splits.every((sp) => {
        const rem = sp.allocated_qty % effectiveFactor;
        return rem <= 0.01 || Math.abs(rem - effectiveFactor) <= 0.01;
      })
    ) {
      isBalanced = true;
      effectiveMoqSurplus = variance;
      balanceReason = `${r.lot_sizing_policy === "FIXED_ORDER_QTY" ? "Fixed Lot" : "MOQ/Mult"} Rounded (+${variance.toFixed(2)} ${r.uom})`;
    } else {
      isBalanced = false;
      excessNonMoqCount++;
      balanceReason = `Over-allocated +${variance.toFixed(2)} ${r.uom}`;
    }

    totalMoqSurplusQty = Number(
      (totalMoqSurplusQty + effectiveMoqSurplus).toFixed(2),
    );

    rows.push({
      item_id: r.item_id,
      item_code: r.item_code,
      item_name: r.item_name,
      uom: r.uom,
      product_node_name: r.product_node_name,
      baseline_required_qty: r.baseline_required_qty,
      total_allocated_qty: r.total_allocated_qty,
      moq: r.moq,
      lot_sizing_policy: r.lot_sizing_policy,
      expected_min_ordered_qty: lotObj.orderedQty,
      moq_surplus_qty: effectiveMoqSurplus,
      variance_qty: variance,
      is_balanced: isBalanced,
      balance_reason: balanceReason,
      wave_splits: r.wave_splits,
    });
  }

  const unbalancedRows = rows.filter((r) => !r.is_balanced);

  return {
    isFullyReconciled: unbalancedRows.length === 0 && rows.length > 0,
    unbalancedCount: unbalancedRows.length,
    shortfallCount,
    excessNonMoqCount,
    totalMoqSurplusQty,
    rows,
    unbalancedRows,
  };
}
