import * as THREE from "three";
import { shelfCenterY } from "@/features/inventory/components/warehouse/spatialRouting";
import type { WarehouseLayoutData, WayfindingRoute } from "@/features/inventory/components/warehouse/types";
import {
  BAY_HEIGHT_M,
  RACK_BASE_CLEARANCE_M,
  smootherstep01,
} from "@/features/inventory/components/warehouse/warehouse3DSceneHelpers";
import type { FloorStepInterval, NavSampleResult } from "./types";

const _navWalkCam = new THREE.Vector3();
const _navWalkLook = new THREE.Vector3();
const _navClimbCam = new THREE.Vector3();
const _navClimbLook = new THREE.Vector3();
const _navPosePos = new THREE.Vector3();
const _navSteerFwd = new THREE.Vector3();
const _navLookAhead = new THREE.Vector3();
const _navTurnBack = new THREE.Vector3();
const _navTurnNow = new THREE.Vector3();
const _navTurnMid = new THREE.Vector3();
const _navTurnFar = new THREE.Vector3();

export function sampleFloorSpineAtDist(
  activeFloorPts: THREE.Vector3[],
  activeFloorCumDist: number[],
  activeFloorTotalM: number,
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

export function resolveActiveStepIndex(
  activeFloorStepIntervals: FloorStepInterval[],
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
      ? activeFloorStepIntervals[activeFloorStepIntervals.length - 1].stepIndex
      : 0;
  }

  if (activeLevel != null) {
    const climbIdx = steps.findIndex(
      (s) =>
        (s.kind === "climb" || s.kind === "arrive") && s.level === activeLevel,
    );
    if (climbIdx >= 0) return climbIdx;
  }
  const fallbackClimb = steps.findIndex((s) => s.kind === "climb");
  return fallbackClimb >= 0 ? fallbackClimb : steps.length - 1;
}

