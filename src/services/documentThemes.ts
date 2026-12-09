import type {
  DocBlock,
  DocPageSetup,
  DocThemeId,
  ParagraphStylePreset,
} from "@/types/workspace";

export interface WordcraftThemeDefinition {
  id: DocThemeId;
  name: string;
  subtitle: string;
  headingFont: string;
  bodyFont: string;
  monoFont: string;
  inkColor: string;
  headingColor: string;
  mutedColor: string;
  accentColor: string;
  accentSoftBg: string;
  borderColor: string;
  tableHeaderBg: string;
  tableHeaderText: string;
  swatchPrimary: string;
  swatchAccent: string;
  swatchBg: string;
}

export const WORDCRAFT_THEMES: Record<DocThemeId, WordcraftThemeDefinition> = {
  CORPORATE_STONE: {
    id: "CORPORATE_STONE",
    name: "Corporate Stone",
    subtitle: "Crisp neutral charcoal & editorial stone",
    headingFont: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
    bodyFont: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
    monoFont: "'JetBrains Mono', ui-monospace, monospace",
    inkColor: "#1c1917",
    headingColor: "#0c0a09",
    mutedColor: "#57534e",
    accentColor: "#292524",
    accentSoftBg: "#f5f5f4",
    borderColor: "#d6d3d1",
    tableHeaderBg: "#1c1917",
    tableHeaderText: "#ffffff",
    swatchPrimary: "#1c1917",
    swatchAccent: "#78716c",
    swatchBg: "#f5f5f4",
  },
  EXECUTIVE_SERIF: {
    id: "EXECUTIVE_SERIF",
    name: "Executive Serif",
    subtitle: "Boardroom Georgia serif & warm bronze",
    headingFont: "Georgia, 'Times New Roman', serif",
    bodyFont: "Georgia, 'Cambria', serif",
    monoFont: "'JetBrains Mono', ui-monospace, monospace",
    inkColor: "#1f1d1a",
    headingColor: "#1c1917",
    mutedColor: "#625b52",
    accentColor: "#92400e",
    accentSoftBg: "#fefce8",
    borderColor: "#d6ccc2",
    tableHeaderBg: "#292524",
    tableHeaderText: "#fef3c7",
    swatchPrimary: "#292524",
    swatchAccent: "#b45309",
    swatchBg: "#faf6f0",
  },
  TECHNICAL_BLUEPRINT: {
    id: "TECHNICAL_BLUEPRINT",
    name: "Technical Spec",
    subtitle: "Engineering slate & cobalt precision",
    headingFont: "'Inter', 'Segoe UI', system-ui, sans-serif",
    bodyFont: "'Inter', 'Segoe UI', system-ui, sans-serif",
    monoFont: "'JetBrains Mono', ui-monospace, monospace",
    inkColor: "#0f172a",
    headingColor: "#0f172a",
    mutedColor: "#475569",
    accentColor: "#1d4ed8",
    accentSoftBg: "#eff6ff",
    borderColor: "#cbd5e1",
    tableHeaderBg: "#1e3a8a",
    tableHeaderText: "#ffffff",
    swatchPrimary: "#0f172a",
    swatchAccent: "#2563eb",
    swatchBg: "#f8fafc",
  },
  MINIMAL_EDITORIAL: {
    id: "MINIMAL_EDITORIAL",
    name: "Minimal Editorial",
    subtitle: "Airy typography & emerald industrial accent",
    headingFont: "'Plus Jakarta Sans', system-ui, sans-serif",
    bodyFont: "'Inter', system-ui, sans-serif",
    monoFont: "'JetBrains Mono', ui-monospace, monospace",
    inkColor: "#18181b",
    headingColor: "#09090b",
    mutedColor: "#52525b",
    accentColor: "#047857",
    accentSoftBg: "#ecfdf5",
    borderColor: "#e4e4e7",
    tableHeaderBg: "#064e3b",
    tableHeaderText: "#ffffff",
    swatchPrimary: "#18181b",
    swatchAccent: "#059669",
    swatchBg: "#fafafa",
  },
  LEGAL_CLASSIC: {
    id: "LEGAL_CLASSIC",
    name: "Legal Classic",
    subtitle: "Formal Times contract typography & double rules",
    headingFont: "'Times New Roman', Georgia, serif",
    bodyFont: "'Times New Roman', Georgia, serif",
    monoFont: "'Courier New', ui-monospace, monospace",
    inkColor: "#111827",
    headingColor: "#000000",
    mutedColor: "#4b5563",
    accentColor: "#374151",
    accentSoftBg: "#f9fafb",
    borderColor: "#9ca3af",
    tableHeaderBg: "#111827",
    tableHeaderText: "#ffffff",
    swatchPrimary: "#000000",
    swatchAccent: "#4b5563",
    swatchBg: "#ffffff",
  },
};

