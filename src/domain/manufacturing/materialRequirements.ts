import {
  addWorkingDaysJakarta,
  createJakartaShiftCalendar,
  getTodayJakartaIso,
  snapToWorkingDayJakarta,
  workingDaysBetweenJakarta,
  type FactoryShiftCalendar,
} from "./calendar.ts";
import { fromMinorUnits, toMinorUnits } from "./quantity.ts";

export interface OperationWotMaterialNeed {
  operationId: string;
  operationName: string;
  stationId: string | null;
  wotNumber: string;
  wotSequence: number;
  wotTargetQty: number;
  isTailWot: boolean;
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  grossNeedQty: number;
  grossNeedMinor: number;
  needDateIso: string;
  leadTimeDays: number;
  qcBufferDays: number;
  safetyBufferDays: number;
  moqQty: number;
  orderMultipleQty: number;
  supplierId: string | null;
  supplierName: string;
}

export interface MaterialBucketOrderProposal {
  bucketKey: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  needDateIso: string;
  grossDemandQty: number;
  carryForwardInQty: number;
  onHandNettedQty: number;
  netDemandQty: number;
  orderedQty: number;
  carryForwardSurplusOutQty: number;
  isCarryForwardSurplus: boolean;
  idealOrderDateIso: string;
  idealArrivalDateIso: string;
  idealQcReadyDateIso: string;
  feasibleOrderDateIso: string;
  feasibleArrivalDateIso: string;
  feasibleQcReadyDateIso: string;
  delayWorkingDays: number;
  isExpediteRequired: boolean;
  recoveryRecommendation: string | null;
  sourceWotNumbers: string[];
}

/**
 * Generates deterministic time-phased procurement order proposals with:
 * 1) True inventory netting (free usable warehouse stock + open confirmed POs),
 * 2) Cross-bucket MOQ / order-multiple carry-forward (preventing duplicate MOQ over-buying),
 * 3) Strict separation of Ideal vs Feasible calendar dates (Asia/Jakarta working days).
 */
