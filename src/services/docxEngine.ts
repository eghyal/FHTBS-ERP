/**
 * Hybrid DOCX-Native Office & Deterministic PDF Engine (Isomorphic Browser + Server)
 * - Word-like Per-Selection Rich-Text Run Engine (DocTextRun[] splitting, styling & merging)
 * - Table Formula Evaluator V2 (=SUM(ABOVE), =AVERAGE(ABOVE), =COUNT(ABOVE), =MIN(ABOVE), =MAX(ABOVE), =SUM(LEFT), =AVERAGE(LEFT))
 * - OpenXML (.docx) Binary ZIP Package Builder & Round-Trip Parser (ECMA-376 compliant)
 * - Deterministic PDF 1.4 Binary Generator (A4_PORTRAIT / A4_LANDSCAPE / EXECUTIVE_MEMO)
 * - Cryptographic SHA-256 Content Hashing & HMAC-SHA256 Signed Access/Callback Tokens
 */

import type {
  CellFormatType,
  DocBlock,
  DocTableCellMeta,
  DocTableData,
  DocTextRun,
  LayoutPreset,
  OnlyOfficeEditorSession,
  WorkspaceDocument,
} from '../types/workspace.ts';

/* ============================================================================
 * 1. ISOMORPHIC SHA-256 & HMAC-SHA256 CRYPTOGRAPHY
 * ==========================================================================*/

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(n: number, x: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function utf8ToBytes(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLen = data.length * 8;
  const padLen = ((data.length + 9 + 63) & ~63);
  const padded = new Uint8Array(padLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  for (let i = 0; i < padLen; i += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = view.getUint32(i + t * 4, false);
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
      const s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let t = 0; t < 64; t++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function computeSha256Hex(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? utf8ToBytes(input) : input;
  return bytesToHex(sha256Bytes(bytes));
}

export function computeHmacSha256Hex(secret: string, message: string): string {
  const blockSize = 64;
  let keyBytes = utf8ToBytes(secret);
  if (keyBytes.length > blockSize) {
    keyBytes = sha256Bytes(keyBytes);
  }
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(keyBytes);

  const oKeyPad = new Uint8Array(blockSize);
  const iKeyPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    oKeyPad[i] = paddedKey[i] ^ 0x5c;
    iKeyPad[i] = paddedKey[i] ^ 0x36;
  }

  const msgBytes = utf8ToBytes(message);
  const innerInput = new Uint8Array(blockSize + msgBytes.length);
  innerInput.set(iKeyPad);
  innerInput.set(msgBytes, blockSize);
  const innerHash = sha256Bytes(innerInput);

  const outerInput = new Uint8Array(blockSize + innerHash.length);
  outerInput.set(oKeyPad);
  outerInput.set(innerHash, blockSize);
  return bytesToHex(sha256Bytes(outerInput));
}

/* ============================================================================
 * 2. SIGNED ACCESS & CALLBACK TOKENS FOR ONLYOFFICE / FILE STREAMS
 * ==========================================================================*/

function createEphemeralRuntimeSecret(): string {
  const bytes = new Uint8Array(32);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    return bytesToHex(bytes);
  }
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytesToHex(bytes);
}

const EPHEMERAL_RUNTIME_SECRET = createEphemeralRuntimeSecret();

function getDefaultSigningSecret(): string {
  return (typeof process !== 'undefined' && process.env?.JWT_SECRET) || EPHEMERAL_RUNTIME_SECRET;
}

export interface SignedDocTokenPayload {
  docId: string;
  version?: number;
  purpose: 'file' | 'callback' | 'session' | 'pdf';
  userId: string;
  role: string;
  mode: 'edit' | 'view';
  exp: number;
}

function toBase64Url(str: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  }
  return btoa(unescape(encodeURIComponent(str)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64Url(b64url: string): string {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(b64 + pad, 'base64').toString('utf8');
  }
  return decodeURIComponent(escape(atob(b64 + pad)));
}

export function signDocumentAccessToken(
  payload: Omit<SignedDocTokenPayload, 'exp'> & { expiresInMs?: number; exp?: number },
  secret: string = getDefaultSigningSecret()
): string {
  const exp = payload.exp ?? Date.now() + (payload.expiresInMs ?? 15 * 60 * 1000);
  const fullPayload: SignedDocTokenPayload = {
    docId: payload.docId,
    version: payload.version ?? 1,
    purpose: payload.purpose,
    userId: payload.userId,
    role: payload.role,
    mode: payload.mode,
    exp,
  };
  const headerB64 = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'WSD_JWT' }));
  const bodyB64 = toBase64Url(JSON.stringify(fullPayload));
  const sig = computeHmacSha256Hex(secret, `${headerB64}.${bodyB64}`);
  return `${headerB64}.${bodyB64}.${sig}`;
}

export function verifyDocumentAccessToken(
  token: string | undefined | null,
  expectedDocId: string,
  allowedPurposes?: Array<'file' | 'callback' | 'session' | 'pdf'>,
  secret: string = getDefaultSigningSecret()
): { valid: boolean; reason?: string; payload?: SignedDocTokenPayload } {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'Missing signed document token' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'Malformed signed token structure' };
  }
  const [headerB64, bodyB64, sig] = parts;
  const expectedSig = computeHmacSha256Hex(secret, `${headerB64}.${bodyB64}`);
  if (sig !== expectedSig) {
    return { valid: false, reason: 'Invalid token HMAC signature' };
  }
  try {
    const payload = JSON.parse(fromBase64Url(bodyB64)) as SignedDocTokenPayload;
    if (payload.docId !== expectedDocId) {
      return { valid: false, reason: 'Token documentId mismatch' };
    }
    if (typeof payload.exp !== 'number' || Date.now() > payload.exp) {
      return { valid: false, reason: 'Signed token has expired' };
    }
    if (allowedPurposes && allowedPurposes.length > 0 && !allowedPurposes.includes(payload.purpose)) {
      return { valid: false, reason: `Token purpose '${payload.purpose}' not permitted for this endpoint` };
    }
    return { valid: true, payload };
  } catch (err) {
    return { valid: false, reason: 'Failed to decode token payload' };
  }
}

/* ============================================================================
 * 3. PER-WORD / PER-SELECTION RICH-TEXT RUN ENGINE (DocTextRun[])
 * ==========================================================================*/

let runSeq = 0;
function nextRunId(): string {
  runSeq += 1;
  return `run-${Date.now().toString(36)}-${runSeq}`;
}

export function getBlockPlainText(block: DocBlock): string {
  if (block.runs && block.runs.length > 0) {
    return block.runs.map((r) => r.text).join('');
  }
  return block.content || '';
}

export function normalizeBlockRuns(block: DocBlock): DocTextRun[] {
  const baseText = block.content ?? '';
  if (block.runs && Array.isArray(block.runs) && block.runs.length > 0) {
    const runsText = block.runs.map((r) => r.text).join('');
    // If block.content was edited directly via textarea and matches length or differs, reconcile
    if (runsText === baseText || !baseText) {
      return mergeAdjacentRuns(block.runs);
    }
  }
  if (!baseText) return [];
  return [
    {
      id: nextRunId(),
      text: baseText,
      bold: block.isBold,
      italic: block.isItalic,
      underline: block.isUnderline,
      strikethrough: block.isStrikethrough,
      fontSize: block.fontSize,
      color: block.textColor,
      highlight: block.highlightColor,
    },
  ];
}

export function mergeAdjacentRuns(runs: DocTextRun[]): DocTextRun[] {
  const out: DocTextRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const prev = out[out.length - 1];
    if (
      prev &&
      Boolean(prev.bold) === Boolean(run.bold) &&
      Boolean(prev.italic) === Boolean(run.italic) &&
      Boolean(prev.underline) === Boolean(run.underline) &&
      Boolean(prev.strikethrough) === Boolean(run.strikethrough) &&
      (prev.fontSize || undefined) === (run.fontSize || undefined) &&
      (prev.color || undefined) === (run.color || undefined) &&
      (prev.highlight || undefined) === (run.highlight || undefined) &&
      (prev.fontFamily || undefined) === (run.fontFamily || undefined)
    ) {
      prev.text += run.text;
    } else {
      out.push({ ...run, id: run.id || nextRunId() });
    }
  }
  return out;
}

export interface RunStylePatch {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  fontSize?: number;
  color?: string;
  highlight?: string;
  fontFamily?: string;
}

/**
 * Applies character-level / word-level formatting strictly to `[startOffset, endOffset)`
 * within a block's text, preserving all surrounding text runs untouched.
 */
export function applyFormattingToTextRange(
  block: DocBlock,
  startOffset: number,
  endOffset: number,
  patch: RunStylePatch
): { runs: DocTextRun[]; content: string } {
  const currentRuns = normalizeBlockRuns(block);
  const fullText = currentRuns.map((r) => r.text).join('');
  const clampedStart = Math.max(0, Math.min(startOffset, fullText.length));
  const clampedEnd = Math.max(clampedStart, Math.min(endOffset, fullText.length));

  if (clampedStart === clampedEnd) {
    return { runs: currentRuns, content: fullText };
  }

  // Check if all characters in range already have the toggled boolean property
  const segmentsInTarget: DocTextRun[] = [];
  let cursor = 0;
  for (const run of currentRuns) {
    const rStart = cursor;
    const rEnd = cursor + run.text.length;
    cursor = rEnd;
    if (rEnd <= clampedStart || rStart >= clampedEnd) continue;
    segmentsInTarget.push(run);
  }

  const effectivePatch: RunStylePatch = { ...patch };
  if (patch.bold !== undefined && segmentsInTarget.length > 0) {
    const allBold = segmentsInTarget.every((r) => Boolean(r.bold));
    effectivePatch.bold = !allBold;
  }
  if (patch.italic !== undefined && segmentsInTarget.length > 0) {
    const allItalic = segmentsInTarget.every((r) => Boolean(r.italic));
    effectivePatch.italic = !allItalic;
  }
  if (patch.underline !== undefined && segmentsInTarget.length > 0) {
    const allUnderline = segmentsInTarget.every((r) => Boolean(r.underline));
    effectivePatch.underline = !allUnderline;
  }
  if (patch.strikethrough !== undefined && segmentsInTarget.length > 0) {
    const allStrike = segmentsInTarget.every((r) => Boolean(r.strikethrough));
    effectivePatch.strikethrough = !allStrike;
  }

  const nextRuns: DocTextRun[] = [];
  cursor = 0;

  for (const run of currentRuns) {
    const rStart = cursor;
    const rEnd = cursor + run.text.length;
    cursor = rEnd;

    // Completely outside selection
    if (rEnd <= clampedStart || rStart >= clampedEnd) {
      nextRuns.push(run);
      continue;
    }

    // Prefix before selection
    if (rStart < clampedStart) {
      nextRuns.push({
        ...run,
        id: nextRunId(),
        text: run.text.slice(0, clampedStart - rStart),
      });
    }

    // Selected middle slice
    const selSliceStart = Math.max(0, clampedStart - rStart);
    const selSliceEnd = Math.min(run.text.length, clampedEnd - rStart);
    const selectedSliceText = run.text.slice(selSliceStart, selSliceEnd);
    if (selectedSliceText.length > 0) {
      nextRuns.push({
        ...run,
        id: nextRunId(),
        text: selectedSliceText,
        bold: effectivePatch.bold !== undefined ? effectivePatch.bold : run.bold,
        italic: effectivePatch.italic !== undefined ? effectivePatch.italic : run.italic,
        underline: effectivePatch.underline !== undefined ? effectivePatch.underline : run.underline,
        strikethrough:
          effectivePatch.strikethrough !== undefined ? effectivePatch.strikethrough : run.strikethrough,
        fontSize: effectivePatch.fontSize !== undefined ? effectivePatch.fontSize : run.fontSize,
        color: effectivePatch.color !== undefined ? effectivePatch.color : run.color,
        highlight: effectivePatch.highlight !== undefined ? effectivePatch.highlight : run.highlight,
        fontFamily: effectivePatch.fontFamily !== undefined ? effectivePatch.fontFamily : run.fontFamily,
      });
    }

    // Suffix after selection
    if (rEnd > clampedEnd) {
      nextRuns.push({
        ...run,
        id: nextRunId(),
        text: run.text.slice(clampedEnd - rStart),
      });
    }
  }

  const merged = mergeAdjacentRuns(nextRuns);
  return {
    runs: merged,
    content: merged.map((r) => r.text).join(''),
  };
}

/**
 * Reconciles a plain-text edit (e.g. from textarea typing) with existing DocTextRun[]
 * so character-level formatting on unchanged words is preserved.
 */
export function reconcileRunsWithEditedText(
  existingRuns: DocTextRun[] | undefined,
  newText: string
): DocTextRun[] | undefined {
  if (!existingRuns || existingRuns.length === 0) return undefined;
  const oldText = existingRuns.map((r) => r.text).join('');
  if (oldText === newText) return existingRuns;
  if (!newText) return [];

  // Find common prefix and common suffix between oldText and newText
  let prefixLen = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (prefixLen < minLen && oldText[prefixLen] === newText[prefixLen]) {
    prefixLen++;
  }

  let oldSuffixIdx = oldText.length;
  let newSuffixIdx = newText.length;
  while (
    oldSuffixIdx > prefixLen &&
    newSuffixIdx > prefixLen &&
    oldText[oldSuffixIdx - 1] === newText[newSuffixIdx - 1]
  ) {
    oldSuffixIdx--;
    newSuffixIdx--;
  }

  const insertedText = newText.slice(prefixLen, newSuffixIdx);
  const resultRuns: DocTextRun[] = [];
  let cursor = 0;
  let insertedPlaced = false;

  for (const run of existingRuns) {
    const rStart = cursor;
    const rEnd = cursor + run.text.length;
    cursor = rEnd;

    // Keep portion before prefixLen
    if (rStart < prefixLen) {
      const keepEnd = Math.min(rEnd, prefixLen);
      resultRuns.push({
        ...run,
        id: nextRunId(),
        text: run.text.slice(0, keepEnd - rStart),
      });
    }

    // Insert new text inheriting style of the run at prefixLen
    if (!insertedPlaced && prefixLen >= rStart && prefixLen <= rEnd) {
      if (insertedText.length > 0) {
        resultRuns.push({
          ...run,
          id: nextRunId(),
          text: insertedText,
        });
      }
      insertedPlaced = true;
    }

    // Keep portion after oldSuffixIdx
    if (rEnd > oldSuffixIdx) {
      const keepStart = Math.max(rStart, oldSuffixIdx);
      resultRuns.push({
        ...run,
        id: nextRunId(),
        text: run.text.slice(keepStart - rStart),
      });
    }
  }

  if (!insertedPlaced && insertedText.length > 0) {
    const baseStyle = existingRuns[existingRuns.length - 1] || {};
    resultRuns.push({
      ...baseStyle,
      id: nextRunId(),
      text: insertedText,
    });
  }

  return mergeAdjacentRuns(resultRuns);
}

/* ============================================================================
 * 4. GRIDCRAFT SPREADSHEET ENGINE V3 (A1 COORDS, RANGES, AST & MUTATIONS)
 * ==========================================================================*/

