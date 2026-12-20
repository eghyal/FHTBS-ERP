import * as THREE from "three";
import { blendHexColors, type LocationTreeNode, type WarehouseLayoutData } from "./types";

export function smootherstep01(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c * c * c * (c * (c * 6 - 15) + 10);
}

export const LIGHT_STUDIO_BG_HEX = 0xf5f4ef;
export const DARK_STUDIO_BG_HEX = 0x0d1016;
export const LIGHT_SLAB_HEX = 0xe8e6df;
export const DARK_SLAB_HEX = 0x141922;
export const BAY_HEIGHT_M = 1.18;
export const RACK_BASE_CLEARANCE_M = 0.08;

export function detectSoftwareGl(): boolean {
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

export function createArchitecturalFloorTexture(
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

export function createAisleStripeTexture(isDark: boolean): THREE.CanvasTexture {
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

export function createLabelBadgeTexture(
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

export function indexLocationTree(nodes: LocationTreeNode[]): Map<string, LocationTreeNode> {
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

export function createGateGlowTexture(darkMode: boolean): THREE.CanvasTexture {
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

export function buildGateZoneGroup(params: {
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

export function disposeObjectSubtree(root: THREE.Object3D) {
  root.traverse((obj: THREE.Object3D) => {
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
