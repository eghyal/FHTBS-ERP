import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRightLeft,
  Boxes,
  FolderTree,
  LayoutGrid,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { cn } from "@/utils/format";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useTheme } from "@/shared/contexts/ThemeContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { hasGodMode } from "@/utils/permissions";
import { PageHeader } from "@/shared/components/PageHeader";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Modal } from "@/shared/ui/Modal";
import { Warehouse3DCanvas } from "@/features/inventory/components/warehouse/Warehouse3DCanvas";
import { BlueprintDesigner2D } from "@/features/inventory/components/warehouse/BlueprintDesigner2D";
import { StockInspectorDrawer } from "@/features/inventory/components/warehouse/StockInspectorDrawer";
import {
  SpatialOverlays,
  type NavigateTargetSelection,
} from "@/features/inventory/components/warehouse/SpatialOverlays";
import {
  SpatialCommandPalette,
  type PaletteTargetItem,
} from "@/features/inventory/components/warehouse/SpatialCommandPalette";
import {
  computeAisleWayfindingRoute,
  computeRackUtilizationRows,
  resolveLocationToNavigationTarget,
  rowIndexToLabel,
} from "@/features/inventory/components/warehouse/spatialRouting";
import type {
  WarehouseNavSystem,
  WarehouseObstacleCollider,
} from "@/features/inventory/components/warehouse/warehouseNavMesh";
import {
  coordKey,
  flattenLocations,
  type BinStatusMetric,
  type BreadcrumbNode,
  type CameraPreset,
  type FloorHoverCoord,
  type FocusIsolationTarget,
  type LocationContentRow,
  type LocationTreeNode,
  type MasterItemOption,
  type NavSpeed,
  type NavigateCameraMode,
  type NavigateSequenceStage,
  type NavigationWaypoint,
  type RackOrientation,
  type RackUtilizationRow,
  type SlotStatusFilter,
  type SpatialViewSettings,
  type Warehouse3DHandle,
  type WarehouseLayoutCell,
  type WarehouseLayoutData,
  type WarehouseSummary,
  type WayfindingRoute,
  type WayfindingSourceType,
} from "@/features/inventory/components/warehouse/types";

type SmartPanelView = "setup" | "stock";

const VIEW_SETTINGS_STORAGE_KEY = "erp_warehouse_spatial_settings_v1";

const DEFAULT_VIEW_SETTINGS: SpatialViewSettings = {
  materialMode: "standard",
  tierSlice: null,
  showLabels: true,
  showShadows: true,
  cutawayEnabled: true,
  showNavMesh: false,
};

function loadInitialViewSettings(): SpatialViewSettings {
  try {
    const raw = localStorage.getItem(VIEW_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_VIEW_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      materialMode: parsed.materialMode === "heatmap" ? "heatmap" : "standard",
      tierSlice:
        typeof parsed.tierSlice === "number" &&
        parsed.tierSlice >= 1 &&
        parsed.tierSlice <= 6
          ? parsed.tierSlice
          : null,
      showLabels:
        typeof parsed.showLabels === "boolean" ? parsed.showLabels : true,
      showShadows:
        typeof parsed.showShadows === "boolean" ? parsed.showShadows : true,
      cutawayEnabled:
        typeof parsed.cutawayEnabled === "boolean"
          ? parsed.cutawayEnabled
          : true,
      showNavMesh:
        typeof parsed.showNavMesh === "boolean" ? parsed.showNavMesh : false,
    };
  } catch {
    return DEFAULT_VIEW_SETTINGS;
  }
}

const DISPOSAL_REASONS = [
  "QUALITY_DEFECT",
  "CORROSION_DAMAGE",
  "EXPIRED_SHELF_LIFE",
  "BEYOND_REPAIR",
  "OBSOLETE_WRITE_OFF",
];

const DEFAULT_LAYOUT: WarehouseLayoutData = {
  id: "WLY-MAIN",
  warehouse_id: "MAIN",
  name: "Main Architectural Racking Layout",
  grid_cols: 12,
  grid_rows: 8,
  cell_size_m: 2.4,
  default_rack_levels: 4,
};

