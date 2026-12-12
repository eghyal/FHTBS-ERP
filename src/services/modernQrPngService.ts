import { PNG } from "pngjs";
import {
  buildModernQrModel,
  hexToRgba,
  MODERN_QR_GEOMETRY,
} from "../utils/modernQrEngine.ts";

/**
 * Server-side rasterizer for PDF export using pure JS pngjs.
 * Renders thick smooth-corner squircles and curved finder eyes matching the SVG component 1:1.
 */
export async function renderModernQrPngBuffer(
  text: string,
  options?: {
    size?: number; // Final image dimension in px (default 320)
    fgColor?: string;
    bgColor?: string;
    errorCorrectionLevel?: "L" | "M" | "Q" | "H";
    margin?: number;
    moduleSize?: number;
    moduleRadius?: number;
  },
): Promise<Buffer> {
  const targetPx = options?.size || 320;
  const fg = hexToRgba(options?.fgColor || "#000000");
  const bg = hexToRgba(options?.bgColor || "#FFFFFF");
  const modSize = options?.moduleSize ?? MODERN_QR_GEOMETRY.moduleSize;
  const modInset = (1 - modSize) / 2;
  const modRad = options?.moduleRadius ?? MODERN_QR_GEOMETRY.moduleRadius;

  const model = buildModernQrModel(text, {
    errorCorrectionLevel: options?.errorCorrectionLevel || "L",
    margin: options?.margin ?? 1,
    moduleSize: modSize,
    moduleRadius: modRad,
  });

  const { totalSize, finders, dots } = model;
  const scale = targetPx / totalSize;
  const outWidth = Math.round(totalSize * scale);
  const outHeight = outWidth;

  const png = new PNG({
    width: outWidth,
    height: outHeight,
    colorType: 6, // RGBA
  });

  // Pre-fill background
  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      const idx = (y * outWidth + x) * 4;
      png.data[idx] = bg.r;
      png.data[idx + 1] = bg.g;
      png.data[idx + 2] = bg.b;
      png.data[idx + 3] = bg.a;
    }
  }

  const setPixelBlend = (x: number, y: number, alphaFraction: number) => {
    if (x < 0 || y < 0 || x >= outWidth || y >= outHeight || alphaFraction <= 0.01) {
      return;
    }
    const idx = (y * outWidth + x) * 4;
    const effAlpha = Math.min(1, alphaFraction * (fg.a / 255));
    const invAlpha = 1 - effAlpha;

    png.data[idx] = Math.round(fg.r * effAlpha + png.data[idx] * invAlpha);
    png.data[idx + 1] = Math.round(fg.g * effAlpha + png.data[idx + 1] * invAlpha);
    png.data[idx + 2] = Math.round(fg.b * effAlpha + png.data[idx + 2] * invAlpha);
    png.data[idx + 3] = Math.min(255, Math.round(png.data[idx + 3] + 255 * effAlpha));
  };

  // Anti-aliased signed-distance rounded rectangle / hollow squircle frame
  const drawRoundedRect = (
    rx0: number,
    ry0: number,
    rw: number,
    rh: number,
    cornerRad: number,
    isHollow: boolean,
    strokeW: number,
  ) => {
    const xMin = Math.floor(rx0 - 1);
    const xMax = Math.ceil(rx0 + rw + 1);
    const yMin = Math.floor(ry0 - 1);
    const yMax = Math.ceil(ry0 + rh + 1);
    const centerX = rx0 + rw / 2;
    const centerY = ry0 + rh / 2;
    const clampedRad = Math.min(cornerRad, rw / 2, rh / 2);

    for (let py = yMin; py <= yMax; py++) {
      const sy = py + 0.5;
      for (let px = xMin; px <= xMax; px++) {
        const sx = px + 0.5;
        const dx = Math.max(0, Math.abs(sx - centerX) - (rw / 2 - clampedRad));
        const dy = Math.max(0, Math.abs(sy - centerY) - (rh / 2 - clampedRad));
        const distOuter = Math.hypot(dx, dy) - clampedRad;

        if (distOuter > 0.75) continue;
        let alpha = Math.max(0, Math.min(1, 0.5 - distOuter));

        if (isHollow && strokeW > 0) {
          const innerW = rw - strokeW * 2;
          const innerH = rh - strokeW * 2;
          const innerRad = Math.max(0.5, clampedRad - strokeW);
          const idx = Math.max(0, Math.abs(sx - centerX) - (innerW / 2 - innerRad));
          const idy = Math.max(0, Math.abs(sy - centerY) - (innerH / 2 - innerRad));
          const distInner = Math.hypot(idx, idy) - innerRad;
          if (distInner < -0.5) {
            alpha = 0;
          } else if (distInner < 0.5) {
            alpha = Math.min(alpha, Math.max(0, distInner + 0.5));
          }
        }

        if (alpha > 0.02) {
          setPixelBlend(px, py, alpha);
        }
      }
    }
  };

  // 1. Draw 3 Curved Finder Eyes (smooth curved outer frame + rounded inner pupil)
  for (const f of finders) {
    const fx0 = f.x * scale;
    const fy0 = f.y * scale;
    const fw = f.size * scale;
    const outerCorner = MODERN_QR_GEOMETRY.finderOuterEdgeRadius * scale;
    const stroke = MODERN_QR_GEOMETRY.finderOuterStrokeWidth * scale;

    drawRoundedRect(fx0, fy0, fw, fw, outerCorner, true, stroke);

    const px0 = (f.x + 2) * scale;
    const py0 = (f.y + 2) * scale;
    const pw = MODERN_QR_GEOMETRY.finderPupilSize * scale;
    const pupilRad = MODERN_QR_GEOMETRY.finderPupilRadius * scale;
    drawRoundedRect(px0, py0, pw, pw, pupilRad, false, 0);
  }

  // 2. Draw thick smooth-corner squircle data modules
  const modPxW = modSize * scale;
  const modPxRad = modRad * scale;
  for (const d of dots) {
    const dx0 = (d.x + modInset) * scale;
    const dy0 = (d.y + modInset) * scale;
    drawRoundedRect(dx0, dy0, modPxW, modPxW, modPxRad, false, 0);
  }

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    png.on("data", (chunk: Buffer) => chunks.push(chunk));
    png.on("end", () => resolve(Buffer.concat(chunks)));
    png.on("error", reject);
    png.pack();
  });
}
