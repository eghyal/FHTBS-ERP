import React from "react";
import { cn } from "@/utils/format";
import {
  getTargetPageCount,
  parsePageRangeSpec,
  resolveEffectivePageTargetMode,
  type PageTargetMode,
} from "@/utils/stampPlacementUtils";
import type { StampPlacementItem } from "@/utils/stampConverter";

export interface PageTargetControlProps {
  placement: StampPlacementItem;
  currentPage: number;
  totalPages: number;
  disabled?: boolean;
  onChange: (patch: Partial<StampPlacementItem>) => void;
}

const MODE_OPTIONS: Array<{ id: PageTargetMode; label: string }> = [
  { id: "SINGLE", label: "Active" },
  { id: "ALL", label: "All" },
  { id: "RANGE", label: "Range" },
  { id: "ODD", label: "Odd" },
  { id: "EVEN", label: "Even" },
];

export const PageTargetControl: React.FC<PageTargetControlProps> = ({
  placement,
  currentPage,
  totalPages,
  disabled = false,
  onChange,
}) => {
  const mode = resolveEffectivePageTargetMode(placement);
  const rangeValidation =
    mode === "RANGE"
      ? parsePageRangeSpec(placement.pageRangeSpec, totalPages)
      : { valid: true, pages: [] };
  const affectedCount = getTargetPageCount(placement, totalPages);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
          Page Target
        </span>
        <span className="text-[10px] font-mono text-stone-500 tabular-nums">
          {affectedCount}/{Math.max(1, totalPages)} pg
        </span>
      </div>

      <div className="grid grid-cols-5 gap-1">
        {MODE_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            disabled={disabled}
            onClick={() =>
              onChange({
                pageTargetMode: opt.id,
                applyToAll: opt.id === "ALL",
                pageNumber: opt.id === "SINGLE" ? currentPage : placement.pageNumber,
                pageRangeSpec:
                  opt.id === "RANGE" && !placement.pageRangeSpec
                    ? String(currentPage)
                    : placement.pageRangeSpec,
              })
            }
            className={cn(
              "py-1 rounded-md border text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50",
              mode === opt.id
                ? "bg-stone-900 text-white border-stone-900"
                : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {mode === "RANGE" && (
        <div className="space-y-1">
          <input
            type="text"
            disabled={disabled}
            value={placement.pageRangeSpec || ""}
            onChange={(e) => onChange({ pageRangeSpec: e.target.value })}
            placeholder="e.g. 1,3-5"
            className={cn(
              "w-full px-2 py-1 text-[11px] font-mono border rounded-lg focus:outline-none",
              rangeValidation.valid
                ? "border-stone-200 focus:border-stone-600"
                : "border-rose-300 bg-rose-50/50 focus:border-rose-500",
            )}
          />
          {!rangeValidation.valid && rangeValidation.error && (
            <p className="text-[10px] text-rose-600 font-medium">{rangeValidation.error}</p>
          )}
        </div>
      )}
    </div>
  );
};

export interface AlignmentGridProps {
  placement: StampPlacementItem;
  disabled?: boolean;
  onAlign: (xPct: number, yPct: number) => void;
}

const ANCHORS: Array<{
  key: string;
  label: string;
  ax: 0 | 0.5 | 1;
  ay: 0 | 0.5 | 1;
}> = [
  { key: "tl", label: "Top Left", ax: 0, ay: 0 },
  { key: "tc", label: "Top Center", ax: 0.5, ay: 0 },
  { key: "tr", label: "Top Right", ax: 1, ay: 0 },
  { key: "ml", label: "Middle Left", ax: 0, ay: 0.5 },
  { key: "mc", label: "Center", ax: 0.5, ay: 0.5 },
  { key: "mr", label: "Middle Right", ax: 1, ay: 0.5 },
  { key: "bl", label: "Bottom Left", ax: 0, ay: 1 },
  { key: "bc", label: "Bottom Center", ax: 0.5, ay: 1 },
  { key: "br", label: "Bottom Right", ax: 1, ay: 1 },
];

export const AlignmentQuickGrid: React.FC<AlignmentGridProps> = ({
  placement,
  disabled = false,
  onAlign,
}) => {
  const margin = 0.05;
  const snapTo = (ax: 0 | 0.5 | 1, ay: 0 | 0.5 | 1) => {
    const xPct =
      ax === 0
        ? margin
        : ax === 0.5
          ? Math.max(0, 0.5 - placement.widthPct / 2)
          : Math.max(0, 1 - margin - placement.widthPct);
    const yPct =
      ay === 0
        ? margin
        : ay === 0.5
          ? Math.max(0, 0.5 - placement.heightPct / 2)
          : Math.max(0, 1 - margin - placement.heightPct);
    onAlign(xPct, yPct);
  };

  return (
    <div className="space-y-1.5">
      <div className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
        9-Point Page Snap
      </div>
      <div className="grid grid-cols-3 gap-1 w-24">
        {ANCHORS.map((a) => (
          <button
            key={a.key}
            type="button"
            disabled={disabled || placement.locked}
            onClick={() => snapTo(a.ax, a.ay)}
            title={a.label}
            className="h-6 rounded border border-stone-200 bg-white hover:bg-stone-900 hover:border-stone-900 hover:text-white flex items-center justify-center cursor-pointer disabled:opacity-40 transition-colors"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-current" />
          </button>
        ))}
      </div>
    </div>
  );
};
