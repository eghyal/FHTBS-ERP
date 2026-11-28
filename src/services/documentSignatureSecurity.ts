import crypto from "crypto";
import { unzipSync, strFromU8 } from "fflate";
import db from "../db/database.ts";
import { stripMetaBlocks } from "./workspaceDocumentUtils.ts";
import {
  deriveVisualProfileFromFingerprint,
  type PerUserSignatureVisualProfile,
} from "../utils/signatureSealVisuals.ts";
import { parseDocxPackageToBlocks } from "./docxEngine.ts";

export type SignatureSealStatus = "ACTIVE" | "SUPERSEDED" | "REVOKED";

export interface DocumentSignatureSealRecord {
  seal_code: string;
  document_id: string;
  document_code: string;
  document_title: string;
  document_version: number;
  content_sha256: string;
  signer_user_id: string;
  signer_username: string;
  signer_name: string;
  signer_role: string;
  signer_department: string;
  signer_fingerprint: string;
  hmac_signature: string;
  nonce: string;
  status: SignatureSealStatus;
  issued_at: string;
  revoked_at?: string | null;
  revoked_reason?: string | null;
}

export interface EmbeddedSecuritySealEnvelope {
  v: 1;
  sealCode: string;
  documentId: string;
  documentCode: string;
  documentVersion: number;
  contentSha256: string;
  signerName: string;
  signerRole: string;
  signerDepartment: string;
  signerFingerprint: string;
  issuedAt: string;
  nonce: string;
  hmac: string;
}

export type VerificationVerdict =
  | "VERIFIED"
  | "SUPERSEDED"
  | "TAMPERED"
  | "REVOKED"
  | "NOT_FOUND";

export interface SealVerificationResult {
  verdict: VerificationVerdict;
  headline: string;
  explanation: string;
  sealCode: string;
  hmacValid: boolean;
  contentHashMatch: boolean;
  registryStatus: SignatureSealStatus | "UNKNOWN";
  document?: {
    documentCode: string;
    title: string;
    department: string;
    signedVersion: number;
    currentVersion?: number;
    currentStatus?: string;
    contentSha256: string;
    liveContentSha256?: string;
  };
  signer?: {
    name: string;
    role: string;
    department: string;
    fingerprint: string;
    issuedAt: string;
    visualProfile: PerUserSignatureVisualProfile;
  };
  revokedReason?: string | null;
  verifiedAt: string;
}

let sealTableReady = false;

