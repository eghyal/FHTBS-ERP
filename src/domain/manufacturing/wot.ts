import { allocateByWeightsMinor, fromMinorUnits, toMinorUnits } from "./quantity.ts";

export interface CanonicalWotSpec {
  sequence: number;
  wotNumber: string;
  targetQty: number;
  targetMinor: number;
  isTail: boolean;
  label: string;
}

export interface ContiguousWotGroup {
  groupIndex: number;
  groupNumber: number;
  wots: CanonicalWotSpec[];
  wotRangeLabel: string;
  totalTargetQty: number;
  totalTargetMinor: number;
  hasTail: boolean;
}

/**
 * Canonical WOT Partitioner with Explicit Tail Support.
 * E.g. Q = 25, L = 10 -> [10, 10, 5 (isTail: true)]
 * E.g. Q = 50, L = 20 -> [20, 20, 10 (isTail: true)]
 * E.g. Q = 40, L = 10 -> [10, 10, 10, 10]
 */
export function buildWotsFromOrder(
  totalOrderQty: number,
  standardLotSize: number,
  options?: { projectCode?: string; uom?: string },
): CanonicalWotSpec[] {
  if (!Number.isFinite(totalOrderQty) || totalOrderQty <= 0) {
    throw new Error(`Invalid total order quantity: ${totalOrderQty}`);
  }
  if (!Number.isFinite(standardLotSize) || standardLotSize <= 0) {
    throw new Error(`Invalid standard lot size: ${standardLotSize}`);
  }

  const uom = options?.uom || "PCS";
  const prefix = options?.projectCode ? `${options.projectCode}-` : "WOT-";
  const totalMinor = toMinorUnits(totalOrderQty, uom);
  const stdMinor = Math.max(1, toMinorUnits(standardLotSize, uom));

  const wots: CanonicalWotSpec[] = [];
  let remainingMinor = totalMinor;
  let seq = 1;

  while (remainingMinor > 0) {
    const currentMinor = Math.min(remainingMinor, stdMinor);
    const currentQty = fromMinorUnits(currentMinor, uom);
    const isTail = currentMinor < stdMinor;

    wots.push({
      sequence: seq,
      wotNumber: `${prefix}${String(seq).padStart(3, "0")}`,
      targetQty: currentQty,
      targetMinor: currentMinor,
      isTail,
      label: isTail ? `Lot #${seq} (${currentQty} · Tail)` : `Lot #${seq} (${currentQty})`,
    });

    remainingMinor -= currentMinor;
    seq += 1;
  }

  return wots;
}

/**
 * Contiguous K-Group Partitioner for Release Groups / Procurement Waves.
 * Guarantees K <= N and produces deterministic contiguous chunks with remainder front-loaded:
 * e.g. N = 5, K = 4 -> sizes [2, 1, 1, 1] -> groups [[1,2], [3], [4], [5]].
 */
export function partitionWotsIntoContiguousGroups(
  wots: CanonicalWotSpec[],
  requestedGroupCount: number,
): ContiguousWotGroup[] {
  if (!Array.isArray(wots) || wots.length === 0) {
    return [];
  }

  const n = wots.length;
  const k = Math.max(1, Math.min(n, Math.floor(requestedGroupCount)));
  const baseSize = Math.floor(n / k);
  const remainder = n % k;

  const groups: ContiguousWotGroup[] = [];
  let cursor = 0;

  for (let g = 0; g < k; g++) {
    const size = baseSize + (g < remainder ? 1 : 0);
    const slice = wots.slice(cursor, cursor + size);
    cursor += size;

    const firstSeq = slice[0].sequence;
    const lastSeq = slice[slice.length - 1].sequence;
    const wotRangeLabel =
      firstSeq === lastSeq
        ? slice[0].isTail
          ? `WOT #${firstSeq} (Tail)`
          : `WOT #${firstSeq}`
        : `WOT #${firstSeq}–#${lastSeq}`;

    const totalTargetMinor = slice.reduce((s, w) => s + w.targetMinor, 0);
    const totalTargetQty = slice.reduce((s, w) => s + w.targetQty, 0);

    groups.push({
      groupIndex: g,
      groupNumber: g + 1,
      wots: slice,
      wotRangeLabel,
      totalTargetQty: Math.round(totalTargetQty * 10000) / 10000,
      totalTargetMinor,
      hasTail: slice.some((w) => w.isTail),
    });
  }

  return groups;
}

/**
 * Splits total project BOM item demand across WOTs or Contiguous WOT Groups
 * strictly proportional to each group's targetMinor (including tail WOTs).
 */
export function allocateDemandAcrossGroups(
  totalItemQty: number,
  groups: ContiguousWotGroup[],
  uom?: string | null,
): Array<{ groupNumber: number; qty: number; qtyMinor: number }> {
  if (groups.length === 0) return [];
  const totalMinor = toMinorUnits(totalItemQty, uom);
  const weights = groups.map((g) => g.totalTargetMinor);
  const allocatedMinors = allocateByWeightsMinor(totalMinor, weights);

  return groups.map((g, idx) => ({
    groupNumber: g.groupNumber,
    qty: fromMinorUnits(allocatedMinors[idx], uom),
    qtyMinor: allocatedMinors[idx],
  }));
}
