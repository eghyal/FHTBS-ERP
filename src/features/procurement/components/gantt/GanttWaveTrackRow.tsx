import React, { memo } from "react";
import { Lock, Move } from "lucide-react";
import type { WaveBottleneckMetric } from "@/features/procurement/components/WaveBottleneckInsightPanel";
import type {
  CalendarDayTick,
  EffectiveWaveDates,
  WaveGanttRow,
} from "./ganttTypes";
import { addDays, formatShortDate } from "./ganttDateUtils";
import {
  addWorkingDaysIso,
  resolveQcBufferDays,
  workingDaysBetweenIso,
} from "@/utils/procurementCalculator";

interface GanttWaveTrackRowProps {
  wave: WaveGanttRow;
  metric: WaveBottleneckMetric | null;
  eff: EffectiveWaveDates;
  isLocked: boolean;
  isRowLocked: boolean;
  isSelected: boolean;
  isExpanded: boolean;
  leadTimeBufferDays: number;
  waveBudgetShare: number;
  ticks: CalendarDayTick[];
  todayPct: number;
  masterStartPct: number | null;
  showConnectors: boolean;
  getPct: (isoDate?: string | null) => number;
  onRowRef: (waveNum: number, el: HTMLDivElement | null) => void;
  onWaveSelectionClick: (e: React.MouseEvent, waveNum: number) => void;
  onStartDrag: (
    e: React.MouseEvent,
    waveNum: number,
    mode: "MOVE" | "RESIZE_LEFT" | "RESIZE_RIGHT",
  ) => void;
}

