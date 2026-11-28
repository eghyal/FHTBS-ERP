/**
 * Shared Pure Browser/Server Visual Signature Profile & ISO Code128B Barcode Generator.
 * Deterministic per-user visual differentiation (print-safe ink palette, geometric guilloche
 * seal pattern, finder styling, and monogram) combined with scannable 1D Code128B SVG output.
 */

export interface PerUserSignaturePalette {
  id: string;
  label: string;
  primaryInk: string;
  accentRing: string;
  surfaceTint: string;
  borderTint: string;
  badgeBg: string;
  badgeText: string;
}

export const SIGNATURE_SEAL_PALETTES: PerUserSignaturePalette[] = [
  {
    id: "cobalt-sovereign",
    label: "Cobalt Sovereign",
    primaryInk: "#1E3A5F",
    accentRing: "#2563EB",
    surfaceTint: "#EFF6FF",
    borderTint: "#BFDBFE",
    badgeBg: "#1E3A5F",
    badgeText: "#FFFFFF",
  },
  {
    id: "oxide-crimson",
    label: "Oxide Crimson",
    primaryInk: "#7F1D1D",
    accentRing: "#B02524",
    surfaceTint: "#FEF2F2",
    borderTint: "#FECACA",
    badgeBg: "#881337",
    badgeText: "#FFFFFF",
  },
  {
    id: "pine-guard",
    label: "Pine Guard",
    primaryInk: "#14532D",
    accentRing: "#15803D",
    surfaceTint: "#F0FDF4",
    borderTint: "#BBF7D0",
    badgeBg: "#14532D",
    badgeText: "#FFFFFF",
  },
  {
    id: "indigo-cipher",
    label: "Indigo Cipher",
    primaryInk: "#312E81",
    accentRing: "#4F46E5",
    surfaceTint: "#EEF2FF",
    borderTint: "#C7D2FE",
    badgeBg: "#312E81",
    badgeText: "#FFFFFF",
  },
  {
    id: "bronze-matrix",
    label: "Bronze Matrix",
    primaryInk: "#78350F",
    accentRing: "#B45309",
    surfaceTint: "#FFFBEB",
    borderTint: "#FDE68A",
    badgeBg: "#78350F",
    badgeText: "#FFFFFF",
  },
  {
    id: "slate-teal",
    label: "Slate Teal",
    primaryInk: "#134E4A",
    accentRing: "#0F766E",
    surfaceTint: "#F0FDFA",
    borderTint: "#99F6E4",
    badgeBg: "#134E4A",
    badgeText: "#FFFFFF",
  },
  {
    id: "obsidian-plum",
    label: "Obsidian Plum",
    primaryInk: "#581C87",
    accentRing: "#7E22CE",
    surfaceTint: "#FAF5FF",
    borderTint: "#E9D5FF",
    badgeBg: "#581C87",
    badgeText: "#FFFFFF",
  },
  {
    id: "graphite-vault",
    label: "Graphite Vault",
    primaryInk: "#1C1917",
    accentRing: "#44403C",
    surfaceTint: "#F5F5F4",
    borderTint: "#D6D3D1",
    badgeBg: "#1C1917",
    badgeText: "#FFFFFF",
  },
];

export interface PerUserSignatureVisualProfile {
  fingerprint: string;
  shortFingerprint: string;
  palette: PerUserSignaturePalette;
  guillocheVariant: 0 | 1 | 2 | 3;
  phaseAngle: number;
  ringNodes: number;
  finderStyle: "square" | "rounded" | "diamond" | "framed";
  monogram: string;
}

