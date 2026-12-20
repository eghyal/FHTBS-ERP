import React, {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { useTheme } from "@/shared/contexts/ThemeContext";
import {
  computeOccludingCellKeys,
  rowIndexToLabel,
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
  coordKey,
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
import {
  BAY_HEIGHT_M,
  DARK_STUDIO_BG_HEX,
  LIGHT_STUDIO_BG_HEX,
  detectSoftwareGl,
  disposeObjectSubtree,
  smootherstep01,
} from "./warehouse3DSceneHelpers";
import type {
  FloorStepInterval,
  HoveredSlotInfo,
  SlotProxyMeta,
  WarehouseSceneController,
} from "@/features/inventory/components/warehouse/canvas/types";
import {
  WarehouseContextLostOverlay,
  WarehouseHoverTooltip,
  WarehouseWebglUnavailable,
} from "@/features/inventory/components/warehouse/canvas/WarehouseHoverTooltip";
import {
  buildFloorStepIntervals,
  computeFloorTurnIntensity,
  computeTopBlueprintPose,
  evaluateNavSample,
  sampleFloorSpineAtDist,
} from "@/features/inventory/components/warehouse/canvas/warehouseNavMath";
import { buildWayfindingRouteMeshes } from "@/features/inventory/components/warehouse/canvas/warehouseRouteBuilder";
import { buildWarehouseSceneMeshes } from "@/features/inventory/components/warehouse/canvas/warehouseSceneBuilder";

export type { HoveredSlotInfo };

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

// Pre-allocated math helpers outside render loops (zero GC churn)
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _vecD = new THREE.Vector3();
const _vecForward = new THREE.Vector3();
const _vecRight = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _mouse = new THREE.Vector2();
const _floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.02);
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
const _navTurnMid = new THREE.Vector3();
const _camHeadingScratch = { fx: 0, fz: -1 };

const Warehouse3DCanvasInner = forwardRef<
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

    const sceneCtrlRef = useRef<WarehouseSceneController | null>(null);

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

      let navSystem: WarehouseNavSystem | null = null;
      let lastNavLayoutSig = "";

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
      let activeFloorStepIntervals: FloorStepInterval[] = [];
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

      let lastOccludedSig = "";
      let occlusionCooldownMs = 0;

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

      const evalSample = (
        t: number,
        route: WayfindingRoute,
        turnZoomOverride?: number,
        camHeadingOverride?: { fx: number; fz: number } | null,
      ) =>
        evaluateNavSample({
          timelineT: t,
          route,
          activeFloorPts,
          activeFloorCumDist,
          activeFloorTotalM,
          activeFloorStepIntervals,
          outCamPos: _vecA,
          outCamLook: _vecB,
          turnZoomOverride,
          camHeadingOverride,
        });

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

        const sample = evalSample(targetTimelineT, route);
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
        const {
          isolatedTarget: iso,
          viewSettings: vs,
          cells: curCells,
          layout: curLayout,
        } = propsRef.current;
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
          proxyMetaList.find(
            (p) => `${p.cell.col_x}:${p.cell.row_y}` === iso.cellKey,
          );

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

      let isCanvasInView = true;
      function requestRender() {
        if (disposed) return;
        if (document.hidden || !isCanvasInView) {
          renderDirty = true;
          return;
        }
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

              const sample = evalSample(navTimelineT, activeRoute);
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

              computeTopBlueprintPose(
                camera,
                curLayout,
                activeFloorPts,
                _topCamPos,
                _topCamLook,
              );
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

              _blendCamPos
                .set(0, 0, 0)
                .addScaledVector(_diveP0, invU * invU)
                .addScaledVector(_diveP1, 2 * invU * u)
                .addScaledVector(_diveP2, u * u);
              _blendCamLook.lerpVectors(_diveLook0, _diveLook2, u);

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

              const sample = evalSample(diveTargetTimelineT, activeRoute);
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

              const targetDist = Math.min(1.0, navTimelineT) * activeFloorTotalM;
              const targetTurn =
                navTimelineT <= 1.0
                  ? computeFloorTurnIntensity(
                      activeFloorPts,
                      activeFloorCumDist,
                      activeFloorTotalM,
                      targetDist,
                    )
                  : 0;
              const turnLambda = targetTurn > smoothTurnZoom ? 3.2 : 2.1;
              smoothTurnZoom = THREE.MathUtils.damp(
                smoothTurnZoom,
                targetTurn,
                turnLambda,
                dt,
              );

              let camHeadingParam: { fx: number; fz: number } | null = null;
              if (navTimelineT <= 1.0 && activeFloorPts.length >= 2) {
                sampleFloorSpineAtDist(
                  activeFloorPts,
                  activeFloorCumDist,
                  activeFloorTotalM,
                  Math.max(0, targetDist - 0.65),
                  _navTurnBack,
                );
                sampleFloorSpineAtDist(
                  activeFloorPts,
                  activeFloorCumDist,
                  activeFloorTotalM,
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

              const sample = evalSample(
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
            setUserOrbitOverride(true);
            requestRender();
            return;
          }
          if (navSequenceStage === "dive-to-3p") {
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

        const cornerPos = editCornerKey
          ? rackCornerPosMap.get(editCornerKey)
          : undefined;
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
            beaconRing.position.set(
              match.worldCenter.x,
              0.055,
              match.worldCenter.z,
            );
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

        activeFloorStepIntervals = buildFloorStepIntervals(route);

        const initialStage: NavigateSequenceStage =
          propsRef.current.navCameraMode === "third-person"
            ? "third-person"
            : "top-walk";
        setStage(initialStage);
        mannequin.setOverheadHaloVisible(initialStage === "top-walk");
        if (propsRef.current.navPlaying) {
          beginCameraBlendFromCurrent(0.58);
        }

        const built = buildWayfindingRouteMeshes({
          routeGroup,
          route,
          cellSize: propsRef.current.layout.cell_size_m || 2.4,
        });
        activeFloorPts = built.activeFloorPts;
        activeFloorCumDist = built.activeFloorCumDist;
        activeFloorTotalM = built.activeFloorTotalM;
        activeRoutePath = built.activeRoutePath;
        routeChevrons = built.routeChevrons;
        climbTierRings = built.climbTierRings;

        if (activeFloorPts.length >= 2) {
          const p0 = activeFloorPts[0];
          const p1 = activeFloorPts[1];
          const initYaw = Math.atan2(p1.x - p0.x, p1.z - p0.z);
          mannequin.snapToPose(p0.x, 0.04, p0.z, initYaw);
          mannequin.root.visible = true;
        }

        if (!activeRoutePath) {
          requestRender();
          return;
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

        const {
          layout: activeLayout,
          cells: activeCells,
          binMetrics: metricsMap,
          tree: locTree,
          statusFilter: filterMode,
          isDark: darkMode,
          viewSettings: vs,
          isolatedTarget: iso,
          rackEditorCellKey: editKey,
        } = propsRef.current;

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

        const builtScene = buildWarehouseSceneMeshes({
          warehouseRoot,
          renderer,
          camera,
          isSoftwareGl,
          layout: activeLayout,
          cells: activeCells,
          binMetrics: metricsMap,
          tree: locTree,
          statusFilter: filterMode,
          darkMode,
          viewSettings: vs,
          isolatedTarget: iso,
          rackEditorCellKey: editKey ?? null,
        });

        clickableProxies = builtScene.clickableProxies;
        proxyMetaList = builtScene.proxyMetaList;
        cornerProxies = builtScene.cornerProxies;
        rackCornerPosMap = builtScene.rackCornerPosMap;
        lastOccludedSig = builtScene.lastOccludedSig;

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

        const sample = evalSample(navTimelineT, route);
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
          state: sample.arrived
            ? "arrive"
            : sample.mannequinState === "climb"
              ? "climb"
              : "idle",
          posX: sample.manX,
          posY: sample.manY,
          posZ: sample.manZ,
          targetYaw: sample.manYaw,
          speedMps: 0,
          inspectPitch: sample.inspectPitch,
        });

        if (navSequenceStage === "top-walk") {
          mannequin.setOverheadHaloVisible(true);
          computeTopBlueprintPose(
            camera,
            propsRef.current.layout,
            activeFloorPts,
            camGoalPos,
            camGoalTarget,
          );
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
            computeTopBlueprintPose(
              camera,
              propsRef.current.layout,
              activeFloorPts,
              camGoalPos,
              camGoalTarget,
            );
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
            const sample = evalSample(navTimelineT, route);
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
        const sample = evalSample(navTimelineT, route);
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

        return { colX, rowY };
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
            propsRef.current.onFocusSlot({
              cellKey: coordKey(meta.cell.col_x, meta.cell.row_y),
              level: meta.level,
              locationId: meta.locationId,
              locationCode: meta.locationCode,
              locationName: meta.locationName,
            });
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

      const handleVisibilityResume = () => {
        if (!disposed && !document.hidden && isCanvasInView && renderDirty) {
          requestRender();
        }
      };
      document.addEventListener("visibilitychange", handleVisibilityResume);

      const intersectionObserver =
        typeof IntersectionObserver !== "undefined"
          ? new IntersectionObserver(
              (entries) => {
                const entry = entries[0];
                if (!entry) return;
                isCanvasInView = entry.isIntersecting;
                if (isCanvasInView && !document.hidden && renderDirty) {
                  requestRender();
                }
              },
              { threshold: 0.01 },
            )
          : null;
      intersectionObserver?.observe(container);

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        document.removeEventListener("visibilitychange", handleVisibilityResume);
        intersectionObserver?.disconnect();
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
      return <WarehouseWebglUnavailable isDark={isDark} />;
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

        {contextLost && <WarehouseContextLostOverlay />}

        {hoveredSlot && (
          <WarehouseHoverTooltip
            hoveredSlot={hoveredSlot}
            isDark={isDark}
            viewportWidth={mountRef.current?.clientWidth || 800}
          />
        )}
      </div>
    );
  },
);

Warehouse3DCanvasInner.displayName = "Warehouse3DCanvas";

export const Warehouse3DCanvas = memo(Warehouse3DCanvasInner);