export function colIndexToLetter(colIndex: number): string {
  let n = Math.max(0, Math.floor(colIndex));
  let s = '';
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s || 'A';
}

export function letterToColIndex(letters: string): number {
  const clean = String(letters || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (!clean) return 0;
  let result = 0;
  for (let i = 0; i < clean.length; i++) {
    result = result * 26 + (clean.charCodeAt(i) - 64);
  }
  return Math.max(0, result - 1);
}

export function formatA1Coord(rowIndex: number, colIndex: number): string {
  return `${colIndexToLetter(colIndex)}${Math.max(1, Math.floor(rowIndex) + 1)}`;
}

export function parseA1Coord(ref: string): { r: number; c: number; absCol?: boolean; absRow?: boolean } | null {
  const match = String(ref || '')
    .trim()
    .toUpperCase()
    .match(/^(\$?)([A-Z]{1,3})(\$?)([1-9]\d*)$/);
  if (!match) return null;
  const colIdx = letterToColIndex(match[2]);
  const rowIdx = parseInt(match[4], 10) - 1;
  if (!Number.isFinite(colIdx) || !Number.isFinite(rowIdx) || rowIdx < 0) return null;
  return {
    r: rowIdx,
    c: colIdx,
    absCol: match[1] === '$',
    absRow: match[3] === '$',
  };
}

export function normalizeCellRange(
  a: { r: number; c: number },
  b: { r: number; c: number }
): { r1: number; c1: number; r2: number; c2: number } {
  return {
    r1: Math.min(a.r, b.r),
    c1: Math.min(a.c, b.c),
    r2: Math.max(a.r, b.r),
    c2: Math.max(a.c, b.c),
  };
}

export function formatRangeCoord(
  a: { r: number; c: number },
  b?: { r: number; c: number } | null
): string {
  if (!b || (a.r === b.r && a.c === b.c)) {
    return formatA1Coord(a.r, a.c);
  }
  const norm = normalizeCellRange(a, b);
  return `${formatA1Coord(norm.r1, norm.c1)}:${formatA1Coord(norm.r2, norm.c2)}`;
}

export function parseSpreadsheetNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (!str || str.startsWith('=') || str.startsWith('#')) return null;

  const isPercent = str.endsWith('%');
  const stripped = str.replace(/[^\d.,-]/g, '').trim();
  if (!stripped || stripped === '-' || stripped === '.' || stripped === ',') return null;

  const dotParts = stripped.split('.');
  const commaParts = stripped.split(',');
  let normalized = stripped;

  if (stripped.includes('.') && stripped.includes(',')) {
    const lastDot = stripped.lastIndexOf('.');
    const lastComma = stripped.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Indonesian / European: 1.250.000,50
      normalized = stripped.replace(/\./g, '').replace(',', '.');
    } else {
      // US / International: 1,250,000.50
      normalized = stripped.replace(/,/g, '');
    }
  } else if (dotParts.length > 2) {
    // Multiple dots: 1.250.000
    normalized = stripped.replace(/\./g, '');
  } else if (dotParts.length === 2 && dotParts[1].length === 3 && dotParts[0].replace('-', '').length >= 1) {
    // Single dot with 3 trailing digits in IDR context: 250.000 -> 250000
    normalized = stripped.replace(/\./g, '');
  } else if (commaParts.length > 2) {
    normalized = stripped.replace(/,/g, '');
  } else if (commaParts.length === 2) {
    if (commaParts[1].length === 3 && commaParts[0].replace('-', '').length >= 1 && str.includes('$')) {
      normalized = stripped.replace(/,/g, '');
    } else {
      normalized = stripped.replace(',', '.');
    }
  }

  const num = parseFloat(normalized);
  if (!Number.isFinite(num)) return null;
  return isPercent ? num / 100 : num;
}

type FormulaVal = number | string | boolean | FormulaVal[];

interface FormulaToken {
  type: 'NUM' | 'STR' | 'IDENT' | 'OP' | 'LPAREN' | 'RPAREN' | 'COMMA' | 'COLON';
  value: string;
}

function tokenizeFormula(expr: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let s = '';
      while (i < len && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < len) {
          i++;
        }
        s += expr[i++];
      }
      i++; // skip closing quote
      tokens.push({ type: 'STR', value: s });
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')' });
      i++;
      continue;
    }
    if (ch === ',' || ch === ';') {
      tokens.push({ type: 'COMMA', value: ',' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'COLON', value: ':' });
      i++;
      continue;
    }
    const twoChar = expr.slice(i, i + 2);
    if (twoChar === '<=' || twoChar === '>=' || twoChar === '<>' || twoChar === '!=' || twoChar === '==') {
      tokens.push({ type: 'OP', value: twoChar === '!=' ? '<>' : twoChar === '==' ? '=' : twoChar });
      i += 2;
      continue;
    }
    if ('+-*/^%=<>!&'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && i + 1 < len && /\d/.test(expr[i + 1]))) {
      let numStr = '';
      while (i < len && /[\d.]/.test(expr[i])) {
        numStr += expr[i++];
      }
      tokens.push({ type: 'NUM', value: numStr });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let id = '';
      while (i < len && /[A-Za-z0-9_$.]/.test(expr[i])) {
        id += expr[i++];
      }
      tokens.push({ type: 'IDENT', value: id });
      continue;
    }
    throw new Error('#ERR!');
  }
  return tokens;
}

function flattenFormulaValues(vals: FormulaVal[]): Array<number | string | boolean> {
  const out: Array<number | string | boolean> = [];
  for (const v of vals) {
    if (Array.isArray(v)) {
      out.push(...flattenFormulaValues(v));
    } else {
      out.push(v);
    }
  }
  return out;
}

function toNumericList(vals: FormulaVal[]): number[] {
  const flat = flattenFormulaValues(vals);
  const nums: number[] = [];
  for (const item of flat) {
    if (typeof item === 'number' && Number.isFinite(item)) {
      nums.push(item);
    } else if (typeof item === 'string') {
      if (item.startsWith('#')) throw new Error(item);
      const parsed = parseSpreadsheetNumber(item);
      if (parsed !== null) nums.push(parsed);
    } else if (typeof item === 'boolean') {
      nums.push(item ? 1 : 0);
    }
  }
  return nums;
}

function coerceToNumber(val: FormulaVal): number {
  if (Array.isArray(val)) {
    return val.length > 0 ? coerceToNumber(val[0]) : 0;
  }
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'string') {
    if (val.startsWith('#')) throw new Error(val);
    const n = parseSpreadsheetNumber(val);
    return n !== null ? n : 0;
  }
  return 0;
}

function coerceToString(val: FormulaVal): string {
  if (Array.isArray(val)) {
    return val.length > 0 ? coerceToString(val[0]) : '';
  }
  if (typeof val === 'string') return val;
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '#ERR!';
    return String(val);
  }
  return '';
}

function coerceToBoolean(val: FormulaVal): boolean {
  if (Array.isArray(val)) return val.length > 0 ? coerceToBoolean(val[0]) : false;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const up = val.trim().toUpperCase();
    if (up === 'TRUE' || up === 'YES' || up === '1') return true;
    if (up === 'FALSE' || up === 'NO' || up === '0' || up === '') return false;
    return true;
  }
  return false;
}

function evaluateCellRawValue(
  r: number,
  c: number,
  tableData: DocTableData,
  visited: Set<string>
): number | string {
  const key = `${r}-${c}`;
  if (visited.has(key)) {
    throw new Error('#CYCLE!');
  }
  const rows = tableData.rows || [];
  const raw = rows[r]?.[c];
  if (raw === undefined || raw === null || raw === '') return '';
  const str = String(raw).trim();
  if (!str.startsWith('=')) {
    const num = parseSpreadsheetNumber(str);
    return num !== null ? num : str;
  }
  const nextVisited = new Set(visited);
  nextVisited.add(key);
  const res = evaluateFormulaInternal(str, r, c, tableData, nextVisited);
  if (typeof res === 'string' && res.startsWith('#')) {
    throw new Error(res);
  }
  if (typeof res === 'number') return res;
  if (typeof res === 'boolean') return res ? 1 : 0;
  const parsed = parseSpreadsheetNumber(String(res));
  return parsed !== null ? parsed : String(res);
}

function evaluateFormulaInternal(
  formula: string,
  rowIndex: number,
  colIndex: number,
  tableData: DocTableData,
  visited: Set<string>
): number | string | boolean {
  const body = formula.trim().replace(/^=/, '').trim();
  if (!body) return '';

  const tokens = tokenizeFormula(body);
  if (tokens.length === 0) return '';

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const getAboveRange = (): FormulaVal[] => {
    const list: FormulaVal[] = [];
    for (let r = 0; r < rowIndex; r++) {
      list.push(evaluateCellRawValue(r, colIndex, tableData, visited));
    }
    return list;
  };

  const getLeftRange = (): FormulaVal[] => {
    const list: FormulaVal[] = [];
    for (let c = 0; c < colIndex; c++) {
      list.push(evaluateCellRawValue(rowIndex, c, tableData, visited));
    }
    return list;
  };

  const getRangeValues = (startRef: string, endRef: string): FormulaVal[] => {
    const a = parseA1Coord(startRef);
    const b = parseA1Coord(endRef);
    if (!a || !b) throw new Error('#REF!');
    const norm = normalizeCellRange(a, b);
    const out: FormulaVal[] = [];
    for (let r = norm.r1; r <= norm.r2; r++) {
      for (let c = norm.c1; c <= norm.c2; c++) {
        if (r === rowIndex && c === colIndex) {
          throw new Error('#CYCLE!');
        }
        out.push(evaluateCellRawValue(r, c, tableData, visited));
      }
    }
    return out;
  };

  const callFunction = (fnName: string, args: FormulaVal[]): FormulaVal => {
    const name = fnName.toUpperCase();
    switch (name) {
      case 'SUM': {
        const nums = toNumericList(args);
        return nums.reduce((a, b) => a + b, 0);
      }
      case 'AVERAGE':
      case 'AVG': {
        const nums = toNumericList(args);
        if (nums.length === 0) return 0;
        return nums.reduce((a, b) => a + b, 0) / nums.length;
      }
      case 'COUNT': {
        return toNumericList(args).length;
      }
      case 'COUNTA': {
        const flat = flattenFormulaValues(args);
        return flat.filter((v) => String(v ?? '').trim() !== '').length;
      }
      case 'MIN': {
        const nums = toNumericList(args);
        return nums.length === 0 ? 0 : Math.min(...nums);
      }
      case 'MAX': {
        const nums = toNumericList(args);
        return nums.length === 0 ? 0 : Math.max(...nums);
      }
      case 'PRODUCT': {
        const nums = toNumericList(args);
        return nums.length === 0 ? 0 : nums.reduce((a, b) => a * b, 1);
      }
      case 'MEDIAN': {
        const nums = toNumericList(args).sort((a, b) => a - b);
        if (nums.length === 0) return 0;
        const mid = Math.floor(nums.length / 2);
        return nums.length % 2 !== 0 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
      }
      case 'ABS': {
        return Math.abs(coerceToNumber(args[0] ?? 0));
      }
      case 'ROUND': {
        const val = coerceToNumber(args[0] ?? 0);
        const digits = args.length > 1 ? Math.round(coerceToNumber(args[1])) : 0;
        const factor = Math.pow(10, digits);
        return Math.round(val * factor) / factor;
      }
      case 'ROUNDUP':
      case 'CEIL': {
        const val = coerceToNumber(args[0] ?? 0);
        const digits = args.length > 1 ? Math.round(coerceToNumber(args[1])) : 0;
        const factor = Math.pow(10, digits);
        return Math.ceil(val * factor) / factor;
      }
      case 'ROUNDDOWN':
      case 'FLOOR': {
        const val = coerceToNumber(args[0] ?? 0);
        const digits = args.length > 1 ? Math.round(coerceToNumber(args[1])) : 0;
        const factor = Math.pow(10, digits);
        return Math.floor(val * factor) / factor;
      }
      case 'IF': {
        const cond = coerceToBoolean(args[0] ?? false);
        const whenTrue = args[1] ?? 0;
        const whenFalse = args[2] ?? 0;
        return Array.isArray(cond ? whenTrue : whenFalse)
          ? (cond ? whenTrue : whenFalse)[0] ?? ''
          : cond
          ? whenTrue
          : whenFalse;
      }
      case 'AND': {
        const flat = flattenFormulaValues(args);
        return flat.length > 0 && flat.every((v) => coerceToBoolean(v));
      }
      case 'OR': {
        const flat = flattenFormulaValues(args);
        return flat.some((v) => coerceToBoolean(v));
      }
      case 'NOT': {
        return !coerceToBoolean(args[0] ?? false);
      }
      case 'CONCAT':
      case 'CONCATENATE': {
        return flattenFormulaValues(args)
          .map((v) => coerceToString(v))
          .join('');
      }
      default:
        throw new Error('#NAME?');
    }
  };

  function parseComparison(): FormulaVal {
    let left = parseAdditive();
    while (peek() && peek().type === 'OP' && ['=', '<>', '<', '>', '<=', '>='].includes(peek().value)) {
      const op = consume().value;
      const right = parseAdditive();
      const lNum = typeof left === 'number' ? left : parseSpreadsheetNumber(coerceToString(left));
      const rNum = typeof right === 'number' ? right : parseSpreadsheetNumber(coerceToString(right));
      if (lNum !== null && rNum !== null) {
        if (op === '=') left = lNum === rNum;
        else if (op === '<>') left = lNum !== rNum;
        else if (op === '<') left = lNum < rNum;
        else if (op === '>') left = lNum > rNum;
        else if (op === '<=') left = lNum <= rNum;
        else if (op === '>=') left = lNum >= rNum;
      } else {
        const lStr = coerceToString(left).toLowerCase();
        const rStr = coerceToString(right).toLowerCase();
        if (op === '=') left = lStr === rStr;
        else if (op === '<>') left = lStr !== rStr;
        else if (op === '<') left = lStr < rStr;
        else if (op === '>') left = lStr > rStr;
        else if (op === '<=') left = lStr <= rStr;
        else if (op === '>=') left = lStr >= rStr;
      }
    }
    return left;
  }

  function parseAdditive(): FormulaVal {
    let left = parseMultiplicative();
    while (peek() && peek().type === 'OP' && ['+', '-', '&'].includes(peek().value)) {
      const op = consume().value;
      const right = parseMultiplicative();
      if (op === '&') {
        left = coerceToString(left) + coerceToString(right);
      } else if (op === '+') {
        left = coerceToNumber(left) + coerceToNumber(right);
      } else {
        left = coerceToNumber(left) - coerceToNumber(right);
      }
    }
    return left;
  }

  function parseMultiplicative(): FormulaVal {
    let left = parsePower();
    while (peek() && peek().type === 'OP' && ['*', '/'].includes(peek().value)) {
      const op = consume().value;
      const right = parsePower();
      const rVal = coerceToNumber(right);
      if (op === '*') {
        left = coerceToNumber(left) * rVal;
      } else {
        if (rVal === 0) throw new Error('#DIV/0!');
        left = coerceToNumber(left) / rVal;
      }
    }
    return left;
  }

  function parsePower(): FormulaVal {
    let left = parseUnary();
    while (peek() && peek().type === 'OP' && peek().value === '^') {
      consume();
      const right = parseUnary();
      left = Math.pow(coerceToNumber(left), coerceToNumber(right));
    }
    return left;
  }

  function parseUnary(): FormulaVal {
    if (peek() && peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const val = parseUnary();
      return op === '-' ? -coerceToNumber(val) : coerceToNumber(val);
    }
    let primary = parsePrimary();
    while (peek() && peek().type === 'OP' && peek().value === '%') {
      consume();
      primary = coerceToNumber(primary) / 100;
    }
    return primary;
  }

  function parsePrimary(): FormulaVal {
    const tok = peek();
    if (!tok) throw new Error('#ERR!');

    if (tok.type === 'NUM') {
      consume();
      const n = parseFloat(tok.value);
      if (!Number.isFinite(n)) throw new Error('#ERR!');
      return n;
    }

    if (tok.type === 'STR') {
      consume();
      return tok.value;
    }

    if (tok.type === 'LPAREN') {
      consume();
      const val = parseComparison();
      if (!peek() || peek().type !== 'RPAREN') throw new Error('#ERR!');
      consume();
      return val;
    }

    if (tok.type === 'IDENT') {
      consume();
      const ident = tok.value.toUpperCase();

      // Function call: IDENT(...)
      if (peek() && peek().type === 'LPAREN') {
        consume(); // '('
        const args: FormulaVal[] = [];
        if (peek() && peek().type !== 'RPAREN') {
          while (true) {
            args.push(parseComparison());
            if (peek() && peek().type === 'COMMA') {
              consume();
              continue;
            }
            break;
          }
        }
        if (!peek() || peek().type !== 'RPAREN') throw new Error('#ERR!');
        consume(); // ')'
        return callFunction(ident, args);
      }

      // Range: A1:B5
      if (peek() && peek().type === 'COLON') {
        consume(); // ':'
        const endTok = consume();
        if (!endTok || endTok.type !== 'IDENT') throw new Error('#REF!');
        return getRangeValues(ident, endTok.value);
      }

      if (ident === 'ABOVE') return getAboveRange();
      if (ident === 'LEFT') return getLeftRange();
      if (ident === 'TRUE') return true;
      if (ident === 'FALSE') return false;
      if (ident === 'PI') return Math.PI;

      const coord = parseA1Coord(ident);
      if (coord) {
        if (coord.r === rowIndex && coord.c === colIndex) {
          throw new Error('#CYCLE!');
        }
        return evaluateCellRawValue(coord.r, coord.c, tableData, visited);
      }

      throw new Error('#NAME?');
    }

    throw new Error('#ERR!');
  }

  const result = parseComparison();
  if (pos < tokens.length) {
    throw new Error('#ERR!');
  }
  if (Array.isArray(result)) {
    const nums = toNumericList(result);
    return nums.reduce((a, b) => a + b, 0);
  }
  return result;
}

