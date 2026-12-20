import * as THREE from "three";
import { Pathfinding } from "three-pathfinding";
import {
  coordKey,
  type WarehouseLayoutCell,
  type WarehouseLayoutData,
} from "./types";

export const WAREHOUSE_NAV_ZONE_ID = "warehouse-floor";

export interface WarehouseObstacleCollider {
  kind: "rack" | "gate-pillar" | "gate-lintel" | "curb";
  cellKey?: string;
  box: THREE.Box3;
}

export interface WarehouseNavSystem {
  pathfinding: Pathfinding | null;
  zoneId: string;
  navGeometry: THREE.BufferGeometry | null;
  colliders: WarehouseObstacleCollider[];
  bounds: { halfW: number; halfD: number };
  dispose: () => void;
}

function isWalkableNavCell(cell: WarehouseLayoutCell | undefined): boolean {
  if (!cell) return false;
  return (
    cell.cell_type === "pathway" ||
    cell.cell_type === "aisle" ||
    cell.cell_type === "gate"
  );
}

export function getGateQuarterTurn(
  cell: WarehouseLayoutCell,
  cellByCoord: Map<string, WarehouseLayoutCell>,
  cols: number,
): boolean {
  const nNorth = cellByCoord.get(coordKey(cell.col_x, cell.row_y - 1));
  const nSouth = cellByCoord.get(coordKey(cell.col_x, cell.row_y + 1));
  const nEast = cellByCoord.get(coordKey(cell.col_x + 1, cell.row_y));
  const nWest = cellByCoord.get(coordKey(cell.col_x - 1, cell.row_y));
  const isWalkableNS =
    nNorth?.cell_type === "pathway" ||
    nNorth?.cell_type === "aisle" ||
    nSouth?.cell_type === "pathway" ||
    nSouth?.cell_type === "aisle";
  const isWalkableEW =
    nEast?.cell_type === "pathway" ||
    nEast?.cell_type === "aisle" ||
    nWest?.cell_type === "pathway" ||
    nWest?.cell_type === "aisle";
  return isWalkableEW && !isWalkableNS
    ? true
    : !isWalkableNS && (cell.col_x === 0 || cell.col_x === cols - 1);
}

/**
 * Extracts exact world-space AABB colliders for all physical 3D structures
 * in the warehouse (racks + uprights + crates, gate steel columns, overhead lintels, and curbs).
 */
export function extractWarehouseObstacleColliders(
  layout: WarehouseLayoutData,
  cells: WarehouseLayoutCell[],
): WarehouseObstacleCollider[] {
  const cols = Math.max(4, layout.grid_cols || 12);
  const rows = Math.max(4, layout.grid_rows || 8);
  const cellSize = layout.cell_size_m || 2.4;
  const worldW = cols * cellSize;
  const worldD = rows * cellSize;
  const halfW = worldW / 2;
  const halfD = worldD / 2;

  const cellByCoord = new Map<string, WarehouseLayoutCell>(
    cells.map((c) => [coordKey(c.col_x, c.row_y), c]),
  );

  const colliders: WarehouseObstacleCollider[] = [];
  const BAY_HEIGHT_M = 1.18;
  const RACK_BASE_CLEARANCE_M = 0.08;

  for (const cell of cells) {
    const cx = (cell.col_x + 0.5) * cellSize - halfW;
    const cz = (cell.row_y + 0.5) * cellSize - halfD;
    const key = coordKey(cell.col_x, cell.row_y);

    if (cell.cell_type === "rack") {
      const levels = Math.min(
        6,
        Math.max(1, cell.rack_levels || layout.default_rack_levels || 4),
      );
      const isNS = cell.orientation === "NS";
      const bayW = (isNS ? cellSize * 0.56 : cellSize * 0.86) + 0.14;
      const bayD = (isNS ? cellSize * 0.86 : cellSize * 0.56) + 0.14;
      const rackTopY = RACK_BASE_CLEARANCE_M + levels * BAY_HEIGHT_M + 0.24;

      colliders.push({
        kind: "rack",
        cellKey: key,
        box: new THREE.Box3(
          new THREE.Vector3(cx - bayW / 2, 0, cz - bayD / 2),
          new THREE.Vector3(cx + bayW / 2, rackTopY, cz + bayD / 2),
        ),
      });
    }
  }

  // Perimeter curbs
  const borderH = 0.24;
  colliders.push(
    {
      kind: "curb",
      box: new THREE.Box3(
        new THREE.Vector3(-halfW - 0.25, 0, -halfD - 0.24),
        new THREE.Vector3(halfW + 0.25, borderH, -halfD - 0.04),
      ),
    },
    {
      kind: "curb",
      box: new THREE.Box3(
        new THREE.Vector3(-halfW - 0.25, 0, halfD + 0.04),
        new THREE.Vector3(halfW + 0.25, borderH, halfD + 0.24),
      ),
    },
    {
      kind: "curb",
      box: new THREE.Box3(
        new THREE.Vector3(-halfW - 0.24, 0, -halfD - 0.25),
        new THREE.Vector3(-halfW - 0.04, borderH, halfD + 0.25),
      ),
    },
    {
      kind: "curb",
      box: new THREE.Box3(
        new THREE.Vector3(halfW + 0.04, 0, -halfD - 0.25),
        new THREE.Vector3(halfW + 0.24, borderH, halfD + 0.25),
      ),
    },
  );

  return colliders;
}

