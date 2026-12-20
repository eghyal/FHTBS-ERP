import React, { memo } from "react";
import {
  AlertTriangle,
  Lock,
  Move,
  Package,
  RotateCcw,
  Truck,
  Wallet,
} from "lucide-react";
import { formatIDR } from "@/utils/format";
import { ConfidentialBadge } from "@/shared/components/ConfidentialBadge";
import type {
  CalendarDayTick,
  CashflowSummaryData,
  MaterialGanttRow,
} from "./ganttTypes";
import { formatShortDate } from "./ganttDateUtils";

interface GanttMaterialLeftPaneProps {
  leftPanelWidthPx: number;
  leftPanelScrollRef: React.RefObject<HTMLDivElement | null>;
  onWheelSync: (deltaY: number) => void;
  isLocked: boolean;
  materials: MaterialGanttRow[];
  totalMaterialsCount: number;
  cashflowSummary: CashflowSummaryData;
  showCashflowStrip: boolean;
  canSeeFinancials: boolean;
  onResetFilters: () => void;
  onSelectMaterialWaves?: (waveNumbers: number[]) => void;
}

export const GanttMaterialLeftPane: React.FC<GanttMaterialLeftPaneProps> = ({
  leftPanelWidthPx,
  leftPanelScrollRef,
  onWheelSync,
  isLocked,
  materials,
  totalMaterialsCount,
  cashflowSummary,
  showCashflowStrip,
  canSeeFinancials,
  onResetFilters,
  onSelectMaterialWaves,
}) => {
  const rfqCount = materials.filter((m) => m.isRfq).length;

  return (
    <div
      style={{ width: `${leftPanelWidthPx}px` }}
      className="shrink-0 flex flex-col bg-white dark:bg-stone-900 border-r border-stone-200 dark:border-stone-800 z-30 select-none overflow-hidden"
      onWheel={(e) => onWheelSync(e.deltaY)}
    >
      {/* Left Header Partition (h-[50px] matching Tier 1 + Tier 2) */}
      <div className="h-[50px] shrink-0 border-b border-stone-200 dark:border-stone-800 bg-stone-100 dark:bg-stone-900 px-3.5 flex items-center justify-between text-[11px] select-none">
        <span className="font-sans font-bold text-stone-800 dark:text-stone-200 truncate">
          BOM Materials ({materials.length})
        </span>
        <div className="flex items-center gap-1.5 shrink-0 ml-2">
          {rfqCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-mono text-[10px] font-bold">
              {rfqCount} RFQ
            </span>
          )}
          <span className="text-[11px] font-mono text-stone-400 dark:text-stone-500 font-normal">
            {isLocked ? "Locked" : "Qty / Wave"}
          </span>
        </div>
      </div>

      {/* Left Scrollable Rows Body */}
      <div
        ref={leftPanelScrollRef}
        className="flex-1 overflow-y-hidden overflow-x-hidden divide-y divide-stone-200/80 dark:divide-stone-800"
      >
        {materials.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs font-semibold text-stone-600 dark:text-stone-300">
              No materials match the active search, supplier, or bottleneck filter.
            </p>
            {totalMaterialsCount > 0 && (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 text-[11px] font-semibold text-stone-700 dark:text-stone-200 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Show All ({totalMaterialsCount}) Materials</span>
              </button>
            )}
          </div>
        ) : (
          materials.map((mat) => {
            const hasSelectedSeg = mat.segments.some((s) => s.isSelected);
            const hasDraggingSeg = mat.segments.some((s) => s.isDragging);

            return (
              <div
                key={`mat-left-${mat.materialKey}`}
                onClick={() => onSelectMaterialWaves?.(mat.waveNumbers)}
                className={`h-[84px] min-h-[84px] px-3 py-2.5 flex flex-col justify-between gap-1 transition-colors cursor-pointer ${
                  hasDraggingSeg
                    ? "bg-amber-50/70 dark:bg-amber-950/35"
                    : hasSelectedSeg
                      ? "bg-stone-100 dark:bg-stone-800/80 ring-1 ring-inset ring-stone-400/70 dark:ring-stone-600"
                      : mat.isRfq
                        ? "bg-amber-50/30 dark:bg-amber-950/15 hover:bg-amber-50/60 dark:hover:bg-amber-950/25"
                        : !isLocked && mat.worstSeverity === "CRITICAL"
                          ? "bg-rose-50/30 dark:bg-rose-950/20 hover:bg-rose-50/50 dark:hover:bg-rose-950/30"
                          : "hover:bg-stone-50/60 dark:hover:bg-stone-850/40"
                }`}
              >
                {/* Line 1: [item_code] + item_name + RFQ or Readiness Badge */}
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="inline-flex items-center gap-1 font-mono font-bold text-[10.5px] px-1.5 py-0.5 rounded bg-stone-100 dark:bg-stone-800 text-stone-800 dark:text-stone-200 border border-stone-300 dark:border-stone-700 shrink-0">
                      <Package className="w-2.5 h-2.5 text-stone-400 shrink-0" />
                      <span>{mat.itemCode}</span>
                    </span>
                    <span
                      className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate"
                      title={mat.itemName}
                    >
                      {mat.itemName}
                    </span>
                  </div>

                  {mat.isRfq ? (
                    <span
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 shrink-0"
                      title="Request for Quotation — harga supplier aktif belum tersedia di Pricing Matrix"
                    >
                      RFQ
                    </span>
                  ) : !isLocked ? (
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold tabular-nums shrink-0 ${
                        mat.worstSeverity === "CRITICAL"
                          ? "bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300"
                          : mat.worstSeverity === "WARNING"
                            ? "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300"
                            : "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400"
                      }`}
                    >
                      {mat.worstSeverity === "CRITICAL" && (
                        <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                      )}
                      {mat.worstSlackDays < 0
                        ? `${mat.worstSlackDays}d Late`
                        : mat.worstSlackDays === 0
                          ? "JIT"
                          : `+${mat.worstSlackDays}d`}
                    </span>
                  ) : null}
                </div>

                {/* Line 2: Supplier & Lead Time & UOM Class */}
                <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-stone-400 min-w-0">
                  <div
                    className="flex items-center gap-1.5 truncate"
                    title={mat.supplierName}
                  >
                    <Truck className="w-3 h-3 text-stone-400 shrink-0" />
                    <span className="truncate">
                      {mat.isRfq
                        ? "RFQ (Perlu Penawaran Supplier)"
                        : mat.supplierName}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] tabular-nums text-stone-500 dark:text-stone-400 shrink-0">
                    LT {mat.leadTimeDays}d
                    {mat.uomClass === "DISCRETE" ? " · Int" : ""}
                  </span>
                </div>

                {/* Line 3: Total Qty + Wave Coverage + Budget */}
                <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums text-stone-600 dark:text-stone-300 border-t border-stone-100 dark:border-stone-800/80 pt-1">
                  <div className="flex items-center gap-1.5 truncate">
                    <span className="font-bold text-stone-900 dark:text-stone-100">
                      {mat.totalQty.toLocaleString("en-US")} {mat.uom}
                    </span>
                    <span className="text-stone-400">·</span>
                    <span className="text-stone-500 dark:text-stone-400 truncate">
                      {mat.waveNumbers.map((n) => `W${n}`).join(", ")}
                    </span>
                  </div>
                  <div className="text-[11px] shrink-0 ml-2 font-semibold text-stone-800 dark:text-stone-200">
                    {mat.isRfq ? (
                      <span className="text-amber-700 dark:text-amber-400 font-bold">
                        RFQ
                      </span>
                    ) : canSeeFinancials ? (
                      formatIDR(mat.totalCost)
                    ) : (
                      <ConfidentialBadge />
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}

        {/* Left Cashflow Summary Block (h-16) */}
        {showCashflowStrip && materials.length > 0 && (
          <div className="h-16 min-h-[64px] border-t-2 border-stone-200 dark:border-stone-800 bg-stone-100/80 dark:bg-stone-900/90 px-4 py-3 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-stone-700 dark:text-stone-300 flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Material Plan Outlay</span>
              </span>
              <span className="font-mono text-[10px] font-semibold tabular-nums text-stone-500 dark:text-stone-400">
                {materials.length} SKU{materials.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs font-mono tabular-nums">
              <span className="text-stone-500 dark:text-stone-400">
                Total Planned Outlay:
              </span>
              <strong className="text-stone-900 dark:text-stone-100">
                {canSeeFinancials ? (
                  formatIDR(cashflowSummary.totalBudget)
                ) : (
                  <ConfidentialBadge />
                )}
              </strong>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface GanttMaterialTrackRowProps {
  material: MaterialGanttRow;
  isLocked: boolean;
  ticks: CalendarDayTick[];
  todayPct: number;
  masterStartPct: number | null;
  getPct: (isoDate?: string | null) => number;
  onWaveSelectionClick: (e: React.MouseEvent, waveNum: number) => void;
  onStartDrag: (
    e: React.MouseEvent,
    waveNum: number,
    mode: "MOVE" | "RESIZE_LEFT" | "RESIZE_RIGHT",
  ) => void;
}

export const GanttMaterialTrackRow: React.FC<GanttMaterialTrackRowProps> =
  memo(
    ({
      material,
      isLocked,
      ticks,
      todayPct,
      masterStartPct,
      getPct,
      onWaveSelectionClick,
      onStartDrag,
    }) => {
      const hasSelectedSeg = material.segments.some((s) => s.isSelected);
      const hasDraggingSeg = material.segments.some((s) => s.isDragging);

      return (
        <div className="cv-row">
          <div
            className={`relative h-[84px] min-h-[84px] px-4 flex items-center overflow-hidden transition-colors ${
              hasDraggingSeg
                ? "bg-amber-50/70 dark:bg-amber-950/35"
                : hasSelectedSeg
                  ? "bg-stone-100 dark:bg-stone-800/80 ring-1 ring-inset ring-stone-400/70 dark:ring-stone-600"
                  : material.isRfq
                    ? "bg-amber-50/20 dark:bg-amber-950/10"
                    : !isLocked && material.worstSeverity === "CRITICAL"
                      ? "bg-rose-50/25 dark:bg-rose-950/15"
                      : "hover:bg-stone-50/60 dark:hover:bg-stone-850/40"
            }`}
          >
            {/* Background Calendar Grid Lines */}
            {ticks.map((t, idx) => (
              <div
                key={`mat-tick-${idx}`}
                style={{ left: `${t.pct}%` }}
                className={`absolute top-0 bottom-0 w-px pointer-events-none ${
                  t.isWeekend
                    ? "bg-amber-100/60 dark:bg-amber-950/30"
                    : "bg-stone-100 dark:bg-stone-800/80"
                }`}
              />
            ))}

            {/* Today Vertical Line */}
            <div
              style={{ left: `${todayPct}%` }}
              className="absolute top-0 bottom-0 w-px border-l border-dashed border-stone-500/50 pointer-events-none z-10"
            />

            {/* Master Start T0 Vertical Line */}
            {masterStartPct !== null && (
              <div
                style={{ left: `${masterStartPct}%` }}
                className="absolute top-0 bottom-0 w-px border-l border-dashed border-amber-500/60 pointer-events-none z-10"
              />
            )}

            {/* Wave Segments across Timeline */}
            {material.segments.map((seg, idx) => {
              const startPct = getPct(seg.orderDate);
              const endPct = getPct(seg.arrivalDate);
              const widthPct = Math.max(2.6, endPct - startPct);
              const qcEndPct = getPct(seg.qcReadyDate);
              const qcWidthPct =
                seg.qcBufferDays > 0 && qcEndPct > endPct
                  ? Math.max(0.8, qcEndPct - endPct)
                  : 0;
              const needPct = getPct(seg.productionNeedDate);
              const effectiveLocked = isLocked || seg.isRowLocked;

              // Stagger vertically slightly when a material has multiple overlapping segments
              const laneOffsetPx = material.segments.length > 1 ? (idx % 2 === 0 ? 12 : 46) : 26;
              const barHeightClass = material.segments.length > 1 ? "h-6" : "h-8";

              return (
                <React.Fragment
                  key={`${material.materialKey}-seg-w${seg.waveNumber}-${idx}`}
                >
                  {/* Production Need vertical marker for this wave */}
                  <div
                    style={{
                      left: `${needPct}%`,
                      top: `${Math.max(4, laneOffsetPx - 4)}px`,
                      height: material.segments.length > 1 ? "32px" : "40px",
                    }}
                    className="absolute w-0.5 -translate-x-1/2 bg-stone-700/70 dark:bg-stone-300/70 pointer-events-none z-10"
                    title={`W${seg.waveNumber} Floor Need: ${seg.productionNeedDate} (${seg.processStepName || seg.stationFocus})`}
                  />

                  {/* QC Buffer continuation */}
                  {qcWidthPct > 0 && (
                    <div
                      style={{
                        left: `${endPct}%`,
                        width: `${qcWidthPct}%`,
                        top: `${laneOffsetPx}px`,
                      }}
                      className={`absolute ${barHeightClass} rounded-r border border-dashed pointer-events-none z-10 ${
                        isLocked
                          ? "bg-stone-300/30 border-stone-400"
                          : seg.severity === "CRITICAL"
                            ? "bg-rose-500/15 border-rose-500"
                            : "bg-amber-500/15 border-amber-500/80"
                      }`}
                    />
                  )}

                  {/* Interactive Wave Order->Arrival Pill */}
                  <div
                    data-gantt-interactive-bar="true"
                    style={{
                      left: `${startPct}%`,
                      width: `${widthPct}%`,
                      top: `${laneOffsetPx}px`,
                    }}
                    onClick={(e) => onWaveSelectionClick(e, seg.waveNumber)}
                    onMouseDown={(e) =>
                      !effectiveLocked &&
                      onStartDrag(e, seg.waveNumber, "MOVE")
                    }
                    className={`group absolute ${barHeightClass} rounded-md flex items-center justify-between px-2 text-[10px] font-mono tabular-nums text-white shadow-xs select-none z-20 ${
                      isLocked
                        ? "bg-stone-500 dark:bg-stone-600 cursor-pointer"
                        : seg.isRowLocked
                          ? "bg-stone-600 dark:bg-stone-700 ring-1 ring-amber-400/80 cursor-not-allowed"
                          : seg.isRfq
                            ? "bg-amber-600/95 ring-1 ring-amber-300 border border-dashed border-white/80 cursor-grab active:cursor-grabbing"
                            : seg.severity === "CRITICAL"
                              ? "bg-rose-600 ring-1 ring-rose-300 cursor-grab active:cursor-grabbing"
                              : seg.severity === "WARNING"
                                ? "bg-amber-600 ring-1 ring-amber-300 cursor-grab active:cursor-grabbing"
                                : "bg-emerald-600 cursor-grab active:cursor-grabbing"
                    } ${seg.isSelected ? "ring-2 ring-stone-900 dark:ring-stone-100" : ""}`}
                    title={`[${material.itemCode}] ${material.itemName}\nWave W${seg.waveNumber} (${seg.stationFocus}) · Qty: ${seg.qty.toLocaleString("en-US")} ${seg.uom}\nOrder: ${seg.orderDate} → ETA: ${seg.arrivalDate} → QC: ${seg.qcReadyDate} → Need: ${seg.productionNeedDate}\nSupplier: ${seg.isRfq ? "RFQ (Belum ada harga aktif)" : material.supplierName}`}
                  >
                    {!effectiveLocked && (
                      <div
                        onMouseDown={(e) =>
                          onStartDrag(e, seg.waveNumber, "RESIZE_LEFT")
                        }
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-black/25 rounded-l-md"
                      />
                    )}

                    <div className="flex items-center gap-1 truncate px-0.5">
                      {seg.isRowLocked ? (
                        <Lock className="w-2.5 h-2.5 text-amber-300 shrink-0" />
                      ) : !isLocked ? (
                        <Move className="w-2.5 h-2.5 text-white/80 shrink-0" />
                      ) : null}
                      <span className="font-bold truncate">
                        W{seg.waveNumber} · {seg.qty.toLocaleString("en-US")}{" "}
                        {seg.uom}
                      </span>
                      {seg.isRfq && (
                        <span className="px-1 rounded bg-black/25 text-[8.5px] font-bold shrink-0">
                          RFQ
                        </span>
                      )}
                    </div>

                    {widthPct >= 11 && (
                      <span className="text-[9px] opacity-90 shrink-0 ml-1">
                        {formatShortDate(seg.orderDate)}→
                        {formatShortDate(seg.arrivalDate)}
                      </span>
                    )}

                    {!effectiveLocked && (
                      <div
                        onMouseDown={(e) =>
                          onStartDrag(e, seg.waveNumber, "RESIZE_RIGHT")
                        }
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-black/25 rounded-r-md"
                      />
                    )}
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      );
    },
  );
