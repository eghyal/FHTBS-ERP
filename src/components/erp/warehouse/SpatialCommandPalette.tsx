import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Boxes,
  Compass,
  DoorOpen,
  Flame,
  Layers,
  MapPin,
  Navigation,
  Package,
  Search,
  X,
} from "lucide-react";
import { cn } from "@/utils/format";
import {
  coordKey,
  type BinStatusMetric,
  type LocationTreeNode,
  type MasterItemOption,
  type WarehouseLayoutCell,
} from "./types";

export interface PaletteTargetItem {
  id: string;
  kind: "rack" | "bin" | "zone" | "sku" | "action";
  title: string;
  subtitle: string;
  badge: string;
  cell?: WarehouseLayoutCell;
  level?: number | null;
  locationId?: string | null;
  locationCode?: string;
  locationName?: string;
  actionId?: "heatmap" | "reset" | "navigate";
}

interface SpatialCommandPaletteProps {
  open: boolean;
  isDark: boolean;
  onClose: () => void;
  cells: WarehouseLayoutCell[];
  tree: LocationTreeNode[];
  binMetrics: Record<string, BinStatusMetric>;
  masterItems: MasterItemOption[];
  onSelectTarget: (target: PaletteTargetItem) => void;
}

function indexNodes(nodes: LocationTreeNode[]): Map<string, LocationTreeNode> {
  const map = new Map<string, LocationTreeNode>();
  const walk = (list: LocationTreeNode[]) => {
    for (const n of list) {
      map.set(n.id, n);
      if (n.children?.length) walk(n.children);
    }
  };
  walk(nodes);
  return map;
}