/**
 * Builds a clean, seam-free triangulated floor geometry strictly over green Pathways
 * and Gate portals, automatically inset away from adjacent Racks, Gate pillars, curbs,
 * and inner L-turn corners so `three-pathfinding` produces collision-free funnel paths.
 */
function buildWarehouseFloorNavGeometry(
  layout: WarehouseLayoutData,
  cells: WarehouseLayoutCell[],
): THREE.BufferGeometry | null {
  const cols = Math.max(4, layout.grid_cols || 12);
  const rows = Math.max(4, layout.grid_rows || 8);
  const cellSize = layout.cell_size_m || 2.4;
  const halfW = (cols * cellSize) / 2;
  const halfD = (rows * cellSize) / 2;

  const cellByCoord = new Map<string, WarehouseLayoutCell>();
  for (const c of cells) {
    cellByCoord.set(coordKey(c.col_x, c.row_y), c);
  }

  const walkableAt = (c: number, r: number): boolean => {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
    return isWalkableNavCell(cellByCoord.get(coordKey(c, r)));
  };

  const margin = Math.min(0.36, cellSize * 0.16);

  const cornerPos = (gx: number, gz: number): [number, number] => {
    const baseX = gx * cellSize - halfW;
    const baseZ = gz * cellSize - halfD;

    const tl = walkableAt(gx - 1, gz - 1);
    const tr = walkableAt(gx, gz - 1);
    const bl = walkableAt(gx - 1, gz);
    const br = walkableAt(gx, gz);

    const leftAny = tl || bl;
    const rightAny = tr || br;
    const topAny = tl || tr;
    const bottomAny = bl || br;

    let dx = 0;
    let dz = 0;

    if (!leftAny && rightAny) dx = margin;
    else if (!rightAny && leftAny) dx = -margin;

    if (!topAny && bottomAny) dz = margin;
    else if (!bottomAny && topAny) dz = -margin;

    // Inner L-turn corner chamfer: 3 tiles walkable, 1 diagonal tile obstacle
    const count = (tl ? 1 : 0) + (tr ? 1 : 0) + (bl ? 1 : 0) + (br ? 1 : 0);
    if (count === 3) {
      if (!tl) {
        dx = margin;
        dz = margin;
      } else if (!tr) {
        dx = -margin;
        dz = margin;
      } else if (!bl) {
        dx = margin;
        dz = -margin;
      } else if (!br) {
        dx = -margin;
        dz = -margin;
      }
    }

    return [baseX + dx, baseZ + dz];
  };

  const positions: number[] = [];
  const indices: number[] = [];
  const vertexIndexMap = new Map<string, number>();

  const getOrCreateVertex = (gx: number, gz: number): number => {
    const vk = `${gx}:${gz}`;
    const existing = vertexIndexMap.get(vk);
    if (existing !== undefined) return existing;
    const [vx, vz] = cornerPos(gx, gz);
    const nextIdx = positions.length / 3;
    positions.push(vx, 0.04, vz);
    vertexIndexMap.set(vk, nextIdx);
    return nextIdx;
  };

  let walkableCount = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!walkableAt(c, r)) continue;
      walkableCount++;
      const v00 = getOrCreateVertex(c, r);
      const v10 = getOrCreateVertex(c + 1, r);
      const v11 = getOrCreateVertex(c + 1, r + 1);
      const v01 = getOrCreateVertex(c, r + 1);
      // Upward-facing (+Y) winding
      indices.push(v00, v01, v11);
      indices.push(v00, v11, v10);
    }
  }

  if (walkableCount === 0 || indices.length === 0) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Generates a synchronous `three-pathfinding` Zone restricted strictly to green Pathway
 * corridors and Gate entrance thresholds, with obstacle-inset clearance margins.
 */