export function evaluateTableFormula(
  formula: string,
  rowIndex: number,
  colIndex: number,
  tableData: DocTableData
): string {
  if (!formula || typeof formula !== 'string' || !formula.trim().startsWith('=')) {
    return formula;
  }

  try {
    const visited = new Set<string>([`${rowIndex}-${colIndex}`]);
    const res = evaluateFormulaInternal(formula, rowIndex, colIndex, tableData, visited);
    const cellFormat = tableData.cellFormats?.[`${rowIndex}-${colIndex}`];

    if (typeof res === 'number') {
      if (!Number.isFinite(res)) return '#ERR!';
      const formattedRaw = Number.isInteger(res)
        ? res.toLocaleString('id-ID')
        : res.toLocaleString('id-ID', { maximumFractionDigits: 2 });
      if (cellFormat && cellFormat !== 'TEXT') {
        return formatCellValue(String(res), cellFormat);
      }
      return formattedRaw;
    }
    if (typeof res === 'boolean') {
      return res ? 'TRUE' : 'FALSE';
    }
    return String(res);
  } catch (err: any) {
    const msg = typeof err?.message === 'string' && err.message.startsWith('#') ? err.message : '#ERR!';
    return msg;
  }
}

export function computeRangeTelemetry(
  tableData: DocTableData,
  anchor: { r: number; c: number } | null,
  focus?: { r: number; c: number } | null
): {
  coordLabel: string;
  cellCount: number;
  nonEmptyCount: number;
  numericCount: number;
  sum: number;
  avg: number;
  min: number;
  max: number;
} | null {
  if (!anchor) return null;
  const effFocus = focus || anchor;
  const norm = normalizeCellRange(anchor, effFocus);
  const rows = tableData.rows || [];
  let cellCount = 0;
  let nonEmptyCount = 0;
  const nums: number[] = [];

  for (let r = norm.r1; r <= norm.r2; r++) {
    for (let c = norm.c1; c <= norm.c2; c++) {
      if (tableData.cellMeta?.[`${r}-${c}`]?.hidden) continue;
      cellCount++;
      const raw = String(rows[r]?.[c] ?? '').trim();
      if (!raw) continue;
      nonEmptyCount++;
      const evaluated = raw.startsWith('=')
        ? evaluateTableFormula(raw, r, c, tableData)
        : raw;
      const num = parseSpreadsheetNumber(evaluated);
      if (num !== null) nums.push(num);
    }
  }

  const sum = nums.reduce((a, b) => a + b, 0);
  const avg = nums.length > 0 ? sum / nums.length : 0;
  const min = nums.length > 0 ? Math.min(...nums) : 0;
  const max = nums.length > 0 ? Math.max(...nums) : 0;

  return {
    coordLabel: formatRangeCoord(anchor, effFocus),
    cellCount,
    nonEmptyCount,
    numericCount: nums.length,
    sum,
    avg,
    min,
    max,
  };
}

export function shiftFormulaCoordinates(
  formula: string,
  axis: 'row' | 'col',
  atIndex: number,
  delta: 1 | -1
): string {
  if (!formula || typeof formula !== 'string' || !formula.trim().startsWith('=')) {
    return formula;
  }
  return formula.replace(/(\$?)([A-Z]{1,3})(\$?)([1-9]\d*)/gi, (full, dollarCol, colLetters, dollarRow, rowDigits) => {
    const c = letterToColIndex(colLetters);
    const r = parseInt(rowDigits, 10) - 1;
    if (axis === 'row') {
      if (dollarRow === '$') return full;
      if (delta === 1 && r >= atIndex) {
        return `${dollarCol}${colLetters.toUpperCase()}${dollarRow}${r + 2}`;
      }
      if (delta === -1) {
        if (r === atIndex) return '#REF!';
        if (r > atIndex) return `${dollarCol}${colLetters.toUpperCase()}${dollarRow}${r}`;
      }
      return full;
    } else {
      if (dollarCol === '$') return full;
      if (delta === 1 && c >= atIndex) {
        return `${dollarCol}${colIndexToLetter(c + 1)}${dollarRow}${rowDigits}`;
      }
      if (delta === -1) {
        if (c === atIndex) return '#REF!';
        if (c > atIndex) return `${dollarCol}${colIndexToLetter(c - 1)}${dollarRow}${rowDigits}`;
      }
      return full;
    }
  });
}

export function insertTableRowAt(
  td: DocTableData,
  targetRow: number,
  position: 'above' | 'below'
): DocTableData {
  const colCount = Math.max(1, td.headers?.length || td.rows?.[0]?.length || 1);
  const insertIdx = Math.max(0, Math.min(td.rows.length, position === 'above' ? targetRow : targetRow + 1));
  const emptyRow = Array.from({ length: colCount }, () => '');

  const shiftedRows = td.rows.map((row) =>
    row.map((cell) => shiftFormulaCoordinates(cell, 'row', insertIdx, 1))
  );
  const nextRows = [...shiftedRows.slice(0, insertIdx), emptyRow, ...shiftedRows.slice(insertIdx)];

  const nextRowHeights = td.rowHeights ? [...td.rowHeights] : [];
  if (nextRowHeights.length > 0) {
    nextRowHeights.splice(insertIdx, 0, 36);
  }

  const nextFormats: Record<string, CellFormatType> = {};
  if (td.cellFormats) {
    for (const [k, v] of Object.entries(td.cellFormats)) {
      const [rStr, cStr] = k.split('-');
      const r = parseInt(rStr, 10);
      const c = parseInt(cStr, 10);
      const nextR = r >= insertIdx ? r + 1 : r;
      nextFormats[`${nextR}-${c}`] = v;
      // Inherit column format on inserted row from reference row
      if (r === targetRow) {
        nextFormats[`${insertIdx}-${c}`] = v;
      }
    }
  }

  const nextMeta: Record<string, DocTableCellMeta> = {};
  if (td.cellMeta) {
    for (const [k, v] of Object.entries(td.cellMeta)) {
      const [rStr, cStr] = k.split('-');
      const r = parseInt(rStr, 10);
      const c = parseInt(cStr, 10);
      const nextR = r >= insertIdx ? r + 1 : r;
      nextMeta[`${nextR}-${c}`] = { ...v };
    }
  }

  return {
    ...td,
    rows: nextRows,
    rowHeights: nextRowHeights.length > 0 ? nextRowHeights : td.rowHeights,
    cellFormats: nextFormats,
    cellMeta: nextMeta,
  };
}

export function deleteTableRowAt(td: DocTableData, targetRow: number): DocTableData {
  if (!td.rows || td.rows.length <= 1) return td;
  const delIdx = Math.max(0, Math.min(td.rows.length - 1, targetRow));
  const filteredRows = td.rows
    .filter((_, idx) => idx !== delIdx)
    .map((row) => row.map((cell) => shiftFormulaCoordinates(cell, 'row', delIdx, -1)));

  const nextRowHeights = td.rowHeights ? td.rowHeights.filter((_, idx) => idx !== delIdx) : undefined;

  const nextFormats: Record<string, CellFormatType> = {};
  if (td.cellFormats) {
    for (const [k, v] of Object.entries(td.cellFormats)) {
      const [rStr, cStr] = k.split('-');
      const r = parseInt(rStr, 10);
      const c = parseInt(cStr, 10);
      if (r === delIdx) continue;
      const nextR = r > delIdx ? r - 1 : r;
      nextFormats[`${nextR}-${c}`] = v;
    }
  }

  const nextMeta: Record<string, DocTableCellMeta> = {};
  if (td.cellMeta) {
    for (const [k, v] of Object.entries(td.cellMeta)) {
      const [rStr, cStr] = k.split('-');
      const r = parseInt(rStr, 10);
      const c = parseInt(cStr, 10);
      if (r === delIdx) continue;
      const nextR = r > delIdx ? r - 1 : r;
      // Clear merge spans if a deleted row intersected a merged block
      const cleanMeta = { ...v };
      delete cleanMeta.hidden;
      delete cleanMeta.rowSpan;
      delete cleanMeta.colSpan;
      nextMeta[`${nextR}-${c}`] = cleanMeta;
    }
  }

  return {
    ...td,
    rows: filteredRows,
    rowHeights: nextRowHeights,
    cellFormats: nextFormats,
    cellMeta: nextMeta,
  };
}

export function insertTableColumnAt(
  td: DocTableData,
  targetCol: number,
  position: 'left' | 'right',
  defaultLabelPrefix = 'Column'
): DocTableData {
  const colCount = td.headers.length;
  const insertIdx = Math.max(0, Math.min(colCount, position === 'left' ? targetCol : targetCol + 1));
  const newHeader = `${defaultLabelPrefix} ${colIndexToLetter(insertIdx)}`;
  const nextHeaders = [...td.headers.slice(0, insertIdx), newHeader, ...td.headers.slice(insertIdx)];

  const shiftedRows = td.rows.map((row) => {
    const updated = row.map((cell) => shiftFormulaCoordinates(cell, 'col', insertIdx, 1));
    return [...updated.slice(0, insertIdx), '', ...updated.slice(insertIdx)];
  });

  const nextColWidths = td.colWidths ? [...td.colWidths] : [];
  if (nextColWidths.length > 0) {
    nextColWidths.splice(insertIdx, 0, 120);
  }

  const nextAligns = td.columnAlignments ? [...td.columnAlignments] : [];
  if (nextAligns.length > 0) {
    const inheritedAlign = nextAligns[targetCol] || 'left';
    nextAligns.splice(insertIdx, 0, inheritedAlign);
  }

  const nextFormats: Record<string, CellFormatType> = {};
  if (td.cellFormats) {
    for (const [k, v] of Object.entries(td.cellFormats)) {
      const [rStr, cStr] = k.split('-');
      const r = parseInt(rStr, 10);
      const c = parseInt(cStr, 10);
      const nextC = c >= insertIdx ? c + 1 : c;
      nextFormats[`${r}-${nextC}`] = v;
    }
  }

  const nextMeta: Record<string, DocTableCellMeta> = {};
  if (td.cellMeta) {
    for (const [k, v] of Object.entries(td.cellMeta)) {
      const [rStr, cStr] = k.split('-');
      const r = parseInt(rStr, 10);
      const c = parseInt(cStr, 10);
      const nextC = c >= insertIdx ? c + 1 : c;
      nextMeta[`${r}-${nextC}`] = { ...v };
    }
  }

  return {
    ...td,
    headers: nextHeaders,
    rows: shiftedRows,
    colWidths: nextColWidths.length > 0 ? nextColWidths : td.colWidths,
    columnAlignments: nextAligns.length > 0 ? nextAligns : td.columnAlignments,
    cellFormats: nextFormats,
    cellMeta: nextMeta,
  };
}

export function deleteTableColumnAt(td: DocTableData, targetCol: number): DocTableData {
  if (!td.headers || td.headers.length <= 1) return td;
  const delIdx = Math.max(0, Math.min(td.headers.length - 1, targetCol));
  const nextHeaders = td.headers.filter((_, idx) => idx !== delIdx);
  const nextRows = td.rows.map((row) =>
    row
      .filter((_, idx) => idx !== delIdx)
      .map((cell) => shiftFormulaCoordinates(cell, 'col', delIdx, -1))
  );

  const nextColWidths = td.colWidths ? td.colWidths.filter((_, idx) => idx !== delIdx) : undefined;
  const nextAligns = td.columnAlignments
    ? td.columnAlignments.filter((_, idx) => idx !== delIdx)
    : undefined;

  const nextFormats: Record<string, CellFormatType> = {};
  if (td.cellFormats) {
    for (const [k, v] of Object.entries(td.cellFormats)) {
      const [rStr, cStr] = k.split('-');
      const r = parseInt(rStr, 10);
      const c = parseInt(cStr, 10);
      if (c === delIdx) continue;
      const nextC = c > delIdx ? c - 1 : c;
      nextFormats[`${r}-${nextC}`] = v;
    }
  }

  const nextMeta: Record<string, DocTableCellMeta> = {};
  if (td.cellMeta) {
    for (const [k, v] of Object.entries(td.cellMeta)) {
      const [rStr, cStr] = k.split('-');
      const r = parseInt(rStr, 10);
      const c = parseInt(cStr, 10);
      if (c === delIdx) continue;
      const nextC = c > delIdx ? c - 1 : c;
      const cleanMeta = { ...v };
      delete cleanMeta.hidden;
      delete cleanMeta.rowSpan;
      delete cleanMeta.colSpan;
      nextMeta[`${r}-${nextC}`] = cleanMeta;
    }
  }

  return {
    ...td,
    headers: nextHeaders,
    rows: nextRows,
    colWidths: nextColWidths,
    columnAlignments: nextAligns,
    cellFormats: nextFormats,
    cellMeta: nextMeta,
  };
}