export function computeFloorTurnIntensity(
  activeFloorPts: THREE.Vector3[],
  activeFloorCumDist: number[],
  activeFloorTotalM: number,
  distM: number,
): number {
  if (activeFloorPts.length < 3 || activeFloorTotalM <= 0.4) return 0;
  sampleFloorSpineAtDist(
    activeFloorPts,
    activeFloorCumDist,
    activeFloorTotalM,
    Math.max(0, distM - 1.15),
    _navTurnBack,
  );
  sampleFloorSpineAtDist(
    activeFloorPts,
    activeFloorCumDist,
    activeFloorTotalM,
    distM,
    _navTurnNow,
  );
  sampleFloorSpineAtDist(
    activeFloorPts,
    activeFloorCumDist,
    activeFloorTotalM,
    Math.min(activeFloorTotalM, distM + 1.05),
    _navTurnMid,
  );
  sampleFloorSpineAtDist(
    activeFloorPts,
    activeFloorCumDist,
    activeFloorTotalM,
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

export function evaluateNavSample(params: {
  timelineT: number;
  route: WayfindingRoute;
  activeFloorPts: THREE.Vector3[];
  activeFloorCumDist: number[];
  activeFloorTotalM: number;
  activeFloorStepIntervals: FloorStepInterval[];
  outCamPos: THREE.Vector3;
  outCamLook: THREE.Vector3;
  turnZoomOverride?: number;
  camHeadingOverride?: { fx: number; fz: number } | null;
}): NavSampleResult {
  const {
    timelineT,
    route,
    activeFloorPts,
    activeFloorCumDist,
    activeFloorTotalM,
    activeFloorStepIntervals,
    outCamPos,
    outCamLook,
    turnZoomOverride,
    camHeadingOverride,
  } = params;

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

  const wps = route.waypoints;
  let firstClimbWpIdx = wps.findIndex((w) => w.phase === "climb");
  if (firstClimbWpIdx < 0) firstClimbWpIdx = wps.length;
  const floorWpCount = Math.max(1, firstClimbWpIdx);

  if (clampedT <= 1.0 && activeFloorPts.length >= 2) {
    const dist = clampedT * activeFloorTotalM;
    sampleFloorSpineAtDist(
      activeFloorPts,
      activeFloorCumDist,
      activeFloorTotalM,
      dist,
      _navPosePos,
    );
    sampleFloorSpineAtDist(
      activeFloorPts,
      activeFloorCumDist,
      activeFloorTotalM,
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

    let camFx = fx;
    let camFz = fz;
    if (camHeadingOverride) {
      camFx = camHeadingOverride.fx;
      camFz = camHeadingOverride.fz;
    } else {
      sampleFloorSpineAtDist(
        activeFloorPts,
        activeFloorCumDist,
        activeFloorTotalM,
        Math.max(0, dist - 0.65),
        _navTurnBack,
      );
      sampleFloorSpineAtDist(
        activeFloorPts,
        activeFloorCumDist,
        activeFloorTotalM,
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

    const rawTurn = computeFloorTurnIntensity(
      activeFloorPts,
      activeFloorCumDist,
      activeFloorTotalM,
      dist,
    );
    const approachStart = Math.max(0, activeFloorTotalM - 1.6);
    const approachT = isRackTarget
      ? THREE.MathUtils.smoothstep(dist, approachStart, activeFloorTotalM)
      : 0;

    const effectiveTurn =
      (turnZoomOverride !== undefined ? turnZoomOverride : rawTurn) *
      (1 - approachT);
    const uTurn = smootherstep01(effectiveTurn);

    const followBackM = THREE.MathUtils.lerp(3.7, 6.1, uTurn);
    const camHeightM = THREE.MathUtils.lerp(2.2, 4.25, uTurn);
    const shoulderRightM = THREE.MathUtils.lerp(0.62, 0.24, uTurn);
    const lookAheadDistM = THREE.MathUtils.lerp(2.05, 0.72, uTurn);
    const lookY = THREE.MathUtils.lerp(1.15, 1.02, uTurn);

    sampleFloorSpineAtDist(
      activeFloorPts,
      activeFloorCumDist,
      activeFloorTotalM,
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

    if (isRackTarget) {
      _navClimbCam.set(
        rx + aisleOutX * 3.72 + aisleLatX * 1.15,
        2.08,
        rz + aisleOutZ * 3.72 + aisleLatZ * 1.15,
      );
      _navClimbLook.set(rx, shelfCenterY(1), rz);
      outCamPos.lerpVectors(_navWalkCam, _navClimbCam, approachT);
      outCamLook.lerpVectors(_navWalkLook, _navClimbLook, approachT);
    } else {
      outCamPos.copy(_navWalkCam);
      outCamLook.copy(_navWalkLook);
    }

    const arrivedFloorOnly = extraLevels === 0 && clampedT >= 0.998;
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
      activeFloorStepIntervals,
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

  const climbDelta = Math.max(0, clampedT - 1.0);
  const exactLevel = 1 + climbDelta;
  const floorLevel = Math.min(
    route.targetLevel || 1,
    Math.max(1, Math.round(exactLevel)),
  );
  const exactShelfY =
    RACK_BASE_CLEARANCE_M + (exactLevel - 0.5) * BAY_HEIGHT_M;
  const footY = Math.max(0.04, exactShelfY - 0.94);

  outCamPos.set(
    rx + aisleOutX * 3.78 + aisleLatX * 1.22,
    Math.max(2.08, footY + 2.04),
    rz + aisleOutZ * 3.78 + aisleLatZ * 1.22,
  );
  outCamLook.set(rx, exactShelfY, rz);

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
    activeFloorStepIntervals,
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

export function computeTopBlueprintPose(
  camera: THREE.PerspectiveCamera,
  activeLayout: WarehouseLayoutData,
  activeFloorPts: THREE.Vector3[],
  outPos: THREE.Vector3,
  outLook: THREE.Vector3,
) {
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

export function buildFloorStepIntervals(route: WayfindingRoute): FloorStepInterval[] {
  const intervals: FloorStepInterval[] = [];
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
  const hasClimbAfter = Boolean(route.targetLevel && route.targetLevel > 1);
  const floorEndT = hasClimbAfter ? 0.94 : 0.996;
  const startHoldT = floorSteps[0]?.kind === "start" ? 0.045 : 0;
  if (startHoldT > 0 && floorSteps[0]) {
    intervals.push({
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
      intervals.push({
        stepIndex: fs.index,
        minT: cursorT,
        maxT: straightEnd,
      });
      intervals.push({
        stepIndex: nextStep.index,
        minT: straightEnd,
        maxT: cursorT + segSpan,
      });
    } else {
      intervals.push({
        stepIndex: fs.index,
        minT: cursorT,
        maxT: cursorT + segSpan,
      });
    }
    cursorT += segSpan;
  }
  return intervals;
}