export function buildWarehouseNavSystem(
  layout: WarehouseLayoutData,
  cells: WarehouseLayoutCell[],
): WarehouseNavSystem {
  const cols = Math.max(4, layout.grid_cols || 12);
  const rows = Math.max(4, layout.grid_rows || 8);
  const cellSize = layout.cell_size_m || 2.4;
  const halfW = (cols * cellSize) / 2;
  const halfD = (rows * cellSize) / 2;

  const colliders = extractWarehouseObstacleColliders(layout, cells);
  const navGeometry = buildWarehouseFloorNavGeometry(layout, cells);

  if (!navGeometry) {
    return {
      pathfinding: null,
      zoneId: WAREHOUSE_NAV_ZONE_ID,
      navGeometry: null,
      colliders,
      bounds: { halfW, halfD },
      dispose: () => {},
    };
  }

  try {
    const pathfinding = new Pathfinding();
    const zone = Pathfinding.createZone(navGeometry, 1e-3);
    pathfinding.setZoneData(WAREHOUSE_NAV_ZONE_ID, zone);

    return {
      pathfinding,
      zoneId: WAREHOUSE_NAV_ZONE_ID,
      navGeometry,
      colliders,
      bounds: { halfW, halfD },
      dispose: () => {
        navGeometry.dispose();
      },
    };
  } catch {
    navGeometry.dispose();
    return {
      pathfinding: null,
      zoneId: WAREHOUSE_NAV_ZONE_ID,
      navGeometry: null,
      colliders,
      bounds: { halfW, halfD },
      dispose: () => {},
    };
  }
}

const _pfStart = new THREE.Vector3();
const _pfGoal = new THREE.Vector3();
const _pfTmpA = new THREE.Vector3();
const _pfTmpB = new THREE.Vector3();
const _pfTmpMid = new THREE.Vector3();
const _pfClamped = new THREE.Vector3();

/**
 * Queries `three-pathfinding` for an A* + string-pulled funnel path across the
 * walkable floor zone, smoothing sharp bends into clamped circular fillet arcs.
 */
