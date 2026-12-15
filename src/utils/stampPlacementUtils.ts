export type PageTargetMode = "SINGLE" | "ALL" | "RANGE" | "ODD" | "EVEN" | "CUSTOM";

export type StampElementCategory = "STAMP" | "SIGNATURE" | "DYNAMIC_TEXT" | "WATERMARK";

export interface TargetChecklistState {
  all?: boolean;
  current?: boolean;
  odd?: boolean;
  even?: boolean;
  range?: boolean;
  custom?: boolean;
}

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
  selected_pages?: number[];
  target_checklist?: TargetChecklistState;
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
  placement: Pick<StampPlacementBase, "pageTargetMode" | "applyToAll" | "selected_pages">,
): PageTargetMode {
  if (placement.pageTargetMode) return placement.pageTargetMode;
  if (Array.isArray(placement.selected_pages) && placement.selected_pages.length > 0) {
    return "CUSTOM";
  }
  return placement.applyToAll ? "ALL" : "SINGLE";
}

/**
 * Resolves the concrete list of 1-indexed page numbers targeted by a placement.
 * Ensures union/checklist calculations, clamps to [1..totalPages], and guarantees >= 1 page.
 */
export function resolveEffectiveSelectedPages(
  placement: Pick<
    StampPlacementBase,
    "pageTargetMode" | "applyToAll" | "pageNumber" | "pageRangeSpec" | "selected_pages"
  >,
  totalPages: number,
  currentPage: number = 1,
): number[] {
  const maxPage = Math.max(1, Number(totalPages) || 1);
  const safeCurrent = Math.max(1, Math.min(maxPage, Number(currentPage) || 1));

  // If explicit selected_pages are populated and valid, return sorted unique pages
  if (Array.isArray(placement.selected_pages) && placement.selected_pages.length > 0) {
    const valid = Array.from(
      new Set(
        placement.selected_pages
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= maxPage),
      ),
    ).sort((a, b) => a - b);
    if (valid.length > 0) return valid;
  }

  // Fallback to mode-based evaluation
  const mode = resolveEffectivePageTargetMode(placement);
  switch (mode) {
    case "ALL":
      return Array.from({ length: maxPage }, (_, i) => i + 1);
    case "ODD":
      return Array.from({ length: maxPage }, (_, i) => i + 1).filter((p) => p % 2 === 1);
    case "EVEN":
      return Array.from({ length: maxPage }, (_, i) => i + 1).filter((p) => p % 2 === 0);
    case "RANGE": {
      const parsed = parsePageRangeSpec(placement.pageRangeSpec, maxPage);
      if (parsed.valid && parsed.pages.length > 0) {
        return parsed.pages;
      }
      return [Math.max(1, Math.min(maxPage, Number(placement.pageNumber) || safeCurrent))];
    }
    case "CUSTOM":
    case "SINGLE":
    default:
      return [Math.max(1, Math.min(maxPage, Number(placement.pageNumber) || safeCurrent))];
  }
}

/**
 * Determines whether a placement should appear on a specific 1-indexed page.
 */
export function doesPlacementApplyToPage(
  placement: Pick<
    StampPlacementBase,
    "pageTargetMode" | "applyToAll" | "pageNumber" | "pageRangeSpec" | "selected_pages" | "hidden"
  >,
  pageNum: number,
  totalPages: number,
  includeHidden = false,
): boolean {
  if (!includeHidden && placement.hidden) return false;
  const safePage = Number(pageNum) || 1;
  const pages = resolveEffectiveSelectedPages(placement, totalPages);
  return pages.includes(safePage);
}

/**
 * Counts how many pages in a PDF are targeted by a placement.
 */
export function getTargetPageCount(
  placement: Pick<
    StampPlacementBase,
    "pageTargetMode" | "applyToAll" | "pageNumber" | "pageRangeSpec" | "selected_pages"
  >,
  totalPages: number,
): number {
  return resolveEffectiveSelectedPages(placement, totalPages).length;
}

/**
 * Human-readable concise label for layer badges.
 */
export function describePageTarget(
  placement: Pick<
    StampPlacementBase,
    "pageTargetMode" | "applyToAll" | "pageNumber" | "pageRangeSpec" | "selected_pages"
  >,
  totalPages: number,
): string {
  const maxPage = Math.max(1, Number(totalPages) || 1);
  const pages = resolveEffectiveSelectedPages(placement, maxPage);
  if (pages.length === 0) return "No Pages";
  if (pages.length === maxPage && maxPage > 1) return `All (${maxPage} pg)`;
  if (pages.length === 1) return `Page ${pages[0]}`;
  const allOdd = pages.every((p) => p % 2 === 1) && pages.length === Math.ceil(maxPage / 2);
  if (allOdd && maxPage > 1) return `Odd Pages (${pages.length} pg)`;
  const allEven = pages.every((p) => p % 2 === 0) && pages.length === Math.floor(maxPage / 2);
  if (allEven && maxPage > 1) return `Even Pages (${pages.length} pg)`;
  if (pages.length <= 4) return `Pg ${pages.join(", ")}`;
  return `${pages.length} Pages (${pages.slice(0, 3).join(", ")}…)`;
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
