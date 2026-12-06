import * as THREE from "three";
import {
  coordKey,
  type BinStatusMetric,
  type LocationTreeNode,
  type NavigationWaypoint,
  type RackUtilizationRow,
  type WarehouseLayoutCell,
  type WarehouseLayoutData,
  type WayfindingRoute,
  type WayfindingSourceType,
  type WayfindingStep,
} from "./types";
import {
  extractWarehouseObstacleColliders,
  resolveSafeCameraPose,
  type WarehouseNavSystem,
  type WarehouseObstacleCollider,
} from "./warehouseNavMesh";

export function rowIndexToLabel(rowY: number): string {
  return String.fromCharCode(65 + (Math.max(0, rowY) % 26));
}

export function cellToWorldXZ(
  colX: number,
  rowY: number,
  cols: number,
  rows: number,
  cellSize: number,
): [number, number] {
  const halfW = (cols * cellSize) / 2;
  const halfD = (rows * cellSize) / 2;
  return [(colX + 0.5) * cellSize - halfW, (rowY + 0.5) * cellSize - halfD];
}

function indexTreeNodes(nodes: LocationTreeNode[]): Map<string, LocationTreeNode> {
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

export function computeRackUtilizationRows(
  layout: WarehouseLayoutData,
  cells: WarehouseLayoutCell[],
  binMetrics: Record<string, BinStatusMetric>,
  tree: LocationTreeNode[],
): {
  rows: RackUtilizationRow[];
  totalBins: number;
  occupiedBins: number;
  quarantineBins: number;
  reservedBins: number;
  availableBins: number;
  emptyBins: number;
  overallPct: number;
} {
  const locMap = indexTreeNodes(tree);
  const rows: RackUtilizationRow[] = [];
  let totalBins = 0;
  let occupiedBins = 0;
  let quarantineBins = 0;
  let reservedBins = 0;
  let availableBins = 0;

  for (const cell of cells) {
    if (cell.cell_type !== "rack") continue;
    const levels = Math.min(6, Math.max(1, cell.rack_levels || layout.default_rack_levels || 4));
    const rackNode = cell.location_id ? locMap.get(cell.location_id) : undefined;
    const rackMetric = cell.location_id ? metricsLookup(binMetrics, cell.location_id) : undefined;
    const childBins = (rackNode?.children || [])
      .filter((ch) => ch.location_type === "bin")
      .sort((a, b) => a.code.localeCompare(b.code));

    let rackOccupied = 0;
    let rackQuarantine = 0;
    let rackReserved = 0;
    let rackQty = 0;

    for (let lv = 1; lv <= levels; lv++) {
      const matchedBin =
        childBins.find((b) => b.code.toUpperCase().endsWith(`-L${lv}`)) ||
        childBins[lv - 1];
      const m = matchedBin
        ? metricsLookup(binMetrics, matchedBin.id)
        : lv === 1
          ? rackMetric
          : undefined;
      const qty = m?.total_qty || 0;
      const itemCount = m?.item_count || 0;
      const occ = qty > 0 || itemCount > 0;
      totalBins++;
      if (occ) {
        occupiedBins++;
        rackOccupied++;
        rackQty += qty;
        if (m?.status === "Quarantine") {
          quarantineBins++;
          rackQuarantine++;
        } else if (m?.status === "Reserved") {
          reservedBins++;
          rackReserved++;
        } else {
          availableBins++;
        }
      }
    }

    const utilizationPct = levels > 0 ? Math.round((rackOccupied / levels) * 100) : 0;
    rows.push({
      cellKey: coordKey(cell.col_x, cell.row_y),
      label: cell.label || `R-${rowIndexToLabel(cell.row_y)}${String(cell.col_x + 1).padStart(2, "0")}`,
      locationId: cell.location_id,
      levels,
      occupiedLevels: rackOccupied,
      quarantineLevels: rackQuarantine,
      reservedLevels: rackReserved,
      totalQty: rackQty,
      utilizationPct,
      cell,
    });
  }

  rows.sort((a, b) => b.utilizationPct - a.utilizationPct || a.label.localeCompare(b.label));
  const emptyBins = Math.max(0, totalBins - occupiedBins);
  const overallPct = totalBins > 0 ? Math.round((occupiedBins / totalBins) * 100) : 0;

  return {
    rows,
    totalBins,
    occupiedBins,
    quarantineBins,
    reservedBins,
    availableBins,
    emptyBins,
    overallPct,
  };
}

function metricsLookup(
  binMetrics: Record<string, BinStatusMetric>,
  id: string,
): BinStatusMetric | undefined {
  return binMetrics[id];
}

export function computeOccludingCellKeys(
  cells: WarehouseLayoutCell[],
  cols: number,
  rows: number,
  cellSize: number,
  cameraWorldPos: { x: number; y: number; z: number },
  targetWorldPos: { x: number; y: number; z: number },
  targetCellKey: string,
): Set<string> {
  const occluded = new Set<string>();

  // If camera is steeply overhead (top-down inspection), racks don't occlude side view
  const dx = targetWorldPos.x - cameraWorldPos.x;
  const dz = targetWorldPos.z - cameraWorldPos.z;
  const dy = cameraWorldPos.y - targetWorldPos.y;
  const horizDist = Math.hypot(dx, dz);
  if (horizDist < 0.5 || dy > horizDist * 1.45) {
    return occluded;
  }

  const segLenSq = dx * dx + dz * dz;
  const halfCell = cellSize * 0.48;

  for (const cell of cells) {
    if (cell.cell_type !== "rack") continue;
    const key = coordKey(cell.col_x, cell.row_y);
    if (key === targetCellKey) continue;

    const [cx, cz] = cellToWorldXZ(cell.col_x, cell.row_y, cols, rows, cellSize);
    const t = ((cx - cameraWorldPos.x) * dx + (cz - cameraWorldPos.z) * dz) / segLenSq;
    // Must lie strictly between camera and target rack
    if (t <= 0.04 || t >= 0.94) continue;

    const projX = cameraWorldPos.x + t * dx;
    const projZ = cameraWorldPos.z + t * dz;
    const perpDist = Math.hypot(cx - projX, cz - projZ);
    // Corridor half-width (~0.85 * cellSize) catches foreground blocking rack rows
    if (perpDist <= halfCell * 1.65) {
      occluded.add(key);
    }
  }

  return occluded;
}

const CARDINAL_DIRS: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const RACK_BASE_CLEARANCE_M = 0.08;
const BAY_HEIGHT_M = 1.18;

export function shelfCenterY(level: number): number {
  return RACK_BASE_CLEARANCE_M + (Math.max(1, level) - 0.5) * BAY_HEIGHT_M;
}

const _navCamTmp = new THREE.Vector3();
const _navLookTmp = new THREE.Vector3();

function isStrictWalkableCell(cell: WarehouseLayoutCell | undefined): boolean {
  if (!cell) return false;
  return (
    cell.cell_type === "pathway" ||
    cell.cell_type === "aisle" ||
    cell.cell_type === "gate"
  );
}

type OrthoDirIndex = -1 | 0 | 1 | 2 | 3;

const OPPOSITE_CARDINAL_DIR: readonly [number, number, number, number] = [
  1, 0, 3, 2,
];

function getRackOpenFaceDirs(
  cell: WarehouseLayoutCell,
): Array<[number, number]> {
  // EW racks stretch along X and open to North/South; NS racks stretch along Z and open to East/West
  return cell.orientation === "NS"
    ? [
        [1, 0],
        [-1, 0],
      ]
    : [
        [0, -1],
        [0, 1],
      ];
}

function getRackSideDirs(
  cell: WarehouseLayoutCell,
): Array<[number, number]> {
  return cell.orientation === "NS"
    ? [
        [0, -1],
        [0, 1],
      ]
    : [
        [1, 0],
        [-1, 0],
      ];
}

export function computeAisleWayfindingRoute(params: {
  layout: WarehouseLayoutData;
  cells: WarehouseLayoutCell[];
  sourceType: WayfindingSourceType;
  preferredSourceCellKey?: string | "auto";
  targetCell: WarehouseLayoutCell;
  targetCode: string;
  targetLevel: number | null;
  navSystem?: WarehouseNavSystem | null;
  obstacleColliders?: WarehouseObstacleCollider[];
}): WayfindingRoute | null {
  const {
    layout,
    cells,
    sourceType,
    preferredSourceCellKey,
    targetCell,
    targetCode,
    targetLevel,
    navSystem,
    obstacleColliders,
  } = params;
  const cols = Math.max(4, layout.grid_cols || 12);
  const rows = Math.max(4, layout.grid_rows || 8);
  const cellSize = layout.cell_size_m || 2.4;

  const cellMap = new Map<string, WarehouseLayoutCell>();
  const allMatchingSources: WarehouseLayoutCell[] = [];
  for (const c of cells) {
    cellMap.set(coordKey(c.col_x, c.row_y), c);
    if (
      c.cell_type === sourceType ||
      (sourceType === "serviceable" && c.cell_type === "staging")
    ) {
      allMatchingSources.push(c);
    }
  }

  if (allMatchingSources.length === 0) return null;

  let sourceCells = allMatchingSources;
  if (preferredSourceCellKey && preferredSourceCellKey !== "auto") {
    const pinned = allMatchingSources.filter(
      (c) => coordKey(c.col_x, c.row_y) === preferredSourceCellKey,
    );
    if (pinned.length > 0) {
      sourceCells = pinned;
    }
  }

  const sourceKeySet = new Set(
    sourceCells.map((sc) => coordKey(sc.col_x, sc.row_y)),
  );
  const targetKey = coordKey(targetCell.col_x, targetCell.row_y);

  // Strict green Pathways only: prioritize perpendicular open-face cells for racks,
  // falling back to rack side cells only if open faces are unreachable.
  const preferredGoalKeys = new Set<string>();
  const fallbackGoalKeys = new Set<string>();
  const goalZoneNeighbor = new Map<string, { col_x: number; row_y: number }>();

  if (isStrictWalkableCell(targetCell)) {
    preferredGoalKeys.add(targetKey);
  } else if (targetCell.cell_type === "rack") {
    for (const [dc, dr] of getRackOpenFaceDirs(targetCell)) {
      const nc = targetCell.col_x + dc;
      const nr = targetCell.row_y + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const nk = coordKey(nc, nr);
      if (isStrictWalkableCell(cellMap.get(nk))) {
        preferredGoalKeys.add(nk);
        goalZoneNeighbor.set(nk, {
          col_x: targetCell.col_x,
          row_y: targetCell.row_y,
        });
      }
    }
    for (const [dc, dr] of getRackSideDirs(targetCell)) {
      const nc = targetCell.col_x + dc;
      const nr = targetCell.row_y + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const nk = coordKey(nc, nr);
      if (isStrictWalkableCell(cellMap.get(nk))) {
        fallbackGoalKeys.add(nk);
        goalZoneNeighbor.set(nk, {
          col_x: targetCell.col_x,
          row_y: targetCell.row_y,
        });
      }
    }
  } else {
    // Non-pathway zone (e.g. Incoming/Serviceable/Custom): collect green Pathway cells
    // bordering this contiguous zone cluster so transit stays strictly orthogonal inside Pathways
    const zoneVisited = new Set<string>([targetKey]);
    const zoneQueue: Array<{ col_x: number; row_y: number }> = [
      { col_x: targetCell.col_x, row_y: targetCell.row_y },
    ];
    while (zoneQueue.length > 0) {
      const cur = zoneQueue.shift()!;
      for (const [dc, dr] of CARDINAL_DIRS) {
        const nc = cur.col_x + dc;
        const nr = cur.row_y + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        const nk = coordKey(nc, nr);
        const nCell = cellMap.get(nk);
        if (isStrictWalkableCell(nCell)) {
          preferredGoalKeys.add(nk);
          if (!goalZoneNeighbor.has(nk)) {
            goalZoneNeighbor.set(nk, { col_x: cur.col_x, row_y: cur.row_y });
          }
        } else if (
          nCell &&
          nCell.cell_type === targetCell.cell_type &&
          !zoneVisited.has(nk)
        ) {
          zoneVisited.add(nk);
          zoneQueue.push({ col_x: nc, row_y: nr });
        }
      }
    }
  }

  if (preferredGoalKeys.size === 0 && fallbackGoalKeys.size === 0) {
    return null;
  }

  const traversalCost = (c: number, r: number): number => {
    const key = coordKey(c, r);
    const cell = cellMap.get(key);
    if (!cell) return Infinity;
    if (cell.cell_type === "pathway" || cell.cell_type === "aisle") return 1.0;
    if (cell.cell_type === "gate") return 1.05;
    if (
      sourceType !== "gate" &&
      (cell.cell_type === sourceType ||
        (sourceType === "serviceable" && cell.cell_type === "staging")) &&
      sourceKeySet.has(key)
    ) {
      return 1.25;
    }
    return Infinity;
  };

  // Gently penalize hugging rack edges or tight corners so multi-tile corridors center cleanly
  const clearanceCost = (c: number, r: number): number => {
    let penalty = 0;
    for (const [dc, dr] of CARDINAL_DIRS) {
      const nc = c + dc;
      const nr = r + dr;
      if (
        nc < 0 ||
        nc >= cols ||
        nr < 0 ||
        nr >= rows ||
        !isStrictWalkableCell(cellMap.get(coordKey(nc, nr)))
      ) {
        penalty += 0.09;
      }
    }
    for (const dc of [-1, 1]) {
      for (const dr of [-1, 1]) {
        const nc = c + dc;
        const nr = r + dr;
        if (
          nc < 0 ||
          nc >= cols ||
          nr < 0 ||
          nr >= rows ||
          !isStrictWalkableCell(cellMap.get(coordKey(nc, nr)))
        ) {
          penalty += 0.025;
        }
      }
    }
    return penalty;
  };

  // Directional-state A* (`col:row:dirIdx`) minimizes 90° turns and prevents zig-zags
  const DONE_STATE = "__DONE__";
  const makeStateKey = (c: number, r: number, dirIdx: OrthoDirIndex) =>
    `${c}:${r}:${dirIdx}`;

  const gScore = new Map<string, number>();
  const fScore = new Map<string, number>();
  const cameFrom = new Map<string, string>();
  const originSource = new Map<string, WarehouseLayoutCell>();
  const openSet = new Set<string>();

  const heuristic = (c: number, r: number) =>
    Math.abs(c - targetCell.col_x) + Math.abs(r - targetCell.row_y);

  for (const sc of sourceCells) {
    const startState = makeStateKey(sc.col_x, sc.row_y, -1);
    gScore.set(startState, 0);
    fScore.set(startState, heuristic(sc.col_x, sc.row_y));
    originSource.set(startState, sc);
    openSet.add(startState);
  }

  let solvedDone = false;

  while (openSet.size > 0) {
    let currentState: string | null = null;
    let lowestF = Infinity;
    for (const k of openSet) {
      const f = fScore.get(k) ?? Infinity;
      if (f < lowestF) {
        lowestF = f;
        currentState = k;
      }
    }
    if (!currentState) break;

    if (currentState === DONE_STATE) {
      solvedDone = true;
      break;
    }

    openSet.delete(currentState);
    const [ccStr, crStr, dirStr] = currentState.split(":");
    const cc = Number(ccStr);
    const cr = Number(crStr);
    const prevDir = Number(dirStr) as OrthoDirIndex;
    const currentG = gScore.get(currentState) ?? Infinity;
    const currentCellKey = coordKey(cc, cr);

    const isPreferredGoal = preferredGoalKeys.has(currentCellKey);
    const isFallbackGoal = fallbackGoalKeys.has(currentCellKey);
    if (isPreferredGoal || isFallbackGoal) {
      const goalPenalty = isPreferredGoal ? 0 : 500;
      const adjTarget = goalZoneNeighbor.get(currentCellKey);
      let entryTurnPenalty = 0;
      if (adjTarget && prevDir !== -1) {
        const [pDx, pDz] = CARDINAL_DIRS[prevDir];
        const toTargetDx = adjTarget.col_x - cc;
        const toTargetDz = adjTarget.row_y - cr;
        if (pDx !== toTargetDx || pDz !== toTargetDz) {
          entryTurnPenalty = 0.45;
        }
      }
      const baseGoalEdge =
        isPreferredGoal && currentCellKey === targetKey ? 0 : 1.0;
      const doneG = currentG + baseGoalEdge + goalPenalty + entryTurnPenalty;
      if (doneG < (gScore.get(DONE_STATE) ?? Infinity)) {
        cameFrom.set(DONE_STATE, currentState);
        originSource.set(DONE_STATE, originSource.get(currentState)!);
        gScore.set(DONE_STATE, doneG);
        fScore.set(DONE_STATE, doneG);
        openSet.add(DONE_STATE);
      }
    }

    for (let nextDir = 0; nextDir < 4; nextDir++) {
      if (prevDir !== -1 && nextDir === OPPOSITE_CARDINAL_DIR[prevDir]) {
        continue;
      }
      const [dc, dr] = CARDINAL_DIRS[nextDir];
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;

      const stepCost = traversalCost(nc, nr);
      if (!Number.isFinite(stepCost)) continue;

      const turnPenalty = prevDir !== -1 && prevDir !== nextDir ? 0.85 : 0;
      const tentativeG =
        currentG + stepCost + clearanceCost(nc, nr) + turnPenalty;
      const nextState = makeStateKey(nc, nr, nextDir as OrthoDirIndex);

      if (tentativeG < (gScore.get(nextState) ?? Infinity)) {
        cameFrom.set(nextState, currentState);
        originSource.set(nextState, originSource.get(currentState)!);
        gScore.set(nextState, tentativeG);
        fScore.set(nextState, tentativeG + heuristic(nc, nr));
        openSet.add(nextState);
      }
    }
  }

  if (!solvedDone) return null;

  const rawCoords: Array<{ col_x: number; row_y: number }> = [];
  let cursorState = cameFrom.get(DONE_STATE);
  while (cursorState) {
    const [cStr, rStr] = cursorState.split(":");
    rawCoords.push({ col_x: Number(cStr), row_y: Number(rStr) });
    cursorState = cameFrom.get(cursorState);
  }
  rawCoords.reverse();
  if (rawCoords.length === 0) return null;

  const startCoord = rawCoords[0];
  const lastCoord = rawCoords[rawCoords.length - 1];
  const reachedCellKey = coordKey(lastCoord.col_x, lastCoord.row_y);
  const startCell =
    originSource.get(DONE_STATE) ||
    cellMap.get(coordKey(startCoord.col_x, startCoord.row_y));
  const sourceCode =
    startCell?.label ||
    (sourceType === "gate"
      ? "GATE-A"
      : sourceType === "incoming"
        ? "INCOMING"
        : sourceType === "serviceable"
          ? "SERVICEABLE"
          : "STAGING");

  const [tx, tz] = cellToWorldXZ(
    targetCell.col_x,
    targetCell.row_y,
    cols,
    rows,
    cellSize,
  );
  const [lastWX, lastWZ] = cellToWorldXZ(
    lastCoord.col_x,
    lastCoord.row_y,
    cols,
    rows,
    cellSize,
  );

  // Determine strictly orthogonal apron point facing the rack bay or adjacent zone face
  let apronX = lastWX;
  let apronZ = lastWZ;
  if (
    targetCell.cell_type === "rack" &&
    (lastCoord.col_x !== targetCell.col_x || lastCoord.row_y !== targetCell.row_y)
  ) {
    apronX = lastWX + (tx - lastWX) * 0.4;
    apronZ = lastWZ + (tz - lastWZ) * 0.4;
  } else if (
    targetCell.cell_type !== "rack" &&
    (lastCoord.col_x !== targetCell.col_x || lastCoord.row_y !== targetCell.row_y)
  ) {
    const adjNeighbor = goalZoneNeighbor.get(reachedCellKey) || targetCell;
    const [zx, zz] = cellToWorldXZ(
      adjNeighbor.col_x,
      adjNeighbor.row_y,
      cols,
      rows,
      cellSize,
    );
    apronX = lastWX + (zx - lastWX) * 0.34;
    apronZ = lastWZ + (zz - lastWZ) * 0.34;
  }

  // Clamp effective target level inside rack bounds
  const maxLevels = Math.min(
    6,
    Math.max(1, targetCell.rack_levels || layout.default_rack_levels || 4),
  );
  const effectiveRackLevel =
    targetCell.cell_type === "rack"
      ? Math.min(maxLevels, Math.max(1, targetLevel ?? 1))
      : null;

  // Build strict 90-degree orthogonal floor spine directly from corner-simplified grid centerlines
  const orthoCoords: Array<{ col_x: number; row_y: number }> = [rawCoords[0]];
  for (let i = 1; i < rawCoords.length - 1; i++) {
    const prev = rawCoords[i - 1];
    const curr = rawCoords[i];
    const next = rawCoords[i + 1];
    const dx1 = curr.col_x - prev.col_x;
    const dz1 = curr.row_y - prev.row_y;
    const dx2 = next.col_x - curr.col_x;
    const dz2 = next.row_y - curr.row_y;
    if (dx1 !== dx2 || dz1 !== dz2) {
      orthoCoords.push(curr);
    }
  }
  if (rawCoords.length > 1) {
    orthoCoords.push(rawCoords[rawCoords.length - 1]);
  }

  const candidateFloorPts: Array<[number, number, number]> = orthoCoords.map(
    (pt) => {
      const [wx, wz] = cellToWorldXZ(pt.col_x, pt.row_y, cols, rows, cellSize);
      return [wx, 0.055, wz];
    },
  );
  if (
    lastCoord.col_x !== targetCell.col_x ||
    lastCoord.row_y !== targetCell.row_y
  ) {
    const prevWp = candidateFloorPts[candidateFloorPts.length - 1];
    if (!prevWp || Math.hypot(apronX - prevWp[0], apronZ - prevWp[2]) > 0.08) {
      candidateFloorPts.push([apronX, 0.055, apronZ]);
    }
  }

  // Collapse any collinear end extension (e.g. straight walk onto rack apron) so every vertex is a true 90° bend
  const floorSpinePoints: Array<[number, number, number]> = [];
  for (let i = 0; i < candidateFloorPts.length; i++) {
    const curr = candidateFloorPts[i];
    if (
      floorSpinePoints.length >= 1 &&
      Math.hypot(
        curr[0] - floorSpinePoints[floorSpinePoints.length - 1][0],
        curr[2] - floorSpinePoints[floorSpinePoints.length - 1][2],
      ) < 0.04
    ) {
      continue;
    }
    floorSpinePoints.push(curr);
    if (floorSpinePoints.length >= 3) {
      const a = floorSpinePoints[floorSpinePoints.length - 3];
      const b = floorSpinePoints[floorSpinePoints.length - 2];
      const c = floorSpinePoints[floorSpinePoints.length - 1];
      const ux1 = Math.sign(Math.round((b[0] - a[0]) * 100));
      const uz1 = Math.sign(Math.round((b[2] - a[2]) * 100));
      const ux2 = Math.sign(Math.round((c[0] - b[0]) * 100));
      const uz2 = Math.sign(Math.round((c[2] - b[2]) * 100));
      if (ux1 === ux2 && uz1 === uz2) {
        floorSpinePoints.splice(floorSpinePoints.length - 2, 1);
      }
    }
  }

  const worldPoints: Array<[number, number, number]> = [...floorSpinePoints];

  if (targetCell.cell_type === "rack" && effectiveRackLevel !== null) {
    // Vertical mast climb at the perpendicular rack apron edge, 1 level at a time
    worldPoints.push([apronX, 0.14, apronZ]);
    for (let lv = 1; lv <= effectiveRackLevel; lv++) {
      worldPoints.push([apronX, shelfCenterY(lv), apronZ]);
    }
    const targetShelfY = shelfCenterY(effectiveRackLevel);
    worldPoints.push([
      apronX + (tx - apronX) * 0.44,
      targetShelfY,
      apronZ + (tz - apronZ) * 0.44,
    ]);
  }

  const halfW = (cols * cellSize) / 2;
  const halfD = (rows * cellSize) / 2;
  const worldToGridCode = (wx: number, wz: number): string => {
    const c = Math.min(
      cols - 1,
      Math.max(0, Math.floor((wx + halfW) / cellSize)),
    );
    const r = Math.min(
      rows - 1,
      Math.max(0, Math.floor((wz + halfD) / cellSize)),
    );
    return `${rowIndexToLabel(r)}${String(c + 1).padStart(2, "0")}`;
  };

  // Compute compressed turn-by-turn orthogonal floor directions + sequential climb steps
  const steps: WayfindingStep[] = [];
  const [startWX, startWZ] = cellToWorldXZ(
    startCoord.col_x,
    startCoord.row_y,
    cols,
    rows,
    cellSize,
  );
  steps.push({
    index: 0,
    kind: "start",
    instruction: `Enter via ${sourceCode} (${rowIndexToLabel(startCoord.row_y)}${String(startCoord.col_x + 1).padStart(2, "0")})`,
    distanceM: 0,
    worldX: startWX,
    worldY: 0.055,
    worldZ: startWZ,
    level: null,
  });

  let turnCount = 0;
  let totalMeters = 0;

  for (let i = 1; i < floorSpinePoints.length; i++) {
    const prevPt = floorSpinePoints[i - 1];
    const currPt = floorSpinePoints[i];
    const segDx = currPt[0] - prevPt[0];
    const segDz = currPt[2] - prevPt[2];
    const segMeters = Number(Math.hypot(segDx, segDz).toFixed(1));
    totalMeters += segMeters;

    steps.push({
      index: steps.length,
      kind: "straight",
      instruction: `Walk floor path ${segMeters.toFixed(1)}m`,
      distanceM: segMeters,
      worldX: currPt[0],
      worldY: 0.055,
      worldZ: currPt[2],
      level: null,
    });

    if (i < floorSpinePoints.length - 1) {
      const nextPt = floorSpinePoints[i + 1];
      const nextDx = nextPt[0] - currPt[0];
      const nextDz = nextPt[2] - currPt[2];
      const cross = segDx * nextDz - segDz * nextDx;
      const turnKind: WayfindingStep["kind"] =
        cross > 0 ? "right" : cross < 0 ? "left" : "u-turn";
      turnCount++;
      const cornerCode = worldToGridCode(currPt[0], currPt[2]);
      steps.push({
        index: steps.length,
        kind: turnKind,
        instruction:
          turnKind === "right"
            ? `Turn right 90° at ${cornerCode}`
            : turnKind === "left"
              ? `Turn left 90° at ${cornerCode}`
              : `Reverse direction at ${cornerCode}`,
        distanceM: 0,
        worldX: currPt[0],
        worldY: 0.055,
        worldZ: currPt[2],
        level: null,
      });
    }
  }

  // Build outward vector from rack face into open aisle for camera framing
  let outX = lastWX - tx;
  let outZ = lastWZ - tz;
  const outLen = Math.hypot(outX, outZ);
  if (outLen > 0.05) {
    outX /= outLen;
    outZ /= outLen;
  } else {
    outX = 0;
    outZ = 1;
  }

  const colliders =
    obstacleColliders ??
    navSystem?.colliders ??
    extractWarehouseObstacleColliders(layout, cells);

  const waypoints: NavigationWaypoint[] = [];
  const aisleStandX = tx + outX * (cellSize * 0.96);
  const aisleStandZ = tz + outZ * (cellSize * 0.96);

  const pushGuardedFloorWaypoint = (
    wp: Omit<NavigationWaypoint, "index">,
    ignoreKey?: string | null,
  ) => {
    _navCamTmp.set(wp.worldX, wp.worldY, wp.worldZ);
    _navLookTmp.set(wp.lookX, wp.lookY, wp.lookZ);
    resolveSafeCameraPose(_navCamTmp, _navLookTmp, colliders, ignoreKey, 0.45);
    waypoints.push({
      ...wp,
      index: waypoints.length,
      worldX: _navCamTmp.x,
      worldY: _navCamTmp.y,
      worldZ: _navCamTmp.z,
    });
  };

  for (let i = 0; i < floorSpinePoints.length; i++) {
    const [wx, , wz] = floorSpinePoints[i];
    const isFirst = i === 0;
    const isLast = i === floorSpinePoints.length - 1;

    if (isLast && targetCell.cell_type === "rack") {
      const baseY = shelfCenterY(1);
      pushGuardedFloorWaypoint(
        {
          phase: "floor",
          label: `Base L1 · ${targetCode}`,
          subtitle: "Floor arrival at rack apron",
          level: 1,
          worldX: aisleStandX,
          worldY: 1.55,
          worldZ: aisleStandZ,
          lookX: tx,
          lookY: baseY,
          lookZ: tz,
        },
        targetKey,
      );
    } else {
      const [nwx, , nwz] =
        floorSpinePoints[Math.min(floorSpinePoints.length - 1, i + 1)];
      let dx = nwx - wx;
      let dz = nwz - wz;
      const dLen = Math.hypot(dx, dz);
      if (dLen > 0.05) {
        dx /= dLen;
        dz /= dLen;
      } else {
        dx = tx - wx;
        dz = tz - wz;
        const tLen = Math.hypot(dx, dz) || 1;
        dx /= tLen;
        dz /= tLen;
      }

      const camX = isFirst ? wx : wx - dx * (cellSize * 0.28);
      const camZ = isFirst ? wz : wz - dz * (cellSize * 0.28);
      const lookX = isLast ? tx : wx + dx * (cellSize * 1.45);
      const lookZ = isLast ? tz : wz + dz * (cellSize * 1.45);

      pushGuardedFloorWaypoint({
        phase: "floor",
        label: isFirst
          ? sourceCode
          : isLast
            ? targetCode
            : `Aisle ${worldToGridCode(wx, wz)}`,
        subtitle: isFirst
          ? "Entrance departure (clear portal)"
          : isLast
            ? "Zone threshold arrival"
            : "90° aisle turn",
        level: null,
        worldX: camX,
        worldY: 1.62,
        worldZ: camZ,
        lookX,
        lookY: isLast ? 0.55 : 0.72,
        lookZ,
      });
    }
  }

  // Ensure rack base step & 1-by-1 tier climb steps + collision-guarded climb waypoints
  if (targetCell.cell_type === "rack" && effectiveRackLevel !== null) {
    if (effectiveRackLevel > 1) {
      steps.push({
        index: steps.length,
        kind: "climb",
        instruction: `At base ${targetCode} · L1 (start vertical climb)`,
        distanceM: 0,
        worldX: apronX,
        worldY: shelfCenterY(1),
        worldZ: apronZ,
        level: 1,
      });

      for (let lv = 2; lv <= effectiveRackLevel; lv++) {
        const lvY = shelfCenterY(lv);
        const isTop = lv === effectiveRackLevel;

        steps.push({
          index: steps.length,
          kind: isTop ? "arrive" : "climb",
          instruction: isTop
            ? `Arrive at ${targetCode} · Level L${lv}`
            : `Ascend 1 tier to Level L${lv}`,
          distanceM: Number(BAY_HEIGHT_M.toFixed(1)),
          worldX: apronX,
          worldY: lvY,
          worldZ: apronZ,
          level: lv,
        });

        _navCamTmp.set(aisleStandX, Math.max(1.55, lvY + 0.42), aisleStandZ);
        _navLookTmp.set(tx, lvY, tz);
        resolveSafeCameraPose(
          _navCamTmp,
          _navLookTmp,
          colliders,
          targetKey,
          0.45,
        );

        waypoints.push({
          index: waypoints.length,
          phase: "climb",
          label: `${targetCode} · L${lv}`,
          subtitle: isTop ? "Target shelf reached" : `Climbing tier L${lv}`,
          level: lv,
          worldX: _navCamTmp.x,
          worldY: _navCamTmp.y,
          worldZ: _navCamTmp.z,
          lookX: tx,
          lookY: lvY,
          lookZ: tz,
        });
      }
    } else {
      steps.push({
        index: steps.length,
        kind: "arrive",
        instruction: `Arrive at ${targetCode} · L1 (ground tier)`,
        distanceM: 0,
        worldX: apronX,
        worldY: shelfCenterY(1),
        worldZ: apronZ,
        level: 1,
      });
    }
  } else {
    steps.push({
      index: steps.length,
      kind: "arrive",
      instruction: `Arrive at ${targetCode}`,
      distanceM: 0,
      worldX: apronX,
      worldY: 0.25,
      worldZ: apronZ,
      level: null,
    });
  }

  let measuredFloorMeters = totalMeters;
  if (floorSpinePoints.length >= 2) {
    let navSum = 0;
    for (let i = 1; i < floorSpinePoints.length; i++) {
      navSum += Math.hypot(
        floorSpinePoints[i][0] - floorSpinePoints[i - 1][0],
        floorSpinePoints[i][2] - floorSpinePoints[i - 1][2],
      );
    }
    if (navSum > 0.2) measuredFloorMeters = navSum;
  }

  const roundedMeters = Number(
    Math.max(cellSize * 0.5, measuredFloorMeters).toFixed(1),
  );
  const estSeconds = Math.max(
    3,
    Math.round(roundedMeters / 1.6 + ((effectiveRackLevel || 1) - 1) * 2.0),
  );

  return {
    sourceType,
    sourceCode,
    sourceCellKey: coordKey(startCoord.col_x, startCoord.row_y),
    targetCellKey: targetKey,
    targetCode,
    targetLevel: effectiveRackLevel,
    pathCoords: rawCoords,
    worldPoints,
    floorSpinePoints,
    floorTotalMeters: Math.max(0.2, measuredFloorMeters),
    apronXZ: [apronX, apronZ],
    rackCenterXZ: [tx, tz],
    waypoints,
    totalMeters: roundedMeters,
    turnCount,
    estSeconds,
    steps,
  };
}

export interface ResolvedStockNavTarget {
  cell: WarehouseLayoutCell;
  level: number | null;
  locationId: string | null;
  locationCode: string;
  locationName: string;
}

/**
 * Resolves any ERP location_id / location_code (including child rack bins like
 * `MAIN-R-A01-L3` or zone locations like `LOC-MAIN-INCOMING`) to a physical floor
 * cell & shelf level for 1-click Navigate from Stock rows.
 */
export function resolveLocationToNavigationTarget(
  locationId: string | null | undefined,
  locationCode: string | null | undefined,
  cells: WarehouseLayoutCell[],
  tree: LocationTreeNode[],
): ResolvedStockNavTarget | null {
  const locMap = indexTreeNodes(tree);
  const byLocId = new Map<
    string,
    { cell: WarehouseLayoutCell; level: number | null }
  >();

  for (const cell of cells) {
    if (
      cell.cell_type === "aisle" ||
      cell.cell_type === "pathway" ||
      cell.cell_type === "empty"
    ) {
      continue;
    }
    if (cell.location_id) {
      byLocId.set(cell.location_id, {
        cell,
        level: cell.cell_type === "rack" ? 1 : null,
      });
      if (cell.cell_type === "rack") {
        const rackNode = locMap.get(cell.location_id);
        const childBins = (rackNode?.children || []).filter(
          (ch) => ch.location_type === "bin",
        );
        childBins.forEach((bin, idx) => {
          const lvMatch = bin.code.match(/-L(\d+)$/i);
          const lv = lvMatch ? Number(lvMatch[1]) : idx + 1;
          byLocId.set(bin.id, { cell, level: lv });
        });
      }
    }
  }

  if (locationId) {
    const direct = byLocId.get(locationId);
    if (direct) {
      const rackLabel =
        direct.cell.label ||
        `R-${rowIndexToLabel(direct.cell.row_y)}${String(direct.cell.col_x + 1).padStart(2, "0")}`;
      const node = locMap.get(locationId);
      return {
        cell: direct.cell,
        level: direct.level,
        locationId,
        locationCode:
          direct.cell.cell_type === "rack"
            ? rackLabel
            : node?.code || locationCode || rackLabel,
        locationName: node?.name || locationCode || rackLabel,
      };
    }

    // Walk up parent_id chain in case stock sits in a sub-location under a rack or zone
    let cursor = locMap.get(locationId);
    const lvFromCode = (locationCode || cursor?.code || "").match(/-L(\d+)$/i);
    const parsedLv = lvFromCode ? Number(lvFromCode[1]) : null;
    while (cursor?.parent_id) {
      const parentMatch = byLocId.get(cursor.parent_id);
      if (parentMatch) {
        const rackLabel =
          parentMatch.cell.label ||
          `R-${rowIndexToLabel(parentMatch.cell.row_y)}${String(parentMatch.cell.col_x + 1).padStart(2, "0")}`;
        return {
          cell: parentMatch.cell,
          level:
            parentMatch.cell.cell_type === "rack"
              ? parsedLv ?? parentMatch.level ?? 1
              : null,
          locationId,
          locationCode:
            parentMatch.cell.cell_type === "rack"
              ? rackLabel
              : locationCode || rackLabel,
          locationName: locMap.get(locationId)?.name || locationCode || rackLabel,
        };
      }
      cursor = locMap.get(cursor.parent_id);
    }
  }

  // Fallback: match by label / code tokens (e.g. "MAIN-R-B03-L4" -> cell "R-B03", level 4)
  if (locationCode) {
    const upper = locationCode.toUpperCase();
    const lvMatch = upper.match(/-L(\d+)$/);
    const parsedLv = lvMatch ? Number(lvMatch[1]) : null;
    const stripped = upper.replace(/-L\d+$/, "");
    const rackMatch = cells.find((c) => {
      if (
        c.cell_type === "aisle" ||
        c.cell_type === "pathway" ||
        c.cell_type === "empty"
      ) {
        return false;
      }
      const lbl = (
        c.label ||
        (c.cell_type === "rack"
          ? `R-${rowIndexToLabel(c.row_y)}${String(c.col_x + 1).padStart(2, "0")}`
          : c.cell_type)
      ).toUpperCase();
      return (
        stripped === lbl ||
        stripped.endsWith(`-${lbl}`) ||
        upper === lbl
      );
    });
    if (rackMatch) {
      const rackLabel =
        rackMatch.label ||
        `R-${rowIndexToLabel(rackMatch.row_y)}${String(rackMatch.col_x + 1).padStart(2, "0")}`;
      return {
        cell: rackMatch,
        level: rackMatch.cell_type === "rack" ? parsedLv ?? 1 : null,
        locationId: locationId || rackMatch.location_id,
        locationCode: rackLabel,
        locationName: locationCode,
      };
    }
  }

  return null;
}

/**
 * Formats an ERP location code into an easy-to-read label with Rack, Tier, and Grid row/col
 * for warehouse users who haven't memorized rack coordinates.
 */
export function formatHumanLocationLabel(
  locationId: string | null | undefined,
  locationCode: string | null | undefined,
  cells: WarehouseLayoutCell[],
  tree: LocationTreeNode[],
): string {
  const resolved = resolveLocationToNavigationTarget(
    locationId,
    locationCode,
    cells,
    tree,
  );
  if (!resolved) return locationCode || "Warehouse Floor";
  const { cell, level, locationCode: code } = resolved;
  const gridHint = `Row ${rowIndexToLabel(cell.row_y)} · Col ${String(cell.col_x + 1).padStart(2, "0")}`;
  if (cell.cell_type === "rack") {
    return `${code} · Tier L${level || 1} (${gridHint})`;
  }
  return `${code} Zone (${gridHint})`;
}

