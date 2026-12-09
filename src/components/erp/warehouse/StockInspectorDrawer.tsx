import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowDownToDot,
  ArrowLeft,
  ArrowLeftRight,
  ChevronLeft,
  Crosshair,
  DoorOpen,
  History,
  Inbox,
  MapPin,
  Navigation,
  QrCode,
  Save,
  Scan,
  ShieldAlert,
} from "lucide-react";
import { cn, formatCurrency } from "@/utils/format";
import { apiFetch } from "@/utils/api";
import { Button } from "@/components/ui/Button";
import {
  formatHumanLocationLabel,
  resolveLocationToNavigationTarget,
  rowIndexToLabel,
} from "./spatialRouting";
import type {
  BreadcrumbNode,
  ItemInstanceRow,
  LocationContentRow,
  LocationTreeNode,
  StockMovementRow,
  TrackingType,
  WarehouseLayoutCell,
  WayfindingSourceType,
} from "./types";

interface StockInspectorDrawerProps {
  onBackToSetup: () => void;
  selectedLocationId: string;
  currentLocation: LocationTreeNode | null;
  breadcrumbs: BreadcrumbNode[];
  selectedCell: WarehouseLayoutCell | null;
  selectedLevel: number | null;
  cells?: WarehouseLayoutCell[];
  tree?: LocationTreeNode[];
  hasGateEntrance?: boolean;
  onSelectLevel: (level: number | null) => void;
  onSelectLocationId: (locationId: string) => void;
  onFocusLocation3D: (locationId: string) => void;
  isIsolated?: boolean;
  onToggleIsolateCell?: () => void;
  activeRouteSource?: WayfindingSourceType | null;
  onComputeRoute?: (
    sourceType: WayfindingSourceType,
    options?: { startPlayback?: boolean },
  ) => void;
  onNavigateToItem?: (row: LocationContentRow) => void;
  contentsLoading: boolean;
  items: LocationContentRow[];
  totalItems: number;
  activeSearchQuery: string;
  onClearSearch: () => void;
  isUnsavedDraftSlot: boolean;
  savingBlueprint: boolean;
  onSaveBlueprint: () => Promise<boolean>;
  canManageStock: boolean;
  canDisposeOrReleaseQuarantine: boolean;
  username?: string;
  onOpenTransfer: (row: LocationContentRow) => void;
  onOpenDispose: (row: LocationContentRow) => void;
  onOpenRegisterInstance: (locationId?: string) => void;
  onPutAwayIntoSlot: (payload: {
    sourceRow: LocationContentRow;
    targetLocationId: string;
    qty: number;
  }) => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onShowToast: (msg: string, type: "success" | "error" | "info") => void;
}

function StatusDot({ status }: { status: LocationContentRow["derived_status"] }) {
  const color =
    status === "Available"
      ? "bg-emerald-600 text-emerald-700"
      : status === "Quarantine"
        ? "bg-rose-600 text-rose-700"
        : status === "Reserved"
          ? "bg-amber-500 text-amber-700"
          : "bg-stone-400 text-stone-500";
  const [dotClass, textClass] = color.split(" ");

  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[11px] font-medium", textClass)}>
      <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", dotClass)} />
      {status}
    </span>
  );
}

