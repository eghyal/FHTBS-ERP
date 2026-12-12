import {
  resolveStampTokens,
  type DynamicStampMeta,
  type PageTargetMode,
  type StampElementCategory,
  type StampPlacementBase,
  type TokenContext,
  type WatermarkMeta,
} from "./stampPlacementUtils";

export type {
  DynamicStampMeta,
  PageTargetMode,
  StampElementCategory,
  TokenContext,
  WatermarkMeta,
};

export interface StampPlacementItem extends StampPlacementBase {}

export interface ConvertedStampResult {
  dataUrl: string;
  width: number;
  height: number;
  aspectRatio: number;
}

export interface ProcessCustomStampOptions {
  imageSource: string;
  bgThreshold?: number; // 120..255 (higher removes more off-white/light gray background)
  inkColor?: string;
  keepOriginalColor?: boolean;
  distressLevel?: number; // 0..100
  opacity?: number; // 0.1..1.0
}

export interface PresetTextStampOptions {
  label: string;
  subtitle?: string;
  shape: "RECTANGLE" | "DOUBLE_BOX" | "ROUND_SEAL" | "MINIMAL_TAG";
  inkColor: string;
  includeDate?: boolean;
  distressLevel?: number;
  opacity?: number;
  tokenContext?: TokenContext;
}

export interface TypedSignatureOptions {
  text: string;
  fontStyle: "SCRIPT" | "SERIF" | "CLEAN";
  inkColor: string;
  slant?: number;
}

export interface TextWatermarkOptions {
  text: string;
  color: string;
  fontSize?: number;
  opacity?: number;
  tokenContext?: TokenContext;
}

export const STAMP_INK_PALETTE = [
  { name: "Royal Blue", hex: "#1D4ED8" },
  { name: "SealCrimson", hex: "#B91C1C" },
  { name: "Emerald Official", hex: "#047857" },
  { name: "Obsidian Ink", hex: "#18181B" },
  { name: "Deep Violet", hex: "#6D28D9" },
] as const;

import { hexToRgbBytes, resolveSealInkPalette } from "./sealFormatting";
export { resolveSealInkPalette };

/**
 * Deterministic spatial hash in [0, 1) for authentic rubber-stamp ink speckles
 */
function deterministicNoise(x: number, y: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image file."));
    img.src = src;
  });
}

/**
 * Synchronously reads exact pixel aspect ratio (width / height) from a PNG DataURL IHDR header.
 */
export function getPngAspectRatioFromDataUrl(dataUrl?: string | null): number | null {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)/i);
  if (!match || match[1].length < 36) return null;
  try {
    const raw = atob(match[1].slice(0, 36));
    if (raw.length < 24) return null;
    if (
      raw.charCodeAt(0) !== 0x89 ||
      raw.charCodeAt(1) !== 0x50 ||
      raw.charCodeAt(2) !== 0x4e ||
      raw.charCodeAt(3) !== 0x47
    ) {
      return null;
    }
    const width =
      ((raw.charCodeAt(16) << 24) |
        (raw.charCodeAt(17) << 16) |
        (raw.charCodeAt(18) << 8) |
        raw.charCodeAt(19)) >>>
      0;
    const height =
      ((raw.charCodeAt(20) << 24) |
        (raw.charCodeAt(21) << 16) |
        (raw.charCodeAt(22) << 8) |
        raw.charCodeAt(23)) >>>
      0;
    if (width <= 0 || height <= 0) return null;
    return width / height;
  } catch {
    return null;
  }
}

/**
 * Trims empty transparent margins from an RGBA canvas and returns final PNG DataURL.
 */
export function trimAndExportPng(canvas: HTMLCanvasElement, padding = 6): ConvertedStampResult {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return {
      dataUrl: canvas.toDataURL("image/png"),
      width: canvas.width,
      height: canvas.height,
      aspectRatio: canvas.width / Math.max(1, canvas.height),
    };
  }

  const { width, height } = canvas;
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = d[(y * width + x) * 4 + 3];
      if (a > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return {
      dataUrl: canvas.toDataURL("image/png"),
      width,
      height,
      aspectRatio: width / Math.max(1, height),
    };
  }

  const cropX = Math.max(0, minX - padding);
  const cropY = Math.max(0, minY - padding);
  const cropW = Math.min(width - cropX, maxX - minX + 1 + padding * 2);
  const cropH = Math.min(height - cropY, maxY - minY + 1 + padding * 2);

  const outCanvas = document.createElement("canvas");
  outCanvas.width = Math.max(1, cropW);
  outCanvas.height = Math.max(1, cropH);
  const outCtx = outCanvas.getContext("2d");
  if (outCtx) {
    outCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  }

  return {
    dataUrl: outCanvas.toDataURL("image/png"),
    width: outCanvas.width,
    height: outCanvas.height,
    aspectRatio: outCanvas.width / Math.max(1, outCanvas.height),
  };
}