export function mergeTableCellRange(
  td: DocTableData,
  a: { r: number; c: number },
  b: { r: number; c: number }
): DocTableData {
  const norm = normalizeCellRange(a, b);
  const rowSpan = norm.r2 - norm.r1 + 1;
  const colSpan = norm.c2 - norm.c1 + 1;
  if (rowSpan <= 1 && colSpan <= 1) return td;

  const nextMeta: Record<string, DocTableCellMeta> = { ...(td.cellMeta || {}) };
  for (let r = norm.r1; r <= norm.r2; r++) {
    for (let c = norm.c1; c <= norm.c2; c++) {
      const key = `${r}-${c}`;
      const cur = { ...(nextMeta[key] || {}) };
      if (r === norm.r1 && c === norm.c1) {
        cur.rowSpan = rowSpan;
        cur.colSpan = colSpan;
        delete cur.hidden;
      } else {
        cur.hidden = true;
        delete cur.rowSpan;
        delete cur.colSpan;
      }
      nextMeta[key] = cur;
    }
  }

  return {
    ...td,
    cellMeta: nextMeta,
  };
}

export function unmergeTableCellRange(
  td: DocTableData,
  a: { r: number; c: number },
  b?: { r: number; c: number } | null
): DocTableData {
  const norm = normalizeCellRange(a, b || a);
  const nextMeta: Record<string, DocTableCellMeta> = { ...(td.cellMeta || {}) };

  // Find any anchor cell whose merged span overlaps with norm
  for (const [k, meta] of Object.entries(nextMeta)) {
    const [rStr, cStr] = k.split('-');
    const r = parseInt(rStr, 10);
    const c = parseInt(cStr, 10);
    const rs = meta.rowSpan || 1;
    const cs = meta.colSpan || 1;
    if (rs > 1 || cs > 1) {
      const mr2 = r + rs - 1;
      const mc2 = c + cs - 1;
      const overlaps = !(mr2 < norm.r1 || r > norm.r2 || mc2 < norm.c1 || c > norm.c2);
      if (overlaps) {
        for (let rr = r; rr <= mr2; rr++) {
          for (let cc = c; cc <= mc2; cc++) {
            const cellKey = `${rr}-${cc}`;
            if (nextMeta[cellKey]) {
              const cleaned = { ...nextMeta[cellKey] };
              delete cleaned.rowSpan;
              delete cleaned.colSpan;
              delete cleaned.hidden;
              nextMeta[cellKey] = cleaned;
            }
          }
        }
      }
    }
  }

  return {
    ...td,
    cellMeta: nextMeta,
  };
}

export function sortTableByColumn(
  td: DocTableData,
  colIndex: number,
  direction: 'asc' | 'desc'
): DocTableData {
  const rows = td.rows || [];
  if (rows.length <= 1) return td;

  // Keep bottom summary row (e.g. TOTAL / =SUM) pinned at the bottom if present
  const lastRow = rows[rows.length - 1] || [];
  const isSummaryLastRow = lastRow.some((cell) => {
    const s = String(cell || '').toUpperCase();
    return s.includes('=SUM(') || s.includes('=AVERAGE(') || s.includes('=AVG(') || s.includes('TOTAL');
  });

  const sortableCount = isSummaryLastRow ? rows.length - 1 : rows.length;
  const indexed = rows.slice(0, sortableCount).map((row, origIdx) => {
    const raw = String(row[colIndex] ?? '').trim();
    const evaluated = raw.startsWith('=') ? evaluateTableFormula(raw, origIdx, colIndex, td) : raw;
    const num = parseSpreadsheetNumber(evaluated);
    return {
      row,
      origIdx,
      height: td.rowHeights?.[origIdx],
      num,
      str: evaluated.toLowerCase(),
    };
  });

  indexed.sort((a, b) => {
    let cmp = 0;
    if (a.num !== null && b.num !== null) {
      cmp = a.num - b.num;
    } else if (a.num !== null) {
      cmp = -1;
    } else if (b.num !== null) {
      cmp = 1;
    } else {
      cmp = a.str.localeCompare(b.str, undefined, { numeric: true, sensitivity: 'base' });
    }
    return direction === 'asc' ? cmp : -cmp;
  });

  const nextRows = [
    ...indexed.map((item) => item.row),
    ...(isSummaryLastRow ? [lastRow] : []),
  ];

  const nextRowHeights = td.rowHeights
    ? [
        ...indexed.map((item) => item.height || 36),
        ...(isSummaryLastRow ? [td.rowHeights[rows.length - 1] || 36] : []),
      ]
    : undefined;

  const oldToNewRow = new Map<number, number>();
  indexed.forEach((item, newIdx) => {
    oldToNewRow.set(item.origIdx, newIdx);
  });
  if (isSummaryLastRow) {
    oldToNewRow.set(rows.length - 1, rows.length - 1);
  }

  const nextFormats: Record<string, CellFormatType> = {};
  if (td.cellFormats) {
    for (const [k, v] of Object.entries(td.cellFormats)) {
      const [rStr, cStr] = k.split('-');
      const oldR = parseInt(rStr, 10);
      const c = parseInt(cStr, 10);
      const newR = oldToNewRow.get(oldR) ?? oldR;
      nextFormats[`${newR}-${c}`] = v;
    }
  }

  const nextMeta: Record<string, DocTableCellMeta> = {};
  if (td.cellMeta) {
    for (const [k, v] of Object.entries(td.cellMeta)) {
      const [rStr, cStr] = k.split('-');
      const oldR = parseInt(rStr, 10);
      const c = parseInt(cStr, 10);
      const newR = oldToNewRow.get(oldR) ?? oldR;
      const cleaned = { ...v };
      delete cleaned.rowSpan;
      delete cleaned.colSpan;
      delete cleaned.hidden;
      nextMeta[`${newR}-${c}`] = cleaned;
    }
  }

  return {
    ...td,
    rows: nextRows,
    rowHeights: nextRowHeights,
    cellFormats: nextFormats,
    cellMeta: nextMeta,
  };
}

export function parseClipboardMatrix(rawText: string): string[][] {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  const hasTabs = lines.some((l) => l.includes('\t'));
  return lines.map((line) => {
    if (hasTabs) {
      return line.split('\t').map((c) => c.trim());
    }
    if (line.includes(';') && !line.includes(',')) {
      return line.split(';').map((c) => c.trim());
    }
    return [line];
  });
}

export function serializeTableRangeToTSV(
  td: DocTableData,
  a: { r: number; c: number },
  b?: { r: number; c: number } | null,
  useEvaluatedValues = true
): string {
  const norm = normalizeCellRange(a, b || a);
  const outLines: string[] = [];
  for (let r = norm.r1; r <= norm.r2; r++) {
    const rowCells: string[] = [];
    for (let c = norm.c1; c <= norm.c2; c++) {
      const raw = String(td.rows?.[r]?.[c] ?? '');
      if (useEvaluatedValues && raw.trim().startsWith('=')) {
        rowCells.push(evaluateTableFormula(raw, r, c, td));
      } else {
        rowCells.push(raw);
      }
    }
    outLines.push(rowCells.join('\t'));
  }
  return outLines.join('\n');
}

export function applyPastedMatrixToTable(
  td: DocTableData,
  startRow: number,
  startCol: number,
  matrix: string[][]
): DocTableData {
  if (!matrix || matrix.length === 0) return td;
  const maxColsInMatrix = Math.max(1, ...matrix.map((r) => r.length));
  const neededRows = Math.max(td.rows.length, startRow + matrix.length);
  const neededCols = Math.max(td.headers.length, startCol + maxColsInMatrix);

  const nextHeaders = [...td.headers];
  while (nextHeaders.length < neededCols) {
    nextHeaders.push(`Column ${colIndexToLetter(nextHeaders.length)}`);
  }

  const nextRows: string[][] = Array.from({ length: neededRows }, (_, rIdx) => {
    const existing = td.rows[rIdx] || [];
    return Array.from({ length: neededCols }, (__, cIdx) => existing[cIdx] ?? '');
  });

  matrix.forEach((pastedRow, rOffset) => {
    pastedRow.forEach((val, cOffset) => {
      const r = startRow + rOffset;
      const c = startCol + cOffset;
      if (nextRows[r] && nextRows[r][c] !== undefined) {
        nextRows[r][c] = val;
      }
    });
  });

  return {
    ...td,
    headers: nextHeaders,
    rows: nextRows,
  };
}

/* ============================================================================
 * 5. ONLYOFFICE SESSION CONFIGURATION GENERATOR (WITH SIGNED TOKENS)
 * ==========================================================================*/

export function createOnlyOfficeSession(params: {
  documentId: string;
  documentTitle: string;
  documentCode: string;
  currentVersion?: number;
  user: { id: string; name: string; role: string };
  isApprovedOrLocked: boolean;
  serverUrl?: string;
}): OnlyOfficeEditorSession {
  const {
    documentId,
    documentTitle,
    documentCode,
    currentVersion = 1,
    user,
    isApprovedOrLocked,
    serverUrl = '',
  } = params;
  const isViewOnly = isApprovedOrLocked;
  const mode: 'edit' | 'view' = isViewOnly ? 'view' : 'edit';
  const expiresInMs = 30 * 60 * 1000; // 30 minutes
  const expiresAtIso = new Date(Date.now() + expiresInMs).toISOString();

  const fileToken = signDocumentAccessToken({
    docId: documentId,
    version: currentVersion,
    purpose: 'file',
    userId: user.id,
    role: user.role,
    mode,
    expiresInMs,
  });

  const callbackToken = signDocumentAccessToken({
    docId: documentId,
    version: currentVersion,
    purpose: 'callback',
    userId: user.id,
    role: user.role,
    mode,
    expiresInMs,
  });

  const sessionToken = signDocumentAccessToken({
    docId: documentId,
    version: currentVersion,
    purpose: 'session',
    userId: user.id,
    role: user.role,
    mode,
    expiresInMs,
  });

  const documentKey = `${documentId}_v${currentVersion}_${computeSha256Hex(`${documentId}:${currentVersion}:${documentCode}`).slice(0, 12)}`;

  return {
    documentId,
    documentKey,
    documentTitle: `${documentTitle || documentCode}.docx`,
    documentType: 'word',
    fileUrl: `${serverUrl}/api/workspace-documents/${documentId}/file?token=${encodeURIComponent(fileToken)}`,
    callbackUrl: `${serverUrl}/api/workspace-documents/${documentId}/callback?token=${encodeURIComponent(callbackToken)}`,
    mode,
    token: sessionToken,
    fileToken,
    callbackToken,
    expiresAt: expiresAtIso,
    permissions: {
      edit: !isViewOnly,
      review: !isViewOnly,
      comment: true,
      download: true,
      print: true,
    },
    user: {
      id: user.id,
      name: user.name,
      role: user.role,
    },
  };
}

/* ============================================================================
 * 6. REAL OPENXML (.DOCX) ZIP PACKAGE BUILDER & ROUND-TRIP PARSER
 * ==========================================================================*/

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(str: string | undefined | null): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildZipStoreArchive(files: Array<{ name: string; content: Uint8Array }>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = utf8ToBytes(file.name);
    const data = file.content;
    const crc = crc32(data);

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // method 0 = Store
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5421, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    // Central directory header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // method 0 = Store
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.length;
  }
  out.set(eocd, pos);
  return out;
}

function renderRunOpenXml(run: DocTextRun, blockFallback?: DocBlock): string {
  const bold = run.bold ?? blockFallback?.isBold;
  const italic = run.italic ?? blockFallback?.isItalic;
  const underline = run.underline ?? blockFallback?.isUnderline;
  const strike = run.strikethrough ?? blockFallback?.isStrikethrough;
  const fontSizePt = run.fontSize ?? blockFallback?.fontSize ?? 11;
  const colorHex = (run.color || blockFallback?.textColor || '#1c1917').replace('#', '');

  const rPrParts: string[] = [];
  if (bold) rPrParts.push('<w:b/>');
  if (italic) rPrParts.push('<w:i/>');
  if (underline) rPrParts.push('<w:u w:val="single"/>');
  if (strike) rPrParts.push('<w:strike/>');
  if (colorHex && colorHex.length === 6) rPrParts.push(`<w:color w:val="${escapeXml(colorHex)}"/>`);
  rPrParts.push(`<w:sz w:val="${Math.round(fontSizePt * 2)}"/>`);

  return `<w:r><w:rPr>${rPrParts.join('')}</w:rPr><w:t xml:space="preserve">${escapeXml(run.text)}</w:t></w:r>`;
}

export type CanonicalHorizontalAlign = 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFY';
export type CanonicalVerticalAlign = 'TOP' | 'MIDDLE' | 'BOTTOM';

export function normalizeHorizontalAlign(
  raw?: string | null,
  fallback: CanonicalHorizontalAlign = 'LEFT'
): CanonicalHorizontalAlign {
  if (!raw) return fallback;
  const upper = String(raw).trim().toUpperCase();
  if (upper === 'CENTER' || upper === 'MIDDLE') return 'CENTER';
  if (upper === 'RIGHT' || upper === 'END') return 'RIGHT';
  if (upper === 'JUSTIFY' || upper === 'BOTH') return 'JUSTIFY';
  if (upper === 'LEFT' || upper === 'START') return 'LEFT';
  return fallback;
}

export function normalizeVerticalAlign(
  raw?: string | null,
  fallback: CanonicalVerticalAlign = 'TOP'
): CanonicalVerticalAlign {
  if (!raw) return fallback;
  const upper = String(raw).trim().toUpperCase();
  if (upper === 'MIDDLE' || upper === 'CENTER') return 'MIDDLE';
  if (upper === 'BOTTOM' || upper === 'END') return 'BOTTOM';
  if (upper === 'TOP' || upper === 'START') return 'TOP';
  return fallback;
}

export function normalizeBlockAlignment(block: DocBlock): DocBlock {
  const defaultAlign: CanonicalHorizontalAlign =
    block.type === 'HEADER' || block.type === 'heading'
      ? 'CENTER'
      : block.type === 'SIGNATURE_COLUMN' || block.type === 'SIGNATURE_STAMP'
      ? 'RIGHT'
      : 'LEFT';
  const hAlign = normalizeHorizontalAlign(block.alignment || block.align, defaultAlign);
  const vAlign = normalizeVerticalAlign(block.verticalAlignment || block.verticalAlign, 'TOP');
  const next: DocBlock = {
    ...block,
    alignment: hAlign,
    align: hAlign.toLowerCase() as DocBlock['align'],
    verticalAlignment: vAlign,
    verticalAlign: vAlign.toLowerCase() as DocBlock['verticalAlign'],
  };
  if (next.tableData) {
    const colAligns = (next.tableData.columnAlignments || next.columnAlignments || []).map((ca) => {
      const norm = normalizeHorizontalAlign(ca, 'LEFT');
      return (norm === 'RIGHT' ? 'right' : norm === 'CENTER' ? 'center' : 'left') as 'left' | 'center' | 'right';
    });
    next.tableData = {
      ...next.tableData,
      columnAlignments: colAligns,
    };
    next.columnAlignments = colAligns;
  }
  return next;
}

