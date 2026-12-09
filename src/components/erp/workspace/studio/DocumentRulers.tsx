import React, { useState } from 'react';
import { DocPageSetup } from '../../../../types/workspace';

interface HorizontalRulerProps {
  widthPx: number;
  widthMm: number;
  pageSetup: DocPageSetup;
  activeBlockIndentLeftMm?: number;
  activeBlockFirstLineIndentMm?: number;
  hasActiveBlock?: boolean;
  onChangeMargins: (patch: Partial<DocPageSetup>) => void;
  onChangeBlockIndent?: (patch: { indentLeftMm?: number; firstLineIndentMm?: number }) => void;
  onChangeTabStops?: (stopsMm: number[]) => void;
}

export const InteractiveHorizontalRuler: React.FC<HorizontalRulerProps> = ({
  widthPx,
  widthMm,
  pageSetup,
  activeBlockIndentLeftMm = 0,
  activeBlockFirstLineIndentMm = 0,
  hasActiveBlock = false,
  onChangeMargins,
  onChangeBlockIndent,
  onChangeTabStops,
}) => {
  const [dragTooltip, setDragTooltip] = useState<string | null>(null);
  const pxPerMm = widthPx / Math.max(widthMm, 1);
  const totalCm = Math.floor(widthMm / 10);

  const leftMarginPx = pageSetup.marginLeftMm * pxPerMm;
  const rightMarginPx = pageSetup.marginRightMm * pxPerMm;
  const printableWidthMm = Math.max(30, widthMm - pageSetup.marginLeftMm - pageSetup.marginRightMm);

  const startDrag = (
    e: React.PointerEvent,
    mode: 'LEFT_MARGIN' | 'RIGHT_MARGIN' | 'LEFT_INDENT' | 'FIRST_LINE_INDENT' | 'TAB_STOP',
    tabIndex?: number
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const rulerEl = (e.currentTarget as HTMLElement).closest('[data-h-ruler]') as HTMLElement | null;
    if (!rulerEl) return;
    const rect = rulerEl.getBoundingClientRect();

    const handleMove = (moveEvent: PointerEvent) => {
      const relPx = moveEvent.clientX - rect.left;
      const relMm = Math.round(relPx / pxPerMm);

      if (mode === 'LEFT_MARGIN') {
        const clamped = Math.max(5, Math.min(Math.floor(widthMm / 2) - 10, relMm));
        setDragTooltip(`Left Margin: ${clamped} mm`);
        onChangeMargins({ marginLeftMm: clamped });
      } else if (mode === 'RIGHT_MARGIN') {
        const fromRightMm = Math.round((rect.width - relPx) / pxPerMm);
        const clamped = Math.max(5, Math.min(Math.floor(widthMm / 2) - 10, fromRightMm));
        setDragTooltip(`Right Margin: ${clamped} mm`);
        onChangeMargins({ marginRightMm: clamped });
      } else if (mode === 'LEFT_INDENT' && onChangeBlockIndent) {
        const indentMm = Math.max(0, Math.min(Math.floor(printableWidthMm * 0.6), relMm - pageSetup.marginLeftMm));
        setDragTooltip(`Left Indent: ${indentMm} mm`);
        onChangeBlockIndent({ indentLeftMm: indentMm });
      } else if (mode === 'FIRST_LINE_INDENT' && onChangeBlockIndent) {
        const rawFirst = relMm - pageSetup.marginLeftMm - activeBlockIndentLeftMm;
        const clamped = Math.max(-20, Math.min(40, rawFirst));
        setDragTooltip(`First Line: ${clamped >= 0 ? '+' : ''}${clamped} mm`);
        onChangeBlockIndent({ firstLineIndentMm: clamped });
      } else if (mode === 'TAB_STOP' && typeof tabIndex === 'number' && onChangeTabStops) {
        const stops = [...(pageSetup.tabStopsMm || [])];
        const yOff = Math.abs(moveEvent.clientY - rect.top);
        if (yOff > 38) {
          // Dragged off ruler to remove tab stop
          stops.splice(tabIndex, 1);
          setDragTooltip('Remove Tab Stop');
          onChangeTabStops(stops);
        } else {
          const stopMm = Math.max(5, Math.min(Math.floor(printableWidthMm - 5), relMm - pageSetup.marginLeftMm));
          stops[tabIndex] = stopMm;
          stops.sort((a, b) => a - b);
          setDragTooltip(`Tab Stop: ${stopMm} mm`);
          onChangeTabStops(stops);
        }
      }
    };

    const handleUp = () => {
      setDragTooltip(null);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const handleRulerDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onChangeTabStops) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickMm = Math.round((e.clientX - rect.left) / pxPerMm) - pageSetup.marginLeftMm;
    if (clickMm < 5 || clickMm > printableWidthMm - 5) return;
    const existing = pageSetup.tabStopsMm || [];
    if (existing.some((s) => Math.abs(s - clickMm) < 3)) return;
    const next = [...existing, clickMm].sort((a, b) => a - b);
    onChangeTabStops(next);
  };

  const leftIndentPx = (pageSetup.marginLeftMm + activeBlockIndentLeftMm) * pxPerMm;
  const firstLinePx = (pageSetup.marginLeftMm + activeBlockIndentLeftMm + activeBlockFirstLineIndentMm) * pxPerMm;

  return (
    <div
      data-h-ruler
      onDoubleClick={handleRulerDoubleClick}
      style={{ width: `${widthPx}px` }}
      title="Drag margin edges, indent markers, or double-click ruler to add a Tab Stop"
      className="h-6 bg-white border border-stone-200 rounded-t-md relative select-none overflow-visible text-[9px] text-stone-500 font-mono tabular-nums print:hidden"
    >
      {/* Shaded Margin Zones */}
      <div
        className="absolute inset-y-0 left-0 bg-stone-200/75 border-r border-stone-300 pointer-events-none"
        style={{ width: `${leftMarginPx}px` }}
      />
      <div
        className="absolute inset-y-0 right-0 bg-stone-200/75 border-l border-stone-300 pointer-events-none"
        style={{ width: `${rightMarginPx}px` }}
      />

      {/* Centimeter & Half-cm Ticks */}
      {Array.from({ length: totalCm + 1 }).map((_, cm) => {
        const left = cm * 10 * pxPerMm;
        if (left > widthPx - 2) return null;
        return (
          <React.Fragment key={cm}>
            <div className="absolute bottom-0 w-px h-2.5 bg-stone-400 pointer-events-none" style={{ left }}>
              {cm > 0 && cm < totalCm && (
                <span className="absolute -top-3 -translate-x-1/2 text-[8px] font-semibold text-stone-500">
                  {cm}
                </span>
              )}
            </div>
            {cm < totalCm && (
              <div
                className="absolute bottom-0 w-px h-1.5 bg-stone-300 pointer-events-none"
                style={{ left: left + 5 * pxPerMm }}
              />
            )}
          </React.Fragment>
        );
      })}

      {/* Tab Stops */}
      {(pageSetup.tabStopsMm || []).map((stopMm, idx) => {
        const x = (pageSetup.marginLeftMm + stopMm) * pxPerMm;
        if (x <= leftMarginPx + 2 || x >= widthPx - rightMarginPx - 2) return null;
        return (
          <div
            key={`tab-${idx}-${stopMm}`}
            onPointerDown={(e) => startDrag(e, 'TAB_STOP', idx)}
            style={{ left: `${x}px` }}
            title={`Tab Stop at ${stopMm}mm (drag to move, drag down off ruler to remove)`}
            className="absolute bottom-0.5 -translate-x-1/2 w-2.5 h-3 cursor-ew-resize flex items-end justify-center group z-20"
          >
            <span className="text-[10px] leading-none font-bold text-stone-700 group-hover:text-amber-700">
              ∟
            </span>
          </div>
        );
      })}

      {/* Draggable Left Margin Handle */}
      <div
        onPointerDown={(e) => startDrag(e, 'LEFT_MARGIN')}
        style={{ left: `${leftMarginPx}px` }}
        title={`Left Margin: ${pageSetup.marginLeftMm}mm (drag to resize)`}
        className="absolute inset-y-0 -translate-x-1/2 w-2.5 cursor-col-resize hover:bg-amber-500/30 z-30 flex items-center justify-center"
      >
        <div className="w-0.5 h-full bg-stone-500/80" />
      </div>

      {/* Draggable Right Margin Handle */}
      <div
        onPointerDown={(e) => startDrag(e, 'RIGHT_MARGIN')}
        style={{ left: `${widthPx - rightMarginPx}px` }}
        title={`Right Margin: ${pageSetup.marginRightMm}mm (drag to resize)`}
        className="absolute inset-y-0 -translate-x-1/2 w-2.5 cursor-col-resize hover:bg-amber-500/30 z-30 flex items-center justify-center"
      >
        <div className="w-0.5 h-full bg-stone-500/80" />
      </div>

      {/* Active Block Indent Markers (First-Line Top Triangle & Left-Indent Bottom Triangle) */}
      {hasActiveBlock && onChangeBlockIndent && (
        <>
          <div
            onPointerDown={(e) => startDrag(e, 'FIRST_LINE_INDENT')}
            style={{ left: `${firstLinePx}px` }}
            title={`First-Line Indent: ${activeBlockFirstLineIndentMm}mm`}
            className="absolute top-0 -translate-x-1/2 w-3 h-2.5 cursor-ew-resize z-40 flex items-start justify-center"
          >
            <div className="w-0 h-0 border-l-[4px] border-r-[4px] border-t-[6px] border-l-transparent border-r-transparent border-t-stone-800 hover:border-t-amber-600" />
          </div>
          <div
            onPointerDown={(e) => startDrag(e, 'LEFT_INDENT')}
            style={{ left: `${leftIndentPx}px` }}
            title={`Left Paragraph Indent: ${activeBlockIndentLeftMm}mm`}
            className="absolute bottom-0 -translate-x-1/2 w-3 h-2.5 cursor-ew-resize z-40 flex items-end justify-center"
          >
            <div className="w-0 h-0 border-l-[4px] border-r-[4px] border-b-[6px] border-l-transparent border-r-transparent border-b-stone-800 hover:border-b-amber-600" />
          </div>
        </>
      )}

      {/* Live Drag Readout Pill */}
      {dragTooltip && (
        <div className="absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 bg-stone-900 text-white text-[10px] font-mono font-semibold rounded shadow-md whitespace-nowrap z-50 pointer-events-none">
          {dragTooltip}
        </div>
      )}
    </div>
  );
};

