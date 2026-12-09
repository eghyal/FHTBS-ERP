import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  ArrowUp,
  Boxes,
  Check,
  ChevronUp,
  Compass,
  Copy,
  CornerDownRight,
  CornerUpLeft,
  CornerUpRight,
  DoorOpen,
  Eye,
  Filter,
  Flame,
  HelpCircle,
  Keyboard,
  Layers,
  Lock,
  LockOpen,
  MapPin,
  Minus,
  Navigation,
  Package,
  Pause,
  Plus,
  RotateCw,
  Route,
  Save,
  Scan,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { cn } from "@/utils/format";
import { Modal } from "@/components/ui/Modal";
import type {
  BinStatusMetric,
  CameraPreset,
  FloorHoverCoord,
  FocusIsolationTarget,
  LocationTreeNode,
  NavSpeed,
  NavigateCameraMode,
  NavigateSequenceStage,
  NavigationWaypoint,
  RackOrientation,
  RackUtilizationRow,
  SlotStatusFilter,
  SpatialViewSettings,
  WarehouseLayoutCell,
  WayfindingRoute,
  WayfindingStep,
} from "./types";
import { coordKey } from "./types";
import { rowIndexToLabel } from "./spatialRouting";

export interface NavigateTargetSelection {
  cell: WarehouseLayoutCell;
  level: number | null;
  locationId: string | null;
  locationCode: string;
  locationName: string;
}

interface SpatialOverlaysProps {
  isDark: boolean;
  viewSettings: SpatialViewSettings;
  onChangeViewSettings: (next: SpatialViewSettings) => void;
  isolatedTarget: FocusIsolationTarget | null;
  onClearIsolation: () => void;
  wayfindingRoute: WayfindingRoute | null;
  onClearRoute: () => void;
  onFocusWorldPoint?: (x: number, y: number, z: number, dist?: number) => void;
  cameraPreset: CameraPreset;
  onSelectCameraPreset: (preset: CameraPreset) => void;
  navPlaying: boolean;
  navSpeed: NavSpeed;
  navCameraMode: NavigateCameraMode;
  navStage: NavigateSequenceStage | null;
  navOrbitOverride: boolean;
  navWaypoint: {
    index: number;
    total: number;
    current: NavigationWaypoint | null;
    stepIndex: number;
  };
  gateCells: WarehouseLayoutCell[];
  selectedGateKey: string;
  onChangeSelectedGateKey: (gateKey: string) => void;
  onToggleNavigate: () => void;
  onStepNavigate: (dir: 1 | -1, targetIndex?: number) => void;
  onToggleNavSpeed: () => void;
  onChangeNavCameraMode: (mode: NavigateCameraMode) => void;
  onSkipToThirdPerson: () => void;
  onResetNavCam: () => void;
  navPickerOpen: boolean;
  onOpenNavPicker: () => void;
  onCloseNavPicker: () => void;
  onConfirmNavigateTarget: (target: NavigateTargetSelection) => void;
  cells: WarehouseLayoutCell[];
  tree: LocationTreeNode[];
  binMetrics: Record<string, BinStatusMetric>;
  statusFilter: SlotStatusFilter;
  onChangeStatusFilter: (filter: SlotStatusFilter) => void;
  dockCollapsed: boolean;
  onToggleDockCollapsed: () => void;
  floorHoverCoord: FloorHoverCoord | null;
  lockedFloorCoord: FloorHoverCoord | null;
  onUnlockFloorCoord: () => void;
  onZoomStep: (dir: "in" | "out") => void;
  onResetCompass: () => void;
  shortcutsOpen: boolean;
  onSetShortcutsOpen: (open: boolean) => void;
  occupancyStats: {
    rows: RackUtilizationRow[];
    totalBins: number;
    occupiedBins: number;
    quarantineBins: number;
    reservedBins: number;
    availableBins: number;
    emptyBins: number;
    overallPct: number;
  };
  onJumpToRack: (row: RackUtilizationRow) => void;
  rackEditorCell?: WarehouseLayoutCell | null;
  defaultRackLevels?: number;
  canEditLayout?: boolean;
  draftDirty?: boolean;
  savingBlueprint?: boolean;
  onUpdateRackParams?: (
    cellKey: string,
    patch: {
      rack_levels?: number;
      orientation?: RackOrientation;
      label?: string;
    },
  ) => void;
  onSaveBlueprint?: () => void;
  onCloseRackEditor?: () => void;
}

function StepIcon({ kind }: { kind: WayfindingStep["kind"] }) {
  switch (kind) {
    case "left":
      return <CornerUpLeft className="w-3 h-3 shrink-0" strokeWidth={1.75} />;
    case "right":
      return <CornerUpRight className="w-3 h-3 shrink-0" strokeWidth={1.75} />;
    case "u-turn":
      return <CornerDownRight className="w-3 h-3 shrink-0" strokeWidth={1.75} />;
    case "climb":
      return <ArrowUp className="w-3 h-3 shrink-0 text-amber-500" strokeWidth={2} />;
    case "arrive":
      return <MapPin className="w-3 h-3 shrink-0 text-emerald-500" strokeWidth={1.75} />;
    case "start":
      return <DoorOpen className="w-3 h-3 shrink-0 text-cyan-500" strokeWidth={1.75} />;
    default:
      return <Route className="w-3 h-3 shrink-0" strokeWidth={1.75} />;
  }
}

function indexTreeMap(nodes: LocationTreeNode[]): Map<string, LocationTreeNode> {
  const m = new Map<string, LocationTreeNode>();
  const walk = (list: LocationTreeNode[]) => {
    for (const n of list) {
      m.set(n.id, n);
      if (n.children?.length) walk(n.children);
    }
  };
  walk(nodes);
  return m;
}