export const SpatialCommandPalette: React.FC<SpatialCommandPaletteProps> = ({
  open,
  isDark,
  onClose,
  cells,
  tree,
  binMetrics,
  masterItems,
  onSelectTarget,
}) => {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const indexList = useMemo<PaletteTargetItem[]>(() => {
    const items: PaletteTargetItem[] = [];
    const locMap = indexNodes(tree);

    // Quick Spatial Actions
    items.push(
      {
        id: "act-heatmap",
        kind: "action",
        title: "Toggle Occupancy Heatmap",
        subtitle: "Switch between Architectural & Utilization colors",
        badge: "Action",
        actionId: "heatmap",
      },
      {
        id: "act-reset",
        kind: "action",
        title: "Reset 3D Camera Compass",
        subtitle: "Restore architectural 3/4 isometric framing",
        badge: "View",
        actionId: "reset",
      },
      {
        id: "act-navigate",
        kind: "action",
        title: "Navigate from Warehouse Gate...",
        subtitle: "Guide from entrance gate along floor to target item or rack tier",
        badge: "Navigate",
        actionId: "navigate",
      },
    );

    // Racks, Bins & Zones
    for (const cell of cells) {
      if (
        cell.cell_type === "aisle" ||
        cell.cell_type === "pathway" ||
        cell.cell_type === "empty"
      ) {
        continue;
      }

      if (cell.cell_type === "rack") {
        const rackLabel = cell.label || `R-${cell.col_x + 1}`;
        const rackMetric = cell.location_id ? binMetrics[cell.location_id] : undefined;
        items.push({
          id: `rack-${coordKey(cell.col_x, cell.row_y)}`,
          kind: "rack",
          title: rackLabel,
          subtitle: `Rack · ${cell.rack_levels} levels · ${
            rackMetric?.total_qty ? `${rackMetric.total_qty} qty` : "Inspect bay"
          }`,
          badge: "Rack",
          cell,
          level: null,
          locationId: cell.location_id,
          locationCode: rackLabel,
          locationName: rackMetric?.name || rackLabel,
        });

        const rackNode = cell.location_id ? locMap.get(cell.location_id) : undefined;
        const childBins = (rackNode?.children || []).filter(
          (c) => c.location_type === "bin",
        );
        for (let lv = 1; lv <= (cell.rack_levels || 4); lv++) {
          const bin =
            childBins.find((b) => b.code.toUpperCase().endsWith(`-L${lv}`)) ||
            childBins[lv - 1];
          const metric = bin ? binMetrics[bin.id] : undefined;
          const binCode = bin?.code || `${rackLabel}-L${lv}`;
          items.push({
            id: `bin-${coordKey(cell.col_x, cell.row_y)}-L${lv}`,
            kind: "bin",
            title: binCode,
            subtitle: metric?.top_item_code
              ? `${metric.top_item_code} · ${metric.total_qty} qty (${metric.status})`
              : `${rackLabel} Level ${lv} · ${metric?.status || "Empty"}`,
            badge: `L${lv}`,
            cell,
            level: lv,
            locationId: bin?.id || cell.location_id,
            locationCode: binCode,
            locationName: bin?.name || `${rackLabel} Level ${lv}`,
          });
        }
      } else {
        const zCode = cell.label || cell.cell_type.toUpperCase();
        const metric = cell.location_id ? binMetrics[cell.location_id] : undefined;
        items.push({
          id: `zone-${coordKey(cell.col_x, cell.row_y)}`,
          kind: "zone",
          title: zCode,
          subtitle: `${cell.cell_type.toUpperCase()} Zone · ${
            metric?.total_qty ? `${metric.total_qty} qty` : "Floor zone"
          }`,
          badge: cell.cell_type.toUpperCase(),
          cell,
          level: null,
          locationId: cell.location_id,
          locationCode: zCode,
          locationName: metric?.name || zCode,
        });
      }
    }

    // Active Stock SKUs mapped back to cells if placed
    const cellByLocId = new Map<string, { cell: WarehouseLayoutCell; level: number | null }>();
    for (const cell of cells) {
      if (cell.location_id) {
        cellByLocId.set(cell.location_id, { cell, level: null });
        const rackNode = locMap.get(cell.location_id);
        for (const ch of rackNode?.children || []) {
          const matchLv = ch.code.match(/-L(\d+)$/i);
          cellByLocId.set(ch.id, {
            cell,
            level: matchLv ? Number(matchLv[1]) : null,
          });
        }
      }
    }

    const seenSkuIds = new Set<string>();
    for (const metric of Object.values(binMetrics)) {
      if (!metric.top_item_code) continue;
      const locCell = cellByLocId.get(metric.location_id);
      if (!locCell) continue;
      seenSkuIds.add(metric.top_item_code);
      items.push({
        id: `sku-placed-${metric.location_id}-${metric.top_item_code}`,
        kind: "sku",
        title: `${metric.top_item_code} — ${metric.top_item_name || "Stock"}`,
        subtitle: `Stored at ${metric.code} · ${metric.total_qty} qty (${metric.status})`,
        badge: "SKU",
        cell: locCell.cell,
        level: locCell.level,
        locationId: metric.location_id,
        locationCode: metric.code,
        locationName: metric.name,
      });
    }

    for (const mi of masterItems.slice(0, 80)) {
      if (seenSkuIds.has(mi.item_code)) continue;
      items.push({
        id: `sku-cat-${mi.id}`,
        kind: "sku",
        title: `${mi.item_code} — ${mi.name}`,
        subtitle: `${mi.type} · ${mi.uom} (Catalog Item)`,
        badge: "Catalog",
      });
    }

    return items;
  }, [binMetrics, cells, masterItems, tree]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return indexList.slice(0, 18);
    return indexList
      .filter(
        (it) =>
          it.title.toLowerCase().includes(q) ||
          it.subtitle.toLowerCase().includes(q) ||
          it.badge.toLowerCase().includes(q),
      )
      .slice(0, 24);
  }, [indexList, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) =>
        filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0,
      );
    } else if (e.key === "Enter" && filtered[activeIndex]) {
      e.preventDefault();
      onSelectTarget(filtered[activeIndex]);
      onClose();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/45"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          "w-full max-w-lg rounded-2xl border overflow-hidden shadow-2xl",
          isDark
            ? "bg-[#141922] border-[#283244] text-stone-100"
            : "bg-white border-stone-200 text-stone-900",
        )}
        onKeyDown={handleKeyDown}
      >
        <div
          className={cn(
            "px-3.5 py-2.5 border-b flex items-center gap-2.5",
            isDark ? "border-[#242e3d]" : "border-stone-200",
          )}
        >
          <Search className="w-4 h-4 text-amber-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to rack (R-B04), bin (L2), zone, SKU, or action..."
            className="flex-1 bg-transparent text-xs font-medium focus:outline-none placeholder:text-stone-400"
          />
          <button
            type="button"
            onClick={onClose}
            className="text-stone-400 hover:text-stone-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-stone-200/15">
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-xs text-stone-400">
              No matching racks, bins, zones, or SKUs.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    onSelectTarget(item);
                    onClose();
                  }}
                  className={cn(
                    "w-full px-3.5 py-2 text-left flex items-center justify-between gap-3 cursor-pointer transition-colors",
                    selected
                      ? isDark
                        ? "bg-[#1f2837]"
                        : "bg-amber-50/80"
                      : isDark
                        ? "hover:bg-[#1a2230]"
                        : "hover:bg-stone-50",
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.kind === "action" ? (
                      item.actionId === "heatmap" ? (
                        <Flame className="w-3.5 h-3.5 text-amber-500 shrink-0" strokeWidth={1.75} />
                      ) : item.actionId === "navigate" ? (
                        <Navigation className="w-3.5 h-3.5 text-cyan-500 shrink-0" strokeWidth={1.75} />
                      ) : (
                        <Compass className="w-3.5 h-3.5 text-amber-500 shrink-0" strokeWidth={1.75} />
                      )
                    ) : item.kind === "bin" ? (
                      <Layers className="w-3.5 h-3.5 text-amber-500 shrink-0" strokeWidth={1.75} />
                    ) : item.kind === "rack" ? (
                      <Boxes className="w-3.5 h-3.5 text-amber-500 shrink-0" strokeWidth={1.75} />
                    ) : item.kind === "zone" ? (
                      item.cell?.cell_type === "gate" ? (
                        <DoorOpen className="w-3.5 h-3.5 text-cyan-500 shrink-0" strokeWidth={1.75} />
                      ) : (
                        <MapPin className="w-3.5 h-3.5 text-sky-500 shrink-0" strokeWidth={1.75} />
                      )
                    ) : (
                      <Package className="w-3.5 h-3.5 text-emerald-500 shrink-0" strokeWidth={1.75} />
                    )}

                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">
                        {item.title}
                      </div>
                      <div className="text-[10.5px] text-stone-400 truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>

                  <span
                    className={cn(
                      "px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 border",
                      isDark
                        ? "bg-[#1a212e] border-[#2d384b] text-stone-300"
                        : "bg-stone-100 border-stone-200 text-stone-600",
                    )}
                  >
                    {item.badge}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div
          className={cn(
            "px-3.5 py-1.5 border-t text-[10px] font-mono text-stone-400 flex items-center justify-between",
            isDark ? "border-[#242e3d]" : "border-stone-200",
          )}
        >
          <span>↑↓ Navigate · Enter to Focus & Isolate</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
};
