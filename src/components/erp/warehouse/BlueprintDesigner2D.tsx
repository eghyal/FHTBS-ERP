import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Eraser,
  LayoutGrid,
  MapPin,
  MousePointer,
  RotateCcw,
  RotateCw,
  Save,
  Wand2,
} from "lucide-react";
import { cn } from "@/utils/format";
import { Button } from "@/components/ui/Button";
import type {
  BinStatusMetric,
  LayoutCellType,
  RackOrientation,
  WarehouseLayoutCell,
  WarehouseLayoutData,
} from "./types";
import {
  CUSTOM_ZONE_COLOR_PRESETS,
  coordKey,
  hexWithAlpha,
  normalizeHexColor,
} from "./types";

const RackShelfIcon: React.FC<{ className?: string; strokeWidth?: number }> = ({
  className,
  strokeWidth = 1.75,
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M5 3v18" />
    <path d="M19 3v18" />
    <path d="M5 7h14" />
    <path d="M5 12.5h14" />
    <path d="M5 18h14" />
    <path d="M12 7v11" />
  </svg>
);

type SimpleBrush = "select" | "rack" | "zone" | "empty";
type ZoneBrushType = "gate" | "pathway" | "incoming" | "serviceable" | "custom";

interface BlueprintDesigner2DProps {
  layout: WarehouseLayoutData;
  cells: WarehouseLayoutCell[];
  binMetrics: Record<string, BinStatusMetric>;
  dirty: boolean;
  canUndo: boolean;
  saving: boolean;
  canEdit: boolean;
  selectedCellKey: string | null;
  onSelectCellKey: (key: string | null) => void;
  onDraftChange: (
    nextLayout: WarehouseLayoutData,
    nextCells: WarehouseLayoutCell[],
    recordHistory?: boolean,
  ) => void;
  onUndo: () => void;
  onResetDraft: () => void;
  onSaveBlueprint: () => Promise<boolean>;
  onInspectSavedCell: (cell: WarehouseLayoutCell) => void;
}

const ZONE_OPTIONS: Array<{
  id: ZoneBrushType;
  label: string;
  hint: string;
  swatchClass?: string;
}> = [
  {
    id: "gate",
    label: "Gate",
    hint: "Warehouse entrance / door (Navigate origin)",
    swatchClass: "bg-cyan-600 border-cyan-700",
  },
  {
    id: "pathway",
    label: "Pathway",
    hint: "Green pedestrian & forklift walkway",
    swatchClass: "bg-emerald-500 border-emerald-600",
  },
  {
    id: "incoming",
    label: "Incoming",
    hint: "Red receiving & inbound bay",
    swatchClass: "bg-red-500 border-red-600",
  },
  {
    id: "serviceable",
    label: "Serviceable",
    hint: "Blue cleared & ready-for-use stock",
    swatchClass: "bg-blue-500 border-blue-600",
  },
  {
    id: "custom",
    label: "Custom",
    hint: "User-defined zone name and color",
  },
];

function rowLabel(rowY: number): string {
  return String.fromCharCode(65 + (rowY % 26));
}

function nextGateLabel(cellMap: Map<string, WarehouseLayoutCell>): string {
  const used = new Set<string>();
  for (const c of cellMap.values()) {
    if (c.cell_type === "gate" && c.label) {
      used.add(c.label.trim().toUpperCase());
    }
  }
  for (let i = 0; i < 26; i++) {
    const candidate = `GATE-${String.fromCharCode(65 + i)}`;
    if (!used.has(candidate)) return candidate;
  }
  return `GATE-${used.size + 1}`;
}

function defaultCellLabel(
  colX: number,
  rowY: number,
  cellType: LayoutCellType,
  customName?: string,
  cellMap?: Map<string, WarehouseLayoutCell>,
): string | null {
  const colStr = String(colX + 1).padStart(2, "0");
  const rStr = rowLabel(rowY);
  switch (cellType) {
    case "rack":
      return `R-${rStr}${colStr}`;
    case "gate":
      return cellMap ? nextGateLabel(cellMap) : "GATE-A";
    case "pathway":
    case "aisle":
      return "PATHWAY";
    case "incoming":
      return "INCOMING";
    case "serviceable":
      return "SERVICEABLE";
    case "custom":
      return (customName || "CUSTOM").trim().slice(0, 32) || "CUSTOM";
    case "quarantine":
      return `QC-${rStr}${colStr}`;
    case "wip":
      return `WIP-${rStr}${colStr}`;
    case "staging":
      return `STG-${rStr}${colStr}`;
    default:
      return null;
  }
}

function defaultCellColor(
  cellType: LayoutCellType,
  customColor?: string,
): string | null {
  switch (cellType) {
    case "gate":
      return "#0891B2";
    case "pathway":
    case "aisle":
      return "#16A34A";
    case "incoming":
      return "#DC2626";
    case "serviceable":
      return "#2563EB";
    case "custom":
      return normalizeHexColor(customColor, "#D97706");
    default:
      return null;
  }
}

function buildStarterTemplate(
  cols: number,
  rows: number,
  defaultLevels: number,
  preset: "standard" | "clear",
): WarehouseLayoutCell[] {
  if (preset === "clear") return [];
  const next: WarehouseLayoutCell[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (r === 0 && c <= 1) {
        next.push({
          col_x: c,
          row_y: r,
          cell_type: "incoming",
          label: defaultCellLabel(c, r, "incoming"),
          zone_color: "#DC2626",
          rack_levels: 1,
          orientation: "NS",
          location_id: null,
        });
        continue;
      }
      if (r === rows - 1 && c === 1) {
        next.push({
          col_x: c,
          row_y: r,
          cell_type: "gate",
          label: "GATE-A",
          zone_color: "#0891B2",
          rack_levels: 1,
          orientation: "NS",
          location_id: null,
        });
        continue;
      }
      if (r === rows - 1 && c >= cols - 2) {
        next.push({
          col_x: c,
          row_y: r,
          cell_type: "serviceable",
          label: defaultCellLabel(c, r, "serviceable"),
          zone_color: "#2563EB",
          rack_levels: 1,
          orientation: "NS",
          location_id: null,
        });
        continue;
      }

      const isPathway =
        r === 1 ||
        r === rows - 1 ||
        c === 0 ||
        c === cols - 1 ||
        c % 3 === 0 ||
        r === Math.floor(rows / 2);

      if (isPathway) {
        next.push({
          col_x: c,
          row_y: r,
          cell_type: "pathway",
          label: "PATHWAY",
          zone_color: "#16A34A",
          rack_levels: 1,
          orientation: "NS",
          location_id: null,
        });
      } else if (r >= 2 && r <= rows - 2 && c >= 1 && c <= cols - 2) {
        next.push({
          col_x: c,
          row_y: r,
          cell_type: "rack",
          label: defaultCellLabel(c, r, "rack"),
          rack_levels: defaultLevels,
          orientation: "EW",
          location_id: null,
        });
      }
    }
  }
  return next;
}

