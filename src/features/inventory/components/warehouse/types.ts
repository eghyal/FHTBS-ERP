export type LocationType =
  | "warehouse"
  | "zone"
  | "rack"
  | "bin"
  | "staging"
  | "quarantine"
  | "wip"
  | "incoming";

export type TrackingType = "bulk" | "lot" | "serialized";

export type LayoutCellType =
  | "empty"
  | "aisle"
  | "pathway"
  | "rack"
  | "incoming"
  | "serviceable"
  | "custom"
  | "gate"
  | "quarantine"
  | "wip"
  | "staging";

export type RackOrientation = "NS" | "EW";

export type StudioMode = "explore" | "design";
export type CameraPreset = "3d" | "top" | "front" | "side";
export type SlotStatusFilter = "all" | "occupied" | "empty" | "quarantine" | "reserved";
export type NavSpeed = "slow" | "normal";
export type TourSpeed = NavSpeed;
export type NavigateCameraMode = "auto" | "top" | "third-person";
export type NavigateSequenceStage =
  | "top-walk"
  | "dive-to-3p"
  | "third-person"
  | "arrived";
export type MaterialViewMode = "standard" | "heatmap";
export type WayfindingSourceType = "gate" | "incoming" | "staging" | "serviceable";

export interface SpatialViewSettings {
  materialMode: MaterialViewMode;
  tierSlice: number | null;
  showLabels: boolean;
  showShadows: boolean;
  cutawayEnabled: boolean;
  showNavMesh: boolean;
}

export interface FocusIsolationTarget {
  cellKey: string;
  level: number | null;
  locationId: string | null;
  locationCode: string;
  locationName: string;
}

export interface WayfindingStep {
  index: number;
  kind: "start" | "straight" | "left" | "right" | "u-turn" | "climb" | "arrive";
  instruction: string;
  distanceM: number;
  worldX: number;
  worldY?: number;
  worldZ: number;
  level?: number | null;
}

export interface NavigationWaypoint {
  index: number;
  phase: "floor" | "climb";
  label: string;
  subtitle: string;
  level: number | null;
  worldX: number;
  worldY: number;
  worldZ: number;
  lookX: number;
  lookY: number;
  lookZ: number;
}

export interface WayfindingRoute {
  sourceType: WayfindingSourceType;
  sourceCode: string;
  sourceCellKey: string;
  targetCellKey: string;
  targetCode: string;
  targetLevel: number | null;
  pathCoords: Array<{ col_x: number; row_y: number }>;
  worldPoints: Array<[number, number, number]>;
  floorSpinePoints: Array<[number, number, number]>;
  floorTotalMeters: number;
  apronXZ: [number, number];
  rackCenterXZ: [number, number];
  waypoints: NavigationWaypoint[];
  totalMeters: number;
  turnCount: number;
  estSeconds: number;
  steps: WayfindingStep[];
}

export interface FloorHoverCoord {
  colX: number;
  rowY: number;
  rowLabel: string;
  level?: number | null;
}

export interface RackUtilizationRow {
  cellKey: string;
  label: string;
  locationId: string | null;
  levels: number;
  occupiedLevels: number;
  quarantineLevels: number;
  reservedLevels: number;
  totalQty: number;
  utilizationPct: number;
  cell: WarehouseLayoutCell;
}

export interface Warehouse3DHandle {
  zoomStep: (direction: "in" | "out") => void;
  resetCompass: () => void;
  focusOnLocation: (locationId: string) => void;
  focusWorldPoint: (x: number, y: number, z: number, distance?: number) => void;
}

export interface WarehouseSummary {
  warehouse_id: string;
  code: string;
  name: string;
  has_layout: boolean;
  grid_cols: number;
  grid_rows: number;
  default_rack_levels: number;
}

export interface WarehouseLayoutData {
  id: string;
  warehouse_id: string;
  name: string;
  grid_cols: number;
  grid_rows: number;
  cell_size_m: number;
  default_rack_levels: number;
  updated_by?: string | null;
  updated_at?: string | null;
}

export interface WarehouseLayoutCell {
  id?: string;
  layout_id?: string;
  col_x: number;
  row_y: number;
  cell_type: LayoutCellType;
  label: string | null;
  zone_color?: string | null;
  rack_levels: number;
  orientation: RackOrientation;
  location_id: string | null;
}

export interface BinStatusMetric {
  location_id: string;
  parent_id: string | null;
  code: string;
  name: string;
  location_type: LocationType;
  item_count: number;
  total_qty: number;
  status: "Available" | "Reserved" | "Quarantine" | "Empty";
  top_item_code: string | null;
  top_item_name: string | null;
}