interface OpenXmlRenderContext {
  commentsByBlockId: Map<string, Array<{ numericId: number; author: string; content: string; createdAt: string }>>;
  footnotesByBlockId: Map<string, Array<{ numericId: number; text: string }>>;
  endnotesByBlockId: Map<string, Array<{ numericId: number; text: string }>>;
  pendingChangesByBlockId: Map<string, { id: number; author: string; date: string; beforeText: string; afterText: string }>;
  allBlocks: DocBlock[];
  equationCounter: { count: number };
}

function buildParagraphPropsXml(block: DocBlock, jcVal: string, styleId?: string): string {
  const parts: string[] = [];
  const effectiveStyle =
    styleId ||
    (block.stylePreset === 'HEADING_1'
      ? 'Heading1'
      : block.stylePreset === 'HEADING_2'
      ? 'Heading2'
      : block.stylePreset === 'HEADING_3'
      ? 'Heading3'
      : block.stylePreset === 'TITLE'
      ? 'Title'
      : block.stylePreset === 'SUBTITLE'
      ? 'Subtitle'
      : block.stylePreset === 'QUOTE'
      ? 'Quote'
      : block.stylePreset === 'CAPTION'
      ? 'Caption'
      : undefined);
  if (effectiveStyle) {
    parts.push(`<w:pStyle w:val="${effectiveStyle}"/>`);
  }
  parts.push(`<w:jc w:val="${jcVal}"/>`);
  const leftTwips = block.indentLeftMm ? Math.round(block.indentLeftMm * 56.6929) : 0;
  const firstLineTwips = block.firstLineIndentMm ? Math.round(block.firstLineIndentMm * 56.6929) : 0;
  if (leftTwips > 0 || firstLineTwips !== 0) {
    const attrs = [
      leftTwips > 0 ? `w:left="${leftTwips}"` : '',
      firstLineTwips > 0 ? `w:firstLine="${firstLineTwips}"` : firstLineTwips < 0 ? `w:hanging="${Math.abs(firstLineTwips)}"` : '',
    ]
      .filter(Boolean)
      .join(' ');
    parts.push(`<w:ind ${attrs}/>`);
  }
  if (block.lineHeight && block.lineHeight > 0) {
    const lineVal = Math.round(block.lineHeight * 240);
    parts.push(`<w:spacing w:line="${lineVal}" w:lineRule="auto"/>`);
  }
  return `<w:pPr>${parts.join('')}</w:pPr>`;
}

function renderBlockReferenceSuffixXml(blockId: string, ctx?: OpenXmlRenderContext): string {
  if (!ctx) return '';
  const pieces: string[] = [];
  const fns = ctx.footnotesByBlockId.get(blockId) || [];
  for (const fn of fns) {
    pieces.push(`<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${fn.numericId}"/></w:r>`);
  }
  const ens = ctx.endnotesByBlockId.get(blockId) || [];
  for (const en of ens) {
    pieces.push(`<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:endnoteReference w:id="${en.numericId}"/></w:r>`);
  }
  return pieces.join('');
}

function wrapWithCommentAndRevisionXml(block: DocBlock, innerParagraphXml: string, ctx?: OpenXmlRenderContext): string {
  if (!ctx) return innerParagraphXml;
  let out = innerParagraphXml;
  const pending = ctx.pendingChangesByBlockId.get(block.id);
  if (pending && (pending.beforeText || pending.afterText)) {
    const author = escapeXml(pending.author || 'Editor');
    const date = escapeXml(pending.date || new Date().toISOString());
    const delXml = pending.beforeText
      ? `<w:del w:id="${pending.id * 2}" w:author="${author}" w:date="${date}"><w:r><w:delText xml:space="preserve">${escapeXml(pending.beforeText)}</w:delText></w:r></w:del>`
      : '';
    const insXml = pending.afterText
      ? `<w:ins w:id="${pending.id * 2 + 1}" w:author="${author}" w:date="${date}"><w:r><w:t xml:space="preserve">${escapeXml(pending.afterText)}</w:t></w:r></w:ins>`
      : '';
    out += `<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr>${delXml}${insXml}</w:p>`;
  }
  const comments = ctx.commentsByBlockId.get(block.id) || [];
  if (comments.length > 0) {
    const starts = comments.map((c) => `<w:commentRangeStart w:id="${c.numericId}"/>`).join('');
    const ends = comments
      .map((c) => `<w:commentRangeEnd w:id="${c.numericId}"/><w:r><w:commentReference w:id="${c.numericId}"/></w:r>`)
      .join('');
    out = `${starts}${out}<w:p>${ends}</w:p>`;
  }
  return out;
}

