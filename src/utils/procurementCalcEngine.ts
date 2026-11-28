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

export interface WaveScheduleEvaluation {
  target_order_date: string;
  target_arrival_date: string;
  production_need_date: string;
  feasible_order_date: string;
  feasible_arrival_date: string;
  planned_slack_days: number;
  feasible_slack_days: number;
  bottleneck_delay_days: number;
  is_expedite_required: boolean;
  is_bottleneck: boolean;
  bottleneck_severity: "CRITICAL" | "WARNING" | "OPTIMAL";
}

/**
 * Evaluates a wave's working-day feasibility, slack, expedite warning, and bottleneck severity.
 */
export function evaluateWaveWorkingDaySchedule(params: {
  orderDate: string;
  arrivalDate: string;
  productionNeedDate?: string | null;
  maxLeadTimeDays: number;
  bufferWorkingDays: number;
  todayIso?: string;
}): WaveScheduleEvaluation {
  const today = snapToWorkingDayIso(
    params.todayIso || new Date().toISOString().split("T")[0],
    "NEXT",
  );
  const maxLt = Math.max(1, Math.round(Number(params.maxLeadTimeDays) || 4));
  const bufferDays = Math.max(1, Math.round(Number(params.bufferWorkingDays) || 3));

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

  const plannedSlack = workingDaysBetweenIso(targetArrival, prodNeed);
  const feasibleSlack = workingDaysBetweenIso(feasibleArrival, prodNeed);
  const delayDays = Math.max(0, -feasibleSlack, -plannedSlack);
  const isBottleneck =
    feasibleArrival > prodNeed || targetArrival > prodNeed || delayDays > 0;
  const isExpediteRequired = targetOrder < today;

  const severity: "CRITICAL" | "WARNING" | "OPTIMAL" = isBottleneck
    ? "CRITICAL"
    : isExpediteRequired || feasibleSlack < bufferDays || plannedSlack < bufferDays
      ? "WARNING"
      : "OPTIMAL";

  return {
    target_order_date: targetOrder,
    target_arrival_date: targetArrival,
    production_need_date: prodNeed,
    feasible_order_date: feasibleOrder,
    feasible_arrival_date: feasibleArrival,
    planned_slack_days: plannedSlack,
    feasible_slack_days: feasibleSlack,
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
 * - For non-MOQ items (moq <= 1): requires exact match (|allocated - baseline| <= 0.01).
 * - For MOQ-constrained items (moq > 1): requires allocated >= baseline AND
 *   allocated <= expectedMoqCeiling (sum of valid MOQ multiples across splits, or exact baseline).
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
        target_arrival_date: w.target_arrival_date || "",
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
    const moqObj = applyMoqRounding(r.baseline_required_qty, r.moq);
    // Max allowed MOQ surplus when split across N waves (each wave rounded up by at most moq)
    const maxAllowedMoqSurplus =
      r.moq > 1 ? Number((r.moq * splitCount).toFixed(2)) : 0;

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
      r.moq > 1 &&
      variance <= maxAllowedMoqSurplus + 0.01 &&
      r.wave_splits.every((sp) => {
        const rem = sp.allocated_qty % r.moq;
        return rem <= 0.01 || Math.abs(rem - r.moq) <= 0.01;
      })
    ) {
      isBalanced = true;
      effectiveMoqSurplus = variance;
      balanceReason = `MOQ Rounded (+${variance.toFixed(2)} ${r.uom} buffer)`;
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
      expected_min_ordered_qty: moqObj.orderedQty,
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