export const WORDCRAFT_THEME_LIST: WordcraftThemeDefinition[] = Object.values(WORDCRAFT_THEMES);

export function getWordcraftTheme(themeId?: DocThemeId | string | null): WordcraftThemeDefinition {
  if (themeId && themeId in WORDCRAFT_THEMES) {
    return WORDCRAFT_THEMES[themeId as DocThemeId];
  }
  return WORDCRAFT_THEMES.CORPORATE_STONE;
}

export interface VisualStyleGalleryItem {
  preset: ParagraphStylePreset;
  label: string;
  shortLabel: string;
  sampleText: string;
  fontSize: number;
  isBold: boolean;
  isItalic: boolean;
  lineHeight: number;
  alignment?: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFY";
  headingLevel?: 1 | 2 | 3;
  textColor?: string;
}

export const VISUAL_STYLES_GALLERY: VisualStyleGalleryItem[] = [
  {
    preset: "NORMAL",
    label: "Normal",
    shortLabel: "Normal",
    sampleText: "AaBbCc",
    fontSize: 12,
    isBold: false,
    isItalic: false,
    lineHeight: 1.6,
    alignment: "LEFT",
  },
  {
    preset: "TITLE",
    label: "Title",
    shortLabel: "Title",
    sampleText: "Title",
    fontSize: 22,
    isBold: true,
    isItalic: false,
    lineHeight: 1.25,
    alignment: "CENTER",
    headingLevel: 1,
  },
  {
    preset: "SUBTITLE",
    label: "Subtitle",
    shortLabel: "Subtitle",
    sampleText: "Subtitle",
    fontSize: 14,
    isBold: false,
    isItalic: true,
    lineHeight: 1.4,
    alignment: "CENTER",
    textColor: "#57534e",
  },
  {
    preset: "HEADING_1",
    label: "Heading 1",
    shortLabel: "H1",
    sampleText: "Heading 1",
    fontSize: 18,
    isBold: true,
    isItalic: false,
    lineHeight: 1.3,
    alignment: "LEFT",
    headingLevel: 1,
  },
  {
    preset: "HEADING_2",
    label: "Heading 2",
    shortLabel: "H2",
    sampleText: "Heading 2",
    fontSize: 15,
    isBold: true,
    isItalic: false,
    lineHeight: 1.35,
    alignment: "LEFT",
    headingLevel: 2,
  },
  {
    preset: "HEADING_3",
    label: "Heading 3",
    shortLabel: "H3",
    sampleText: "Heading 3",
    fontSize: 13,
    isBold: true,
    isItalic: false,
    lineHeight: 1.4,
    alignment: "LEFT",
    headingLevel: 3,
  },
  {
    preset: "QUOTE",
    label: "Quote",
    shortLabel: "Quote",
    sampleText: "“Quote”",
    fontSize: 12,
    isBold: false,
    isItalic: true,
    lineHeight: 1.6,
    alignment: "LEFT",
    textColor: "#44403c",
  },
  {
    preset: "CAPTION",
    label: "Caption",
    shortLabel: "Caption",
    sampleText: "Figure 1",
    fontSize: 10,
    isBold: false,
    isItalic: true,
    lineHeight: 1.4,
    alignment: "CENTER",
    textColor: "#57534e",
  },
];

export function buildStylePatchForPreset(preset: ParagraphStylePreset): Partial<DocBlock> {
  const item =
    VISUAL_STYLES_GALLERY.find((s) => s.preset === preset) || VISUAL_STYLES_GALLERY[0];
  return {
    stylePreset: item.preset,
    fontSize: item.fontSize,
    isBold: item.isBold,
    isItalic: item.isItalic,
    lineHeight: item.lineHeight,
    headingLevel: item.headingLevel,
    ...(item.alignment ? { alignment: item.alignment, align: item.alignment.toLowerCase() as DocBlock["align"] } : {}),
    textColor: item.textColor || undefined,
  };
}

export const DYNAMIC_HEADER_FOOTER_FIELDS = [
  { token: "{PAGE}", label: "Page #", desc: "Current page number" },
  { token: "{NUMPAGES}", label: "Total Pages", desc: "Total page count" },
  { token: "{DOC_CODE}", label: "Doc Code", desc: "Document reference code" },
  { token: "{DOC_TITLE}", label: "Title", desc: "Current document title" },
  { token: "{DATE}", label: "Date", desc: "Formatted date" },
  { token: "{DEPARTMENT}", label: "Dept", desc: "Originating department" },
  { token: "{VERSION}", label: "Version", desc: "Current version number" },
] as const;

