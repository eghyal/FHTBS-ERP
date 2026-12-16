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

export interface SupplierPriceRecord {
  item_id: string;
  supplier_id?: string | null;
  supplier_name?: string | null;
  unit_price: number;
  min_qty?: number | null;
  moq?: number | null;
  order_multiple?: number | null;
  lot_sizing_policy?: string | null;
  lead_time_days?: number | null;
  supplier_lead_time_days?: number | null;
  is_preferred?: boolean | number | null;
  effective_from?: string | null;
  effective_to?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export interface ResolvedSsotPrice {
  unit_price: number;
  is_rfq: boolean;
  price_source: "SUPPLIER_PRICE_MATRIX" | "RFQ_UNPRICED";
  price_as_of: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  lead_time_days: number | null;
  moq: number;
  order_multiple: number;
  lot_sizing_policy: string | null;
  remark: string | null;
}

/**
 * Single Source of Truth (SSOT) Price Resolver.
 * Resolves unit price exclusively from `item_supplier_prices` (`unit_price > 0`).
 * Never falls back to legacy `items.unit_price` or arbitrary dummy defaults.
 * When no active supplier price exists, returns `unit_price: 0` and `is_rfq: true`.
 */
export function resolveItemUnitPrice(
  itemId: string,
  supplierPrices: SupplierPriceRecord[],
  supplierId?: string | null,
  qty?: number | null,
  asOfDateIso?: string | null,
): ResolvedSsotPrice {
  const cleanItemId = String(itemId || "").trim();
  const checkDate = normalizeIsoDate(asOfDateIso);

  const candidates = (supplierPrices || []).filter((p) => {
    if (String(p.item_id || "").trim() !== cleanItemId) return false;
    const price = Number(p.unit_price || 0);
    if (!Number.isFinite(price) || price <= 0) return false;
    if (p.effective_from && String(p.effective_from).slice(0, 10) > checkDate) {
      return false;
    }
    if (p.effective_to && String(p.effective_to).slice(0, 10) < checkDate) {
      return false;
    }
    return true;
  });

  if (candidates.length === 0) {
    return {
      unit_price: 0,
      is_rfq: true,
      price_source: "RFQ_UNPRICED",
      price_as_of: null,
      supplier_id: null,
      supplier_name: null,
      lead_time_days: null,
      moq: 1,
      order_multiple: 1,
      lot_sizing_policy: null,
      remark: "RFQ (Request for Quotation)",
    };
  }

  const orderQty = Number(qty || 0);
  const qtyQualified =
    orderQty > 0
      ? candidates.filter((c) => Number(c.min_qty || 0) <= orderQty)
      : candidates;
  const pool = qtyQualified.length > 0 ? qtyQualified : candidates;

  const preferredBySup = supplierId
    ? pool.filter((c) => String(c.supplier_id || "").trim() === String(supplierId).trim())
    : [];
  const rankedPool = [...(preferredBySup.length > 0 ? preferredBySup : pool)].sort((a, b) => {
    const aPref = a.is_preferred === true || Number(a.is_preferred || 0) === 1 ? 1 : 0;
    const bPref = b.is_preferred === true || Number(b.is_preferred || 0) === 1 ? 1 : 0;
    if (aPref !== bPref) return bPref - aPref;
    const minQtyDiff = Number(b.min_qty || 0) - Number(a.min_qty || 0);
    if (minQtyDiff !== 0) return minQtyDiff;
    const priceDiff = Number(a.unit_price) - Number(b.unit_price);
    if (Math.abs(priceDiff) > 1e-6) return priceDiff;
    return String(b.updated_at || b.created_at || "").localeCompare(
      String(a.updated_at || a.created_at || ""),
    );
  });

  const best = rankedPool[0];
  const rawLt = best.lead_time_days ?? best.supplier_lead_time_days ?? null;
  const resolvedLt =
    rawLt !== null && Number.isFinite(Number(rawLt)) && Number(rawLt) >= 1
      ? Math.min(180, Math.round(Number(rawLt)))
      : null;

  return {
    unit_price: Number(best.unit_price),
    is_rfq: false,
    price_source: "SUPPLIER_PRICE_MATRIX",
    price_as_of: best.updated_at || best.created_at || null,
    supplier_id: best.supplier_id || null,
    supplier_name: best.supplier_name || null,
    lead_time_days: resolvedLt,
    moq: Math.max(1, Number(best.moq || 1)),
    order_multiple: Math.max(1, Number(best.order_multiple || 1)),
    lot_sizing_policy: best.lot_sizing_policy || null,
    remark: null,
  };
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

    const uomClass = resolveUomClass(r.uom);
    const hasFractionalIntegerSplit =
      uomClass === "INTEGER" &&
      r.wave_splits.some(
        (sp) => Math.abs(sp.allocated_qty - Math.round(sp.allocated_qty)) > 0.001,
      );

    if (hasFractionalIntegerSplit) {
      isBalanced = false;
      excessNonMoqCount++;
      balanceReason = `Non-integer split not allowed for countable UOM (${r.uom})`;
    } else if (variance < -0.01) {
      isBalanced = false;
      shortfallCount++;
      balanceReason = `Shortfall ${Math.abs(variance).toFixed(2)} ${r.uom}`;
    } else if (Math.abs(variance) <= 0.01) {
      isBalanced = true;
      balanceReason = "Exact 100% Match";
    } else if (
      uomClass === "INTEGER" &&
      variance > 0 &&
      variance < 1.0 - 1e-6 &&
      Math.abs(r.total_allocated_qty - Math.ceil(r.baseline_required_qty - 1e-9)) <= 0.01
    ) {
      isBalanced = true;
      effectiveMoqSurplus = variance;
      balanceReason = `Integer UOM Ceil Rounded (+${variance.toFixed(2)} ${r.uom})`;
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

export type UomClass = "INTEGER" | "DECIMAL";

export function resolveUomClass(
  uom?: string | null,
  explicitClass?: string | null,
): UomClass {
  if (explicitClass === "DECIMAL") return "DECIMAL";
  if (explicitClass === "INTEGER") return "INTEGER";
  const normalized = String(uom || "").trim().toUpperCase();
  const decimalUoms = [
    "M",
    "M2",
    "M3",
    "METER",
    "KG",
    "KILOGRAM",
    "L",
    "LITER",
    "MM",
    "CM",
    "TON",
    "GRAM",
  ];
  if (decimalUoms.includes(normalized)) return "DECIMAL";
  return "INTEGER"; // Default to countable integer (PCS, SET, UNIT, BOX, ROLL, PAIL, BTG, LBR, etc.)
}

export function roundQtyByUom(qty: number, uomClass: UomClass): number {
  if (uomClass === "INTEGER") {
    return Math.ceil(qty - 1e-9);
  }
  return Number(Math.max(0, qty).toFixed(2));
}

export function splitWaveQuantities(
  totalQty: number,
  waveCount: number,
  uomClass: UomClass,
): number[] {
  const safeWaves = Math.max(1, Math.round(waveCount));
  if (safeWaves <= 1) {
    return [roundQtyByUom(totalQty, uomClass)];
  }

  if (uomClass === "DECIMAL") {
    const base = Number((totalQty / safeWaves).toFixed(2));
    const splits: number[] = [];
    let acc = 0;
    for (let i = 0; i < safeWaves - 1; i++) {
      splits.push(base);
      acc += base;
    }
    splits.push(Number(Math.max(0, totalQty - acc).toFixed(2)));
    return splits;
  }

  // Integer splitting without fractional pieces, sum equals totalQty
  const totalInt = Math.ceil(totalQty - 1e-9);
  const base = Math.floor(totalInt / safeWaves);
  const remainder = totalInt % safeWaves;
  const splits: number[] = [];
  for (let i = 0; i < safeWaves; i++) {
    splits.push(base + (i < remainder ? 1 : 0));
  }
  return splits;
}

export interface WaveOptimizerInput {
  projectQty: number;
  masterLotSize: number;
  totalLeadTimeDays: number;
  stationCount: number;
  bomItemsCount: number;
  hasMoqConstraints?: boolean;
  workingDaysUntilNeed?: number;
  totalEstimatedOrderValue?: number;
  orderCostPerWaveIdr?: number;
  dailyHoldingRatePct?: number;
  moqConsolidationPenaltyIdr?: number;
  productionHorizonDays?: number;
}

export interface WaveOptimizerResult {
  optimalWaveCount: number;
  rationale: string[];
  strategyMode: "SINGLE_BATCH" | "TACTICAL_TWO_WAVE" | "STAGGERED_MULTI_WAVE";
  minWaves: number;
  maxWaves: number;
  estimatedTotalCostIdr?: number;
  costBreakdown?: Array<{
    waveCount: number;
    orderingCostIdr: number;
    holdingCostIdr: number;
    moqPenaltyIdr: number;
    totalCostIdr: number;
    feasible: boolean;
  }>;
}

export function suggestOptimalWaveCount(
  input: WaveOptimizerInput,
): WaveOptimizerResult {
  const {
    projectQty,
    masterLotSize,
    totalLeadTimeDays = 4,
    stationCount,
    bomItemsCount,
    hasMoqConstraints = false,
    workingDaysUntilNeed = 30,
    totalEstimatedOrderValue,
    orderCostPerWaveIdr = 250000,
    dailyHoldingRatePct = 0.0012,
    moqConsolidationPenaltyIdr = 350000,
    productionHorizonDays = 20,
  } = input;

  const rationale: string[] = [];
  const safeOrderQty = Math.max(1, projectQty || 1);
  const safeLotSize = Math.max(1, masterLotSize || 10);
  const wotLots = Math.max(1, Math.ceil(safeOrderQty / safeLotSize));
  const maxAllowedByLots = Math.min(6, wotLots);

  // Check lead-time horizon feasibility: if remaining window is tightly compressed, consolidate waves
  let ltFeasibleMaxWaves = maxAllowedByLots;
  if (workingDaysUntilNeed < Math.max(5, totalLeadTimeDays)) {
    ltFeasibleMaxWaves = 1;
    rationale.push(
      `Jendela waktu kerja (${workingDaysUntilNeed} hari) lebih ketat dari lead time (${totalLeadTimeDays} hari) — konsolidasi menjadi 1 wave cepat`,
    );
  } else if (workingDaysUntilNeed < totalLeadTimeDays + 10 && maxAllowedByLots > 2) {
    ltFeasibleMaxWaves = Math.min(2, maxAllowedByLots);
    rationale.push(
      `Margin lead time moderat (${workingDaysUntilNeed}wd vs ${totalLeadTimeDays}wd LT) — batas atas aman ${ltFeasibleMaxWaves} wave`,
    );
  }

  // Economic trade-off sweep across K = 1..maxAllowedByLots
  // Balancing:
  //   - PO/admin ordering & inbound QC cost: K * orderCostPerWaveIdr
  //   - Average WIP/warehouse holding cost across production horizon: (OrderValue / (2*K)) * horizon * dailyHoldingRate
  //   - MOQ fragmentation penalty when splitting small lots across many waves
  const approxOrderValue =
    totalEstimatedOrderValue && totalEstimatedOrderValue > 0
      ? totalEstimatedOrderValue
      : Math.max(15000000, safeOrderQty * Math.max(1, bomItemsCount) * 75000);
  const effectiveHorizon = Math.max(5, Math.min(60, productionHorizonDays || wotLots * 3));
  const moqFactor = hasMoqConstraints ? 1.6 : 0.4;

  const costBreakdown: NonNullable<WaveOptimizerResult["costBreakdown"]> = [];
  let bestK = 1;
  let bestCost = Number.POSITIVE_INFINITY;

  for (let k = 1; k <= maxAllowedByLots; k++) {
    const feasible = k <= ltFeasibleMaxWaves;
    const orderingCost = k * orderCostPerWaveIdr * Math.max(1, Math.min(3, Math.ceil(bomItemsCount / 8)));
    const holdingCost = Math.round((approxOrderValue / (2 * k)) * effectiveHorizon * dailyHoldingRatePct);
    const moqPenalty =
      k > 1
        ? Math.round((k - 1) * moqConsolidationPenaltyIdr * moqFactor * (wotLots / Math.max(1, k) < 1.5 ? 1.5 : 1))
        : 0;
    const totalCost = orderingCost + holdingCost + moqPenalty;

    costBreakdown.push({
      waveCount: k,
      orderingCostIdr: Math.round(orderingCost),
      holdingCostIdr: Math.round(holdingCost),
      moqPenaltyIdr: Math.round(moqPenalty),
      totalCostIdr: Math.round(totalCost),
      feasible,
    });

    if (feasible && totalCost < bestCost) {
      bestCost = totalCost;
      bestK = k;
    }
  }

  // Preserve intuitive multi-lot / high-BOM staggering when costs are near tie or multi-station routing benefits from staging
  if (wotLots <= 1 || ltFeasibleMaxWaves <= 1) {
    bestK = 1;
    rationale.push("Kuantitas proyek berada dalam 1 lot master (pengadaan tunggal optimal)");
  } else if (bestK === 1 && wotLots >= 3 && stationCount >= 4 && ltFeasibleMaxWaves >= 2 && !hasMoqConstraints) {
    // Multi-station routing (>= 4 stations) with >= 3 lots and ample lead time warrants tactical two-wave staging to avoid shopfloor staging congestion
    bestK = 2;
    rationale.push(
      `Staging multi-stasiun (${stationCount} stasiun) & ${wotLots} WOT: Tactical Two-Wave diaktifkan untuk mencegah penumpukan material di area staging lantai produksi`,
    );
  } else {
    rationale.push(
      `Optimasi biaya terpadu (${wotLots} WOT): ${bestK} release wave meminimalkan total biaya pesan, holding cost (${effectiveHorizon}wd), & penalti MOQ`,
    );
  }

  if (stationCount >= 4 && bestK >= 2) {
    rationale.push(
      `Lintas ${stationCount} stasiun kerja PPIC terdistribusi (staggering Point-of-Use aktif)`,
    );
  }
  if (hasMoqConstraints && bestK < maxAllowedByLots) {
    rationale.push(
      `Konsolidasi MOQ aktif (${bestK}/${maxAllowedByLots} wave) mencegah pembelian MOQ berulang antar-wave`,
    );
  }

  const finalOptimal = Math.max(1, Math.min(6, bestK));

  return {
    optimalWaveCount: finalOptimal,
    rationale,
    strategyMode:
      finalOptimal === 1
        ? "SINGLE_BATCH"
        : finalOptimal === 2
          ? "TACTICAL_TWO_WAVE"
          : "STAGGERED_MULTI_WAVE",
    minWaves: 1,
    maxWaves: Math.max(1, Math.min(6, wotLots)),
    estimatedTotalCostIdr: Number.isFinite(bestCost) ? Math.round(bestCost) : undefined,
    costBreakdown,
  };
}

