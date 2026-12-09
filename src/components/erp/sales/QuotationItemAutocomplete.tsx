import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Package, Search } from "lucide-react";
import { cn, formatIDR } from "@/utils/format";

export interface QuotationCatalogItem {
  id: string;
  item_code: string;
  name: string;
  uom?: string;
  dimension?: string | null;
  spec?: string | null;
  type?: string | null;
  category?: string | null;
  selling_price?: number;
  unit_price?: number;
  price?: number;
  material_cost?: number;
  available_qty?: number;
  free_stock?: number;
}

interface QuotationItemAutocompleteProps {
  value: string;
  selectedItemId?: string;
  catalogItems: QuotationCatalogItem[];
  alreadySelectedIds: Set<string>;
  isLoadingCatalog?: boolean;
  onChangeCode: (value: string) => void;
  onSelectItem: (item: QuotationCatalogItem) => void;
  onOpenSearchModal: () => void;
}

interface DropdownRect {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: "bottom" | "top";
}

export const QuotationItemAutocomplete = React.memo<QuotationItemAutocompleteProps>(
  ({
    value,
    selectedItemId,
    catalogItems,
    alreadySelectedIds,
    isLoadingCatalog = false,
    onChangeCode,
    onSelectItem,
    onOpenSearchModal,
  }) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const [isOpen, setIsOpen] = useState(false);
    const [highlightedIndex, setHighlightedIndex] = useState(0);
    const [dropdownRect, setDropdownRect] = useState<DropdownRect | null>(null);

    const query = value.trim().toLowerCase();

    const filteredMatches = useMemo(() => {
      if (!query) return catalogItems;
      return catalogItems.filter((c) => {
        const code = String(c.item_code || "").toLowerCase();
        const name = String(c.name || "").toLowerCase();
        const dim = String(c.dimension || "").toLowerCase();
        const spec = String(c.spec || "").toLowerCase();
        return (
          code.includes(query) ||
          name.includes(query) ||
          dim.includes(query) ||
          spec.includes(query)
        );
      });
    }, [catalogItems, query]);

    const updatePosition = useCallback(() => {
      const el = inputRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const viewportH = window.innerHeight;
      const viewportW = window.innerWidth;
      const desiredWidth = Math.min(Math.max(rect.width, 360), viewportW - 24);
      const left = Math.max(12, Math.min(rect.left, viewportW - desiredWidth - 12));

      const spaceBelow = viewportH - rect.bottom - 16;
      const spaceAbove = rect.top - 16;

      if (spaceBelow >= 230 || spaceBelow >= spaceAbove) {
        setDropdownRect({
          top: rect.bottom + 6,
          left,
          width: desiredWidth,
          maxHeight: Math.max(160, Math.min(300, spaceBelow)),
          placement: "bottom",
        });
      } else {
        setDropdownRect({
          top: Math.max(12, rect.top - Math.min(300, spaceAbove) - 6),
          left,
          width: desiredWidth,
          maxHeight: Math.max(160, Math.min(300, spaceAbove)),
          placement: "top",
        });
      }
    }, []);

    useEffect(() => {
      if (!isOpen) return;
      updatePosition();

      let repositionRaf = 0;
      const handleReposition = () => {
        if (repositionRaf) return;
        repositionRaf = requestAnimationFrame(() => {
          repositionRaf = 0;
          updatePosition();
        });
      };
      const handleOutsideMouseDown = (e: MouseEvent) => {
        const target = e.target as Node;
        if (
          inputRef.current?.contains(target) ||
          listRef.current?.contains(target)
        ) {
          return;
        }
        setIsOpen(false);
      };

      window.addEventListener("resize", handleReposition);
      window.addEventListener("scroll", handleReposition, {
        capture: true,
        passive: true,
      });
      document.addEventListener("mousedown", handleOutsideMouseDown);

      return () => {
        if (repositionRaf) cancelAnimationFrame(repositionRaf);
        window.removeEventListener("resize", handleReposition);
        window.removeEventListener("scroll", handleReposition, true);
        document.removeEventListener("mousedown", handleOutsideMouseDown);
      };
    }, [isOpen, updatePosition]);

    useEffect(() => {
      setHighlightedIndex(0);
    }, [query, isOpen]);

    useEffect(() => {
      if (!isOpen || !listRef.current) return;
      const activeEl = listRef.current.querySelector(
        `[data-option-idx="${highlightedIndex}"]`,
      ) as HTMLElement | null;
      if (activeEl) {
        activeEl.scrollIntoView({ block: "nearest" });
      }
    }, [highlightedIndex, isOpen]);

    const handleCommitSelection = useCallback(
      (cat: QuotationCatalogItem) => {
        onSelectItem(cat);
        setIsOpen(false);
      },
      [onSelectItem],
    );

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          return;
        }
        setHighlightedIndex((prev) =>
          filteredMatches.length > 0 ? (prev + 1) % filteredMatches.length : 0,
        );
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          return;
        }
        setHighlightedIndex((prev) =>
          filteredMatches.length > 0
            ? (prev - 1 + filteredMatches.length) % filteredMatches.length
            : 0,
        );
      } else if (e.key === "Enter") {
        if (isOpen && filteredMatches.length > 0) {
          e.preventDefault();
          const chosen = filteredMatches[highlightedIndex] || filteredMatches[0];
          if (chosen) handleCommitSelection(chosen);
        }
      } else if (e.key === "Escape") {
        if (isOpen) {
          e.preventDefault();
          e.stopPropagation();
          setIsOpen(false);
        }
      } else if (e.key === "Tab") {
        setIsOpen(false);
      }
    };

    const isUnregistered = Boolean(value.trim()) && !selectedItemId;

    return (
      <div className="relative w-full">
        <div className="relative flex items-center">
          <input
            ref={inputRef}
            required
            type="text"
            autoComplete="off"
            value={value}
            onFocus={() => setIsOpen(true)}
            onClick={() => setIsOpen(true)}
            onChange={(e) => {
              onChangeCode(e.target.value);
              if (!isOpen) setIsOpen(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Select or type FG SKU..."
            aria-expanded={isOpen}
            aria-autocomplete="list"
            role="combobox"
            className={cn(
              "w-full pl-3 pr-14 py-2 bg-white dark:bg-stone-900 border rounded-xl text-xs font-mono font-bold uppercase outline-none transition-all placeholder:text-stone-400 dark:placeholder:text-stone-500 placeholder:normal-case placeholder:font-sans placeholder:font-medium",
              selectedItemId
                ? "border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100 focus:border-stone-900 dark:focus:border-stone-400"
                : isUnregistered
                  ? "border-amber-400 dark:border-amber-600 text-amber-900 dark:text-amber-200 bg-amber-50/40 dark:bg-amber-950/30 focus:border-amber-600"
                  : "border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100 focus:border-stone-900 dark:focus:border-stone-400",
            )}
          />

          <div className="absolute right-1.5 flex items-center gap-0.5">
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => {
                e.preventDefault();
                setIsOpen((prev) => !prev);
                inputRef.current?.focus();
              }}
              className="p-1 rounded-md text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
              title="Show Finished Goods suggestions"
              aria-label="Toggle item suggestions"
            >
              <ChevronDown
                className={cn(
                  "w-3.5 h-3.5 transition-transform duration-150",
                  isOpen && "rotate-180",
                )}
              />
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={() => {
                setIsOpen(false);
                onOpenSearchModal();
              }}
              className="p-1 rounded-md text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
              title="Browse Finished Goods Registry (SSOT)"
              aria-label="Browse Finished Goods catalog"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {isOpen &&
          dropdownRect &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              ref={listRef}
              style={{
                position: "fixed",
                top: dropdownRect.top,
                left: dropdownRect.left,
                width: dropdownRect.width,
                zIndex: 9999,
              }}
              className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl shadow-2xl overflow-hidden flex flex-col"
            >
              {/* Header Bar */}
              <div className="px-3 py-2 bg-stone-50 dark:bg-stone-850 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2 text-[10px]">
                <span className="font-bold text-stone-600 dark:text-stone-300 font-mono tabular-nums">
                  {isLoadingCatalog
                    ? "Loading catalog..."
                    : `${filteredMatches.length} of ${catalogItems.length} Finished Goods`}
                </span>
                <span className="text-stone-400 dark:text-stone-500 hidden sm:inline">
                  ↑↓ navigate · Enter select
                </span>
              </div>

              {/* Scrollable Results */}
              <div
                style={{ maxHeight: dropdownRect.maxHeight }}
                className="overflow-y-auto divide-y divide-stone-100 dark:divide-stone-800 p-1.5 custom-scrollbar"
              >
                {isLoadingCatalog && catalogItems.length === 0 ? (
                  <div className="py-6 text-center text-xs text-stone-500 dark:text-stone-400">
                    Loading Finished Goods master...
                  </div>
                ) : filteredMatches.length === 0 ? (
                  <div className="p-4 text-center space-y-2">
                    <Package className="w-6 h-6 text-stone-300 dark:text-stone-600 mx-auto" />
                    <div className="text-xs font-bold text-stone-700 dark:text-stone-200">
                      {query
                        ? `No Finished Good matching "${value.trim()}"`
                        : "No registered Finished Goods found"}
                    </div>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-relaxed">
                      Register Finished Good SKUs (FG) via{" "}
                      <strong className="text-stone-700 dark:text-stone-200">
                        Warehouse &gt; Inventory Balances
                      </strong>
                      .
                    </p>
                  </div>
                ) : (
                  filteredMatches.map((cat, mIdx) => {
                    const isSelected = selectedItemId === cat.id;
                    const isHighlighted = mIdx === highlightedIndex;
                    const isUsedElsewhere =
                      !isSelected && alreadySelectedIds.has(cat.id);
                    const stockVal = Number(
                      cat.available_qty ?? cat.free_stock ?? 0,
                    );
                    const refPrice = Number(
                      cat.selling_price || cat.unit_price || cat.price || 0,
                    );

                    return (
                      <button
                        key={cat.id}
                        type="button"
                        data-option-idx={mIdx}
                        onMouseEnter={() => setHighlightedIndex(mIdx)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleCommitSelection(cat);
                        }}
                        className={cn(
                          "w-full text-left px-2.5 py-2 rounded-lg cursor-pointer flex items-start justify-between gap-2 text-xs transition-colors",
                          isHighlighted
                            ? "bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-white"
                            : isSelected
                              ? "bg-stone-50 dark:bg-stone-800/60 text-stone-900 dark:text-white"
                              : "text-stone-800 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800/50",
                        )}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-[11px] text-stone-900 dark:text-stone-100 uppercase">
                              {cat.item_code}
                            </span>
                            {isUsedElsewhere && (
                              <span className="text-[10px] font-medium text-amber-700 dark:text-amber-400">
                                · Already added
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-semibold text-stone-700 dark:text-stone-300 truncate">
                            {cat.name}
                          </div>
                          <div className="text-[10.5px] text-stone-500 dark:text-stone-400 font-mono tabular-nums flex items-center gap-1.5 flex-wrap">
                            {cat.dimension && (
                              <>
                                <span>{cat.dimension}</span>
                                <span aria-hidden="true">·</span>
                              </>
                            )}
                            <span>{cat.uom || "Unit"}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              Stock:{" "}
                              <strong
                                className={
                                  stockVal > 0
                                    ? "text-emerald-700 dark:text-emerald-400"
                                    : "text-stone-400 dark:text-stone-500"
                                }
                              >
                                {stockVal.toLocaleString("en-US")}
                              </strong>
                            </span>
                            {refPrice > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-stone-700 dark:text-stone-300 font-semibold">
                                  {formatIDR(refPrice)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {isSelected && (
                          <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              {/* Footer Action to open Full Registry Search Modal */}
              <div className="px-2.5 py-2 bg-stone-50 dark:bg-stone-850 border-t border-stone-200 dark:border-stone-800 flex items-center justify-between">
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setIsOpen(false);
                    onOpenSearchModal();
                  }}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-stone-700 dark:text-stone-300 hover:text-stone-950 dark:hover:text-white cursor-pointer"
                >
                  <Search className="w-3 h-3" />
                  <span>Open Full Finished Goods Search...</span>
                </button>
                <span className="text-[10px] font-mono text-stone-400 dark:text-stone-500">
                  FG SSOT
                </span>
              </div>
            </div>,
            document.body,
          )}
      </div>
    );
  },
);

QuotationItemAutocomplete.displayName = "QuotationItemAutocomplete";
