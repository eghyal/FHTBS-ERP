import * as THREE from "three";
import { shelfCenterY } from "@/features/inventory/components/warehouse/spatialRouting";
import type { WayfindingRoute } from "@/features/inventory/components/warehouse/types";

export interface BuiltRouteVisuals {
  activeRoutePath: THREE.CurvePath<THREE.Vector3> | null;
  activeFloorPts: THREE.Vector3[];
  activeFloorCumDist: number[];
  activeFloorTotalM: number;
  routeChevrons: THREE.Mesh[];
  climbTierRings: Map<number, THREE.Mesh>;
}

export function buildWayfindingRouteMeshes(params: {
  routeGroup: THREE.Group;
  route: WayfindingRoute;
  cellSize: number;
}): BuiltRouteVisuals {
  const { routeGroup, route, cellSize } = params;
  const routeChevrons: THREE.Mesh[] = [];
  const climbTierRings = new Map<number, THREE.Mesh>();

  const spineSource =
    route.floorSpinePoints && route.floorSpinePoints.length >= 2
      ? route.floorSpinePoints
      : route.worldPoints;
  const activeFloorPts = spineSource.map(
    ([x, , z]) => new THREE.Vector3(x, 0.04, z),
  );
  const activeFloorCumDist: number[] = [0];
  let cumM = 0;
  for (let i = 1; i < activeFloorPts.length; i++) {
    cumM += Math.hypot(
      activeFloorPts[i].x - activeFloorPts[i - 1].x,
      activeFloorPts[i].z - activeFloorPts[i - 1].z,
    );
    activeFloorCumDist.push(cumM);
  }
  const activeFloorTotalM = Math.max(0.2, cumM);

  const pts = route.worldPoints.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curvePath = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 0; i < pts.length - 1; i++) {
    if (pts[i].distanceToSquared(pts[i + 1]) > 0.0004) {
      curvePath.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
    }
  }
  if (curvePath.curves.length === 0) {
    return {
      activeRoutePath: null,
      activeFloorPts,
      activeFloorCumDist,
      activeFloorTotalM,
      routeChevrons,
      climbTierRings,
    };
  }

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

  if (route.targetLevel && route.targetLevel >= 1) {
    const [rx, rz] = route.rackCenterXZ;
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

  return {
    activeRoutePath: curvePath,
    activeFloorPts,
    activeFloorCumDist,
    activeFloorTotalM,
    routeChevrons,
    climbTierRings,
  };
}
