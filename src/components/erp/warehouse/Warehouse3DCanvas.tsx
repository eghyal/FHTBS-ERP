import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { useTheme } from "@/contexts/ThemeContext";
import {
  computeOccludingCellKeys,
  rowIndexToLabel,
  shelfCenterY,
} from "./spatialRouting";
import {
  buildWarehouseNavSystem,
  resolveSafeCameraPose,
  type WarehouseNavSystem,
  type WarehouseObstacleCollider,
} from "./warehouseNavMesh";
import {
  createWarehouseMannequinRig,
  type MannequinFsmState,
} from "./WarehouseMannequin";
import {
  blendHexColors,
  coordKey,
  getZoneAccentHex,
  normalizeHexColor,
  type BinStatusMetric,
  type CameraPreset,
  type FloorHoverCoord,
  type FocusIsolationTarget,
  type LocationTreeNode,
  type NavSpeed,
  type NavigateCameraMode,
  type NavigateSequenceStage,
  type NavigationWaypoint,
  type SlotStatusFilter,
  type SpatialViewSettings,
  type Warehouse3DHandle,
  type WarehouseLayoutCell,
  type WarehouseLayoutData,
  type WayfindingRoute,
} from "./types";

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

interface Warehouse3DCanvasProps {
  layout: WarehouseLayoutData;
  cells: WarehouseLayoutCell[];
  binMetrics: Record<string, BinStatusMetric>;
  tree: LocationTreeNode[];
  cameraPreset: CameraPreset;
  presetTrigger: number;
  navPlaying: boolean;
  navSpeed: NavSpeed;
  navCameraMode: NavigateCameraMode;
  navSkipTo3PSignal?: number;
  navResetCamSignal?: number;
  navStepSignal: { dir: 1 | -1; seq: number; targetIndex?: number };
  statusFilter: SlotStatusFilter;
  selectedCellKey: string | null;
  selectedLevel: number | null;
  rackEditorCellKey?: string | null;
  focusedLocationId: string | null;
  viewSettings: SpatialViewSettings;
  isolatedTarget: FocusIsolationTarget | null;
  wayfindingRoute: WayfindingRoute | null;
  onSelectSlot: (payload: {
    cell: WarehouseLayoutCell;
    level: number | null;
    locationId: string | null;
    locationCode: string;
    locationName: string;
  }) => void;
  onSelectRackCorner?: (cell: WarehouseLayoutCell) => void;
  onFocusSlot: (payload: FocusIsolationTarget) => void;
  onHoverFloorCoord?: (coord: FloorHoverCoord | null) => void;
  onLockFloorCoord?: (coord: FloorHoverCoord) => void;
  onNavPausedByUser: () => void;
  onNavArrived?: () => void;
  onNavStageChange?: (stage: NavigateSequenceStage | null) => void;
  onNavOrbitOverrideChange?: (active: boolean) => void;
  onNavProgress?: (
    waypointIndex: number,
    totalWaypoints: number,
    waypoint: NavigationWaypoint | null,
    activeStepIndex?: number,
  ) => void;
  onNavContextChange?: (ctx: {
    navSystem: WarehouseNavSystem | null;
    colliders: WarehouseObstacleCollider[];
  }) => void;
}

interface SlotProxyMeta {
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

// Pre-allocated math helpers outside render loops (zero GC churn)
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _vecD = new THREE.Vector3();
const _vecForward = new THREE.Vector3();
const _vecRight = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _mouse = new THREE.Vector2();
const _floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.02);
const _navWalkCam = new THREE.Vector3();
const _navWalkLook = new THREE.Vector3();
const _navClimbCam = new THREE.Vector3();
const _navClimbLook = new THREE.Vector3();
const _navPosePos = new THREE.Vector3();
const _navPoseLook = new THREE.Vector3();
const _navSteerFwd = new THREE.Vector3();
const _navLookAhead = new THREE.Vector3();
const _topCamPos = new THREE.Vector3();
const _topCamLook = new THREE.Vector3();
const _diveP0 = new THREE.Vector3();
const _diveP1 = new THREE.Vector3();
const _diveP2 = new THREE.Vector3();
const _diveLook0 = new THREE.Vector3();
const _diveLook2 = new THREE.Vector3();
const _diveSafePos = new THREE.Vector3();
const _diveSafeLook = new THREE.Vector3();
const _modeSrcPos = new THREE.Vector3();
const _modeSrcLook = new THREE.Vector3();
const _blendCamPos = new THREE.Vector3();
const _blendCamLook = new THREE.Vector3();
const _prevOrbitTarget = new THREE.Vector3();
const _nextOrbitTarget = new THREE.Vector3();
const _orbitTargetDelta = new THREE.Vector3();
const _navTurnBack = new THREE.Vector3();
const _navTurnNow = new THREE.Vector3();
const _navTurnMid = new THREE.Vector3();
const _navTurnFar = new THREE.Vector3();
const _camHeadingScratch = { fx: 0, fz: -1 };

function smootherstep01(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c * c * c * (c * (c * 6 - 15) + 10);
}

const LIGHT_STUDIO_BG_HEX = 0xf5f4ef;
const DARK_STUDIO_BG_HEX = 0x0d1016;
const LIGHT_SLAB_HEX = 0xe8e6df;
const DARK_SLAB_HEX = 0x141922;
const BAY_HEIGHT_M = 1.18;
const RACK_BASE_CLEARANCE_M = 0.08;

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2") || probe.getContext("webgl");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createArchitecturalFloorTexture(
  cols: number,
  rows: number,
  isDark: boolean,
): THREE.CanvasTexture {
  const tilePx = 128;
  const width = Math.min(2048, cols * tilePx);
  const height = Math.min(2048, rows * tilePx);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = isDark ? "#161b24" : "#eceae3";
  ctx.fillRect(0, 0, width, height);

  const stepX = width / cols;
  const stepY = height / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if ((r + c) % 2 === 0) {
        ctx.fillStyle = isDark
          ? "rgba(255, 255, 255, 0.025)"
          : "rgba(255, 255, 255, 0.24)";
        ctx.fillRect(c * stepX, r * stepY, stepX, stepY);
      }
    }
  }

  ctx.strokeStyle = isDark
    ? "rgba(148, 163, 184, 0.14)"
    : "rgba(120, 113, 108, 0.22)";
  ctx.lineWidth = Math.max(1, width / 900);
  for (let c = 0; c <= cols; c++) {
    const x = Math.round(c * stepX) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let r = 0; r <= rows; r++) {
    const y = Math.round(r * stepY) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  ctx.fillStyle = isDark
    ? "rgba(148, 163, 184, 0.28)"
    : "rgba(87, 83, 78, 0.35)";
  const tick = Math.max(3, Math.round(stepX * 0.04));
  for (let r = 1; r < rows; r++) {
    for (let c = 1; c < cols; c++) {
      ctx.fillRect(c * stepX - tick * 0.5, r * stepY - 1, tick, 2);
      ctx.fillRect(c * stepX - 1, r * stepY - tick * 0.5, 2, tick);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createAisleStripeTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = isDark ? "#10281b" : "#dcfce7";
  ctx.fillRect(0, 0, 128, 128);

  // Industrial green safety boundary stripes
  ctx.fillStyle = isDark ? "rgba(34, 197, 94, 0.55)" : "rgba(22, 163, 74, 0.65)";
  ctx.fillRect(4, 0, 5, 128);
  ctx.fillRect(119, 0, 5, 128);

  // Centerline guide
  ctx.strokeStyle = isDark
    ? "rgba(74, 222, 128, 0.34)"
    : "rgba(22, 163, 74, 0.38)";
  ctx.lineWidth = 4;
  ctx.setLineDash([12, 12]);
  ctx.beginPath();
  ctx.moveTo(64, 0);
  ctx.lineTo(64, 128);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLabelBadgeTexture(
  text: string,
  accentHex: string,
  isDark: boolean,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 80;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, 256, 80);

  // Pill card with crisp border (non-blur)
  const x = 8;
  const y = 12;
  const w = 240;
  const h = 56;
  const r = 14;

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();

  ctx.fillStyle = isDark ? "rgba(20, 25, 34, 0.92)" : "rgba(255, 255, 255, 0.94)";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = accentHex;
  ctx.stroke();

  // Accent bar
  ctx.fillStyle = accentHex;
  ctx.fillRect(x + 14, y + 14, 7, h - 28);

  const clipped = text.slice(0, 12);
  ctx.fillStyle = isDark ? "#f1f5f9" : "#1c1917";
  ctx.font =
    clipped.length > 9
      ? "700 21px 'JetBrains Mono', monospace"
      : "700 26px 'JetBrains Mono', monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(clipped, 138, 41);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function indexLocationTree(nodes: LocationTreeNode[]): Map<string, LocationTreeNode> {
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

function createGateGlowTexture(darkMode: boolean): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, size, size);

  const outerGrad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.14,
    size / 2,
    size / 2,
    size * 0.5,
  );
  outerGrad.addColorStop(
    0,
    darkMode ? "rgba(56, 189, 248, 0.42)" : "rgba(37, 99, 235, 0.34)",
  );
  outerGrad.addColorStop(
    0.58,
    darkMode ? "rgba(37, 99, 235, 0.28)" : "rgba(59, 130, 246, 0.22)",
  );
  outerGrad.addColorStop(1, "rgba(37, 99, 235, 0)");
  ctx.fillStyle = outerGrad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = darkMode
    ? "rgba(125, 211, 252, 0.9)"
    : "rgba(59, 130, 246, 0.85)";
  ctx.lineWidth = 10;
  ctx.shadowColor = "rgba(56, 189, 248, 0.95)";
  ctx.shadowBlur = 22;
  ctx.strokeRect(30, 30, size - 60, size - 60);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildGateZoneGroup(params: {
  cx: number;
  cz: number;
  cellSize: number;
  label: string;
  darkMode: boolean;
  showLabel: boolean;
}): THREE.Group {
  const { cx, cz, cellSize, label, darkMode, showLabel } = params;
  const group = new THREE.Group();
  group.position.set(cx, 0, cz);

  // Outer soft luminous blue aura around the Gate footprint
  const haloMat = new THREE.MeshBasicMaterial({
    map: createGateGlowTexture(darkMode),
    transparent: true,
    opacity: darkMode ? 0.95 : 0.85,
    blending: darkMode ? THREE.AdditiveBlending : THREE.NormalBlending,
    depthWrite: false,
  });
  const haloPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(cellSize * 1.16, cellSize * 1.16),
    haloMat,
  );
  haloPlane.rotation.x = -Math.PI / 2;
  haloPlane.position.y = 0.015;
  haloPlane.renderOrder = 4;
  group.add(haloPlane);

  // Main glowing electric-blue Gate floor pad
  const padMat = new THREE.MeshStandardMaterial({
    color: darkMode ? 0x1d4ed8 : 0x60a5fa,
    emissive: 0x2563eb,
    emissiveIntensity: darkMode ? 0.95 : 0.55,
    roughness: 0.28,
    metalness: 0.1,
    transparent: true,
    opacity: darkMode ? 0.78 : 0.7,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(cellSize * 0.9, 0.028, cellSize * 0.9),
    padMat,
  );
  pad.position.set(0, 0.02, 0);
  pad.receiveShadow = true;
  group.add(pad);

  // Luminous neon-blue perimeter border strips
  const glowBorderMat = new THREE.MeshStandardMaterial({
    color: 0x93c5fd,
    emissive: 0x38bdf8,
    emissiveIntensity: darkMode ? 1.8 : 1.35,
    roughness: 0.18,
    metalness: 0.12,
  });
  const edgeSpan = cellSize * 0.9;
  const edgeOffset = cellSize * 0.425;
  const hGeo = new THREE.BoxGeometry(edgeSpan, 0.022, 0.065);
  const vGeo = new THREE.BoxGeometry(0.065, 0.022, edgeSpan);

  for (const sign of [-1, 1]) {
    const hStrip = new THREE.Mesh(hGeo, glowBorderMat);
    hStrip.position.set(0, 0.038, sign * edgeOffset);
    const vStrip = new THREE.Mesh(vGeo, glowBorderMat);
    vStrip.position.set(sign * edgeOffset, 0.038, 0);
    group.add(hStrip, vStrip);
  }

  // Subtle inner glowing core bar
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0xbae6fd,
    emissive: 0x3b82f6,
    emissiveIntensity: darkMode ? 1.25 : 0.9,
    roughness: 0.25,
    metalness: 0.1,
  });
  const innerCore = new THREE.Mesh(
    new THREE.BoxGeometry(cellSize * 0.36, 0.014, cellSize * 0.36),
    coreMat,
  );
  innerCore.position.set(0, 0.036, 0);
  group.add(innerCore);

  if (showLabel) {
    const sprMat = new THREE.SpriteMaterial({
      map: createLabelBadgeTexture(label.toUpperCase(), "#2563EB", darkMode),
      transparent: true,
      depthWrite: false,
    });
    const spr = new THREE.Sprite(sprMat);
    spr.position.set(0, 0.72, 0);
    spr.scale.set(1.22, 0.38, 1);
    group.add(spr);
  }

  return group;
}

function disposeObjectSubtree(root: THREE.Object3D) {
  root.traverse((obj) => {
    const anyObj = obj as any;
    if (anyObj.geometry && typeof anyObj.geometry.dispose === "function") {
      anyObj.geometry.dispose();
    }
    if (anyObj.material) {
      const mats = Array.isArray(anyObj.material)
        ? anyObj.material
        : [anyObj.material];
      for (const m of mats) {
        if (m.map && typeof m.map.dispose === "function") m.map.dispose();
        if (typeof m.dispose === "function") m.dispose();
      }
    }
  });
}

export const Warehouse3DCanvas = forwardRef<
  Warehouse3DHandle,
  Warehouse3DCanvasProps