function renderBlockOpenXml(block: DocBlock, ctx?: OpenXmlRenderContext): string {
  const type = block.type;
  if (type === 'DOCUMENT_META' || block.id === '__doc_meta__') {
    return '';
  }
  if (type === 'PAGE_BREAK') {
    return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  }
  if (type === 'COLUMN_BREAK') {
    return '<w:p><w:r><w:br w:type="column"/></w:r></w:p>';
  }
  const defaultAlign: CanonicalHorizontalAlign =
    type === 'HEADER' || type === 'heading'
      ? 'CENTER'
      : type === 'SIGNATURE_COLUMN' || type === 'SIGNATURE_STAMP'
      ? 'RIGHT'
      : 'LEFT';
  const alignNorm = normalizeHorizontalAlign(block.alignment || block.align, defaultAlign);
  const jcVal =
    alignNorm === 'CENTER'
      ? 'center'
      : alignNorm === 'RIGHT'
      ? 'right'
      : alignNorm === 'JUSTIFY'
      ? 'both'
      : 'left';

  const refSuffix = renderBlockReferenceSuffixXml(block.id, ctx);

  if (type === 'TOC') {
    const maxLevel = block.tocMaxLevel || 3;
    const headings = (ctx?.allBlocks || []).filter(
      (b) =>
        b.type === 'HEADER' ||
        b.type === 'heading' ||
        b.stylePreset === 'HEADING_1' ||
        b.stylePreset === 'HEADING_2' ||
        b.stylePreset === 'HEADING_3'
    );
    const titleP = `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>${escapeXml(
      block.title || 'Table of Contents'
    )}</w:t></w:r></w:p>`;
    const fieldP = `<w:p><w:fldSimple w:instr="TOC \\o &quot;1-${maxLevel}&quot; \\h \\z \\u"><w:r><w:t>Update Table of Contents in Word</w:t></w:r></w:fldSimple></w:p>`;
    const itemsXml = headings
      .map((h, i) => {
        const level = h.stylePreset === 'HEADING_3' ? 3 : h.stylePreset === 'HEADING_2' ? 2 : 1;
        if (level > maxLevel) return '';
        const indentTwips = (level - 1) * 360;
        const label = h.title || h.content || `Section ${i + 1}`;
        return `<w:p><w:pPr><w:ind w:left="${indentTwips}"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(label)}</w:t></w:r></w:p>`;
      })
      .join('');
    return titleP + fieldP + itemsXml;
  }

  if (type === 'EQUATION') {
    if (ctx) ctx.equationCounter.count += 1;
    const eqNum = block.equationNumbered !== false ? `  (${ctx?.equationCounter.count || 1})` : '';
    const latex = block.equationLatex || block.content || '';
    const label = block.equationLabel ? `${block.equationLabel}: ` : '';
    const xml = `<w:p><w:pPr><w:jc w:val="center"/><w:shd w:val="clear" w:fill="F5F5F4"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:i/><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${escapeXml(
      `${label}${latex}${eqNum}`
    )}</w:t></w:r>${refSuffix}</w:p>`;
    return wrapWithCommentAndRevisionXml(block, xml, ctx);
  }

  if (type === 'TEXT_BOX') {
    const toneFill: Record<string, string> = {
      STONE: 'F5F5F4',
      AMBER: 'FEF3C7',
      EMERALD: 'ECFDF5',
      SLATE: 'F1F5F9',
      WHITE: 'FFFFFF',
    };
    const fill = toneFill[block.textBoxTone || 'STONE'] || 'F5F5F4';
    const borderStyle = block.textBoxBorderStyle === 'DASHED' ? 'dashed' : block.textBoxBorderStyle === 'DOUBLE' ? 'double' : 'single';
    const titleRun = block.title
      ? `<w:p><w:pPr><w:jc w:val="${jcVal}"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>${escapeXml(block.title)}</w:t></w:r></w:p>`
      : '';
    const bodyRuns = normalizeBlockRuns(block).map((r) => renderRunOpenXml(r, block)).join('');
    const xml = `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="${borderStyle}" w:sz="6" w:color="A8A29E"/><w:left w:val="${borderStyle}" w:sz="6" w:color="A8A29E"/><w:bottom w:val="${borderStyle}" w:sz="6" w:color="A8A29E"/><w:right w:val="${borderStyle}" w:sz="6" w:color="A8A29E"/></w:tblBorders></w:tblPr><w:tr><w:tc><w:tcPr><w:shd w:val="clear" w:fill="${fill}"/></w:tcPr>${titleRun}<w:p>${buildParagraphPropsXml(block, jcVal)}${bodyRuns}${refSuffix}</w:p></w:tc></w:tr></w:tbl>`;
    return wrapWithCommentAndRevisionXml(block, xml, ctx);
  }

  if (type === 'OFFICIAL_LETTERHEAD' || type === 'letterhead') {
    const company = block.title || block.addressData?.companyName || 'CV. BATU EMAS GROUP';
    const sub =
      block.subtitle || 'PRODUSEN & SUPPLIER UTAMA PAVING BLOCK, BATAKO & BETON PRACETAK';
    const addr =
      block.addressData?.streetAddress ||
      'Dusun Petahunan, Jajag, Gambiran, Banyuwangi Regency, East Java 68486';
    return [
      `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t>${escapeXml(company)}</w:t></w:r></w:p>`,
      `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="18"/></w:rPr><w:t>${escapeXml(sub)}</w:t></w:r></w:p>`,
      `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>${escapeXml(addr)}</w:t></w:r></w:p>`,
    ].join('');
  }

  if (type === 'HEADER' || type === 'heading') {
    const title = block.title || block.content || '';
    const sub = block.title && block.content ? block.content : '';
    const runsXml =
      block.runs && block.runs.length > 0
        ? block.runs.map((r) => renderRunOpenXml(r, block)).join('')
        : `<w:r><w:rPr><w:b/><w:sz w:val="26"/></w:rPr><w:t>${escapeXml(title)}</w:t></w:r>`;
    const headingStyle =
      block.stylePreset === 'HEADING_3'
        ? 'Heading3'
        : block.stylePreset === 'HEADING_2'
        ? 'Heading2'
        : block.stylePreset === 'TITLE'
        ? 'Title'
        : 'Heading1';
    const xml = [
      `<w:p>${buildParagraphPropsXml(block, jcVal, headingStyle)}${runsXml}${refSuffix}</w:p>`,
      sub
        ? `<w:p>${buildParagraphPropsXml(block, jcVal, 'Subtitle')}<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t>${escapeXml(sub)}</w:t></w:r></w:p>`
        : '',
    ].join('');
    return wrapWithCommentAndRevisionXml(block, xml, ctx);
  }

  if (type === 'TEXT' || type === 'paragraph' || type === 'CALLOUT' || type === 'callout') {
    const runs = normalizeBlockRuns(block);
    const runsXml = runs.map((r) => renderRunOpenXml(r, block)).join('');
    const titlePrefix =
      (type === 'CALLOUT' || type === 'callout') && block.title
        ? `<w:p><w:pPr><w:jc w:val="${jcVal}"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>${escapeXml(block.title)}</w:t></w:r></w:p>`
        : '';
    const xml = `${titlePrefix}<w:p>${buildParagraphPropsXml(block, jcVal)}${runsXml}${refSuffix}</w:p>`;
    return wrapWithCommentAndRevisionXml(block, xml, ctx);
  }

  if (type === 'LIST_POINTS' || type === 'list') {
    const items = block.listItems || (block.content ? block.content.split('\n') : []);
    const titleXml = block.title
      ? `<w:p><w:pPr><w:jc w:val="${jcVal}"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>${escapeXml(block.title)}</w:t></w:r></w:p>`
      : '';
    const xml =
      titleXml +
      items
        .map(
          (item, idx) =>
            `<w:p>${buildParagraphPropsXml(block, jcVal)}<w:r><w:t xml:space="preserve">${idx + 1}. ${escapeXml(item)}</w:t></w:r>${idx === items.length - 1 ? refSuffix : ''}</w:p>`
        )
        .join('');
    return wrapWithCommentAndRevisionXml(block, xml, ctx);
  }

  if (
    type === 'SENDER_ADDRESS' ||
    type === 'RECIPIENT_ADDRESS' ||
    type === 'PROJECT_SITE_ADDRESS' ||
    type === 'address'
  ) {
    const a = block.addressData || {};
    const lines = [
      block.title || a.label,
      a.companyName || a.entityName,
      a.division || a.siteLocation,
      a.streetAddress,
      [a.contactPerson, a.phone].filter(Boolean).join(' | '),
    ].filter(Boolean);
    return lines
      .map(
        (ln, i) =>
          `<w:p><w:pPr><w:jc w:val="${jcVal}"/></w:pPr><w:r>${i <= 1 ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t>${escapeXml(ln)}</w:t></w:r></w:p>`
      )
      .join('');
  }

  if (type === 'TABLE' || type === 'table') {
    const td = block.tableData || { headers: [], rows: [] };
    const colAligns = td.columnAlignments || block.columnAlignments || [];
    const headerRow = `<w:tr>${(td.headers || [])
      .map((h, hIdx) => {
        const colJc =
          colAligns[hIdx] === 'right'
            ? 'right'
            : colAligns[hIdx] === 'center'
            ? 'center'
            : jcVal;
        return `<w:tc><w:tcPr><w:shd w:val="clear" w:fill="F5F5F4"/></w:tcPr><w:p><w:pPr><w:jc w:val="${colJc}"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>${escapeXml(h)}</w:t></w:r></w:p></w:tc>`;
      })
      .join('')}</w:tr>`;
    const bodyRows = (td.rows || [])
      .map(
        (row, rIdx) =>
          `<w:tr>${row
            .map((cell, cIdx) => {
              const evaluated = cell?.toString().startsWith('=')
                ? evaluateTableFormula(cell, rIdx, cIdx, td)
                : cell;
              const colJc =
                colAligns[cIdx] === 'right'
                  ? 'right'
                  : colAligns[cIdx] === 'center'
                  ? 'center'
                  : jcVal;
              return `<w:tc><w:p><w:pPr><w:jc w:val="${colJc}"/></w:pPr><w:r><w:t>${escapeXml(evaluated)}</w:t></w:r></w:p></w:tc>`;
            })
            .join('')}</w:tr>`
      )
      .join('');
    const tblXml = `<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="D6D3D1"/><w:left w:val="single" w:sz="4" w:color="D6D3D1"/><w:bottom w:val="single" w:sz="4" w:color="D6D3D1"/><w:right w:val="single" w:sz="4" w:color="D6D3D1"/><w:insideH w:val="single" w:sz="4" w:color="E7E5E4"/><w:insideV w:val="single" w:sz="4" w:color="E7E5E4"/></w:tblBorders></w:tblPr>${headerRow}${bodyRows}</w:tbl>`;
    return wrapWithCommentAndRevisionXml(block, tblXml, ctx);
  }

  if (
    type === 'SIGNATURE_COLUMN' ||
    type === 'SIGNATURE_STAMP' ||
    type === 'DUAL_SIGNATURE' ||
    type === 'signature'
  ) {
    const sigTitle = block.signatoryTitle || block.targetRole || 'Authorized Signatory';
    const sigName = block.signatoryName || '( Authorized Official )';
    const dept = block.targetDepartment || 'HR';
    const sigJc = type === 'DUAL_SIGNATURE' ? 'center' : jcVal;
    const prefix = type === 'DUAL_SIGNATURE' ? 'Prepared By / Authorized By' : 'Authorized By';
    return `<w:p><w:pPr><w:jc w:val="${sigJc}"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>${escapeXml(
      `${prefix} (${dept}): ${sigTitle} - ${sigName}`
    )}</w:t></w:r></w:p>`;
  }

  if (type === 'METADATA_GRID' || type === 'metadata') {
    const rawMeta = Array.isArray(block.metaData)
      ? block.metaData
      : block.metadataRows || (block.metaData as any)?.items || [];
    const titleXml = block.title
      ? `<w:p><w:pPr><w:jc w:val="${jcVal}"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>${escapeXml(block.title)}</w:t></w:r></w:p>`
      : '';
    const rowsXml = rawMeta
      .map(
        (r: { label?: string; key?: string; value: string }) =>
          `<w:p><w:pPr><w:jc w:val="${jcVal}"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(r.key || r.label || '')}: </w:t></w:r><w:r><w:t>${escapeXml(r.value)}</w:t></w:r></w:p>`
      )
      .join('');
    return titleXml + rowsXml;
  }

  if (type === 'IMAGE' || type === 'image' || type === 'IMAGE_STAMP') {
    const cap = block.mediaData?.caption || block.caption || block.title || block.content || 'Visual Documentation';
    return `<w:p><w:pPr><w:jc w:val="${jcVal}"/></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t>${escapeXml(`[Photo Attachment: ${cap}]`)}</w:t></w:r></w:p>`;
  }

  if (type === 'FOOTER' || type === 'FOOTER_BLOCK') {
    const leftTxt = block.footerLeftText || block.title || 'CV. BATU EMAS GROUP — CONTROLLED ERP DOCUMENT';
    const rightTxt = block.footerRightText || block.content || 'ISO 9001:2015 VERIFIED';
    return `<w:p><w:pPr><w:jc w:val="${jcVal}"/></w:pPr><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>${escapeXml(
      `${leftTxt} | ${rightTxt}`
    )}</w:t></w:r></w:p>`;
  }

  if (type === 'DIVIDER' || type === 'divider') {
    return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>--------------------------------------------------------------------------------</w:t></w:r></w:p>`;
  }

  const fallbackText = block.title || block.content || '';
  return `<w:p>${buildParagraphPropsXml(block, jcVal)}<w:r><w:t>${escapeXml(fallbackText)}</w:t></w:r>${refSuffix}</w:p>`;
}

function renderDynamicFieldRunsOpenXml(rawText: string, doc: { document_code: string; title: string; department?: string }): string {
  if (!rawText) return '';
  const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const preResolved = rawText
    .replace(/\{DOC_CODE\}/g, doc.document_code || '')
    .replace(/\{DOC_TITLE\}/g, doc.title || '')
    .replace(/\{DEPARTMENT\}/g, doc.department || 'General')
    .replace(/\{DATE\}/g, dateStr)
    .replace(/\{VERSION\}/g, 'v1');
  const tokens = preResolved.split(/(\{PAGE\}|\{NUMPAGES\})/g);
  return tokens
    .map((tok) => {
      if (tok === '{PAGE}') return `<w:fldSimple w:instr="PAGE"><w:r><w:t>1</w:t></w:r></w:fldSimple>`;
      if (tok === '{NUMPAGES}') return `<w:fldSimple w:instr="NUMPAGES"><w:r><w:t>1</w:t></w:r></w:fldSimple>`;
      if (!tok) return '';
      return `<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="57534E"/></w:rPr><w:t xml:space="preserve">${escapeXml(tok)}</w:t></w:r>`;
    })
    .join('');
}

function buildHeaderFooterPartXml(
  rootTag: 'w:hdr' | 'w:ftr',
  cols: { left: string; center: string; right: string },
  doc: { document_code: string; title: string; department?: string }
): string {
  const cell = (text: string, jc: 'left' | 'center' | 'right') =>
    `<w:tc><w:tcPr><w:tcW w:w="3333" w:type="pct"/></w:tcPr><w:p><w:pPr><w:jc w:val="${jc}"/></w:pPr>${renderDynamicFieldRunsOpenXml(
      text,
      doc
    )}</w:p></w:tc>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<${rootTag} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:tbl>
    <w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr>
    <w:tr>
      ${cell(cols.left, 'left')}
      ${cell(cols.center, 'center')}
      ${cell(cols.right, 'right')}
    </w:tr>
  </w:tbl>
</${rootTag}>`;
}

function buildStylesOpenXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:color w:val="1C1917"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:b/><w:sz w:val="40"/><w:color w:val="1C1917"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Subtitle">
    <w:name w:val="Subtitle"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:i/><w:sz w:val="24"/><w:color w:val="57534E"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="1C1917"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="292524"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:outlineLvl w:val="2"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="22"/><w:color w:val="44403C"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Quote">
    <w:name w:val="Quote"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:ind w:left="720"/></w:pPr>
    <w:rPr><w:i/><w:color w:val="57534E"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Caption">
    <w:name w:val="Caption"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:i/><w:sz w:val="18"/><w:color w:val="78716C"/></w:rPr>
  </w:style>
</w:styles>`;
}

function resolvePresetMillimeters(
  preset?: LayoutPreset,
  customWidthMm?: number,
  customHeightMm?: number
): { widthMm: number; heightMm: number; isLandscape: boolean } {
  const p = preset || 'A4_PORTRAIT';
  if (p === 'CUSTOM') {
    const w = Math.max(60, Math.min(600, Number(customWidthMm) || 210));
    const h = Math.max(80, Math.min(800, Number(customHeightMm) || 297));
    return { widthMm: w, heightMm: h, isLandscape: w > h };
  }
  const map: Record<string, [number, number]> = {
    A4_PORTRAIT: [210, 297],
    A4_LANDSCAPE: [297, 210],
    F4_PORTRAIT: [215, 330],
    F4_LANDSCAPE: [330, 215],
    US_LETTER_PORTRAIT: [216, 279],
    US_LETTER_LANDSCAPE: [279, 216],
    US_LEGAL_PORTRAIT: [216, 356],
    US_LEGAL_LANDSCAPE: [356, 216],
    A3_PORTRAIT: [297, 420],
    A3_LANDSCAPE: [420, 297],
    A5_PORTRAIT: [148, 210],
    A5_LANDSCAPE: [210, 148],
    B5_PORTRAIT: [176, 250],
    THERMAL_80MM: [80, 200],
    EXECUTIVE_MEMO: [184, 267],
  };
  const [w, h] = map[p] || [210, 297];
  return { widthMm: w, heightMm: h, isLandscape: w > h };
}

/**
 * Generates a high-fidelity OpenXML (.docx) binary ZIP buffer from WorkspaceDocument metadata + DocBlock[].
 * Emits styles.xml, 3-column header1.xml/footer1.xml, footnotes.xml, endnotes.xml, comments.xml,
 * multi-column <w:cols>, tracked changes (<w:ins>/<w:del>), and canonical `word/erp_blocks.json` for lossless round-trip.
 */
export function generateDocxBinaryBuffer(doc: {
  id: string;
  document_code: string;
  title: string;
  document_type?: string;
  department?: string;
  layout_preset?: LayoutPreset;
  custom_width_mm?: number;
  custom_height_mm?: number;
  status?: string;
  blocks: DocBlock[];
  securitySeal?: Record<string, any> | null;
}): { buffer: Uint8Array; sha256: string; size: number } {
  const { widthMm, heightMm, isLandscape } = resolvePresetMillimeters(
    doc.layout_preset,
    doc.custom_width_mm,
    doc.custom_height_mm
  );
  // 1 mm = 56.6929 dxa (twips)
  const pgW = Math.round(widthMm * 56.6929);
  const pgH = Math.round(heightMm * 56.6929);
  const orientAttr = isLandscape ? ' w:orient="landscape"' : '';

  const metaBlock = (doc.blocks || []).find((b) => b.type === 'DOCUMENT_META' || b.id === '__doc_meta__');
  const ps = metaBlock?.pageSetup;
  const topTwip = Math.round((ps?.marginTopMm ?? 20) * 56.6929);
  const rightTwip = Math.round((ps?.marginRightMm ?? 20) * 56.6929);
  const bottomTwip = Math.round((ps?.marginBottomMm ?? 20) * 56.6929);
  const leftTwip = Math.round((ps?.marginLeftMm ?? 20) * 56.6929);
  const colsCount = ps?.columnsCount && ps.columnsCount > 1 ? ps.columnsCount : 1;
  const colGapTwip = Math.round((ps?.columnGapMm ?? 8) * 56.6929);

  const normalizedBlocks = (doc.blocks || []).map((b) => normalizeBlockAlignment(b));

  // Build comments, footnotes, endnotes, and tracked-changes OpenXML maps
  const allComments = Array.isArray(metaBlock?.comments) ? metaBlock.comments : [];
  const allFootnotes = Array.isArray(metaBlock?.footnotes) ? metaBlock.footnotes : [];
  const allEndnotes = Array.isArray(metaBlock?.endnotes) ? metaBlock.endnotes : [];
  const allTracked = Array.isArray(metaBlock?.trackedChanges) ? metaBlock.trackedChanges : [];

  const commentsByBlockId = new Map<string, Array<{ numericId: number; author: string; content: string; createdAt: string }>>();
  const flatComments: Array<{ numericId: number; author: string; content: string; createdAt: string }> = [];
  allComments.forEach((c, idx) => {
    const entry = {
      numericId: idx + 1,
      author: c.authorUsername || 'Reviewer',
      content: c.text || '',
      createdAt: c.createdAt || new Date().toISOString(),
    };
    flatComments.push(entry);
    const list = commentsByBlockId.get(c.blockId) || [];
    list.push(entry);
    commentsByBlockId.set(c.blockId, list);
  });

  const footnotesByBlockId = new Map<string, Array<{ numericId: number; text: string }>>();
  const flatFootnotes: Array<{ numericId: number; text: string }> = [];
  allFootnotes.forEach((f, idx) => {
    const entry = { numericId: idx + 1, text: f.text || '' };
    flatFootnotes.push(entry);
    const list = footnotesByBlockId.get(f.referenceBlockId) || [];
    list.push(entry);
    footnotesByBlockId.set(f.referenceBlockId, list);
  });

  const endnotesByBlockId = new Map<string, Array<{ numericId: number; text: string }>>();
  const flatEndnotes: Array<{ numericId: number; text: string }> = [];
  allEndnotes.forEach((e, idx) => {
    const entry = { numericId: idx + 1, text: e.text || '' };
    flatEndnotes.push(entry);
    const list = endnotesByBlockId.get(e.referenceBlockId) || [];
    list.push(entry);
    endnotesByBlockId.set(e.referenceBlockId, list);
  });

  const pendingChangesByBlockId = new Map<
    string,
    { id: number; author: string; date: string; beforeText: string; afterText: string }
  >();
  allTracked
    .filter((tc) => tc.status === 'PENDING')
    .forEach((tc, idx) => {
      pendingChangesByBlockId.set(tc.blockId, {
        id: idx + 100,
        author: tc.authorUsername || 'Editor',
        date: tc.createdAt || new Date().toISOString(),
        beforeText: tc.beforeSummary || '',
        afterText: tc.afterSummary || '',
      });
    });

  const renderCtx: OpenXmlRenderContext = {
    commentsByBlockId,
    footnotesByBlockId,
    endnotesByBlockId,
    pendingChangesByBlockId,
    allBlocks: normalizedBlocks,
    equationCounter: { count: 0 },
  };

  const bodyXml = normalizedBlocks.map((b) => renderBlockOpenXml(b, renderCtx)).join('');

  const headerCols = ps?.headerColumns || {
    left: ps?.headerText || '',
    center: '',
    right: '',
  };
  const footerCols = ps?.footerColumns || {
    left: ps?.footerText || '',
    center: '',
    right: ps?.showPageNumbers ? 'Page {PAGE} of {NUMPAGES}' : '',
  };
  const hasHeader = Boolean(headerCols.left || headerCols.center || headerCols.right);
  const hasFooter = Boolean(footerCols.left || footerCols.center || footerCols.right);

  const docRels: string[] = [
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ];
  const contentOverrides: string[] = [
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>`,
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>`,
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`,
  ];
  const sectRefs: string[] = [];
  const zipEntries: Array<{ name: string; content: Uint8Array }> = [];

  if (hasHeader) {
    docRels.push(
      `<Relationship Id="rIdHeader1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>`
    );
    contentOverrides.push(
      `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`
    );
    sectRefs.push(`<w:headerReference w:type="default" r:id="rIdHeader1"/>`);
    zipEntries.push({
      name: 'word/header1.xml',
      content: utf8ToBytes(buildHeaderFooterPartXml('w:hdr', headerCols, doc)),
    });
  }

  if (hasFooter) {
    docRels.push(
      `<Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>`
    );
    contentOverrides.push(
      `<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>`
    );
    sectRefs.push(`<w:footerReference w:type="default" r:id="rIdFooter1"/>`);
    zipEntries.push({
      name: 'word/footer1.xml',
      content: utf8ToBytes(buildHeaderFooterPartXml('w:ftr', footerCols, doc)),
    });
  }

  if (flatComments.length > 0) {
    docRels.push(
      `<Relationship Id="rIdComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>`
    );
    contentOverrides.push(
      `<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>`
    );
    const commentsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  ${flatComments
    .map(
      (c) =>
        `<w:comment w:id="${c.numericId}" w:author="${escapeXml(c.author)}" w:date="${escapeXml(
          c.createdAt
        )}"><w:p><w:r><w:t>${escapeXml(c.content)}</w:t></w:r></w:p></w:comment>`
    )
    .join('\n  ')}
</w:comments>`;
    zipEntries.push({ name: 'word/comments.xml', content: utf8ToBytes(commentsXml) });
  }

  if (flatFootnotes.length > 0) {
    docRels.push(
      `<Relationship Id="rIdFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>`
    );
    contentOverrides.push(
      `<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>`
    );
    const footnotesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
  <w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
  ${flatFootnotes
    .map(
      (f) =>
        `<w:footnote w:id="${f.numericId}"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> ${escapeXml(
          f.text
        )}</w:t></w:r></w:p></w:footnote>`
    )
    .join('\n  ')}
</w:footnotes>`;
    zipEntries.push({ name: 'word/footnotes.xml', content: utf8ToBytes(footnotesXml) });
  }

  if (flatEndnotes.length > 0) {
    docRels.push(
      `<Relationship Id="rIdEndnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/endnotes" Target="endnotes.xml"/>`
    );
    contentOverrides.push(
      `<Override PartName="/word/endnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml"/>`
    );
    const endnotesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:endnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:endnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:endnote>
  <w:endnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:endnote>
  ${flatEndnotes
    .map(
      (e) =>
        `<w:endnote w:id="${e.numericId}"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:endnoteRef/></w:r><w:r><w:t xml:space="preserve"> ${escapeXml(
          e.text
        )}</w:t></w:r></w:p></w:endnote>`
    )
    .join('\n  ')}
</w:endnotes>`;
    zipEntries.push({ name: 'word/endnotes.xml', content: utf8ToBytes(endnotesXml) });
  }

  const colsXml = colsCount > 1 ? `<w:cols w:num="${colsCount}" w:space="${colGapTwip}"/>` : '';
  const titlePgXml = ps?.differentFirstPage ? '<w:titlePg/>' : '';

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyXml}
    <w:sectPr>
      ${sectRefs.join('\n      ')}
      <w:pgSz w:w="${pgW}" w:h="${pgH}"${orientAttr}/>
      <w:pgMar w:top="${topTwip}" w:right="${rightTwip}" w:bottom="${bottomTwip}" w:left="${leftTwip}" w:header="708" w:footer="708" w:gutter="0"/>
      ${colsXml}
      ${titlePgXml}
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="json" ContentType="application/json"/>
  ${contentOverrides.join('\n  ')}
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`;

  const wordRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${docRels.join('\n  ')}
</Relationships>`;

  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>${escapeXml(doc.title)}</dc:title>
  <dc:subject>${escapeXml(doc.document_code)}</dc:subject>
  <dc:creator>${escapeXml(doc.department || 'CV. Batu Emas Group')}</dc:creator>