export const SpatialOverlays: React.FC<SpatialOverlaysProps> = ({
  isDark,
  viewSettings,
  onChangeViewSettings,
  isolatedTarget,
  onClearIsolation,
  wayfindingRoute,
  onClearRoute,
  cameraPreset,
  onSelectCameraPreset,
  navPlaying,
  navSpeed,
  navCameraMode,
  navStage,
  navOrbitOverride,
  navWaypoint,
  gateCells,
  selectedGateKey,
  onChangeSelectedGateKey,
  onToggleNavigate,
  onStepNavigate,
  onToggleNavSpeed,
  onChangeNavCameraMode,
  onSkipToThirdPerson,
  onResetNavCam,
  navPickerOpen,
  onOpenNavPicker,
  onCloseNavPicker,
  onConfirmNavigateTarget,
  cells,
  tree,
  binMetrics,
  statusFilter,
  onChangeStatusFilter,
  dockCollapsed,
  onToggleDockCollapsed,
  floorHoverCoord,
  lockedFloorCoord,
  onUnlockFloorCoord,
  onZoomStep,
  onResetCompass,
  shortcutsOpen,
  onSetShortcutsOpen,
  occupancyStats,
  onJumpToRack,
  rackEditorCell = null,
  defaultRackLevels = 4,
  canEditLayout = false,
  draftDirty = false,
  savingBlueprint = false,
  onUpdateRackParams,
  onSaveBlueprint,
  onCloseRackEditor,
}) => {
  const [graphicsOpen, setGraphicsOpen] = useState(false);
  const [occupancyOpen, setOccupancyOpen] = useState(false);
  const [gateMenuOpen, setGateMenuOpen] = useState(false);
  const [copiedCoord, setCopiedCoord] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerTab, setPickerTab] = useState<"all" | "items" | "racks" | "zones">("all");
  const dockContentRef = useRef<HTMLDivElement | null>(null);
  const [dockContentWidth, setDockContentWidth] = useState<number | null>(null);

  const activeGateLabel = useMemo(() => {
    if (gateCells.length === 0) return "No Gate";
    if (selectedGateKey === "auto") return "Auto (Nearest)";
    const found = gateCells.find(
      (g) => coordKey(g.col_x, g.row_y) === selectedGateKey,
    );
    if (!found) return "Auto (Nearest)";
    return `${found.label || "GATE"} (${rowIndexToLabel(found.row_y)}${String(found.col_x + 1).padStart(2, "0")})`;
  }, [gateCells, selectedGateKey]);

  useLayoutEffect(() => {
    const el = dockContentRef.current;
    if (!el) return;

    const updateWidth = () => {
      const next = Math.ceil(el.getBoundingClientRect().width);
      if (next > 0) {
        setDockContentWidth((prev) => (prev === next ? prev : next));
      }
    };

    updateWidth();

    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [
    dockCollapsed,
    navPlaying,
    navSpeed,
    gateCells.length,
    selectedGateKey,
    wayfindingRoute,
    statusFilter,
    occupancyStats.overallPct,
  ]);

  const surfaceClass = isDark
    ? "bg-[#141922]/95 border-[#263040] text-stone-100 shadow-lg shadow-black/40"
    : "bg-white/95 border-stone-200 text-stone-800 shadow-sm";

  const subtleBtnClass = isDark
    ? "border-[#2a3444] bg-[#1a212d] text-stone-200 hover:bg-[#232c3b]"
    : "border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100";

  const activeCoord = lockedFloorCoord ?? floorHoverCoord;
  const isCoordLocked = Boolean(lockedFloorCoord);

  const coordLabel = useMemo(() => {
    if (!activeCoord) return "Col -- · Row --";
    const base = `Col ${String(activeCoord.colX + 1).padStart(2, "0")} · Row ${activeCoord.rowLabel}`;
    return activeCoord.level ? `${base} · L${activeCoord.level}` : base;
  }, [activeCoord]);

  const handleCopyCoord = async () => {
    if (!activeCoord) return;
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(coordLabel);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const el = document.createElement("textarea");
        el.value = coordLabel;
        el.setAttribute("readonly", "");
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        copied = document.execCommand("copy");
        document.body.removeChild(el);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedCoord(true);
      setTimeout(() => setCopiedCoord(false), 1400);
    }
  };

  const activeFiltersCount =
    (viewSettings.materialMode === "heatmap" ? 1 : 0) +
    (viewSettings.tierSlice !== null ? 1 : 0) +
    (viewSettings.showNavMesh ? 1 : 0);

  const pickerCatalog = useMemo(() => {
    const locMap = indexTreeMap(tree);
    const cellByLocId = new Map<
      string,
      { cell: WarehouseLayoutCell; level: number | null }
    >();

    const racks: WarehouseLayoutCell[] = [];
    const zones: WarehouseLayoutCell[] = [];

    for (const c of cells) {
      if (c.cell_type === "rack") {
        racks.push(c);
        if (c.location_id) {
          cellByLocId.set(c.location_id, { cell: c, level: null });
          const rackNode = locMap.get(c.location_id);
          for (const ch of rackNode?.children || []) {
            const matchLv = ch.code.match(/-L(\d+)$/i);
            cellByLocId.set(ch.id, {
              cell: c,
              level: matchLv ? Number(matchLv[1]) : null,
            });
          }
        }
      } else if (
        c.cell_type !== "aisle" &&
        c.cell_type !== "pathway" &&
        c.cell_type !== "empty" &&
        c.cell_type !== "gate"
      ) {
        zones.push(c);
        if (c.location_id) {
          cellByLocId.set(c.location_id, { cell: c, level: null });
        }
      }
    }

    const stockedItems: Array<{
      id: string;
      itemCode: string;
      itemName: string;
      qty: number;
      status: string;
      locationCode: string;
      target: NavigateTargetSelection;
    }> = [];

    for (const m of Object.values(binMetrics)) {
      if (!m.top_item_code && m.total_qty <= 0) continue;
      const mapped = cellByLocId.get(m.location_id);
      if (!mapped) continue;
      const rackLabel =
        mapped.cell.label ||
        `R-${rowIndexToLabel(mapped.cell.row_y)}${String(mapped.cell.col_x + 1).padStart(2, "0")}`;
      stockedItems.push({
        id: `${m.location_id}-${m.top_item_code || "stock"}`,
        itemCode: m.top_item_code || m.code,
        itemName: m.top_item_name || m.name,
        qty: m.total_qty,
        status: m.status,
        locationCode: m.code,
        target: {
          cell: mapped.cell,
          level: mapped.level ?? (mapped.cell.cell_type === "rack" ? 1 : null),
          locationId: m.location_id,
          locationCode: mapped.cell.cell_type === "rack" ? rackLabel : m.code,
          locationName: m.top_item_name || m.name,
        },
      });
    }

    stockedItems.sort((a, b) => a.itemCode.localeCompare(b.itemCode));
    racks.sort((a, b) =>
      (a.label || "").localeCompare(b.label || ""),
    );
    zones.sort((a, b) =>
      (a.label || a.cell_type).localeCompare(b.label || b.cell_type),
    );

    return { stockedItems, racks, zones, locMap };
  }, [binMetrics, cells, tree]);

  return (
    <>
      {/* TOP-LEFT CLUSTER: Display / View Settings Popover Only */}
      <div className="absolute top-3 left-3 z-10 flex flex-col items-start gap-2 pointer-events-none">
        <div className="pointer-events-auto">
          <button
            type="button"
            onClick={() => setGraphicsOpen((o) => !o)}
            className={cn(
              "h-8 px-2.5 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors",
              surfaceClass,
              graphicsOpen &&
                (isDark
                  ? "border-amber-500/70 text-amber-300"
                  : "border-amber-500 text-amber-800"),
            )}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-amber-500" strokeWidth={1.75} />
            <span>Display</span>
            {activeFiltersCount > 0 && (
              <span
                className={cn(
                  "px-1.5 py-0.2 rounded-md text-[10px] font-mono font-bold",
                  isDark
                    ? "bg-amber-500/20 text-amber-300"
                    : "bg-amber-100 text-amber-800",
                )}
              >
                {activeFiltersCount}
              </span>
            )}
          </button>
        </div>

        {/* View & Quality Popover */}
        {graphicsOpen && (
          <div
            className={cn(
              "pointer-events-auto w-64 rounded-2xl border p-3 space-y-3",
              surfaceClass,
            )}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400">
                Spatial Display
              </span>
              <button
                type="button"
                onClick={() => setGraphicsOpen(false)}
                className="text-stone-400 hover:text-stone-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>

            {/* Material Mode: Standard | Heatmap */}
            <div className="space-y-1">
              <div className="text-[10.5px] font-semibold text-stone-400">
                Material Mode
              </div>
              <div
                className={cn(
                  "grid grid-cols-2 gap-1 p-0.5 rounded-lg border",
                  isDark
                    ? "bg-[#0e1218] border-[#252f3e]"
                    : "bg-stone-100 border-stone-200",
                )}
              >
                <button
                  type="button"
                  onClick={() =>
                    onChangeViewSettings({
                      ...viewSettings,
                      materialMode: "standard",
                    })
                  }
                  className={cn(
                    "py-1 rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors",
                    viewSettings.materialMode === "standard"
                      ? isDark
                        ? "bg-[#232c3b] text-white"
                        : "bg-white text-stone-900 shadow-2xs"
                      : "text-stone-500 hover:text-stone-700",
                  )}
                >
                  <Eye className="w-3 h-3" strokeWidth={1.75} />
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeViewSettings({
                      ...viewSettings,
                      materialMode: "heatmap",
                    })
                  }
                  className={cn(
                    "py-1 rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors",
                    viewSettings.materialMode === "heatmap"
                      ? "bg-amber-600 text-white shadow-2xs"
                      : "text-stone-500 hover:text-stone-700",
                  )}
                >
                  <Flame className="w-3 h-3" strokeWidth={1.75} />
                  Heatmap
                </button>
              </div>
            </div>

            {/* Global Tier Slice */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10.5px] font-semibold text-stone-400">
                <span className="inline-flex items-center gap-1">
                  <Layers className="w-3 h-3" strokeWidth={1.75} />
                  Tier Slice
                </span>
                <span className="font-mono text-amber-500 font-semibold">
                  {viewSettings.tierSlice === null
                    ? "All"
                    : `L${viewSettings.tierSlice}`}
                </span>
              </div>
              <div className="grid grid-cols-7 gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onChangeViewSettings({ ...viewSettings, tierSlice: null })
                  }
                  className={cn(
                    "h-6 rounded border text-[10px] font-mono font-bold cursor-pointer",
                    viewSettings.tierSlice === null
                      ? isDark
                        ? "bg-amber-500 text-stone-950 border-amber-500"
                        : "bg-stone-900 text-white border-stone-900"
                      : subtleBtnClass,
                  )}
                >
                  All
                </button>
                {[1, 2, 3, 4, 5, 6].map((lv) => (
                  <button
                    key={lv}
                    type="button"
                    onClick={() =>
                      onChangeViewSettings({
                        ...viewSettings,
                        tierSlice: viewSettings.tierSlice === lv ? null : lv,
                      })
                    }
                    className={cn(
                      "h-6 rounded border text-[10px] font-mono font-bold cursor-pointer",
                      viewSettings.tierSlice === lv
                        ? "bg-amber-600 text-white border-amber-600"
                        : subtleBtnClass,
                    )}
                  >
                    L{lv}
                  </button>
                ))}
              </div>
            </div>

            {/* Scene Quality & Aid Toggles */}
            <div className="space-y-1.5 pt-1 border-t border-stone-200/20">
              {(
                [
                  {
                    key: "cutawayEnabled",
                    label: "Cutaway Ghosting",
                  },
                  {
                    key: "showLabels",
                    label: "Bay End-Cap Labels",
                  },
                  {
                    key: "showShadows",
                    label: "Architectural Shadows",
                  },
                  {
                    key: "showNavMesh",
                    label: "Walkable NavMesh Overlay",
                  },
                ] as const
              ).map((item) => {
                const checked = viewSettings[item.key];
                return (
                  <label
                    key={item.key}
                    className="flex items-center justify-between text-[11px] font-medium cursor-pointer py-0.5"
                  >
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        onChangeViewSettings({
                          ...viewSettings,
                          [item.key]: e.target.checked,
                        })
                      }
                      className="accent-amber-600 w-3.5 h-3.5 cursor-pointer"
                    />
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* TOP-RIGHT CLUSTER: Lockable Grid Ordinate (No Distance) + Active Context Cards */}
      <div className="absolute top-3 right-3 z-10 flex flex-col items-end gap-2 max-w-[300px] pointer-events-none">
        {/* Grid Ordinate Readout (Click floor/rack to lock for reliable copy) */}
        <div
          className={cn(
            "pointer-events-auto h-8 px-2.5 rounded-xl border text-[11px] font-mono tabular-nums inline-flex items-center gap-1.5 whitespace-nowrap transition-colors",
            surfaceClass,
            isCoordLocked &&
              (isDark
                ? "border-amber-500/60"
                : "border-amber-400/80"),
          )}
        >
          {isCoordLocked ? (
            <Lock className="w-3 h-3 text-amber-500 shrink-0" strokeWidth={1.75} />
          ) : (
            <MapPin className="w-3 h-3 text-stone-400 shrink-0" strokeWidth={1.75} />
          )}

          <span className={cn(!activeCoord && "text-stone-400")}>
            {coordLabel}
          </span>

          <div className="w-px h-3.5 bg-stone-300/30 mx-0.5" />

          <button
            type="button"
            disabled={!activeCoord}
            onClick={handleCopyCoord}
            title={
              activeCoord
                ? `Copy ${coordLabel}`
                : "Hover or click a floor/rack space first"
            }
            className={cn(
              "w-5 h-5 rounded-md inline-flex items-center justify-center transition-colors",
              activeCoord
                ? "hover:bg-stone-500/15 cursor-pointer"
                : "opacity-40 cursor-not-allowed",
            )}
          >
            {copiedCoord ? (
              <Check className="w-3 h-3 text-emerald-500" strokeWidth={2} />
            ) : (
              <Copy className="w-3 h-3 text-stone-400 hover:text-stone-600" strokeWidth={1.75} />
            )}
          </button>

          {isCoordLocked && (
            <button
              type="button"
              onClick={onUnlockFloorCoord}
              title="Unlock ordinate (resume live hover)"
              className="w-5 h-5 rounded-md inline-flex items-center justify-center text-stone-400 hover:text-amber-500 hover:bg-stone-500/15 cursor-pointer transition-colors"
            >
              <LockOpen className="w-3 h-3" strokeWidth={1.75} />
            </button>
          )}
        </div>

        {isolatedTarget && (
          <div
            className={cn(
              "pointer-events-auto px-2.5 py-1.5 rounded-xl border text-[11px] flex items-center gap-2",
              surfaceClass,
            )}
          >
            <Scan className="w-3.5 h-3.5 text-amber-500 shrink-0" strokeWidth={1.75} />
            <div className="font-mono font-semibold truncate">
              {isolatedTarget.locationCode}
              {isolatedTarget.level ? ` · L${isolatedTarget.level}` : ""}
            </div>
            <button
              type="button"
              onClick={onClearIsolation}
              className={cn(
                "px-1.5 py-0.5 rounded text-[10px] font-mono border cursor-pointer whitespace-nowrap",
                subtleBtnClass,
              )}
            >
              Esc
            </button>
          </div>
        )}

        {rackEditorCell && (
          <div
            className={cn(
              "pointer-events-auto w-[272px] rounded-2xl border p-3 space-y-2.5",
              surfaceClass,
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-500">
                  Rack Parameters
                </div>
                <div className="text-[10.5px] font-mono text-stone-400">
                  Row {rowIndexToLabel(rackEditorCell.row_y)} · Col{" "}
                  {String(rackEditorCell.col_x + 1).padStart(2, "0")}
                </div>
              </div>
              <button
                type="button"
                onClick={onCloseRackEditor}
                aria-label="Close rack parameters"
                className="w-6 h-6 rounded-md inline-flex items-center justify-center text-stone-400 hover:text-stone-600 cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>

            {/* Custom Rack Name */}
            <div className="space-y-1">
              <label className="block text-[10.5px] font-semibold text-stone-400">
                Rack Name
              </label>
              <input
                type="text"
                disabled={!canEditLayout}
                value={rackEditorCell.label ?? ""}
                onChange={(e) =>
                  onUpdateRackParams?.(
                    coordKey(rackEditorCell.col_x, rackEditorCell.row_y),
                    { label: e.target.value },
                  )
                }
                placeholder={`R-${rowIndexToLabel(rackEditorCell.row_y)}${String(rackEditorCell.col_x + 1).padStart(2, "0")}`}
                className={cn(
                  "w-full h-7 px-2.5 rounded-lg border text-xs font-mono font-semibold focus:outline-none focus:border-amber-500 disabled:opacity-60",
                  isDark
                    ? "bg-[#0e1218] border-[#2c384a] text-stone-100"
                    : "bg-stone-50 border-stone-200 text-stone-900",
                )}
              />
            </div>

            {/* Leveling Rack (1L - 6L) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10.5px] font-semibold text-stone-400">
                <span>Leveling Rack</span>
                <span className="font-mono text-amber-500 font-semibold">
                  {rackEditorCell.rack_levels || defaultRackLevels || 4}L
                </span>
              </div>
              <div className="grid grid-cols-6 gap-1">
                {[1, 2, 3, 4, 5, 6].map((lv) => {
                  const activeLv =
                    (rackEditorCell.rack_levels || defaultRackLevels || 4) === lv;
                  return (
                    <button
                      key={lv}
                      type="button"
                      disabled={!canEditLayout}
                      onClick={() =>
                        onUpdateRackParams?.(
                          coordKey(rackEditorCell.col_x, rackEditorCell.row_y),
                          { rack_levels: lv },
                        )
                      }
                      className={cn(
                        "h-6 rounded border text-[10px] font-mono font-bold transition-colors cursor-pointer disabled:opacity-50",
                        activeLv
                          ? "bg-amber-600 text-white border-amber-600"
                          : subtleBtnClass,
                      )}
                    >
                      {lv}L
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Rotation Rack (EW / NS) */}
            <div className="space-y-1">
              <div className="text-[10.5px] font-semibold text-stone-400">
                Rotation Rack
              </div>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: "EW", label: "EW · 0°" },
                    { id: "NS", label: "NS · 90°" },
                  ] as const
                ).map((rot) => {
                  const isActive = (rackEditorCell.orientation || "EW") === rot.id;
                  return (
                    <button
                      key={rot.id}
                      type="button"
                      disabled={!canEditLayout}
                      onClick={() =>
                        onUpdateRackParams?.(
                          coordKey(rackEditorCell.col_x, rackEditorCell.row_y),
                          { orientation: rot.id },
                        )
                      }
                      className={cn(
                        "h-7 px-2 rounded-lg border text-[11px] font-mono font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50",
                        isActive
                          ? isDark
                            ? "bg-[#232c3b] border-amber-500/80 text-amber-300"
                            : "bg-stone-900 border-stone-900 text-white"
                          : subtleBtnClass,
                      )}
                    >
                      <RotateCw className="w-3 h-3" strokeWidth={1.75} />
                      {rot.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {!canEditLayout ? (
              <div className="text-[10px] text-stone-400 pt-0.5">
                View-only mode · Admin or Warehouse role required to edit.
              </div>
            ) : (
              draftDirty && (
                <div className="pt-1.5 border-t border-stone-200/20 flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-medium text-amber-500">
                    Unsaved changes
                  </span>
                  <button
                    type="button"
                    disabled={savingBlueprint}
                    onClick={onSaveBlueprint}
                    className="h-6 px-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <Save className="w-3 h-3" strokeWidth={1.75} />
                    {savingBlueprint ? "Saving..." : "Save & Sync"}
                  </button>
                </div>
              )
            )}
          </div>
        )}
      </div>

      {/* BOTTOM-CENTER (ABOVE CONTROLS): Minimalist 1-by-1 Navigation Step Cue */}
      <MotionConfig reducedMotion="user">
        {wayfindingRoute && (
          <div className="absolute bottom-[62px] left-1/2 -translate-x-1/2 z-10 max-w-[min(460px,calc(100%-1.5rem))] pointer-events-none">
            <div
              className={cn(
                "pointer-events-auto h-9 px-3 rounded-xl border flex items-center gap-2.5",
                surfaceClass,
              )}
            >
              {(() => {
                const steps = wayfindingRoute.steps || [];
                const activeStepIdx = Math.min(
                  Math.max(0, navWaypoint.stepIndex),
                  Math.max(0, steps.length - 1),
                );
                const activeStep = steps[activeStepIdx] || null;
                const isDive = navStage === "dive-to-3p";
                const cueKey = isDive
                  ? "dive-to-3p"
                  : `step-${activeStep?.index ?? 0}`;
                const cueText = isDive
                  ? "Entering 3rd-person view"
                  : activeStep?.instruction ||
                    `${wayfindingRoute.sourceCode} → ${wayfindingRoute.targetCode}`;

                return (
                  <>
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div
                        key={cueKey}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                        className="flex items-center gap-2 min-w-0"
                      >
                        <span className="shrink-0 inline-flex items-center justify-center">
                          {isDive ? (
                            <Eye className="w-3.5 h-3.5 text-cyan-500" strokeWidth={1.75} />
                          ) : activeStep ? (
                            <StepIcon kind={activeStep.kind} />
                          ) : (
                            <Route className="w-3.5 h-3.5 text-cyan-500" strokeWidth={1.75} />
                          )}
                        </span>
                        <span className="text-[12px] font-medium truncate">
                          {cueText}
                        </span>
                      </motion.div>
                    </AnimatePresence>

                    {steps.length > 0 && !isDive && (
                      <span className="text-[10.5px] font-mono tabular-nums opacity-60 shrink-0">
                        {activeStepIdx + 1}/{steps.length}
                      </span>
                    )}

                    {navStage === "top-walk" && navCameraMode === "auto" && (
                      <button
                        type="button"
                        onClick={onSkipToThirdPerson}
                        className={cn(
                          "h-6 px-2 rounded-lg border text-[10.5px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors",
                          isDark
                            ? "border-cyan-500/40 bg-cyan-950/60 text-cyan-200 hover:bg-cyan-900/70"
                            : "border-cyan-300 bg-cyan-50 text-cyan-800 hover:bg-cyan-100",
                        )}
                      >
                        Skip to 3rd
                      </button>
                    )}

                    {navOrbitOverride && navStage === "third-person" && (
                      <button
                        type="button"
                        onClick={onResetNavCam}
                        title="Recenter shoulder camera (R)"
                        className={cn(
                          "h-6 px-2 rounded-lg border text-[10.5px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors",
                          isDark
                            ? "border-amber-500/40 bg-amber-950/50 text-amber-200 hover:bg-amber-900/60"
                            : "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100",
                        )}
                      >
                        Reset Cam
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={onClearRoute}
                      aria-label="Clear route"
                      title="Clear route (Esc)"
                      className="w-5 h-5 rounded-md inline-flex items-center justify-center text-stone-400 hover:text-stone-600 cursor-pointer shrink-0 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </>
                );
              })()}
            </div>
          </div>
        )}

      {/* BOTTOM-RIGHT: Right-Anchored Animated Compact ↔ Expanded Master 3D Dock */}
        <div className="absolute bottom-3 right-3 z-10 max-w-[calc(100%-1.5rem)]">
          <div className="relative flex flex-col items-end">
            {/* Anchored Starting Gate Selector Popover (outside overflow-hidden dock) */}
            {gateMenuOpen && !dockCollapsed && (
              <div
                className={cn(
                  "absolute bottom-12 right-0 sm:right-24 w-64 rounded-2xl border p-2.5 space-y-1.5 z-20 text-left",
                  surfaceClass,
                )}
              >
                <div className="flex items-center justify-between px-1 pb-1 border-b border-stone-200/20">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-500 inline-flex items-center gap-1.5">
                    <DoorOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
                    Starting Gate
                  </span>
                  <button
                    type="button"
                    onClick={() => setGateMenuOpen(false)}
                    aria-label="Close starting gate menu"
                    className="text-stone-400 hover:text-stone-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>

                {gateCells.length === 0 ? (
                  <div className="px-1.5 py-2 text-[11px] text-stone-400">
                    No Gate placed on floorplan. Add a Gate zone in Setup.
                  </div>
                ) : (
                  <div className="max-h-48 overflow-y-auto space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        onChangeSelectedGateKey("auto");
                        setGateMenuOpen(false);
                      }}
                      className={cn(
                        "w-full px-2 py-1.5 rounded-lg text-[11px] font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors",
                        selectedGateKey === "auto"
                          ? isDark
                            ? "bg-cyan-950/70 text-cyan-300"
                            : "bg-cyan-50 text-cyan-900 font-semibold"
                          : isDark
                            ? "hover:bg-[#1e2634]"
                            : "hover:bg-stone-100",
                      )}
                    >
                      <span>Auto (Nearest Gate)</span>
                      {selectedGateKey === "auto" && (
                        <Check className="w-3.5 h-3.5 text-cyan-500 shrink-0" strokeWidth={2} />
                      )}
                    </button>

                    {gateCells.map((g) => {
                      const gk = coordKey(g.col_x, g.row_y);
                      const isSel = selectedGateKey === gk;
                      return (
                        <button
                          key={gk}
                          type="button"
                          onClick={() => {
                            onChangeSelectedGateKey(gk);
                            setGateMenuOpen(false);
                          }}
                          className={cn(
                            "w-full px-2 py-1.5 rounded-lg text-[11px] flex items-center justify-between gap-2 cursor-pointer transition-colors",
                            isSel
                              ? isDark
                                ? "bg-cyan-950/70 text-cyan-300 font-semibold"
                                : "bg-cyan-50 text-cyan-900 font-semibold"
                              : isDark
                                ? "hover:bg-[#1e2634]"
                                : "hover:bg-stone-100",
                          )}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono font-semibold truncate">
                              {g.label || "GATE"}
                            </span>
                            <span className="text-[10px] font-mono text-stone-400 shrink-0">
                              {rowIndexToLabel(g.row_y)}
                              {String(g.col_x + 1).padStart(2, "0")}
                            </span>
                          </div>
                          {isSel && (
                            <Check className="w-3.5 h-3.5 text-cyan-500 shrink-0" strokeWidth={2} />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Anchored Occupancy Popover (shared across Compact & Expanded modes, outside overflow-hidden dock) */}
            {occupancyOpen && (
              <div
                className={cn(
                  "absolute bottom-12 right-0 w-72 rounded-2xl border p-3 space-y-2.5 z-20 text-left",
                  surfaceClass,
                )}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400">
                    Rack Utilization
                  </span>
                  <span className="text-[11px] font-mono font-bold tabular-nums text-amber-500">
                    {occupancyStats.occupiedBins}/{occupancyStats.totalBins} bins
                  </span>
                </div>

                {/* Stacked Utilization Bar */}
                <div className="h-2 rounded-full overflow-hidden flex bg-stone-200/40">
                  {occupancyStats.totalBins > 0 && (
                    <>
                      <div
                        className="bg-emerald-500 h-full"
                        style={{
                          width: `${(occupancyStats.availableBins / occupancyStats.totalBins) * 100}%`,
                        }}
                      />
                      <div
                        className="bg-amber-500 h-full"
                        style={{
                          width: `${(occupancyStats.reservedBins / occupancyStats.totalBins) * 100}%`,
                        }}
                      />
                      <div
                        className="bg-rose-500 h-full"
                        style={{
                          width: `${(occupancyStats.quarantineBins / occupancyStats.totalBins) * 100}%`,
                        }}
                      />
                    </>
                  )}
                </div>

                <div className="grid grid-cols-4 gap-1 text-[10px] font-mono tabular-nums">
                  <div className="text-emerald-500">Avail {occupancyStats.availableBins}</div>
                  <div className="text-amber-500">Res {occupancyStats.reservedBins}</div>
                  <div className="text-rose-500">QC {occupancyStats.quarantineBins}</div>
                  <div className="text-stone-400 text-right">
                    Empty {occupancyStats.emptyBins}
                  </div>
                </div>

                {/* Scrollable Per-Rack List */}
                <div className="max-h-40 overflow-y-auto space-y-1 pt-1 border-t border-stone-200/20">
                  {occupancyStats.rows.length === 0 ? (
                    <div className="text-[11px] text-stone-400 py-2 text-center">
                      No racks configured.
                    </div>
                  ) : (
                    occupancyStats.rows.map((row) => (
                      <button
                        key={row.cellKey}
                        type="button"
                        onClick={() => {
                          onJumpToRack(row);
                          setOccupancyOpen(false);
                        }}
                        className={cn(
                          "w-full px-2 py-1 rounded-lg text-[11px] flex items-center justify-between gap-2 cursor-pointer transition-colors",
                          isDark ? "hover:bg-[#1e2634]" : "hover:bg-stone-100",
                        )}
                      >
                        <span className="font-mono font-semibold truncate">
                          {row.label}
                        </span>
                        <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-[10.5px]">
                          <span className="text-stone-400">
                            {row.occupiedLevels}/{row.levels}
                          </span>
                          <span
                            className={cn(
                              "w-8 text-right font-bold",
                              row.quarantineLevels > 0
                                ? "text-rose-500"
                                : row.utilizationPct >= 80
                                  ? "text-amber-500"
                                  : "text-emerald-500",
                            )}
                          >
                            {row.utilizationPct}%
                          </span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            <div
              className={cn(
                "rounded-xl border px-2 py-1.5 flex items-center justify-end gap-1.5 shadow-sm max-w-full",
                surfaceClass,
              )}
            >
              {/* Right-Anchored Animated Toolbar Content Wing */}
              <motion.div
                initial={false}
                animate={{ width: dockContentWidth ?? "auto" }}
                transition={{ type: "spring", stiffness: 380, damping: 32, mass: 0.78 }}
                style={{ maxWidth: "calc(100vw - 5.5rem)" }}
                className="overflow-hidden shrink min-w-0 flex justify-end"
              >
                <div
                  ref={dockContentRef}
                  className="relative inline-flex items-center justify-end w-max shrink-0"
                >
                  <AnimatePresence mode="popLayout" anchorX="right" initial={false}>
                    {dockCollapsed ? (
                      <motion.div
                        key="compact-dock"
                        initial={{ opacity: 0, x: 8 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 8 }}
                        transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                        className="h-7 flex items-center gap-1.5 whitespace-nowrap"
                      >
                    {/* Camera 3D Reset */}
                    <button
                      type="button"
                      onClick={onResetCompass}
                      title="Reset 3D View (R)"
                      className={cn(
                        "h-7 px-2 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors",
                        subtleBtnClass,
                      )}
                    >
                      <Compass className="w-3.5 h-3.5 text-amber-500" strokeWidth={1.75} />
                      <span>3D</span>
                    </button>

                    {/* Compact Zoom Stepper */}
                    <div
                      className={cn(
                        "h-7 rounded-lg border inline-flex items-center overflow-hidden",
                        isDark
                          ? "bg-[#18202c] border-[#2c384a]"
                          : "bg-stone-50 border-stone-200",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onZoomStep("in")}
                        title="Zoom In"
                        className="w-6 h-full flex items-center justify-center hover:bg-amber-500/10 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                      <div className="w-px h-3.5 bg-stone-300/30" />
                      <button
                        type="button"
                        onClick={() => onZoomStep("out")}
                        title="Zoom Out"
                        className="w-6 h-full flex items-center justify-center hover:bg-amber-500/10 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                    </div>

                    {/* Occupancy Drill-Down */}
                    <button
                      type="button"
                      onClick={() => {
                        setOccupancyOpen((v) => !v);
                        setGateMenuOpen(false);
                      }}
                      className={cn(
                        "h-7 px-2 rounded-lg border text-[11px] font-mono font-semibold tabular-nums inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors",
                        occupancyOpen ? "border-amber-500 text-amber-500" : subtleBtnClass,
                      )}
                    >
                      <span>{occupancyStats.overallPct}% full</span>
                    </button>
                  </motion.div>
                  ) : (
                      <motion.div
                        key="expanded-dock"
                        initial={{ opacity: 0, x: 16 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 16 }}
                        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                        className="h-7 max-w-[calc(100vw-5.5rem)] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden flex flex-nowrap items-center justify-end gap-1.5 sm:gap-2 whitespace-nowrap"
                      >
                    {/* Camera Projection Presets */}
                    <div
                      className={cn(
                        "h-7 inline-flex items-center gap-0.5 p-0.5 rounded-lg border",
                        isDark
                          ? "bg-[#0e1218] border-[#252f3e]"
                          : "bg-stone-100 border-stone-200",
                      )}
                    >
                      {(
                        [
                          { id: "3d", label: "3D" },
                          { id: "top", label: "Top" },
                          { id: "front", label: "Front" },
                          { id: "side", label: "Side" },
                        ] as Array<{ id: CameraPreset; label: string }>
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => onSelectCameraPreset(p.id)}
                          className={cn(
                            "h-full px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap inline-flex items-center",
                            cameraPreset === p.id && !navPlaying
                              ? isDark
                                ? "bg-[#232c3b] text-white"
                                : "bg-stone-900 text-white"
                              : "text-stone-500 hover:text-stone-800",
                          )}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div className="h-4 w-px bg-stone-300/30 hidden sm:block" />

                    {/* Gate-to-Destination Guided Navigate Controls */}
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setGateMenuOpen((v) => !v);
                          setOccupancyOpen(false);
                        }}
                        aria-label="Select starting Gate"
                        aria-expanded={gateMenuOpen}
                        title={`Starting Gate: ${activeGateLabel}`}
                        className={cn(
                          "w-7 h-7 rounded-lg border flex items-center justify-center cursor-pointer transition-colors shrink-0",
                          gateMenuOpen || (selectedGateKey !== "auto" && gateCells.length > 0)
                            ? isDark
                              ? "bg-cyan-950/70 border-cyan-500/70 text-cyan-300"
                              : "bg-cyan-50 border-cyan-400 text-cyan-800"
                            : subtleBtnClass,
                        )}
                      >
                        <DoorOpen
                          className={cn(
                            "w-3.5 h-3.5",
                            gateCells.length === 0 ? "text-stone-400" : "text-cyan-500",
                          )}
                          strokeWidth={1.75}
                        />
                      </button>

                      <button
                        type="button"
                        disabled={!wayfindingRoute}
                        onClick={() => onStepNavigate(-1)}
                        title="Previous Step"
                        className={cn(
                          "w-7 h-7 rounded-lg border flex items-center justify-center transition-colors",
                          wayfindingRoute
                            ? cn("cursor-pointer", subtleBtnClass)
                            : "opacity-40 cursor-not-allowed border-stone-200/40",
                        )}
                      >
                        <SkipBack className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>

                      <button
                        type="button"
                        onClick={onToggleNavigate}
                        title="Navigate from Gate to Item / Area"
                        className={cn(
                          "h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors",
                          navPlaying
                            ? "bg-cyan-600 text-white shadow-2xs"
                            : isDark
                              ? "bg-[#232c3b] text-white hover:bg-[#2e3a4e]"
                              : "bg-stone-900 text-white hover:bg-stone-800",
                        )}
                      >
                        {navPlaying ? (
                          <>
                            <Pause className="w-3 h-3" strokeWidth={1.75} />
                            Pause
                          </>
                        ) : (
                          <>
                            <Navigation className="w-3 h-3" strokeWidth={1.75} />
                            Navigate
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={!wayfindingRoute}
                        onClick={() => onStepNavigate(1)}
                        title="Next Step (Floor turn or +1 Rack Level)"
                        className={cn(
                          "w-7 h-7 rounded-lg border flex items-center justify-center transition-colors",
                          wayfindingRoute
                            ? cn("cursor-pointer", subtleBtnClass)
                            : "opacity-40 cursor-not-allowed border-stone-200/40",
                        )}
                      >
                        <SkipForward className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>

                      <button
                        type="button"
                        onClick={onToggleNavSpeed}
                        title="Navigation Speed"
                        className={cn(
                          "h-7 px-2 rounded-lg border text-[10.5px] font-mono font-semibold cursor-pointer whitespace-nowrap transition-colors",
                          subtleBtnClass,
                        )}
                      >
                        {navSpeed === "slow" ? "0.5×" : "1×"}
                      </button>

                      {/* Navigate Camera Mode Selector (Auto | Top | 3rd) */}
                      <div
                        role="group"
                        aria-label="Navigate camera mode"
                        className={cn(
                          "h-7 inline-flex items-center gap-0.5 p-0.5 rounded-lg border",
                          isDark
                            ? "bg-[#0e1218] border-[#252f3e]"
                            : "bg-stone-100 border-stone-200",
                        )}
                      >
                        {(
                          [
                            {
                              id: "auto",
                              label: "Auto",
                              title: "Auto: Top-Down Overview then 3rd-Person Walk",
                            },
                            {
                              id: "top",
                              label: "Top",
                              title: "Top View: Pure 90° Blueprint Overview",
                            },
                            {
                              id: "third-person",
                              label: "3rd",
                              title: "3rd Person: Over-the-Shoulder Walk & Climb",
                            },
                          ] as Array<{
                            id: NavigateCameraMode;
                            label: string;
                            title: string;
                          }>
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => onChangeNavCameraMode(m.id)}
                            title={m.title}
                            className={cn(
                              "h-full px-1.5 rounded-md text-[10.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center",
                              navCameraMode === m.id
                                ? "bg-cyan-600 text-white"
                                : "text-stone-500 hover:text-stone-800",
                            )}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={onOpenNavPicker}
                        title="Choose Destination Item, Rack Level, or Area"
                        className={cn(
                          "w-7 h-7 rounded-lg border flex items-center justify-center cursor-pointer transition-colors",
                          subtleBtnClass,
                        )}
                      >
                        <Search className="w-3.5 h-3.5 text-cyan-500" strokeWidth={1.75} />
                      </button>
                    </div>

                    <div className="h-4 w-px bg-stone-300/30 hidden md:block" />

                    {/* Slot Status Filter */}
                    <div className="inline-flex items-center gap-1">
                      <Filter className="w-3.5 h-3.5 text-stone-400 hidden sm:block" strokeWidth={1.75} />
                      <select
                        aria-label="Filter 3D slots"
                        value={statusFilter}
                        onChange={(e) =>
                          onChangeStatusFilter(e.target.value as SlotStatusFilter)
                        }
                        className={cn(
                          "h-7 px-2 rounded-lg border text-[11px] font-medium cursor-pointer",
                          isDark
                            ? "bg-[#18202c] border-[#2c384a] text-stone-200"
                            : "bg-white border-stone-200 text-stone-700",
                        )}
                      >
                        <option value="all">All Slots</option>
                        <option value="occupied">Occupied</option>
                        <option value="empty">Empty</option>
                        <option value="quarantine">Quarantine</option>
                        <option value="reserved">Reserved</option>
                      </select>
                    </div>

                    <div className="h-4 w-px bg-stone-300/30 hidden md:block" />

                    {/* Zoom & Reset Compass */}
                    <div
                      className={cn(
                        "h-7 rounded-lg border inline-flex items-center overflow-hidden",
                        isDark
                          ? "bg-[#18202c] border-[#2c384a]"
                          : "bg-stone-50 border-stone-200",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onZoomStep("in")}
                        title="Zoom In"
                        className="w-6 h-full flex items-center justify-center hover:bg-amber-500/10 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                      <div className="w-px h-3.5 bg-stone-300/30" />
                      <button
                        type="button"
                        onClick={() => onZoomStep("out")}
                        title="Zoom Out"
                        className="w-6 h-full flex items-center justify-center hover:bg-amber-500/10 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" strokeWidth={1.75} />
                      </button>
                      <div className="w-px h-3.5 bg-stone-300/30" />
                      <button
                        type="button"
                        onClick={onResetCompass}
                        title="Reset Compass (R)"
                        className="w-6 h-full flex items-center justify-center hover:bg-amber-500/10 cursor-pointer"
                      >
                        <Compass className="w-3 h-3 text-amber-500" strokeWidth={1.75} />
                      </button>
                    </div>

                    <div className="h-4 w-px bg-stone-300/30 hidden sm:block" />

                    {/* Occupancy Drill-Down Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setOccupancyOpen((v) => !v);
                        setGateMenuOpen(false);
                      }}
                      className={cn(
                        "h-7 px-2 rounded-lg border text-[11px] font-mono font-semibold tabular-nums inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors",
                        occupancyOpen ? "border-amber-500 text-amber-500" : subtleBtnClass,
                      )}
                    >
                      <span>{occupancyStats.overallPct}% full</span>
                    </button>

                    {/* Shortcuts Cheatsheet Trigger */}
                    <button
                      type="button"
                      onClick={() => onSetShortcutsOpen(true)}
                      title="Keyboard Shortcuts (?)"
                      className={cn(
                        "w-7 h-7 rounded-lg border flex items-center justify-center cursor-pointer transition-colors",
                        subtleBtnClass,
                      )}
                    >
                      <HelpCircle className="w-3.5 h-3.5 text-stone-400 hover:text-stone-600" strokeWidth={1.75} />
                    </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </motion.div>

              {/* Stationary Right-Edge Arrow Up/Down Toggle (Fixed Size & Position) */}
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="w-px h-4 bg-stone-300/30 shrink-0" />
                <button
                  type="button"
                  onClick={() => {
                    setGateMenuOpen(false);
                    onToggleDockCollapsed();
                  }}
                  aria-label={dockCollapsed ? "Expand toolbar" : "Collapse toolbar"}
                  title={dockCollapsed ? "Expand toolbar (H)" : "Compact toolbar (H)"}
                  className={cn(
                    "w-7 h-7 rounded-lg border flex items-center justify-center cursor-pointer transition-colors shrink-0",
                    subtleBtnClass,
                  )}
                >
                  <motion.span
                    animate={{ rotate: dockCollapsed ? 0 : 180 }}
                    transition={{ type: "spring", stiffness: 380, damping: 30 }}
                    className="inline-flex items-center justify-center"
                  >
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </motion.span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </MotionConfig>

      {/* Navigate Destination Picker Modal */}
      <Modal
        isOpen={navPickerOpen}
        onClose={onCloseNavPicker}
        title="Navigate from Warehouse Gate"
      >
        <div className="space-y-3 text-xs">
          {/* Gate Origin Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-cyan-200 bg-cyan-50/70">
            <div className="flex items-center gap-2 text-cyan-900 font-semibold">
              <DoorOpen className="w-4 h-4 text-cyan-700 shrink-0" strokeWidth={1.75} />
              <span>Origin Gate</span>
            </div>
            <select
              value={selectedGateKey}
              onChange={(e) => onChangeSelectedGateKey(e.target.value)}
              className="h-7 px-2 rounded-lg border border-cyan-300 bg-white text-xs font-mono font-semibold text-cyan-950"
            >
              {gateCells.length === 0 ? (
                <option value="auto">No Gate placed on floorplan</option>
              ) : (
                <>
                  <option value="auto">Auto (Nearest Gate)</option>
                  {gateCells.map((g) => {
                    const gk = coordKey(g.col_x, g.row_y);
                    return (
                      <option key={gk} value={gk}>
                        {g.label || "GATE"} ({rowIndexToLabel(g.row_y)}
                        {String(g.col_x + 1).padStart(2, "0")})
                      </option>
                    );
                  })}
                </>
              )}
            </select>
          </div>

          {gateCells.length === 0 && (
            <div className="p-2.5 rounded-xl border border-amber-200 bg-amber-50 text-[11px] text-amber-900">
              Place at least one <strong>Gate</strong> zone in Setup to start Gate-to-target navigation.
            </div>
          )}

          {/* Search & Category Tabs */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="Search item SKU, rack bay (R-B03), level (L3), or zone..."
                className="w-full h-8 pl-8 pr-3 rounded-xl border border-stone-200 bg-stone-50 text-xs focus:outline-none focus:bg-white focus:border-cyan-600"
              />
            </div>

            <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-stone-100 border border-stone-200">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "items", label: `Items (${pickerCatalog.stockedItems.length})` },
                  { id: "racks", label: `Racks (${pickerCatalog.racks.length})` },
                  { id: "zones", label: `Zones (${pickerCatalog.zones.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPickerTab(tab.id)}
                  className={cn(
                    "py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors",
                    pickerTab === tab.id
                      ? "bg-white text-stone-900 shadow-2xs"
                      : "text-stone-500 hover:text-stone-800",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Filtered Destination Results */}
          <div className="max-h-72 overflow-y-auto divide-y divide-stone-100 border border-stone-200 rounded-xl">
            {(pickerTab === "all" || pickerTab === "items") &&
              pickerCatalog.stockedItems
                .filter((it) => {
                  const q = pickerQuery.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    it.itemCode.toLowerCase().includes(q) ||
                    it.itemName.toLowerCase().includes(q) ||
                    it.locationCode.toLowerCase().includes(q)
                  );
                })
                .slice(0, 24)
                .map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    disabled={gateCells.length === 0}
                    onClick={() => {
                      onConfirmNavigateTarget(it.target);
                      onCloseNavPicker();
                    }}
                    className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 hover:bg-cyan-50/60 disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Package className="w-3.5 h-3.5 text-emerald-600 shrink-0" strokeWidth={1.75} />
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-stone-900 truncate">
                          {it.itemCode} — {it.itemName}
                        </div>
                        <div className="text-[10.5px] font-mono text-stone-500 truncate">
                          {it.locationCode} · {it.qty} qty ({it.status})
                        </div>
                      </div>
                    </div>
                    <span className="px-1.5 py-0.5 rounded border border-stone-200 bg-stone-50 font-mono text-[10px] font-bold text-stone-700 shrink-0">
                      {it.target.level ? `L${it.target.level}` : "Zone"}
                    </span>
                  </button>
                ))}

            {(pickerTab === "all" || pickerTab === "racks") &&
              pickerCatalog.racks
                .filter((r) => {
                  const q = pickerQuery.trim().toLowerCase();
                  if (!q) return true;
                  const lbl = (r.label || "").toLowerCase();
                  const lvMatch = q.match(/^l([1-6])$/);
                  if (lvMatch) return Number(lvMatch[1]) <= (r.rack_levels || 4);
                  return lbl.includes(q);
                })
                .slice(0, 30)
                .map((r) => {
                  const rackLabel =
                    r.label ||
                    `R-${rowIndexToLabel(r.row_y)}${String(r.col_x + 1).padStart(2, "0")}`;
                  const levels = Math.min(6, Math.max(1, r.rack_levels || 4));
                  const rackNode = r.location_id
                    ? pickerCatalog.locMap.get(r.location_id)
                    : undefined;
                  const childBins = (rackNode?.children || []).filter(
                    (c) => c.location_type === "bin",
                  );

                  return (
                    <div
                      key={coordKey(r.col_x, r.row_y)}
                      className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-stone-50"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Boxes className="w-3.5 h-3.5 text-amber-600 shrink-0" strokeWidth={1.75} />
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-stone-900 truncate">
                            {rackLabel}
                          </div>
                          <div className="text-[10.5px] text-stone-500">
                            Select tier (ground L1 first, climbs 1 by 1)
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {Array.from({ length: levels }).map((_, idx) => {
                          const lv = idx + 1;
                          const matchedBin =
                            childBins.find((b) =>
                              b.code.toUpperCase().endsWith(`-L${lv}`),
                            ) || childBins[lv - 1];
                          return (
                            <button
                              key={lv}
                              type="button"
                              disabled={gateCells.length === 0}
                              onClick={() => {
                                onConfirmNavigateTarget({
                                  cell: r,
                                  level: lv,
                                  locationId: matchedBin?.id || r.location_id,
                                  locationCode: rackLabel,
                                  locationName:
                                    matchedBin?.name || `${rackLabel} · Level ${lv}`,
                                });
                                onCloseNavPicker();
                              }}
                              className="h-6 px-1.5 rounded border border-stone-200 bg-white hover:bg-cyan-600 hover:border-cyan-600 hover:text-white font-mono text-[10px] font-bold text-stone-700 disabled:opacity-40 cursor-pointer transition-colors"
                            >
                              L{lv}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

            {(pickerTab === "all" || pickerTab === "zones") &&
              pickerCatalog.zones
                .filter((z) => {
                  const q = pickerQuery.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    (z.label || "").toLowerCase().includes(q) ||
                    z.cell_type.toLowerCase().includes(q)
                  );
                })
                .slice(0, 20)
                .map((z) => {
                  const zLabel = z.label || z.cell_type.toUpperCase();
                  return (
                    <button
                      key={coordKey(z.col_x, z.row_y)}
                      type="button"
                      disabled={gateCells.length === 0}
                      onClick={() => {
                        onConfirmNavigateTarget({
                          cell: z,
                          level: null,
                          locationId: z.location_id,
                          locationCode: zLabel,
                          locationName: zLabel,
                        });
                        onCloseNavPicker();
                      }}
                      className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 hover:bg-cyan-50/60 disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <MapPin className="w-3.5 h-3.5 text-sky-600 shrink-0" strokeWidth={1.75} />
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-stone-900 truncate">
                            {zLabel}
                          </div>
                          <div className="text-[10.5px] text-stone-500">
                            {z.cell_type.toUpperCase()} · {rowIndexToLabel(z.row_y)}
                            {String(z.col_x + 1).padStart(2, "0")}
                          </div>
                        </div>
                      </div>
                      <span className="px-1.5 py-0.5 rounded border border-stone-200 bg-stone-50 font-mono text-[10px] font-bold text-stone-600 shrink-0">
                        Zone
                      </span>
                    </button>
                  );
                })}
          </div>

          <p className="text-[10.5px] text-stone-500 leading-relaxed">
            Routes walk ground pathways from the Gate to rack base L1 first, then ascend tier by tier to upper shelves.
          </p>
        </div>
      </Modal>

      {/* Shortcuts Cheatsheet Modal */}
      <Modal
        isOpen={shortcutsOpen}
        onClose={() => onSetShortcutsOpen(false)}
        title="Warehouse Spatial Shortcuts"
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-center gap-2 text-stone-500">
            <Keyboard className="w-4 h-4 text-amber-600" strokeWidth={1.75} />
            <span>Navigation & Inspection Controls</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(
              [
                ["W A S D / Arrows", "Glide across warehouse aisles"],
                ["Shift + Move", "Fast 2× corridor glide"],
                ["Click Space / Rack", "Lock grid ordinate for copy"],
                ["Double-Click Rack", "Focus isolate & cutaway occlusion"],
                ["⌘K / Ctrl+K", "Quick-jump Command Palette"],
                ["1 / 2 / 3 / 4", "3D / Top / Front / Side camera"],
                ["F", "Focus isolate selected slot"],
                ["H", "Toggle Compact / Expanded toolbar"],
                ["R", "Reset 3D compass framing"],
                ["Esc", "Clear isolation, route, or lock"],
                ["Shift + Drag (Setup)", "Rectangle fill on 2D floorplan"],
                ["Right-Click (Setup)", "Quick erase cell"],
              ] as const
            ).map(([keys, desc]) => (
              <div
                key={keys}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-stone-50"
              >
                <span className="text-stone-600">{desc}</span>
                <kbd className="px-1.5 py-0.5 rounded bg-white border border-stone-200 font-mono text-[10.5px] font-semibold text-stone-800 whitespace-nowrap">
                  {keys}
                </kbd>
              </div>
            ))}
          </div>
        </div>
      </Modal>
    </>
  );
};