export function ensureDocumentSignatureSealsTable(): void {
  if (sealTableReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS document_signature_seals (
      seal_code TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      document_code TEXT NOT NULL,
      document_title TEXT NOT NULL,
      document_version INTEGER NOT NULL DEFAULT 1,
      content_sha256 TEXT NOT NULL,
      signer_user_id TEXT NOT NULL,
      signer_username TEXT NOT NULL,
      signer_name TEXT NOT NULL,
      signer_role TEXT NOT NULL,
      signer_department TEXT NOT NULL,
      signer_fingerprint TEXT NOT NULL,
      hmac_signature TEXT NOT NULL,
      nonce TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      issued_at TEXT NOT NULL,
      revoked_at TEXT,
      revoked_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_doc_seals_document_id ON document_signature_seals(document_id);
    CREATE INDEX IF NOT EXISTS idx_doc_seals_signer ON document_signature_seals(signer_user_id);
    CREATE INDEX IF NOT EXISTS idx_doc_seals_status ON document_signature_seals(status);
  `);
  sealTableReady = true;
}

function resolveDocumentSignatureSecret(): string {
  const envSecret = (process.env.DOC_SIGNATURE_SECRET || "").trim();
  if (envSecret.length >= 32) {
    return envSecret;
  }

  if ((global as any).__erp_doc_signature_secret) {
    return (global as any).__erp_doc_signature_secret;
  }

  try {
    const row = db
      .prepare(
        "SELECT value FROM system_settings WHERE key = 'doc_signature_hmac_secret'",
      )
      .get() as { value?: string } | undefined;
    const stored = (row?.value || "").trim();
    if (stored.length >= 64) {
      (global as any).__erp_doc_signature_secret = stored;
      return stored;
    }
    const generated = crypto.randomBytes(64).toString("hex");
    db.prepare(
      "INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('doc_signature_hmac_secret', ?, CURRENT_TIMESTAMP)",
    ).run(generated);
    (global as any).__erp_doc_signature_secret = generated;
    return generated;
  } catch {
    const ephemeral = crypto.randomBytes(64).toString("hex");
    (global as any).__erp_doc_signature_secret = ephemeral;
    return ephemeral;
  }
}

/**
 * Normalizes a block array into a deterministic canonical representation so that
 * attaching visual seal metadata or reordering object keys never breaks hash verification,
 * while modifying even 1 character of actual document content changes the SHA-256 digest.
 */
function canonicalizeValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) return val.map(canonicalizeValue);
  if (typeof val === "object") {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      // Strip volatile UI / seal overlay and auto-defaulted layout alignment fields
      // so sealing or DOCX export normalization never alters the semantic content hash
      if (
        k === "signatureSeal" ||
        k === "sealCode" ||
        k === "signerFingerprint" ||
        k === "verifiedAt" ||
        k === "selected" ||
        k === "isFocused" ||
        k === "alignment" ||
        k === "align" ||
        k === "verticalAlignment" ||
        k === "verticalAlign"
      ) {
        continue;
      }
      const v = (val as Record<string, unknown>)[k];
      if (v !== undefined) {
        sorted[k] = canonicalizeValue(v);
      }
    }
    return sorted;
  }
  return val;
}

export function computeCanonicalDocumentHash(blocks: any[]): string {
  const cleanBlocks = stripMetaBlocks(Array.isArray(blocks) ? blocks : []);
  const canonicalJson = JSON.stringify(canonicalizeValue(cleanBlocks));
  return crypto.createHash("sha256").update(canonicalJson, "utf8").digest("hex");
}

/**
 * Derives a unique, server-bound per-user cryptographic signer fingerprint.
 * Different users always produce distinct fingerprints and visual security patterns.
 */
export function derivePerUserSignerFingerprint(params: {
  userId: string;
  username: string;
  role?: string;
}): string {
  const secret = resolveDocumentSignatureSecret();
  const payload = `SIGNER_V1|${String(params.userId || "").trim().toLowerCase()}|${String(params.username || "").trim().toLowerCase()}|${String(params.role || "USER").trim().toUpperCase()}`;
  const hex = crypto
    .createHmac("sha256", secret)
    .update(payload, "utf8")
    .digest("hex")
    .slice(0, 16)
    .toUpperCase();
  return `FP-${hex}`;
}

function buildSealCanonicalSigningString(fields: {
  sealCode: string;
  documentId: string;
  documentCode: string;
  documentVersion: number;
  contentSha256: string;
  signerUserId: string;
  signerFingerprint: string;
  issuedAt: string;
  nonce: string;
}): string {
  return [
    "PJ_DOC_SEAL_V1",
    fields.sealCode,
    fields.documentId,
    fields.documentCode,
    String(fields.documentVersion),
    fields.contentSha256,
    fields.signerUserId,
    fields.signerFingerprint,
    fields.issuedAt,
    fields.nonce,
  ].join("|");
}

export function computeSealHmac(fields: {
  sealCode: string;
  documentId: string;
  documentCode: string;
  documentVersion: number;
  contentSha256: string;
  signerUserId: string;
  signerFingerprint: string;
  issuedAt: string;
  nonce: string;
}): string {
  const secret = resolveDocumentSignatureSecret();
  const canonical = buildSealCanonicalSigningString(fields);
  return crypto.createHmac("sha256", secret).update(canonical, "utf8").digest("hex");
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const normA = String(a || "").trim().toLowerCase();
  const normB = String(b || "").trim().toLowerCase();
  if (!normA || normA.length !== normB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(normA, "utf8"), Buffer.from(normB, "utf8"));
  } catch {
    return false;
  }
}

function generateCompactSealCode(): string {
  const now = new Date();
  const ym = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, "0")}`;
  const rnd = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `PJ-${ym}-${rnd.slice(0, 4)}-${rnd.slice(4, 8)}`;
}

export function supersedeActiveSealsForDocument(
  documentId: string,
  reason = "Document content revised or updated",
): number {
  ensureDocumentSignatureSealsTable();
  const nowIso = new Date().toISOString();
  const info = db
    .prepare(
      `UPDATE document_signature_seals
       SET status = 'SUPERSEDED', revoked_at = ?, revoked_reason = ?
       WHERE document_id = ? AND status = 'ACTIVE'`,
    )
    .run(nowIso, reason, documentId);
  return Number(info.changes || 0);
}

export function revokeDocumentSeal(
  sealCode: string,
  reason: string,
): boolean {
  ensureDocumentSignatureSealsTable();
  const nowIso = new Date().toISOString();
  const info = db
    .prepare(
      `UPDATE document_signature_seals
       SET status = 'REVOKED', revoked_at = ?, revoked_reason = ?
       WHERE UPPER(seal_code) = UPPER(?)`,
    )
    .run(nowIso, reason || "Revoked by administrator", sealCode.trim());
  return Number(info.changes || 0) > 0;
}

export function issueDocumentSignatureSeal(params: {
  documentId: string;
  documentCode: string;
  documentTitle: string;
  documentVersion: number;
  blocks: any[];
  signerUserId: string;
  signerUsername: string;
  signerName: string;
  signerRole: string;
  signerDepartment: string;
  issuedAt?: string;
}): {
  record: DocumentSignatureSealRecord;
  envelope: EmbeddedSecuritySealEnvelope;
  visualProfile: PerUserSignatureVisualProfile;
} {
  ensureDocumentSignatureSealsTable();

  const issuedAt = params.issuedAt || new Date().toISOString();
  const contentSha256 = computeCanonicalDocumentHash(params.blocks);
  const signerFingerprint = derivePerUserSignerFingerprint({
    userId: params.signerUserId,
    username: params.signerUsername,
    role: params.signerRole,
  });
  const sealCode = generateCompactSealCode();
  const nonce = crypto.randomBytes(12).toString("hex");
  const hmacSignature = computeSealHmac({
    sealCode,
    documentId: params.documentId,
    documentCode: params.documentCode,
    documentVersion: params.documentVersion,
    contentSha256,
    signerUserId: params.signerUserId,
    signerFingerprint,
    issuedAt,
    nonce,
  });

  supersedeActiveSealsForDocument(
    params.documentId,
    `Superseded by newer approval seal ${sealCode} (v${params.documentVersion})`,
  );

  const record: DocumentSignatureSealRecord = {
    seal_code: sealCode,
    document_id: params.documentId,
    document_code: params.documentCode,
    document_title: params.documentTitle,
    document_version: params.documentVersion,
    content_sha256: contentSha256,
    signer_user_id: params.signerUserId,
    signer_username: params.signerUsername,
    signer_name: params.signerName,
    signer_role: params.signerRole,
    signer_department: params.signerDepartment,
    signer_fingerprint: signerFingerprint,
    hmac_signature: hmacSignature,
    nonce,
    status: "ACTIVE",
    issued_at: issuedAt,
    revoked_at: null,
    revoked_reason: null,
  };

  db.prepare(`
    INSERT INTO document_signature_seals (
      seal_code, document_id, document_code, document_title, document_version,
      content_sha256, signer_user_id, signer_username, signer_name, signer_role,
      signer_department, signer_fingerprint, hmac_signature, nonce, status, issued_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.seal_code,
    record.document_id,
    record.document_code,
    record.document_title,
    record.document_version,
    record.content_sha256,
    record.signer_user_id,
    record.signer_username,
    record.signer_name,
    record.signer_role,
    record.signer_department,
    record.signer_fingerprint,
    record.hmac_signature,
    record.nonce,
    record.status,
    record.issued_at,
  );

  const envelope: EmbeddedSecuritySealEnvelope = {
    v: 1,
    sealCode: record.seal_code,
    documentId: record.document_id,
    documentCode: record.document_code,
    documentVersion: record.document_version,
    contentSha256: record.content_sha256,
    signerName: record.signer_name,
    signerRole: record.signer_role,
    signerDepartment: record.signer_department,
    signerFingerprint: record.signer_fingerprint,
    issuedAt: record.issued_at,
    nonce: record.nonce,
    hmac: record.hmac_signature,
  };

  const visualProfile = deriveVisualProfileFromFingerprint(
    record.signer_fingerprint,
    record.signer_name,
  );

  return { record, envelope, visualProfile };
}

export function getLatestSealForDocument(
  documentId: string,
): (DocumentSignatureSealRecord & { visualProfile: PerUserSignatureVisualProfile }) | null {
  ensureDocumentSignatureSealsTable();
  const row = db
    .prepare(
      `SELECT * FROM document_signature_seals
       WHERE document_id = ?
       ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END, issued_at DESC
       LIMIT 1`,
    )
    .get(documentId) as DocumentSignatureSealRecord | undefined;
  if (!row) return null;
  return {
    ...row,
    visualProfile: deriveVisualProfileFromFingerprint(
      row.signer_fingerprint,
      row.signer_name,
    ),
  };
}

export function attachSealMetadataToSignatureBlocks(
  blocks: any[],
  seal: DocumentSignatureSealRecord,
): any[] {
  if (!Array.isArray(blocks)) return [];
  const sealPayload = {
    sealCode: seal.seal_code,
    signerFingerprint: seal.signer_fingerprint,
    signerName: seal.signer_name,
    signerRole: seal.signer_role,
    signerDepartment: seal.signer_department,
    contentSha256: seal.content_sha256,
    issuedAt: seal.issued_at,
    documentVersion: seal.document_version,
    hmacShort: seal.hmac_signature.slice(0, 16).toUpperCase(),
  };

  return blocks.map((b) => {
    if (
      b &&
      (b.type === "SIGNATURE_STAMP" ||
        b.type === "DUAL_SIGNATURE" ||
        b.type === "signature")
    ) {
      return {
        ...b,
        signatoryName: b.signatoryName || seal.signer_name,
        signatureSeal: sealPayload,
      };
    }
    return b;
  });
}

export function verifySealCodeAgainstLiveDocument(
  rawSealCode: string,
): SealVerificationResult {
  ensureDocumentSignatureSealsTable();
  const sealCode = String(rawSealCode || "").trim().toUpperCase();
  const verifiedAt = new Date().toISOString();

  if (!sealCode || sealCode.length < 6 || sealCode.length > 64) {
    return {
      verdict: "NOT_FOUND",
      headline: "Invalid or Unknown Seal Code",
      explanation: "The provided barcode serial does not match any registered ERP signature seal.",
      sealCode,
      hmacValid: false,
      contentHashMatch: false,
      registryStatus: "UNKNOWN",
      verifiedAt,
    };
  }

  const record = db
    .prepare("SELECT * FROM document_signature_seals WHERE UPPER(seal_code) = ? LIMIT 1")
    .get(sealCode) as DocumentSignatureSealRecord | undefined;

  if (!record) {
    return {
      verdict: "NOT_FOUND",
      headline: "Signature Seal Not Registered",
      explanation:
        "No matching cryptographic seal exists in the ERP registry. This barcode may be forged or mistyped.",
      sealCode,
      hmacValid: false,
      contentHashMatch: false,
      registryStatus: "UNKNOWN",
      verifiedAt,
    };
  }

  const expectedHmac = computeSealHmac({
    sealCode: record.seal_code,
    documentId: record.document_id,
    documentCode: record.document_code,
    documentVersion: record.document_version,
    contentSha256: record.content_sha256,
    signerUserId: record.signer_user_id,
    signerFingerprint: record.signer_fingerprint,
    issuedAt: record.issued_at,
    nonce: record.nonce,
  });
  const hmacValid = timingSafeHexEqual(record.hmac_signature, expectedHmac);

  const liveDoc = db
    .prepare(
      "SELECT id, document_code, title, department, status, current_version, content_json FROM workspace_documents WHERE id = ? LIMIT 1",
    )
    .get(record.document_id) as any;

  let liveContentSha256: string | undefined;
  let contentHashMatch = false;
  if (liveDoc) {
    try {
      const liveBlocks = JSON.parse(liveDoc.content_json || "[]");
      liveContentSha256 = computeCanonicalDocumentHash(liveBlocks);
      contentHashMatch = timingSafeHexEqual(record.content_sha256, liveContentSha256);
    } catch {
      contentHashMatch = false;
    }
  }

  const visualProfile = deriveVisualProfileFromFingerprint(
    record.signer_fingerprint,
    record.signer_name,
  );

  const baseResult = {
    sealCode: record.seal_code,
    hmacValid,
    contentHashMatch,
    registryStatus: record.status,
    document: {
      documentCode: record.document_code,
      title: record.document_title,
      department: record.signer_department,
      signedVersion: record.document_version,
      currentVersion: liveDoc ? Number(liveDoc.current_version || 1) : undefined,
      currentStatus: liveDoc?.status,
      contentSha256: record.content_sha256,
      liveContentSha256,
    },
    signer: {
      name: record.signer_name,
      role: record.signer_role,
      department: record.signer_department,
      fingerprint: record.signer_fingerprint,
      issuedAt: record.issued_at,
      visualProfile,
    },
    revokedReason: record.revoked_reason,
    verifiedAt,
  };

  if (!hmacValid) {
    return {
      ...baseResult,
      verdict: "TAMPERED",
      headline: "Cryptographic Signature Mismatch",
      explanation:
        "The stored seal HMAC failed verification. Do not trust this document copy.",
    };
  }

  if (record.status === "REVOKED") {
    return {
      ...baseResult,
      verdict: "REVOKED",
      headline: "Signature Seal Revoked",
      explanation:
        record.revoked_reason ||
        "This signature seal was explicitly revoked by an authorized ERP administrator.",
    };
  }

  if (
    record.status === "SUPERSEDED" ||
    (liveDoc && Number(liveDoc.current_version || 1) > Number(record.document_version || 1))
  ) {
    return {
      ...baseResult,
      verdict: "SUPERSEDED",
      headline: "Outdated / Superseded Document Revision",
      explanation:
        "This signature was authentic at the time of signing, but the document has since been revised. Request the latest approved revision.",
    };
  }

  if (liveDoc && !contentHashMatch) {
    return {
      ...baseResult,
      verdict: "TAMPERED",
      headline: "Document Content Integrity Alert",
      explanation:
        "The document's live content digest no longer matches the SHA-256 hash sealed at approval time.",
    };
  }

  return {
    ...baseResult,
    verdict: "VERIFIED",
    headline: "Authentic & Cryptographically Verified",
    explanation:
      "Signature HMAC, per-user cryptographic fingerprint, and canonical SHA-256 document hash all match the authoritative ERP registry.",
  };
}

/**
 * Forensic verification of an uploaded .docx file:
 * 1) Extracts hidden `word/erp_security_seal.json` from the OOXML ZIP package.
 * 2) Recomputes the canonical SHA-256 hash from the uploaded DOCX's actual blocks.
 * 3) Validates the hidden HMAC signature and cross-checks against the live server registry.
 */
export async function verifyUploadedDocxForensicSeal(
  docxBuffer: Uint8Array,
): Promise<SealVerificationResult & { hiddenSealFound: boolean; fileContentMatchesSeal: boolean }> {
  ensureDocumentSignatureSealsTable();
  const verifiedAt = new Date().toISOString();

  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(docxBuffer);
  } catch {
    return {
      verdict: "NOT_FOUND",
      headline: "Invalid DOCX Package",
      explanation: "The uploaded file is not a valid ZIP/OOXML .docx document.",
      sealCode: "",
      hmacValid: false,
      contentHashMatch: false,
      registryStatus: "UNKNOWN",
      hiddenSealFound: false,
      fileContentMatchesSeal: false,
      verifiedAt,
    };
  }

  const sealEntry = unzipped["word/erp_security_seal.json"];
  if (!sealEntry) {
    return {
      verdict: "NOT_FOUND",
      headline: "No Embedded Cryptographic Seal Found",
      explanation:
        "This DOCX file does not contain a hidden ERP cryptographic seal (`word/erp_security_seal.json`). It may be an unapproved draft or externally recreated file.",
      sealCode: "",
      hmacValid: false,
      contentHashMatch: false,
      registryStatus: "UNKNOWN",
      hiddenSealFound: false,
      fileContentMatchesSeal: false,
      verifiedAt,
    };
  }

  let envelope: EmbeddedSecuritySealEnvelope;
  try {
    envelope = JSON.parse(strFromU8(sealEntry));
  } catch {
    return {
      verdict: "TAMPERED",
      headline: "Corrupted Embedded Cryptographic Seal",
      explanation: "The hidden cryptographic seal inside this DOCX package has been corrupted.",
      sealCode: "",
      hmacValid: false,
      contentHashMatch: false,
      registryStatus: "UNKNOWN",
      hiddenSealFound: true,
      fileContentMatchesSeal: false,
      verifiedAt,
    };
  }

  const parsed = await parseDocxPackageToBlocks(docxBuffer);
  const uploadedContentSha256 = computeCanonicalDocumentHash(parsed.blocks);
  const fileContentMatchesSeal = timingSafeHexEqual(
    uploadedContentSha256,
    envelope.contentSha256,
  );

  const registryCheck = verifySealCodeAgainstLiveDocument(envelope.sealCode);

  // Verify the embedded HMAC directly against the registry record's bound signer_user_id
  const dbRecord = db
    .prepare("SELECT * FROM document_signature_seals WHERE UPPER(seal_code) = UPPER(?) LIMIT 1")
    .get(envelope.sealCode) as DocumentSignatureSealRecord | undefined;

  let embeddedHmacMatches = false;
  if (dbRecord) {
    const recomputedHmac = computeSealHmac({
      sealCode: envelope.sealCode,
      documentId: envelope.documentId,
      documentCode: envelope.documentCode,
      documentVersion: envelope.documentVersion,
      contentSha256: envelope.contentSha256,
      signerUserId: dbRecord.signer_user_id,
      signerFingerprint: envelope.signerFingerprint,
      issuedAt: envelope.issuedAt,
      nonce: envelope.nonce,
    });
    embeddedHmacMatches =
      timingSafeHexEqual(envelope.hmac, recomputedHmac) &&
      timingSafeHexEqual(envelope.hmac, dbRecord.hmac_signature);
  }

  if (!dbRecord || !embeddedHmacMatches) {
    return {
      ...registryCheck,
      verdict: "TAMPERED",
      headline: "Forged or Transplanted Embedded Seal",
      explanation:
        "The hidden cryptographic seal inside this DOCX file failed HMAC verification or does not match the ERP signature registry.",
      hmacValid: false,
      contentHashMatch: fileContentMatchesSeal,
      hiddenSealFound: true,
      fileContentMatchesSeal,
    };
  }

  if (!fileContentMatchesSeal) {
    return {
      ...registryCheck,
      verdict: "TAMPERED",
      headline: "DOCX Content Modified After Signing",
      explanation:
        "The uploaded DOCX contains a real ERP signature seal, but its document content was altered after approval (SHA-256 mismatch).",
      hmacValid: true,
      contentHashMatch: false,
      hiddenSealFound: true,
      fileContentMatchesSeal: false,
    };
  }

  return {
    ...registryCheck,
    hmacValid: true,
    contentHashMatch: true,
    hiddenSealFound: true,
    fileContentMatchesSeal: true,
  };
}