interface VerticalRulerProps {
  heightPx: number;
  heightMm: number;
  pageSetup: DocPageSetup;
  onChangeMargins: (patch: Partial<DocPageSetup>) => void;
}

export const InteractiveVerticalRuler: React.FC<VerticalRulerProps> = ({
  heightPx,
  heightMm,
  pageSetup,
  onChangeMargins,
}) => {
  const [dragTooltip, setDragTooltip] = useState<string | null>(null);
  const pxPerMm = heightPx / Math.max(heightMm, 1);
  const totalCm = Math.floor(heightMm / 10);

  const topMarginPx = pageSetup.marginTopMm * pxPerMm;
  const bottomMarginPx = pageSetup.marginBottomMm * pxPerMm;

  const startDrag = (e: React.PointerEvent, mode: 'TOP_MARGIN' | 'BOTTOM_MARGIN') => {
    e.preventDefault();
    e.stopPropagation();
    const rulerEl = (e.currentTarget as HTMLElement).closest('[data-v-ruler]') as HTMLElement | null;
    if (!rulerEl) return;
    const rect = rulerEl.getBoundingClientRect();

    const handleMove = (moveEvent: PointerEvent) => {
      const relPx = moveEvent.clientY - rect.top;
      if (mode === 'TOP_MARGIN') {
        const clamped = Math.max(5, Math.min(Math.floor(heightMm / 2) - 15, Math.round(relPx / pxPerMm)));
        setDragTooltip(`Top: ${clamped}mm`);
        onChangeMargins({ marginTopMm: clamped });
      } else {
        const fromBottomMm = Math.round((rect.height - relPx) / pxPerMm);
        const clamped = Math.max(5, Math.min(Math.floor(heightMm / 2) - 15, fromBottomMm));
        setDragTooltip(`Bottom: ${clamped}mm`);
        onChangeMargins({ marginBottomMm: clamped });
      }
    };

    const handleUp = () => {
      setDragTooltip(null);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  return (
    <div
      data-v-ruler
      style={{ height: `${heightPx}px` }}
      title="Drag top or bottom margin handles to adjust vertical margins"
      className="w-5 shrink-0 bg-white border border-stone-200 rounded-l-md relative select-none overflow-visible text-[8px] text-stone-500 font-mono tabular-nums print:hidden"
    >
      <div
        className="absolute inset-x-0 top-0 bg-stone-200/75 border-b border-stone-300 pointer-events-none"
        style={{ height: `${topMarginPx}px` }}
      />
      <div
        className="absolute inset-x-0 bottom-0 bg-stone-200/75 border-t border-stone-300 pointer-events-none"
        style={{ height: `${bottomMarginPx}px` }}
      />

      {Array.from({ length: totalCm + 1 }).map((_, cm) => {
        const top = cm * 10 * pxPerMm;
        if (top > heightPx - 4) return null;
        return (
          <div key={cm} className="absolute right-0 h-px w-2 bg-stone-400 pointer-events-none" style={{ top }}>
            {cm > 0 && cm < totalCm && (
              <span className="absolute -left-3.5 -translate-y-1/2 text-[7px] font-semibold text-stone-500">
                {cm}
              </span>
            )}
          </div>
        );
      })}

      {/* Draggable Top Margin Handle */}
      <div
        onPointerDown={(e) => startDrag(e, 'TOP_MARGIN')}
        style={{ top: `${topMarginPx}px` }}
        title={`Top Margin: ${pageSetup.marginTopMm}mm`}
        className="absolute inset-x-0 -translate-y-1/2 h-2.5 cursor-row-resize hover:bg-amber-500/30 z-30 flex items-center justify-center"
      >
        <div className="h-0.5 w-full bg-stone-500/80" />
      </div>

      {/* Draggable Bottom Margin Handle */}
      <div
        onPointerDown={(e) => startDrag(e, 'BOTTOM_MARGIN')}
        style={{ top: `${heightPx - bottomMarginPx}px` }}
        title={`Bottom Margin: ${pageSetup.marginBottomMm}mm`}
        className="absolute inset-x-0 -translate-y-1/2 h-2.5 cursor-row-resize hover:bg-amber-500/30 z-30 flex items-center justify-center"
      >
        <div className="h-0.5 w-full bg-stone-500/80" />
      </div>

      {dragTooltip && (
        <div className="absolute left-6 top-1/2 -translate-y-1/2 px-2 py-0.5 bg-stone-900 text-white text-[10px] font-mono font-semibold rounded shadow-md whitespace-nowrap z-50 pointer-events-none">
          {dragTooltip}
        </div>
      )}
    </div>
  );
};