export const BlueprintDesigner2D: React.FC<BlueprintDesigner2DProps> = ({
  layout,
  cells,
  binMetrics,
  dirty,
  canUndo,
  saving,
  canEdit,
  selectedCellKey,
  onSelectCellKey,
  onDraftChange,
  onUndo,
  onResetDraft,
  onSaveBlueprint,
  onInspectSavedCell,
}) => {
  const [brush, setBrush] = useState<SimpleBrush>("rack");
  const [zoneType, setZoneType] = useState<ZoneBrushType>("pathway");
  const [customZoneName, setCustomZoneName] = useState<string>("PACKING");
  const [customZoneColor, setCustomZoneColor] = useState<string>("#D97706");
  const [isPainting, setIsPainting] = useState(false);
  const [rectStart, setRectStart] = useState<{ col: number; row: number } | null>(
    null,
  );
  const [rectEnd, setRectEnd] = useState<{ col: number; row: number } | null>(
    null,
  );
  const paintedInStrokeRef = useRef<Set<string>>(new Set());
  const rightErasingRef = useRef<boolean>(false);

  const gridCols = Math.max(4, Math.min(24, layout.grid_cols || 12));
  const gridRows = Math.max(4, Math.min(24, layout.grid_rows || 8));
  const defaultLevels = Math.max(
    1,
    Math.min(6, layout.default_rack_levels || 4),
  );

  const cellMap = useMemo(() => {
    const m = new Map<string, WarehouseLayoutCell>();
    for (const c of cells) {
      m.set(coordKey(c.col_x, c.row_y), c);
    }
    return m;
  }, [cells]);

  const applyRectFill = useCallback(
    (
      start: { col: number; row: number },
      end: { col: number; row: number },
    ) => {
      if (!canEdit || brush === "select") return;
      const minC = Math.min(start.col, end.col);
      const maxC = Math.max(start.col, end.col);
      const minR = Math.min(start.row, end.row);
      const maxR = Math.max(start.row, end.row);

      const targetType: LayoutCellType = brush === "zone" ? zoneType : brush;
      const nextMap = new Map(cellMap);

      for (let r = minR; r <= maxR; r++) {
        for (let c = minC; c <= maxC; c++) {
          const key = coordKey(c, r);
          const existing = nextMap.get(key);
          if (targetType === "empty") {
            nextMap.delete(key);
          } else {
            const keepLocation =
              existing && existing.cell_type === targetType
                ? existing.location_id
                : null;
            const label =
              targetType === "custom"
                ? defaultCellLabel(c, r, targetType, customZoneName)
                : existing && existing.cell_type === targetType && existing.label
                  ? existing.label
                  : defaultCellLabel(c, r, targetType, customZoneName, nextMap);

            nextMap.set(key, {
              col_x: c,
              row_y: r,
              cell_type: targetType,
              label,
              zone_color: defaultCellColor(targetType, customZoneColor),
              rack_levels:
                targetType === "rack"
                  ? existing?.cell_type === "rack"
                    ? existing.rack_levels
                    : defaultLevels
                  : 1,
              orientation:
                existing?.cell_type === "rack" ? existing.orientation : "EW",
              location_id: keepLocation,
            });
          }
        }
      }

      onDraftChange(layout, Array.from(nextMap.values()), true);
      onSelectCellKey(coordKey(end.col, end.row));
    },
    [
      brush,
      canEdit,
      cellMap,
      customZoneColor,
      customZoneName,
      defaultLevels,
      layout,
      onDraftChange,
      onSelectCellKey,
      zoneType,
    ],
  );

  useEffect(() => {
    const stop = () => {
      if (rectStart && rectEnd) {
        applyRectFill(rectStart, rectEnd);
      }
      setRectStart(null);
      setRectEnd(null);
      setIsPainting(false);
      rightErasingRef.current = false;
      paintedInStrokeRef.current.clear();
    };
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, [applyRectFill, rectEnd, rectStart]);

  const selectedCell = useMemo(() => {
    if (!selectedCellKey) return null;
    return cellMap.get(selectedCellKey) || null;
  }, [cellMap, selectedCellKey]);

  const activeLevels =
    selectedCell?.cell_type === "rack"
      ? Math.max(1, Math.min(6, selectedCell.rack_levels || defaultLevels))
      : defaultLevels;

  const paintCell = useCallback(
    (colX: number, rowY: number, isStart: boolean, forceErase = false) => {
      const key = coordKey(colX, rowY);
      onSelectCellKey(key);

      if ((!forceErase && brush === "select") || !canEdit) {
        return;
      }

      if (paintedInStrokeRef.current.has(key)) return;
      paintedInStrokeRef.current.add(key);

      const targetType: LayoutCellType = forceErase
        ? "empty"
        : brush === "zone"
          ? zoneType
          : brush === "select"
            ? "empty"
            : brush;

      const nextMap = new Map(cellMap);
      const existing = nextMap.get(key);

      if (targetType === "empty") {
        if (!existing) return;
        nextMap.delete(key);
      } else {
        const keepLocation =
          existing && existing.cell_type === targetType
            ? existing.location_id
            : null;
        const label =
          targetType === "custom"
            ? defaultCellLabel(colX, rowY, targetType, customZoneName)
            : existing && existing.cell_type === targetType && existing.label
              ? existing.label
              : defaultCellLabel(colX, rowY, targetType, customZoneName, nextMap);

        nextMap.set(key, {
          col_x: colX,
          row_y: rowY,
          cell_type: targetType,
          label,
          zone_color: defaultCellColor(targetType, customZoneColor),
          rack_levels:
            targetType === "rack"
              ? existing?.cell_type === "rack"
                ? existing.rack_levels
                : defaultLevels
              : 1,
          orientation:
            existing?.cell_type === "rack" ? existing.orientation : "EW",
          location_id: keepLocation,
        });
      }

      onDraftChange(layout, Array.from(nextMap.values()), isStart);
    },
    [
      brush,
      canEdit,
      cellMap,
      customZoneColor,
      customZoneName,
      defaultLevels,
      layout,
      onDraftChange,
      onSelectCellKey,
      zoneType,
    ],
  );

  const handleResizeGrid = (nextCols: number, nextRows: number) => {
    if (!canEdit) return;
    const cols = Math.max(4, Math.min(24, nextCols));
    const rows = Math.max(4, Math.min(24, nextRows));
    const filtered = cells.filter((c) => c.col_x < cols && c.row_y < rows);
    onDraftChange(
      { ...layout, grid_cols: cols, grid_rows: rows },
      filtered,
      true,
    );
  };

  const handleSetLevels = (lvl: number) => {
    if (!canEdit) return;
    const clamped = Math.max(1, Math.min(6, lvl));
    const nextLayout = { ...layout, default_rack_levels: clamped };

    if (selectedCell && selectedCell.cell_type === "rack") {
      const nextCells = cells.map((c) =>
        coordKey(c.col_x, c.row_y) === coordKey(selectedCell.col_x, selectedCell.row_y)
          ? { ...c, rack_levels: clamped }
          : c,
      );
      onDraftChange(nextLayout, nextCells, true);
    } else {
      onDraftChange(nextLayout, cells, true);
    }
  };

  const handleApplyLevelsAllRacks = (lvl: number) => {
    if (!canEdit) return;
    const clamped = Math.max(1, Math.min(6, lvl));
    const nextLayout = { ...layout, default_rack_levels: clamped };
    const nextCells = cells.map((c) =>
      c.cell_type === "rack" ? { ...c, rack_levels: clamped } : c,
    );
    onDraftChange(nextLayout, nextCells, true);
  };

  const handleToggleOrientation = () => {
    if (!canEdit || !selectedCell || selectedCell.cell_type !== "rack") return;
    const nextOrient: RackOrientation =
      selectedCell.orientation === "EW" ? "NS" : "EW";
    const nextCells = cells.map((c) =>
      coordKey(c.col_x, c.row_y) === coordKey(selectedCell.col_x, selectedCell.row_y)
        ? { ...c, orientation: nextOrient }
        : c,
    );
    onDraftChange(layout, nextCells, true);
  };

  const handleLabelChange = (nextLabel: string, preserveCase = false) => {
    if (!canEdit || !selectedCell) return;
    const formatted = preserveCase ? nextLabel : nextLabel.toUpperCase();
    const nextCells = cells.map((c) =>
      coordKey(c.col_x, c.row_y) === coordKey(selectedCell.col_x, selectedCell.row_y)
        ? { ...c, label: formatted }
        : c,
    );
    onDraftChange(layout, nextCells, false);
  };

  const handleSelectedZoneColorChange = (nextHex: string) => {
    if (!canEdit || !selectedCell || selectedCell.cell_type !== "custom") return;
    const normalized = normalizeHexColor(nextHex, "#D97706");
    const nextCells = cells.map((c) =>
      coordKey(c.col_x, c.row_y) === coordKey(selectedCell.col_x, selectedCell.row_y)
        ? { ...c, zone_color: normalized }
        : c,
    );
    onDraftChange(layout, nextCells, true);
  };

  const handleApplyPreset = (preset: "standard" | "clear") => {
    if (!canEdit) return;
    const generated = buildStarterTemplate(
      gridCols,
      gridRows,
      defaultLevels,
      preset,
    );
    onDraftChange(layout, generated, true);
  };

  return (
    <aside className="w-full lg:w-[360px] xl:w-[388px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-stone-200 flex flex-col h-full min-h-0 select-none z-20">
      {/* Header */}
      <div className="px-4 py-2.5 border-b border-stone-200 flex items-center justify-between gap-2 shrink-0">
        <h3 className="text-xs font-bold uppercase tracking-wider text-stone-900">
          Floorplan & Racking
        </h3>
        <button
          type="button"
          disabled={!canEdit || !canUndo}
          onClick={onUndo}
          title="Undo last edit"
          className="w-7 h-7 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-100 disabled:opacity-40 flex items-center justify-center cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
        {/* Grid Dimensions & Quick Actions */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 bg-stone-50 border border-stone-200 rounded-lg px-2 py-1">
            <LayoutGrid className="w-3.5 h-3.5 text-stone-500 shrink-0" strokeWidth={1.75} />
            <input
              type="number"
              min={4}
              max={24}
              disabled={!canEdit}
              value={gridCols}
              onChange={(e) =>
                handleResizeGrid(Number(e.target.value) || 4, gridRows)
              }
              aria-label="Grid columns"
              className="w-10 py-0.5 text-xs font-mono tabular-nums text-center bg-white border border-stone-200 rounded focus:outline-none focus:border-amber-500"
            />
            <span className="text-xs text-stone-400">×</span>
            <input
              type="number"
              min={4}
              max={24}
              disabled={!canEdit}
              value={gridRows}
              onChange={(e) =>
                handleResizeGrid(gridCols, Number(e.target.value) || 4)
              }
              aria-label="Grid rows"
              className="w-10 py-0.5 text-xs font-mono tabular-nums text-center bg-white border border-stone-200 rounded focus:outline-none focus:border-amber-500"
            />
          </div>

          {canEdit && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleApplyPreset("standard")}
                className="px-2 py-1 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-[11px] font-medium text-stone-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                title="Auto-generate standard aisle layout"
              >
                <Wand2 className="w-3 h-3 text-amber-600" strokeWidth={1.75} />
                Auto
              </button>
              <button
                type="button"
                onClick={() => handleApplyPreset("clear")}
                className="px-2 py-1 rounded-lg border border-stone-200 bg-white hover:bg-rose-50 text-[11px] font-medium text-stone-500 hover:text-rose-700 cursor-pointer whitespace-nowrap"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {/* 4 Brushes */}
        <div className="space-y-2">
          <div className="grid grid-cols-4 gap-1 bg-stone-100 p-1 rounded-xl">
            {(
              [
                { id: "select", label: "Select", icon: MousePointer },
                { id: "rack", label: "Rack", icon: RackShelfIcon },
                { id: "zone", label: "Zone", icon: MapPin },
                { id: "empty", label: "Erase", icon: Eraser },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = brush === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!canEdit && item.id !== "select"}
                  onClick={() => setBrush(item.id)}
                  className={cn(
                    "py-1.5 px-1 rounded-lg text-[11px] font-semibold flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer",
                    active
                      ? "bg-stone-900 text-white shadow-2xs"
                      : "text-stone-600 hover:text-stone-900 hover:bg-white/60",
                  )}
                >
                  <Icon strokeWidth={1.75} className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {brush === "zone" && (
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                {ZONE_OPTIONS.map((z) => (
                  <button
                    key={z.id}
                    type="button"
                    title={z.hint}
                    onClick={() => setZoneType(z.id)}
                    className={cn(
                      "px-2 py-1.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors",
                      z.id === "custom" && "col-span-2",
                      zoneType === z.id
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
                    )}
                  >
                    {z.id === "custom" ? (
                      <span
                        className="w-2.5 h-2.5 rounded-xs border border-black/15 shrink-0"
                        style={{ backgroundColor: customZoneColor }}
                      />
                    ) : (
                      <span className={cn("w-2.5 h-2.5 rounded-xs border shrink-0", z.swatchClass)} />
                    )}
                    <span className="truncate">{z.label}</span>
                  </button>
                ))}
              </div>

              {zoneType === "custom" && (
                <div className="bg-stone-50 border border-stone-200 rounded-xl p-2 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      maxLength={32}
                      disabled={!canEdit}
                      value={customZoneName}
                      onChange={(e) => setCustomZoneName(e.target.value)}
                      placeholder="Custom zone name..."
                      aria-label="Custom zone name"
                      className="flex-1 h-7 px-2 text-[11px] font-medium bg-white border border-stone-200 rounded-lg focus:outline-none focus:border-amber-500"
                    />
                    <label
                      title="Pick any custom zone color"
                      className="h-7 px-2 rounded-lg border border-stone-200 bg-white inline-flex items-center gap-1.5 text-[10.5px] font-medium text-stone-700 cursor-pointer hover:bg-stone-100 shrink-0"
                    >
                      <input
                        type="color"
                        disabled={!canEdit}
                        value={normalizeHexColor(customZoneColor, "#D97706")}
                        onChange={(e) => setCustomZoneColor(e.target.value.toUpperCase())}
                        className="w-4 h-4 p-0 border-0 rounded bg-transparent cursor-pointer"
                      />
                      <span>Color</span>
                    </label>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      {CUSTOM_ZONE_COLOR_PRESETS.map((preset) => (
                        <button
                          key={preset.hex}
                          type="button"
                          disabled={!canEdit}
                          title={preset.name}
                          onClick={() => setCustomZoneColor(preset.hex)}
                          className={cn(
                            "w-5 h-5 rounded-md border cursor-pointer transition-transform",
                            normalizeHexColor(customZoneColor) === preset.hex
                              ? "ring-2 ring-stone-900 scale-105 border-white"
                              : "border-black/15 hover:scale-105",
                          )}
                          style={{ backgroundColor: preset.hex }}
                        />
                      ))}
                    </div>
                    <span className="text-[10px] font-mono text-stone-500 tabular-nums">
                      {normalizeHexColor(customZoneColor)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Mini Interactive Top-Down Grid */}
        <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5 overflow-x-auto">
          <svg className="sr-only" aria-hidden="true">
            <defs>
              <pattern
                id="miniRackHatch"
                width="6"
                height="6"
                patternTransform="rotate(45 0 0)"
                patternUnits="userSpaceOnUse"
              >
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="6"
                  stroke="#d97706"
                  strokeWidth="2"
                  strokeOpacity="0.45"
                />
              </pattern>
            </defs>
          </svg>

          {/* Column Rulers */}
          <div
            className="grid gap-0.5 mb-0.5 pl-4"
            style={{
              gridTemplateColumns: `repeat(${gridCols}, minmax(18px, 1fr))`,
            }}
          >
            {Array.from({ length: gridCols }).map((_, c) => (
              <div
                key={c}
                className="text-center text-[8.5px] font-mono text-stone-400 tabular-nums"
              >
                {c + 1}
              </div>
            ))}
          </div>

          <div className="space-y-0.5">
            {Array.from({ length: gridRows }).map((_, r) => (
              <div key={r} className="flex items-center gap-0.5">
                <div className="w-3.5 shrink-0 text-right pr-0.5 text-[8.5px] font-mono text-stone-400">
                  {rowLabel(r)}
                </div>

                <div
                  className="flex-1 grid gap-0.5"
                  style={{
                    gridTemplateColumns: `repeat(${gridCols}, minmax(18px, 1fr))`,
                  }}
                >
                  {Array.from({ length: gridCols }).map((__, c) => {
                    const key = coordKey(c, r);
                    const cell = cellMap.get(key);
                    const cellType = cell?.cell_type || "empty";
                    const isSelected = selectedCellKey === key;

                    let hasStock = false;
                    if (cell?.location_id) {
                      for (const m of Object.values(binMetrics)) {
                        if (
                          (m.location_id === cell.location_id ||
                            m.parent_id === cell.location_id) &&
                          m.total_qty > 0
                        ) {
                          hasStock = true;
                          break;
                        }
                      }
                    }

                    const isCustomZone = cellType === "custom";
                    const customHex = isCustomZone
                      ? normalizeHexColor(cell?.zone_color, "#D97706")
                      : null;

                    const tone =
                      cellType === "rack"
                        ? "border-amber-500 bg-amber-50 text-amber-900"
                        : cellType === "gate"
                          ? "border-cyan-600 bg-cyan-100 text-cyan-900"
                          : cellType === "pathway" || cellType === "aisle"
                            ? "border-emerald-500 bg-emerald-100 text-emerald-900"
                            : cellType === "incoming"
                              ? "border-red-500 bg-red-100 text-red-900"
                              : cellType === "serviceable"
                                ? "border-blue-500 bg-blue-100 text-blue-900"
                                : cellType === "quarantine"
                                  ? "border-rose-400 bg-rose-100 text-rose-900"
                                  : cellType === "wip"
                                    ? "border-amber-400 bg-amber-100 text-amber-900"
                                    : cellType === "staging"
                                      ? "border-teal-400 bg-teal-100 text-teal-900"
                                      : isCustomZone
                                        ? ""
                                        : "border-stone-200 bg-white hover:bg-stone-100 text-stone-400";

                    const inRectPreview =
                      rectStart &&
                      rectEnd &&
                      c >= Math.min(rectStart.col, rectEnd.col) &&
                      c <= Math.max(rectStart.col, rectEnd.col) &&
                      r >= Math.min(rectStart.row, rectEnd.row) &&
                      r <= Math.max(rectStart.row, rectEnd.row);

                    return (
                      <div
                        key={key}
                        role="button"
                        tabIndex={0}
                        onContextMenu={(e) => e.preventDefault()}
                        onPointerDown={(e) => {
                          e.preventDefault();
                          if (e.button === 2) {
                            rightErasingRef.current = true;
                            setIsPainting(true);
                            paintedInStrokeRef.current.clear();
                            paintCell(c, r, true, true);
                            return;
                          }
                          if (e.shiftKey && canEdit && brush !== "select") {
                            setRectStart({ col: c, row: r });
                            setRectEnd({ col: c, row: r });
                            return;
                          }
                          setIsPainting(true);
                          paintedInStrokeRef.current.clear();
                          paintCell(c, r, true, false);
                        }}
                        onPointerEnter={() => {
                          if (rectStart) {
                            setRectEnd({ col: c, row: r });
                          } else if (isPainting) {
                            paintCell(c, r, false, rightErasingRef.current);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelectCellKey(key);
                          }
                        }}
                        title={`${rowLabel(r)}${String(c + 1).padStart(2, "0")} · ${
                          cell?.label || cellType
                        } (Shift+Drag fill · Right-Click erase)`}
                        style={
                          customHex
                            ? {
                                backgroundColor: hexWithAlpha(customHex, 0.2),
                                borderColor: customHex,
                                color: customHex,
                              }
                            : undefined
                        }
                        className={cn(
                          "relative aspect-square rounded-[4px] border flex items-center justify-center cursor-pointer overflow-hidden",
                          tone,
                          isSelected &&
                            "ring-2 ring-amber-500 ring-offset-0 z-10",
                        )}
                      >
                        {inRectPreview && (
                          <span
                            aria-hidden="true"
                            className="absolute inset-0 border-2 border-dashed border-amber-600 bg-amber-300/35 z-20 pointer-events-none"
                          />
                        )}
                        {cellType === "rack" && (
                          <svg
                            className="absolute inset-0 w-full h-full pointer-events-none"
                            aria-hidden="true"
                          >
                            <rect
                              width="100%"
                              height="100%"
                              fill="url(#miniRackHatch)"
                            />
                          </svg>
                        )}
                        {cellType === "rack" && (
                          <span className="relative z-10 text-[8.5px] font-mono font-bold leading-none">
                            {cell?.rack_levels || defaultLevels}
                          </span>
                        )}
                        {cellType !== "rack" && cellType !== "empty" && (
                          <span className="text-[7.5px] font-mono font-bold uppercase leading-none">
                            {cellType === "gate"
                              ? cell?.label?.toUpperCase().startsWith("GATE-")
                                ? `G${cell.label.slice(5, 6)}`
                                : "GT"
                              : cellType === "pathway" || cellType === "aisle"
                                ? "P"
                                : cellType === "custom"
                                  ? (cell?.label || "C").slice(0, 1)
                                  : cellType.slice(0, 1)}
                          </span>
                        )}
                        {hasStock && (
                          <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-600 z-10" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Rack Tiers (1L-6L) */}
        <div className="bg-stone-50 border border-stone-200 rounded-xl p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-stone-800">
              {selectedCell?.cell_type === "rack"
                ? `Levels (${selectedCell.label || "Selected"})`
                : "Default Levels"}
            </span>
            <span className="text-[11px] font-mono font-semibold text-amber-700 tabular-nums">
              {activeLevels}L
            </span>
          </div>

          <div className="grid grid-cols-6 gap-1">
            {[1, 2, 3, 4, 5, 6].map((lvl) => (
              <button
                key={lvl}
                type="button"
                disabled={!canEdit}
                onClick={() => handleSetLevels(lvl)}
                className={cn(
                  "h-8 rounded-lg border text-xs font-mono font-bold transition-colors cursor-pointer",
                  activeLevels === lvl
                    ? "bg-stone-900 text-white border-stone-900"
                    : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100",
                )}
              >
                {lvl}L
              </button>
            ))}
          </div>

          {selectedCell?.cell_type === "rack" && (
            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <input
                type="text"
                disabled={!canEdit}
                value={selectedCell.label || ""}
                onChange={(e) => handleLabelChange(e.target.value)}
                placeholder="Rack Code"
                className="h-7 px-2 text-[11px] font-mono uppercase bg-white border border-stone-200 rounded-lg focus:outline-none focus:border-amber-500"
              />
              <button
                type="button"
                disabled={!canEdit}
                onClick={handleToggleOrientation}
                className="h-7 px-2 text-[11px] font-mono font-semibold bg-white border border-stone-200 rounded-lg flex items-center justify-between hover:bg-stone-100 cursor-pointer"
              >
                <span>Axis: {selectedCell.orientation}</span>
                <RotateCw className="w-3 h-3 text-stone-400" strokeWidth={1.75} />
              </button>
            </div>
          )}

          {selectedCell?.cell_type === "gate" && (
            <div className="space-y-1.5 pt-0.5 border-t border-stone-200/70">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold text-cyan-800">
                  Selected Gate Entrance
                </span>
                <span className="text-[10px] font-mono text-stone-400">
                  {rowLabel(selectedCell.row_y)}
                  {String(selectedCell.col_x + 1).padStart(2, "0")}
                </span>
              </div>
              <input
                type="text"
                maxLength={32}
                disabled={!canEdit}
                value={selectedCell.label || ""}
                onChange={(e) => handleLabelChange(e.target.value)}
                placeholder="GATE-A"
                aria-label="Gate entrance name"
                className="w-full h-7 px-2 text-[11px] font-mono uppercase bg-white border border-cyan-200 rounded-lg focus:outline-none focus:border-cyan-600"
              />
            </div>
          )}

          {selectedCell?.cell_type === "custom" && (
            <div className="space-y-1.5 pt-0.5 border-t border-stone-200/70">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-semibold text-stone-600">
                  Selected Custom Zone
                </span>
                <span className="text-[10px] font-mono text-stone-400">
                  {rowLabel(selectedCell.row_y)}
                  {String(selectedCell.col_x + 1).padStart(2, "0")}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  maxLength={32}
                  disabled={!canEdit}
                  value={selectedCell.label || ""}
                  onChange={(e) => handleLabelChange(e.target.value, true)}
                  placeholder="Zone Name"
                  className="flex-1 h-7 px-2 text-[11px] font-medium bg-white border border-stone-200 rounded-lg focus:outline-none focus:border-amber-500"
                />
                <input
                  type="color"
                  disabled={!canEdit}
                  value={normalizeHexColor(selectedCell.zone_color, "#D97706")}
                  onChange={(e) => handleSelectedZoneColorChange(e.target.value)}
                  title="Change selected custom zone color"
                  className="w-7 h-7 p-0.5 border border-stone-200 rounded-lg bg-transparent cursor-pointer shrink-0"
                />
              </div>
              <div className="flex items-center gap-1">
                {CUSTOM_ZONE_COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.hex}
                    type="button"
                    disabled={!canEdit}
                    title={preset.name}
                    onClick={() => handleSelectedZoneColorChange(preset.hex)}
                    className={cn(
                      "w-4.5 h-4.5 rounded border cursor-pointer transition-transform",
                      normalizeHexColor(selectedCell.zone_color) === preset.hex
                        ? "ring-2 ring-stone-900 scale-105 border-white"
                        : "border-black/15 hover:scale-105",
                    )}
                    style={{ backgroundColor: preset.hex }}
                  />
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            {canEdit && (
              <button
                type="button"
                onClick={() => handleApplyLevelsAllRacks(activeLevels)}
                className="text-[11px] font-medium text-stone-600 hover:text-stone-900 inline-flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3 h-3 text-emerald-600" />
                Apply {activeLevels}L to all
              </button>
            )}

            {selectedCell?.location_id && (
              <button
                type="button"
                onClick={() => onInspectSavedCell(selectedCell)}
                className="text-[11px] font-semibold text-amber-700 hover:text-amber-900 cursor-pointer ml-auto"
              >
                Inspect Stock →
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Save Footer */}
      <div className="px-4 py-3 border-t border-stone-200 bg-white flex items-center justify-between gap-2 shrink-0">
        {dirty ? (
          <>
            <button
              type="button"
              disabled={saving}
              onClick={onResetDraft}
              className="text-xs font-medium text-stone-500 hover:text-stone-800 cursor-pointer"
            >
              Discard
            </button>
            <Button
              size="xs"
              variant="primary"
              disabled={!canEdit || saving}
              isLoading={saving}
              onClick={onSaveBlueprint}
              leftIcon={<Save className="w-3.5 h-3.5" />}
              className="flex-1 justify-center"
            >
              Save & Sync ERP
            </Button>
          </>
        ) : (
          <div className="w-full flex items-center justify-between text-[11px] text-stone-500">
            <span>ERP Sync</span>
            <span className="font-mono text-emerald-700 font-semibold">
              Active
            </span>
          </div>
        )}
      </div>
    </aside>
  );
};
