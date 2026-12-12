import QRCode from "qrcode";

export interface ModernQrOptions {
  errorCorrectionLevel?: "L" | "M" | "Q" | "H";
  margin?: number; // In module units (default 1)
  moduleSize?: number; // Squircle fill width/height per 1x1 cell (default 0.88)
  moduleRadius?: number; // Squircle corner radius in module units (default 0.27)
}

export const MODERN_QR_GEOMETRY = {
  moduleSize: 0.88,
  moduleInset: 0.06,
  moduleRadius: 0.27,
  finderOuterStrokeWidth: 1.0,
  finderOuterStrokeRx: 1.65,
  finderOuterEdgeRadius: 2.15, // 1.65 + 0.5 half-stroke
  finderPupilSize: 3.0,
  finderPupilRadius: 1.15,
} as const;

export interface ModernQrModel {
  matrixSize: number;
  totalSize: number;
  margin: number;
  finders: Array<{ x: number; y: number; size: number }>;
  dots: Array<{ x: number; y: number }>;
}

/**
 * Parses raw QR bit-matrix from soldair/node-qrcode and separates
 * data modules from the 3 corner finder patterns.
 * Pure browser-safe helper (zero Node built-ins).
 */
export function buildModernQrModel(
  text: string,
  opts?: ModernQrOptions,
): ModernQrModel {
  const margin = typeof opts?.margin === "number" ? Math.max(0, opts.margin) : 1;
  const ecl = opts?.errorCorrectionLevel || "L";

  const qr = QRCode.create(text || "QRSIG", {
    errorCorrectionLevel: ecl,
  });

  const matrixSize = qr.modules.size;
  const data = qr.modules.data;
  const totalSize = matrixSize + margin * 2;

  // The 3 standard finder patterns are 7x7 modules at top-left, top-right, bottom-left
  const finders = [
    { x: margin, y: margin, size: 7 },
    { x: margin + matrixSize - 7, y: margin, size: 7 },
    { x: margin, y: margin + matrixSize - 7, size: 7 },
  ];

  const isInsideFinder = (r: number, c: number): boolean => {
    return (
      (r < 7 && c < 7) ||
      (r < 7 && c >= matrixSize - 7) ||
      (r >= matrixSize - 7 && c < 7)
    );
  };

  const dots: Array<{ x: number; y: number }> = [];

  for (let r = 0; r < matrixSize; r++) {
    for (let c = 0; c < matrixSize; c++) {
      if (isInsideFinder(r, c)) continue;
      if (data[r * matrixSize + c] === 1) {
        dots.push({
          x: margin + c,
          y: margin + r,
        });
      }
    }
  }

  return {
    matrixSize,
    totalSize,
    margin,
    finders,
    dots,
  };
}

export function hexToRgba(hex: string): { r: number; g: number; b: number; a: number } {
  const clean = String(hex || "#000000").replace("#", "").trim();
  const norm =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(8, clean.length <= 6 ? "F" : "0").slice(0, 8);
  const num = parseInt(norm, 16);
  if (Number.isNaN(num)) return { r: 0, g: 0, b: 0, a: 255 };
  return {
    r: (num >> 24) & 255,
    g: (num >> 16) & 255,
    b: (num >> 8) & 255,
    a: num & 255,
  };
}
