/**
 * Canonical Stamp Seal Ink Palette & Anonymous QRSig Formatting Helpers
 * Shared identically between browser canvas/UI components and server PDF flattening.
 */

export interface SealInkPalette {
  hex: string;
  r: number;
  g: number;
  b: number;
  r01: number;
  g01: number;
  b01: number;
}

export function hexToRgbBytes(hex: string, fallback = "#1D4ED8"): { r: number; g: number; b: number } {
  const clean = String(hex || fallback).replace("#", "").trim();
  const norm =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(norm, 16);
  if (Number.isNaN(num)) return { r: 29, g: 78, b: 216 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

/**
 * Normalizes a stamp's hex ink color into a scannable, high-contrast QR & seal ink color
 * while preserving the stamp's exact hue.
 */
export function resolveSealInkPalette(inkHex?: string | null): SealInkPalette {
  let { r, g, b } = hexToRgbBytes(inkHex || "#1D4ED8");
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum > 0.36) {
    const scaleFactor = 0.34 / lum;
    r = Math.max(0, Math.min(255, Math.round(r * scaleFactor)));
    g = Math.max(0, Math.min(255, Math.round(g * scaleFactor)));
    b = Math.max(0, Math.min(255, Math.round(b * scaleFactor)));
  }
  const toHex = (v: number) => v.toString(16).padStart(2, "0").toUpperCase();
  return {
    hex: `#${toHex(r)}${toHex(g)}${toHex(b)}`,
    r,
    g,
    b,
    r01: r / 255,
    g01: g / 255,
    b01: b / 255,
  };
}

/**
 * Formats an opaque random QRSig key ID into a clean anonymized code badge
 * (never exposing user names or usernames).
 */
export function formatAnonymousQrSigCode(
  kid?: string | null,
  fallbackLabel = "Ed25519 QRSig",
): string {
  const cleaned = String(kid || "").replace(/^qrsig-/i, "").trim();
  if (!cleaned) return fallbackLabel;
  const hexOnly = cleaned.replace(/[^0-9a-fA-F]/g, "").slice(0, 10).toUpperCase();
  return hexOnly.length >= 6 ? `SIG · ${hexOnly}` : fallbackLabel;
}
