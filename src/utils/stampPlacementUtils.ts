export type PageTargetMode = "SINGLE" | "ALL" | "RANGE" | "ODD" | "EVEN";

export type StampElementCategory = "STAMP" | "SIGNATURE" | "DYNAMIC_TEXT" | "WATERMARK";

export interface DynamicStampMeta {
  label: string;
  subtitle?: string;
  shape: "RECTANGLE" | "DOUBLE_BOX" | "ROUND_SEAL" | "MINIMAL_TAG";
  inkColor: string;
  includeDate?: boolean;
  distressLevel?: number;
  opacity?: number;
}

export interface WatermarkMeta {
  text?: string;
  mode: "SINGLE" | "TILED";
  spacingX?: number; // normalized fraction 0.15..0.6
  spacingY?: number; // normalized fraction 0.15..0.6
  fontSize?: number; // PDF pt 12..96
  color?: string;
}

export interface StampPlacementBase {
  id: string;
  stampId?: string;
  stampName: string;
  stampKind: "CUSTOM_IMAGE" | "PRESET_TEXT";
  elementCategory?: StampElementCategory;
  imageDataUrl: string;
  inkColor?: string;
  xPct: number;
  yPct: number;
  widthPct: number;
  heightPct: number;
  rotation: number;
  opacity: number;
  flipX?: boolean;
  flipY?: boolean;
  pageNumber: number;
  applyToAll: boolean;
  pageTargetMode?: PageTargetMode;
  pageRangeSpec?: string;
  locked?: boolean;
  hidden?: boolean;
  tokenTemplate?: string;
  dynamicMeta?: DynamicStampMeta;
  watermarkMeta?: WatermarkMeta;
}

export interface PageRangeValidation {
  valid: boolean;
  pages: number[];
  error?: string;
}

/**
 * Parses and validates a custom page range specification like "1, 3-5, 8".
 */
export function parsePageRangeSpec(spec: string | undefined, totalPages: number): PageRangeValidation {
  const maxPage = Math.max(1, Number(totalPages) || 1);
  const raw = String(spec || "").trim();
  if (!raw) {
    return { valid: false, pages: [], error: "Enter page numbers, e.g. 1,3-5" };
  }

  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) {
    return { valid: false, pages: [], error: "Enter page numbers, e.g. 1,3-5" };
  }

  const pageSet = new Set<number>();
  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p < 1 || p > maxPage) {
        return { valid: false, pages: [], error: `Page ${p} out of range (1–${maxPage})` };
      }
      pageSet.add(p);
    } else if (/^(\d+)\s*-\s*(\d+)$/.test(part)) {
      const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (!m) continue;
      const start = Number(m[1]);
      const end = Number(m[2]);
      if (start < 1 || end > maxPage || start > end) {
        return {
          valid: false,
          pages: [],
          error: `Range "${part}" invalid (1–${maxPage})`,
        };
      }
      for (let p = start; p <= end; p++) {
        pageSet.add(p);
      }
    } else {
      return { valid: false, pages: [], error: `Invalid syntax "${part}". Use 1,3-5` };
    }
  }

  const pages = Array.from(pageSet).sort((a, b) => a - b);
  return { valid: pages.length > 0, pages };
}

/**
 * Resolves the effective page target mode cleanly while maintaining backward compatibility
 * with legacy placements that only specify `applyToAll` + `pageNumber`.
 */
export function resolveEffectivePageTargetMode(
  placement: Pick<StampPlacementBase, "pageTargetMode" | "applyToAll">,
): PageTargetMode {
  if (placement.pageTargetMode) return placement.pageTargetMode;
  return placement.applyToAll ? "ALL" : "SINGLE";
}

/**
 * Determines whether a placement should appear on a specific 1-indexed page.
 */
export function doesPlacementApplyToPage(
  placement: Pick<
    StampPlacementBase,
    "pageTargetMode" | "applyToAll" | "pageNumber" | "pageRangeSpec" | "hidden"
  >,
  pageNum: number,
  totalPages: number,
  includeHidden = false,
): boolean {
  if (!includeHidden && placement.hidden) return false;
  const mode = resolveEffectivePageTargetMode(placement);
  const safePage = Number(pageNum) || 1;
  switch (mode) {
    case "ALL":
      return true;
    case "ODD":
      return safePage % 2 === 1;
    case "EVEN":
      return safePage % 2 === 0;
    case "RANGE": {
      const parsed = parsePageRangeSpec(placement.pageRangeSpec, Math.max(totalPages, safePage));
      if (!parsed.valid) {
        return safePage === Number(placement.pageNumber || 1);
      }
      return parsed.pages.includes(safePage);
    }
    case "SINGLE":
    default:
      return safePage === Number(placement.pageNumber || 1);
  }
}

/**
 * Counts how many pages in a PDF are targeted by a placement.
 */
export function getTargetPageCount(
  placement: Pick<
    StampPlacementBase,
    "pageTargetMode" | "applyToAll" | "pageNumber" | "pageRangeSpec"
  >,
  totalPages: number,
): number {
  const maxPage = Math.max(1, Number(totalPages) || 1);
  let count = 0;
  for (let p = 1; p <= maxPage; p++) {
    if (doesPlacementApplyToPage(placement, p, maxPage, true)) {
      count++;
    }
  }
  return count;
}

/**
 * Human-readable concise label for layer badges.
 */
export function describePageTarget(
  placement: Pick<
    StampPlacementBase,
    "pageTargetMode" | "applyToAll" | "pageNumber" | "pageRangeSpec"
  >,
  totalPages: number,
): string {
  const mode = resolveEffectivePageTargetMode(placement);
  switch (mode) {
    case "ALL":
      return totalPages > 1 ? `All (${totalPages} pg)` : "All Pages";
    case "ODD":
      return "Odd Pages";
    case "EVEN":
      return "Even Pages";
    case "RANGE":
      return placement.pageRangeSpec?.trim() ? `Pg ${placement.pageRangeSpec.trim()}` : `Page ${placement.pageNumber}`;
    case "SINGLE":
    default:
      return `Page ${placement.pageNumber || 1}`;
  }
}

export interface TokenContext {
  pageNumber?: number;
  totalPages?: number;
  documentCode?: string;
  actorName?: string;
  now?: Date;
}

export function hasDynamicTokens(input?: string | null): boolean {
  if (!input) return false;
  return /\{(DATE|TIME|PAGE|TOTAL_PAGES|DOC_CODE|USER)\}/i.test(input);
}

/**
 * Substitutes Stirling-style dynamic tokens inside stamp/watermark text.
 */
export function resolveStampTokens(template: string, ctx: TokenContext = {}): string {
  if (!template) return "";
  const now = ctx.now || new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const timeStr = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const pageStr = String(Math.max(1, ctx.pageNumber || 1));
  const totalStr = String(Math.max(1, ctx.totalPages || 1));
  const docCode = String(ctx.documentCode || "DRAFT").trim();
  const actor = String(ctx.actorName || "STAFF").trim().toUpperCase();

  return template
    .replace(/\{DATE\}/gi, dateStr)
    .replace(/\{TIME\}/gi, timeStr)
    .replace(/\{PAGE\}/gi, pageStr)
    .replace(/\{TOTAL_PAGES\}/gi, totalStr)
    .replace(/\{DOC_CODE\}/gi, docCode)
    .replace(/\{USER\}/gi, actor);
}