export function resolveDynamicHeaderFooterText(
  template: string | undefined | null,
  ctx: {
    pageNumber: number;
    totalPages: number;
    docCode?: string | null;
    docTitle?: string;
    department?: string;
    version?: number;
  }
): string {
  if (!template) return "";
  const today = new Date().toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  return String(template)
    .replace(/\{PAGE\}/gi, String(ctx.pageNumber))
    .replace(/\{NUMPAGES\}/gi, String(ctx.totalPages))
    .replace(/\{DOC_CODE\}/gi, ctx.docCode || "DRAFT")
    .replace(/\{DOC_TITLE\}/gi, ctx.docTitle || "Untitled Document")
    .replace(/\{DATE\}/gi, today)
    .replace(/\{DEPARTMENT\}/gi, ctx.department || "General")
    .replace(/\{VERSION\}/gi, `v${ctx.version || 1}`);
}

export function getNormalizedHeaderColumns(ps: DocPageSetup): { left: string; center: string; right: string } {
  if (ps.headerColumns) {
    return {
      left: ps.headerColumns.left || "",
      center: ps.headerColumns.center || "",
      right: ps.headerColumns.right || "",
    };
  }
  return {
    left: "",
    center: ps.headerText || "",
    right: "",
  };
}

export function getNormalizedFooterColumns(ps: DocPageSetup): { left: string; center: string; right: string } {
  if (ps.footerColumns) {
    return {
      left: ps.footerColumns.left || "",
      center: ps.footerColumns.center || "",
      right: ps.footerColumns.right || "",
    };
  }
  return {
    left: ps.footerText || "",
    center: "",
    right: ps.showPageNumbers ? "Page {PAGE} of {NUMPAGES}" : "",
  };
}

/* ============================================================================
 * SAFE STRUCTURED LATEX / FORMULA PARSER (ZERO dangerouslySetInnerHTML)
 * ==========================================================================*/

const LATEX_SYMBOL_MAP: Record<string, string> = {
  "\\alpha": "α",
  "\\beta": "β",
  "\\gamma": "γ",
  "\\delta": "δ",
  "\\epsilon": "ε",
  "\\varepsilon": "ε",
  "\\zeta": "ζ",
  "\\eta": "η",
  "\\theta": "θ",
  "\\iota": "ι",
  "\\kappa": "κ",
  "\\lambda": "λ",
  "\\mu": "μ",
  "\\nu": "ν",
  "\\xi": "ξ",
  "\\pi": "π",
  "\\rho": "ρ",
  "\\sigma": "σ",
  "\\tau": "τ",
  "\\phi": "φ",
  "\\varphi": "φ",
  "\\chi": "χ",
  "\\psi": "ψ",
  "\\omega": "ω",
  "\\Gamma": "Γ",
  "\\Delta": "Δ",
  "\\Theta": "Θ",
  "\\Lambda": "Λ",
  "\\Pi": "Π",
  "\\Sigma": "Σ",
  "\\Phi": "Φ",
  "\\Psi": "Ψ",
  "\\Omega": "Ω",
  "\\pm": "±",
  "\\mp": "∓",
  "\\times": "×",
  "\\div": "÷",
  "\\cdot": "·",
  "\\leq": "≤",
  "\\le": "≤",
  "\\geq": "≥",
  "\\ge": "≥",
  "\\neq": "≠",
  "\\ne": "≠",
  "\\approx": "≈",
  "\\equiv": "≡",
  "\\propto": "∝",
  "\\infty": "∞",
  "\\partial": "∂",
  "\\nabla": "∇",
  "\\sum": "∑",
  "\\prod": "∏",
  "\\int": "∫",
  "\\oint": "∮",
  "\\to": "→",
  "\\rightarrow": "→",
  "\\leftarrow": "←",
  "\\Rightarrow": "⇒",
  "\\Leftarrow": "⇐",
  "\\leftrightarrow": "↔",
  "\\in": "∈",
  "\\notin": "∉",
  "\\subset": "⊂",
  "\\subseteq": "⊆",
  "\\cup": "∪",
  "\\cap": "∩",
  "\\forall": "∀",
  "\\exists": "∃",
  "\\degree": "°",
  "\\circ": "∘",
  "\\dots": "…",
  "\\cdots": "⋯",
  "\\ldots": "…",
  "\\%": "%",
  "\\,": " ",
  "\\;": " ",
  "\\quad": "  ",
};

export type MathAstNode =
  | { kind: "text"; value: string }
  | { kind: "frac"; num: MathAstNode[]; den: MathAstNode[] }
  | { kind: "sqrt"; body: MathAstNode[] }
  | { kind: "sup"; base: MathAstNode; exp: MathAstNode[] }
  | { kind: "sub"; base: MathAstNode; sub: MathAstNode[] }
  | { kind: "subsup"; base: MathAstNode; sub: MathAstNode[]; exp: MathAstNode[] };