/**
 * Converts an uploaded stamp image (scan, photo, PNG/JPG) into a clean,
 * transparent rubber-stamp PNG ready for PDF overlaying:
 * - Removes white / off-white background using feathered luminance + saturation keying
 * - Optionally converts artwork into unified crisp stamp ink color
 * - Applies organic distressed rubber-stamp grain
 * - Auto-crops transparent whitespace
 */
export async function processCustomStampImage(
  opts: ProcessCustomStampOptions,
): Promise<ConvertedStampResult> {
  const img = await loadHtmlImage(opts.imageSource);
  const maxDim = 560;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(24, Math.round((img.naturalWidth || 240) * scale));
  const h = Math.max(24, Math.round((img.naturalHeight || 240) * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable.");

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;

  const threshold = Math.max(100, Math.min(255, Number(opts.bgThreshold ?? 232)));
  const featherRange = 22;
  const distress = Math.max(0, Math.min(100, Number(opts.distressLevel ?? 24))) / 100;
  const ink = hexToRgbBytes(opts.inkColor || "#1D4ED8");
  const keepOriginal = Boolean(opts.keepOriginalColor);
  const targetAlphaMul = Math.max(0.15, Math.min(1, Number(opts.opacity ?? 0.92)));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const origA = data[idx + 3];
      if (origA < 8) {
        data[idx + 3] = 0;
        continue;
      }

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      // Key out light/neutral background pixels smoothly
      let alphaFactor = 1;
      if (chroma < 42 && lum >= threshold - featherRange) {
        if (lum >= threshold) {
          alphaFactor = 0;
        } else {
          alphaFactor = (threshold - lum) / featherRange;
        }
      } else if (lum >= 246 && chroma < 28) {
        alphaFactor = 0;
      }

      if (alphaFactor <= 0.02) {
        data[idx + 3] = 0;
        continue;
      }

      // Organic stamp grain & micro-voids on ink regions
      if (distress > 0) {
        const coarseNoise = deterministicNoise(Math.floor(x / 2), Math.floor(y / 2));
        const fineNoise = deterministicNoise(x * 0.7, y * 0.7);
        const grainVal = coarseNoise * 0.65 + fineNoise * 0.35;
        if (grainVal < distress * 0.34) {
          alphaFactor *= 0.28;
        } else if (grainVal < distress * 0.52) {
          alphaFactor *= 0.72;
        }
      }

      const finalAlpha = Math.round(origA * alphaFactor * targetAlphaMul);
      data[idx + 3] = Math.max(0, Math.min(255, finalAlpha));

      if (!keepOriginal) {
        // Tint with selected stamp ink color while keeping tonal depth
        const darkness = 1 - Math.min(1, lum / 255);
        const boost = Math.min(1, 0.38 + darkness * 0.85);
        data[idx] = Math.round(ink.r * boost + (1 - boost) * Math.min(255, ink.r + 32));
        data[idx + 1] = Math.round(ink.g * boost + (1 - boost) * Math.min(255, ink.g + 32));
        data[idx + 2] = Math.round(ink.b * boost + (1 - boost) * Math.min(255, ink.b + 32));
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);
  return trimAndExportPng(canvas, 6);
}

/**
 * Applies distressed rubber-stamp texture to any freshly drawn canvas.
 */
function applyCanvasStampTexture(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  distressLevel: number,
  opacity: number,
) {
  const distress = Math.max(0, Math.min(100, distressLevel)) / 100;
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const a = d[idx + 3];
      if (a === 0) continue;
      let mul = opacity;
      if (distress > 0) {
        const g1 = deterministicNoise(Math.floor(x / 2), Math.floor(y / 2));
        const g2 = deterministicNoise(x * 0.9, y * 0.9);
        const mix = g1 * 0.7 + g2 * 0.3;
        if (mix < distress * 0.3) mul *= 0.25;
        else if (mix < distress * 0.5) mul *= 0.72;
      }
      d[idx + 3] = Math.max(0, Math.min(255, Math.round(a * mul)));
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Generates crisp Stirling-PDF inspired vector-drawn corporate rubber seals with optional token substitution.
 */
export function generatePresetTextStampPng(opts: PresetTextStampOptions): ConvertedStampResult {
  const rawLabel = (opts.label || "APPROVED").trim();
  const resolvedLabel = resolveStampTokens(rawLabel, opts.tokenContext).toUpperCase().slice(0, 30);
  const rawSub = opts.subtitle?.trim() ? resolveStampTokens(opts.subtitle.trim(), opts.tokenContext).toUpperCase() : "";
  const todayStr = (opts.tokenContext?.now || new Date()).toISOString().slice(0, 10);
  const subParts = [rawSub, opts.includeDate ? todayStr : ""]
    .filter(Boolean)
    .join(" · ");
  const ink = opts.inkColor || "#1D4ED8";
  const distress = opts.distressLevel ?? 22;
  const opacity = Math.max(0.2, Math.min(1, opts.opacity ?? 0.92));

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }

  if (opts.shape === "ROUND_SEAL") {
    const size = 340;
    canvas.width = size;
    canvas.height = size;
    const cx = size / 2;
    const cy = size / 2;

    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, 148, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 134, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 88, 0, Math.PI * 2);
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "900 18px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText("PT. FAJAR HARAPAN", cx, cy - 108);
    ctx.font = "800 13px ui-monospace, SFMono-Regular, monospace";
    ctx.fillText("ADMINISTRATIVE SEAL", cx, cy + 110);

    const fontSize = resolvedLabel.length > 14 ? 20 : resolvedLabel.length > 8 ? 27 : 34;
    ctx.font = `900 ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillText(resolvedLabel, cx, subParts ? cy - 10 : cy);

    if (subParts) {
      ctx.font = "700 13px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(subParts.slice(0, 26), cx, cy + 26);
    }

    applyCanvasStampTexture(ctx, size, size, distress, opacity);
    return trimAndExportPng(canvas, 8);
  }

  if (opts.shape === "MINIMAL_TAG") {
    const w = 480;
    const h = subParts ? 132 : 96;
    canvas.width = w;
    canvas.height = h;

    ctx.fillStyle = ink;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(14, h - 10);
    ctx.lineTo(w - 14, h - 10);
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const mainSize = resolvedLabel.length > 20 ? 22 : resolvedLabel.length > 12 ? 28 : 34;
    ctx.font = `900 ${mainSize}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillText(resolvedLabel, 18, subParts ? h / 2 - 16 : h / 2 - 4);

    if (subParts) {
      ctx.font = "700 14px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(subParts.slice(0, 42), 18, h / 2 + 20);
    }

    applyCanvasStampTexture(ctx, w, h, Math.min(20, distress), opacity);
    return trimAndExportPng(canvas, 8);
  }

  // Rectangular / Double-box corporate rubber stamp
  const w = 460;
  const h = subParts ? 164 : 132;
  canvas.width = w;
  canvas.height = h;

  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;

  const r = 14;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.roundRect(10, 10, w - 20, h - 20, r);
  ctx.stroke();

  if (opts.shape === "DOUBLE_BOX") {
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(20, 20, w - 40, h - 40, 8);
    ctx.stroke();
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const mainSize = resolvedLabel.length > 18 ? 24 : resolvedLabel.length > 11 ? 32 : 40;
  ctx.font = `900 ${mainSize}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(resolvedLabel, w / 2, subParts ? h / 2 - 14 : h / 2 + 2);

  if (subParts) {
    ctx.font = "700 15px ui-monospace, SFMono-Regular, monospace";
    ctx.fillText(subParts.slice(0, 38), w / 2, h / 2 + 30);
  }

  applyCanvasStampTexture(ctx, w, h, distress, opacity);
  return trimAndExportPng(canvas, 8);
}

/**
 * Generates crisp transparent PNG from typed signature text (Stirling-PDF style Sign tool).
 */
export function generateTypedSignaturePng(opts: TypedSignatureOptions): ConvertedStampResult {
  const cleanText = (opts.text || "Signature").trim().slice(0, 48);
  const canvas = document.createElement("canvas");
  canvas.width = 760;
  canvas.height = 240;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }

  const fontSpec =
    opts.fontStyle === "SCRIPT"
      ? `italic 600 94px "Brush Script MT", "Segoe Script", "Apple Chancery", Georgia, cursive`
      : opts.fontStyle === "SERIF"
        ? `italic 700 74px Georgia, "Times New Roman", serif`
        : `600 66px ui-sans-serif, system-ui, sans-serif`;

  ctx.font = fontSpec;
  ctx.fillStyle = opts.inkColor || "#18181B";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Slight horizontal shrink if very long
  const metrics = ctx.measureText(cleanText);
  const maxTextW = canvas.width - 48;
  const scaleX = metrics.width > maxTextW ? maxTextW / metrics.width : 1;

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scaleX, 1);
  if (opts.slant) {
    ctx.transform(1, 0, Math.tan((opts.slant * Math.PI) / 180), 1, 0, 0);
  }
  ctx.fillText(cleanText, 0, 0);
  ctx.restore();

  return trimAndExportPng(canvas, 10);
}

/**
 * Generates crisp transparent PNG for text watermark previews & single watermark placement.
 */
export function generateWatermarkTextPng(opts: TextWatermarkOptions): ConvertedStampResult {
  const resolved = resolveStampTokens((opts.text || "CONFIDENTIAL").trim(), opts.tokenContext)
    .toUpperCase()
    .slice(0, 44);
  const canvas = document.createElement("canvas");
  canvas.width = 820;
  canvas.height = 180;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable.");
  }

  ctx.fillStyle = opts.color || "#64748B";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const fontSize = Math.max(36, Math.min(92, Math.round((opts.fontSize || 42) * 1.4)));
  ctx.font = `900 ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(resolved, canvas.width / 2, canvas.height / 2);

  return trimAndExportPng(canvas, 10);
}
