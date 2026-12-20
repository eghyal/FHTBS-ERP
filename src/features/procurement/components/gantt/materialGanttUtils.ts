import type { WaveBottleneckMetric } from "@/features/procurement/components/WaveBottleneckInsightPanel";
import type {
  EffectiveWaveDates,
  MaterialGanttRow,
  MaterialGanttSegment,
  WaveGanttRow,
} from "./ganttTypes";
import {
  addWorkingDaysIso,
  resolveQcBufferDays,
  workingDaysBetweenIso,
} from "@/utils/procurementCalculator";

export interface MaterialSupplierOption {
  id: string;
  name: string;
}

export function extractMaterialSuppliers(
  waves: WaveGanttRow[],
): MaterialSupplierOption[] {
  const map = new Map<string, string>();
  for (const w of waves) {
    for (const it of w.items || []) {
      const name = (
        it.preferred_supplier_name ||
        w.supplier_name ||
        ""
      ).trim();
      const id = (it.preferred_supplier_id || w.supplier_id || name).trim();
      if (id && name && name !== "RFQ (Unassigned)") {
        map.set(id, name);
      }
    }
  }
  return Array.from(map.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function pivotWavesToMaterialRows(params: {
  waves: WaveGanttRow[];
  liveMetricsByWave: Map<number, WaveBottleneckMetric>;
  getEffectiveWaveDates: (w: WaveGanttRow) => EffectiveWaveDates;
  selectedWaveNumbers: number[];
  lockedWaveNumbers: number[];
  leadTimeBufferDays: number;
  searchQuery?: string;
  supplierFilter?: string;
  onlyBottlenecks?: boolean;
}): MaterialGanttRow[] {
  const {
    waves,
    liveMetricsByWave,
    getEffectiveWaveDates,
    selectedWaveNumbers,
    lockedWaveNumbers,
    leadTimeBufferDays,
    searchQuery = "",
    supplierFilter = "",
    onlyBottlenecks = false,
  } = params;

  const q = searchQuery.trim().toLowerCase();
  const supFilter = supplierFilter.trim();
  const materialMap = new Map<string, MaterialGanttRow>();

  for (const wave of waves) {
    const eff = getEffectiveWaveDates(wave);
    const waveOrderDate = eff.orderDate;
    const waveArrivalDate = eff.arrivalDate;
    const qcBufferDays = resolveQcBufferDays(
      leadTimeBufferDays,
      wave.qc_buffer_days,
    );
    const waveQcReadyDate =
      wave.qc_ready_date &&
      !eff.isDragging &&
      waveArrivalDate === wave.target_arrival_date
        ? wave.qc_ready_date
        : qcBufferDays > 0
          ? addWorkingDaysIso(waveArrivalDate, qcBufferDays)
          : waveArrivalDate;
    const waveMetric = liveMetricsByWave.get(wave.wave_number);
    const isSelected = selectedWaveNumbers.includes(wave.wave_number);
    const isRowLocked = lockedWaveNumbers.includes(wave.wave_number);

    for (const it of wave.items || []) {
      const supName = (
        it.preferred_supplier_name ||
        wave.supplier_name ||
        "Belum ada Supplier"
      ).trim();
      const supId = (
        it.preferred_supplier_id ||
        wave.supplier_id ||
        (supName && supName !== "Belum ada Supplier" ? supName : "")
      ).trim();

      if (supFilter && supFilter === "__RFQ__") {
        const isRfqCheck =
          Boolean(it.is_rfq) || Number(it.unit_price || 0) <= 0;
        if (!isRfqCheck) continue;
      } else if (supFilter && supId !== supFilter) {
        continue;
      }

      if (q) {
        const hay =
          `${it.item_code || ""} ${it.item_name || ""} ${supName} ${wave.station_focus || ""} ${it.process_step_name || ""} w${wave.wave_number}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const itemLt = Math.max(1, Number(it.lead_time_days || 4));
      const itemOrderDate =
        it.target_order_date &&
        !eff.isDragging &&
        waveArrivalDate === wave.target_arrival_date
          ? it.target_order_date
          : addWorkingDaysIso(waveArrivalDate, -itemLt);
      const itemQcReadyDate =
        it.qc_ready_date &&
        !eff.isDragging &&
        waveArrivalDate === wave.target_arrival_date
          ? it.qc_ready_date
          : waveQcReadyDate;
      const itemNeedDate =
        it.station_need_date || wave.production_need_date || itemQcReadyDate;
      const itemSlack = workingDaysBetweenIso(itemQcReadyDate, itemNeedDate);
      const waveSeverity = waveMetric?.severity || "OPTIMAL";
      const segSeverity: "CRITICAL" | "WARNING" | "OPTIMAL" =
        itemSlack < 0 || waveSeverity === "CRITICAL"
          ? "CRITICAL"
          : waveSeverity === "WARNING"
            ? "WARNING"
            : "OPTIMAL";

      const unitPrice = Number(it.unit_price || 0);
      const isRfq = Boolean(it.is_rfq) || unitPrice <= 0;
      const qty = Number(it.allocated_wave_qty || 0);
      const subtotal = isRfq
        ? 0
        : Number(it.subtotal_cost ?? qty * unitPrice);

      const matKey = String(it.item_code || it.item_name || it.id)
        .trim()
        .toUpperCase();

      if (!materialMap.has(matKey)) {
        materialMap.set(matKey, {
          materialKey: matKey,
          itemCode: it.item_code || "SKU",
          itemName: it.item_name || it.item_code || "Unnamed Material",
          uom: it.uom || "pcs",
          uomClass: it.uom_class || "CONTINUOUS",
          supplierId: supId || null,
          supplierName: supName,
          leadTimeDays: itemLt,
          unitPrice: isRfq ? 0 : unitPrice,
          isRfq,
          totalQty: 0,
          totalCost: 0,
          worstSeverity: segSeverity,
          worstSlackDays: itemSlack,
          waveNumbers: [],
          segments: [],
        });
      }

      const row = materialMap.get(matKey)!;
      row.totalQty = Number((row.totalQty + qty).toFixed(4));
      row.totalCost = Number((row.totalCost + subtotal).toFixed(2));
      row.leadTimeDays = Math.max(row.leadTimeDays, itemLt);
      if (isRfq) row.isRfq = true;
      if (itemSlack < row.worstSlackDays) {
        row.worstSlackDays = itemSlack;
      }
      if (
        segSeverity === "CRITICAL" ||
        (segSeverity === "WARNING" && row.worstSeverity === "OPTIMAL")
      ) {
        row.worstSeverity = segSeverity;
      }
      if (!row.waveNumbers.includes(wave.wave_number)) {
        row.waveNumbers.push(wave.wave_number);
      }

      const segment: MaterialGanttSegment = {
        waveId: wave.id,
        waveNumber: wave.wave_number,
        waveStatus: wave.status,
        orderDate: itemOrderDate || waveOrderDate,
        arrivalDate: waveArrivalDate,
        qcReadyDate: itemQcReadyDate,
        productionNeedDate: itemNeedDate,
        qty,
        uom: it.uom || row.uom,
        unitPrice: isRfq ? 0 : unitPrice,
        subtotalCost: subtotal,
        isRfq,
        leadTimeDays: itemLt,
        stationFocus: wave.station_focus || `Stage ${wave.wave_number}`,
        processStepName: it.process_step_name || wave.bop_process_summary || "",
        qcBufferDays,
        isRowLocked,
        isSelected,
        isDragging: eff.isDragging,
        severity: segSeverity,
        slackDays: itemSlack,
      };
      row.segments.push(segment);
    }
  }

  let rows = Array.from(materialMap.values()).map((r) => ({
    ...r,
    waveNumbers: r.waveNumbers.sort((a, b) => a - b),
    segments: r.segments.sort((a, b) => a.waveNumber - b.waveNumber),
  }));

  if (onlyBottlenecks) {
    rows = rows.filter((r) => r.worstSeverity !== "OPTIMAL");
  }

  // Sort critical/RFQ items first, then alphabetically by item_code
  rows.sort((a, b) => {
    const rank = (s: MaterialGanttRow["worstSeverity"]) =>
      s === "CRITICAL" ? 0 : s === "WARNING" ? 1 : 2;
    const rDiff = rank(a.worstSeverity) - rank(b.worstSeverity);
    if (rDiff !== 0) return rDiff;
    if (a.isRfq !== b.isRfq) return a.isRfq ? -1 : 1;
    return a.itemCode.localeCompare(b.itemCode);
  });

  return rows;
}
