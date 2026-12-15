import React, { useState, useMemo } from "react";
import { Check, CheckSquare, Square, ChevronDown, ChevronUp, Layers, AlertCircle } from "lucide-react";
import { cn } from "@/utils/format";
import {
  getTargetPageCount,
  parsePageRangeSpec,
  resolveEffectivePageTargetMode,
  resolveEffectiveSelectedPages,
  type PageTargetMode,
  type TargetChecklistState,
} from "@/utils/stampPlacementUtils";
import type { StampPlacementItem } from "@/utils/stampConverter";

export interface PageTargetControlProps {
  placement: StampPlacementItem;
  currentPage: number;
  totalPages: number;
  disabled?: boolean;
  onChange: (patch: Partial<StampPlacementItem>) => void;
}

export const PageTargetControl: React.FC<PageTargetControlProps> = ({
  placement,
  currentPage,
  totalPages,
  disabled = false,
  onChange,
}) => {
  const maxPage = Math.max(1, Number(totalPages) || 1);
  const safeCurrent = Math.max(1, Math.min(maxPage, Number(currentPage) || 1));
  const [showRangeInput, setShowRangeInput] = useState(
    placement.pageTargetMode === "RANGE" || Boolean(placement.pageRangeSpec),
  );
  const [showPageGrid, setShowPageGrid] = useState(maxPage <= 16);
  const [rangeInput, setRangeInput] = useState(placement.pageRangeSpec || "");

  // Resolve currently active selected page numbers
  const selectedPages = useMemo(() => {
    return resolveEffectiveSelectedPages(placement, maxPage, safeCurrent);
  }, [placement, maxPage, safeCurrent]);

  const mode = resolveEffectivePageTargetMode(placement);
  const isAllSelected = selectedPages.length === maxPage && maxPage > 1;
  const isOddSelected =
    maxPage > 1 &&
    selectedPages.every((p) => p % 2 === 1) &&
    selectedPages.length === Math.ceil(maxPage / 2);
  const isEvenSelected =
    maxPage > 1 &&
    selectedPages.every((p) => p % 2 === 0) &&
    selectedPages.length === Math.floor(maxPage / 2);
  const isCurrentOnly = selectedPages.length === 1 && selectedPages[0] === safeCurrent;

  const updateSelectedPages = (newPages: number[], targetMode: PageTargetMode = "CUSTOM", spec?: string) => {
    const valid = Array.from(
      new Set(newPages.filter((p) => Number.isInteger(p) && p >= 1 && p <= maxPage)),
    ).sort((a, b) => a - b);

    // Guard: Enforce at least 1 page selected
    const safeList = valid.length > 0 ? valid : [safeCurrent];
    const isAll = safeList.length === maxPage;

    onChange({
      pageTargetMode: isAll ? "ALL" : targetMode,
      applyToAll: isAll,
      pageNumber: safeList[0] || safeCurrent,
      selected_pages: safeList,
      pageRangeSpec: spec !== undefined ? spec : placement.pageRangeSpec,
    });
  };

  const togglePage = (pageNum: number) => {
    if (disabled) return;
    const exists = selectedPages.includes(pageNum);
    if (exists) {
      if (selectedPages.length <= 1) {
        // Don't allow 0 pages
        return;
      }
      updateSelectedPages(selectedPages.filter((p) => p !== pageNum), "CUSTOM");
    } else {
      updateSelectedPages([...selectedPages, pageNum], "CUSTOM");
    }
  };

  const handleSelectAll = () => {
    const all = Array.from({ length: maxPage }, (_, i) => i + 1);
    updateSelectedPages(all, "ALL");
  };

  const handleSelectCurrentOnly = () => {
    updateSelectedPages([safeCurrent], "SINGLE");
  };

  const handleSelectOdd = () => {
    const odd = Array.from({ length: maxPage }, (_, i) => i + 1).filter((p) => p % 2 === 1);
    updateSelectedPages(odd, "ODD");
  };

  const handleSelectEven = () => {
    const even = Array.from({ length: maxPage }, (_, i) => i + 1).filter((p) => p % 2 === 0);
    updateSelectedPages(even.length > 0 ? even : [2], "EVEN");
  };

  const handleApplyRangeSpec = (val: string) => {
    setRangeInput(val);
    const parsed = parsePageRangeSpec(val, maxPage);
    if (parsed.valid && parsed.pages.length > 0) {
      updateSelectedPages(parsed.pages, "RANGE", val);
    } else {
      onChange({ pageRangeSpec: val });
    }
  };

  const rangeValidation = parsePageRangeSpec(rangeInput, maxPage);

  return (
    <div className="space-y-2.5 bg-stone-50/70 p-2.5 rounded-xl border border-stone-200">
      {/* Header with Live Counter Badge */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-stone-500" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-stone-700">
            Target Halaman (Checklist)
          </span>
        </div>
        <span
          className={cn(
            "text-[10px] font-mono px-2 py-0.5 rounded-full font-bold tabular-nums border",
            selectedPages.length === maxPage
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : "bg-white text-stone-700 border-stone-200",
          )}
        >
          {selectedPages.length}/{maxPage} halaman
        </span>
      </div>

      {/* Quick Option Checklist Buttons */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={handleSelectAll}
          className={cn(
            "px-2 py-1.5 rounded-lg border text-[11px] font-bold flex items-center justify-between gap-1 transition-colors cursor-pointer disabled:opacity-50",
            isAllSelected
              ? "bg-stone-900 text-white border-stone-900 shadow-2xs"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100",
          )}
        >
          <span>Semua Halaman</span>
          {isAllSelected && <Check className="w-3 h-3 text-white" />}
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={handleSelectCurrentOnly}
          className={cn(
            "px-2 py-1.5 rounded-lg border text-[11px] font-bold flex items-center justify-between gap-1 transition-colors cursor-pointer disabled:opacity-50",
            isCurrentOnly
              ? "bg-stone-900 text-white border-stone-900 shadow-2xs"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100",
          )}
        >
          <span>Halaman Ini (#{safeCurrent})</span>
          {isCurrentOnly && <Check className="w-3 h-3 text-white" />}
        </button>

        <button
          type="button"
          disabled={disabled || maxPage <= 1}
          onClick={handleSelectOdd}
          className={cn(
            "px-2 py-1.5 rounded-lg border text-[11px] font-bold flex items-center justify-between gap-1 transition-colors cursor-pointer disabled:opacity-40",
            isOddSelected
              ? "bg-stone-900 text-white border-stone-900 shadow-2xs"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100",
          )}
        >
          <span>Ganjil (1, 3, 5...)</span>
          {isOddSelected && <Check className="w-3 h-3 text-white" />}
        </button>

        <button
          type="button"
          disabled={disabled || maxPage <= 1}
          onClick={handleSelectEven}
          className={cn(
            "px-2 py-1.5 rounded-lg border text-[11px] font-bold flex items-center justify-between gap-1 transition-colors cursor-pointer disabled:opacity-40",
            isEvenSelected
              ? "bg-stone-900 text-white border-stone-900 shadow-2xs"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100",
          )}
        >
          <span>Genap (2, 4, 6...)</span>
          {isEvenSelected && <Check className="w-3 h-3 text-white" />}
        </button>
      </div>

      {/* Custom Range Expansion Toggle */}
      <div className="pt-1">
        <button
          type="button"
          onClick={() => setShowRangeInput((prev) => !prev)}
          className="text-[10px] font-bold text-stone-600 hover:text-stone-900 flex items-center gap-1 cursor-pointer"
        >
          {showRangeInput ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          <span>Rentang Halaman Kustom (e.g. 2-5, 8)</span>
        </button>

        {showRangeInput && (
          <div className="mt-1.5 space-y-1">
            <input
              type="text"
              disabled={disabled}
              value={rangeInput}
              onChange={(e) => handleApplyRangeSpec(e.target.value)}
              placeholder="Contoh: 1, 3-5, 8"
              className={cn(
                "w-full px-2.5 py-1 text-xs font-mono border rounded-lg focus:outline-none bg-white",
                rangeValidation.valid || !rangeInput.trim()
                  ? "border-stone-200 focus:border-stone-600"
                  : "border-rose-300 bg-rose-50/50 focus:border-rose-500",
              )}
            />
            {!rangeValidation.valid && rangeInput.trim() && rangeValidation.error && (
              <p className="text-[10px] text-rose-600 font-medium flex items-center gap-1">
                <AlertCircle className="w-3 h-3" />
                <span>{rangeValidation.error}</span>
              </p>
            )}
          </div>
        )}
      </div>

      {/* Manual Per-Page Checkbox Grid (1..N) */}
      <div className="pt-2 border-t border-stone-200">
        <div className="flex items-center justify-between mb-1.5">
          <button
            type="button"
            onClick={() => setShowPageGrid((prev) => !prev)}
            className="text-[10px] font-bold text-stone-600 hover:text-stone-900 flex items-center gap-1 cursor-pointer"
          >
            {showPageGrid ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            <span>Pilihan Halaman Individual</span>
          </button>
          <span className="text-[10px] text-stone-400 font-mono">
            {selectedPages.length} terpilih
          </span>
        </div>

        {showPageGrid && (
          <div className="space-y-1.5">
            <div className="max-h-40 overflow-y-auto pr-0.5 custom-scrollbar">
              <div className="grid grid-cols-6 sm:grid-cols-6 gap-1">
                {Array.from({ length: maxPage }, (_, i) => i + 1).map((pg) => {
                  const isChecked = selectedPages.includes(pg);
                  return (
                    <button
                      key={pg}
                      type="button"
                      disabled={disabled}
                      onClick={() => togglePage(pg)}
                      className={cn(
                        "h-6 rounded-md text-[10px] font-mono font-bold flex items-center justify-center transition-all cursor-pointer border",
                        isChecked
                          ? "bg-stone-900 text-white border-stone-900 shadow-2xs"
                          : "bg-white text-stone-600 border-stone-200 hover:border-stone-400 hover:bg-stone-50",
                        pg === safeCurrent && !isChecked && "border-amber-400 bg-amber-50/30",
                      )}
                      title={`Halaman ${pg}${pg === safeCurrent ? " (Halaman Aktif)" : ""}`}
                    >
                      {pg}
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedPages.length <= 1 && (
              <p className="text-[9.5px] text-stone-500 italic">
                * Minimal 1 halaman harus selalu dipilih.
              </p>
            )}
          </div>
        )}
      </div>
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