export function computeTimePhasedNetRequirements(params: {
  needs: OperationWotMaterialNeed[];
  initialFreeStockByItem?: Record<string, number>;
  confirmedIncomingByItem?: Array<{ itemId: string; qty: number; etaDateIso: string }>;
  todayIso?: string;
  calendar?: FactoryShiftCalendar;
}): MaterialBucketOrderProposal[] {
  const cal = params.calendar || createJakartaShiftCalendar();
  const todayIso = snapToWorkingDayJakarta(params.todayIso || getTodayJakartaIso(), "FORWARD", cal);

  // Track running available minor pool per item (starts with free usable stock)
  const carryMinorByItem = new Map<string, number>();
  for (const [itemId, qty] of Object.entries(params.initialFreeStockByItem || {})) {
    carryMinorByItem.set(itemId, Math.max(0, toMinorUnits(qty)));
  }

  // Group open confirmed incoming supply by item
  const incomingQueueByItem = new Map<string, Array<{ etaDateIso: string; qtyMinor: number }>>();
  for (const inc of params.confirmedIncomingByItem || []) {
    if (!inc.itemId || inc.qty <= 0) continue;
    const list = incomingQueueByItem.get(inc.itemId) || [];
    list.push({
      etaDateIso: String(inc.etaDateIso || todayIso).slice(0, 10),
      qtyMinor: toMinorUnits(inc.qty),
    });
    list.sort((a, b) => a.etaDateIso.localeCompare(b.etaDateIso));
    incomingQueueByItem.set(inc.itemId, list);
  }

  // Aggregate needs by (itemId, needDateIso) chronologically
  const bucketMap = new Map<
    string,
    {
      sample: OperationWotMaterialNeed;
      grossMinor: number;
      wotNumbers: Set<string>;
    }
  >();

  for (const need of params.needs) {
    const cleanDate = snapToWorkingDayJakarta(need.needDateIso, "FORWARD", cal);
    const key = `${need.itemId}__${cleanDate}`;
    const existing = bucketMap.get(key);
    const needMinor = Math.max(0, need.grossNeedMinor || toMinorUnits(need.grossNeedQty, need.uom));
    if (!existing) {
      bucketMap.set(key, {
        sample: { ...need, needDateIso: cleanDate },
        grossMinor: needMinor,
        wotNumbers: new Set([need.wotNumber]),
      });
    } else {
      existing.grossMinor += needMinor;
      existing.wotNumbers.add(need.wotNumber);
    }
  }

  const sortedBuckets = Array.from(bucketMap.entries()).sort((a, b) => {
    const dateCmp = a[1].sample.needDateIso.localeCompare(b[1].sample.needDateIso);
    if (dateCmp !== 0) return dateCmp;
    return a[0].localeCompare(b[0]);
  });

  const proposals: MaterialBucketOrderProposal[] = [];

  for (const [bucketKey, bucket] of sortedBuckets) {
    const s = bucket.sample;
    const uom = s.uom || "PCS";
    const carryInMinor = carryMinorByItem.get(s.itemId) || 0;

    // Consume open PO incoming lots whose ETA <= needDateIso
    let poArrivedMinor = 0;
    const incList = incomingQueueByItem.get(s.itemId) || [];
    const remainingInc: Array<{ etaDateIso: string; qtyMinor: number }> = [];
    for (const inc of incList) {
      if (inc.etaDateIso <= s.needDateIso && inc.qtyMinor > 0) {
        poArrivedMinor += inc.qtyMinor;
      } else {
        remainingInc.push(inc);
      }
    }
    incomingQueueByItem.set(s.itemId, remainingInc);

    const availableBeforeOrderMinor = carryInMinor + poArrivedMinor;
    const nettedMinor = Math.min(bucket.grossMinor, availableBeforeOrderMinor);
    const netDemandMinor = Math.max(0, bucket.grossMinor - availableBeforeOrderMinor);
    let carryAfterNetMinor = Math.max(0, availableBeforeOrderMinor - bucket.grossMinor);

    let orderedMinor = 0;
    if (netDemandMinor > 0) {
      const moqMinor = Math.max(0, toMinorUnits(s.moqQty || 0, uom));
      const multMinor = Math.max(0, toMinorUnits(s.orderMultipleQty || 0, uom));

      orderedMinor = Math.max(netDemandMinor, moqMinor);
      if (multMinor > 0) {
        orderedMinor = Math.ceil(orderedMinor / multMinor) * multMinor;
      }
      carryAfterNetMinor += Math.max(0, orderedMinor - netDemandMinor);
    }

    carryMinorByItem.set(s.itemId, carryAfterNetMinor);

    // Calendar schedule math (Ideal vs Feasible)
    const leadDays = Math.max(0, Math.round(s.leadTimeDays || 0));
    const qcDays = Math.max(0, Math.round(s.qcBufferDays || 0));
    const prepDays = Math.max(0, Math.round(s.safetyBufferDays || 0));

    const idealQcReadyDateIso = addWorkingDaysJakarta(s.needDateIso, -prepDays, cal);
    const idealArrivalDateIso = addWorkingDaysJakarta(idealQcReadyDateIso, -qcDays, cal);
    const idealOrderDateIso = addWorkingDaysJakarta(idealArrivalDateIso, -leadDays, cal);

    const feasibleOrderDateIso =
      orderedMinor === 0
        ? todayIso
        : idealOrderDateIso >= todayIso
          ? idealOrderDateIso
          : todayIso;
    const feasibleArrivalDateIso =
      orderedMinor === 0
        ? todayIso
        : addWorkingDaysJakarta(feasibleOrderDateIso, leadDays, cal);
    const feasibleQcReadyDateIso =
      orderedMinor === 0
        ? todayIso
        : addWorkingDaysJakarta(feasibleArrivalDateIso, qcDays, cal);

    const delayWorkingDays =
      orderedMinor === 0
        ? 0
        : Math.max(0, workingDaysBetweenJakarta(s.needDateIso, feasibleQcReadyDateIso, cal));
    const isExpediteRequired = orderedMinor > 0 && (idealOrderDateIso < todayIso || delayWorkingDays > 0);

    let recoveryRecommendation: string | null = null;
    if (delayWorkingDays > 0) {
      recoveryRecommendation = `Expedite LT ${delayWorkingDays}wd atau split pengiriman sebagian agar memenuhi tanggal butuh ${s.needDateIso}`;
    } else if (isExpediteRequired) {
      recoveryRecommendation = `Rilis PO hari ini (${todayIso}) — tanggal ideal (${idealOrderDateIso}) sudah terlewati`;
    }

    proposals.push({
      bucketKey,
      itemId: s.itemId,
      itemCode: s.itemCode,
      itemName: s.itemName,
      uom,
      needDateIso: s.needDateIso,
      grossDemandQty: fromMinorUnits(bucket.grossMinor, uom),
      carryForwardInQty: fromMinorUnits(carryInMinor, uom),
      onHandNettedQty: fromMinorUnits(nettedMinor, uom),
      netDemandQty: fromMinorUnits(netDemandMinor, uom),
      orderedQty: fromMinorUnits(orderedMinor, uom),
      carryForwardSurplusOutQty: fromMinorUnits(carryAfterNetMinor, uom),
      isCarryForwardSurplus: carryAfterNetMinor > 0,
      idealOrderDateIso,
      idealArrivalDateIso,
      idealQcReadyDateIso,
      feasibleOrderDateIso,
      feasibleArrivalDateIso,
      feasibleQcReadyDateIso,
      delayWorkingDays,
      isExpediteRequired,
      recoveryRecommendation,
      sourceWotNumbers: Array.from(bucket.wotNumbers),
    });
  }

  return proposals;
}