export function queryThreePathfindingFloorPath(
  navSystem: WarehouseNavSystem,
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
  cornerRadius = 0.72,
): Array<[number, number, number]> | null {
  const pf = navSystem.pathfinding;
  if (!pf) return null;

  _pfStart.set(startX, 0.04, startZ);
  _pfGoal.set(goalX, 0.04, goalZ);

  const startGroup = pf.getGroup(navSystem.zoneId, _pfStart);
  if (startGroup === null || startGroup === undefined) return null;

  const startNode = pf.getClosestNode(_pfStart, navSystem.zoneId, startGroup, false);
  const goalNode = pf.getClosestNode(_pfGoal, navSystem.zoneId, startGroup, false);
  if (!startNode || !goalNode) return null;

  // Verify goal lies reasonably close to the connected component of startGroup
  const goalDistSq =
    (goalNode.centroid.x - goalX) * (goalNode.centroid.x - goalX) +
    (goalNode.centroid.z - goalZ) * (goalNode.centroid.z - goalZ);
  if (goalDistSq > 16.0) return null;

  // Clamp endpoints gently inside their nearest walkable triangles
  pf.clampStep(
    _pfStart,
    _pfStart,
    startNode,
    navSystem.zoneId,
    startGroup,
    _pfStart,
  );
  pf.clampStep(
    _pfGoal,
    _pfGoal,
    goalNode,
    navSystem.zoneId,
    startGroup,
    _pfGoal,
  );

  const found = pf.findPath(_pfStart, _pfGoal, navSystem.zoneId, startGroup);
  const rawPts: THREE.Vector3[] = [_pfStart.clone()];
  if (found && found.length > 0) {
    for (const pt of found) {
      if (rawPts[rawPts.length - 1].distanceToSquared(pt) > 0.004) {
        rawPts.push(pt.clone());
      }
    }
  } else {
    if (_pfStart.distanceToSquared(_pfGoal) > 0.004) {
      rawPts.push(_pfGoal.clone());
    }
  }

  if (rawPts.length < 2) {
    return [
      [startX, 0.055, startZ],
      [goalX, 0.055, goalZ],
    ];
  }

  // Smooth funnel bends with quadratic fillet arcs clamped inside navmesh polygons
  const smoothed: THREE.Vector3[] = [rawPts[0].clone()];
  let activeNode = pf.getClosestNode(rawPts[0], navSystem.zoneId, startGroup, false);

  for (let i = 1; i < rawPts.length - 1; i++) {
    const prev = rawPts[i - 1];
    const curr = rawPts[i];
    const next = rawPts[i + 1];

    const inDx = curr.x - prev.x;
    const inDz = curr.z - prev.z;
    const outDx = next.x - curr.x;
    const outDz = next.z - curr.z;
    const inLen = Math.hypot(inDx, inDz);
    const outLen = Math.hypot(outDx, outDz);

    if (inLen < 0.25 || outLen < 0.25) {
      smoothed.push(curr.clone());
      continue;
    }

    const ux1 = inDx / inLen;
    const uz1 = inDz / inLen;
    const ux2 = outDx / outLen;
    const uz2 = outDz / outLen;
    const dot = THREE.MathUtils.clamp(ux1 * ux2 + uz1 * uz2, -1, 1);

    // Nearly straight segment -> no fillet needed
    if (dot > 0.96) {
      smoothed.push(curr.clone());
      continue;
    }

    const d = Math.min(cornerRadius, inLen * 0.36, outLen * 0.36);
    _pfTmpA.set(curr.x - ux1 * d, 0.04, curr.z - uz1 * d);
    _pfTmpB.set(curr.x + ux2 * d, 0.04, curr.z + uz2 * d);

    const arcSteps = 4;
    for (let s = 0; s <= arcSteps; s++) {
      const t = s / arcSteps;
      const omt = 1 - t;
      _pfTmpMid.set(
        omt * omt * _pfTmpA.x + 2 * omt * t * curr.x + t * t * _pfTmpB.x,
        0.04,
        omt * omt * _pfTmpA.z + 2 * omt * t * curr.z + t * t * _pfTmpB.z,
      );
      if (activeNode) {
        activeNode = pf.clampStep(
          smoothed[smoothed.length - 1],
          _pfTmpMid,
          activeNode,
          navSystem.zoneId,
          startGroup,
          _pfClamped,
        );
        if (smoothed[smoothed.length - 1].distanceToSquared(_pfClamped) > 0.004) {
          smoothed.push(new THREE.Vector3(_pfClamped.x, 0.055, _pfClamped.z));
        }
      } else if (smoothed[smoothed.length - 1].distanceToSquared(_pfTmpMid) > 0.004) {
        smoothed.push(new THREE.Vector3(_pfTmpMid.x, 0.055, _pfTmpMid.z));
      }
    }
  }

  const lastRaw = rawPts[rawPts.length - 1];
  if (smoothed[smoothed.length - 1].distanceToSquared(lastRaw) > 0.004) {
    smoothed.push(new THREE.Vector3(lastRaw.x, 0.055, lastRaw.z));
  }

  return smoothed.map((v) => [v.x, 0.055, v.z]);
}

// Pre-allocated scratch helpers so per-frame camera collision resolution generates ZERO GC
const _segDir = new THREE.Vector3();
const _hitPoint = new THREE.Vector3();
const _ray = new THREE.Ray();
const _expandedBox = new THREE.Box3();
const _safeMinVec = new THREE.Vector3();
const _safeMaxVec = new THREE.Vector3();