>(
  (
    {
      layout,
      cells,
      binMetrics,
      tree,
      cameraPreset,
      presetTrigger,
      navPlaying,
      navSpeed,
      navCameraMode,
      navSkipTo3PSignal = 0,
      navResetCamSignal = 0,
      navStepSignal,
      statusFilter,
      selectedCellKey,
      selectedLevel,
      rackEditorCellKey = null,
      focusedLocationId,
      viewSettings,
      isolatedTarget,
      wayfindingRoute,
      onSelectSlot,
      onSelectRackCorner,
      onFocusSlot,
      onHoverFloorCoord,
      onLockFloorCoord,
      onNavPausedByUser,
      onNavArrived,
      onNavStageChange,
      onNavOrbitOverrideChange,
      onNavProgress,
      onNavContextChange,
    },
    ref,
  ) => {
    const { isDark } = useTheme();
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [contextLost, setContextLost] = useState(false);
    const [webglUnavailable, setWebglUnavailable] = useState(false);
    const [hoveredSlot, setHoveredSlot] = useState<HoveredSlotInfo | null>(null);

    const propsRef = useRef({
      layout,
      cells,
      binMetrics,
      tree,
      statusFilter,
      selectedCellKey,
      selectedLevel,
      rackEditorCellKey,
      navPlaying,
      navSpeed,
      navCameraMode,
      isDark,
      viewSettings,
      isolatedTarget,
      wayfindingRoute,
      onSelectSlot,
      onSelectRackCorner,
      onFocusSlot,
      onHoverFloorCoord,
      onLockFloorCoord,
      onNavPausedByUser,
      onNavArrived,
      onNavStageChange,
      onNavOrbitOverrideChange,
      onNavProgress,
      onNavContextChange,
    });
    propsRef.current = {
      layout,
      cells,
      binMetrics,
      tree,
      statusFilter,
      selectedCellKey,
      selectedLevel,
      rackEditorCellKey,
      navPlaying,
      navSpeed,
      navCameraMode,
      isDark,
      viewSettings,
      isolatedTarget,
      wayfindingRoute,
      onSelectSlot,
      onSelectRackCorner,
      onFocusSlot,
      onHoverFloorCoord,
      onLockFloorCoord,
      onNavPausedByUser,
      onNavArrived,
      onNavStageChange,
      onNavOrbitOverrideChange,
      onNavProgress,
      onNavContextChange,
    };

    const sceneCtrlRef = useRef<{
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
    } | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        zoomStep: (dir) => sceneCtrlRef.current?.zoomStep(dir),
        resetCompass: () => sceneCtrlRef.current?.applyCameraPreset("3d"),
        focusOnLocation: (locId) => sceneCtrlRef.current?.focusOnLocation(locId),
        focusWorldPoint: (x, y, z, dist) =>
          sceneCtrlRef.current?.focusWorldPoint(x, y, z, dist),
      }),
      [],
    );

    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareGl();
      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: !isSoftwareGl,
          powerPreference: "high-performance",
        });
      } catch {
        setWebglUnavailable(true);
        return;
      }

      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
      );
      renderer.shadowMap.enabled =
        !isSoftwareGl && propsRef.current.viewSettings.showShadows;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = "block";
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      container.innerHTML = "";
      container.appendChild(renderer.domElement);

      const initialDark = propsRef.current.isDark;
      const initialBg = initialDark ? DARK_STUDIO_BG_HEX : LIGHT_STUDIO_BG_HEX;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(initialBg);
      scene.fog = new THREE.Fog(initialBg, 46, 130);

      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = envTarget.texture;
      pmremGenerator.dispose();

      const width = Math.max(container.clientWidth, 300);
      const height = Math.max(container.clientHeight, 300);
      const camera = new THREE.PerspectiveCamera(44, width / height, 0.25, 240);
      camera.position.set(16, 15, 22);

      renderer.setSize(width, height);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.075;
      controls.maxPolarAngle = Math.PI / 2 - 0.03;
      controls.minPolarAngle = 0.002;
      controls.minDistance = 3.2;
      controls.maxDistance = 120;
      controls.target.set(0, 1.2, 0);

      const hemiLight = new THREE.HemisphereLight(
        initialDark ? 0xdbeafe : 0xffffff,
        initialDark ? 0x161b24 : 0xd6d3cd,
        initialDark ? 0.78 : 0.92,
      );
      hemiLight.position.set(0, 35, 0);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(
        initialDark ? 0xf8fafc : 0xfff9ee,
        initialDark ? 1.25 : 1.35,
      );
      keyLight.position.set(22, 32, 18);
      keyLight.castShadow =
        !isSoftwareGl && propsRef.current.viewSettings.showShadows;
      keyLight.shadow.mapSize.set(1536, 1536);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 95;
      const d = 28;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(
        initialDark ? 0x60a5fa : 0xe0f2fe,
        initialDark ? 0.65 : 0.45,
      );
      rimLight.position.set(-20, 18, -22);
      scene.add(rimLight);

      const warehouseRoot = new THREE.Group();
      const routeGroup = new THREE.Group();
      const navMeshGroup = new THREE.Group();
      navMeshGroup.visible = Boolean(propsRef.current.viewSettings.showNavMesh);
      const mannequin = createWarehouseMannequinRig(initialDark);
      mannequin.root.visible = false;
      scene.add(warehouseRoot, routeGroup, navMeshGroup, mannequin.root);

      // Highlight frame for active selected rack bin
      const highlightGeo = new THREE.BoxGeometry(1, 1, 1);
      const highlightEdges = new THREE.EdgesGeometry(highlightGeo);
      const highlightLineMat = new THREE.LineBasicMaterial({
        color: initialDark ? 0xf1f5f9 : 0x1c1917,
        transparent: true,
        opacity: 0.94,
      });
      const selectionOutline = new THREE.LineSegments(
        highlightEdges,
        highlightLineMat,
      );
      selectionOutline.visible = false;
      selectionOutline.renderOrder = 22;
      scene.add(selectionOutline);

      // Grounded Focus Beacon Ring (highlights isolated rack/bin footprint)
      const beaconRingGeo = new THREE.RingGeometry(0.62, 0.78, 36);
      const beaconRingMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const beaconRing = new THREE.Mesh(beaconRingGeo, beaconRingMat);
      beaconRing.rotation.x = -Math.PI / 2;
      beaconRing.visible = false;
      beaconRing.renderOrder = 21;
      scene.add(beaconRing);

      const hoverGeo = new THREE.BoxGeometry(1, 1, 1);
      const hoverMat = new THREE.MeshBasicMaterial({
        color: 0xd97706,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      });
      const hoverMesh = new THREE.Mesh(hoverGeo, hoverMat);
      hoverMesh.visible = false;
      hoverMesh.renderOrder = 19;
      scene.add(hoverMesh);

      const cornerHoverRingGeo = new THREE.RingGeometry(0.145, 0.21, 24);
      const cornerHoverRingMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const cornerHoverRing = new THREE.Mesh(cornerHoverRingGeo, cornerHoverRingMat);
      cornerHoverRing.rotation.x = -Math.PI / 2;
      cornerHoverRing.visible = false;
      cornerHoverRing.renderOrder = 23;
      scene.add(cornerHoverRing);

      const cornerActiveRingGeo = new THREE.RingGeometry(0.16, 0.235, 24);
      const cornerActiveRingMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.98,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const cornerActiveRing = new THREE.Mesh(cornerActiveRingGeo, cornerActiveRingMat);
      cornerActiveRing.rotation.x = -Math.PI / 2;
      cornerActiveRing.visible = false;
      cornerActiveRing.renderOrder = 24;
      scene.add(cornerActiveRing);

      const raycaster = new THREE.Raycaster();
      raycaster.layers.set(1);

      let clickableProxies: THREE.Mesh[] = [];
      let proxyMetaList: SlotProxyMeta[] = [];
      let cornerProxies: THREE.Mesh[] = [];
      let rackCornerPosMap = new Map<string, { x: number; z: number }>();

      // Three-Pathfinding NavMesh & 3D Obstacle Colliders
      let navSystem: WarehouseNavSystem | null = null;
      let lastNavLayoutSig = "";

      // Two-stage navigation timeline & camera rig state:
      // Stage 1 ("top-walk"): pure 90-degree top-down blueprint walk [0..1+extraLevels]
      // Stage 2 ("dive-to-3p"): C2 curved crane descent from overhead to Gate shoulder pose
      // Stage 3 ("third-person"): over-the-shoulder walk [0..1] + sequential 1/1 climb [1..1+extraLevels]
      let navTimelineT = 0;
      let navSequenceStage: NavigateSequenceStage | null = null;
      let lastReportedStage: NavigateSequenceStage | null = null;
      let userOrbitOverride = false;
      let lastReportedOrbitOverride = false;
      let topHoldTimer = 0;
      let diveTimer = 0;
      let diveTargetTimelineT = 0;
      let modeBlendActive = false;
      let modeBlendT = 0;
      let modeBlendDuration = 0.62;
      let lastReportedNavIdx = -1;
      let lastReportedStepIdx = -1;
      let activeFloorStepIntervals: Array<{
        stepIndex: number;
        minT: number;
        maxT: number;
      }> = [];
      let activeRoutePath: THREE.CurvePath<THREE.Vector3> | null = null;
      let activeFloorPts: THREE.Vector3[] = [];
      let activeFloorCumDist: number[] = [];
      let activeFloorTotalM = 0;
      let activeMannequinState: MannequinFsmState = "idle";
      let smoothTurnZoom = 0;
      let smoothCamYaw = 0;
      let hasSmoothCamYaw = false;
      let routeChevrons: THREE.Mesh[] = [];
      let climbTierRings = new Map<number, THREE.Mesh>();
      let routePhase = 0;

      // Occlusion state tracking (avoids unnecessary rebuilds during orbit)
      let lastOccludedSig = "";
      let occlusionCooldownMs = 0;

      // WASD / Arrow keyboard hold tracking
      const keysHeld = new Set<string>();

      const camGoalPos = new THREE.Vector3().copy(camera.position);
      const camGoalTarget = new THREE.Vector3().copy(controls.target);
      let camTransitionActive = false;

      let frameId = 0;
      let renderBusy = false;
      let renderDirty = false;
      let disposed = false;
      let lastTimeMs = performance.now();

      function afterDraw(cb: () => void) {
        try {
          const gl = renderer.getContext() as WebGL2RenderingContext;
          if (!gl || typeof gl.fenceSync !== "function") {
            frameId = window.setTimeout(cb, 80);
            return;
          }
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          const poll = () => {
            if (disposed) return;
            const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
            if (state === gl.UNSIGNALED) {
              frameId = window.setTimeout(poll, 6);
            } else {
              if (sync) gl.deleteSync(sync);
              frameId = window.setTimeout(cb, 80);
            }
          };
          frameId = window.setTimeout(poll, 6);
        } catch {
          frameId = window.setTimeout(cb, 80);
        }
      }

      function sampleFloorSpineAtDist(
        distM: number,
        outPos: THREE.Vector3,
      ) {
        if (activeFloorPts.length === 0) {
          outPos.set(0, 0.04, 0);
          return;
        }
        if (activeFloorPts.length === 1 || activeFloorTotalM <= 0.001) {
          outPos.copy(activeFloorPts[0]);
          outPos.y = 0.04;
          return;
        }
        const clamped = THREE.MathUtils.clamp(distM, 0, activeFloorTotalM);
        let seg = activeFloorCumDist.length - 2;
        for (let i = 0; i < activeFloorCumDist.length - 1; i++) {
          if (clamped <= activeFloorCumDist[i + 1]) {
            seg = i;
            break;
          }
        }
        const d0 = activeFloorCumDist[seg];
        const d1 = activeFloorCumDist[seg + 1];
        const span = Math.max(0.0001, d1 - d0);
        const alpha = THREE.MathUtils.clamp((clamped - d0) / span, 0, 1);
        outPos.lerpVectors(activeFloorPts[seg], activeFloorPts[seg + 1], alpha);
        outPos.y = 0.04;
      }

      function resolveActiveStepIndex(
        clampedT: number,
        activeLevel: number | null,
        arrived: boolean,
        route: WayfindingRoute,
      ): number {
        const steps = route.steps;
        if (!steps || steps.length === 0) return 0;
        if (arrived) return steps.length - 1;

        if (clampedT <= 1.0) {
          for (let i = 0; i < activeFloorStepIntervals.length; i++) {
            const iv = activeFloorStepIntervals[i];
            if (clampedT >= iv.minT && clampedT <= iv.maxT) {
              return iv.stepIndex;
            }
          }
          if (clampedT > 0.94 && route.targetLevel && route.targetLevel > 1) {
            const baseIdx = steps.findIndex(
              (s) => s.kind === "climb" && (s.level === 1 || s.level == null),
            );
            if (baseIdx >= 0) return baseIdx;
          }
          return activeFloorStepIntervals.length > 0
            ? activeFloorStepIntervals[activeFloorStepIntervals.length - 1]
                .stepIndex
            : 0;
        }

        if (activeLevel != null) {
          const climbIdx = steps.findIndex(
            (s) =>
              (s.kind === "climb" || s.kind === "arrive") &&
              s.level === activeLevel,
          );
          if (climbIdx >= 0) return climbIdx;
        }
        const fallbackClimb = steps.findIndex((s) => s.kind === "climb");
        return fallbackClimb >= 0 ? fallbackClimb : steps.length - 1;
      }

      function computeFloorTurnIntensity(distM: number): number {
        if (activeFloorPts.length < 3 || activeFloorTotalM <= 0.4) return 0;
        sampleFloorSpineAtDist(Math.max(0, distM - 1.15), _navTurnBack);
        sampleFloorSpineAtDist(distM, _navTurnNow);
        sampleFloorSpineAtDist(
          Math.min(activeFloorTotalM, distM + 1.05),
          _navTurnMid,
        );
        sampleFloorSpineAtDist(
          Math.min(activeFloorTotalM, distM + 2.35),
          _navTurnFar,
        );

        let dx0 = _navTurnNow.x - _navTurnBack.x;
        let dz0 = _navTurnNow.z - _navTurnBack.z;
        let dx1 = _navTurnMid.x - _navTurnNow.x;
        let dz1 = _navTurnMid.z - _navTurnNow.z;
        let dx2 = _navTurnFar.x - _navTurnMid.x;
        let dz2 = _navTurnFar.z - _navTurnMid.z;

        const l0 = Math.hypot(dx0, dz0);
        const l1 = Math.hypot(dx1, dz1);
        const l2 = Math.hypot(dx2, dz2);

        if (l1 < 0.05) return 0;
        dx1 /= l1;
        dz1 /= l1;

        let ang1 = 0;
        let angWide = 0;
        if (l0 >= 0.05) {
          dx0 /= l0;
          dz0 /= l0;
          ang1 = Math.acos(THREE.MathUtils.clamp(dx0 * dx1 + dz0 * dz1, -1, 1));
        }

        let ang2 = 0;
        if (l2 >= 0.05) {
          dx2 /= l2;
          dz2 /= l2;
          ang2 = Math.acos(THREE.MathUtils.clamp(dx1 * dx2 + dz1 * dz2, -1, 1));
          if (l0 >= 0.05) {
            angWide = Math.acos(
              THREE.MathUtils.clamp(dx0 * dx2 + dz0 * dz2, -1, 1),
            );
          }
        }

        const maxTurnRad = Math.max(ang1, ang2 * 0.94, angWide * 0.88);
        return THREE.MathUtils.smoothstep(maxTurnRad, 0.16, 0.78);
      }

      function evaluateNavSample(
        timelineT: number,
        route: WayfindingRoute,
        turnZoomOverride?: number,
        camHeadingOverride?: { fx: number; fz: number } | null,
      ): {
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
      } {
        const extraLevels =
          route.targetLevel && route.targetLevel > 1 ? route.targetLevel - 1 : 0;
        const maxT = 1 + extraLevels;
        const clampedT = THREE.MathUtils.clamp(timelineT, 0, maxT);

        const [rx, rz] = route.rackCenterXZ;
        const [apronX, apronZ] = route.apronXZ;
        let aisleOutX = apronX - rx;
        let aisleOutZ = apronZ - rz;
        const outLen = Math.hypot(aisleOutX, aisleOutZ);
        if (outLen > 0.05) {
          aisleOutX /= outLen;
          aisleOutZ /= outLen;
        } else {
          aisleOutX = 0;
          aisleOutZ = 1;
        }
        const aisleLatX = -aisleOutZ;
        const aisleLatZ = aisleOutX;
        const rackFaceYaw = Math.atan2(rx - apronX, rz - apronZ);

        // Find index breakdown in route.waypoints (floor waypoints vs climb waypoints)
        const wps = route.waypoints;
        let firstClimbWpIdx = wps.findIndex((w) => w.phase === "climb");
        if (firstClimbWpIdx < 0) firstClimbWpIdx = wps.length;
        const floorWpCount = Math.max(1, firstClimbWpIdx);

        if (clampedT <= 1.0 && activeFloorPts.length >= 2) {
          const dist = clampedT * activeFloorTotalM;
          sampleFloorSpineAtDist(dist, _navPosePos);
          sampleFloorSpineAtDist(
            Math.min(activeFloorTotalM, dist + 0.55),
            _navSteerFwd,
          );

          let fx = _navSteerFwd.x - _navPosePos.x;
          let fz = _navSteerFwd.z - _navPosePos.z;
          const fLen = Math.hypot(fx, fz);
          if (fLen > 0.02) {
            fx /= fLen;
            fz /= fLen;
          } else {
            fx = rx - _navPosePos.x;
            fz = rz - _navPosePos.z;
            const rLen = Math.hypot(fx, fz) || 1;
            fx /= rLen;
            fz /= rLen;
          }

          let walkYaw = Math.atan2(fx, fz);
          // Smoothly rotate mannequin toward rack face in final 0.75m at apron
          const isRackTarget = route.targetLevel !== null;
          if (isRackTarget && activeFloorTotalM - dist < 0.75) {
            const turnBlend = THREE.MathUtils.smoothstep(
              dist,
              Math.max(0, activeFloorTotalM - 0.75),
              activeFloorTotalM,
            );
            let dYaw = (rackFaceYaw - walkYaw) % (Math.PI * 2);
            if (dYaw > Math.PI) dYaw -= Math.PI * 2;
            if (dYaw < -Math.PI) dYaw += Math.PI * 2;
            walkYaw += dYaw * turnBlend;
          }

          // Smooth follow heading + dynamic crane pullback on turns
          let camFx = fx;
          let camFz = fz;
          if (camHeadingOverride) {
            camFx = camHeadingOverride.fx;
            camFz = camHeadingOverride.fz;
          } else {
            sampleFloorSpineAtDist(Math.max(0, dist - 0.65), _navTurnBack);
            sampleFloorSpineAtDist(
              Math.min(activeFloorTotalM, dist + 1.45),
              _navTurnMid,
            );
            const cDx = _navTurnMid.x - _navTurnBack.x;
            const cDz = _navTurnMid.z - _navTurnBack.z;
            const cLen = Math.hypot(cDx, cDz);
            if (cLen > 0.04) {
              camFx = cDx / cLen;
              camFz = cDz / cLen;
            }
          }

          const rawTurn = computeFloorTurnIntensity(dist);
          const approachStart = Math.max(0, activeFloorTotalM - 1.6);
          const approachT = isRackTarget
            ? THREE.MathUtils.smoothstep(dist, approachStart, activeFloorTotalM)
            : 0;

          const effectiveTurn =
            (turnZoomOverride !== undefined ? turnZoomOverride : rawTurn) *
            (1 - approachT);
          const uTurn = smootherstep01(effectiveTurn);

          // Straight: crisp 3.7m shoulder follow. Turn: smooth crane zoom-out to 6.1m & 4.25m elevation
          const followBackM = THREE.MathUtils.lerp(3.7, 6.1, uTurn);
          const camHeightM = THREE.MathUtils.lerp(2.2, 4.25, uTurn);
          const shoulderRightM = THREE.MathUtils.lerp(0.62, 0.24, uTurn);
          const lookAheadDistM = THREE.MathUtils.lerp(2.05, 0.72, uTurn);
          const lookY = THREE.MathUtils.lerp(1.15, 1.02, uTurn);

          sampleFloorSpineAtDist(
            Math.min(activeFloorTotalM, dist + lookAheadDistM),
            _navLookAhead,
          );

          const rightX = -camFz;
          const rightZ = camFx;
          _navWalkCam.set(
            _navPosePos.x - camFx * followBackM + rightX * shoulderRightM,
            camHeightM,
            _navPosePos.z - camFz * followBackM + rightZ * shoulderRightM,
          );
          _navWalkLook.set(_navLookAhead.x, lookY, _navLookAhead.z);

          // In last 1.6m approaching rack apron, blend smoothly to shelf inspection view
          if (isRackTarget) {
            _navClimbCam.set(
              rx + aisleOutX * 3.72 + aisleLatX * 1.15,
              2.08,
              rz + aisleOutZ * 3.72 + aisleLatZ * 1.15,
            );
            _navClimbLook.set(rx, shelfCenterY(1), rz);
            _vecA.lerpVectors(_navWalkCam, _navClimbCam, approachT);
            _vecB.lerpVectors(_navWalkLook, _navClimbLook, approachT);
          } else {
            _vecA.copy(_navWalkCam);
            _vecB.copy(_navWalkLook);
          }

          const arrivedFloorOnly =
            extraLevels === 0 && clampedT >= 0.998;
          const wpIdx = Math.min(
            floorWpCount - 1,
            Math.floor(clampedT * (floorWpCount - 0.001)),
          );
          const curLevel =
            arrivedFloorOnly && route.targetLevel !== null
              ? route.targetLevel
              : clampedT > 0.88 && route.targetLevel !== null
                ? 1
                : null;
          const activeStepIdx = resolveActiveStepIndex(
            clampedT,
            curLevel,
            arrivedFloorOnly,
            route,
          );

          return {
            mannequinState: arrivedFloorOnly ? "arrive" : "walk",
            manX: _navPosePos.x,
            manY: 0.04,
            manZ: _navPosePos.z,
            manYaw: walkYaw,
            inspectPitch: arrivedFloorOnly ? 0.14 : 0,
            activeLevel: curLevel,
            waypointIdx: wpIdx,
            activeStepIdx,
            arrived: arrivedFloorOnly,
            turnIntensity: rawTurn * (1 - approachT),
          };
        }

        // Phase 2: Sequential 1 / 1 vertical rack climb (L1 -> L2 -> ... -> targetLevel)
        const climbDelta = Math.max(0, clampedT - 1.0);
        const exactLevel = 1 + climbDelta;
        const floorLevel = Math.min(
          route.targetLevel || 1,
          Math.max(1, Math.round(exactLevel)),
        );
        const exactShelfY =
          RACK_BASE_CLEARANCE_M + (exactLevel - 0.5) * BAY_HEIGHT_M;
        const footY = Math.max(0.04, exactShelfY - 0.94);

        _vecA.set(
          rx + aisleOutX * 3.78 + aisleLatX * 1.22,
          Math.max(2.08, footY + 2.04),
          rz + aisleOutZ * 3.78 + aisleLatZ * 1.22,
        );
        _vecB.set(rx, exactShelfY, rz);

        const arrivedClimb = clampedT >= maxT - 0.002;
        const climbStepOffset = Math.min(
          extraLevels,
          Math.max(0, Math.floor(climbDelta + 0.35)),
        );
        const wpIdx = Math.min(
          Math.max(0, wps.length - 1),
          Math.max(0, firstClimbWpIdx - 1) + climbStepOffset,
        );
        const activeStepIdx = resolveActiveStepIndex(
          clampedT,
          floorLevel,
          arrivedClimb,
          route,
        );

        return {
          mannequinState: arrivedClimb ? "arrive" : "climb",
          manX: apronX,
          manY: footY,
          manZ: apronZ,
          manYaw: rackFaceYaw,
          inspectPitch: THREE.MathUtils.clamp(
            (exactShelfY - (footY + 1.45)) * 0.45,
            -0.2,
            0.48,
          ),
          activeLevel: floorLevel,
          waypointIdx: wpIdx,
          activeStepIdx,
          arrived: arrivedClimb,
          turnIntensity: 0,
        };
      }

      function setStage(next: NavigateSequenceStage | null) {
        navSequenceStage = next;
        if (next !== lastReportedStage) {
          lastReportedStage = next;
          propsRef.current.onNavStageChange?.(next);
        }
      }

      function setUserOrbitOverride(active: boolean) {
        userOrbitOverride = active;
        if (active !== lastReportedOrbitOverride) {
          lastReportedOrbitOverride = active;
          propsRef.current.onNavOrbitOverrideChange?.(active);
        }
      }

      /**
       * Computes pure 90-degree flat top-down blueprint camera pose.
       * Uses a microscopic sub-degree offset aligned opposite the Gate's departure axis
       * so `camera.lookAt` never hits the Y-pole singularity and never spins horizontally
       * when diving into Third-Person View.
       */
      function computeTopBlueprintPose(
        outPos: THREE.Vector3,
        outLook: THREE.Vector3,
      ) {
        const { layout: activeLayout } = propsRef.current;
        const cols = Math.max(4, activeLayout.grid_cols || 12);
        const rows = Math.max(4, activeLayout.grid_rows || 8);
        const cellSize = activeLayout.cell_size_m || 2.4;

        const fovRad = THREE.MathUtils.degToRad(camera.fov);
        const halfTanV = Math.max(0.18, Math.tan(fovRad * 0.5));
        const halfTanH = halfTanV * Math.max(0.5, camera.aspect);

        const spanZ = rows * cellSize;
        const spanX = cols * cellSize;
        const reqDistZ = (spanZ * 0.58) / halfTanV;
        const reqDistX = (spanX * 0.58) / halfTanH;
        const topHeight = THREE.MathUtils.clamp(
          Math.max(reqDistX, reqDistZ, 18),
          16,
          96,
        );

        let fwdX = 0;
        let fwdZ = -1;
        if (activeFloorPts.length >= 2) {
          const dx = activeFloorPts[1].x - activeFloorPts[0].x;
          const dz = activeFloorPts[1].z - activeFloorPts[0].z;
          const len = Math.hypot(dx, dz);
          if (len > 0.02) {
            fwdX = dx / len;
            fwdZ = dz / len;
          }
        }

        outLook.set(0, 0.15, 0);
        outPos.set(-fwdX * 0.14, topHeight, -fwdZ * 0.14);
      }

      function beginCameraBlendFromCurrent(durationSec = 0.6) {
        _modeSrcPos.copy(camera.position);
        _modeSrcLook.copy(controls.target);
        modeBlendT = 0;
        modeBlendDuration = durationSec;
        modeBlendActive = true;
        camTransitionActive = false;
      }

      function startDiveToThirdPerson(
        targetTimelineT: number,
        route: WayfindingRoute,
      ) {
        _diveP0.copy(camera.position);
        _diveLook0.copy(controls.target);
        diveTimer = 0;
        modeBlendActive = false;
        camTransitionActive = false;
        setUserOrbitOverride(false);
        diveTargetTimelineT = targetTimelineT;
        navTimelineT = targetTimelineT;

        const sample = evaluateNavSample(targetTimelineT, route);
        smoothTurnZoom = sample.turnIntensity;
        smoothCamYaw = sample.manYaw;
        hasSmoothCamYaw = true;
        if (navSystem && navSystem.colliders.length > 0) {
          resolveSafeCameraPose(
            _vecA,
            _vecB,
            navSystem.colliders,
            route.targetCellKey,
            0.44,
          );
        }
        _diveP2.copy(_vecA);
        _diveLook2.copy(_vecB);

        // Elevated curved crane control point above rack height (prevents rack clipping mid-dive)
        _diveP1.lerpVectors(_diveP0, _diveP2, 0.56);
        const maxTierH =
          (propsRef.current.layout.default_rack_levels || 4) * BAY_HEIGHT_M;
        const safeCraneFloorY = Math.max(_diveP2.y + 4.8, maxTierH + 2.8);
        _diveP1.y = Math.max(safeCraneFloorY, _diveP0.y * 0.44);

        mannequin.root.visible = true;
        mannequin.setOverheadHaloVisible(false);
        mannequin.snapToPose(
          sample.manX,
          sample.manY,
          sample.manZ,
          sample.manYaw,
        );
        activeMannequinState = "idle";
        updateClimbTierHighlight(sample.activeLevel);

        if (route.waypoints.length > 0) {
          const wp = route.waypoints[sample.waypointIdx] || route.waypoints[0];
          lastReportedNavIdx = sample.waypointIdx;
          lastReportedStepIdx = sample.activeStepIdx;
          propsRef.current.onNavProgress?.(
            sample.waypointIdx,
            route.waypoints.length,
            wp,
            sample.activeStepIdx,
          );
        }

        setStage("dive-to-3p");
        requestRender();
      }

      function computeCurrentOccludedSet(): Set<string> {
        const { isolatedTarget: iso, viewSettings: vs, cells: curCells, layout: curLayout } =
          propsRef.current;
        if (!iso || !vs.cutawayEnabled) return new Set();
        const cols = Math.max(4, curLayout.grid_cols || 12);
        const rows = Math.max(4, curLayout.grid_rows || 8);
        const cellSize = curLayout.cell_size_m || 2.4;
        const match =
          proxyMetaList.find(
            (p) =>
              `${p.cell.col_x}:${p.cell.row_y}` === iso.cellKey &&
              (iso.level === null || p.level === iso.level),
          ) ||
          proxyMetaList.find((p) => `${p.cell.col_x}:${p.cell.row_y}` === iso.cellKey);

        if (!match) return new Set();
        return computeOccludingCellKeys(
          curCells,
          cols,
          rows,
          cellSize,
          camera.position,
          match.worldCenter,
          iso.cellKey,
        );
      }

      function requestRender() {
        if (disposed) return;
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        frameId = requestAnimationFrame(() => {
          if (disposed) return;
          renderDirty = false;
          const now = performance.now();
          const dt = Math.min(0.06, Math.max(0.001, (now - lastTimeMs) / 1000));
          lastTimeMs = now;

          const {
            navPlaying: isNavigating,
            navSpeed: speedMode,
            navCameraMode: cameraMode,
            onNavProgress: reportNav,
            onNavArrived: reportArrived,
            wayfindingRoute: activeRoute,
            isolatedTarget: iso,
            viewSettings: vs,
            layout: curLayout,
          } = propsRef.current;

          let needsAnotherFrame = false;

          // Keyboard WASD / Arrow horizontal aisle glide
          if (keysHeld.size > 0) {
            camTransitionActive = false;
            modeBlendActive = false;
            setUserOrbitOverride(false);
            if (isNavigating) propsRef.current.onNavPausedByUser();
            camera.getWorldDirection(_vecForward);
            _vecForward.y = 0;
            if (_vecForward.lengthSq() > 0.0001) _vecForward.normalize();
            else _vecForward.set(0, 0, -1);

            _vecRight.crossVectors(_vecForward, THREE.Object3D.DEFAULT_UP).normalize();

            let moveF = 0;
            let moveR = 0;
            if (keysHeld.has("KeyW") || keysHeld.has("ArrowUp")) moveF += 1;
            if (keysHeld.has("KeyS") || keysHeld.has("ArrowDown")) moveF -= 1;
            if (keysHeld.has("KeyD") || keysHeld.has("ArrowRight")) moveR += 1;
            if (keysHeld.has("KeyA") || keysHeld.has("ArrowLeft")) moveR -= 1;

            if (moveF !== 0 || moveR !== 0) {
              const boost =
                keysHeld.has("ShiftLeft") || keysHeld.has("ShiftRight") ? 2.0 : 1.0;
              const speed = 11.5 * boost * dt;
              _vecC
                .set(0, 0, 0)
                .addScaledVector(_vecForward, moveF)
                .addScaledVector(_vecRight, moveR);
              if (_vecC.lengthSq() > 0) {
                _vecC.normalize().multiplyScalar(speed);
                camera.position.add(_vecC);
                controls.target.add(_vecC);
                const maxBound =
                  Math.max(curLayout.grid_cols || 12, curLayout.grid_rows || 8) *
                  (curLayout.cell_size_m || 2.4) *
                  0.65;
                controls.target.x = THREE.MathUtils.clamp(
                  controls.target.x,
                  -maxBound,
                  maxBound,
                );
                controls.target.z = THREE.MathUtils.clamp(
                  controls.target.z,
                  -maxBound,
                  maxBound,
                );
              }
              needsAnotherFrame = true;
            }
          }

          if (isNavigating && activeRoute && activeFloorPts.length >= 2) {
            const wps = activeRoute.waypoints;
            const extraLevels =
              activeRoute.targetLevel && activeRoute.targetLevel > 1
                ? activeRoute.targetLevel - 1
                : 0;
            const maxTimelineT = 1 + extraLevels;
            const walkSpeedMps = speedMode === "slow" ? 0.95 : 1.6;
            const climbSecPerTier = speedMode === "slow" ? 2.9 : 2.0;

            if (!navSequenceStage || navSequenceStage === "arrived") {
              setStage(
                cameraMode === "third-person" ? "third-person" : "top-walk",
              );
            }

            if (navSequenceStage === "top-walk") {
              mannequin.root.visible = true;
              mannequin.setOverheadHaloVisible(true);

              const overviewWalkSpeed = walkSpeedMps * 1.35;
              const overviewClimbSec = climbSecPerTier * 0.58;
              if (navTimelineT < 1.0) {
                const floorDurationSec = Math.max(
                  0.9,
                  activeFloorTotalM / overviewWalkSpeed,
                );
                navTimelineT = Math.min(1.0, navTimelineT + dt / floorDurationSec);
              } else if (navTimelineT < maxTimelineT) {
                navTimelineT = Math.min(
                  maxTimelineT,
                  navTimelineT + dt / overviewClimbSec,
                );
              }

              const sample = evaluateNavSample(navTimelineT, activeRoute);
              activeMannequinState = sample.mannequinState;
              mannequin.update(dt, {
                state: sample.mannequinState,
                posX: sample.manX,
                posY: sample.manY,
                posZ: sample.manZ,
                targetYaw: sample.manYaw,
                speedMps:
                  sample.mannequinState === "walk" ? overviewWalkSpeed : 0,
                inspectPitch: sample.inspectPitch,
              });

              // Drive pure 90-degree blueprint camera (smooth entry blend, zero OrbitControls fight)
              computeTopBlueprintPose(_topCamPos, _topCamLook);
              if (modeBlendActive) {
                modeBlendT = Math.min(modeBlendDuration, modeBlendT + dt);
                const u = smootherstep01(modeBlendT / modeBlendDuration);
                _blendCamPos.lerpVectors(_modeSrcPos, _topCamPos, u);
                _blendCamLook.lerpVectors(_modeSrcLook, _topCamLook, u);
                if (modeBlendT >= modeBlendDuration) {
                  modeBlendActive = false;
                }
              } else {
                _blendCamPos.copy(_topCamPos);
                _blendCamLook.copy(_topCamLook);
              }

              camera.position.copy(_blendCamPos);
              camera.up.set(0, 1, 0);
              camera.lookAt(_blendCamLook);
              controls.target.copy(_blendCamLook);

              const activeWp = wps[sample.waypointIdx] || null;
              if (
                sample.waypointIdx !== lastReportedNavIdx ||
                sample.activeStepIdx !== lastReportedStepIdx
              ) {
                lastReportedNavIdx = sample.waypointIdx;
                lastReportedStepIdx = sample.activeStepIdx;
                updateClimbTierHighlight(sample.activeLevel);
                reportNav?.(
                  sample.waypointIdx,
                  wps.length,
                  activeWp,
                  sample.activeStepIdx,
                );
              } else {
                updateClimbTierHighlight(sample.activeLevel);
              }

              if (sample.arrived) {
                if (cameraMode === "top") {
                  camGoalPos.copy(_topCamPos);
                  camGoalTarget.copy(_topCamLook);
                  setStage("arrived");
                  reportArrived?.();
                } else {
                  // Auto sequence: brief confirmation dwell at rack target before diving to Gate
                  topHoldTimer += dt;
                  if (topHoldTimer >= 0.36) {
                    topHoldTimer = 0;
                    startDiveToThirdPerson(0, activeRoute);
                  }
                  needsAnotherFrame = true;
                }
              } else {
                needsAnotherFrame = true;
              }
            } else if (navSequenceStage === "dive-to-3p") {
              const DIVE_DURATION_SEC = 1.25;
              diveTimer = Math.min(DIVE_DURATION_SEC, diveTimer + dt);
              const diveLinear = diveTimer / DIVE_DURATION_SEC;
              const u = smootherstep01(diveLinear);
              const invU = 1 - u;

              // Quadratic Bezier arc P0 -> P1 -> P2
              _blendCamPos
                .set(0, 0, 0)
                .addScaledVector(_diveP0, invU * invU)
                .addScaledVector(_diveP1, 2 * invU * u)
                .addScaledVector(_diveP2, u * u);
              _blendCamLook.lerpVectors(_diveLook0, _diveLook2, u);

              // Progressively engage collider pull-in only as camera enters aisle elevation
              const colliderWeight = THREE.MathUtils.smoothstep(
                diveLinear,
                0.65,
                1.0,
              );
              if (
                colliderWeight > 0.001 &&
                navSystem &&
                navSystem.colliders.length > 0
              ) {
                _diveSafePos.copy(_blendCamPos);
                _diveSafeLook.copy(_blendCamLook);
                resolveSafeCameraPose(
                  _diveSafePos,
                  _diveSafeLook,
                  navSystem.colliders,
                  activeRoute.targetCellKey,
                  0.42,
                );
                _blendCamPos.lerp(_diveSafePos, colliderWeight);
                _blendCamLook.lerp(_diveSafeLook, colliderWeight);
              }

              camera.position.copy(_blendCamPos);
              camera.up.set(0, 1, 0);
              camera.lookAt(_blendCamLook);
              controls.target.copy(_blendCamLook);

              // Mannequin waits cleanly in ready pose at Gate (or target point)
              const sample = evaluateNavSample(diveTargetTimelineT, activeRoute);
              mannequin.update(dt, {
                state: "idle",
                posX: sample.manX,
                posY: sample.manY,
                posZ: sample.manZ,
                targetYaw: sample.manYaw,
                speedMps: 0,
                inspectPitch: sample.inspectPitch,
              });

              if (diveLinear >= 1.0) {
                navTimelineT = diveTargetTimelineT;
                setStage("third-person");
                mannequin.setOverheadHaloVisible(false);
              }
              needsAnotherFrame = true;
            } else {
              // Stage 3: Third-Person Over-the-Shoulder Walk & 1/1 Rack Climb
              mannequin.setOverheadHaloVisible(false);
              if (navTimelineT < 1.0) {
                const floorDurationSec = Math.max(
                  1.1,
                  activeFloorTotalM / walkSpeedMps,
                );
                navTimelineT = Math.min(1.0, navTimelineT + dt / floorDurationSec);
              } else if (navTimelineT < maxTimelineT) {
                navTimelineT = Math.min(
                  maxTimelineT,
                  navTimelineT + dt / climbSecPerTier,
                );
              }

              // Smooth turn zoom-out / straight zoom-in & shortest-angle damped follow heading
              const targetDist = Math.min(1.0, navTimelineT) * activeFloorTotalM;
              const targetTurn =
                navTimelineT <= 1.0 ? computeFloorTurnIntensity(targetDist) : 0;
              const turnLambda = targetTurn > smoothTurnZoom ? 3.2 : 2.1;
              smoothTurnZoom = THREE.MathUtils.damp(
                smoothTurnZoom,
                targetTurn,
                turnLambda,
                dt,
              );

              let camHeadingParam: { fx: number; fz: number } | null = null;
              if (navTimelineT <= 1.0 && activeFloorPts.length >= 2) {
                sampleFloorSpineAtDist(Math.max(0, targetDist - 0.65), _navTurnBack);
                sampleFloorSpineAtDist(
                  Math.min(activeFloorTotalM, targetDist + 1.45),
                  _navTurnMid,
                );
                const rfx = _navTurnMid.x - _navTurnBack.x;
                const rfz = _navTurnMid.z - _navTurnBack.z;
                if (Math.hypot(rfx, rfz) > 0.04) {
                  const targetYaw = Math.atan2(rfx, rfz);
                  if (!hasSmoothCamYaw) {
                    smoothCamYaw = targetYaw;
                    hasSmoothCamYaw = true;
                  } else {
                    let dYaw = (targetYaw - smoothCamYaw) % (Math.PI * 2);
                    if (dYaw > Math.PI) dYaw -= Math.PI * 2;
                    if (dYaw < -Math.PI) dYaw += Math.PI * 2;
                    const headingLambda = THREE.MathUtils.lerp(
                      4.6,
                      2.75,
                      smoothTurnZoom,
                    );
                    const alpha = 1 - Math.exp(-headingLambda * dt);
                    smoothCamYaw += dYaw * alpha;
                  }
                  _camHeadingScratch.fx = Math.sin(smoothCamYaw);
                  _camHeadingScratch.fz = Math.cos(smoothCamYaw);
                  camHeadingParam = _camHeadingScratch;
                }
              }

              const sample = evaluateNavSample(
                navTimelineT,
                activeRoute,
                smoothTurnZoom,
                camHeadingParam,
              );
              activeMannequinState = sample.mannequinState;
              mannequin.root.visible = true;
              mannequin.update(dt, {
                state: sample.mannequinState,
                posX: sample.manX,
                posY: sample.manY,
                posZ: sample.manZ,
                targetYaw: sample.manYaw,
                speedMps: sample.mannequinState === "walk" ? walkSpeedMps : 0,
                inspectPitch: sample.inspectPitch,
              });

              if (userOrbitOverride) {
                // Keep user's dragged orbit angle & zoom radius following the moving mannequin
                _prevOrbitTarget.copy(controls.target);
                _nextOrbitTarget.set(
                  THREE.MathUtils.damp(controls.target.x, _vecB.x, 8.0, dt),
                  THREE.MathUtils.damp(controls.target.y, _vecB.y, 8.0, dt),
                  THREE.MathUtils.damp(controls.target.z, _vecB.z, 8.0, dt),
                );
                _orbitTargetDelta.copy(_nextOrbitTarget).sub(_prevOrbitTarget);
                controls.target.copy(_nextOrbitTarget);
                camera.position.add(_orbitTargetDelta);
                if (camera.position.y < 0.45) camera.position.y = 0.45;
                controls.update();
              } else {
                if (navSystem && navSystem.colliders.length > 0) {
                  resolveSafeCameraPose(
                    _vecA,
                    _vecB,
                    navSystem.colliders,
                    activeRoute.targetCellKey,
                    0.44,
                  );
                }

                if (modeBlendActive) {
                  modeBlendT = Math.min(modeBlendDuration, modeBlendT + dt);
                  const u = smootherstep01(modeBlendT / modeBlendDuration);
                  _blendCamPos.lerpVectors(_modeSrcPos, _vecA, u);
                  _blendCamLook.lerpVectors(_modeSrcLook, _vecB, u);
                  camera.position.copy(_blendCamPos);
                  camera.up.set(0, 1, 0);
                  camera.lookAt(_blendCamLook);
                  controls.target.copy(_blendCamLook);
                  if (modeBlendT >= modeBlendDuration) {
                    modeBlendActive = false;
                  }
                } else {
                  const followLambda =
                    sample.mannequinState === "climb"
                      ? 5.2
                      : THREE.MathUtils.lerp(5.8, 4.4, smoothTurnZoom);
                  camera.position.x = THREE.MathUtils.damp(
                    camera.position.x,
                    _vecA.x,
                    followLambda,
                    dt,
                  );
                  camera.position.y = THREE.MathUtils.damp(
                    camera.position.y,
                    _vecA.y,
                    followLambda,
                    dt,
                  );
                  camera.position.z = THREE.MathUtils.damp(
                    camera.position.z,
                    _vecA.z,
                    followLambda,
                    dt,
                  );

                  const lookLambda = THREE.MathUtils.lerp(7.2, 6.0, smoothTurnZoom);
                  controls.target.x = THREE.MathUtils.damp(
                    controls.target.x,
                    _vecB.x,
                    lookLambda,
                    dt,
                  );
                  controls.target.y = THREE.MathUtils.damp(
                    controls.target.y,
                    _vecB.y,
                    lookLambda,
                    dt,
                  );
                  controls.target.z = THREE.MathUtils.damp(
                    controls.target.z,
                    _vecB.z,
                    lookLambda,
                    dt,
                  );

                  if (navSystem && navSystem.colliders.length > 0) {
                    resolveSafeCameraPose(
                      camera.position,
                      controls.target,
                      navSystem.colliders,
                      activeRoute.targetCellKey,
                      0.42,
                      true,
                    );
                  }

                  controls.update();
                }
              }

              const activeWp = wps[sample.waypointIdx] || null;
              if (
                sample.waypointIdx !== lastReportedNavIdx ||
                sample.activeStepIdx !== lastReportedStepIdx
              ) {
                lastReportedNavIdx = sample.waypointIdx;
                lastReportedStepIdx = sample.activeStepIdx;
                updateClimbTierHighlight(sample.activeLevel);
                reportNav?.(
                  sample.waypointIdx,
                  wps.length,
                  activeWp,
                  sample.activeStepIdx,
                );
              } else {
                updateClimbTierHighlight(sample.activeLevel);
              }

              if (sample.arrived) {
                if (!userOrbitOverride) {
                  camGoalPos.copy(_vecA);
                  camGoalTarget.copy(_vecB);
                  camTransitionActive = true;
                }
                setStage("arrived");
                reportArrived?.();
              } else {
                needsAnotherFrame = true;
              }
            }
          } else if (camTransitionActive) {
            const lambda = 7.5;
            camera.position.x = THREE.MathUtils.damp(
              camera.position.x,
              camGoalPos.x,
              lambda,
              dt,
            );
            camera.position.y = THREE.MathUtils.damp(
              camera.position.y,
              camGoalPos.y,
              lambda,
              dt,
            );
            camera.position.z = THREE.MathUtils.damp(
              camera.position.z,
              camGoalPos.z,
              lambda,
              dt,
            );

            controls.target.x = THREE.MathUtils.damp(
              controls.target.x,
              camGoalTarget.x,
              lambda,
              dt,
            );
            controls.target.y = THREE.MathUtils.damp(
              controls.target.y,
              camGoalTarget.y,
              lambda,
              dt,
            );
            controls.target.z = THREE.MathUtils.damp(
              controls.target.z,
              camGoalTarget.z,
              lambda,
              dt,
            );
            if (activeRoute && navSystem && navSystem.colliders.length > 0) {
              resolveSafeCameraPose(
                camera.position,
                controls.target,
                navSystem.colliders,
                activeRoute.targetCellKey,
                0.42,
              );
            }
            controls.update();

            const posDist = camera.position.distanceToSquared(camGoalPos);
            const tgtDist = controls.target.distanceToSquared(camGoalTarget);
            if (posDist < 0.002 && tgtDist < 0.002) {
              camera.position.copy(camGoalPos);
              controls.target.copy(camGoalTarget);
              camTransitionActive = false;
            } else {
              needsAnotherFrame = true;
            }
          } else {
            const didDamp = controls.update();
            if (didDamp) needsAnotherFrame = true;
          }

          // Keep mannequin standing naturally when paused/arrived on an active route
          if (!isNavigating && activeRoute && mannequin.root.visible) {
            const poseState: MannequinFsmState =
              activeMannequinState === "arrive" ? "arrive" : "idle";
            mannequin.update(dt, {
              state: poseState,
              posX: mannequin.root.position.x,
              posY: mannequin.root.position.y,
              posZ: mannequin.root.position.z,
              targetYaw: mannequin.getCurrentYaw(),
              speedMps: 0,
            });
          }

          // Animate wayfinding chevrons smoothly along floor corridor + vertical climb mast
          if (activeRoutePath && routeChevrons.length > 0) {
            routePhase = (routePhase + dt * 0.22) % 1;
            const n = routeChevrons.length;
            for (let i = 0; i < n; i++) {
              const u = (routePhase + i / n) % 1;
              const lookU = Math.min(0.998, u + 0.015);
              activeRoutePath.getPointAt(u, _vecA);
              activeRoutePath.getPointAt(lookU, _vecB);
              _vecD.copy(_vecB).sub(_vecA);
              routeChevrons[i].position.set(_vecA.x, _vecA.y + 0.08, _vecA.z);
              if (_vecD.lengthSq() > 0.00001) {
                _vecD.normalize();
                routeChevrons[i].quaternion.setFromUnitVectors(_upAxis, _vecD);
              }
            }
            if (!isSoftwareGl) {
              needsAnotherFrame = true;
            }
          }

          // Throttled live cutaway sightline check while Focus Isolation is active
          if (iso && vs.cutawayEnabled && now - occlusionCooldownMs > 110) {
            occlusionCooldownMs = now;
            const nextOcc = computeCurrentOccludedSet();
            const nextSig = Array.from(nextOcc).sort().join("|");
            if (nextSig !== lastOccludedSig) {
              rebuildScene();
            }
          }

          renderer.render(scene, camera);

          const done = () => {
            renderBusy = false;
            if (disposed) return;
            if (renderDirty || needsAnotherFrame) {
              requestRender();
            }
          };

          if (isSoftwareGl) afterDraw(done);
          else done();
        });
      }

      const handleControlChange = () => {
        requestRender();
      };
      const handleControlStart = () => {
        camTransitionActive = false;
        modeBlendActive = false;
        if (propsRef.current.navPlaying) {
          if (navSequenceStage === "third-person") {
            // Allow live mouse orbit & zoom during 3rd-person playback without pausing
            setUserOrbitOverride(true);
            requestRender();
            return;
          }
          if (navSequenceStage === "dive-to-3p") {
            // Smoothly hand off dive into live 3rd-person orbit without pausing
            navTimelineT = diveTargetTimelineT;
            mannequin.setOverheadHaloVisible(false);
            setStage("third-person");
            setUserOrbitOverride(true);
            requestRender();
            return;
          }
          propsRef.current.onNavPausedByUser();
        }
        requestRender();
      };
      controls.addEventListener("change", handleControlChange);
      controls.addEventListener("start", handleControlStart);

      const updateSelectionVisual = () => {
        const {
          selectedCellKey: selKey,
          selectedLevel: selLv,
          rackEditorCellKey: editCornerKey,
          isolatedTarget: iso,
          layout: activeLayout,
        } = propsRef.current;

        const cornerPos = editCornerKey ? rackCornerPosMap.get(editCornerKey) : undefined;
        if (cornerPos) {
          cornerActiveRing.position.set(cornerPos.x, 0.062, cornerPos.z);
          cornerActiveRing.visible = true;
        } else {
          cornerActiveRing.visible = false;
        }

        const targetKey = iso ? iso.cellKey : selKey;
        const targetLv = iso ? iso.level : selLv;

        if (!targetKey) {
          selectionOutline.visible = false;
          beaconRing.visible = false;
          requestRender();
          return;
        }

        const match =
          proxyMetaList.find(
            (p) =>
              `${p.cell.col_x}:${p.cell.row_y}` === targetKey &&
              (targetLv === null || p.level === targetLv),
          ) ||
          proxyMetaList.find(
            (p) => `${p.cell.col_x}:${p.cell.row_y}` === targetKey,
          );

        if (match) {
          selectionOutline.position.copy(match.worldCenter);
          selectionOutline.scale.copy(match.boxSize).addScalar(0.06);
          selectionOutline.visible = true;

          if (iso) {
            const cellSize = activeLayout.cell_size_m || 2.4;
            beaconRing.position.set(match.worldCenter.x, 0.055, match.worldCenter.z);
            beaconRing.scale.setScalar(cellSize * 0.62);
            beaconRing.visible = true;
          } else {
            beaconRing.visible = false;
          }
        } else {
          selectionOutline.visible = false;
          beaconRing.visible = false;
        }
        requestRender();
      };

      const updateClimbTierHighlight = (activeLevel: number | null) => {
        for (const [lv, mesh] of climbTierRings.entries()) {
          const mat = mesh.material as THREE.MeshStandardMaterial;
          const isCurrent = activeLevel !== null && lv === activeLevel;
          mat.color.setHex(isCurrent ? 0xf59e0b : 0x0891b2);
          mat.emissive.setHex(isCurrent ? 0xf59e0b : 0x0891b2);
          mat.emissiveIntensity = isCurrent ? 0.9 : 0.45;
          mesh.scale.setScalar(isCurrent ? 1.07 : 1.0);
        }
      };

      const rebuildRoute = () => {
        while (routeGroup.children.length > 0) {
          const ch = routeGroup.children[0];
          routeGroup.remove(ch);
          disposeObjectSubtree(ch);
        }
        activeRoutePath = null;
        activeFloorPts = [];
        activeFloorCumDist = [];
        activeFloorTotalM = 0;
        routeChevrons = [];
        climbTierRings = new Map();
        navTimelineT = 0;
        topHoldTimer = 0;
        diveTimer = 0;
        modeBlendActive = false;
        lastReportedNavIdx = -1;
        lastReportedStepIdx = -1;
        activeFloorStepIntervals = [];
        activeMannequinState = "idle";
        smoothTurnZoom = 0;
        hasSmoothCamYaw = false;
        setUserOrbitOverride(false);

        const route = propsRef.current.wayfindingRoute;
        if (!route || route.worldPoints.length < 2) {
          mannequin.root.visible = false;
          mannequin.setOverheadHaloVisible(false);
          setStage(null);
          propsRef.current.onNavProgress?.(0, 0, null, 0);
          requestRender();
          return;
        }

        // Build normalized 0..1 floor step intervals so 1-by-1 turn & walk remarks track live motion
        const steps = route.steps || [];
        const floorSteps = steps.filter(
          (s) =>
            s.kind === "start" ||
            s.kind === "straight" ||
            s.kind === "left" ||
            s.kind === "right" ||
            s.kind === "u-turn",
        );
        const totalStraightM = Math.max(
          0.1,
          floorSteps.reduce(
            (acc, s) => acc + (s.kind === "straight" ? Math.max(0.4, s.distanceM) : 0),
            0,
          ),
        );
        const hasClimbAfter = Boolean(
          route.targetLevel && route.targetLevel > 1,
        );
        const floorEndT = hasClimbAfter ? 0.94 : 0.996;
        const startHoldT = floorSteps[0]?.kind === "start" ? 0.045 : 0;
        if (startHoldT > 0 && floorSteps[0]) {
          activeFloorStepIntervals.push({
            stepIndex: floorSteps[0].index,
            minT: 0,
            maxT: startHoldT,
          });
        }
        let cursorT = startHoldT;
        const floorSpan = Math.max(0.1, floorEndT - startHoldT);
        for (let i = 0; i < floorSteps.length; i++) {
          const fs = floorSteps[i];
          if (fs.kind !== "straight") continue;
          const segFrac = Math.max(0.4, fs.distanceM) / totalStraightM;
          const segSpan = segFrac * floorSpan;
          const nextStep = floorSteps[i + 1];
          const hasTurnNext =
            nextStep &&
            (nextStep.kind === "left" ||
              nextStep.kind === "right" ||
              nextStep.kind === "u-turn");
          if (hasTurnNext && nextStep) {
            const turnLead = Math.min(segSpan * 0.28, 0.075);
            const straightEnd = cursorT + Math.max(0.01, segSpan - turnLead);
            activeFloorStepIntervals.push({
              stepIndex: fs.index,
              minT: cursorT,
              maxT: straightEnd,
            });
            activeFloorStepIntervals.push({
              stepIndex: nextStep.index,
              minT: straightEnd,
              maxT: cursorT + segSpan,
            });
          } else {
            activeFloorStepIntervals.push({
              stepIndex: fs.index,
              minT: cursorT,
              maxT: cursorT + segSpan,
            });
          }
          cursorT += segSpan;
        }

        const initialStage: NavigateSequenceStage =
          propsRef.current.navCameraMode === "third-person"
            ? "third-person"
            : "top-walk";
        setStage(initialStage);
        mannequin.setOverheadHaloVisible(initialStage === "top-walk");
        if (propsRef.current.navPlaying) {
          beginCameraBlendFromCurrent(0.58);
        }

        const spineSource =
          route.floorSpinePoints && route.floorSpinePoints.length >= 2
            ? route.floorSpinePoints
            : route.worldPoints;
        activeFloorPts = spineSource.map(
          ([x, , z]) => new THREE.Vector3(x, 0.04, z),
        );
        activeFloorCumDist = [0];
        let cumM = 0;
        for (let i = 1; i < activeFloorPts.length; i++) {
          cumM += Math.hypot(
            activeFloorPts[i].x - activeFloorPts[i - 1].x,
            activeFloorPts[i].z - activeFloorPts[i - 1].z,
          );
          activeFloorCumDist.push(cumM);
        }
        activeFloorTotalM = Math.max(0.2, cumM);

        // Spawn mannequin at Gate entrance facing down initial walkable tangent
        if (activeFloorPts.length >= 2) {
          const p0 = activeFloorPts[0];
          const p1 = activeFloorPts[1];
          const initYaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
          mannequin.snapToPose(p0.x, 0.04, p0.z, initYaw);
          mannequin.root.visible = true;
        }

        const pts = route.worldPoints.map(
          ([x, y, z]) => new THREE.Vector3(x, y, z),
        );
        const curvePath = new THREE.CurvePath<THREE.Vector3>();
        for (let i = 0; i < pts.length - 1; i++) {
          if (pts[i].distanceToSquared(pts[i + 1]) > 0.0004) {
            curvePath.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
          }
        }
        if (curvePath.curves.length === 0) {
          requestRender();
          return;
        }
        activeRoutePath = curvePath;

        const routeHex =
          route.sourceType === "gate"
            ? 0x0891b2
            : route.sourceType === "incoming"
              ? 0xdc2626
              : route.sourceType === "serviceable"
                ? 0x2563eb
                : 0x10b981;
        const tubeRadius = 0.075;
        const tubeMat = new THREE.MeshStandardMaterial({
          color: routeHex,
          emissive: routeHex,
          emissiveIntensity: 0.48,
          roughness: 0.32,
          metalness: 0.12,
        });
        const jointGeo = new THREE.SphereGeometry(tubeRadius, 12, 10);
        const segDir = new THREE.Vector3();
        const segMid = new THREE.Vector3();
        const yAxis = new THREE.Vector3(0, 1, 0);

        for (let i = 0; i < pts.length - 1; i++) {
          const pA = pts[i];
          const pB = pts[i + 1];
          segDir.subVectors(pB, pA);
          const segLen = segDir.length();
          if (segLen <= 0.02) continue;

          const segGeo = new THREE.CylinderGeometry(
            tubeRadius,
            tubeRadius,
            segLen,
            10,
            1,
          );
          const segMesh = new THREE.Mesh(segGeo, tubeMat);
          segMid.addVectors(pA, pB).multiplyScalar(0.5);
          segMesh.position.copy(segMid);
          segDir.divideScalar(segLen);
          segMesh.quaternion.setFromUnitVectors(yAxis, segDir);
          segMesh.renderOrder = 16;
          routeGroup.add(segMesh);

          if (i > 0) {
            const elbowMesh = new THREE.Mesh(jointGeo, tubeMat);
            elbowMesh.position.copy(pA);
            elbowMesh.renderOrder = 16;
            routeGroup.add(elbowMesh);
          }
        }

        // Start Floor Disc & Target Apron / Tier Markers
        const markerGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.06, 20);
        const startMat = new THREE.MeshStandardMaterial({
          color: routeHex,
          emissive: routeHex,
          emissiveIntensity: 0.52,
        });
        const startDisc = new THREE.Mesh(markerGeo, startMat);
        startDisc.position.set(pts[0].x, 0.06, pts[0].z);

        const endMat = new THREE.MeshStandardMaterial({
          color: 0xf59e0b,
          emissive: 0xf59e0b,
          emissiveIntensity: 0.58,
        });
        const [apronX, apronZ] = route.apronXZ;
        const endDisc = new THREE.Mesh(markerGeo, endMat);
        endDisc.position.set(apronX, 0.06, apronZ);
        routeGroup.add(startDisc, endDisc);

        // Tier-by-tier vertical climb shelf brackets at rack face
        if (route.targetLevel && route.targetLevel >= 1) {
          const [rx, rz] = route.rackCenterXZ;
          const cellSize = propsRef.current.layout.cell_size_m || 2.4;
          const ringGeo = new THREE.TorusGeometry(cellSize * 0.44, 0.032, 8, 4);
          ringGeo.rotateX(Math.PI / 2);
          ringGeo.rotateY(Math.PI / 4);

          for (let lv = 1; lv <= route.targetLevel; lv++) {
            const isTarget = lv === route.targetLevel;
            const ringMat = new THREE.MeshStandardMaterial({
              color: isTarget ? 0xf59e0b : 0x0891b2,
              emissive: isTarget ? 0xf59e0b : 0x0891b2,
              emissiveIntensity: isTarget ? 0.72 : 0.4,
              roughness: 0.35,
            });
            const ring = new THREE.Mesh(ringGeo, ringMat);
            ring.position.set(rx, shelfCenterY(lv), rz);
            ring.renderOrder = 17;
            routeGroup.add(ring);
            climbTierRings.set(lv, ring);
          }
        }

        // Animated Directional Chevrons along floor corridor + climb mast
        const chevronCount = Math.min(
          14,
          Math.max(4, Math.round((route.totalMeters + (route.targetLevel || 1)) / 2.2)),
        );
        const chevronGeo = new THREE.ConeGeometry(0.13, 0.26, 4);
        const chevronMat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
        });
        for (let i = 0; i < chevronCount; i++) {
          const chevron = new THREE.Mesh(chevronGeo, chevronMat);
          chevron.renderOrder = 18;
          routeGroup.add(chevron);
          routeChevrons.push(chevron);
        }

        if (route.waypoints.length > 0) {
          lastReportedNavIdx = 0;
          lastReportedStepIdx = 0;
          updateClimbTierHighlight(route.waypoints[0].level ?? null);
          propsRef.current.onNavProgress?.(
            0,
            route.waypoints.length,
            route.waypoints[0],
            0,
          );
        }

        requestRender();
      };

      const syncNavOverlayVisibility = () => {
        navMeshGroup.visible = Boolean(propsRef.current.viewSettings.showNavMesh);
        requestRender();
      };

      const rebuildNavSystem = (force = false) => {
        const { layout: activeLayout, cells: activeCells } = propsRef.current;
        const sig = [
          activeLayout.grid_cols,
          activeLayout.grid_rows,
          activeLayout.cell_size_m,
          activeLayout.default_rack_levels,
          ...activeCells.map(
            (c) =>
              `${c.col_x}:${c.row_y}:${c.cell_type}:${c.rack_levels}:${c.orientation}`,
          ),
        ].join("|");

        if (!force && sig === lastNavLayoutSig && navSystem?.pathfinding) {
          syncNavOverlayVisibility();
          return;
        }
        lastNavLayoutSig = sig;

        while (navMeshGroup.children.length > 0) {
          const ch = navMeshGroup.children[0];
          navMeshGroup.remove(ch);
          disposeObjectSubtree(ch);
        }
        if (navSystem) {
          navSystem.dispose();
          navSystem = null;
        }

        const built = buildWarehouseNavSystem(activeLayout, activeCells);
        navSystem = built;

        if (built.navGeometry) {
          const fillGeo = built.navGeometry.clone();
          const fillMat = new THREE.MeshBasicMaterial({
            color: 0x10b981,
            transparent: true,
            opacity: 0.28,
            depthWrite: false,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -3,
            polygonOffsetUnits: -3,
          });
          const fillMesh = new THREE.Mesh(fillGeo, fillMat);
          fillMesh.position.set(0, 0.008, 0);
          fillMesh.renderOrder = 11;

          const wireGeo = built.navGeometry.clone();
          const wireMat = new THREE.MeshBasicMaterial({
            color: 0x06b6d4,
            wireframe: true,
            transparent: true,
            opacity: 0.55,
            depthWrite: false,
          });
          const wireMesh = new THREE.Mesh(wireGeo, wireMat);
          wireMesh.position.set(0, 0.012, 0);
          wireMesh.renderOrder = 12;

          navMeshGroup.add(fillMesh, wireMesh);
        }

        navMeshGroup.visible = Boolean(propsRef.current.viewSettings.showNavMesh);
        propsRef.current.onNavContextChange?.({
          navSystem: built,
          colliders: built.colliders,
        });
        requestRender();
      };

      const rebuildScene = () => {
        rebuildNavSystem(false);
        while (warehouseRoot.children.length > 0) {
          const child = warehouseRoot.children[0];
          warehouseRoot.remove(child);
          disposeObjectSubtree(child);
        }
        clickableProxies = [];
        proxyMetaList = [];
        cornerProxies = [];
        rackCornerPosMap = new Map();

        const {
          layout: activeLayout,
          cells: activeCells,
          binMetrics: metricsMap,
          tree: locTree,
          statusFilter: filterMode,
          isDark: darkMode,
          viewSettings: vs,
          isolatedTarget: iso,
        } = propsRef.current;

        // Sync Shadow & Theme dynamically
        renderer.shadowMap.enabled = !isSoftwareGl && vs.showShadows;
        keyLight.castShadow = !isSoftwareGl && vs.showShadows;
        mannequin.setTheme(darkMode);

        const bgHex = darkMode ? DARK_STUDIO_BG_HEX : LIGHT_STUDIO_BG_HEX;
        if (scene.background instanceof THREE.Color) {
          scene.background.setHex(bgHex);
        }
        if (scene.fog instanceof THREE.Fog) {
          scene.fog.color.setHex(bgHex);
        }
        hemiLight.color.setHex(darkMode ? 0xdbeafe : 0xffffff);
        hemiLight.groundColor.setHex(darkMode ? 0x161b24 : 0xd6d3cd);
        hemiLight.intensity = darkMode ? 0.78 : 0.92;
        keyLight.color.setHex(darkMode ? 0xf8fafc : 0xfff9ee);
        keyLight.intensity = darkMode ? 1.25 : 1.35;
        rimLight.color.setHex(darkMode ? 0x60a5fa : 0xe0f2fe);
        rimLight.intensity = darkMode ? 0.65 : 0.45;
        highlightLineMat.color.setHex(darkMode ? 0xf1f5f9 : 0x1c1917);
        renderer.toneMappingExposure = darkMode ? 0.96 : 1.06;

        const cols = Math.max(4, activeLayout.grid_cols || 12);
        const rows = Math.max(4, activeLayout.grid_rows || 8);
        const cellSize = activeLayout.cell_size_m || 2.4;
        const worldW = cols * cellSize;
        const worldD = rows * cellSize;
        const halfW = worldW / 2;
        const halfD = worldD / 2;

        // 1. Matte Architectural Floor Slab
        const apronMargin = 1.6;
        const slabGeo = new THREE.BoxGeometry(
          worldW + apronMargin * 2,
          0.24,
          worldD + apronMargin * 2,
        );
        const slabMat = new THREE.MeshStandardMaterial({
          color: darkMode ? DARK_SLAB_HEX : LIGHT_SLAB_HEX,
          roughness: 0.9,
          metalness: darkMode ? 0.12 : 0.04,
        });
        const slabMesh = new THREE.Mesh(slabGeo, slabMat);
        slabMesh.position.set(0, -0.12, 0);
        slabMesh.receiveShadow = true;
        warehouseRoot.add(slabMesh);

        const gridTex = createArchitecturalFloorTexture(cols, rows, darkMode);
        gridTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        const floorPlaneGeo = new THREE.PlaneGeometry(worldW, worldD);
        const floorPlaneMat = new THREE.MeshStandardMaterial({
          map: gridTex,
          roughness: 0.88,
          metalness: darkMode ? 0.08 : 0.03,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const floorPlane = new THREE.Mesh(floorPlaneGeo, floorPlaneMat);
        floorPlane.rotation.x = -Math.PI / 2;
        floorPlane.position.y = 0.008;
        floorPlane.receiveShadow = true;
        warehouseRoot.add(floorPlane);

        const borderMat = new THREE.MeshStandardMaterial({
          color: darkMode ? 0x263040 : 0xd6d3cd,
          roughness: 0.7,
          metalness: 0.18,
        });
        const borderH = 0.08;
        const northCurb = new THREE.Mesh(
          new THREE.BoxGeometry(worldW + 0.3, borderH, 0.14),
          borderMat,
        );
        northCurb.position.set(0, borderH / 2, -halfD - 0.12);
        const southCurb = northCurb.clone();
        southCurb.position.z = halfD + 0.12;
        const westCurb = new THREE.Mesh(
          new THREE.BoxGeometry(0.14, borderH, worldD + 0.3),
          borderMat,
        );
        westCurb.position.set(-halfW - 0.12, borderH / 2, 0);
        const eastCurb = westCurb.clone();
        eastCurb.position.x = halfW + 0.12;
        warehouseRoot.add(northCurb, southCurb, westCurb, eastCurb);

        const locNodeMap = indexLocationTree(locTree);

        // 2. Zone & Pathway Pads
        const zoneColors: Record<string, number> = darkMode
          ? {
              incoming: 0x36161b,
              serviceable: 0x16243b,
              quarantine: 0x2a1820,
              wip: 0x262015,
              staging: 0x132620,
            }
          : {
              incoming: 0xfee2e2,
              serviceable: 0xdbeafe,
              quarantine: 0xffe4e6,
              wip: 0xfef3c7,
              staging: 0xd1fae5,
            };
        const zoneBorderColors: Record<string, number> = {
          incoming: 0xdc2626,
          serviceable: 0x2563eb,
          quarantine: 0xe11d48,
          wip: 0xd97706,
          staging: 0x059669,
        };
        const zoneCssAccent: Record<string, string> = {
          incoming: "#dc2626",
          serviceable: "#2563eb",
          quarantine: "#e11d48",
          wip: "#d97706",
          staging: "#059669",
        };
        const aisleTex = createAisleStripeTexture(darkMode);
        aisleTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        const aisleMat = new THREE.MeshStandardMaterial({
          map: aisleTex,
          roughness: 0.85,
          metalness: 0.04,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        const aisleGeo = new THREE.PlaneGeometry(cellSize * 0.94, cellSize * 0.94);

        const zonePadGeo = new THREE.BoxGeometry(
          cellSize * 0.92,
          0.035,
          cellSize * 0.92,
        );
        const zoneMats = new Map<string, THREE.MeshStandardMaterial>();
        for (const zKey of Object.keys(zoneColors)) {
          zoneMats.set(
            zKey,
            new THREE.MeshStandardMaterial({
              color: zoneColors[zKey],
              roughness: 0.72,
              metalness: 0.05,
            }),
          );
        }
        const customZoneMats = new Map<string, THREE.MeshStandardMaterial>();
        const customAccentMats = new Map<string, THREE.MeshStandardMaterial>();

        const rackCells: WarehouseLayoutCell[] = [];
        const zoneProxyMat = new THREE.MeshBasicMaterial({ visible: false });
        const zoneLabeledKeys = new Set<string>();
        const cellByCoord = new Map<string, WarehouseLayoutCell>(
          activeCells.map((c) => [coordKey(c.col_x, c.row_y), c]),
        );

        for (const cell of activeCells) {
          const cx = (cell.col_x + 0.5) * cellSize - halfW;
          const cz = (cell.row_y + 0.5) * cellSize - halfD;

          if (cell.cell_type === "aisle" || cell.cell_type === "pathway") {
            const aisleMesh = new THREE.Mesh(aisleGeo, aisleMat);
            aisleMesh.rotation.x = -Math.PI / 2;
            aisleMesh.position.set(cx, 0.016, cz);
            aisleMesh.receiveShadow = true;
            warehouseRoot.add(aisleMesh);
            continue;
          }

          if (cell.cell_type === "rack") {
            rackCells.push(cell);
            continue;
          }

          if (cell.cell_type === "gate") {
            const gateLabel = cell.label || "GATE-A";
            const gateZone = buildGateZoneGroup({
              cx,
              cz,
              cellSize,
              label: gateLabel,
              darkMode,
              showLabel: vs.showLabels,
            });
            warehouseRoot.add(gateZone);

            const metric = cell.location_id ? metricsMap[cell.location_id] : undefined;
            const proxy = new THREE.Mesh(
              new THREE.BoxGeometry(cellSize * 0.9, 0.6, cellSize * 0.9),
              zoneProxyMat,
            );
            proxy.position.set(cx, 0.3, cz);
            proxy.layers.set(1);
            const meta: SlotProxyMeta = {
              kind: "zone",
              cell,
              level: null,
              locationId: cell.location_id,
              locationCode: gateLabel,
              locationName: metric?.name || gateLabel,
              status: metric?.status || "Empty",
              itemCount: metric?.item_count || 0,
              totalQty: metric?.total_qty || 0,
              topItemCode: metric?.top_item_code || null,
              worldCenter: new THREE.Vector3(cx, 0.3, cz),
              boxSize: new THREE.Vector3(cellSize * 0.92, 0.52, cellSize * 0.92),
            };
            proxy.userData.slotMeta = meta;
            warehouseRoot.add(proxy);
            clickableProxies.push(proxy);
            proxyMetaList.push(meta);
            continue;
          }

          let zMat = zoneMats.get(cell.cell_type);
          let accentHex = zoneCssAccent[cell.cell_type] || getZoneAccentHex(cell.cell_type, cell.zone_color);
          let accentNum = zoneBorderColors[cell.cell_type] ?? parseInt(accentHex.slice(1), 16);

          if (cell.cell_type === "custom") {
            const customHex = normalizeHexColor(cell.zone_color, "#D97706");
            accentHex = customHex;
            accentNum = parseInt(customHex.slice(1), 16);
            zMat = customZoneMats.get(customHex);
            if (!zMat) {
              const padNum = blendHexColors(
                darkMode ? "#141922" : "#FFFFFF",
                customHex,
                darkMode ? 0.28 : 0.22,
              );
              zMat = new THREE.MeshStandardMaterial({
                color: padNum,
                roughness: 0.72,
                metalness: 0.05,
              });
              customZoneMats.set(customHex, zMat);
            }
          }

          if (zMat) {
            const pad = new THREE.Mesh(zonePadGeo, zMat);
            pad.position.set(cx, 0.024, cz);
            pad.receiveShadow = true;
            warehouseRoot.add(pad);

            const metric = cell.location_id
              ? metricsMap[cell.location_id]
              : undefined;

            let accentMat = customAccentMats.get(accentHex);
            if (!accentMat) {
              accentMat = new THREE.MeshStandardMaterial({
                color: accentNum,
                roughness: 0.45,
                metalness: 0.3,
              });
              customAccentMats.set(accentHex, accentMat);
            }

            const strip = new THREE.Mesh(
              new THREE.BoxGeometry(cellSize * 0.86, 0.015, 0.08),
              accentMat,
            );
            strip.position.set(cx, 0.044, cz + cellSize * 0.4);
            warehouseRoot.add(strip);

            const zLabelText =
              cell.label ||
              (cell.cell_type === "serviceable"
                ? "SERVICEABLE"
                : cell.cell_type.toUpperCase());
            const labelDedupeKey = `${cell.cell_type}:${zLabelText.trim().toUpperCase()}`;

            if (vs.showLabels && !zoneLabeledKeys.has(labelDedupeKey)) {
              zoneLabeledKeys.add(labelDedupeKey);
              const sprMat = new THREE.SpriteMaterial({
                map: createLabelBadgeTexture(
                  zLabelText.toUpperCase(),
                  accentHex,
                  darkMode,
                ),
                transparent: true,
                depthWrite: false,
              });
              const spr = new THREE.Sprite(sprMat);
              spr.position.set(cx, 0.72, cz);
              spr.scale.set(1.22, 0.38, 1);
              warehouseRoot.add(spr);
            }

            const proxy = new THREE.Mesh(
              new THREE.BoxGeometry(cellSize * 0.9, 0.6, cellSize * 0.9),
              zoneProxyMat,
            );
            proxy.position.set(cx, 0.3, cz);
            proxy.layers.set(1);
            const meta: SlotProxyMeta = {
              kind: "zone",
              cell,
              level: null,
              locationId: cell.location_id,
              locationCode:
                metric?.code || cell.label || cell.cell_type.toUpperCase(),
              locationName:
                metric?.name || cell.label || cell.cell_type.toUpperCase(),
              status: metric?.status || "Empty",
              itemCount: metric?.item_count || 0,
              totalQty: metric?.total_qty || 0,
              topItemCode: metric?.top_item_code || null,
              worldCenter: new THREE.Vector3(cx, 0.25, cz),
              boxSize: new THREE.Vector3(cellSize * 0.92, 0.45, cellSize * 0.92),
            };
            proxy.userData.slotMeta = meta;
            warehouseRoot.add(proxy);
            clickableProxies.push(proxy);
            proxyMetaList.push(meta);
          }
        }

        // Compute sightline cutaway ghost keys when Focus Isolation is active
        let occludedCellKeys = new Set<string>();
        if (iso && vs.cutawayEnabled) {
          const targetCell = rackCells.find(
            (rc) => coordKey(rc.col_x, rc.row_y) === iso.cellKey,
          );
          if (targetCell) {
            const tx = (targetCell.col_x + 0.5) * cellSize - halfW;
            const tz = (targetCell.row_y + 0.5) * cellSize - halfD;
            const ty = iso.level
              ? RACK_BASE_CLEARANCE_M + (iso.level - 0.5) * BAY_HEIGHT_M
              : 1.4;
            occludedCellKeys = computeOccludingCellKeys(
              activeCells,
              cols,
              rows,
              cellSize,
              camera.position,
              { x: tx, y: ty, z: tz },
              iso.cellKey,
            );
          }
        }
        lastOccludedSig = Array.from(occludedCellKeys).sort().join("|");

        // 3. Dual-Pass Instanced Racking (Solid vs Cutaway/Tier-Sliced Ghost)
        if (rackCells.length > 0) {
          interface BayRenderPlan {
            cell: WarehouseLayoutCell;
            cellKey: string;
            cx: number;
            cz: number;
            bayW: number;
            bayD: number;
            level: number;
            centerY: number;
            status: "Available" | "Reserved" | "Quarantine" | "Empty";
            occupied: boolean;
            visibleInFilter: boolean;
            isGhost: boolean;
            rackUtilPct: number;
            binLocId: string | null;
            binCode: string;
            binName: string;
            itemCount: number;
            totalQty: number;
            topItemCode: string | null;
          }

          interface RackStructPlan {
            cell: WarehouseLayoutCell;
            cx: number;
            cz: number;
            bayW: number;
            bayD: number;
            levels: number;
            isNS: boolean;
            isGhostRack: boolean;
            utilPct: number;
            labelText: string;
          }

          const bayPlans: BayRenderPlan[] = [];
          const rackStructs: RackStructPlan[] = [];

          for (const cell of rackCells) {
            const key = coordKey(cell.col_x, cell.row_y);
            const levels = Math.min(6, Math.max(1, cell.rack_levels || 4));
            const isNS = cell.orientation === "NS";
            const bayW = isNS ? cellSize * 0.56 : cellSize * 0.86;
            const bayD = isNS ? cellSize * 0.86 : cellSize * 0.56;
            const cx = (cell.col_x + 0.5) * cellSize - halfW;
            const cz = (cell.row_y + 0.5) * cellSize - halfD;
            const isGhostRack = occludedCellKeys.has(key);

            const rackNode = cell.location_id
              ? locNodeMap.get(cell.location_id)
              : undefined;
            const rackMetric = cell.location_id
              ? metricsMap[cell.location_id]
              : undefined;
            const childBins = (rackNode?.children || [])
              .filter((ch) => ch.location_type === "bin")
              .sort((a, b) => a.code.localeCompare(b.code));

            const tempPlans: Omit<BayRenderPlan, "rackUtilPct">[] = [];
            let rackOccupiedCount = 0;

            for (let lv = 1; lv <= levels; lv++) {
              const matchedBin =
                childBins.find((b) => b.code.toUpperCase().endsWith(`-L${lv}`)) ||
                childBins[lv - 1];
              const binLocId = matchedBin?.id || cell.location_id || null;
              const binMetric = matchedBin
                ? metricsMap[matchedBin.id]
                : lv === 1
                  ? rackMetric
                  : undefined;

              const status: BayRenderPlan["status"] = binMetric?.status || "Empty";
              const itemCount = binMetric?.item_count || 0;
              const totalQty = binMetric?.total_qty || 0;
              const occupied = totalQty > 0 || itemCount > 0;
              if (occupied) rackOccupiedCount++;

              let visibleInFilter = true;
              if (filterMode === "occupied") visibleInFilter = occupied;
              else if (filterMode === "empty") visibleInFilter = !occupied;
              else if (filterMode === "quarantine")
                visibleInFilter = status === "Quarantine";
              else if (filterMode === "reserved")
                visibleInFilter = status === "Reserved";

              const tierGhosted =
                vs.tierSlice !== null && vs.tierSlice !== lv;

              tempPlans.push({
                cell,
                cellKey: key,
                cx,
                cz,
                bayW,
                bayD,
                level: lv,
                centerY: RACK_BASE_CLEARANCE_M + (lv - 0.5) * BAY_HEIGHT_M,
                status,
                occupied,
                visibleInFilter,
                isGhost: isGhostRack || tierGhosted,
                binLocId,
                binCode:
                  matchedBin?.code ||
                  `${cell.label || `R-${cell.col_x + 1}`}-L${lv}`,
                binName:
                  matchedBin?.name || `${cell.label || "Rack"} · Level ${lv}`,
                itemCount,
                totalQty,
                topItemCode: binMetric?.top_item_code || null,
              });
            }

            const rackUtilPct = Math.round((rackOccupiedCount / levels) * 100);
            for (const p of tempPlans) {
              bayPlans.push({ ...p, rackUtilPct });
            }

            rackStructs.push({
              cell,
              cx,
              cz,
              bayW,
              bayD,
              levels,
              isNS,
              isGhostRack,
              utilPct: rackUtilPct,
              labelText:
                cell.label ||
                `R-${rowIndexToLabel(cell.row_y)}${String(cell.col_x + 1).padStart(2, "0")}`,
            });
          }

          // Count solid vs ghost instances cleanly
          let solidUprightCount = 0;
          let ghostUprightCount = 0;
          for (const rs of rackStructs) {
            if (rs.isGhostRack) ghostUprightCount += 4;
            else solidUprightCount += 4;
          }

          let solidBayCount = 0;
          let ghostBayCount = 0;
          let solidCrateCount = 0;
          let ghostCrateCount = 0;
          let emptyGuideCount = 0;

          for (const bp of bayPlans) {
            if (bp.isGhost) ghostBayCount++;
            else solidBayCount++;

            if (bp.occupied) {
              if (bp.isGhost) ghostCrateCount++;
              else solidCrateCount++;
            } else if (
              filterMode === "empty" ||
              vs.materialMode === "heatmap"
            ) {
              emptyGuideCount++;
            }
          }

          const uprightGeo = new THREE.BoxGeometry(0.065, 1, 0.065);
          const beamGeo = new THREE.BoxGeometry(1, 0.07, 0.055);
          const deckGeo = new THREE.BoxGeometry(1, 0.032, 1);
          const palletGeo = new THREE.BoxGeometry(1, 0.09, 1);
          const boxGeo = new THREE.BoxGeometry(1, 1, 1);

          const solidUprightMat = new THREE.MeshStandardMaterial({
            color: darkMode ? 0x64748b : 0x475569,
            metalness: 0.72,
            roughness: 0.32,
          });
          const solidBeamMat = new THREE.MeshStandardMaterial({
            color: darkMode ? 0xc79a42 : 0xd97706,
            metalness: 0.28,
            roughness: 0.44,
          });
          const solidDeckMat = new THREE.MeshStandardMaterial({
            color: darkMode ? 0x263142 : 0xcbd5e1,
            metalness: 0.38,
            roughness: 0.54,
          });
          const solidPalletMat = new THREE.MeshStandardMaterial({
            color: 0xc29b61,
            roughness: 0.85,
            metalness: 0.04,
          });
          const solidBoxMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.42,
            metalness: 0.08,
          });

          const ghostStructMat = new THREE.MeshBasicMaterial({
            color: darkMode ? 0x64748b : 0x78716c,
            transparent: true,
            opacity: 0.14,
            depthWrite: false,
          });
          const ghostCargoMat = new THREE.MeshBasicMaterial({
            color: darkMode ? 0x94a3b8 : 0xa8a29e,
            transparent: true,
            opacity: 0.16,
            depthWrite: false,
          });

          const solidUprightMesh =
            solidUprightCount > 0
              ? new THREE.InstancedMesh(uprightGeo, solidUprightMat, solidUprightCount)
              : null;
          const ghostUprightMesh =
            ghostUprightCount > 0
              ? new THREE.InstancedMesh(uprightGeo, ghostStructMat, ghostUprightCount)
              : null;

          const solidBeamMesh =
            solidBayCount > 0
              ? new THREE.InstancedMesh(beamGeo, solidBeamMat, solidBayCount * 2)
              : null;
          const ghostBeamMesh =
            ghostBayCount > 0
              ? new THREE.InstancedMesh(beamGeo, ghostStructMat, ghostBayCount * 2)
              : null;

          const solidDeckMesh =
            solidBayCount > 0
              ? new THREE.InstancedMesh(deckGeo, solidDeckMat, solidBayCount)
              : null;
          const ghostDeckMesh =
            ghostBayCount > 0
              ? new THREE.InstancedMesh(deckGeo, ghostStructMat, ghostBayCount)
              : null;

          if (solidUprightMesh) {
            solidUprightMesh.castShadow = !isSoftwareGl && vs.showShadows;
            solidUprightMesh.receiveShadow = true;
          }
          if (solidBeamMesh) {
            solidBeamMesh.castShadow = !isSoftwareGl && vs.showShadows;
          }
          if (solidDeckMesh) {
            solidDeckMesh.receiveShadow = true;
          }

          let sU = 0;
          let gU = 0;
          for (const rs of rackStructs) {
            const totalH = RACK_BASE_CLEARANCE_M + rs.levels * BAY_HEIGHT_M + 0.14;
            const dx = rs.bayW * 0.48;
            const dz = rs.bayD * 0.48;
            const corners: [number, number][] = [
              [-dx, -dz],
              [dx, -dz],
              [-dx, dz],
              [dx, dz],
            ];
            const targetMesh = rs.isGhostRack ? ghostUprightMesh : solidUprightMesh;
            for (const [ox, oz] of corners) {
              _dummy.position.set(rs.cx + ox, totalH / 2, rs.cz + oz);
              _dummy.rotation.set(0, 0, 0);
              _dummy.scale.set(1, totalH, 1);
              _dummy.updateMatrix();
              if (targetMesh) {
                targetMesh.setMatrixAt(rs.isGhostRack ? gU++ : sU++, _dummy.matrix);
              }
            }

            // Procedural crisp bay end-cap badge (only for solid non-ghost racks)
            if (vs.showLabels && !rs.isGhostRack) {
              const accent =
                rs.utilPct >= 80
                  ? "#f97316"
                  : rs.utilPct > 0
                    ? "#10b981"
                    : "#64748b";
              const sprMat = new THREE.SpriteMaterial({
                map: createLabelBadgeTexture(rs.labelText, accent, darkMode),
                transparent: true,
                depthWrite: false,
              });
              const spr = new THREE.Sprite(sprMat);
              spr.position.set(rs.cx, totalH + 0.34, rs.cz);
              spr.scale.set(0.95, 0.3, 1);
              warehouseRoot.add(spr);
            }
          }

          let sB = 0;
          let gB = 0;
          let sD = 0;
          let gD = 0;

          for (const bp of bayPlans) {
            const isNS = bp.cell.orientation === "NS";
            const dx = bp.bayW * 0.48;
            const dz = bp.bayD * 0.48;
            const beamY = RACK_BASE_CLEARANCE_M + (bp.level - 1) * BAY_HEIGHT_M + 0.05;
            const spanLen = isNS ? bp.bayD * 0.94 : bp.bayW * 0.94;
            const offsetDist = isNS ? dx : dz;

            for (const sign of [-1, 1]) {
              if (isNS) {
                _dummy.position.set(bp.cx + sign * offsetDist, beamY, bp.cz);
                _dummy.rotation.set(0, Math.PI / 2, 0);
              } else {
                _dummy.position.set(bp.cx, beamY, bp.cz + sign * offsetDist);
                _dummy.rotation.set(0, 0, 0);
              }
              _dummy.scale.set(spanLen, 1, 1);
              _dummy.updateMatrix();
              if (bp.isGhost && ghostBeamMesh) {
                ghostBeamMesh.setMatrixAt(gB++, _dummy.matrix);
              } else if (!bp.isGhost && solidBeamMesh) {
                solidBeamMesh.setMatrixAt(sB++, _dummy.matrix);
              }
            }

            _dummy.position.set(bp.cx, beamY + 0.025, bp.cz);
            _dummy.rotation.set(0, 0, 0);
            _dummy.scale.set(bp.bayW * 0.92, 1, bp.bayD * 0.92);
            _dummy.updateMatrix();
            if (bp.isGhost && ghostDeckMesh) {
              ghostDeckMesh.setMatrixAt(gD++, _dummy.matrix);
            } else if (!bp.isGhost && solidDeckMesh) {
              solidDeckMesh.setMatrixAt(sD, _dummy.matrix);
              if (vs.materialMode === "heatmap") {
                if (bp.status === "Quarantine") _color.setHex(0xe11d48);
                else if (bp.rackUtilPct >= 80) _color.setHex(0xf97316);
                else if (bp.rackUtilPct >= 40) _color.setHex(0xf59e0b);
                else if (bp.occupied) _color.setHex(0x10b981);
                else _color.setHex(darkMode ? 0x1e293b : 0xd6d3cd);
                solidDeckMesh.setColorAt(sD, _color);
              }
              sD++;
            }
          }

          const addAndFinalize = (mesh: THREE.InstancedMesh | null) => {
            if (!mesh) return;
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
            mesh.computeBoundingSphere();
            warehouseRoot.add(mesh);
          };

          addAndFinalize(solidUprightMesh);
          addAndFinalize(ghostUprightMesh);
          addAndFinalize(solidBeamMesh);
          addAndFinalize(ghostBeamMesh);
          addAndFinalize(solidDeckMesh);
          addAndFinalize(ghostDeckMesh);

          // Cargo Crates + Pallets (Solid vs Ghost)
          const solidPalletMesh =
            solidCrateCount > 0
              ? new THREE.InstancedMesh(palletGeo, solidPalletMat, solidCrateCount)
              : null;
          const solidBoxMesh =
            solidCrateCount > 0
              ? new THREE.InstancedMesh(boxGeo, solidBoxMat, solidCrateCount)
              : null;
          const ghostBoxMesh =
            ghostCrateCount > 0
              ? new THREE.InstancedMesh(boxGeo, ghostCargoMat, ghostCrateCount)
              : null;

          if (solidPalletMesh) {
            solidPalletMesh.castShadow = !isSoftwareGl && vs.showShadows;
          }
          if (solidBoxMesh) {
            solidBoxMesh.castShadow = !isSoftwareGl && vs.showShadows;
            solidBoxMesh.receiveShadow = true;
          }

          let sC = 0;
          let gC = 0;
          for (const plan of bayPlans) {
            if (!plan.occupied) continue;
            const shelfTopY =
              RACK_BASE_CLEARANCE_M + (plan.level - 1) * BAY_HEIGHT_M + 0.09;
            const cargoScaleFactor = plan.visibleInFilter ? 1 : 0.28;
            const w = plan.bayW * 0.72 * cargoScaleFactor;
            const dp = plan.bayD * 0.72 * cargoScaleFactor;
            const h = BAY_HEIGHT_M * 0.56 * cargoScaleFactor;

            if (plan.isGhost) {
              if (ghostBoxMesh) {
                _dummy.position.set(plan.cx, shelfTopY + 0.09 + h / 2, plan.cz);
                _dummy.rotation.set(0, 0, 0);
                _dummy.scale.set(w * 0.94, h, dp * 0.94);
                _dummy.updateMatrix();
                ghostBoxMesh.setMatrixAt(gC++, _dummy.matrix);
              }
            } else if (solidPalletMesh && solidBoxMesh) {
              _dummy.position.set(plan.cx, shelfTopY + 0.045, plan.cz);
              _dummy.rotation.set(0, 0, 0);
              _dummy.scale.set(w * 1.04, 1, dp * 1.04);
              _dummy.updateMatrix();
              solidPalletMesh.setMatrixAt(sC, _dummy.matrix);

              _dummy.position.set(plan.cx, shelfTopY + 0.09 + h / 2, plan.cz);
              _dummy.scale.set(w * 0.94, h, dp * 0.94);
              _dummy.updateMatrix();
              solidBoxMesh.setMatrixAt(sC, _dummy.matrix);

              if (!plan.visibleInFilter) {
                _color.setHex(darkMode ? 0x334155 : 0xd6d3cd);
              } else if (vs.materialMode === "heatmap") {
                if (plan.status === "Quarantine") _color.setHex(0xe11d48);
                else if (plan.rackUtilPct >= 80) _color.setHex(0xf97316);
                else if (plan.rackUtilPct >= 40) _color.setHex(0xf59e0b);
                else _color.setHex(0x10b981);
              } else if (plan.status === "Quarantine") {
                _color.setHex(0xe11d48);
              } else if (plan.status === "Reserved") {
                _color.setHex(0xf59e0b);
              } else {
                _color.setHex(0x10b981);
              }
              solidBoxMesh.setColorAt(sC, _color);
              sC++;
            }
          }

          addAndFinalize(solidPalletMesh);
          addAndFinalize(solidBoxMesh);
          addAndFinalize(ghostBoxMesh);

          // Empty slot wireframe/guide volumes when Empty filter or Heatmap active
          if (emptyGuideCount > 0) {
            const emptyGeo = new THREE.BoxGeometry(1, 1, 1);
            const emptyMat = new THREE.MeshBasicMaterial({
              color: vs.materialMode === "heatmap" ? 0x64748b : 0x0ea5e9,
              transparent: true,
              opacity: vs.materialMode === "heatmap" ? 0.09 : 0.14,
              depthWrite: false,
            });
            const emptyMesh = new THREE.InstancedMesh(
              emptyGeo,
              emptyMat,
              emptyGuideCount,
            );
            let eIdx = 0;
            for (const plan of bayPlans) {
              if (plan.occupied) continue;
              if (filterMode !== "empty" && vs.materialMode !== "heatmap") continue;
              _dummy.position.set(plan.cx, plan.centerY, plan.cz);
              _dummy.rotation.set(0, 0, 0);
              _dummy.scale.set(
                plan.bayW * 0.72,
                BAY_HEIGHT_M * 0.6,
                plan.bayD * 0.72,
              );
              _dummy.updateMatrix();
              emptyMesh.setMatrixAt(eIdx++, _dummy.matrix);
            }
            addAndFinalize(emptyMesh);
          }

          // Raycast proxy boxes (Layer 1) for every rack bay level
          const proxyGeo = new THREE.BoxGeometry(1, 1, 1);
          const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
          for (const plan of bayPlans) {
            const proxy = new THREE.Mesh(proxyGeo, proxyMat);
            proxy.position.set(plan.cx, plan.centerY, plan.cz);
            proxy.scale.set(
              plan.bayW * 0.88,
              BAY_HEIGHT_M * 0.88,
              plan.bayD * 0.88,
            );
            proxy.layers.set(1);
            const meta: SlotProxyMeta = {
              kind: "rack-bin",
              cell: plan.cell,
              level: plan.level,
              locationId: plan.binLocId,
              locationCode: plan.binCode,
              locationName: plan.binName,
              status: plan.status,
              itemCount: plan.itemCount,
              totalQty: plan.totalQty,
              topItemCode: plan.topItemCode,
              worldCenter: new THREE.Vector3(plan.cx, plan.centerY, plan.cz),
              boxSize: new THREE.Vector3(
                plan.bayW * 0.86,
                BAY_HEIGHT_M * 0.86,
                plan.bayD * 0.86,
              ),
            };
            proxy.userData.slotMeta = meta;
            warehouseRoot.add(proxy);
            clickableProxies.push(proxy);
            proxyMetaList.push(meta);
          }

          // Bottom-Right Corner Selection Points (+X, +Z footprint corner) for Rack Parameter editing
          const solidRackStructs = rackStructs.filter((rs) => !rs.isGhostRack);
          if (solidRackStructs.length > 0) {
            const cornerBaseGeo = new THREE.CylinderGeometry(0.13, 0.145, 0.032, 20);
            const cornerBaseMat = new THREE.MeshStandardMaterial({
              color: darkMode ? 0x0f172a : 0xffffff,
              roughness: 0.42,
              metalness: 0.22,
            });
            const cornerPinGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.056, 20);
            const cornerPinMat = new THREE.MeshStandardMaterial({
              color: 0xffffff,
              emissive: 0x0284c7,
              emissiveIntensity: darkMode ? 0.65 : 0.35,
              roughness: 0.24,
              metalness: 0.14,
            });
            const cornerBaseMesh = new THREE.InstancedMesh(
              cornerBaseGeo,
              cornerBaseMat,
              solidRackStructs.length,
            );
            const cornerPinMesh = new THREE.InstancedMesh(
              cornerPinGeo,
              cornerPinMat,
              solidRackStructs.length,
            );
            const cornerProxyGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.36, 12);
            const cornerProxyMat = new THREE.MeshBasicMaterial({ visible: false });

            for (let idx = 0; idx < solidRackStructs.length; idx++) {
              const rs = solidRackStructs[idx];
              const cKey = coordKey(rs.cell.col_x, rs.cell.row_y);
              const cornerX = rs.cx + rs.bayW * 0.5 + 0.08;
              const cornerZ = rs.cz + rs.bayD * 0.5 + 0.08;
              rackCornerPosMap.set(cKey, { x: cornerX, z: cornerZ });

              _dummy.position.set(cornerX, 0.022, cornerZ);
              _dummy.rotation.set(0, 0, 0);
              _dummy.scale.set(1, 1, 1);
              _dummy.updateMatrix();
              cornerBaseMesh.setMatrixAt(idx, _dummy.matrix);

              _dummy.position.set(cornerX, 0.044, cornerZ);
              _dummy.updateMatrix();
              cornerPinMesh.setMatrixAt(idx, _dummy.matrix);
              _color.setHex(
                cKey === propsRef.current.rackEditorCellKey ? 0xf59e0b : 0x38bdf8,
              );
              cornerPinMesh.setColorAt(idx, _color);

              const cornerProxy = new THREE.Mesh(cornerProxyGeo, cornerProxyMat);
              cornerProxy.position.set(cornerX, 0.18, cornerZ);
              cornerProxy.layers.set(1);
              cornerProxy.userData.rackCornerCell = rs.cell;
              cornerProxy.userData.rackCornerPos = { x: cornerX, z: cornerZ };
              warehouseRoot.add(cornerProxy);
              cornerProxies.push(cornerProxy);
            }

            addAndFinalize(cornerBaseMesh);
            addAndFinalize(cornerPinMesh);
          }
        }

        updateSelectionVisual();
        requestRender();
      };

      const applyCameraPreset = (preset: CameraPreset) => {
        modeBlendActive = false;
        setUserOrbitOverride(false);
        const { layout: activeLayout } = propsRef.current;
        const cols = Math.max(4, activeLayout.grid_cols || 12);
        const rows = Math.max(4, activeLayout.grid_rows || 8);
        const cellSize = activeLayout.cell_size_m || 2.4;
        const span = Math.max(cols, rows) * cellSize;
        const maxTierH = (activeLayout.default_rack_levels || 4) * BAY_HEIGHT_M;

        camGoalTarget.set(0, Math.min(2.2, maxTierH * 0.36), 0);

        if (preset === "top") {
          camGoalPos.set(0, span * 1.18, 0.45);
          camGoalTarget.set(0, 0, 0);
        } else if (preset === "front") {
          camGoalPos.set(0, maxTierH * 0.62 + 1.2, span * 0.82);
          camGoalTarget.set(0, maxTierH * 0.45, 0);
        } else if (preset === "side") {
          camGoalPos.set(span * 0.85, maxTierH * 0.62 + 1.2, 0);
          camGoalTarget.set(0, maxTierH * 0.45, 0);
        } else {
          camGoalPos.set(span * 0.66, span * 0.52, span * 0.72);
        }

        camTransitionActive = true;
        requestRender();
      };

      const focusWorldPoint = (x: number, y: number, z: number, dist = 7.2) => {
        _vecA.set(x, y, z);
        _vecB.copy(camera.position).sub(controls.target);
        if (_vecB.lengthSq() < 0.01) _vecB.set(0.65, 0.52, 0.75);
        _vecB.normalize().multiplyScalar(dist);
        _vecB.y = Math.max(2.6, _vecB.y);
        camGoalTarget.copy(_vecA);
        camGoalPos.copy(_vecA).add(_vecB);
        camTransitionActive = true;
        requestRender();
      };

      const focusOnLocation = (locationId: string) => {
        const targetProxy = proxyMetaList.find((p) => p.locationId === locationId);
        if (!targetProxy) return;
        focusWorldPoint(
          targetProxy.worldCenter.x,
          targetProxy.worldCenter.y,
          targetProxy.worldCenter.z,
          6.8,
        );
      };

      const focusIsolationTarget = (target: FocusIsolationTarget) => {
        const match =
          proxyMetaList.find(
            (p) =>
              `${p.cell.col_x}:${p.cell.row_y}` === target.cellKey &&
              (target.level === null || p.level === target.level),
          ) ||
          proxyMetaList.find(
            (p) => `${p.cell.col_x}:${p.cell.row_y}` === target.cellKey,
          );
        if (!match) return;
        camGoalTarget.copy(match.worldCenter);
        camGoalPos
          .copy(match.worldCenter)
          .add(new THREE.Vector3(3.8, 2.9, 4.6));
        camTransitionActive = true;
        requestRender();
      };

      const zoomStep = (dir: "in" | "out") => {
        const factor = dir === "in" ? 0.76 : 1.28;
        _vecA.copy(camera.position).sub(controls.target);
        const len = _vecA.length();
        const nextLen = THREE.MathUtils.clamp(len * factor, 3.6, 82);
        _vecA.normalize().multiplyScalar(nextLen);
        camGoalTarget.copy(controls.target);
        camGoalPos.copy(controls.target).add(_vecA);
        camTransitionActive = true;
        requestRender();
      };

      const stepNavWaypoint = (dir: 1 | -1, targetIndex?: number) => {
        const route = propsRef.current.wayfindingRoute;
        if (!route || route.waypoints.length === 0) return;
        const wps = route.waypoints;
        const curIdx =
          lastReportedNavIdx >= 0
            ? Math.min(wps.length - 1, lastReportedNavIdx)
            : 0;
        const nextIdx =
          typeof targetIndex === "number"
            ? THREE.MathUtils.clamp(targetIndex, 0, wps.length - 1)
            : THREE.MathUtils.clamp(curIdx + dir, 0, wps.length - 1);

        const wp = wps[nextIdx];
        let firstClimbIdx = wps.findIndex((w) => w.phase === "climb");
        if (firstClimbIdx < 0) firstClimbIdx = wps.length;
        const floorCount = Math.max(1, firstClimbIdx);

        if (wp.phase === "climb" && wp.level && wp.level > 1) {
          navTimelineT = 1.0 + (wp.level - 1);
        } else {
          navTimelineT =
            floorCount <= 1 ? 0 : nextIdx / Math.max(1, floorCount - 1);
        }

        const sample = evaluateNavSample(navTimelineT, route);
        smoothTurnZoom = sample.turnIntensity;
        smoothCamYaw = sample.manYaw;
        hasSmoothCamYaw = true;
        activeMannequinState = sample.mannequinState;
        mannequin.root.visible = true;
        mannequin.snapToPose(
          sample.manX,
          sample.manY,
          sample.manZ,
          sample.manYaw,
        );
        mannequin.update(0.016, {
          state: sample.arrived ? "arrive" : sample.mannequinState === "climb" ? "climb" : "idle",
          posX: sample.manX,
          posY: sample.manY,
          posZ: sample.manZ,
          targetYaw: sample.manYaw,
          speedMps: 0,
          inspectPitch: sample.inspectPitch,
        });

        if (navSequenceStage === "top-walk") {
          mannequin.setOverheadHaloVisible(true);
          computeTopBlueprintPose(camGoalPos, camGoalTarget);
        } else {
          mannequin.setOverheadHaloVisible(false);
          if (navSystem && navSystem.colliders.length > 0) {
            resolveSafeCameraPose(
              _vecA,
              _vecB,
              navSystem.colliders,
              route.targetCellKey,
              0.44,
            );
          }
          camGoalPos.copy(_vecA);
          camGoalTarget.copy(_vecB);
        }

        lastReportedNavIdx = nextIdx;
        lastReportedStepIdx = sample.activeStepIdx;
        modeBlendActive = false;
        setUserOrbitOverride(false);
        camTransitionActive = true;
        updateClimbTierHighlight(sample.activeLevel);
        propsRef.current.onNavProgress?.(
          nextIdx,
          wps.length,
          wp,
          sample.activeStepIdx,
        );
        requestRender();
      };

      const startOrResumeNav = () => {
        const route = propsRef.current.wayfindingRoute;
        if (!route || route.waypoints.length === 0) return;
        const extraLevels =
          route.targetLevel && route.targetLevel > 1 ? route.targetLevel - 1 : 0;
        const maxTimelineT = 1 + extraLevels;
        const mode = propsRef.current.navCameraMode;

        if (
          navSequenceStage === "arrived" ||
          navTimelineT >= maxTimelineT - 0.02
        ) {
          navTimelineT = 0;
          topHoldTimer = 0;
          diveTimer = 0;
          lastReportedNavIdx = 0;
          lastReportedStepIdx = 0;
          activeMannequinState = "idle";
          smoothTurnZoom = 0;
          hasSmoothCamYaw = false;
          setUserOrbitOverride(false);
          const nextStage: NavigateSequenceStage =
            mode === "third-person" ? "third-person" : "top-walk";
          setStage(nextStage);
          mannequin.setOverheadHaloVisible(nextStage === "top-walk");
          if (activeFloorPts.length >= 2) {
            const p0 = activeFloorPts[0];
            const p1 = activeFloorPts[1];
            mannequin.snapToPose(
              p0.x,
              0.04,
              p0.z,
              Math.atan2(p1.x - p0.x, p1.z - p0.z),
            );
          }
          updateClimbTierHighlight(route.waypoints[0].level ?? null);
          propsRef.current.onNavProgress?.(
            0,
            route.waypoints.length,
            route.waypoints[0],
            0,
          );
        } else if (!navSequenceStage) {
          setUserOrbitOverride(false);
          const nextStage: NavigateSequenceStage =
            mode === "third-person" ? "third-person" : "top-walk";
          setStage(nextStage);
          mannequin.setOverheadHaloVisible(nextStage === "top-walk");
        }

        if (navSequenceStage !== "dive-to-3p" && !userOrbitOverride) {
          beginCameraBlendFromCurrent(0.56);
        }
        requestRender();
      };

      const applyNavCameraMode = (mode: NavigateCameraMode) => {
        const route = propsRef.current.wayfindingRoute;
        if (!route || activeFloorPts.length < 2) return;
        const extraLevels =
          route.targetLevel && route.targetLevel > 1 ? route.targetLevel - 1 : 0;
        const maxTimelineT = 1 + extraLevels;

        setUserOrbitOverride(false);

        if (mode === "top") {
          mannequin.setOverheadHaloVisible(true);
          if (propsRef.current.navPlaying) {
            setStage("top-walk");
            beginCameraBlendFromCurrent(0.65);
          } else {
            computeTopBlueprintPose(camGoalPos, camGoalTarget);
            camTransitionActive = true;
          }
        } else if (mode === "third-person") {
          if (propsRef.current.navPlaying) {
            const targetT =
              navSequenceStage === "arrived" ||
              navTimelineT >= maxTimelineT - 0.02
                ? 0
                : navTimelineT;
            startDiveToThirdPerson(targetT, route);
          } else {
            mannequin.setOverheadHaloVisible(false);
            const sample = evaluateNavSample(navTimelineT, route);
            if (navSystem && navSystem.colliders.length > 0) {
              resolveSafeCameraPose(
                _vecA,
                _vecB,
                navSystem.colliders,
                route.targetCellKey,
                0.44,
              );
            }
            mannequin.snapToPose(
              sample.manX,
              sample.manY,
              sample.manZ,
              sample.manYaw,
            );
            camGoalPos.copy(_vecA);
            camGoalTarget.copy(_vecB);
            camTransitionActive = true;
            setStage("third-person");
          }
        }
        requestRender();
      };

      const skipToThirdPerson = () => {
        const route = propsRef.current.wayfindingRoute;
        if (!route || activeFloorPts.length < 2) return;
        if (navSequenceStage === "top-walk") {
          startDiveToThirdPerson(0, route);
        }
      };

      const resetThirdPersonCamera = () => {
        setUserOrbitOverride(false);
        const route = propsRef.current.wayfindingRoute;
        if (!route || activeFloorPts.length < 2) return;
        const sample = evaluateNavSample(navTimelineT, route);
        smoothTurnZoom = sample.turnIntensity;
        smoothCamYaw = sample.manYaw;
        hasSmoothCamYaw = true;
        if (propsRef.current.navPlaying && navSequenceStage === "third-person") {
          beginCameraBlendFromCurrent(0.45);
        } else {
          if (navSystem && navSystem.colliders.length > 0) {
            resolveSafeCameraPose(
              _vecA,
              _vecB,
              navSystem.colliders,
              route.targetCellKey,
              0.44,
            );
          }
          mannequin.snapToPose(
            sample.manX,
            sample.manY,
            sample.manZ,
            sample.manYaw,
          );
          camGoalPos.copy(_vecA);
          camGoalTarget.copy(_vecB);
          camTransitionActive = true;
        }
        requestRender();
      };

      sceneCtrlRef.current = {
        rebuildScene,
        rebuildRoute,
        syncNavOverlayVisibility,
        applyCameraPreset,
        focusOnLocation,
        focusIsolationTarget,
        focusWorldPoint,
        zoomStep,
        stepNavWaypoint,
        startOrResumeNav,
        applyNavCameraMode,
        skipToThirdPerson,
        resetThirdPersonCamera,
        updateSelectionVisual,
        requestRender,
      };

      rebuildScene();
      rebuildRoute();
      applyCameraPreset("3d");
      if (!isSoftwareGl) {
        try {
          renderer.compile(scene, camera);
        } catch {
          // safe guard
        }
      }

      // Keyboard WASD / Arrow aisle navigation
      const handleKeyDown = (e: KeyboardEvent) => {
        const tgt = e.target as HTMLElement | null;
        if (
          tgt &&
          (tgt.tagName === "INPUT" ||
            tgt.tagName === "TEXTAREA" ||
            tgt.tagName === "SELECT")
        ) {
          return;
        }
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (
          [
            "KeyW",
            "KeyA",
            "KeyS",
            "KeyD",
            "ArrowUp",
            "ArrowDown",
            "ArrowLeft",
            "ArrowRight",
            "ShiftLeft",
            "ShiftRight",
          ].includes(e.code)
        ) {
          keysHeld.add(e.code);
          requestRender();
        }
      };
      const handleKeyUp = (e: KeyboardEvent) => {
        keysHeld.delete(e.code);
      };
      const handleBlur = () => {
        keysHeld.clear();
      };
      window.addEventListener("keydown", handleKeyDown);
      window.addEventListener("keyup", handleKeyUp);
      window.addEventListener("blur", handleBlur);

      let pointerDownPos = { x: 0, y: 0 };
      let lastMoveRaycastMs = 0;

      const projectFloorPoint = (clientX: number, clientY: number) => {
        const rect = renderer.domElement.getBoundingClientRect();
        _mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        _mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(_mouse, camera);
        const hitPt = raycaster.ray.intersectPlane(_floorPlane, _vecC);
        if (!hitPt) return null;

        const { layout: activeLayout } = propsRef.current;
        const cols = Math.max(4, activeLayout.grid_cols || 12);
        const rows = Math.max(4, activeLayout.grid_rows || 8);
        const cellSize = activeLayout.cell_size_m || 2.4;
        const halfW = (cols * cellSize) / 2;
        const halfD = (rows * cellSize) / 2;

        if (
          hitPt.x < -halfW ||
          hitPt.x > halfW ||
          hitPt.z < -halfD ||
          hitPt.z > halfD
        ) {
          return null;
        }

        const colX = THREE.MathUtils.clamp(
          Math.floor((hitPt.x + halfW) / cellSize),
          0,
          cols - 1,
        );
        const rowY = THREE.MathUtils.clamp(
          Math.floor((hitPt.z + halfD) / cellSize),
          0,
          rows - 1,
        );

        return {
          colX,
          rowY,
        };
      };

      const handlePointerDown = (e: PointerEvent) => {
        pointerDownPos = { x: e.clientX, y: e.clientY };
      };

      const handlePointerMove = (e: PointerEvent) => {
        const now = performance.now();
        if (now - lastMoveRaycastMs < 40) return;
        lastMoveRaycastMs = now;

        const rect = renderer.domElement.getBoundingClientRect();
        _mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        _mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

        raycaster.setFromCamera(_mouse, camera);
        const cornerHits = raycaster.intersectObjects(cornerProxies, false);
        if (cornerHits.length > 0) {
          const cornerCell = cornerHits[0].object.userData.rackCornerCell as
            | WarehouseLayoutCell
            | undefined;
          const cornerPos = cornerHits[0].object.userData.rackCornerPos as
            | { x: number; z: number }
            | undefined;
          if (cornerCell && cornerPos) {
            cornerHoverRing.position.set(cornerPos.x, 0.06, cornerPos.z);
            cornerHoverRing.visible = true;
            hoverMesh.visible = false;
            renderer.domElement.style.cursor = "pointer";
            const rackCode =
              cornerCell.label ||
              `R-${rowIndexToLabel(cornerCell.row_y)}${String(cornerCell.col_x + 1).padStart(2, "0")}`;
            propsRef.current.onHoverFloorCoord?.({
              colX: cornerCell.col_x,
              rowY: cornerCell.row_y,
              rowLabel: rowIndexToLabel(cornerCell.row_y),
              level: null,
            });
            setHoveredSlot({
              cellKey: coordKey(cornerCell.col_x, cornerCell.row_y),
              label: rackCode,
              level: null,
              locationId: cornerCell.location_id,
              locationCode: rackCode,
              status: `${cornerCell.rack_levels || 4}L · ${cornerCell.orientation === "NS" ? "Vertical (NS)" : "Horizontal (EW)"}`,
              itemCount: 0,
              totalQty: 0,
              topItemCode: null,
              screenX: e.clientX - rect.left,
              screenY: e.clientY - rect.top,
              hint: "Edit Rack Params",
            });
            requestRender();
            return;
          }
        }

        if (cornerHoverRing.visible) {
          cornerHoverRing.visible = false;
          requestRender();
        }

        const hits = raycaster.intersectObjects(clickableProxies, false);
        if (hits.length > 0) {
          const meta = hits[0].object.userData.slotMeta as
            | SlotProxyMeta
            | undefined;
          if (meta) {
            propsRef.current.onHoverFloorCoord?.({
              colX: meta.cell.col_x,
              rowY: meta.cell.row_y,
              rowLabel: rowIndexToLabel(meta.cell.row_y),
              level: meta.level,
            });
            hoverMesh.position.copy(meta.worldCenter);
            hoverMesh.scale.copy(meta.boxSize).addScalar(0.04);
            hoverMesh.visible = true;
            renderer.domElement.style.cursor = "pointer";
            setHoveredSlot({
              cellKey: `${meta.cell.col_x}:${meta.cell.row_y}`,
              label: meta.cell.label || meta.locationCode,
              level: meta.level,
              locationId: meta.locationId,
              locationCode: meta.locationCode,
              status: meta.status,
              itemCount: meta.itemCount,
              totalQty: meta.totalQty,
              topItemCode: meta.topItemCode,
              screenX: e.clientX - rect.left,
              screenY: e.clientY - rect.top,
            });
            requestRender();
            return;
          }
        }

        const floorHit = projectFloorPoint(e.clientX, e.clientY);
        if (floorHit) {
          propsRef.current.onHoverFloorCoord?.({
            colX: floorHit.colX,
            rowY: floorHit.rowY,
            rowLabel: rowIndexToLabel(floorHit.rowY),
            level: null,
          });
        } else {
          propsRef.current.onHoverFloorCoord?.(null);
        }

        if (hoverMesh.visible || renderer.domElement.style.cursor !== "grab") {
          hoverMesh.visible = false;
          renderer.domElement.style.cursor = "grab";
          setHoveredSlot(null);
          requestRender();
        }
      };

      const handlePointerUp = (e: PointerEvent) => {
        const dist = Math.hypot(
          e.clientX - pointerDownPos.x,
          e.clientY - pointerDownPos.y,
        );
        if (dist > 6) return;

        const rect = renderer.domElement.getBoundingClientRect();
        _mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        _mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

        raycaster.setFromCamera(_mouse, camera);
        const cornerHits = raycaster.intersectObjects(cornerProxies, false);
        if (cornerHits.length > 0) {
          const cornerCell = cornerHits[0].object.userData.rackCornerCell as
            | WarehouseLayoutCell
            | undefined;
          if (cornerCell) {
            propsRef.current.onLockFloorCoord?.({
              colX: cornerCell.col_x,
              rowY: cornerCell.row_y,
              rowLabel: rowIndexToLabel(cornerCell.row_y),
              level: null,
            });
            propsRef.current.onSelectRackCorner?.(cornerCell);
            return;
          }
        }

        const hits = raycaster.intersectObjects(clickableProxies, false);
        if (hits.length > 0) {
          const meta = hits[0].object.userData.slotMeta as
            | SlotProxyMeta
            | undefined;
          if (meta) {
            propsRef.current.onLockFloorCoord?.({
              colX: meta.cell.col_x,
              rowY: meta.cell.row_y,
              rowLabel: rowIndexToLabel(meta.cell.row_y),
              level: meta.level,
            });
            propsRef.current.onSelectSlot({
              cell: meta.cell,
              level: meta.level,
              locationId: meta.locationId,
              locationCode: meta.locationCode,
              locationName: meta.locationName,
            });
            return;
          }
        }

        const floorHit = projectFloorPoint(e.clientX, e.clientY);
        if (floorHit) {
          propsRef.current.onLockFloorCoord?.({
            colX: floorHit.colX,
            rowY: floorHit.rowY,
            rowLabel: rowIndexToLabel(floorHit.rowY),
            level: null,
          });
        }
      };

      const handleDoubleClick = (e: MouseEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        _mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        _mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

        raycaster.setFromCamera(_mouse, camera);
        const hits = raycaster.intersectObjects(clickableProxies, false);
        if (hits.length > 0) {
          const meta = hits[0].object.userData.slotMeta as
            | SlotProxyMeta
            | undefined;
          if (meta) {
            const target: FocusIsolationTarget = {
              cellKey: coordKey(meta.cell.col_x, meta.cell.row_y),
              level: meta.level,
              locationId: meta.locationId,
              locationCode: meta.locationCode,
              locationName: meta.locationName,
            };
            propsRef.current.onFocusSlot(target);
          }
        }
      };

      const handlePointerLeave = () => {
        hoverMesh.visible = false;
        cornerHoverRing.visible = false;
        setHoveredSlot(null);
        propsRef.current.onHoverFloorCoord?.(null);
        requestRender();
      };

      renderer.domElement.addEventListener("pointerdown", handlePointerDown);
      renderer.domElement.addEventListener("pointermove", handlePointerMove);
      renderer.domElement.addEventListener("pointerup", handlePointerUp);
      renderer.domElement.addEventListener("dblclick", handleDoubleClick);
      renderer.domElement.addEventListener("pointerleave", handlePointerLeave);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
        rebuildScene();
      };
      renderer.domElement.addEventListener(
        "webglcontextlost",
        handleContextLost,
      );
      renderer.domElement.addEventListener(
        "webglcontextrestored",
        handleContextRestored,
      );

      const resizeObserver = new ResizeObserver(() => {
        if (disposed || !container) return;
        const w = Math.max(container.clientWidth, 100);
        const h = Math.max(container.clientHeight, 100);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      });
      resizeObserver.observe(container);

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        window.removeEventListener("keydown", handleKeyDown);
        window.removeEventListener("keyup", handleKeyUp);
        window.removeEventListener("blur", handleBlur);
        resizeObserver.disconnect();
        controls.removeEventListener("change", handleControlChange);
        controls.removeEventListener("start", handleControlStart);
        controls.dispose();
        renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
        renderer.domElement.removeEventListener("pointermove", handlePointerMove);
        renderer.domElement.removeEventListener("pointerup", handlePointerUp);
        renderer.domElement.removeEventListener("dblclick", handleDoubleClick);
        renderer.domElement.removeEventListener(
          "pointerleave",
          handlePointerLeave,
        );
        renderer.domElement.removeEventListener(
          "webglcontextlost",
          handleContextLost,
        );
        renderer.domElement.removeEventListener(
          "webglcontextrestored",
          handleContextRestored,
        );

        while (navMeshGroup.children.length > 0) {
          const ch = navMeshGroup.children[0];
          navMeshGroup.remove(ch);
          disposeObjectSubtree(ch);
        }
        if (navSystem) {
          navSystem.dispose();
          navSystem = null;
        }
        disposeObjectSubtree(scene);
        envTarget.dispose();
        renderer.dispose();
        sceneCtrlRef.current = null;
      };
    }, []);

    // Rebuild instanced rack geometry & metrics when blueprint, occupancy, theme, or view settings change
    useEffect(() => {
      sceneCtrlRef.current?.rebuildScene();
    }, [
      layout,
      cells,
      binMetrics,
      tree,
      statusFilter,
      isDark,
      viewSettings,
      isolatedTarget,
    ]);

    useEffect(() => {
      sceneCtrlRef.current?.syncNavOverlayVisibility();
    }, [viewSettings.showNavMesh]);

    useEffect(() => {
      sceneCtrlRef.current?.rebuildRoute();
    }, [wayfindingRoute]);

    useEffect(() => {
      sceneCtrlRef.current?.updateSelectionVisual();
    }, [selectedCellKey, selectedLevel, rackEditorCellKey, isolatedTarget]);

    useEffect(() => {
      sceneCtrlRef.current?.applyCameraPreset(cameraPreset);
    }, [cameraPreset, presetTrigger]);

    useEffect(() => {
      if (navPlaying) {
        sceneCtrlRef.current?.startOrResumeNav();
      }
    }, [navPlaying, navSpeed]);

    useEffect(() => {
      sceneCtrlRef.current?.applyNavCameraMode(navCameraMode);
    }, [navCameraMode]);

    useEffect(() => {
      if (navSkipTo3PSignal > 0) {
        sceneCtrlRef.current?.skipToThirdPerson();
      }
    }, [navSkipTo3PSignal]);

    useEffect(() => {
      if (navResetCamSignal > 0) {
        sceneCtrlRef.current?.resetThirdPersonCamera();
      }
    }, [navResetCamSignal]);

    useEffect(() => {
      if (navStepSignal.seq > 0) {
        sceneCtrlRef.current?.stepNavWaypoint(
          navStepSignal.dir,
          navStepSignal.targetIndex,
        );
      }
    }, [navStepSignal]);

    useEffect(() => {
      if (focusedLocationId) {
        sceneCtrlRef.current?.focusOnLocation(focusedLocationId);
      }
    }, [focusedLocationId]);

    useEffect(() => {
      if (isolatedTarget) {
        sceneCtrlRef.current?.focusIsolationTarget(isolatedTarget);
      }
    }, [isolatedTarget]);

    if (webglUnavailable) {
      return (
        <div
          className={
            isDark
              ? "w-full h-full flex flex-col items-center justify-center bg-[#0d1016] text-stone-200 p-8 text-center"
              : "w-full h-full flex flex-col items-center justify-center bg-[#f5f4ef] text-stone-700 p-8 text-center"
          }
        >
          <div className="max-w-sm space-y-1.5">
            <h3 className="text-sm font-bold">3D Viewport Unavailable</h3>
            <p className="text-xs text-stone-500">
              WebGL rendering could not be initialized on this device. Use the grid panel to manage rack layouts and stock.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div
        data-lenis-prevent=""
        className={
          isDark
            ? "relative w-full h-full select-none overflow-hidden bg-[#0d1016]"
            : "relative w-full h-full select-none overflow-hidden bg-[#f5f4ef]"
        }
      >
        <div ref={mountRef} className="w-full h-full" />

        {contextLost && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-stone-50/90 text-stone-800">
            <div className="px-4 py-3 bg-white border border-stone-200 rounded-lg shadow-sm text-xs font-medium">
              Restoring 3D graphics context...
            </div>
          </div>
        )}

        {/* Lightweight dynamic hover caption (no backdrop-blur over WebGL) */}
        {hoveredSlot && (
          <div
            className={
              isDark
                ? "pointer-events-none absolute z-10 px-2.5 py-1.5 bg-[#141922]/95 border border-[#2a3444] rounded-lg shadow-lg text-[11px] text-stone-100 whitespace-nowrap"
                : "pointer-events-none absolute z-10 px-2.5 py-1.5 bg-white/95 border border-stone-200 rounded-lg shadow-sm text-[11px] text-stone-800 whitespace-nowrap"
            }
            style={{
              left: Math.min(
                hoveredSlot.screenX + 14,
                (mountRef.current?.clientWidth || 800) - 210,
              ),
              top: Math.max(12, hoveredSlot.screenY - 38),
            }}
          >
            <div className="flex items-center gap-2 font-mono font-semibold">
              <span>{hoveredSlot.locationCode}</span>
              {hoveredSlot.level !== null && (
                <span className="text-amber-500">L{hoveredSlot.level}</span>
              )}
            </div>
            <div className="text-[10.5px] text-stone-400 flex items-center gap-1.5 mt-0.5">
              <span>{hoveredSlot.status}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {hoveredSlot.hint
                  ? hoveredSlot.hint
                  : hoveredSlot.totalQty > 0
                    ? `${hoveredSlot.totalQty} qty (${hoveredSlot.itemCount} SKU)`
                    : "Empty Slot"}
              </span>
            </div>
          </div>
        )}
      </div>
    );
  },
);

Warehouse3DCanvas.displayName = "Warehouse3DCanvas";