export const StockInspectorDrawer: React.FC<StockInspectorDrawerProps> = ({
  onBackToSetup,
  selectedLocationId,
  currentLocation,
  breadcrumbs,
  selectedCell,
  selectedLevel,
  cells = [],
  tree = [],
  hasGateEntrance = true,
  onSelectLevel,
  onSelectLocationId,
  onFocusLocation3D,
  isIsolated,
  onToggleIsolateCell,
  activeRouteSource,
  onComputeRoute,
  onNavigateToItem,
  contentsLoading,
  items,
  totalItems,
  activeSearchQuery,
  onClearSearch,
  isUnsavedDraftSlot,
  savingBlueprint,
  onSaveBlueprint,
  canManageStock,
  canDisposeOrReleaseQuarantine,
  username,
  onOpenTransfer,
  onOpenDispose,
  onOpenRegisterInstance,
  onPutAwayIntoSlot,
  onRefreshAll,
  onShowToast,
}) => {
  const [inspectedRow, setInspectedRow] = useState<LocationContentRow | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [movements, setMovements] = useState<StockMovementRow[]>([]);
  const [instances, setInstances] = useState<ItemInstanceRow[]>([]);
  const [updatingTracking, setUpdatingTracking] = useState(false);

  const [putAwayOpen, setPutAwayOpen] = useState(false);
  const [stagingCandidates, setStagingCandidates] = useState<LocationContentRow[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [selectedCandidateId, setSelectedCandidateId] = useState("");
  const [putAwayQty, setPutAwayQty] = useState("1");
  const [submittingPutAway, setSubmittingPutAway] = useState(false);

  useEffect(() => {
    setInspectedRow(null);
    setPutAwayOpen(false);
  }, [selectedLocationId]);

  const loadItemHistory = async (row: LocationContentRow) => {
    setInspectedRow(row);
    setHistoryLoading(true);
    try {
      const res = await apiFetch(
        `/api/warehouse/locations/items/${encodeURIComponent(row.item_id)}/history?limit=30`,
        {},
        username,
      );
      if (res.ok && res.data) {
        setMovements(res.data.movements || []);
        setInstances(res.data.instances || []);
      }
    } catch {
      onShowToast("Failed to load movement ledger", "error");
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleTrackingChange = async (nextType: TrackingType) => {
    if (!inspectedRow) return;
    setUpdatingTracking(true);
    try {
      const res = await apiFetch(
        `/api/warehouse/locations/items/${encodeURIComponent(inspectedRow.item_id)}/tracking`,
        {
          method: "PATCH",
          body: JSON.stringify({ tracking_type: nextType }),
        },
        username,
      );
      if (res.ok) {
        onShowToast(
          `Updated ${inspectedRow.item_code} tracking to ${nextType}`,
          "success",
        );
        setInspectedRow((prev) =>
          prev ? { ...prev, tracking_type: nextType } : null,
        );
        await onRefreshAll();
      } else {
        onShowToast(res.error || "Failed to update tracking mode", "error");
      }
    } catch {
      onShowToast("Failed to update tracking mode", "error");
    } finally {
      setUpdatingTracking(false);
    }
  };

  const openPutAwayPanel = async () => {
    setPutAwayOpen((v) => !v);
    if (putAwayOpen) return;
    setLoadingCandidates(true);
    try {
      const res = await apiFetch(
        `/api/warehouse/locations/MAIN/contents?include_descendants=true&limit=60`,
        {},
        username,
      );
      if (res.ok && res.data?.items) {
        const movable = (res.data.items as LocationContentRow[]).filter(
          (r) =>
            r.location_id !== selectedLocationId &&
            r.qty > 0 &&
            r.derived_status !== "Scrapped" &&
            r.derived_status !== "Disposed" &&
            r.derived_status !== "Consumed",
        );
        setStagingCandidates(movable);
        if (movable.length > 0) {
          setSelectedCandidateId(movable[0].entry_id);
          setPutAwayQty(
            movable[0].tracking_type === "serialized"
              ? "1"
              : String(Math.min(movable[0].qty, 5)),
          );
        }
      }
    } catch {
      onShowToast("Failed to load available stock", "error");
    } finally {
      setLoadingCandidates(false);
    }
  };

  const selectedCandidate = useMemo(
    () => stagingCandidates.find((c) => c.entry_id === selectedCandidateId) || null,
    [selectedCandidateId, stagingCandidates],
  );

  const handleSubmitPutAway = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCandidate) return;
    setSubmittingPutAway(true);
    try {
      await onPutAwayIntoSlot({
        sourceRow: selectedCandidate,
        targetLocationId: selectedLocationId,
        qty: Number(putAwayQty) || 1,
      });
      setPutAwayOpen(false);
    } finally {
      setSubmittingPutAway(false);
    }
  };

  const rackLevels =
    selectedCell?.cell_type === "rack" ? selectedCell.rack_levels || 4 : 0;

  return (
    <aside
      data-lenis-prevent=""
      className="w-full lg:w-[360px] xl:w-[388px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-stone-200 flex flex-col h-full min-h-0 z-20"
    >
      {/* Switch Back */}
      <div className="px-4 py-2.5 bg-stone-50 border-b border-stone-200 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onBackToSetup}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-700 hover:text-stone-900 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Setup
        </button>

        {!isUnsavedDraftSlot && (
          <div className="flex items-center gap-1">
            {selectedCell && onToggleIsolateCell && (
              <button
                type="button"
                onClick={onToggleIsolateCell}
                title="Cutaway Focus Isolation (F)"
                className={cn(
                  "px-2 py-1 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors",
                  isIsolated
                    ? "bg-amber-600 border-amber-600 text-white"
                    : "border-stone-200 bg-white text-stone-600 hover:text-stone-900",
                )}
              >
                <Scan className="w-3 h-3" strokeWidth={1.75} />
                {isIsolated ? "Isolated" : "Isolate"}
              </button>
            )}
            <button
              type="button"
              onClick={() => onFocusLocation3D(selectedLocationId)}
              title="Center 3D camera"
              className="px-2 py-1 rounded-md border border-stone-200 bg-white text-[11px] font-medium text-stone-600 hover:text-stone-900 inline-flex items-center gap-1 cursor-pointer"
            >
              <Crosshair className="w-3 h-3 text-amber-600" strokeWidth={1.75} />
              Focus
            </button>
          </div>
        )}
      </div>

      {/* Unsaved Draft Slot State */}
      {isUnsavedDraftSlot ? (
        <div className="flex-1 p-6 flex flex-col items-center justify-center text-center space-y-3">
          <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700">
            <Save className="w-4 h-4" />
          </div>
          <div className="space-y-1 max-w-[240px]">
            <h4 className="text-xs font-bold text-stone-900">
              {selectedCell?.label || "Unsaved Rack"}
            </h4>
            <p className="text-[11px] text-stone-500">
              Save layout changes to register this slot in ERP before assigning stock.
            </p>
          </div>
          {canManageStock && (
            <Button
              size="xs"
              variant="primary"
              isLoading={savingBlueprint}
              onClick={onSaveBlueprint}
              leftIcon={<Save className="w-3.5 h-3.5" />}
            >
              Save & Sync ERP
            </Button>
          )}
        </div>
      ) : (
        <>
          {/* Location Header */}
          <div className="px-4 py-2.5 border-b border-stone-200 shrink-0">
            <div className="flex items-center gap-1 text-[10.5px] text-stone-400 font-mono truncate">
              {breadcrumbs.length > 0 ? (
                breadcrumbs.map((b, idx) => (
                  <React.Fragment key={b.id}>
                    {idx > 0 && <span>/</span>}
                    <button
                      type="button"
                      onClick={() => {
                        onSelectLevel(null);
                        onSelectLocationId(b.id);
                      }}
                      className="hover:text-stone-800 truncate cursor-pointer"
                    >
                      {b.code}
                    </button>
                  </React.Fragment>
                ))
              ) : (
                <span>MAIN</span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 mt-0.5">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-stone-900 truncate">
                  {currentLocation?.code || selectedCell?.label || "MAIN"}
                </h3>
                {currentLocation?.name && (
                  <p className="text-[11px] text-stone-500 truncate">
                    {currentLocation.name}
                  </p>
                )}
                {selectedCell && (
                  <p className="text-[10.5px] font-mono text-stone-400 truncate mt-0.5">
                    Row {rowIndexToLabel(selectedCell.row_y)} · Col{" "}
                    {String(selectedCell.col_x + 1).padStart(2, "0")}
                    {selectedCell.cell_type === "rack" && selectedLevel
                      ? ` · Tier L${selectedLevel}`
                      : ""}
                  </p>
                )}
              </div>
              <span className="text-[11px] font-mono tabular-nums text-stone-500 whitespace-nowrap shrink-0">
                {totalItems} {totalItems === 1 ? "item" : "items"}
              </span>
            </div>

            {selectedCell && onComputeRoute && (
              <div className="mt-2 flex items-center">
                <button
                  type="button"
                  onClick={() => onComputeRoute("gate", { startPlayback: true })}
                  className={cn(
                    "w-full h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors",
                    activeRouteSource === "gate"
                      ? "bg-cyan-600 border-cyan-600 text-white"
                      : "bg-stone-50 border-stone-200 text-stone-700 hover:bg-cyan-50 hover:border-cyan-300",
                  )}
                >
                  <DoorOpen
                    className={cn(
                      "w-3.5 h-3.5",
                      activeRouteSource === "gate" ? "text-white" : "text-cyan-600",
                    )}
                    strokeWidth={1.75}
                  />
                  From Gate
                </button>
              </div>
            )}
          </div>

          {/* Rack Level Tabs */}
          {rackLevels > 0 && selectedCell?.location_id && (
            <div className="px-4 py-2 bg-stone-50 border-b border-stone-200 flex items-center gap-1 overflow-x-auto shrink-0">
              <button
                type="button"
                onClick={() => {
                  onSelectLevel(null);
                  if (selectedCell.location_id) {
                    onSelectLocationId(selectedCell.location_id);
                  }
                }}
                className={cn(
                  "px-2 py-1 rounded-md text-[11px] font-mono font-semibold whitespace-nowrap cursor-pointer transition-colors",
                  selectedLevel === null
                    ? "bg-stone-900 text-white"
                    : "bg-white border border-stone-200 text-stone-600 hover:bg-stone-100",
                )}
              >
                All
              </button>
              {Array.from({ length: rackLevels }).map((_, idx) => {
                const lvl = idx + 1;
                const active = selectedLevel === lvl;
                return (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => onSelectLevel(lvl)}
                    className={cn(
                      "px-2 py-1 rounded-md text-[11px] font-mono font-semibold whitespace-nowrap cursor-pointer transition-colors",
                      active
                        ? "bg-amber-600 text-white"
                        : "bg-white border border-stone-200 text-stone-600 hover:bg-stone-100",
                    )}
                  >
                    L{lvl}
                  </button>
                );
              })}
            </div>
          )}

          {/* Body: Item Ledger OR Slot Contents */}
          {inspectedRow ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-y-auto p-4 space-y-4">
              <button
                type="button"
                onClick={() => setInspectedRow(null)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-stone-600 hover:text-stone-900 cursor-pointer w-fit"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Back to Contents
              </button>

              <div className="bg-stone-50 border border-stone-200 rounded-xl p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-mono font-bold text-stone-900">
                      {inspectedRow.item_code}
                    </div>
                    <div className="text-sm font-semibold text-stone-800">
                      {inspectedRow.item_name}
                    </div>
                  </div>
                  <StatusDot status={inspectedRow.derived_status} />
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-stone-200/80 text-[11px]">
                  <div>
                    <span className="text-stone-400 block">Qty</span>
                    <span className="font-mono font-bold text-stone-900 tabular-nums">
                      {inspectedRow.qty} {inspectedRow.uom}
                    </span>
                  </div>
                  <div>
                    <span className="text-stone-400 block">Value</span>
                    <span className="font-mono font-semibold text-stone-700 tabular-nums">
                      {formatCurrency(inspectedRow.unit_price || 0)}
                    </span>
                  </div>
                  <div>
                    <span className="text-stone-400 block">Tracking</span>
                    <select
                      disabled={!canManageStock || updatingTracking}
                      value={inspectedRow.tracking_type}
                      onChange={(e) =>
                        handleTrackingChange(e.target.value as TrackingType)
                      }
                      className="mt-0.5 text-[11px] font-mono bg-white border border-stone-200 rounded px-1 py-0.5 text-stone-800"
                    >
                      <option value="bulk">bulk</option>
                      <option value="lot">lot</option>
                      <option value="serialized">serialized</option>
                    </select>
                  </div>
                </div>

                {(() => {
                  const humanLoc = formatHumanLocationLabel(
                    inspectedRow.location_id,
                    inspectedRow.location_code,
                    cells,
                    tree,
                  );
                  const navTarget = resolveLocationToNavigationTarget(
                    inspectedRow.location_id,
                    inspectedRow.location_code,
                    cells,
                    tree,
                  );
                  return (
                    <div className="pt-2 border-t border-stone-200/80 space-y-2">
                      <div className="flex items-start gap-1.5 text-[11px] text-stone-600">
                        <MapPin className="w-3.5 h-3.5 text-cyan-600 shrink-0 mt-0.5" strokeWidth={1.75} />
                        <div className="min-w-0">
                          <span className="font-semibold text-stone-800 block truncate">
                            {humanLoc}
                          </span>
                          <span className="text-[10px] font-mono text-stone-400">
                            Code: {inspectedRow.location_code}
                            {inspectedRow.serial_number
                              ? ` · SN:${inspectedRow.serial_number}`
                              : ""}
                          </span>
                        </div>
                      </div>
                      {onNavigateToItem && (
                        <button
                          type="button"
                          disabled={!navTarget}
                          onClick={() => onNavigateToItem(inspectedRow)}
                          title={
                            !navTarget
                              ? "Location is not placed on the 2D/3D floorplan"
                              : !hasGateEntrance
                                ? "Add a Gate entrance in Setup to navigate"
                                : "Walk from warehouse Gate to this item in 3D"
                          }
                          className={cn(
                            "w-full h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap",
                            navTarget
                              ? "bg-cyan-600 hover:bg-cyan-700 text-white cursor-pointer"
                              : "bg-stone-200 text-stone-400 cursor-not-allowed",
                          )}
                        >
                          <Navigation className="w-3.5 h-3.5" strokeWidth={1.85} />
                          {navTarget
                            ? "Navigate from Gate"
                            : "Not Mapped on Floorplan"}
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>

              {instances.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                    Serialized Units ({instances.length})
                  </h4>
                  <div className="divide-y divide-stone-100 border border-stone-200 rounded-xl overflow-hidden">
                    {instances.slice(0, 12).map((inst) => (
                      <div
                        key={inst.id}
                        className="px-3 py-2 bg-white flex items-center justify-between text-[11px]"
                      >
                        <div>
                          <div className="font-mono font-semibold text-stone-900">
                            {inst.serial_number}
                          </div>
                          <div className="text-stone-400">
                            {inst.location_code || inst.location_id}
                          </div>
                        </div>
                        <span className="font-mono text-[10.5px] text-stone-600">
                          {inst.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                  Movement Ledger
                </h4>
                {historyLoading ? (
                  <div className="text-xs text-stone-400 py-4 text-center">
                    Loading...
                  </div>
                ) : movements.length === 0 ? (
                  <div className="text-xs text-stone-400 py-4 text-center border border-dashed border-stone-200 rounded-xl">
                    No movements recorded.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {movements.map((mv) => (
                      <div
                        key={mv.id}
                        className="p-2.5 bg-white border border-stone-200 rounded-lg text-[11px] space-y-1"
                      >
                        <div className="flex items-center justify-between font-mono">
                          <span className="font-bold text-stone-800">{mv.type}</span>
                          <span className="font-semibold text-stone-900 tabular-nums">
                            {mv.qty > 0 ? `+${mv.qty}` : mv.qty}
                          </span>
                        </div>
                        <div className="text-stone-500 flex items-center justify-between gap-2">
                          <span className="truncate">
                            {mv.from_location_code || "EXT"} →{" "}
                            {mv.to_location_code || "EXT"}
                          </span>
                          <span className="text-[10px] text-stone-400 shrink-0">
                            {mv.recorded_by || "system"}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              {(canManageStock || activeSearchQuery) && (
                <div className="p-3 border-b border-stone-200 space-y-2 shrink-0">
                  {activeSearchQuery && (
                    <div className="flex items-center justify-between text-[11px] bg-stone-50 border border-stone-200 rounded-lg px-2.5 py-1 text-stone-600">
                      <span className="truncate">
                        Filter: <strong className="font-mono">{activeSearchQuery}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={onClearSearch}
                        className="text-amber-700 font-semibold cursor-pointer ml-2 shrink-0"
                      >
                        Clear
                      </button>
                    </div>
                  )}

                  {canManageStock && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={openPutAwayPanel}
                        leftIcon={<ArrowDownToDot className="w-3.5 h-3.5 text-amber-600" strokeWidth={1.75} />}
                        className="flex-1 justify-center"
                      >
                        Put Away
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => onOpenRegisterInstance(selectedLocationId)}
                        leftIcon={<QrCode className="w-3.5 h-3.5" strokeWidth={1.75} />}
                      >
                        Serial
                      </Button>
                    </div>
                  )}

                  {putAwayOpen && (
                    <form
                      onSubmit={handleSubmitPutAway}
                      className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-xl space-y-2"
                    >
                      <div className="text-[11px] font-bold text-amber-900">
                        Move Stock to {currentLocation?.code || selectedLocationId}
                      </div>
                      {loadingCandidates ? (
                        <div className="text-[11px] text-stone-500 py-1">
                          Loading available stock...
                        </div>
                      ) : stagingCandidates.length === 0 ? (
                        <div className="text-[11px] text-stone-500 py-1">
                          No movable stock available.
                        </div>
                      ) : (
                        <>
                          <select
                            value={selectedCandidateId}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSelectedCandidateId(val);
                              const match = stagingCandidates.find(
                                (c) => c.entry_id === val,
                              );
                              if (match) {
                                setPutAwayQty(
                                  match.tracking_type === "serialized"
                                    ? "1"
                                    : String(Math.min(match.qty, 5)),
                                );
                              }
                            }}
                            className="w-full h-8 px-2 text-xs bg-white border border-amber-200 rounded-lg"
                          >
                            {stagingCandidates.map((c) => (
                              <option key={c.entry_id} value={c.entry_id}>
                                {c.item_code} ({c.qty} {c.uom}) · {c.location_code}
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min={1}
                              max={selectedCandidate?.qty || 1}
                              disabled={selectedCandidate?.tracking_type === "serialized"}
                              value={putAwayQty}
                              onChange={(e) => setPutAwayQty(e.target.value)}
                              className="w-20 h-7 px-2 text-xs font-mono bg-white border border-amber-200 rounded-lg"
                            />
                            <Button
                              type="submit"
                              size="xs"
                              variant="primary"
                              isLoading={submittingPutAway}
                              className="flex-1 justify-center"
                            >
                              Confirm
                            </Button>
                          </div>
                        </>
                      )}
                    </form>
                  )}
                </div>
              )}

              {/* Contents List */}
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-stone-100">
                {contentsLoading ? (
                  <div className="p-6 text-center text-xs text-stone-400">
                    Loading inventory...
                  </div>
                ) : items.length === 0 ? (
                  <div className="p-8 text-center space-y-1.5">
                    <Inbox className="w-6 h-6 text-stone-300 mx-auto" />
                    <div className="text-xs font-semibold text-stone-700">
                      Empty Slot
                    </div>
                  </div>
                ) : (
                  items.map((row) => {
                    const navTarget = resolveLocationToNavigationTarget(
                      row.location_id,
                      row.location_code,
                      cells,
                      tree,
                    );
                    const humanLocation = formatHumanLocationLabel(
                      row.location_id,
                      row.location_code,
                      cells,
                      tree,
                    );
                    return (
                      <div
                        key={row.entry_id}
                        className="p-3 hover:bg-stone-50/90 transition-colors space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => loadItemHistory(row)}
                                className="text-xs font-mono font-bold text-stone-900 hover:text-amber-700 cursor-pointer truncate"
                              >
                                {row.item_code}
                              </button>
                              <span className="text-[10px] font-mono text-stone-400 uppercase">
                                {row.tracking_type}
                              </span>
                            </div>
                            <div className="text-xs text-stone-700 font-medium truncate">
                              {row.item_name}
                            </div>
                            <div className="text-[10.5px] font-mono text-stone-500 mt-0.5 truncate">
                              {humanLocation}
                              {row.serial_number ? ` · SN:${row.serial_number}` : ""}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-xs font-mono font-bold text-stone-900 tabular-nums">
                              {row.qty} {row.uom}
                            </div>
                            <StatusDot status={row.derived_status} />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-1 pt-0.5">
                          {onNavigateToItem && (
                            <button
                              type="button"
                              disabled={!navTarget}
                              onClick={() => onNavigateToItem(row)}
                              title={
                                navTarget
                                  ? `Navigate from Gate to ${humanLocation}`
                                  : "Location is not placed on the 2D/3D floorplan"
                              }
                              className={cn(
                                "px-2 py-1 rounded border text-[10.5px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors",
                                navTarget
                                  ? "border-cyan-200 bg-cyan-50/70 hover:bg-cyan-100 text-cyan-800 cursor-pointer"
                                  : "border-stone-200 bg-stone-50 text-stone-400 cursor-not-allowed",
                              )}
                            >
                              <Navigation className="w-3 h-3" strokeWidth={1.85} />
                              Navigate
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => loadItemHistory(row)}
                            className="px-2 py-1 rounded border border-stone-200 bg-white hover:bg-stone-100 text-[10.5px] font-medium text-stone-600 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <History className="w-3 h-3 text-stone-500" strokeWidth={1.75} />
                            Ledger
                          </button>
                          {canManageStock &&
                            row.derived_status !== "Scrapped" &&
                            row.derived_status !== "Disposed" &&
                            row.derived_status !== "Consumed" && (
                              <button
                                type="button"
                                onClick={() => onOpenTransfer(row)}
                                className="px-2 py-1 rounded border border-stone-200 bg-white hover:bg-stone-100 text-[10.5px] font-medium text-stone-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <ArrowLeftRight className="w-3 h-3 text-amber-600" strokeWidth={1.75} />
                                Move
                              </button>
                            )}
                          {canDisposeOrReleaseQuarantine &&
                            row.derived_status !== "Scrapped" &&
                            row.derived_status !== "Disposed" &&
                            row.derived_status !== "Consumed" && (
                              <button
                                type="button"
                                onClick={() => onOpenDispose(row)}
                                className="px-2 py-1 rounded border border-stone-200 bg-white hover:bg-rose-50 text-[10.5px] font-medium text-rose-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <ShieldAlert className="w-3 h-3 text-rose-600" strokeWidth={1.75} />
                                Scrap
                              </button>
                            )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </>
      )}
    </aside>
  );
};
