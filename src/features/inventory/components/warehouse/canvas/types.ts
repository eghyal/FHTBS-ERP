import type * as THREE from "three";
import type { MannequinFsmState } from "@/features/inventory/components/warehouse/WarehouseMannequin";
import type {
  CameraPreset,
  FocusIsolationTarget,
  NavigateCameraMode,
  WarehouseLayoutCell,
} from "@/features/inventory/components/warehouse/types";

export interface HoveredSlotInfo {
  cellKey: string;
  label: string;
  level: number | null;
  locationId: string | null;
  locationCode: string;
  status: string;
  itemCount: number;
  totalQty: number;
  topItemCode: string | null;
  screenX: number;
  screenY: number;
  hint?: string;
}

export interface SlotProxyMeta {
  kind: "rack-bin" | "zone";
  cell: WarehouseLayoutCell;
  level: number | null;
  locationId: string | null;
  locationCode: string;
  locationName: string;
  status: "Available" | "Reserved" | "Quarantine" | "Empty";
  itemCount: number;
  totalQty: number;
  topItemCode: string | null;
  worldCenter: THREE.Vector3;
  boxSize: THREE.Vector3;
}

export interface FloorStepInterval {
  stepIndex: number;
  minT: number;
  maxT: number;
}

export interface NavSampleResult {
  mannequinState: MannequinFsmState;
  manX: number;
  manY: number;
  manZ: number;
  manYaw: number;
  inspectPitch: number;
  activeLevel: number | null;
  waypointIdx: number;
  activeStepIdx: number;
  arrived: boolean;
  turnIntensity: number;
}

export interface WarehouseSceneController {
  rebuildScene: () => void;
  rebuildRoute: () => void;
  syncNavOverlayVisibility: () => void;
  applyCameraPreset: (preset: CameraPreset) => void;
  focusOnLocation: (locationId: string) => void;
  focusIsolationTarget: (target: FocusIsolationTarget) => void;
  focusWorldPoint: (x: number, y: number, z: number, dist?: number) => void;
  zoomStep: (dir: "in" | "out") => void;
  stepNavWaypoint: (dir: 1 | -1, targetIndex?: number) => void;
  startOrResumeNav: () => void;
  applyNavCameraMode: (mode: NavigateCameraMode) => void;
  skipToThirdPerson: () => void;
  resetThirdPersonCamera: () => void;
  updateSelectionVisual: () => void;
  requestRender: () => void;
}