export const GanttWaveTrackRow: React.FC<GanttWaveTrackRowProps> = memo(({
  wave,
  metric,
  eff,
  isLocked,
  isRowLocked,
  isSelected,
  isExpanded,
  leadTimeBufferDays,
  waveBudgetShare,
  ticks,
  todayPct,
  masterStartPct,
  showConnectors,
  getPct,
  onRowRef,
  onWaveSelectionClick,
  onStartDrag,
}) => {
  const isDragging = eff.isDragging;
  const effectiveLocked = isLocked || isRowLocked;

  const orderDate = eff.orderDate;
  const arrivalDate = eff.arrivalDate;
  const qcBufferDays = resolveQcBufferDays(
    leadTimeBufferDays,
    wave.qc_buffer_days,
  );
  const qcReadyDate =
    wave.qc_ready_date &&
    !eff.isDragging &&
    arrivalDate === wave.target_arrival_date
      ? wave.qc_ready_date
      : qcBufferDays > 0
        ? addWorkingDaysIso(arrivalDate, qcBufferDays)
        : arrivalDate;
  const prodNeedDate = wave.production_need_date || qcReadyDate;
  const prodDurationDays = Math.max(1, Number(wave.process_duration_days || 3));
  const prodEndDate =
    wave.process_end_date || addDays(prodNeedDate, prodDurationDays);

  const procDurationDays = Math.max(
    1,
    workingDaysBetweenIso(orderDate, arrivalDate),
  );
  const maxItemLt = Math.max(1, Number(wave.max_lead_time_days || 4));

  const procStartPct = getPct(orderDate);
  const procEndPct = getPct(arrivalDate);
  const procWidthPct = Math.max(2.6, procEndPct - procStartPct);

  const qcEndPct = getPct(qcReadyDate);
  const qcBarLeftPct = Math.max(procEndPct, procStartPct + procWidthPct > procEndPct ? procEndPct : procEndPct);
  const qcBarWidthPct =
    qcBufferDays > 0 ? Math.max(1.4, qcEndPct - qcBarLeftPct) : 0;

  const prodStartPct = getPct(prodNeedDate);
  const prodEndPct = getPct(prodEndDate);
  const prodWidthPct = Math.max(2.6, prodEndPct - prodStartPct);

  const corridorLeft = Math.min(qcEndPct, prodStartPct);
  const corridorWidth = Math.max(0.5, Math.abs(prodStartPct - qcEndPct));
  const isStarving = qcEndPct > prodStartPct + 0.1;
  const slackDeltaDays = workingDaysBetweenIso(qcReadyDate, prodNeedDate);
  const minFloorStagingDays = Math.max(0, leadTimeBufferDays - qcBufferDays);
  const severity = metric?.severity || "OPTIMAL";

  return (
    <div
      ref={(el) => onRowRef(wave.wave_number, el)}
      className={isExpanded ? undefined : "cv-row"}
    >
      {/* Primary Two-Tier Wave Summary Track (h-[96px]) */}
      <div
        onClick={(e) => onWaveSelectionClick(e, wave.wave_number)}
        className={`relative h-[96px] min-h-[96px] px-4 flex flex-col justify-center overflow-hidden transition-colors ${
          isDragging
            ? "bg-amber-50/70 dark:bg-amber-950/35"
            : isSelected
              ? "bg-stone-100 dark:bg-stone-800/80 ring-1 ring-inset ring-stone-400/70 dark:ring-stone-600"
              : isRowLocked
                ? "bg-stone-100/60 dark:bg-stone-850/50"
                : isExpanded
                  ? "bg-stone-50/90 dark:bg-stone-850/70"
                  : !isLocked && severity === "CRITICAL"
                    ? "bg-rose-50/30 dark:bg-rose-950/20 hover:bg-rose-50/50 dark:hover:bg-rose-950/30"
                    : "hover:bg-stone-50/60 dark:hover:bg-stone-850/40"
        }`}
      >
        {/* Background Calendar Grid Lines */}
        {ticks.map((t, idx) => (
          <div
            key={`tick-grid-${idx}`}
            style={{ left: `${t.pct}%` }}
            className={`absolute top-0 bottom-0 w-px pointer-events-none ${
              t.isWeekend
                ? "bg-amber-100/60 dark:bg-amber-950/30"
                : "bg-stone-100 dark:bg-stone-800/80"
            }`}
          />
        ))}

        {/* Subtle Horizontal Mid-Line separating Top Track (Procurement) & Bottom Track (BOP Plan) */}
        <div className="absolute left-0 right-0 top-1/2 h-px bg-stone-200/40 dark:bg-stone-800/50 pointer-events-none" />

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

        {/* MIDDLE ZONE: Handover Gap / Conflict Corridor Shading */}
        <div
          style={{
            left: `${corridorLeft}%`,
            width: `${corridorWidth}%`,
          }}
          className={`absolute top-2 bottom-2 rounded-md pointer-events-none ${
            isLocked
              ? "bg-stone-200/40 dark:bg-stone-800/40"
              : severity === "CRITICAL"
                ? "bg-rose-500/15 dark:bg-rose-500/25 border-x-2 border-rose-500"
                : severity === "WARNING"
                  ? "bg-amber-400/15 dark:bg-amber-400/25 border-x border-dashed border-amber-500"
                  : "bg-emerald-500/10 dark:bg-emerald-500/20 border-x border-dashed border-emerald-500/60"
          }`}
        />

        {/* Stepped Orthogonal Dependency Connector (GRN/QC Ready -> Floor Readiness Gap -> Prod Lot & BOP Need) */}
        {showConnectors && (
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none z-10 overflow-hidden"
            preserveAspectRatio="none"
          >
            {/* Vertical drop from GRN/QC Ready right edge to middle corridor */}
            <line
              x1={`${qcEndPct}%`}
              y1="23px"
              x2={`${qcEndPct}%`}
              y2="48px"
              stroke={
                isLocked
                  ? "#78716c"
                  : isStarving
                    ? "#e11d48"
                    : slackDeltaDays < minFloorStagingDays
                      ? "#d97706"
                      : "#059669"
              }
              strokeWidth="1.75"
              strokeDasharray={isStarving ? "3,2" : "none"}
            />
            {/* Horizontal span across the Post-QC Floor Staging Gap */}
            <line
              x1={`${qcEndPct}%`}
              y1="48px"
              x2={`${prodStartPct}%`}
              y2="48px"
              stroke={
                isLocked
                  ? "#78716c"
                  : isStarving
                    ? "#e11d48"
                    : slackDeltaDays < minFloorStagingDays
                      ? "#d97706"
                      : "#059669"
              }
              strokeWidth="1.75"
              strokeDasharray={isStarving ? "3,2" : "none"}
            />
            {/* Vertical drop from middle corridor into Bottom Track Prod Lot / BOP Floor Need */}
            <line
              x1={`${prodStartPct}%`}
              y1="48px"
              x2={`${prodStartPct}%`}
              y2="73px"
              stroke={
                isLocked
                  ? "#78716c"
                  : isStarving
                    ? "#e11d48"
                    : "#44403c"
              }
              strokeWidth="1.75"
              strokeDasharray={isStarving ? "3,2" : "none"}
            />
            {/* Origin Node on Materials QC-Ready */}
            <circle
              cx={`${qcEndPct}%`}
              cy="23px"
              r="3"
              fill={
                isLocked
                  ? "#78716c"
                  : isStarving
                    ? "#e11d48"
                    : slackDeltaDays < minFloorStagingDays
                      ? "#d97706"
                      : "#059669"
              }
            />
            {/* Destination Node on Floor Need */}
            <circle
              cx={`${prodStartPct}%`}
              cy="73px"
              r="3.2"
              fill={
                isLocked
                  ? "#78716c"
                  : isStarving
                    ? "#e11d48"
                    : "#44403c"
              }
            />
          </svg>
        )}

        {/* Floor Readiness Gap Badge (Centered in Middle Zone between QC Ready & Prod Floor Need) */}
        {showConnectors && !isLocked && (
          <div
            style={{
              left: `${(qcEndPct + prodStartPct) / 2}%`,
              top: "48px",
            }}
            className={`absolute -translate-y-1/2 -translate-x-1/2 z-20 px-1.5 py-0.5 rounded text-[8.5px] font-mono font-semibold tabular-nums pointer-events-none border shadow-2xs whitespace-nowrap ${
              isStarving
                ? "bg-rose-600 text-white border-rose-700"
                : slackDeltaDays < minFloorStagingDays
                  ? "bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700"
                  : "bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700"
            }`}
          >
            {slackDeltaDays < 0
              ? `${slackDeltaDays}d Late`
              : slackDeltaDays === 0
                ? "JIT"
                : `+${slackDeltaDays}d Ready`}
          </div>
        )}

        {/* Live Floating Coordinate HUD during Drag/Resize */}
        {isDragging && (
          <div
            style={{
              left: `${Math.max(6, Math.min(92, (procStartPct + qcEndPct) / 2))}%`,
              top: "2px",
            }}
            className="absolute -translate-x-1/2 z-30 px-2 py-0.5 rounded bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 text-[9px] font-mono font-bold tabular-nums shadow-md pointer-events-none whitespace-nowrap"
          >
            W{wave.wave_number}: {formatShortDate(orderDate)} → {formatShortDate(arrivalDate)}
          </div>
        )}

        {/* TRACK 1 (TOP): PROCUREMENT DURATION BLOCK (h-[28px], top: 9px) */}
        <div
          data-gantt-interactive-bar="true"
          style={{
            left: `${procStartPct}%`,
            width: `${procWidthPct}%`,
            top: "9px",
          }}
          onMouseDown={(e) =>
            !effectiveLocked && onStartDrag(e, wave.wave_number, "MOVE")
          }
          className={`group absolute h-7 rounded-md flex items-center justify-between px-2.5 text-[10px] font-mono tabular-nums text-white shadow-xs select-none z-10 ${
            isLocked
              ? "bg-stone-500 dark:bg-stone-600 cursor-default"
              : isRowLocked
                ? "bg-stone-600 dark:bg-stone-700 ring-1 ring-amber-400/80 cursor-not-allowed"
                : severity === "CRITICAL"
                  ? "bg-rose-600 ring-2 ring-rose-400 cursor-grab active:cursor-grabbing"
                  : severity === "WARNING"
                    ? "bg-amber-600 ring-1 ring-amber-300 cursor-grab active:cursor-grabbing"
                    : "bg-emerald-600 cursor-grab active:cursor-grabbing"
          } ${isSelected ? "ring-2 ring-stone-900 dark:ring-stone-100" : ""}`}
          title={
            effectiveLocked
              ? `Wave ${wave.wave_number} Locked: Order ${orderDate} → ETA ${arrivalDate} (${procDurationDays}d)`
              : `Wave ${wave.wave_number}: Order ${orderDate} → ETA ${arrivalDate} (LT ${maxItemLt}d · ${waveBudgetShare}% budget) — Drag to shift or resize edges`
          }
        >
          {/* Left Resize Handle (Adjusts Order Release Date & Duration) */}
          {!effectiveLocked && (
            <div
              onMouseDown={(e) =>
                onStartDrag(e, wave.wave_number, "RESIZE_LEFT")
              }
              className="absolute left-0 top-0 bottom-0 w-3 cursor-ew-resize hover:bg-black/25 rounded-l-md flex items-center justify-center"
              title="Drag left edge to adjust PO release date"
            >
              <span className="w-0.5 h-3 bg-white/80 rounded-full" />
            </div>
          )}

          <div className="flex items-center gap-1.5 truncate px-1">
            {isRowLocked ? (
              <Lock className="w-3 h-3 text-amber-300 shrink-0" />
            ) : !isLocked ? (
              <Move className="w-3 h-3 text-white/80 shrink-0" />
            ) : null}
            <span className="truncate font-semibold">
              W{wave.wave_number} · {wave.station_focus || wave.material_summary || `Wave ${wave.wave_number}`}
            </span>
          </div>

          <span className="font-mono font-medium shrink-0 ml-1 text-[9.5px] opacity-90">
            {formatShortDate(orderDate)} → {formatShortDate(arrivalDate)}
          </span>

          {/* Right Resize Handle (Adjusts Vendor ETA Date, Duration & Floor Gap) */}
          {!effectiveLocked && (
            <div
              onMouseDown={(e) =>
                onStartDrag(e, wave.wave_number, "RESIZE_RIGHT")
              }
              className="absolute right-0 top-0 bottom-0 w-3 cursor-ew-resize hover:bg-black/25 rounded-r-md flex items-center justify-center"
              title="Drag right edge to adjust vendor delivery ETA"
            >
              <span className="w-0.5 h-3 bg-white/80 rounded-full" />
            </div>
          )}
        </div>

        {/* STAGE 3 (TOP CONTINUATION): GRN & INCOMING QC BUFFER BLOCK (h-[28px], top: 9px) */}
        {qcBufferDays > 0 && qcBarWidthPct > 0 && (
          <div
            style={{
              left: `${qcBarLeftPct}%`,
              width: `${qcBarWidthPct}%`,
              top: "9px",
            }}
            className={`absolute h-7 rounded-r-md border border-dashed flex items-center justify-center px-1 text-[9px] font-mono font-bold tabular-nums pointer-events-none select-none z-10 overflow-hidden ${
              isLocked
                ? "bg-stone-300/35 dark:bg-stone-700/35 border-stone-400 dark:border-stone-600 text-stone-700 dark:text-stone-300"
                : isStarving
                  ? "bg-rose-500/20 dark:bg-rose-500/25 border-rose-500 text-rose-900 dark:text-rose-200"
                  : "bg-amber-500/20 dark:bg-amber-400/20 border-amber-600/80 dark:border-amber-400/70 text-amber-900 dark:text-amber-200"
            }`}
            title={`GRN & QC Buffer: ${arrivalDate} → ${qcReadyDate} (${qcBufferDays}d)`}
          >
            {qcBarWidthPct >= 2.8 ? `QC ${qcBufferDays}d` : ""}
          </div>
        )}

        {/* TRACK 2 (BOTTOM): PRODUCTION PLAN & BOP FLOOR NEED BLOCK (h-[28px], bottom: 9px) */}
        <div
          style={{
            left: `${prodStartPct}%`,
            width: `${prodWidthPct}%`,
            bottom: "9px",
          }}
          className={`absolute h-7 rounded-md text-white flex items-center justify-between px-2.5 text-[10px] font-mono tabular-nums shadow-xs z-10 ${
            isLocked
              ? "bg-stone-400 dark:bg-stone-700"
              : "bg-stone-800 dark:bg-stone-700 hover:bg-stone-700 dark:hover:bg-stone-600"
          }`}
          title={`Production Plan Floor Need: ${wave.bop_process_summary} (${prodNeedDate} → ${prodEndDate}, ${prodDurationDays}d)`}
        >
          <span className="truncate font-semibold">
            {wave.bop_process_summary || wave.wot_lot_range || "Production Need"}
          </span>
          <span className="opacity-90 shrink-0 ml-1 text-[9.5px]">
            {formatShortDate(prodNeedDate)} → {formatShortDate(prodEndDate)}
          </span>
        </div>
      </div>

      {/* Expandable Material BOM Sub-Tracks in Right Pane (h-10 each) */}
      {isExpanded && (wave.items || []).length > 0 && (
        <div className="divide-y divide-stone-100 dark:divide-stone-800/70 bg-stone-50/70 dark:bg-stone-900/50 border-t border-stone-200/70 dark:border-stone-800">
          {(wave.items || []).map((it, idx) => {
            const itemLt = Math.max(1, Number(it.lead_time_days || 4));
            const itemOrderDate =
              it.target_order_date &&
              !eff.isDragging &&
              arrivalDate === wave.target_arrival_date
                ? it.target_order_date
                : addWorkingDaysIso(arrivalDate, -itemLt);
            const itemQcReadyDate =
              it.qc_ready_date &&
              !eff.isDragging &&
              arrivalDate === wave.target_arrival_date
                ? it.qc_ready_date
                : qcReadyDate;
            const itemNeedDate = it.station_need_date || prodNeedDate;

            const itemStartPct = getPct(itemOrderDate);
            const itemEndPct = getPct(arrivalDate);
            const itemWidthPct = Math.max(2.2, itemEndPct - itemStartPct);
            const itemQcPct = getPct(itemQcReadyDate);
            const itemNeedPct = getPct(itemNeedDate);

            const isCriticalDriver =
              itemLt >= Number(wave.max_lead_time_days || 4);
            const itemSlack = workingDaysBetweenIso(
              itemQcReadyDate,
              itemNeedDate,
            );

            return (
              <div
                key={it.id || `${wave.wave_number}-sub-${idx}`}
                className="relative h-10 min-h-[40px] px-4 flex items-center overflow-hidden hover:bg-stone-100/60 dark:hover:bg-stone-800/40 transition-colors"
              >
                {ticks.map((t, tIdx) => (
                  <div
                    key={`sub-tick-${tIdx}`}
                    style={{ left: `${t.pct}%` }}
                    className="absolute top-0 bottom-0 w-px bg-stone-200/50 dark:bg-stone-800/60 pointer-events-none"
                  />
                ))}

                {showConnectors && (
                  <div
                    style={{
                      left: `${Math.min(itemQcPct, itemNeedPct)}%`,
                      width: `${Math.max(
                        0.5,
                        Math.abs(itemNeedPct - itemQcPct),
                      )}%`,
                    }}
                    className={`absolute h-0.5 top-1/2 -translate-y-1/2 pointer-events-none ${
                      itemSlack < 0 ? "bg-rose-500" : "bg-emerald-500/60"
                    }`}
                  />
                )}

                <div
                  style={{
                    left: `${itemStartPct}%`,
                    width: `${itemWidthPct}%`,
                  }}
                  className={`absolute h-5 rounded-l flex items-center justify-between px-2 text-[9px] font-mono tabular-nums text-white shadow-2xs ${
                    isLocked
                      ? "bg-stone-400 dark:bg-stone-600"
                      : itemSlack < 0
                        ? "bg-rose-500"
                        : isCriticalDriver
                          ? "bg-amber-600 dark:bg-amber-700"
                          : "bg-emerald-500/90 dark:bg-emerald-600/90"
                  }`}
                  title={`${it.item_code}: Release ${itemOrderDate} → ETA ${arrivalDate} → QC Ready ${itemQcReadyDate} (Vendor LT: ${itemLt}wd, Post-QC Staging: ${itemSlack >= 0 ? `+${itemSlack}wd` : `${itemSlack}wd`})`}
                >
                  <span className="truncate">
                    {it.item_code} ({formatShortDate(itemOrderDate)} →{" "}
                    {formatShortDate(arrivalDate)})
                  </span>
                  <span className="font-bold shrink-0 ml-1">{itemLt}d</span>
                </div>

                {qcBufferDays > 0 && itemQcPct > itemEndPct && (
                  <div
                    style={{
                      left: `${itemEndPct}%`,
                      width: `${Math.max(1, itemQcPct - itemEndPct)}%`,
                    }}
                    className="absolute h-5 rounded-r border border-dashed border-amber-600/70 bg-amber-500/20 pointer-events-none"
                  />
                )}

                <div
                  style={{ left: `${itemNeedPct}%` }}
                  className="absolute top-2 bottom-2 w-1 -translate-x-1/2 rounded-xs bg-stone-800 dark:bg-stone-200 z-10"
                  title={`Prod & BOP Floor Need Date: ${itemNeedDate}`}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