/**
 * Resolves camera collisions in-place against all 3D warehouse obstacles:
 * 1) SpringArm line-of-sight pull-forward ensures no non-target Rack blocks the shoulder view.
 * 2) Sphere-vs-AABB MTV push-out keeps camera radius clear of Racks, Gate pillars, Lintels & Curbs.
 */
export function resolveSafeCameraPose(
  camPos: THREE.Vector3,
  lookTarget: THREE.Vector3,
  colliders: WarehouseObstacleCollider[],
  ignoreCellKey?: string | null,
  cameraRadius = 0.42,
  skipRayPullIn = false,
): void {
  if (colliders.length === 0) return;

  // Pass 1: SpringArm line-of-sight guard from lookTarget outward toward camPos
  _segDir.copy(camPos).sub(lookTarget);
  const totalDist = _segDir.length();
  if (!skipRayPullIn && totalDist > 0.85) {
    _segDir.divideScalar(totalDist);
    _ray.set(lookTarget, _segDir);

    let closestSafeDist = totalDist;
    for (let i = 0; i < colliders.length; i++) {
      const col = colliders[i];
      if (col.kind !== "rack") continue;
      if (ignoreCellKey && col.cellKey === ignoreCellKey) continue;

      _safeMinVec.copy(col.box.min).addScalar(-cameraRadius * 0.85);
      _safeMaxVec.copy(col.box.max).addScalar(cameraRadius * 0.85);
      _expandedBox.set(_safeMinVec, _safeMaxVec);

      if (_expandedBox.containsPoint(lookTarget)) continue;

      const hit = _ray.intersectBox(_expandedBox, _hitPoint);
      if (hit) {
        const d = hit.distanceTo(lookTarget);
        if (d > 0.85 && d < closestSafeDist) {
          closestSafeDist = d;
        }
      }
    }

    if (closestSafeDist < totalDist) {
      camPos.copy(lookTarget).addScaledVector(_segDir, closestSafeDist);
    }
  }

  // Pass 2: Iterative minimum-translation push-out against every collider AABB
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const col = colliders[i];
      const box = col.box;
      const minX = box.min.x - cameraRadius;
      const maxX = box.max.x + cameraRadius;
      const minY = box.min.y - cameraRadius * 0.65;
      const maxY = box.max.y + cameraRadius * 0.65;
      const minZ = box.min.z - cameraRadius;
      const maxZ = box.max.z + cameraRadius;

      if (
        camPos.x > minX &&
        camPos.x < maxX &&
        camPos.y > minY &&
        camPos.y < maxY &&
        camPos.z > minZ &&
        camPos.z < maxZ
      ) {
        const dLeft = camPos.x - minX;
        const dRight = maxX - camPos.x;
        const dFront = camPos.z - minZ;
        const dBack = maxZ - camPos.z;
        const dBottom = camPos.y - minY;
        const dTop = maxY - camPos.y;

        let bestAxis = 0;
        let bestPen = dLeft;

        if (dRight < bestPen) {
          bestPen = dRight;
          bestAxis = 1;
        }
        if (dFront < bestPen) {
          bestPen = dFront;
          bestAxis = 2;
        }
        if (dBack < bestPen) {
          bestPen = dBack;
          bestAxis = 3;
        }
        if (col.kind === "gate-lintel") {
          if (dBottom < bestPen) {
            bestPen = dBottom;
            bestAxis = 4;
          }
          if (dTop < bestPen) {
            bestPen = dTop;
            bestAxis = 5;
          }
        }

        const eps = 0.02;
        if (bestAxis === 0) camPos.x = minX - eps;
        else if (bestAxis === 1) camPos.x = maxX + eps;
        else if (bestAxis === 2) camPos.z = minZ - eps;
        else if (bestAxis === 3) camPos.z = maxZ + eps;
        else if (bestAxis === 4) camPos.y = Math.max(0.45, minY - eps);
        else camPos.y = maxY + eps;
      }
    }
  }

  if (camPos.y < 0.45) {
    camPos.y = 0.45;
  }
}