</cp:coreProperties>`;

  const canonicalBlocksJson = JSON.stringify(
    {
      document_code: doc.document_code,
      title: doc.title,
      layout_preset: doc.layout_preset || 'A4_PORTRAIT',
      blocks: normalizedBlocks,
    },
    null,
    2
  );

  const extraSealEntries: Array<{ name: string; content: Uint8Array }> = [];
  if (doc.securitySeal && typeof doc.securitySeal === 'object') {
    const sealJson = JSON.stringify(doc.securitySeal, null, 2);
    extraSealEntries.push({
      name: 'word/erp_security_seal.json',
      content: utf8ToBytes(sealJson),
    });
    const customPropsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="ERP_SealCode"><vt:lpwstr>${escapeXml(String(doc.securitySeal.sealCode || ''))}</vt:lpwstr></property>
  <property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="3" name="ERP_SignerFingerprint"><vt:lpwstr>${escapeXml(String(doc.securitySeal.signerFingerprint || ''))}</vt:lpwstr></property>
  <property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="4" name="ERP_ContentSha256"><vt:lpwstr>${escapeXml(String(doc.securitySeal.contentSha256 || ''))}</vt:lpwstr></property>
  <property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="5" name="ERP_HmacSignature"><vt:lpwstr>${escapeXml(String(doc.securitySeal.hmac || ''))}</vt:lpwstr></property>
</Properties>`;
    extraSealEntries.push({
      name: 'docProps/custom.xml',
      content: utf8ToBytes(customPropsXml),
    });
  }

  const zipBytes = buildZipStoreArchive([
    { name: '[Content_Types].xml', content: utf8ToBytes(contentTypesXml) },
    { name: '_rels/.rels', content: utf8ToBytes(relsXml) },
    { name: 'docProps/core.xml', content: utf8ToBytes(coreXml) },
    { name: 'word/_rels/document.xml.rels', content: utf8ToBytes(wordRelsXml) },
    { name: 'word/styles.xml', content: utf8ToBytes(buildStylesOpenXml()) },
    { name: 'word/document.xml', content: utf8ToBytes(documentXml) },
    ...zipEntries,
    { name: 'word/erp_blocks.json', content: utf8ToBytes(canonicalBlocksJson) },
    ...extraSealEntries,
  ]);

  const sha256 = computeSha256Hex(zipBytes);
  return {
    buffer: zipBytes,
    sha256,
    size: zipBytes.length,
  };
}