function readBalancedGroup(src: string, startIdx: number): { content: string; nextIdx: number } {
  if (src[startIdx] !== "{") {
    return { content: src[startIdx] || "", nextIdx: Math.min(src.length, startIdx + 1) };
  }
  let depth = 0;
  let i = startIdx;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) {
        return { content: src.slice(startIdx + 1, i), nextIdx: i + 1 };
      }
    }
  }
  return { content: src.slice(startIdx + 1), nextIdx: src.length };
}

export function parseLatexToAst(raw: string): MathAstNode[] {
  const input = String(raw || "").trim();
  if (!input) return [];
  const nodes: MathAstNode[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    // Commands starting with backslash
    if (ch === "\\") {
      const rest = input.slice(i);
      if (rest.startsWith("\\frac")) {
        i += 5;
        while (i < input.length && input[i] === " ") i++;
        const numG = readBalancedGroup(input, i);
        i = numG.nextIdx;
        while (i < input.length && input[i] === " ") i++;
        const denG = readBalancedGroup(input, i);
        i = denG.nextIdx;
        nodes.push({
          kind: "frac",
          num: parseLatexToAst(numG.content),
          den: parseLatexToAst(denG.content),
        });
        continue;
      }
      if (rest.startsWith("\\sqrt")) {
        i += 5;
        while (i < input.length && input[i] === " ") i++;
        const bodyG = readBalancedGroup(input, i);
        i = bodyG.nextIdx;
        nodes.push({
          kind: "sqrt",
          body: parseLatexToAst(bodyG.content),
        });
        continue;
      }
      if (rest.startsWith("\\text")) {
        i += 5;
        while (i < input.length && input[i] === " ") i++;
        const txtG = readBalancedGroup(input, i);
        i = txtG.nextIdx;
        nodes.push({ kind: "text", value: txtG.content });
        continue;
      }

      const cmdMatch = /^\\([a-zA-Z]+|[^a-zA-Z])/.exec(rest);
      if (cmdMatch) {
        const cmd = cmdMatch[0];
        i += cmd.length;
        const mapped = LATEX_SYMBOL_MAP[cmd];
        if (mapped !== undefined) {
          nodes.push({ kind: "text", value: mapped });
        } else {
          nodes.push({ kind: "text", value: cmd.slice(1) });
        }
        continue;
      }
      i++;
      continue;
    }

    // Superscript ^ or Subscript _
    if (ch === "^" || ch === "_") {
      const isSup = ch === "^";
      i++;
      const grp = readBalancedGroup(input, i);
      i = grp.nextIdx;
      const argNodes = parseLatexToAst(grp.content);
      const prev = nodes.pop() || { kind: "text", value: "" };

      if (isSup && prev.kind === "sub") {
        nodes.push({ kind: "subsup", base: prev.base, sub: prev.sub, exp: argNodes });
      } else if (!isSup && prev.kind === "sup") {
        nodes.push({ kind: "subsup", base: prev.base, sub: argNodes, exp: prev.exp });
      } else if (isSup) {
        nodes.push({ kind: "sup", base: prev, exp: argNodes });
      } else {
        nodes.push({ kind: "sub", base: prev, sub: argNodes });
      }
      continue;
    }

    if (ch === "{" || ch === "}") {
      i++;
      continue;
    }

    // Collect plain text chunk until next special character
    let end = i + 1;
    while (
      end < input.length &&
      input[end] !== "\\" &&
      input[end] !== "^" &&
      input[end] !== "_" &&
      input[end] !== "{" &&
      input[end] !== "}"
    ) {
      end++;
    }
    const textChunk = input.slice(i, end);
    // If followed by ^ or _, split last single char as base so x^2 attaches only to x
    if (
      end < input.length &&
      (input[end] === "^" || input[end] === "_") &&
      textChunk.length > 1
    ) {
      nodes.push({ kind: "text", value: textChunk.slice(0, -1) });
      nodes.push({ kind: "text", value: textChunk.slice(-1) });
    } else {
      nodes.push({ kind: "text", value: textChunk });
    }
    i = end;
  }

  return nodes;
}

export function latexToPlainUnicode(raw: string): string {
  const ast = parseLatexToAst(raw);
  const stringify = (list: MathAstNode[]): string =>
    list
      .map((n) => {
        if (n.kind === "text") return n.value;
        if (n.kind === "frac") return `(${stringify(n.num)}) / (${stringify(n.den)})`;
        if (n.kind === "sqrt") return `√(${stringify(n.body)})`;
        if (n.kind === "sup") return `${stringify([n.base])}^(${stringify(n.exp)})`;
        if (n.kind === "sub") return `${stringify([n.base])}_(${stringify(n.sub)})`;
        return `${stringify([n.base])}_(${stringify(n.sub)})^(${stringify(n.exp)})`;
      })
      .join("");
  return stringify(ast).trim();
}
