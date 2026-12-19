/**
 * UOM Quantum Scaling & Largest-Remainder Conservation Helpers
 * Ensures 100% quantity conservation across WOT splitting, wave allocation,
 * consumption, and returns without floating-point drift.
 */

const UOM_SCALE_MAP: Record<string, number> = {
  PCS: 1000,
  PC: 1000,
  UNIT: 1000,
  UNITS: 1000,
  EA: 1000,
  SET: 1000,
  SETS: 1000,
  LOT: 1000,
  BOX: 1000,
  ROLL: 1000,
  SHEET: 1000,
  SHEETS: 1000,
  BAR: 1000,
  PIPE: 1000,
  TUBE: 1000,
  BAG: 1000,
  DRUM: 1000,
  PAIL: 1000,
  CAN: 1000,
  KG: 1000,
  G: 1000,
  GRAM: 1000,
  L: 1000,
  LITER: 1000,
  ML: 1000,
  M: 1000,
  METER: 1000,
  M2: 1000,
  M3: 1000,
  CM: 1000,
  MM: 1000,
};

const DISCRETE_UOMS = new Set([
  "PCS",
  "PC",
  "UNIT",
  "UNITS",
  "EA",
  "SET",
  "SETS",
  "LOT",
  "BOX",
  "SHEET",
  "SHEETS",
  "BAR",
  "PIPE",
  "TUBE",
  "BAG",
  "DRUM",
  "PAIL",
  "CAN",
]);

export function normalizeUom(raw?: string | null): string {
  const cleaned = String(raw || "PCS").trim().toUpperCase();
  if (!cleaned) return "PCS";
  if (cleaned === "PIECE" || cleaned === "PIECES") return "PCS";
  if (cleaned === "METERS" || cleaned === "MTR") return "M";
  if (cleaned === "KGS" || cleaned === "KILOGRAM" || cleaned === "KILOGRAMS") return "KG";
  if (cleaned === "LITERS" || cleaned === "LTR") return "L";
  return cleaned;
}

export function isDiscreteUom(uom?: string | null): boolean {
  return DISCRETE_UOMS.has(normalizeUom(uom));
}

export function assertValidUomQty(
  qty: number,
  uom?: string | null,
  fieldLabel = "quantity",
): number {
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error(`Invalid ${fieldLabel}: ${qty}`);
  }
  const norm = normalizeUom(uom);
  if (isDiscreteUom(norm) && Math.abs(qty - Math.round(qty)) > 1e-6) {
    throw new Error(
      `DISCRETE_UOM_FRACTIONAL_ERROR: Discrete UOM '${norm}' requires an integer ${fieldLabel}, received ${qty}.`,
    );
  }
  return isDiscreteUom(norm) ? Math.round(qty) : qty;
}

export function getUomScale(uom?: string | null): number {
  const norm = normalizeUom(uom);
  return UOM_SCALE_MAP[norm] ?? 1000;
}

export function toMinorUnits(qty: number, uom?: string | null): number {
  if (!Number.isFinite(qty)) {
    throw new Error(`Invalid quantity value: ${qty}`);
  }
  const scale = getUomScale(uom);
  return Math.round(qty * scale);
}

export function fromMinorUnits(minor: number, uom?: string | null): number {
  if (!Number.isFinite(minor)) return 0;
  const scale = getUomScale(uom);
  return Math.round((minor / scale) * 10000) / 10000;
}

export function sumMinor(values: number[]): number {
  return values.reduce((acc, v) => acc + Math.trunc(v || 0), 0);
}

export function safeSubtractMinor(balanceMinor: number, deductMinor: number): number {
  if (deductMinor < 0) {
    throw new Error(`Deduction cannot be negative (${deductMinor})`);
  }
  if (balanceMinor < deductMinor) {
    throw new Error(`Insufficient minor balance (${balanceMinor} < ${deductMinor})`);
  }
  return balanceMinor - deductMinor;
}

/**
 * Converts quantity from one compatible UOM to another using minor scale.
 * Throws explicitly on incompatible physical dimensions (e.g. KG -> PCS).
 */
export function convertUom(qty: number, fromUom: string, toUom: string): number {
  const from = normalizeUom(fromUom);
  const to = normalizeUom(toUom);
  if (from === to) return qty;

  const lengthFactorsToMm: Record<string, number> = {
    MM: 1,
    CM: 10,
    M: 1000,
  };
  const massFactorsToG: Record<string, number> = {
    G: 1,
    GRAM: 1,
    KG: 1000,
  };
  const volumeFactorsToMl: Record<string, number> = {
    ML: 1,
    L: 1000,
    LITER: 1000,
  };

  if (lengthFactorsToMm[from] && lengthFactorsToMm[to]) {
    return (qty * lengthFactorsToMm[from]) / lengthFactorsToMm[to];
  }
  if (massFactorsToG[from] && massFactorsToG[to]) {
    return (qty * massFactorsToG[from]) / massFactorsToG[to];
  }
  if (volumeFactorsToMl[from] && volumeFactorsToMl[to]) {
    return (qty * volumeFactorsToMl[from]) / volumeFactorsToMl[to];
  }

  throw new Error(`Incompatible UOM conversion from '${from}' to '${to}'`);
}

/**
 * Hamilton Largest-Remainder Allocator on integer minor units.
 * Guarantees sum(allocations) === totalMinor with zero negative values or float drift.
 */
export function allocateByWeightsMinor(totalMinor: number, weights: number[]): number[] {
  const cleanTotal = Math.max(0, Math.round(totalMinor));
  if (!Array.isArray(weights) || weights.length === 0) return [];
  if (weights.length === 1) return [cleanTotal];

  const positiveWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const totalWeight = positiveWeights.reduce((s, w) => s + w, 0);

  if (totalWeight <= 0) {
    const base = Math.floor(cleanTotal / weights.length);
    const rem = cleanTotal - base * weights.length;
    return weights.map((_, idx) => base + (idx < rem ? 1 : 0));
  }

  const shares = positiveWeights.map((w, idx) => {
    const exact = (cleanTotal * w) / totalWeight;
    const floored = Math.floor(exact);
    return {
      idx,
      floored,
      remainder: exact - floored,
      weight: w,
    };
  });

  const allocated = shares.reduce((s, x) => s + x.floored, 0);
  const leftover = cleanTotal - allocated;

  const ranked = [...shares].sort((a, b) => {
    if (Math.abs(b.remainder - a.remainder) > 1e-12) {
      return b.remainder - a.remainder;
    }
    if (b.weight !== a.weight) {
      return b.weight - a.weight;
    }
    return a.idx - b.idx;
  });

  const result = shares.map((s) => s.floored);
  for (let i = 0; i < leftover; i++) {
    const target = ranked[i % ranked.length];
    result[target.idx] += 1;
  }

  return result;
}

/**
 * Allocates fractional display quantities proportionally across weights
 * while snapping to quantum precision and guaranteeing exact total conservation.
 */
export function allocateQuantitiesByWeights(
  totalQty: number,
  weights: number[],
  uom?: string | null,
): number[] {
  const scale = getUomScale(uom);
  const totalMinor = Math.max(0, Math.round(totalQty * scale));
  const minors = allocateByWeightsMinor(totalMinor, weights);
  return minors.map((m) => Math.round((m / scale) * 10000) / 10000);
}
