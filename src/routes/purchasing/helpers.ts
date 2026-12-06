/**
 * Pure domain helpers for Purchasing & Vendor Scoring routes.
 */
export interface SupplierItemPriceMetric {
  item_id: string;
  unit_price: number;
  lead_time_days?: number | null;
  is_preferred?: number | boolean | null;
  moq?: number | null;
}

export function computeSupplierBatchMetrics(
  sup: any,
  itemPrices: SupplierItemPriceMetric[],
  totalItemsCount: number,
) {
  const passed = Number(sup.passed_count || 0);
  const rejected = Number(sup.rejected_count || 0);
  const conditional = Number(sup.conditional_count || 0);
  const onTimeCount = Number(sup.on_time_count || 0);
  const totalGrns = passed + rejected + conditional;

  const totalQtyReceived = Number(sup.total_qty_received || 0);
  const totalQtyPassed = Number(sup.total_qty_passed || 0);

  const qualityScore =
    totalQtyReceived > 0
      ? Math.round((totalQtyPassed / totalQtyReceived) * 100)
      : totalGrns > 0
        ? Math.round(((passed + conditional * 0.7) / totalGrns) * 100)
        : 96;

  const deliveryTimeliness =
    totalGrns > 0 ? Math.round((onTimeCount / totalGrns) * 100) : 95;

  const onTimeScore =
    totalGrns > 0
      ? Math.round(qualityScore * 0.6 + deliveryTimeliness * 0.4)
      : 95;

  const fulfilledCount = itemPrices.length;
  const totalItemsInBatch = totalItemsCount || 1;
  const matchPercent = Math.min(
    100,
    Math.round((fulfilledCount / totalItemsInBatch) * 100),
  );

  const validLeadTimes = itemPrices
    .map((ip) => Number(ip.lead_time_days))
    .filter((n) => Number.isFinite(n) && n > 0);
  const leadTimeDays =
    validLeadTimes.length > 0
      ? Math.max(
          1,
          Math.round(
            validLeadTimes.reduce((sum, lt) => sum + lt, 0) /
              validLeadTimes.length,
          ),
        )
      : Math.max(1, Number(sup.default_lead_time_days || 4));

  const preferredMatchCount = itemPrices.filter(
    (ip) => ip.is_preferred === 1 || ip.is_preferred === true,
  ).length;
  const preferredRatio =
    fulfilledCount > 0 ? (preferredMatchCount / totalItemsInBatch) * 100 : 0;

  // Lower lead time scores higher (1wd = 100, 14wd+ = 30)
  const leadTimeScore = Math.max(25, Math.min(100, 105 - leadTimeDays * 5));

  const compositeScore = Math.round(
    matchPercent * 0.45 +
      onTimeScore * 0.3 +
      leadTimeScore * 0.15 +
      preferredRatio * 0.1,
  );

  return {
    ...sup,
    item_prices: itemPrices,
    matchPercent,
    fulfilledCount,
    totalItemsInBatch,
    preferredMatchCount,
    leadTimeDays,
    qualityScore,
    deliveryTimeliness,
    onTimeScore,
    compositeScore: Math.max(15, Math.min(100, compositeScore)),
  };
}
