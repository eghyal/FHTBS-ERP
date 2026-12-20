import * as THREE from "three";
import { computeOccludingCellKeys, rowIndexToLabel } from "@/features/inventory/components/warehouse/spatialRouting";
import {
  blendHexColors,
  coordKey,
  getZoneAccentHex,
  normalizeHexColor,
  type BinStatusMetric,
  type FocusIsolationTarget,
  type LocationTreeNode,
  type SlotStatusFilter,
  type SpatialViewSettings,
  type WarehouseLayoutCell,
  type WarehouseLayoutData,
} from "@/features/inventory/components/warehouse/types";
import {
  BAY_HEIGHT_M,
  DARK_SLAB_HEX,
  LIGHT_SLAB_HEX,
  RACK_BASE_CLEARANCE_M,
  buildGateZoneGroup,
  createAisleStripeTexture,
  createArchitecturalFloorTexture,
  createLabelBadgeTexture,
  indexLocationTree,
} from "@/features/inventory/components/warehouse/warehouse3DSceneHelpers";
import type { SlotProxyMeta } from "./types";

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export interface BuiltWarehouseSceneResult {
  clickableProxies: THREE.Mesh[];
  proxyMetaList: SlotProxyMeta[];
  cornerProxies: THREE.Mesh[];
  rackCornerPosMap: Map<string, { x: number; z: number }>;
  lastOccludedSig: string;
}

export function buildWarehouseSceneMeshes(params: {
  warehouseRoot: THREE.Group;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  isSoftwareGl: boolean;
  layout: WarehouseLayoutData;
  cells: WarehouseLayoutCell[];
  binMetrics: Record<string, BinStatusMetric>;
  tree: LocationTreeNode[];
  statusFilter: SlotStatusFilter;
  darkMode: boolean;
  viewSettings: SpatialViewSettings;
  isolatedTarget: FocusIsolationTarget | null;
  rackEditorCellKey: string | null;
}): BuiltWarehouseSceneResult {
  const {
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
    rackEditorCellKey,
  } = params;

  const clickableProxies: THREE.Mesh[] = [];
  const proxyMetaList: SlotProxyMeta[] = [];
  const cornerProxies: THREE.Mesh[] = [];
  const rackCornerPosMap = new Map<string, { x: number; z: number }>();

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
    let accentHex =
      zoneCssAccent[cell.cell_type] ||
      getZoneAccentHex(cell.cell_type, cell.zone_color);
    let accentNum =
      zoneBorderColors[cell.cell_type] ?? parseInt(accentHex.slice(1), 16);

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

      const metric = cell.location_id ? metricsMap[cell.location_id] : undefined;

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
  const lastOccludedSig = Array.from(occludedCellKeys).sort().join("|");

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

        const tierGhosted = vs.tierSlice !== null && vs.tierSlice !== lv;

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
      } else if (filterMode === "empty" || vs.materialMode === "heatmap") {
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
          cKey === rackEditorCellKey ? 0xf59e0b : 0x38bdf8,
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

  return {
    clickableProxies,
    proxyMetaList,
    cornerProxies,
    rackCornerPosMap,
    lastOccludedSig,
  };
}
