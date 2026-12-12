import React from "react";
import type { HoveredSlotInfo } from "./types";

export const WarehouseWebglUnavailable: React.FC<{ isDark: boolean }> = React.memo(
  ({ isDark }) => (
    <div
      className={
        isDark
          ? "w-full h-full flex flex-col items-center justify-center bg-[#0d1016] text-stone-200 p-8 text-center"
          : "w-full h-full flex flex-col items-center justify-center bg-[#f5f4ef] text-stone-700 p-8 text-center"
      }
    >
      <div className="max-w-sm space-y-1.5">
        <h3 className="text-sm font-bold">3D Viewport Unavailable</h3>
        <p className="text-xs text-stone-500">
          WebGL rendering could not be initialized on this device. Use the grid
          panel to manage rack layouts and stock.
        </p>
      </div>
    </div>
  ),
);

WarehouseWebglUnavailable.displayName = "WarehouseWebglUnavailable";

export const WarehouseContextLostOverlay: React.FC = React.memo(() => (
  <div className="absolute inset-0 z-20 flex items-center justify-center bg-stone-50/90 text-stone-800">
    <div className="px-4 py-3 bg-white border border-stone-200 rounded-lg shadow-sm text-xs font-medium">
      Restoring 3D graphics context...
    </div>
  </div>
));

WarehouseContextLostOverlay.displayName = "WarehouseContextLostOverlay";

export const WarehouseHoverTooltip: React.FC<{
  hoveredSlot: HoveredSlotInfo;
  isDark: boolean;
  viewportWidth: number;
}> = React.memo(({ hoveredSlot, isDark, viewportWidth }) => (
  <div
    className={
      isDark
        ? "pointer-events-none absolute z-10 px-2.5 py-1.5 bg-[#141922]/95 border border-[#2a3444] rounded-lg shadow-lg text-[11px] text-stone-100 whitespace-nowrap"
        : "pointer-events-none absolute z-10 px-2.5 py-1.5 bg-white/95 border border-stone-200 rounded-lg shadow-sm text-[11px] text-stone-800 whitespace-nowrap"
    }
    style={{
      left: Math.min(hoveredSlot.screenX + 14, Math.max(12, viewportWidth - 210)),
      top: Math.max(12, hoveredSlot.screenY - 38),
    }}
  >
    <div className="flex items-center gap-2 font-mono font-semibold">
      <span>{hoveredSlot.locationCode}</span>
      {hoveredSlot.level !== null && (
        <span className="text-amber-500">L{hoveredSlot.level}</span>
      )}
    </div>
    <div className="text-[10.5px] text-stone-400 flex items-center gap-1.5 mt-0.5">
      <span>{hoveredSlot.status}</span>
      <span aria-hidden="true">·</span>
      <span className="font-mono tabular-nums">
        {hoveredSlot.hint
          ? hoveredSlot.hint
          : hoveredSlot.totalQty > 0
            ? `${hoveredSlot.totalQty} qty (${hoveredSlot.itemCount} SKU)`
            : "Empty Slot"}
      </span>
    </div>
  </div>
));

WarehouseHoverTooltip.displayName = "WarehouseHoverTooltip";