export default function WarehouseExplorerPage() {
  const { user } = useAuth();
  const { isDark } = useTheme();
  const { showToast } = useToast();

  const roleUpper = String(user?.role || "").toUpperCase();
  const isGod = hasGodMode(user);
  const canManageFolders =
    isGod || ["WAREHOUSE", "FC", "ADMIN"].includes(roleUpper);
  const canDisposeOrReleaseQuarantine =
    isGod || ["QA_QC", "FC", "ADMIN"].includes(roleUpper);

  const [panelView, setPanelView] = useState<SmartPanelView>("setup");

  const [warehouses, setWarehouses] = useState<WarehouseSummary[]>([]);
  const [activeWarehouseId, setActiveWarehouseId] = useState<string>("MAIN");
  const [layoutLoading, setLayoutLoading] = useState<boolean>(true);
  const [savingBlueprint, setSavingBlueprint] = useState<boolean>(false);

  const [savedLayout, setSavedLayout] = useState<WarehouseLayoutData>(DEFAULT_LAYOUT);
  const [savedCells, setSavedCells] = useState<WarehouseLayoutCell[]>([]);

  const [draftLayout, setDraftLayout] = useState<WarehouseLayoutData>(DEFAULT_LAYOUT);
  const [draftCells, setDraftCells] = useState<WarehouseLayoutCell[]>([]);
  const [draftDirty, setDraftDirty] = useState<boolean>(false);
  const [undoStack, setUndoStack] = useState<
    Array<{ layout: WarehouseLayoutData; cells: WarehouseLayoutCell[] }>
  >([]);

  const [binMetrics, setBinMetrics] = useState<Record<string, BinStatusMetric>>({});
  const [tree, setTree] = useState<LocationTreeNode[]>([]);

  // 3D Viewport & Gate-to-Target Navigation State
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>("3d");
  const [presetTrigger, setPresetTrigger] = useState<number>(0);
  const [navPlaying, setNavPlaying] = useState<boolean>(false);
  const [navSpeed, setNavSpeed] = useState<NavSpeed>("normal");
  const [navCameraMode, setNavCameraMode] = useState<NavigateCameraMode>("auto");
  const [navStage, setNavStage] = useState<NavigateSequenceStage | null>(null);
  const [navOrbitOverride, setNavOrbitOverride] = useState<boolean>(false);
  const [navSkipTo3PSignal, setNavSkipTo3PSignal] = useState<number>(0);
  const [navResetCamSignal, setNavResetCamSignal] = useState<number>(0);
  const [navStepSignal, setNavStepSignal] = useState<{
    dir: 1 | -1;
    seq: number;
    targetIndex?: number;
  }>({ dir: 1, seq: 0 });
  const [navWaypoint, setNavWaypoint] = useState<{
    index: number;
    total: number;
    current: NavigationWaypoint | null;
    stepIndex: number;
  }>({
    index: 0,
    total: 0,
    current: null,
    stepIndex: 0,
  });
  const [selectedGateKey, setSelectedGateKey] = useState<string>("auto");
  const [navPickerOpen, setNavPickerOpen] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<SlotStatusFilter>("all");
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [focusedLocationId, setFocusedLocationId] = useState<string | null>(null);

  // High-Grade Spatial Map Controls
  const canvasRef = useRef<Warehouse3DHandle | null>(null);
  const navContextRef = useRef<{
    navSystem: WarehouseNavSystem | null;
    colliders: WarehouseObstacleCollider[];
  }>({ navSystem: null, colliders: [] });
  const [viewSettings, setViewSettings] = useState<SpatialViewSettings>(
    loadInitialViewSettings,
  );
  const [isolatedTarget, setIsolatedTarget] =
    useState<FocusIsolationTarget | null>(null);
  const [wayfindingRoute, setWayfindingRoute] =
    useState<WayfindingRoute | null>(null);
  const [floorHoverCoord, setFloorHoverCoord] =
    useState<FloorHoverCoord | null>(null);
  const [lockedFloorCoord, setLockedFloorCoord] =
    useState<FloorHoverCoord | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);

  // Selection & Stock State
  const [selectedLocationId, setSelectedLocationId] = useState<string>("MAIN");
  const [selectedCellKey, setSelectedCellKey] = useState<string | null>(null);
  const [selectedLevel, setSelectedLevel] = useState<number | null>(null);
  const [rackEditorCellKey, setRackEditorCellKey] = useState<string | null>(null);
  const [contentsLoading, setContentsLoading] = useState<boolean>(false);
  const [currentLocation, setCurrentLocation] = useState<LocationTreeNode | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbNode[]>([]);
  const [items, setItems] = useState<LocationContentRow[]>([]);
  const [totalItems, setTotalItems] = useState<number>(0);

  // Unified Search
  const [searchInput, setSearchInput] = useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");
  const [masterItems, setMasterItems] = useState<MasterItemOption[]>([]);

  // Transfer Modal
  const [transferModal, setTransferModal] = useState<{
    open: boolean;
    row: LocationContentRow | null;
  }>({ open: false, row: null });
  const [transferForm, setTransferForm] = useState({
    to_location_id: "LOC-MAIN-STORAGE",
    qty: "1",
    reference_no: "",
    reason_code: "INTERNAL_RELOCATION",
  });
  const [submittingTransfer, setSubmittingTransfer] = useState(false);

  // Dispose Modal
  const [disposeModal, setDisposeModal] = useState<{
    open: boolean;
    row: LocationContentRow | null;
  }>({ open: false, row: null });
  const [disposeForm, setDisposeForm] = useState({
    movement_type: "SCRAP" as "SCRAP" | "DISPOSE",
    qty: "1",
    reason_code: "QUALITY_DEFECT",
    reference_no: "",
  });
  const [submittingDispose, setSubmittingDispose] = useState(false);

  // Register Serialized Unit Modal
  const [instanceModalOpen, setInstanceModalOpen] = useState(false);
  const [instanceForm, setInstanceForm] = useState({
    item_id: "",
    serial_number: "",
    asset_code: "",
    location_id: "LOC-MAIN-STORAGE",
    reference_no: "",
  });
  const [submittingInstance, setSubmittingInstance] = useState(false);

  const flatLocations = useMemo(() => flattenLocations(tree), [tree]);

  const selectedCell = useMemo(() => {
    if (!selectedCellKey) return null;
    return (
      draftCells.find((c) => coordKey(c.col_x, c.row_y) === selectedCellKey) ||
      null
    );
  }, [draftCells, selectedCellKey]);

  const rackEditorCell = useMemo(() => {
    if (!rackEditorCellKey) return null;
    return (
      draftCells.find(
        (c) =>
          coordKey(c.col_x, c.row_y) === rackEditorCellKey &&
          c.cell_type === "rack",
      ) || null
    );
  }, [draftCells, rackEditorCellKey]);

  const isUnsavedDraftSlot = useMemo(() => {
    if (!selectedCell) return false;
    if (
      selectedCell.cell_type === "aisle" ||
      selectedCell.cell_type === "pathway" ||
      selectedCell.cell_type === "empty"
    ) {
      return false;
    }
    return !selectedCell.location_id;
  }, [selectedCell]);

  const gateCells = useMemo(
    () => draftCells.filter((c) => c.cell_type === "gate"),
    [draftCells],
  );

  useEffect(() => {
    if (
      selectedGateKey !== "auto" &&
      !gateCells.some((g) => coordKey(g.col_x, g.row_y) === selectedGateKey)
    ) {
      setSelectedGateKey("auto");
    }
  }, [gateCells, selectedGateKey]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 220);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    try {
      localStorage.setItem(
        VIEW_SETTINGS_STORAGE_KEY,
        JSON.stringify(viewSettings),
      );
    } catch {
      // ignore storage quota
    }
  }, [viewSettings]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((o) => !o);
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      if (e.key === "Escape") {
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
        } else if (navPickerOpen) {
          setNavPickerOpen(false);
        } else if (shortcutsOpen) {
          setShortcutsOpen(false);
        } else if (rackEditorCellKey) {
          setRackEditorCellKey(null);
        } else if (wayfindingRoute) {
          setNavPlaying(false);
          setWayfindingRoute(null);
        } else if (isolatedTarget) {
          setIsolatedTarget(null);
        } else if (lockedFloorCoord) {
          setLockedFloorCoord(null);
        }
        return;
      }

      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
        return;
      }
      if (e.key === "h" || e.key === "H") {
        setDockCollapsed((prev) => !prev);
      } else if (e.key === "r" || e.key === "R") {
        if (navPlaying && navStage === "third-person" && navOrbitOverride) {
          setNavResetCamSignal((n) => n + 1);
        } else {
          setNavPlaying(false);
          setCameraPreset("3d");
          setPresetTrigger((n) => n + 1);
        }
      } else if (e.key === "f" || e.key === "F") {
        if (selectedCell) {
          const key = coordKey(selectedCell.col_x, selectedCell.row_y);
          setIsolatedTarget((prev) =>
            prev?.cellKey === key && prev?.level === selectedLevel
              ? null
              : {
                  cellKey: key,
                  level: selectedLevel,
                  locationId: selectedLocationId,
                  locationCode:
                    currentLocation?.code || selectedCell.label || "SLOT",
                  locationName:
                    currentLocation?.name || selectedCell.label || "Warehouse Slot",
                },
          );
        }
      } else if (e.key === "1") {
        setNavPlaying(false);
        setCameraPreset("3d");
        setPresetTrigger((n) => n + 1);
      } else if (e.key === "2") {
        setNavPlaying(false);
        setCameraPreset("top");
        setPresetTrigger((n) => n + 1);
      } else if (e.key === "3") {
        setNavPlaying(false);
        setCameraPreset("front");
        setPresetTrigger((n) => n + 1);
      } else if (e.key === "4") {
        setNavPlaying(false);
        setCameraPreset("side");
        setPresetTrigger((n) => n + 1);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    commandPaletteOpen,
    currentLocation,
    isolatedTarget,
    lockedFloorCoord,
    navOrbitOverride,
    navPickerOpen,
    navPlaying,
    navStage,
    rackEditorCellKey,
    selectedCell,
    selectedLevel,
    selectedLocationId,
    shortcutsOpen,
    wayfindingRoute,
  ]);

  const fetchLayoutsList = useCallback(async () => {
    try {
      const res = await apiFetch("/api/warehouse/layouts", {}, user?.username);
      if (res.ok && Array.isArray(res.data?.warehouses)) {
        setWarehouses(res.data.warehouses);
      }
    } catch {
      // fallback to MAIN
    }
  }, [user?.username]);

  const fetchLayout = useCallback(
    async (warehouseId = activeWarehouseId) => {
      setLayoutLoading(true);
      try {
        const res = await apiFetch(
          `/api/warehouse/layouts/${encodeURIComponent(warehouseId)}`,
          {},
          user?.username,
        );
        if (res.ok && res.data) {
          const loadedLayout: WarehouseLayoutData = res.data.layout || DEFAULT_LAYOUT;
          const loadedCells: WarehouseLayoutCell[] = Array.isArray(res.data.cells)
            ? res.data.cells
            : [];
          setSavedLayout(loadedLayout);
          setSavedCells(loadedCells);
          setDraftLayout(loadedLayout);
          setDraftCells(loadedCells);
          setDraftDirty(false);
          setUndoStack([]);
          setBinMetrics(res.data.binMetrics || {});
          setTree(Array.isArray(res.data.tree) ? res.data.tree : []);
        } else if (res.error) {
          showToast(res.error, "error");
        }
      } catch {
        showToast("Failed to load 3D warehouse layout", "error");
      } finally {
        setLayoutLoading(false);
      }
    },
    [activeWarehouseId, showToast, user?.username],
  );

  const fetchContents = useCallback(async () => {
    if (!selectedLocationId) return;
    setContentsLoading(true);
    try {
      const params = new URLSearchParams({
        page: "1",
        limit: "50",
        include_descendants: "true",
        include_empty: "false",
      });
      if (debouncedSearch) params.set("search", debouncedSearch);

      const res = await apiFetch(
        `/api/warehouse/locations/${encodeURIComponent(selectedLocationId)}/contents?${params.toString()}`,
        {},
        user?.username,
      );
      if (res.ok && res.data) {
        setCurrentLocation(res.data.location || null);
        setBreadcrumbs(res.data.breadcrumbs || []);
        setItems(res.data.items || []);
        setTotalItems(Number(res.data.total || 0));
      } else if (res.status === 404 && selectedLocationId !== activeWarehouseId) {
        setSelectedLocationId(activeWarehouseId);
      }
    } catch {
      showToast("Failed to load location inventory", "error");
    } finally {
      setContentsLoading(false);
    }
  }, [activeWarehouseId, debouncedSearch, selectedLocationId, showToast, user?.username]);

  const loadMasterItems = useCallback(async () => {
    try {
      const res = await apiFetch("/api/items", {}, user?.username);
      if (res.ok) {
        const list = Array.isArray(res.data)
          ? res.data
          : Array.isArray(res.data?.items)
            ? res.data.items
            : [];
        setMasterItems(list);
      }
    } catch {
      // background fetch
    }
  }, [user?.username]);

  useEffect(() => {
    fetchLayoutsList();
    loadMasterItems();
  }, [fetchLayoutsList, loadMasterItems]);

  useEffect(() => {
    fetchLayout(activeWarehouseId);
  }, [activeWarehouseId, fetchLayout]);

  useEffect(() => {
    fetchContents();
  }, [fetchContents]);

  const refreshAll = useCallback(async () => {
    await Promise.all([fetchLayout(activeWarehouseId), fetchContents()]);
  }, [activeWarehouseId, fetchContents, fetchLayout]);

  const handleDraftChange = useCallback(
    (
      nextLayout: WarehouseLayoutData,
      nextCells: WarehouseLayoutCell[],
      recordHistory = true,
    ) => {
      if (recordHistory) {
        setUndoStack((prev) => [
          ...prev.slice(-14),
          {
            layout: { ...draftLayout },
            cells: draftCells.map((c) => ({ ...c })),
          },
        ]);
      }
      setDraftLayout(nextLayout);
      setDraftCells(nextCells);
      setDraftDirty(true);
    },
    [draftCells, draftLayout],
  );

  const handleUndoDraft = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setDraftLayout(prev.layout);
    setDraftCells(prev.cells);
    setDraftDirty(true);
  };

  const handleResetDraft = () => {
    setDraftLayout(savedLayout);
    setDraftCells(savedCells);
    setDraftDirty(false);
    setUndoStack([]);
  };

  const studioStats = useMemo(() => {
    let rackCount = 0;
    let totalBins = 0;
    let occupiedBins = 0;
    let totalQty = 0;

    for (const c of draftCells) {
      if (c.cell_type === "rack") {
        rackCount++;
        totalBins += c.rack_levels || draftLayout.default_rack_levels || 4;
      }
    }

    for (const metric of Object.values(binMetrics)) {
      if (metric.location_type === "bin" && metric.total_qty > 0) {
        occupiedBins++;
      }
      if (
        metric.location_type === "bin" ||
        metric.location_type === "zone" ||
        metric.location_type === "incoming" ||
        metric.location_type === "quarantine" ||
        metric.location_type === "wip" ||
        metric.location_type === "staging"
      ) {
        totalQty += metric.total_qty || 0;
      }
    }

    return { rackCount, totalBins, occupiedBins, totalQty };
  }, [binMetrics, draftCells, draftLayout.default_rack_levels]);

  const occupancyStats = useMemo(
    () =>
      computeRackUtilizationRows(draftLayout, draftCells, binMetrics, tree),
    [binMetrics, draftCells, draftLayout, tree],
  );

  const handleSearchJump = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim().toLowerCase();
    if (!q) return;
    const matchLoc = flatLocations.find(
      ({ node }) =>
        node.code.toLowerCase().includes(q) ||
        node.name.toLowerCase().includes(q),
    );
    if (matchLoc) {
      setSelectedLocationId(matchLoc.node.id);
      setFocusedLocationId(matchLoc.node.id);
      setPanelView("stock");
      return;
    }
    const matchBin = Object.values(binMetrics).find(
      (m) =>
        m.top_item_code?.toLowerCase().includes(q) ||
        m.top_item_name?.toLowerCase().includes(q),
    );
    if (matchBin) {
      setSelectedLocationId(matchBin.location_id);
      setFocusedLocationId(matchBin.location_id);
      setPanelView("stock");
    } else {
      setPanelView("stock");
    }
  };

  const resolveLevelLocationId = useCallback(
    (rackLocationId: string, level: number | null): string => {
      if (level === null) return rackLocationId;
      const suffix = `-L${level}`;
      const match = flatLocations.find(
        ({ node }) =>
          node.parent_id === rackLocationId && node.code.endsWith(suffix),
      );
      return match ? match.node.id : rackLocationId;
    },
    [flatLocations],
  );

  const handleSelect3DSlot = useCallback(
    (payload: {
      cell: WarehouseLayoutCell;
      level: number | null;
      locationId: string | null;
      locationCode: string;
      locationName: string;
    }) => {
      const key = coordKey(payload.cell.col_x, payload.cell.row_y);
      setSelectedCellKey(key);
      setSelectedLevel(payload.level);
      if (payload.locationId) {
        setSelectedLocationId(payload.locationId);
      } else if (payload.cell.location_id) {
        setSelectedLocationId(payload.cell.location_id);
      } else {
        setSelectedLocationId(activeWarehouseId);
      }
      setPanelView("stock");
    },
    [activeWarehouseId],
  );

  const lockCoordFromCellKey = useCallback(
    (key: string, level: number | null = null) => {
      const [colStr, rowStr] = key.split(":");
      const colX = Number(colStr);
      const rowY = Number(rowStr);
      if (Number.isFinite(colX) && Number.isFinite(rowY)) {
        setLockedFloorCoord({
          colX,
          rowY,
          rowLabel: rowIndexToLabel(rowY),
          level,
        });
      }
    },
    [],
  );

  const handleSelectRackCorner = useCallback(
    (cell: WarehouseLayoutCell) => {
      const key = coordKey(cell.col_x, cell.row_y);
      setSelectedCellKey(key);
      setSelectedLevel(null);
      lockCoordFromCellKey(key, null);
      if (cell.location_id) {
        setSelectedLocationId(cell.location_id);
      }
      setRackEditorCellKey(key);
    },
    [lockCoordFromCellKey],
  );

  const handleUpdateRackParams = useCallback(
    (
      cellKey: string,
      patch: {
        rack_levels?: number;
        orientation?: RackOrientation;
        label?: string;
      },
    ) => {
      if (!canManageFolders) return;
      const isTypingLabelOnly =
        patch.label !== undefined &&
        patch.rack_levels === undefined &&
        patch.orientation === undefined;
      const nextCells = draftCells.map((c) => {
        if (coordKey(c.col_x, c.row_y) !== cellKey || c.cell_type !== "rack") {
          return c;
        }
        return {
          ...c,
          ...(patch.rack_levels !== undefined
            ? { rack_levels: Math.min(6, Math.max(1, patch.rack_levels)) }
            : {}),
          ...(patch.orientation !== undefined
            ? { orientation: patch.orientation }
            : {}),
          ...(patch.label !== undefined ? { label: patch.label } : {}),
        };
      });
      handleDraftChange(draftLayout, nextCells, !isTypingLabelOnly);
      if (wayfindingRoute && !isTypingLabelOnly) {
        const destCell = nextCells.find(
          (c) => coordKey(c.col_x, c.row_y) === wayfindingRoute.targetCellKey,
        );
        if (destCell) {
          const updatedRoute = computeAisleWayfindingRoute({
            layout: draftLayout,
            cells: nextCells,
            sourceType: wayfindingRoute.sourceType,
            preferredSourceCellKey: wayfindingRoute.sourceCellKey,
            targetCell: destCell,
            targetCode:
              destCell.cell_type === "rack"
                ? destCell.label || wayfindingRoute.targetCode
                : wayfindingRoute.targetCode,
            targetLevel: wayfindingRoute.targetLevel,
            navSystem: navContextRef.current.navSystem,
            obstacleColliders: navContextRef.current.colliders,
          });
          if (updatedRoute) {
            setWayfindingRoute(updatedRoute);
          }
        }
      }
    },
    [
      canManageFolders,
      draftCells,
      draftLayout,
      handleDraftChange,
      wayfindingRoute,
    ],
  );

  const handleSelectLevelTab = (level: number | null) => {
    setSelectedLevel(level);
    if (selectedCell) {
      setLockedFloorCoord({
        colX: selectedCell.col_x,
        rowY: selectedCell.row_y,
        rowLabel: rowIndexToLabel(selectedCell.row_y),
        level,
      });
    }
    if (selectedCell?.location_id) {
      const targetId = resolveLevelLocationId(selectedCell.location_id, level);
      setSelectedLocationId(targetId);
      setFocusedLocationId(targetId);
    }
  };

  const handleInspectSavedCell = (cell: WarehouseLayoutCell) => {
    setSelectedCellKey(coordKey(cell.col_x, cell.row_y));
    setSelectedLevel(null);
    setLockedFloorCoord({
      colX: cell.col_x,
      rowY: cell.row_y,
      rowLabel: rowIndexToLabel(cell.row_y),
      level: null,
    });
    if (cell.location_id) {
      setSelectedLocationId(cell.location_id);
      setFocusedLocationId(cell.location_id);
    }
    setPanelView("stock");
  };

  const handleFocusSlot = useCallback(
    (target: FocusIsolationTarget) => {
      setNavPlaying(false);
      setSelectedCellKey(target.cellKey);
      setSelectedLevel(target.level);
      lockCoordFromCellKey(target.cellKey, target.level);
      if (target.locationId) {
        setSelectedLocationId(target.locationId);
      }
      setIsolatedTarget(target);
      setPanelView("stock");
    },
    [lockCoordFromCellKey],
  );

  const handleComputeRoute = useCallback(
    (
      sourceType: WayfindingSourceType,
      options?: {
        targetCell?: WarehouseLayoutCell;
        targetCode?: string;
        targetLevel?: number | null;
        startPlayback?: boolean;
        preferredGateKey?: string;
      },
    ) => {
      const destCell = options?.targetCell ?? selectedCell;
      if (!destCell) {
        showToast("Select a rack or zone slot first", "info");
        return null;
      }
      const destCode =
        options?.targetCode ??
        currentLocation?.code ??
        destCell.label ??
        "TARGET";
      const destLevel =
        options?.targetLevel !== undefined ? options.targetLevel : selectedLevel;
      const route = computeAisleWayfindingRoute({
        layout: draftLayout,
        cells: draftCells,
        sourceType,
        preferredSourceCellKey:
          sourceType === "gate"
            ? (options?.preferredGateKey ?? selectedGateKey)
            : undefined,
        targetCell: destCell,
        targetCode: destCode,
        targetLevel: destLevel,
        navSystem: navContextRef.current.navSystem,
        obstacleColliders: navContextRef.current.colliders,
      });
      if (!route) {
        showToast(
          sourceType === "gate"
            ? gateCells.length === 0
              ? "No Gate entrance placed on floorplan. Add a Gate in Setup first."
              : "No connected green Pathway corridor reaches this target from the Gate."
            : `No connected green Pathway links the ${
                sourceType === "incoming"
                  ? "Incoming"
                  : sourceType === "serviceable"
                    ? "Serviceable"
                    : "Staging"
              } zone to this target.`,
          sourceType === "gate" ? "info" : "error",
        );
        return null;
      }
      setWayfindingRoute(route);
      if (options?.startPlayback) {
        setNavPlaying(true);
      } else {
        setNavPlaying(false);
        if (route.worldPoints.length > 0) {
          const mid = route.worldPoints[Math.floor(route.worldPoints.length / 2)];
          canvasRef.current?.focusWorldPoint(mid[0], 0.8, mid[2], 14);
        }
      }
      return route;
    },
    [
      currentLocation,
      draftCells,
      draftLayout,
      selectedCell,
      selectedGateKey,
      selectedLevel,
      showToast,
    ],
  );

  const handleToggleNavigate = useCallback(() => {
    if (navPlaying) {
      setNavPlaying(false);
      return;
    }
    if (gateCells.length === 0) {
      showToast(
        "No Gate entrance placed on floorplan. Add a Gate in Setup first.",
        "info",
      );
      return;
    }
    if (wayfindingRoute) {
      if (wayfindingRoute.sourceType === "gate") {
        setNavPlaying(true);
        return;
      }
      const destCell = draftCells.find(
        (c) => coordKey(c.col_x, c.row_y) === wayfindingRoute.targetCellKey,
      );
      if (destCell) {
        handleComputeRoute("gate", {
          targetCell: destCell,
          targetCode: wayfindingRoute.targetCode,
          targetLevel: wayfindingRoute.targetLevel,
          startPlayback: true,
        });
        return;
      }
    }
    if (
      selectedCell &&
      selectedCell.cell_type !== "gate" &&
      selectedCell.cell_type !== "pathway" &&
      selectedCell.cell_type !== "aisle" &&
      selectedCell.cell_type !== "empty"
    ) {
      handleComputeRoute("gate", {
        targetCell: selectedCell,
        targetCode: currentLocation?.code || selectedCell.label || "TARGET",
        targetLevel:
          selectedLevel ?? (selectedCell.cell_type === "rack" ? 1 : null),
        startPlayback: true,
      });
      return;
    }
    setNavPickerOpen(true);
  }, [
    currentLocation?.code,
    draftCells,
    gateCells.length,
    handleComputeRoute,
    navPlaying,
    selectedCell,
    selectedLevel,
    showToast,
    wayfindingRoute,
  ]);

  const handleConfirmNavigateTarget = useCallback(
    (target: NavigateTargetSelection) => {
      if (gateCells.length === 0) {
        showToast(
          "No Gate entrance placed on floorplan. Add a Gate in Setup first.",
          "info",
        );
        return;
      }
      const key = coordKey(target.cell.col_x, target.cell.row_y);
      const effectiveLevel =
        target.cell.cell_type === "rack" ? (target.level ?? 1) : null;
      setSelectedCellKey(key);
      setSelectedLevel(effectiveLevel);
      lockCoordFromCellKey(key, effectiveLevel);
      if (target.locationId) {
        setSelectedLocationId(target.locationId);
        setFocusedLocationId(target.locationId);
      } else if (target.cell.location_id) {
        setSelectedLocationId(target.cell.location_id);
        setFocusedLocationId(target.cell.location_id);
      }
      setIsolatedTarget(null);
      setNavPickerOpen(false);
      handleComputeRoute("gate", {
        targetCell: target.cell,
        targetCode: target.locationCode,
        targetLevel: effectiveLevel,
        startPlayback: true,
      });
    },
    [gateCells.length, handleComputeRoute, lockCoordFromCellKey, showToast],
  );

  const handleNavigateToStockRow = useCallback(
    (row: LocationContentRow) => {
      if (gateCells.length === 0) {
        showToast(
          "No Gate entrance placed on floorplan. Add a Gate in Setup first.",
          "info",
        );
        return;
      }
      const target = resolveLocationToNavigationTarget(
        row.location_id,
        row.location_code,
        draftCells,
        tree,
      );
      if (!target) {
        showToast(
          "This item's storage location is not placed on the 2D/3D floorplan yet.",
          "info",
        );
        return;
      }
      const key = coordKey(target.cell.col_x, target.cell.row_y);
      const effectiveLevel =
        target.cell.cell_type === "rack" ? (target.level ?? 1) : null;
      setSelectedCellKey(key);
      setSelectedLevel(effectiveLevel);
      lockCoordFromCellKey(key, effectiveLevel);
      if (target.locationId) {
        setSelectedLocationId(target.locationId);
        setFocusedLocationId(target.locationId);
      } else if (target.cell.location_id) {
        setSelectedLocationId(target.cell.location_id);
        setFocusedLocationId(target.cell.location_id);
      }
      setIsolatedTarget(null);
      handleComputeRoute("gate", {
        targetCell: target.cell,
        targetCode: target.locationCode,
        targetLevel: effectiveLevel,
        startPlayback: true,
      });
    },
    [
      draftCells,
      gateCells.length,
      handleComputeRoute,
      lockCoordFromCellKey,
      showToast,
      tree,
    ],
  );

  const handleChangeSelectedGateKey = useCallback(
    (nextKey: string) => {
      setSelectedGateKey(nextKey);
      if (wayfindingRoute && wayfindingRoute.sourceType === "gate") {
        const destCell = draftCells.find(
          (c) => coordKey(c.col_x, c.row_y) === wayfindingRoute.targetCellKey,
        );
        if (destCell) {
          handleComputeRoute("gate", {
            targetCell: destCell,
            targetCode: wayfindingRoute.targetCode,
            targetLevel: wayfindingRoute.targetLevel,
            startPlayback: navPlaying,
            preferredGateKey: nextKey,
          });
        }
      }
    },
    [draftCells, handleComputeRoute, navPlaying, wayfindingRoute],
  );

  const handleJumpToRack = useCallback(
    (row: RackUtilizationRow) => {
      setNavPlaying(false);
      setSelectedCellKey(row.cellKey);
      setSelectedLevel(null);
      lockCoordFromCellKey(row.cellKey, null);
      if (row.locationId) {
        setSelectedLocationId(row.locationId);
      }
      setIsolatedTarget({
        cellKey: row.cellKey,
        level: null,
        locationId: row.locationId,
        locationCode: row.label,
        locationName: row.label,
      });
      setPanelView("stock");
    },
    [lockCoordFromCellKey],
  );

  const handleSelectPaletteTarget = useCallback(
    (item: PaletteTargetItem) => {
      if (item.kind === "action") {
        if (item.actionId === "heatmap") {
          setViewSettings((prev) => ({
            ...prev,
            materialMode: prev.materialMode === "heatmap" ? "standard" : "heatmap",
          }));
        } else if (item.actionId === "reset") {
          setNavPlaying(false);
          setCameraPreset("3d");
          setPresetTrigger((n) => n + 1);
        } else if (item.actionId === "navigate") {
          setNavPickerOpen(true);
        }
        return;
      }

      if (item.cell) {
        handleFocusSlot({
          cellKey: coordKey(item.cell.col_x, item.cell.row_y),
          level: item.level ?? null,
          locationId: item.locationId ?? null,
          locationCode: item.locationCode || item.title,
          locationName: item.locationName || item.title,
        });
      } else {
        setSearchInput(item.title.split(" — ")[0] || item.title);
        setPanelView("stock");
      }
    },
    [handleFocusSlot],
  );

  const handleSaveBlueprint = async (): Promise<boolean> => {
    setSavingBlueprint(true);
    try {
      const outCells = draftCells.filter(
        (c) =>
          c.col_x >= 0 &&
          c.col_x < draftLayout.grid_cols &&
          c.row_y >= 0 &&
          c.row_y < draftLayout.grid_rows &&
          c.cell_type !== "empty",
      );
      const res = await apiFetch(
        `/api/warehouse/layouts/${encodeURIComponent(activeWarehouseId)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            name: draftLayout.name || "Main Architectural Racking Layout",
            grid_cols: draftLayout.grid_cols,
            grid_rows: draftLayout.grid_rows,
            cell_size_m: draftLayout.cell_size_m,
            default_rack_levels: draftLayout.default_rack_levels,
            cells: outCells,
          }),
        },
        user?.username,
      );
      if (res.ok && res.data) {
        const nextLayout: WarehouseLayoutData = res.data.layout || draftLayout;
        const nextCells: WarehouseLayoutCell[] = Array.isArray(res.data.cells)
          ? res.data.cells
          : outCells;
        setSavedLayout(nextLayout);
        setSavedCells(nextCells);
        setDraftLayout(nextLayout);
        setDraftCells(nextCells);
        setDraftDirty(false);
        setUndoStack([]);
        setBinMetrics(res.data.binMetrics || {});
        setTree(Array.isArray(res.data.tree) ? res.data.tree : []);

        if (selectedCellKey) {
          const updatedCell = nextCells.find(
            (c) => coordKey(c.col_x, c.row_y) === selectedCellKey,
          );
          if (updatedCell?.location_id) {
            setSelectedLocationId(updatedCell.location_id);
          }
        }

        const s = res.data.syncSummary;
        showToast(
          s
            ? `Layout synced (${s.created} created, ${s.updated} updated, ${s.removed} archived)`
            : "Warehouse layout synced to ERP",
          "success",
        );
        await fetchContents();
        return true;
      } else {
        showToast(res.error || "Failed to sync warehouse layout", "error");
        return false;
      }
    } catch {
      showToast("Error saving warehouse layout", "error");
      return false;
    } finally {
      setSavingBlueprint(false);
    }
  };

  const handlePutAwayIntoSlot = async (payload: {
    sourceRow: LocationContentRow;
    targetLocationId: string;
    qty: number;
  }) => {
    try {
      const res = await apiFetch(
        "/api/warehouse/locations/transfer",
        {
          method: "POST",
          body: JSON.stringify({
            item_id: payload.sourceRow.item_id,
            from_location_id: payload.sourceRow.location_id,
            to_location_id: payload.targetLocationId,
            qty: payload.qty,
            serial_or_lot_id: payload.sourceRow.serial_or_lot_id || undefined,
            reference_no: `PUT-${Date.now().toString(36).toUpperCase().slice(-6)}`,
            reason_code: "RACK_PUT_AWAY",
            grn_id: payload.sourceRow.grn_id || undefined,
          }),
        },
        user?.username,
      );
      if (res.ok) {
        showToast(
          `Put away ${payload.qty} ${payload.sourceRow.uom} of ${payload.sourceRow.item_code}`,
          "success",
        );
        await refreshAll();
      } else {
        showToast(res.error || "Put-away rejected", "error");
      }
    } catch {
      showToast("Failed to process put-away", "error");
    }
  };

  const openTransferModal = (row: LocationContentRow) => {
    const fallbackDest =
      flatLocations.find(
        (f) => f.node.id !== row.location_id && f.node.location_type === "bin",
      )?.node.id ||
      flatLocations.find(
        (f) => f.node.id !== row.location_id && f.node.location_type === "zone",
      )?.node.id ||
      "LOC-MAIN-STORAGE";

    setTransferForm({
      to_location_id: fallbackDest,
      qty: row.tracking_type === "serialized" ? "1" : String(Math.max(1, row.qty)),
      reference_no: `TRF-${Date.now().toString(36).toUpperCase().slice(-6)}`,
      reason_code:
        row.location_type === "quarantine"
          ? "IQC_RELEASE_APPROVED"
          : "INTERNAL_RELOCATION",
    });
    setTransferModal({ open: true, row });
  };

  const handleExecuteTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    const row = transferModal.row;
    if (!row) return;
    setSubmittingTransfer(true);
    try {
      const res = await apiFetch(
        "/api/warehouse/locations/transfer",
        {
          method: "POST",
          body: JSON.stringify({
            item_id: row.item_id,
            from_location_id: row.location_id,
            to_location_id: transferForm.to_location_id,
            qty: Number(transferForm.qty),
            serial_or_lot_id: row.serial_or_lot_id || undefined,
            reference_no: transferForm.reference_no.trim(),
            reason_code: transferForm.reason_code.trim() || undefined,
            grn_id: row.grn_id || undefined,
          }),
        },
        user?.username,
      );
      if (res.ok) {
        showToast(
          `Moved ${transferForm.qty} ${row.uom} of ${row.item_code}`,
          "success",
        );
        setTransferModal({ open: false, row: null });
        await refreshAll();
      } else {
        showToast(res.error || "Transfer rejected", "error");
      }
    } catch {
      showToast("Failed to transfer stock", "error");
    } finally {
      setSubmittingTransfer(false);
    }
  };

  const openDisposeModal = (row: LocationContentRow) => {
    setDisposeForm({
      movement_type: "SCRAP",
      qty: "1",
      reason_code: "QUALITY_DEFECT",
      reference_no: `SCR-${Date.now().toString(36).toUpperCase().slice(-6)}`,
    });
    setDisposeModal({ open: true, row });
  };

  const handleExecuteDispose = async (e: React.FormEvent) => {
    e.preventDefault();
    const row = disposeModal.row;
    if (!row) return;
    setSubmittingDispose(true);
    try {
      const res = await apiFetch(
        "/api/warehouse/locations/dispose",
        {
          method: "POST",
          body: JSON.stringify({
            item_id: row.item_id,
            location_id: row.location_id,
            qty: Number(disposeForm.qty),
            instance_id: row.serial_or_lot_id || undefined,
            movement_type: disposeForm.movement_type,
            reason_code: disposeForm.reason_code.trim(),
            reference_no: disposeForm.reference_no.trim(),
          }),
        },
        user?.username,
      );
      if (res.ok) {
        showToast(
          `${disposeForm.movement_type} recorded for ${row.item_code}`,
          "success",
        );
        setDisposeModal({ open: false, row: null });
        await refreshAll();
      } else {
        showToast(res.error || "Disposal failed", "error");
      }
    } catch {
      showToast("Failed to record disposal", "error");
    } finally {
      setSubmittingDispose(false);
    }
  };

  const openRegisterInstanceModal = (targetLocId?: string) => {
    const defaultItem =
      masterItems.find((i) => i.type === "MACHINE" || i.tracking_type === "serialized")
        ?.id ||
      masterItems[0]?.id ||
      "";
    setInstanceForm({
      item_id: defaultItem,
      serial_number: "",
      asset_code: "",
      location_id: targetLocId || selectedLocationId || "LOC-MAIN-STORAGE",
      reference_no: "",
    });
    setInstanceModalOpen(true);
  };

  const handleRegisterInstance = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingInstance(true);
    try {
      const res = await apiFetch(
        "/api/warehouse/locations/instances",
        {
          method: "POST",
          body: JSON.stringify({
            item_id: instanceForm.item_id,
            serial_number: instanceForm.serial_number.trim(),
            asset_code: instanceForm.asset_code.trim() || undefined,
            location_id: instanceForm.location_id,
            reference_no: instanceForm.reference_no.trim() || undefined,
          }),
        },
        user?.username,
      );
      if (res.ok) {
        showToast(
          `Serialized unit ${instanceForm.serial_number} registered`,
          "success",
        );
        setInstanceModalOpen(false);
        await refreshAll();
      } else {
        showToast(res.error || "Failed to register serialized unit", "error");
      }
    } catch {
      showToast("Error registering serialized unit", "error");
    } finally {
      setSubmittingInstance(false);
    }
  };

  const selectCameraPreset = (preset: CameraPreset) => {
    setNavPlaying(false);
    setCameraPreset(preset);
    setPresetTrigger((n) => n + 1);
  };

  return (
    <div className="space-y-3 pb-6">
      <PageHeader
        title="Warehouse Explorer"
        subtitle="3D racking floorplan, live capacity & immutable stock ledger"
        icon={<FolderTree className="w-5 h-5" strokeWidth={1.75} />}
        actions={
          <div className="flex items-center gap-2">
            <Button
              size="icon-sm"
              variant="secondary"
              onClick={refreshAll}
              title="Refresh Explorer"
            >
              <RefreshCw
                strokeWidth={1.75}
                className={cn(
                  "w-3.5 h-3.5",
                  (layoutLoading || contentsLoading) && "animate-spin",
                )}
              />
            </Button>

            {canManageFolders && (
              <Button
                size="xs"
                variant="primary"
                onClick={() => openRegisterInstanceModal()}
                leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
              >
                Register Unit
              </Button>
            )}
          </div>
        }
      />

      {/* Unified 1-Section Studio Container */}
      <div className="bg-white border border-stone-200/90 rounded-2xl overflow-hidden flex flex-col lg:h-[calc(100vh-11.75rem)] lg:min-h-[580px] shadow-2xs">
        {/* Studio Toolbar Strip */}
        <div className="min-h-11 px-3 sm:px-4 py-2 border-b border-stone-200 bg-white flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs">
            {warehouses.length > 1 ? (
              <select
                value={activeWarehouseId}
                onChange={(e) => {
                  setActiveWarehouseId(e.target.value);
                  setSelectedLocationId(e.target.value);
                  setSelectedCellKey(null);
                  setSelectedLevel(null);
                  setRackEditorCellKey(null);
                  setLockedFloorCoord(null);
                  setWayfindingRoute(null);
                  setNavPlaying(false);
                  setSelectedGateKey("auto");
                }}
                className="h-7 px-2 text-xs font-bold text-stone-900 bg-stone-50 border border-stone-200 rounded-lg"
              >
                {warehouses.map((w) => (
                  <option key={w.warehouse_id} value={w.warehouse_id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="font-mono font-bold text-stone-900 text-xs">
                {activeWarehouseId}
              </span>
            )}

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500 font-mono tabular-nums">
              <span>
                {draftLayout.grid_cols}×{draftLayout.grid_rows}
              </span>
              <span aria-hidden="true">·</span>
              <span>{studioStats.rackCount} racks</span>
              <span aria-hidden="true">·</span>
              <span>{studioStats.totalBins} bins</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-600 font-semibold">
                {studioStats.occupiedBins} occupied
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-stone-800 font-semibold">
                {studioStats.totalQty} qty
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
            {/* Unified Search Input with Quick Jump (⌘K) */}
            <div className="relative flex-1 sm:flex-initial sm:w-56 md:w-64">
              <form onSubmit={handleSearchJump} className="relative w-full">
                <Search
                  strokeWidth={1.75}
                  className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search rack or SKU..."
                  className="w-full h-7 pl-8 pr-14 text-xs bg-stone-50 border border-stone-200 rounded-lg focus:outline-none focus:bg-white focus:border-amber-500 transition-colors"
                />
                {searchInput ? (
                  <button
                    type="button"
                    onClick={() => setSearchInput("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer p-0.5"
                  >
                    <X className="w-3 h-3" strokeWidth={1.75} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCommandPaletteOpen(true)}
                    title="Open Command Palette & Quick Jump (⌘K)"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-stone-200/70 hover:bg-stone-300/80 text-stone-600 transition-colors cursor-pointer"
                  >
                    ⌘K
                  </button>
                )}
              </form>
            </div>

            {/* Smart Panel Switcher (Setup | Stock) */}
            <div className="inline-flex items-center p-0.5 bg-stone-100 border border-stone-200 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setPanelView("setup")}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
                  panelView === "setup"
                    ? "bg-white text-stone-900 shadow-2xs"
                    : "text-stone-600 hover:text-stone-900",
                )}
              >
                <LayoutGrid className="w-3.5 h-3.5 text-amber-600" strokeWidth={1.75} />
                Setup
              </button>
              <button
                type="button"
                onClick={() => setPanelView("stock")}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
                  panelView === "stock"
                    ? "bg-white text-stone-900 shadow-2xs"
                    : "text-stone-600 hover:text-stone-900",
                )}
              >
                <Boxes className="w-3.5 h-3.5 text-amber-600" strokeWidth={1.75} />
                Stock
              </button>
            </div>
          </div>
        </div>

        {/* 1-Section Split: Live 3D Viewport + Smart Side Panel */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          <div
            className={cn(
              "relative flex-1 min-w-0 min-h-[420px] lg:min-h-0 overflow-hidden",
              isDark ? "bg-[#0d1016]" : "bg-[#f5f4ef]",
            )}
          >
            <Warehouse3DCanvas
              ref={canvasRef}
              layout={draftLayout}
              cells={draftCells}
              binMetrics={binMetrics}
              tree={tree}
              cameraPreset={cameraPreset}
              presetTrigger={presetTrigger}
              navPlaying={navPlaying}
              navSpeed={navSpeed}
              navCameraMode={navCameraMode}
              navSkipTo3PSignal={navSkipTo3PSignal}
              navResetCamSignal={navResetCamSignal}
              navStepSignal={navStepSignal}
              statusFilter={statusFilter}
              selectedCellKey={selectedCellKey}
              selectedLevel={selectedLevel}
              rackEditorCellKey={rackEditorCellKey}
              focusedLocationId={focusedLocationId}
              viewSettings={viewSettings}
              isolatedTarget={isolatedTarget}
              wayfindingRoute={wayfindingRoute}
              onSelectSlot={handleSelect3DSlot}
              onSelectRackCorner={handleSelectRackCorner}
              onFocusSlot={handleFocusSlot}
              onHoverFloorCoord={setFloorHoverCoord}
              onLockFloorCoord={setLockedFloorCoord}
              onNavPausedByUser={() => setNavPlaying(false)}
              onNavArrived={() => setNavPlaying(false)}
              onNavStageChange={setNavStage}
              onNavOrbitOverrideChange={setNavOrbitOverride}
              onNavProgress={(index, total, current, stepIndex = 0) =>
                setNavWaypoint({ index, total, current, stepIndex })
              }
              onNavContextChange={(ctx) => {
                const hadNav = Boolean(navContextRef.current.navSystem);
                navContextRef.current = ctx;
                if (!hadNav && ctx.navSystem && wayfindingRoute) {
                  const destCell = draftCells.find(
                    (c) =>
                      coordKey(c.col_x, c.row_y) ===
                      wayfindingRoute.targetCellKey,
                  );
                  if (destCell) {
                    const updated = computeAisleWayfindingRoute({
                      layout: draftLayout,
                      cells: draftCells,
                      sourceType: wayfindingRoute.sourceType,
                      preferredSourceCellKey: wayfindingRoute.sourceCellKey,
                      targetCell: destCell,
                      targetCode: wayfindingRoute.targetCode,
                      targetLevel: wayfindingRoute.targetLevel,
                      navSystem: ctx.navSystem,
                      obstacleColliders: ctx.colliders,
                    });
                    if (updated) setWayfindingRoute(updated);
                  }
                }
              }}
            />

            <SpatialOverlays
              isDark={isDark}
              viewSettings={viewSettings}
              onChangeViewSettings={setViewSettings}
              isolatedTarget={isolatedTarget}
              onClearIsolation={() => setIsolatedTarget(null)}
              wayfindingRoute={wayfindingRoute}
              onClearRoute={() => {
                setNavPlaying(false);
                setNavStage(null);
                setNavOrbitOverride(false);
                setWayfindingRoute(null);
              }}
              onFocusWorldPoint={(x, y, z, dist) =>
                canvasRef.current?.focusWorldPoint(x, y, z, dist)
              }
              cameraPreset={cameraPreset}
              onSelectCameraPreset={selectCameraPreset}
              navPlaying={navPlaying}
              navSpeed={navSpeed}
              navCameraMode={navCameraMode}
              navStage={navStage}
              navOrbitOverride={navOrbitOverride}
              navWaypoint={navWaypoint}
              gateCells={gateCells}
              selectedGateKey={selectedGateKey}
              onChangeSelectedGateKey={handleChangeSelectedGateKey}
              onToggleNavigate={handleToggleNavigate}
              onStepNavigate={(dir, targetIndex) => {
                setNavPlaying(false);
                setNavStepSignal((s) => ({
                  dir,
                  seq: s.seq + 1,
                  targetIndex,
                }));
              }}
              onToggleNavSpeed={() =>
                setNavSpeed((s) => (s === "normal" ? "slow" : "normal"))
              }
              onChangeNavCameraMode={(mode) => {
                if (
                  mode === "third-person" &&
                  navCameraMode === "third-person" &&
                  navOrbitOverride
                ) {
                  setNavResetCamSignal((n) => n + 1);
                  return;
                }
                setNavCameraMode(mode);
              }}
              onSkipToThirdPerson={() => {
                setNavPlaying(true);
                setNavSkipTo3PSignal((n) => n + 1);
              }}
              onResetNavCam={() => setNavResetCamSignal((n) => n + 1)}
              navPickerOpen={navPickerOpen}
              onOpenNavPicker={() => setNavPickerOpen(true)}
              onCloseNavPicker={() => setNavPickerOpen(false)}
              onConfirmNavigateTarget={handleConfirmNavigateTarget}
              cells={draftCells}
              tree={tree}
              binMetrics={binMetrics}
              statusFilter={statusFilter}
              onChangeStatusFilter={setStatusFilter}
              dockCollapsed={dockCollapsed}
              onToggleDockCollapsed={() => setDockCollapsed((c) => !c)}
              floorHoverCoord={floorHoverCoord}
              lockedFloorCoord={lockedFloorCoord}
              onUnlockFloorCoord={() => setLockedFloorCoord(null)}
              onZoomStep={(dir) => canvasRef.current?.zoomStep(dir)}
              onResetCompass={() => {
                setNavPlaying(false);
                canvasRef.current?.resetCompass();
              }}
              shortcutsOpen={shortcutsOpen}
              onSetShortcutsOpen={setShortcutsOpen}
              occupancyStats={occupancyStats}
              onJumpToRack={handleJumpToRack}
              rackEditorCell={rackEditorCell}
              defaultRackLevels={draftLayout.default_rack_levels}
              canEditLayout={canManageFolders}
              draftDirty={draftDirty}
              savingBlueprint={savingBlueprint}
              onUpdateRackParams={handleUpdateRackParams}
              onSaveBlueprint={handleSaveBlueprint}
              onCloseRackEditor={() => setRackEditorCellKey(null)}
            />
          </div>

          {/* Right Single Smart Panel */}
          {panelView === "setup" ? (
            <BlueprintDesigner2D
              layout={draftLayout}
              cells={draftCells}
              binMetrics={binMetrics}
              dirty={draftDirty}
              canUndo={undoStack.length > 0}
              saving={savingBlueprint}
              canEdit={canManageFolders}
              selectedCellKey={selectedCellKey}
              onSelectCellKey={(key) => {
                setSelectedCellKey(key);
                setSelectedLevel(null);
                if (key) {
                  lockCoordFromCellKey(key, null);
                }
              }}
              onDraftChange={handleDraftChange}
              onUndo={handleUndoDraft}
              onResetDraft={handleResetDraft}
              onSaveBlueprint={handleSaveBlueprint}
              onInspectSavedCell={handleInspectSavedCell}
            />
          ) : (
            <StockInspectorDrawer
              onBackToSetup={() => setPanelView("setup")}
              selectedLocationId={selectedLocationId}
              currentLocation={currentLocation}
              breadcrumbs={breadcrumbs}
              selectedCell={selectedCell}
              selectedLevel={selectedLevel}
              cells={draftCells}
              tree={tree}
              hasGateEntrance={gateCells.length > 0}
              onSelectLevel={handleSelectLevelTab}
              onSelectLocationId={(locId) => {
                setSelectedLocationId(locId);
                setFocusedLocationId(locId);
              }}
              onFocusLocation3D={(locId) => {
                setNavPlaying(false);
                setFocusedLocationId(locId);
              }}
              isIsolated={Boolean(
                selectedCell &&
                  isolatedTarget?.cellKey ===
                    coordKey(selectedCell.col_x, selectedCell.row_y),
              )}
              onToggleIsolateCell={() => {
                if (!selectedCell) return;
                const key = coordKey(selectedCell.col_x, selectedCell.row_y);
                setIsolatedTarget((prev) =>
                  prev?.cellKey === key && prev?.level === selectedLevel
                    ? null
                    : {
                        cellKey: key,
                        level: selectedLevel,
                        locationId: selectedLocationId,
                        locationCode:
                          currentLocation?.code || selectedCell.label || "SLOT",
                        locationName:
                          currentLocation?.name ||
                          selectedCell.label ||
                          "Warehouse Slot",
                      },
                );
              }}
              activeRouteSource={wayfindingRoute?.sourceType || null}
              onComputeRoute={handleComputeRoute}
              onNavigateToItem={handleNavigateToStockRow}
              contentsLoading={contentsLoading}
              items={items}
              totalItems={totalItems}
              activeSearchQuery={debouncedSearch}
              onClearSearch={() => setSearchInput("")}
              isUnsavedDraftSlot={isUnsavedDraftSlot}
              savingBlueprint={savingBlueprint}
              onSaveBlueprint={handleSaveBlueprint}
              canManageStock={canManageFolders}
              canDisposeOrReleaseQuarantine={canDisposeOrReleaseQuarantine}
              username={user?.username}
              onOpenTransfer={openTransferModal}
              onOpenDispose={openDisposeModal}
              onOpenRegisterInstance={openRegisterInstanceModal}
              onPutAwayIntoSlot={handlePutAwayIntoSlot}
              onRefreshAll={refreshAll}
              onShowToast={showToast}
            />
          )}
        </div>
      </div>

      {/* Move Stock Modal */}
      <Modal
        isOpen={transferModal.open}
        onClose={() => setTransferModal({ open: false, row: null })}
        title="Move Stock / Relocate Bin"
      >
        {transferModal.row && (
          <form onSubmit={handleExecuteTransfer} className="space-y-4">
            <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl text-xs space-y-1">
              <div className="font-mono font-bold text-stone-900">
                {transferModal.row.item_code} — {transferModal.row.item_name}
              </div>
              <div className="text-stone-500">
                From:{" "}
                <span className="font-mono font-semibold text-stone-800">
                  {transferModal.row.location_code}
                </span>{" "}
                · Available:{" "}
                <span className="font-mono font-semibold text-stone-800">
                  {transferModal.row.qty} {transferModal.row.uom}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Destination Location
              </label>
              <select
                required
                value={transferForm.to_location_id}
                onChange={(e) =>
                  setTransferForm((f) => ({
                    ...f,
                    to_location_id: e.target.value,
                  }))
                }
                className="w-full h-9 px-3 text-xs bg-white border border-stone-200 rounded-xl focus:outline-none focus:border-amber-500"
              >
                {flatLocations
                  .filter((f) => f.node.id !== transferModal.row?.location_id)
                  .map(({ node, depth }) => (
                    <option key={node.id} value={node.id}>
                      {"\u00A0".repeat(depth * 2)}
                      {node.code} — {node.name} ({node.location_type})
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Quantity ({transferModal.row.uom})
                </label>
                <Input
                  type="number"
                  min={1}
                  max={transferModal.row.qty}
                  disabled={transferModal.row.tracking_type === "serialized"}
                  value={transferForm.qty}
                  onChange={(e) =>
                    setTransferForm((f) => ({ ...f, qty: e.target.value }))
                  }
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Reference No.
                </label>
                <Input
                  value={transferForm.reference_no}
                  onChange={(e) =>
                    setTransferForm((f) => ({
                      ...f,
                      reference_no: e.target.value,
                    }))
                  }
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Reason Code
              </label>
              <Input
                value={transferForm.reason_code}
                onChange={(e) =>
                  setTransferForm((f) => ({ ...f, reason_code: e.target.value }))
                }
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setTransferModal({ open: false, row: null })}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                isLoading={submittingTransfer}
                leftIcon={<ArrowRightLeft className="w-3.5 h-3.5" />}
              >
                Execute Move
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Scrap / Dispose Modal */}
      <Modal
        isOpen={disposeModal.open}
        onClose={() => setDisposeModal({ open: false, row: null })}
        title="Scrap / Dispose Stock"
      >
        {disposeModal.row && (
          <form onSubmit={handleExecuteDispose} className="space-y-4">
            <div className="p-3 bg-rose-50/70 border border-rose-200 rounded-xl text-xs space-y-1">
              <div className="font-mono font-bold text-rose-900">
                {disposeModal.row.item_code} — {disposeModal.row.item_name}
              </div>
              <div className="text-rose-700">
                Location: {disposeModal.row.location_code} · Current Qty:{" "}
                {disposeModal.row.qty} {disposeModal.row.uom}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Action Type
                </label>
                <select
                  value={disposeForm.movement_type}
                  onChange={(e) =>
                    setDisposeForm((f) => ({
                      ...f,
                      movement_type: e.target.value as "SCRAP" | "DISPOSE",
                    }))
                  }
                  className="w-full h-9 px-3 text-xs bg-white border border-stone-200 rounded-xl"
                >
                  <option value="SCRAP">SCRAP</option>
                  <option value="DISPOSE">DISPOSE</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Quantity
                </label>
                <Input
                  type="number"
                  min={1}
                  max={disposeModal.row.qty}
                  disabled={disposeModal.row.tracking_type === "serialized"}
                  value={disposeForm.qty}
                  onChange={(e) =>
                    setDisposeForm((f) => ({ ...f, qty: e.target.value }))
                  }
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Reason Code
                </label>
                <select
                  value={disposeForm.reason_code}
                  onChange={(e) =>
                    setDisposeForm((f) => ({
                      ...f,
                      reason_code: e.target.value,
                    }))
                  }
                  className="w-full h-9 px-3 text-xs bg-white border border-stone-200 rounded-xl"
                >
                  {DISPOSAL_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Reference No.
                </label>
                <Input
                  value={disposeForm.reference_no}
                  onChange={(e) =>
                    setDisposeForm((f) => ({
                      ...f,
                      reference_no: e.target.value,
                    }))
                  }
                  required
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDisposeModal({ open: false, row: null })}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                isLoading={submittingDispose}
              >
                Confirm {disposeForm.movement_type}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Register Serialized Unit Modal */}
      <Modal
        isOpen={instanceModalOpen}
        onClose={() => setInstanceModalOpen(false)}
        title="Register Serialized Unit"
      >
        <form onSubmit={handleRegisterInstance} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              Master Catalog Item
            </label>
            <select
              required
              value={instanceForm.item_id}
              onChange={(e) =>
                setInstanceForm((f) => ({ ...f, item_id: e.target.value }))
              }
              className="w-full h-9 px-3 text-xs bg-white border border-stone-200 rounded-xl"
            >
              <option value="">Select item...</option>
              {masterItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.item_code} — {it.name} ({it.type})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Serial Number
              </label>
              <Input
                required
                placeholder="e.g. SN-2026-0091"
                value={instanceForm.serial_number}
                onChange={(e) =>
                  setInstanceForm((f) => ({
                    ...f,
                    serial_number: e.target.value,
                  }))
                }
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Asset Code (Optional)
              </label>
              <Input
                placeholder="e.g. AST-MC-014"
                value={instanceForm.asset_code}
                onChange={(e) =>
                  setInstanceForm((f) => ({ ...f, asset_code: e.target.value }))
                }
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              Target Location / Bin
            </label>
            <select
              required
              value={instanceForm.location_id}
              onChange={(e) =>
                setInstanceForm((f) => ({ ...f, location_id: e.target.value }))
              }
              className="w-full h-9 px-3 text-xs bg-white border border-stone-200 rounded-xl"
            >
              {flatLocations.map(({ node, depth }) => (
                <option key={node.id} value={node.id}>
                  {"\u00A0".repeat(depth * 2)}
                  {node.code} — {node.name} ({node.location_type})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              Reference No. (Optional)
            </label>
            <Input
              placeholder="e.g. PO-2026-102"
              value={instanceForm.reference_no}
              onChange={(e) =>
                setInstanceForm((f) => ({
                  ...f,
                  reference_no: e.target.value,
                }))
              }
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setInstanceModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              isLoading={submittingInstance}
            >
              Register Unit
            </Button>
          </div>
        </form>
      </Modal>

      <SpatialCommandPalette
        open={commandPaletteOpen}
        isDark={isDark}
        onClose={() => setCommandPaletteOpen(false)}
        cells={draftCells}
        tree={tree}
        binMetrics={binMetrics}
        masterItems={masterItems}
        onSelectTarget={handleSelectPaletteTarget}
      />
    </div>
  );
}