export interface LocationTreeNode {
  id: string;
  parent_id: string | null;
  code: string;
  name: string;
  location_type: LocationType;
  is_active: number;
  capacity_notes: string | null;
  direct_item_count: number;
  direct_qty_total: number;
  bulk_qty: number;
  lot_qty: number;
  serialized_count: number;
  total_item_count: number;
  total_qty: number;
  children: LocationTreeNode[];
}

export interface BreadcrumbNode {
  id: string;
  code: string;
  name: string;
  location_type: LocationType;
}

export interface LocationContentRow {
  entry_id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  item_type: string;
  uom: string;
  unit_price: number;
  tracking_type: TrackingType;
  qty: number;
  location_id: string;
  location_code: string;
  location_name: string;
  location_type: LocationType;
  serial_or_lot_id: string | null;
  serial_number: string | null;
  asset_code: string | null;
  grn_id: string | null;
  derived_status:
    | "Quarantine"
    | "Reserved"
    | "Available"
    | "Consumed"
    | "Scrapped"
    | "Disposed"
    | "In Transit";
  raw_status: string;
  updated_at: string | null;
}

export interface StockMovementRow {
  id: string;
  item_id: string;
  project_id: string | null;
  type: string;
  qty: number;
  reference_id: string | null;
  recorded_by: string | null;
  created_at: string;
  from_location_id: string | null;
  to_location_id: string | null;
  reason_code: string | null;
  from_location_code?: string | null;
  from_location_name?: string | null;
  to_location_code?: string | null;
  to_location_name?: string | null;
}

export interface ItemInstanceRow {
  id: string;
  item_id: string;
  serial_number: string;
  asset_code: string | null;
  location_id: string;
  location_code?: string | null;
  location_name?: string | null;
  status: string;
  reason_code?: string | null;
  reference_no?: string | null;
  acquired_at?: string | null;
  disposed_at?: string | null;
}

export interface MasterItemOption {
  id: string;
  item_code: string;
  name: string;
  type: string;
  uom: string;
  tracking_type?: TrackingType;
}

export interface SelectedSlotContext {
  cell: WarehouseLayoutCell | null;
  level: number | null;
  locationId: string;
  locationCode: string;
  locationName: string;
}

export function flattenLocations(
  nodes: LocationTreeNode[],
  depth = 0,
): Array<{ node: LocationTreeNode; depth: number }> {
  const list: Array<{ node: LocationTreeNode; depth: number }> = [];
  for (const n of nodes) {
    list.push({ node: n, depth });
    if (n.children?.length) {
      list.push(...flattenLocations(n.children, depth + 1));
    }
  }
  return list;
}

export function coordKey(colX: number, rowY: number): string {
  return `${colX}:${rowY}`;
}

export const CUSTOM_ZONE_COLOR_PRESETS: Array<{ hex: string; name: string }> = [
  { hex: "#D97706", name: "Amber" },
  { hex: "#7C3AED", name: "Violet" },
  { hex: "#0D9488", name: "Teal" },
  { hex: "#EA580C", name: "Safety Orange" },
  { hex: "#DB2777", name: "Magenta" },
  { hex: "#475569", name: "Slate" },
];

export function normalizeHexColor(
  raw?: string | null,
  fallback = "#D97706",
): string {
  const s = String(raw || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : fallback;
}

export function getZoneAccentHex(
  cellType: LayoutCellType,
  zoneColor?: string | null,
): string {
  switch (cellType) {
    case "pathway":
    case "aisle":
      return "#16A34A";
    case "incoming":
      return "#DC2626";
    case "serviceable":
      return "#2563EB";
    case "custom":
      return normalizeHexColor(zoneColor, "#D97706");
    case "gate":
      return "#0891B2";
    case "quarantine":
      return "#E11D48";
    case "wip":
      return "#D97706";
    case "staging":
      return "#059669";
    case "rack":
      return "#D97706";
    default:
      return "#64748B";
  }
}

export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = normalizeHexColor(hex, "#64748B").slice(1);
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function blendHexColors(
  baseHex: string,
  mixHex: string,
  mixWeight: number,
): number {
  const [r1, g1, b1] = hexToRgbTuple(baseHex);
  const [r2, g2, b2] = hexToRgbTuple(mixHex);
  const w = Math.min(1, Math.max(0, mixWeight));
  const r = Math.round(r1 * (1 - w) + r2 * w);
  const g = Math.round(g1 * (1 - w) + g2 * w);
  const b = Math.round(b1 * (1 - w) + b2 * w);
  return (r << 16) | (g << 8) | b;
}

export function hexWithAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgbTuple(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