function fnv1aHash32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function extractMonogram(nameOrUsername: string): string {
  const clean = String(nameOrUsername || "")
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .trim();
  if (!clean) return "PJ";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function deriveVisualProfileFromFingerprint(
  signerFingerprint: string,
  signerName?: string,
): PerUserSignatureVisualProfile {
  const seed = String(signerFingerprint || signerName || "ERP-DEFAULT").trim();
  const h1 = fnv1aHash32(seed);
  const h2 = fnv1aHash32(`${seed}:pattern`);
  const h3 = fnv1aHash32(`${seed}:finder`);

  const palette = SIGNATURE_SEAL_PALETTES[h1 % SIGNATURE_SEAL_PALETTES.length];
  const guillocheVariant = (h2 % 4) as 0 | 1 | 2 | 3;
  const phaseAngle = h2 % 360;
  const ringNodes = 8 + (h3 % 9); // 8..16 unique symmetry spokes
  const finderStyles: Array<"square" | "rounded" | "diamond" | "framed"> = [
    "square",
    "rounded",
    "diamond",
    "framed",
  ];
  const finderStyle = finderStyles[h3 % finderStyles.length];
  const normalizedHex = h1.toString(16).toUpperCase().padStart(8, "0");
  const shortFingerprint =
    seed.startsWith("FP-") && seed.length >= 11
      ? `${seed.slice(0, 7)}-${seed.slice(7, 11)}`
      : `FP-${normalizedHex.slice(0, 4)}-${normalizedHex.slice(4, 8)}`;

  return {
    fingerprint: seed,
    shortFingerprint,
    palette,
    guillocheVariant,
    phaseAngle,
    ringNodes,
    finderStyle,
    monogram: extractMonogram(signerName || seed),
  };
}

/**
 * Generates SVG path data for a deterministic geometric guilloche security ring
 * unique to each user's visual signature profile.
 */
export function buildGuillocheSvgPath(
  variant: 0 | 1 | 2 | 3,
  ringNodes: number,
  phaseAngle: number,
  radius = 44,
): string {
  const cx = 50;
  const cy = 50;
  const steps = 96;
  const pts: string[] = [];
  const phaseRad = (phaseAngle * Math.PI) / 180;

  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    let r = radius;
    if (variant === 0) {
      r = radius - 3 + Math.sin(t * ringNodes + phaseRad) * 3.2;
    } else if (variant === 1) {
      r =
        radius -
        2.8 +
        Math.cos(t * ringNodes + phaseRad) * 2.4 +
        Math.sin(t * (ringNodes / 2) - phaseRad) * 1.4;
    } else if (variant === 2) {
      r = radius - 2.5 + (Math.abs(Math.sin(t * (ringNodes / 2) + phaseRad)) * 4 - 2);
    } else {
      r = radius - 3 + Math.sin(t * (ringNodes + 2) + phaseRad) * 2.8;
    }
    const x = +(cx + r * Math.cos(t)).toFixed(2);
    const y = +(cy + r * Math.sin(t)).toFixed(2);
    pts.push(`${i === 0 ? "M" : "L"}${x} ${y}`);
  }
  return `${pts.join(" ")} Z`;
}

// ISO/IEC 15417 Code 128 Set B Bar Width Patterns (indices 0..106)
const CODE128_PATTERNS: string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
  "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
  "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
  "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
  "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412",
  "211214", "211232", "2331112",
];

export interface Code128Bars {
  bars: Array<{ x: number; width: number }>;
  totalModules: number;
  encodedText: string;
}

/**
 * Encodes an ASCII string (codes 32..126) into ISO Code128B module geometry.
 */
export function encodeCode128B(rawText: string): Code128Bars {
  const sanitized = String(rawText || "PJ-SEAL")
    .replace(/[^\x20-\x7E]/g, "")
    .slice(0, 40) || "PJ-SEAL";

  const START_B = 104;
  const STOP = 106;
  const codes: number[] = [START_B];
  let checksum = START_B;

  for (let i = 0; i < sanitized.length; i++) {
    const val = sanitized.charCodeAt(i) - 32;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(STOP);

  const quietZone = 8;
  let x = quietZone;
  const bars: Array<{ x: number; width: number }> = [];

  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code] || CODE128_PATTERNS[0];
    for (let i = 0; i < pattern.length; i++) {
      const w = Number(pattern[i]);
      if (i % 2 === 0) {
        bars.push({ x, width: w });
      }
      x += w;
    }
  }

  return {
    bars,
    totalModules: x + quietZone,
    encodedText: sanitized,
  };
}

export function buildCode128SvgMarkup(
  text: string,
  color = "#1C1917",
  height = 28,
): string {
  const { bars, totalModules } = encodeCode128B(text);
  const safeColor = /^#[0-9A-Fa-f]{3,8}$/.test(color) ? color : "#1C1917";
  const rects = bars
    .map((b) => `<rect x="${b.x}" y="0" width="${b.width}" height="${height}" fill="${safeColor}" />`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModules} ${height}" preserveAspectRatio="none" width="100%" height="${height}">${rects}</svg>`;
}