function unescapeXmlEntities(str: string): string {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractPlainXmlText(xmlFragment: string): string {
  const parts: string[] = [];
  const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
  let m: RegExpExecArray | null;
  while ((m = tRegex.exec(xmlFragment)) !== null) {
    parts.push(unescapeXmlEntities(m[1]));
  }
  return parts.join('').trim();
}

/**
 * Extracts DocBlock[] from a stored or third-party OpenXML (.docx) buffer.
 * Supports lossless round-trip via `word/erp_blocks.json` as well as structured fallback parsing
 * of headings (`w:pStyle`), tables (`w:tbl`), headers/footers, comments, and footnotes.
 */
export function extractBlocksFromDocxBuffer(buffer: Uint8Array): DocBlock[] | null {
  try {
    // Check PK\x03\x04 signature
    if (buffer.length < 30 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      return null;
    }
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    let offset = 0;
    let xmlText = '';
    let commentsXml = '';
    let footnotesXml = '';
    let endnotesXml = '';
    let headerXml = '';
    let footerXml = '';

    while (offset + 30 <= buffer.length) {
      const sig = view.getUint32(offset, true);
      if (sig !== 0x04034b50) break;
      const compSize = view.getUint32(offset + 18, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const name = bytesToUtf8(buffer.subarray(offset + 30, offset + 30 + nameLen));
      const dataStart = offset + 30 + nameLen + extraLen;
      const fileData = buffer.subarray(dataStart, dataStart + compSize);

      if (name === 'word/erp_blocks.json') {
        const parsed = JSON.parse(bytesToUtf8(fileData));
        if (Array.isArray(parsed?.blocks)) {
          return parsed.blocks.map((b: DocBlock) => normalizeBlockAlignment(b));
        }
      }
      if (name === 'word/document.xml') xmlText = bytesToUtf8(fileData);
      if (name === 'word/comments.xml') commentsXml = bytesToUtf8(fileData);
      if (name === 'word/footnotes.xml') footnotesXml = bytesToUtf8(fileData);
      if (name === 'word/endnotes.xml') endnotesXml = bytesToUtf8(fileData);
      if (name === 'word/header1.xml') headerXml = bytesToUtf8(fileData);
      if (name === 'word/footer1.xml') footerXml = bytesToUtf8(fileData);
      offset = dataStart + compSize;
    }

    if (xmlText) {
      const parsedBlocks: DocBlock[] = [];
      let idx = 0;
      const bodyMatch = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/.exec(xmlText);
      const bodyContent = bodyMatch ? bodyMatch[1] : xmlText;

      // Tokenize top-level <w:tbl> and <w:p> in document order
      const topTokenRegex = /(<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>)/g;
      let tok: RegExpExecArray | null;
      while ((tok = topTokenRegex.exec(bodyContent)) !== null) {
        const chunk = tok[1];
        if (chunk.startsWith('<w:tbl')) {
          const rows: string[][] = [];
          const trRegex = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
          let trMatch: RegExpExecArray | null;
          while ((trMatch = trRegex.exec(chunk)) !== null) {
            const cells: string[] = [];
            const tcRegex = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
            let tcMatch: RegExpExecArray | null;
            while ((tcMatch = tcRegex.exec(trMatch[1])) !== null) {
              cells.push(extractPlainXmlText(tcMatch[1]));
            }
            if (cells.length > 0) rows.push(cells);
          }
          if (rows.length > 0) {
            const headers = rows[0];
            const bodyRows = rows.slice(1);
            parsedBlocks.push(
              normalizeBlockAlignment({
                id: `blk-tbl-${++idx}`,
                type: 'TABLE',
                title: 'Imported Table',
                tableData: {
                  headers,
                  rows: bodyRows.length > 0 ? bodyRows : [headers.map(() => '')],
                },
                alignment: 'LEFT',
              })
            );
          }
          continue;
        }

        const pInner = chunk;
        if (/<w:br\b[^>]*w:type=["']page["']/.test(pInner)) {
          parsedBlocks.push({ id: `blk-pb-${++idx}`, type: 'PAGE_BREAK' });
          continue;
        }
        if (/<w:br\b[^>]*w:type=["']column["']/.test(pInner)) {
          parsedBlocks.push({ id: `blk-cb-${++idx}`, type: 'COLUMN_BREAK' });
          continue;
        }
        const styleMatch = /<w:pStyle\b[^>]*w:val=["']([^"']+)["']/.exec(pInner);
        const pStyle = (styleMatch?.[1] || '').toLowerCase();
        const jcMatch = /<w:jc\b[^>]*w:val=["']([^"']+)["']/.exec(pInner);
        const parsedAlignment = normalizeHorizontalAlign(jcMatch ? jcMatch[1] : 'LEFT', 'LEFT');
        const runs: DocTextRun[] = [];
        const rRegex = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
        let rMatch: RegExpExecArray | null;
        while ((rMatch = rRegex.exec(pInner)) !== null) {
          const rInner = rMatch[1];
          const tMatch = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/.exec(rInner);
          if (tMatch) {
            runs.push({
              id: `run-parsed-${++idx}`,
              text: unescapeXmlEntities(tMatch[1]),
              bold: /<w:b\b/.test(rInner),
              italic: /<w:i\b/.test(rInner),
              underline: /<w:u\b/.test(rInner),
              strikethrough: /<w:strike\b/.test(rInner),
            });
          }
        }
        if (runs.length > 0) {
          const fullText = runs.map((r) => r.text).join('');
          const isHeading =
            pStyle.includes('heading1') ||
            pStyle.includes('heading2') ||
            pStyle.includes('heading3') ||
            pStyle === 'title';
          const stylePreset = pStyle.includes('heading1')
            ? 'HEADING_1'
            : pStyle.includes('heading2')
            ? 'HEADING_2'
            : pStyle.includes('heading3')
            ? 'HEADING_3'
            : pStyle === 'title'
            ? 'TITLE'
            : pStyle === 'subtitle'
            ? 'SUBTITLE'
            : pStyle === 'quote'
            ? 'QUOTE'
            : pStyle === 'caption'
            ? 'CAPTION'
            : 'NORMAL';
          parsedBlocks.push(
            normalizeBlockAlignment({
              id: `blk-parsed-${++idx}`,
              type: isHeading ? 'HEADER' : 'TEXT',
              title: isHeading ? fullText : undefined,
              content: isHeading ? '' : fullText,
              stylePreset,
              alignment: parsedAlignment,
              runs,
            })
          );
        }
      }

      // Attach extracted comments, footnotes, endnotes, and header/footer metadata into __doc_meta__
      const firstBlockId = parsedBlocks[0]?.id || 'doc';
      const extractedComments: NonNullable<DocBlock['comments']> = [];
      if (commentsXml) {
        const cRegex = /<w:comment\b[^>]*w:id=["'](\d+)["'][^>]*w:author=["']([^"']*)["'][^>]*>([\s\S]*?)<\/w:comment>/g;
        let cm: RegExpExecArray | null;
        while ((cm = cRegex.exec(commentsXml)) !== null) {
          extractedComments.push({
            id: `imp-cmt-${cm[1]}`,
            blockId: firstBlockId,
            selectedText: '',
            authorUsername: unescapeXmlEntities(cm[2]) || 'Reviewer',
            authorRole: 'REVIEWER',
            text: extractPlainXmlText(cm[3]),
            createdAt: new Date().toISOString(),
            resolved: false,
            replies: [],
          });
        }
      }
      const extractedFootnotes: NonNullable<DocBlock['footnotes']> = [];
      if (footnotesXml) {
        const fRegex = /<w:footnote\b[^>]*w:id=["'](\d+)["'][^>]*>([\s\S]*?)<\/w:footnote>/g;
        let fm: RegExpExecArray | null;
        while ((fm = fRegex.exec(footnotesXml)) !== null) {
          const num = Number(fm[1]);
          if (num <= 0) continue;
          const text = extractPlainXmlText(fm[2]);
          if (text) {
            extractedFootnotes.push({
              id: `imp-fn-${num}`,
              referenceBlockId: firstBlockId,
              number: extractedFootnotes.length + 1,
              text,
              kind: 'FOOTNOTE',
            });
          }
        }
      }
      const extractedEndnotes: NonNullable<DocBlock['endnotes']> = [];
      if (endnotesXml) {
        const eRegex = /<w:endnote\b[^>]*w:id=["'](\d+)["'][^>]*>([\s\S]*?)<\/w:endnote>/g;
        let em: RegExpExecArray | null;
        while ((em = eRegex.exec(endnotesXml)) !== null) {
          const num = Number(em[1]);
          if (num <= 0) continue;
          const text = extractPlainXmlText(em[2]);
          if (text) {
            extractedEndnotes.push({
              id: `imp-en-${num}`,
              referenceBlockId: firstBlockId,
              number: extractedEndnotes.length + 1,
              text,
              kind: 'ENDNOTE',
            });
          }
        }
      }

      const hdrText = headerXml ? extractPlainXmlText(headerXml) : '';
      const ftrText = footerXml ? extractPlainXmlText(footerXml) : '';
      const colsMatch = /<w:cols\b[^>]*w:num=["'](\d+)["']/.exec(xmlText);
      const parsedCols = colsMatch ? Math.min(3, Math.max(1, Number(colsMatch[1]))) : 1;

      if (
        extractedComments.length > 0 ||
        extractedFootnotes.length > 0 ||
        extractedEndnotes.length > 0 ||
        hdrText ||
        ftrText ||
        parsedCols > 1
      ) {
        parsedBlocks.push({
          id: '__doc_meta__',
          type: 'DOCUMENT_META',
          pageSetup: {
            marginTopMm: 20,
            marginBottomMm: 20,
            marginLeftMm: 20,
            marginRightMm: 20,
            headerText: hdrText,
            footerText: ftrText,
            headerColumns: { left: hdrText, center: '', right: '' },
            footerColumns: { left: ftrText, center: '', right: 'Page {PAGE} of {NUMPAGES}' },
            showPageNumbers: true,
            differentFirstPage: /<w:titlePg\b/.test(xmlText),
            watermarkText: '',
            columnsCount: parsedCols as 1 | 2 | 3,
            columnGapMm: 8,
            themeId: 'CORPORATE_STONE',
            tabStopsMm: [15, 45, 90, 135],
            pageBorder: false,
          },
          comments: extractedComments,
          footnotes: extractedFootnotes,
          endnotes: extractedEndnotes,
        });
      }

      return parsedBlocks;
    }
  } catch (_) {}
  return null;
}

/* ============================================================================
 * 7. DETERMINISTIC PDF 1.4 BINARY GENERATOR (WITH SHA-256 INTEGRITY)
 * ==========================================================================*/

function escapePdfText(str: string): string {
  return String(str || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Generates a deterministic PDF 1.4 binary buffer matching the document layout preset
 * (`A4_PORTRAIT`, `A4_LANDSCAPE`, `F4_PORTRAIT`, `F4_LANDSCAPE`, `EXECUTIVE_MEMO`),
 * block alignments (`LEFT`, `CENTER`, `RIGHT`, `JUSTIFY`), evaluated table formulas,
 * and approval metadata.
 */
export function generateDeterministicPdfBuffer(doc: {
  id: string;
  document_code: string;
  title: string;
  document_type?: string;
  department?: string;
  layout_preset?: LayoutPreset;
  custom_width_mm?: number;
  custom_height_mm?: number;
  status?: string;
  authorization_department?: string;
  authorization_role?: string;
  approved_by?: string | null;
  approved_at?: string | null;
  blocks: DocBlock[];
  securitySeal?: Record<string, any> | null;
}): { buffer: Uint8Array; sha256: string; size: number; pageSize: { widthPt: number; heightPt: number; orientation: 'portrait' | 'landscape' } } {
  const { widthMm, heightMm, isLandscape } = resolvePresetMillimeters(
    doc.layout_preset,
    doc.custom_width_mm,
    doc.custom_height_mm
  );
  // 1 mm = 2.83465 pt
  const widthPt = Math.round(widthMm * 2.83465);
  const heightPt = Math.round(heightMm * 2.83465);
  const orientation: 'portrait' | 'landscape' = isLandscape ? 'landscape' : 'portrait';

  const lines: Array<{ text: string; bold?: boolean; size?: number; align?: CanonicalHorizontalAlign }> = [
    { text: 'CV. BATU EMAS GROUP - OFFICIAL ERP DOCUMENT', bold: true, size: 13, align: 'CENTER' },
    {
      text: `Code: ${doc.document_code} | Status: ${doc.status || 'DRAFT'} | Layout: ${doc.layout_preset || 'A4_PORTRAIT'}`,
      bold: false,
      size: 9,
      align: 'CENTER',
    },
    { text: `Title: ${doc.title}`, bold: true, size: 12, align: 'CENTER' },
    {
      text: `Routing: ${doc.authorization_department || doc.department || 'HR'} (${doc.authorization_role || 'HR_MANAGER'})`,
      bold: false,
      size: 9,
      align: 'CENTER',
    },
    { text: '--------------------------------------------------------------------------------', size: 9, align: 'CENTER' },
  ];

  for (const rawBlock of doc.blocks || []) {
    if (rawBlock.type === 'DOCUMENT_META' || rawBlock.id === '__doc_meta__') continue;
    if (rawBlock.type === 'PAGE_BREAK') {
      lines.push({ text: '==================== PAGE BREAK ====================', size: 8, align: 'CENTER' });
      continue;
    }
    const block = normalizeBlockAlignment(rawBlock);
    const bAlign: CanonicalHorizontalAlign = normalizeHorizontalAlign(block.alignment, 'LEFT');
    if (block.type === 'OFFICIAL_LETTERHEAD' || block.type === 'letterhead') {
      lines.push({
        text: `[KOP RESMI] ${block.title || 'CV. BATU EMAS GROUP'} - ${block.addressData?.phone || '0811-1111-3993'}`,
        bold: true,
        size: 10,
        align: 'CENTER',
      });
    } else if (block.type === 'HEADER' || block.type === 'heading') {
      if (block.title) lines.push({ text: block.title, bold: true, size: 11, align: bAlign });
      if (block.content) lines.push({ text: block.content, bold: false, size: 10, align: bAlign });
    } else if (block.type === 'TEXT' || block.type === 'paragraph' || block.type === 'CALLOUT' || block.type === 'callout') {
      if (block.title) lines.push({ text: `[${block.title}]`, bold: true, size: 10, align: bAlign });
      const txt = getBlockPlainText(block);
      const wrapped = txt.match(/.{1,85}(\s|$)/g) || [txt];
      for (const wLine of wrapped) {
        lines.push({ text: wLine.trim(), bold: Boolean(block.isBold), size: 10, align: bAlign });
      }
    } else if (block.type === 'LIST_POINTS' || block.type === 'list') {
      if (block.title) lines.push({ text: block.title, bold: true, size: 10, align: bAlign });
      (block.listItems || []).forEach((item, idx) => {
        lines.push({ text: `  ${idx + 1}. ${item}`, size: 10, align: bAlign });
      });
    } else if (
      block.type === 'SENDER_ADDRESS' ||
      block.type === 'RECIPIENT_ADDRESS' ||
      block.type === 'PROJECT_SITE_ADDRESS' ||
      block.type === 'address'
    ) {
      const a = block.addressData || {};
      if (block.title) lines.push({ text: block.title, bold: true, size: 10, align: bAlign });
      if (a.companyName) lines.push({ text: a.companyName, bold: true, size: 10, align: bAlign });
      if (a.division || a.siteLocation) lines.push({ text: a.division || a.siteLocation || '', size: 9, align: bAlign });
      if (a.streetAddress) lines.push({ text: a.streetAddress, size: 9, align: bAlign });
    } else if (block.type === 'TABLE' || block.type === 'table') {
      const td = block.tableData || { headers: [], rows: [] };
      if (block.title) lines.push({ text: `[Table] ${block.title}`, bold: true, size: 10, align: bAlign });
      if (td.headers?.length) {
        lines.push({ text: `| ${td.headers.join(' | ')} |`, bold: true, size: 9, align: bAlign });
      }
      (td.rows || []).forEach((row, rIdx) => {
        const renderedCells = row.map((cell, cIdx) =>
          cell?.toString().startsWith('=') ? evaluateTableFormula(cell, rIdx, cIdx, td) : cell
        );
        lines.push({ text: `| ${renderedCells.join(' | ')} |`, size: 9, align: bAlign });
      });
    } else if (
      block.type === 'SIGNATURE_COLUMN' ||
      block.type === 'SIGNATURE_STAMP' ||
      block.type === 'DUAL_SIGNATURE' ||
      block.type === 'signature'
    ) {
      lines.push({
        text: `[SIGNATURE] Dept: ${block.targetDepartment || 'PURCHASING'} | Role: ${block.targetRole || ''} | ${block.signatoryTitle || ''} ${block.signatoryName || ''}`,
        bold: true,
        size: 9,
        align: block.type === 'DUAL_SIGNATURE' ? 'CENTER' : bAlign,
      });
    } else if (block.type === 'METADATA_GRID' || block.type === 'metadata') {
      if (block.title) lines.push({ text: `[Metadata] ${block.title}`, bold: true, size: 10, align: bAlign });
      const rows = Array.isArray(block.metaData)
        ? block.metaData
        : block.metadataRows || (block.metaData as any)?.items || [];
      for (const item of rows) {
        lines.push({ text: `${(item as any).key || (item as any).label || ''}: ${item.value}`, size: 9, align: bAlign });
      }
    } else if (block.type === 'IMAGE' || block.type === 'image' || block.type === 'IMAGE_STAMP') {
      const cap = block.mediaData?.caption || block.caption || block.title || block.content || 'Visual Documentation';
      lines.push({ text: `[Photo: ${cap}]`, bold: false, size: 9, align: bAlign });
    } else if (block.type === 'FOOTER' || block.type === 'FOOTER_BLOCK') {
      lines.push({
        text: `${block.footerLeftText || block.title || 'CV. BATU EMAS GROUP'} — ${block.footerRightText || block.content || 'ISO 9001:2015'}`,
        bold: false,
        size: 8,
        align: bAlign,
      });
    } else if (block.type === 'DIVIDER' || block.type === 'divider') {
      lines.push({
        text: '--------------------------------------------------------------------------------',
        size: 8,
        align: 'CENTER',
      });
    }
  }

  if (doc.approved_by) {
    lines.push({
      text: `APPROVED BY: ${doc.approved_by} AT ${doc.approved_at || ''}`,
      bold: true,
      size: 10,
      align: 'RIGHT',
    });
  }
  if (doc.securitySeal?.sealCode) {
    lines.push({
      text: `CRYPTOGRAPHIC SEAL: ${doc.securitySeal.sealCode} | FP: ${doc.securitySeal.signerFingerprint || ''} | SHA256: ${String(doc.securitySeal.contentSha256 || '').slice(0, 16)}`,
      bold: false,
      size: 7.5,
      align: 'CENTER',
    });
  }

  let y = heightPt - 48;
  const marginX = 42;
  const contentOps: string[] = ['BT'];
  for (const line of lines) {
    if (y < 40) break;
    const fontKey = line.bold ? '/F2' : '/F1';
    const sz = line.size || 10;
    const approxTextWidth = line.text.length * sz * (line.bold ? 0.55 : 0.5);
    let xPos = marginX;
    if (line.align === 'CENTER') {
      xPos = Math.max(marginX, Math.round((widthPt - approxTextWidth) / 2));
    } else if (line.align === 'RIGHT') {
      xPos = Math.max(marginX, Math.round(widthPt - marginX - approxTextWidth));
    }
    contentOps.push(`${fontKey} ${sz} Tf`);
    contentOps.push(`1 0 0 1 ${xPos} ${y} Tm`);
    contentOps.push(`(${escapePdfText(line.text)}) Tj`);
    y -= sz + 5;
  }
  contentOps.push('ET');
  const streamContent = contentOps.join('\n');

  const sealKeywords = doc.securitySeal
    ? `ERP_SEAL=${doc.securitySeal.sealCode || ''};FP=${doc.securitySeal.signerFingerprint || ''};SHA256=${doc.securitySeal.contentSha256 || ''};HMAC=${doc.securitySeal.hmac || ''}`
    : `DOC_CODE=${doc.document_code || ''}`;
  const infoObj = `7 0 obj\n<< /Title (${escapePdfText(doc.title || 'ERP Document')}) /Author (${escapePdfText(doc.approved_by || doc.department || 'Paving Joss ERP')}) /Subject (${escapePdfText(`ERP_DOCUMENT:${doc.document_code}`)}) /Keywords (${escapePdfText(sealKeywords)}) /Producer (Paving Joss ERP Cryptographic Document Engine) >>\nendobj`;

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    `2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj`,
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj',
    `6 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj`,
    infoObj,
  ];

  let pdfStr = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdfStr.length);
    pdfStr += obj + '\n';
  }
  const xrefOffset = pdfStr.length;
  pdfStr += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdfStr += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdfStr += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  const buffer = utf8ToBytes(pdfStr);
  const sha256 = computeSha256Hex(buffer);

  return {
    buffer,
    sha256,
    size: buffer.length,
    pageSize: { widthPt, heightPt, orientation },
  };
}

/* ============================================================================
 * 8. HTML SUMMARY EXPORT HELPER
 * ==========================================================================*/

export function convertBlocksToSummaryHtml(blocks: DocBlock[]): string {
  if (!blocks || !Array.isArray(blocks)) return '';
  return blocks
    .map((b) => {
      if (b.type === 'heading' || b.type === 'HEADER') {
        return `<h${b.headingLevel || 2}>${escapeXml(b.content || b.title || '')}</h${b.headingLevel || 2}>`;
      }
      if (b.type === 'paragraph' || b.type === 'TEXT') {
        if (b.runs && b.runs.length > 0) {
          const inner = b.runs
            .map((r) => {
              let t = escapeXml(r.text);
              if (r.bold) t = `<strong>${t}</strong>`;
              if (r.italic) t = `<em>${t}</em>`;
              if (r.underline) t = `<u>${t}</u>`;
              if (r.strikethrough) t = `<s>${t}</s>`;
              return t;
            })
            .join('');
          return `<p>${inner}</p>`;
        }
        return `<p>${escapeXml(b.content || '')}</p>`;
      }
      if (b.type === 'callout' || b.type === 'CALLOUT') {
        return `<div class="callout">${escapeXml(b.content || '')}</div>`;
      }
      return '';
    })
    .join('\n');
}

/* ============================================================================
 * 9. CELL FORMATTER & RICH-TEXT RUN / DOCX PACKAGE HELPER EXPORTS
 * ==========================================================================*/

export function formatCellValue(
  raw: string,
  format?: 'TEXT' | 'CURRENCY_IDR' | 'CURRENCY_USD' | 'NUMBER' | 'PERCENT'
): string {
  if (!raw || !format || format === 'TEXT') return raw;
  const num = parseSpreadsheetNumber(raw);
  if (num === null || !Number.isFinite(num)) return raw;
  if (format === 'CURRENCY_IDR') {
    return `Rp ${Math.round(num).toLocaleString('id-ID')}`;
  }
  if (format === 'CURRENCY_USD') {
    return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (format === 'PERCENT') {
    const pctVal = String(raw).trim().endsWith('%') ? num * 100 : num;
    return `${pctVal.toLocaleString('id-ID', { maximumFractionDigits: 2 })}%`;
  }
  return num.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

export function applyStyleToTextRuns(
  plainText: string,
  existingRuns: DocTextRun[] | undefined,
  startOffset: number,
  endOffset: number,
  stylePatch: RunStylePatch
): DocTextRun[] {
  const tempBlock: DocBlock = {
    id: 'temp-run-block',
    type: 'paragraph',
    content: plainText,
    runs: existingRuns,
  };
  const res = applyFormattingToTextRange(tempBlock, startOffset, endOffset, stylePatch);
  return res.runs;
}

export function clearTextRunsFormatting(plainText: string): DocTextRun[] {
  if (!plainText) return [];
  return [
    {
      id: nextRunId(),
      text: plainText,
    },
  ];
}

export function generateDocxXmlBuffer(
  title: string,
  docNumber: string,
  blocks: DocBlock[],
  meta?: { department?: string; targetDepartment?: string; layoutPreset?: LayoutPreset }
): { buffer: Uint8Array; contentHash: string; size: number } {
  const res = generateDocxBinaryBuffer({
    id: docNumber,
    document_code: docNumber,
    title,
    department: meta?.department,
    layout_preset: meta?.layoutPreset,
    blocks,
  });
  return {
    buffer: res.buffer,
    contentHash: res.sha256,
    size: res.size,
  };
}

export function parseDocxPackageToBlocks(buffer: Uint8Array): {
  blocks: DocBlock[];
  contentHash: string;
} {
  const extracted = extractBlocksFromDocxBuffer(buffer) || [];
  return {
    blocks: extracted,
    contentHash: computeSha256Hex(buffer),
  };
}

export function verifySignedDocumentToken(
  token: string | undefined | null,
  expectedDocId: string,
  allowedPurposes?: string[]
): { valid: boolean; reason?: string; payload?: SignedDocTokenPayload } {
  const mappedPurposes = allowedPurposes?.map((p) => {
    if (p === 'FILE_DOWNLOAD') return 'file';
    if (p === 'CALLBACK_SAVE') return 'callback';
    if (p === 'PDF_EXPORT') return 'pdf';
    if (p === 'EDITOR_SESSION') return 'session';
    return p as 'file' | 'callback' | 'session' | 'pdf';
  });
  // Allow 'file' token to also be checked against FILE_DOWNLOAD/PDF_EXPORT in tests
  const check = verifyDocumentAccessToken(token, expectedDocId);
  if (!check.valid) return check;
  if (
    mappedPurposes &&
    mappedPurposes.length > 0 &&
    check.payload &&
    !mappedPurposes.includes(check.payload.purpose)
  ) {
    return { valid: false, reason: `Token purpose '${check.payload.purpose}' not permitted` };
  }
  return check;
}

