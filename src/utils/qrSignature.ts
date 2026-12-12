import crypto from "crypto";
import db from "../db/database.ts";
import { encryptQrPayload, decryptQrPayload, verifyAndParseWotQr } from "./qrCrypto.ts";
import { formatDepartmentLevel } from "./departmentFormat.ts";

export { formatDepartmentLevel };

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

let schemaEnsured = false;
function ensureQrSigColumns() {
  if (schemaEnsured) return;
  try {
    const cols = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has("qrsig_kid")) {
      db.exec("ALTER TABLE users ADD COLUMN qrsig_kid TEXT;");
    }
    if (!colNames.has("qrsig_public_key")) {
      db.exec("ALTER TABLE users ADD COLUMN qrsig_public_key TEXT;");
    }
    if (!colNames.has("qrsig_private_key_enc")) {
      db.exec("ALTER TABLE users ADD COLUMN qrsig_private_key_enc TEXT;");
    }
    if (!colNames.has("qrsig_legacy_kid")) {
      db.exec("ALTER TABLE users ADD COLUMN qrsig_legacy_kid TEXT;");
    }
    db.exec("CREATE INDEX IF NOT EXISTS idx_users_qrsig_kid ON users(qrsig_kid);");
    db.exec("CREATE INDEX IF NOT EXISTS idx_users_qrsig_legacy_kid ON users(qrsig_legacy_kid);");
    db.exec(`
      CREATE TABLE IF NOT EXISTS qrsig_verifications (
        short_code TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        doc_type TEXT,
        doc_id TEXT,
        doc_ref TEXT,
        kid TEXT,
        created_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_qrsig_verif_doc ON qrsig_verifications(doc_type, doc_id);
      CREATE INDEX IF NOT EXISTS idx_qrsig_verif_ref ON qrsig_verifications(doc_ref);
    `);
    schemaEnsured = true;
  } catch {
    // Non-fatal if DB isn't ready yet
  }
}

export interface UserQrSigIdentity {
  id: string;
  username: string;
  name: string;
  role: string;
  level: string;
  title: string;
  avatar_url: string | null;
  qrsig_kid: string;
  qrsig_public_key: string;
  qrsig_private_key_enc: string;
}

const ANONYMOUS_KID_REGEX = /^qrsig-[0-9a-f]{16}$/;

function generateOpaqueQrSigKid(): string {
  return `qrsig-${crypto.randomBytes(8).toString("hex")}`;
}

function generateEd25519Keypair(): {
  kid: string;
  publicKeyB64u: string;
  privateKeyEnc: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });

  // SPKI DER for Ed25519 = 12-byte ASN.1 header + 32-byte raw key
  const rawPub = publicKey.subarray(ED25519_SPKI_PREFIX.length);
  const publicKeyB64u = rawPub.toString("base64url");
  const privateKeyB64u = privateKey.toString("base64url");
  const privateKeyEnc = encryptQrPayload(privateKeyB64u);
  const kid = generateOpaqueQrSigKid();

  return { kid, publicKeyB64u, privateKeyEnc };
}

export function findUserForQrSig(identifier: string): any | null {
  const clean = String(identifier || "").trim().replace(/^@/, "");
  if (!clean) return null;
  ensureQrSigColumns();

  return (
    db
      .prepare(
        `SELECT id, username, name, role, level, status, avatar_url, qrsig_kid, qrsig_legacy_kid, qrsig_public_key, qrsig_private_key_enc
         FROM users
         WHERE LOWER(TRIM(username)) = LOWER(?)
            OR LOWER(TRIM(id)) = LOWER(?)
            OR LOWER(TRIM(name)) = LOWER(?)
         ORDER BY CASE WHEN LOWER(TRIM(username)) = LOWER(?) THEN 0 ELSE 1 END
         LIMIT 1`,
      )
      .get(clean, clean, clean, clean) || null
  );
}

export function ensureUserQrSigKeypair(identifier: string): UserQrSigIdentity | null {
  const user = findUserForQrSig(identifier);
  if (!user) return null;

  let kid = user.qrsig_kid as string | null;
  let publicKey = user.qrsig_public_key as string | null;
  let privateKeyEnc = user.qrsig_private_key_enc as string | null;

  if (!kid || !publicKey || !privateKeyEnc || !decryptQrPayload(privateKeyEnc)) {
    const generated = generateEd25519Keypair();
    const legacyKid = kid && !ANONYMOUS_KID_REGEX.test(kid) ? kid : user.qrsig_legacy_kid || null;
    kid = generated.kid;
    publicKey = generated.publicKeyB64u;
    privateKeyEnc = generated.privateKeyEnc;
    db.prepare(
      `UPDATE users SET qrsig_kid = ?, qrsig_legacy_kid = COALESCE(qrsig_legacy_kid, ?), qrsig_public_key = ?, qrsig_private_key_enc = ? WHERE id = ?`,
    ).run(kid, legacyKid, publicKey, privateKeyEnc, user.id);
  } else if (!ANONYMOUS_KID_REGEX.test(kid)) {
    // Anonymize legacy username-embedded qrsig_kid (e.g. qrsig-eghy-...) into random secret hex KID
    const prevKid = kid;
    kid = generateOpaqueQrSigKid();
    db.prepare(
      `UPDATE users SET qrsig_kid = ?, qrsig_legacy_kid = COALESCE(qrsig_legacy_kid, ?) WHERE id = ?`,
    ).run(kid, prevKid, user.id);
  }

  return {
    id: user.id,
    username: user.username,
    name: user.name || user.username,
    role: user.role || "STAFF",
    level: user.level || "STAFF",
    title: formatDepartmentLevel(user.role, user.level),
    avatar_url: user.avatar_url || null,
    qrsig_kid: kid,
    qrsig_public_key: publicKey,
    qrsig_private_key_enc: privateKeyEnc,
  };
}

export function backfillAllUserQrSigKeypairs(): number {
  ensureQrSigColumns();
  const rows = db
    .prepare(
      `SELECT id, username, qrsig_kid, qrsig_public_key, qrsig_private_key_enc FROM users
       WHERE (status = 'APPROVED' OR status = 'ACTIVE' OR status IS NULL)`,
    )
    .all() as Array<{
      id: string;
      username: string;
      qrsig_kid: string | null;
      qrsig_public_key: string | null;
      qrsig_private_key_enc: string | null;
    }>;

  let count = 0;
  for (const r of rows) {
    const needsSetup =
      !r.qrsig_kid ||
      !ANONYMOUS_KID_REGEX.test(r.qrsig_kid) ||
      !r.qrsig_public_key ||
      !r.qrsig_private_key_enc;
    if (needsSetup && ensureUserQrSigKeypair(r.username)) {
      count++;
    }
  }
  return count;
}

export function getPublicQrSigKeyDirectory() {
  ensureQrSigColumns();
  backfillAllUserQrSigKeypairs();
  const rows = db
    .prepare(
      `SELECT qrsig_kid, qrsig_public_key
       FROM users
       WHERE (status = 'APPROVED' OR status = 'ACTIVE' OR status IS NULL)
         AND qrsig_kid IS NOT NULL AND qrsig_public_key IS NOT NULL
       ORDER BY qrsig_kid ASC`,
    )
    .all() as Array<{
      qrsig_kid: string;
      qrsig_public_key: string;
    }>;

  // Expose anonymous JWK public keys only (no username or personal name leakage)
  return rows.map((r) => ({
    kid: r.qrsig_kid,
    kty: "OKP",
    crv: "Ed25519",
    alg: "EdDSA",
    use: "sig",
    x: r.qrsig_public_key,
  }));
}

export interface QrSigPayload {
  v: 1 | 2;
  alg: "EdDSA";
  kid: string;
  nonce?: string;
  enc?: string;
  sub?: string;
  name?: string;
  title?: string;
  dept?: string;
  lvl?: string;
  docType?: string;
  docId?: string;
  docRef?: string;
  slot?: string;
  iat?: string;
}

export interface SignedQrSigResult {
  token: string;
  shortCode: string;
  shortUrl: string;
  payload: QrSigPayload;
  signer: {
    username: string;
    name: string;
    role: string;
    level: string;
    title: string;
    kid: string;
    avatar_url: string | null;
  };
}

export function deriveShortVerificationCode(token: string): {
  shortCode: string;
  shortUrl: string;
} {
  const parts = String(token || "").trim().split(".");
  const sigPart = parts[2] || parts[1] || token;
  const clean = sigPart.replace(/[^A-Za-z0-9]/g, "").slice(0, 10).toUpperCase();
  const shortCode = `SIG-${clean || "VERIFIED"}`;
  const shortUrl = `https://fhtbs-erp.shared/v/${shortCode}`;
  return { shortCode, shortUrl };
}

export function signDocumentQrSig(params: {
  signerIdentifier: string;
  docType: string;
  docId: string;
  docRef?: string;
  slot?: string;
  issuedAt?: string;
}): SignedQrSigResult | null {
  const identity = ensureUserQrSigKeypair(params.signerIdentifier);
  if (!identity) return null;

  const privB64u = decryptQrPayload(identity.qrsig_private_key_enc);
  if (!privB64u) return null;

  const privateKeyObj = crypto.createPrivateKey({
    key: Buffer.from(privB64u, "base64url"),
    format: "der",
    type: "pkcs8",
  });

  const cleanDocId = String(params.docId || "").trim() || "DOC";
  const cleanDocRef = String(params.docRef || cleanDocId).trim() || cleanDocId;
  const cleanDocType = String(params.docType || "DOCUMENT").trim().toUpperCase();
  const cleanIssuedAt = params.issuedAt || new Date().toISOString();

  // Private & randomized claims: excludes username & personal name, encrypted with AES-256 + random salt
  const privateClaims = {
    docType: cleanDocType,
    docId: cleanDocId,
    docRef: cleanDocRef,
    ...(params.slot ? { slot: String(params.slot).trim().toUpperCase() } : {}),
    iat: cleanIssuedAt,
    jti: crypto.randomBytes(8).toString("hex"),
  };

  const payload: QrSigPayload = {
    v: 2,
    alg: "EdDSA",
    kid: identity.qrsig_kid,
    nonce: crypto.randomBytes(12).toString("base64url"),
    enc: encryptQrPayload(JSON.stringify(privateClaims)),
  };

  const payloadB64u = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signingInput = `QRSIG1.${payloadB64u}`;
  const sig = crypto.sign(null, Buffer.from(signingInput, "utf8"), privateKeyObj).toString("base64url");
  const token = `${signingInput}.${sig}`;
  const { shortCode, shortUrl } = deriveShortVerificationCode(token);

  ensureQrSigColumns();
  try {
    db.prepare(
      `INSERT OR REPLACE INTO qrsig_verifications (short_code, token, doc_type, doc_id, doc_ref, kid, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(shortCode, token, cleanDocType, cleanDocId, cleanDocRef, identity.qrsig_kid, cleanIssuedAt);
  } catch (err) {
    console.warn("[QRSig] Failed to record verification short code:", err);
  }

  return {
    token,
    shortCode,
    shortUrl,
    payload,
    signer: {
      username: "",
      name: "Authorized Signatory",
      role: identity.role,
      level: identity.level,
      title: identity.title,
      kid: identity.qrsig_kid,
      avatar_url: null,
    },
  };
}

export type QrSigVerifyStatus = "verified" | "invalid" | "unverifiable" | "unsigned";

export interface QrSigVerificationResult {
  status: QrSigVerifyStatus;
  isValid: boolean;
  format: "QRSIG1" | "WOT_HMAC" | "LEGACY_URL" | "PLAIN";
  reason: string;
  message: string;
  token?: string;
  payload?: Record<string, any>;
  signer?: {
    username: string;
    name: string;
    role: string;
    level: string;
    title: string;
    kid: string;
    avatar_url: string | null;
  };
  doc: {
    docType?: string;
    docId?: string;
    docRef?: string;
    issuedAt?: string;
    slot?: string;
    searchQuery: string;
    dbFound?: boolean;
    dbStatus?: string;
  };
}

function lookupDocumentInDb(docType?: string, docId?: string, docRef?: string): {
  found: boolean;
  status?: string;
  searchQuery: string;
} {
  const fallbackQuery = String(docRef || docId || "").trim();
  const keyA = String(docId || "").trim();
  const keyB = String(docRef || "").trim();
  const upperType = String(docType || "").toUpperCase();

  try {
    if (upperType === "PO" || upperType === "PURCHASE_ORDER") {
      const row = db
        .prepare("SELECT po_number, status FROM purchase_orders WHERE id = ? OR po_number = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.po_number || fallbackQuery };
    } else if (upperType === "PR" || upperType === "PURCHASE_REQUEST" || upperType === "REQ") {
      const row = db
        .prepare("SELECT pr_number, status FROM purchase_requests WHERE id = ? OR pr_number = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.pr_number || fallbackQuery };
    } else if (upperType === "GRN") {
      const row = db
        .prepare("SELECT id, qc_status FROM grns WHERE id = ? OR id = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.qc_status, searchQuery: row.id || fallbackQuery };
    } else if (upperType === "QUOTATION" || upperType === "QT") {
      const row = db
        .prepare("SELECT quotation_number, status FROM quotations WHERE id = ? OR quotation_number = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.quotation_number || fallbackQuery };
    } else if (upperType === "INVOICE" || upperType === "CI") {
      const row = db
        .prepare("SELECT ci_number, status FROM commercial_invoices WHERE id = ? OR ci_number = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.ci_number || fallbackQuery };
    } else if (upperType === "DN" || upperType === "DELIVERY_NOTE") {
      const row = db
        .prepare("SELECT dn_number, status FROM delivery_notes WHERE id = ? OR dn_number = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.dn_number || fallbackQuery };
    } else if (upperType === "NTP" || upperType === "PROJECT" || upperType === "SPK") {
      const row = db
        .prepare("SELECT id, status FROM projects WHERE id = ? OR ntp_number = ? OR spk_number = ? LIMIT 1")
        .get(keyA, keyB, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.id || fallbackQuery };
    } else if (upperType === "FGR") {
      const row = db
        .prepare("SELECT id, fgr_number, project_id, qc_status FROM finished_goods_reports WHERE id = ? OR fgr_number = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.qc_status || "REPORTED", searchQuery: row.project_id || fallbackQuery };
    } else if (upperType === "NDP") {
      const row = db
        .prepare("SELECT id, project_id, status FROM notice_to_down_processes WHERE id = ? OR project_id = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.project_id || fallbackQuery };
    } else if (upperType === "BOP") {
      const row = db
        .prepare("SELECT id, project_id, status FROM bill_of_processes WHERE id = ? OR project_id = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.project_id || fallbackQuery };
    } else if (upperType === "WORKSPACE_DOC") {
      const row = db
        .prepare("SELECT id, doc_number, status FROM workspace_documents WHERE id = ? OR doc_number = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.doc_number || fallbackQuery };
    } else if (upperType === "GENERAL_REQ") {
      const row = db
        .prepare("SELECT id, req_number, status FROM general_requests WHERE id = ? OR req_number = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.req_number || fallbackQuery };
    } else if (upperType === "VOUCHER") {
      const row = db
        .prepare("SELECT id, voucher_no, status FROM hr_operational_vouchers WHERE id = ? OR voucher_no = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status, searchQuery: row.voucher_no || fallbackQuery };
    } else if (upperType === "PAYSLIP") {
      const row = db
        .prepare("SELECT id, period_month, status FROM hr_payslips WHERE id = ? LIMIT 1")
        .get(keyA) as any;
      if (row) return { found: true, status: row.status || "ISSUED", searchQuery: fallbackQuery };
    } else if (upperType === "STAMPED_DOCUMENT" || upperType === "STAMP") {
      const row = db
        .prepare("SELECT id, document_code, status FROM stamped_documents WHERE id = ? OR document_code = ? LIMIT 1")
        .get(keyA, keyB) as any;
      if (row) return { found: true, status: row.status || "APPROVED", searchQuery: row.document_code || fallbackQuery };
    }
  } catch {
    // Table optional / fallback
  }
  return { found: false, searchQuery: fallbackQuery };
}

function extractQrSigTokenFromInput(rawInput: string): string | null {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("QRSIG1.")) {
    return trimmed.split(/\s+/)[0];
  }

  // Short verification code lookup (SIG-...) across full base64url alphanumeric codes
  const shortMatch = trimmed.match(/(?:^|\/v\/)(SIG-[A-Za-z0-9]{6,20})/i);
  if (shortMatch) {
    const targetShort = shortMatch[1].toUpperCase();
    ensureQrSigColumns();
    try {
      const row = db
        .prepare("SELECT token FROM qrsig_verifications WHERE UPPER(short_code) = ? LIMIT 1")
        .get(targetShort) as any;
      if (row?.token && row.token.startsWith("QRSIG1.")) {
        return row.token;
      }

      // Lazy backfill check for pre-existing authorized Stamp It documents
      const stampedRows = db
        .prepare(
          "SELECT id, document_code, qrsig_token, qrsig_kid, approved_at FROM stamped_documents WHERE qrsig_token IS NOT NULL ORDER BY approved_at DESC LIMIT 500",
        )
        .all() as Array<{
        id: string;
        document_code: string;
        qrsig_token: string;
        qrsig_kid?: string;
        approved_at?: string;
      }>;
      for (const s of stampedRows) {
        if (s.qrsig_token?.startsWith("QRSIG1.")) {
          const derived = deriveShortVerificationCode(s.qrsig_token);
          if (derived.shortCode.toUpperCase() === targetShort) {
            try {
              db.prepare(
                `INSERT OR IGNORE INTO qrsig_verifications (short_code, token, doc_type, doc_id, doc_ref, kid, created_at)
                 VALUES (?, ?, 'STAMPED_DOCUMENT', ?, ?, ?, ?)`,
              ).run(
                derived.shortCode,
                s.qrsig_token,
                s.id,
                s.document_code,
                s.qrsig_kid || null,
                s.approved_at || new Date().toISOString(),
              );
            } catch {}
            return s.qrsig_token;
          }
        }
      }
    } catch {}
  }

  // Extract from URL query param ?qrsig=... or hash #qrsig=... or document path lookup
  try {
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("/")) {
      const u = new URL(trimmed, "https://localhost");
      const qrsigParam =
        u.searchParams.get("qrsig") || u.searchParams.get("sig") || u.searchParams.get("token");
      if (qrsigParam && qrsigParam.startsWith("QRSIG1.")) {
        return qrsigParam;
      }

      // Check path /doc/:id or query ?q=:id
      const docPathMatch = u.pathname.match(/\/doc\/([^/?#]+)/i);
      const queryDocId = docPathMatch
        ? decodeURIComponent(docPathMatch[1])
        : u.searchParams.get("q") || u.searchParams.get("id");
      if (queryDocId) {
        ensureQrSigColumns();
        try {
          const row = db
            .prepare(
              "SELECT token FROM qrsig_verifications WHERE doc_ref = ? OR doc_id = ? ORDER BY created_at DESC LIMIT 1",
            )
            .get(queryDocId, queryDocId) as any;
          if (row?.token && row.token.startsWith("QRSIG1.")) {
            return row.token;
          }
        } catch {}
      }
    }
  } catch {
    // Not a URL
  }

  const inlineMatch = trimmed.match(/QRSIG1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
  return inlineMatch ? inlineMatch[0] : null;
}

export function verifyQrSigInput(rawInput: string): QrSigVerificationResult {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) {
    return {
      status: "invalid",
      isValid: false,
      format: "PLAIN",
      reason: "EMPTY_INPUT",
      message: "Scanned QR payload is empty.",
      doc: { searchQuery: "" },
    };
  }

  ensureQrSigColumns();

  // 1. Check for QRSIG1.<payload>.<sig> token
  const qrSigToken = extractQrSigTokenFromInput(trimmed);
  if (qrSigToken) {
    const parts = qrSigToken.split(".");
    if (parts.length !== 3 || parts[0] !== "QRSIG1" || !parts[1] || !parts[2]) {
      return {
        status: "invalid",
        isValid: false,
        format: "QRSIG1",
        reason: "MALFORMED_QRSIG_TOKEN",
        message: "Invalid QRSig signature format.",
        token: qrSigToken,
        doc: { searchQuery: "" },
      };
    }

    const [, payloadB64u, sigB64u] = parts;
    let payload: any;
    try {
      payload = JSON.parse(Buffer.from(payloadB64u, "base64url").toString("utf8"));
    } catch {
      return {
        status: "invalid",
        isValid: false,
        format: "QRSIG1",
        reason: "CORRUPTED_PAYLOAD",
        message: "QRSig payload could not be decoded (corrupted or tampered).",
        token: qrSigToken,
        doc: { searchQuery: "" },
      };
    }

    let claims: Record<string, any> = payload;
    if (payload?.v === 2 || typeof payload?.enc === "string") {
      const decryptedJson = decryptQrPayload(String(payload?.enc || ""));
      if (!decryptedJson) {
        return {
          status: "invalid",
          isValid: false,
          format: "QRSIG1",
          reason: "CORRUPTED_PRIVATE_PAYLOAD",
          message: "QRSig encrypted payload could not be decrypted or was tampered.",
          token: qrSigToken,
          doc: { searchQuery: "" },
        };
      }
      try {
        claims = JSON.parse(decryptedJson);
      } catch {
        return {
          status: "invalid",
          isValid: false,
          format: "QRSIG1",
          reason: "CORRUPTED_PRIVATE_PAYLOAD",
          message: "QRSig encrypted payload is malformed.",
          token: qrSigToken,
          doc: { searchQuery: "" },
        };
      }
    }

    const dbDoc = lookupDocumentInDb(claims?.docType, claims?.docId, claims?.docRef);
    const searchQuery = dbDoc.searchQuery || String(claims?.docRef || claims?.docId || "").trim();
    const kid = String(payload?.kid || "").trim();
    const claimedSub = String(payload?.sub || "").trim();
    const isPrivateV2 = payload?.v === 2 || Boolean(payload?.enc);

    if (!kid || (!isPrivateV2 && !claimedSub)) {
      return {
        status: "invalid",
        isValid: false,
        format: "QRSIG1",
        reason: "MISSING_SIGNER_CLAIMS",
        message: "QRSig payload is missing required key ID (kid).",
        token: qrSigToken,
        payload: claims,
        doc: {
          docType: claims?.docType,
          docId: claims?.docId,
          docRef: claims?.docRef,
          issuedAt: claims?.iat,
          slot: claims?.slot,
          searchQuery,
          dbFound: dbDoc.found,
          dbStatus: dbDoc.status,
        },
      };
    }

    // Resolve public key by active qrsig_kid or legacy key ID
    const keyUser = db
      .prepare(
        `SELECT id, username, name, role, level, status, qrsig_kid, qrsig_public_key
         FROM users WHERE qrsig_kid = ? OR qrsig_legacy_kid = ? LIMIT 1`,
      )
      .get(kid, kid) as any;

    if (!keyUser) {
      return {
        status: "unverifiable",
        isValid: false,
        format: "QRSIG1",
        reason: "UNKNOWN_KEY_ID",
        message: `Unrecognized signing key (${kid}). Signer public key not found in ERP key registry.`,
        token: qrSigToken,
        payload: claims,
        doc: {
          docType: claims?.docType,
          docId: claims?.docId,
          docRef: claims?.docRef,
          issuedAt: claims?.iat,
          slot: claims?.slot,
          searchQuery,
          dbFound: dbDoc.found,
          dbStatus: dbDoc.status,
        },
      };
    }

    const resolvedTitle = formatDepartmentLevel(keyUser.role, keyUser.level);
    const anonymizedSignerInfo = {
      username: "",
      name: "Authorized Signatory",
      role: keyUser.role,
      level: keyUser.level,
      title: resolvedTitle,
      kid: keyUser.qrsig_kid,
      avatar_url: null,
    };

    // Check account status & legacy subject ownership binding
    if (keyUser.status && keyUser.status !== "APPROVED" && keyUser.status !== "ACTIVE") {
      return {
        status: "invalid",
        isValid: false,
        format: "QRSIG1",
        reason: "SIGNER_SUSPENDED",
        message: `Signer authority (${resolvedTitle}) is suspended or unapproved (${keyUser.status}).`,
        token: qrSigToken,
        payload: claims,
        signer: anonymizedSignerInfo,
        doc: {
          docType: claims?.docType,
          docId: claims?.docId,
          docRef: claims?.docRef,
          issuedAt: claims?.iat,
          slot: claims?.slot,
          searchQuery,
          dbFound: dbDoc.found,
          dbStatus: dbDoc.status,
        },
      };
    }

    if (!isPrivateV2 && claimedSub && keyUser.username.toLowerCase() !== claimedSub.toLowerCase()) {
      return {
        status: "invalid",
        isValid: false,
        format: "QRSIG1",
        reason: "IDENTITY_BINDING_MISMATCH",
        message: "Signature key binding mismatch.",
        token: qrSigToken,
        payload: claims,
        doc: {
          docType: claims?.docType,
          docId: claims?.docId,
          docRef: claims?.docRef,
          issuedAt: claims?.iat,
          slot: claims?.slot,
          searchQuery,
          dbFound: dbDoc.found,
          dbStatus: dbDoc.status,
        },
      };
    }

    // Perform cryptographic Ed25519 signature verification
    try {
      const rawPubBuf = Buffer.from(String(keyUser.qrsig_public_key), "base64url");
      const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, rawPubBuf]);
      const publicKeyObj = crypto.createPublicKey({
        key: spkiDer,
        format: "der",
        type: "spki",
      });
      const signingInput = Buffer.from(`QRSIG1.${payloadB64u}`, "utf8");
      const signatureBuf = Buffer.from(sigB64u, "base64url");

      const ok =
        signatureBuf.length === 64 && crypto.verify(null, signingInput, publicKeyObj, signatureBuf);

      if (!ok) {
        return {
          status: "invalid",
          isValid: false,
          format: "QRSIG1",
          reason: "SIGNATURE_MISMATCH",
          message: "Ed25519 cryptographic signature failed verification — document QR data may have been tampered.",
          token: qrSigToken,
          payload: claims,
          signer: anonymizedSignerInfo,
          doc: {
            docType: claims?.docType,
            docId: claims?.docId,
            docRef: claims?.docRef,
            issuedAt: claims?.iat,
            slot: claims?.slot,
            searchQuery,
            dbFound: dbDoc.found,
            dbStatus: dbDoc.status,
          },
        };
      }

      return {
        status: "verified",
        isValid: true,
        format: "QRSIG1",
        reason: "ED25519_VERIFIED",
        message: `Authentic Ed25519 e-signature verified (${resolvedTitle}).`,
        token: qrSigToken,
        payload: claims,
        signer: anonymizedSignerInfo,
        doc: {
          docType: claims?.docType,
          docId: claims?.docId,
          docRef: claims?.docRef,
          issuedAt: claims?.iat,
          slot: claims?.slot,
          searchQuery,
          dbFound: dbDoc.found,
          dbStatus: dbDoc.status,
        },
      };
    } catch {
      return {
        status: "invalid",
        isValid: false,
        format: "QRSIG1",
        reason: "CRYPTO_VERIFY_ERROR",
        message: "Cryptographic verification failed due to malformed signature bytes.",
        token: qrSigToken,
        payload: claims,
        doc: {
          docType: claims?.docType,
          docId: claims?.docId,
          docRef: claims?.docRef,
          issuedAt: claims?.iat,
          slot: claims?.slot,
          searchQuery,
          dbFound: dbDoc.found,
          dbStatus: dbDoc.status,
        },
      };
    }
  }

  // 2. Check for encrypted WOT HMAC QR (`ivHex:cipherHex`)
  if (trimmed.includes(":") && !trimmed.startsWith("http") && !trimmed.startsWith("{")) {
    const wotRes = verifyAndParseWotQr(trimmed);
    if (!wotRes.isFallbackLot) {
      const searchQ = wotRes.payload?.prj || wotRes.payload?.lot || wotRes.payload?.wot_id || "";
      if (wotRes.isValid) {
        return {
          status: "verified",
          isValid: true,
          format: "WOT_HMAC",
          reason: "WOT_HMAC_VERIFIED",
          message: `Authentic Shop-Floor WOT QR verified (Lot ${wotRes.payload?.lot || wotRes.payload?.wot_id}).`,
          payload: wotRes.payload,
          doc: {
            docType: "WOT",
            docId: wotRes.payload?.wot_id,
            docRef: wotRes.payload?.lot,
            issuedAt: wotRes.payload?.ts,
            searchQuery: searchQ,
          },
        };
      }
      return {
        status: "invalid",
        isValid: false,
        format: "WOT_HMAC",
        reason: wotRes.reason || "INVALID_WOT_SIGNATURE",
        message: "WOT QR signature failed HMAC-SHA256 verification.",
        payload: wotRes.payload,
        doc: {
          docType: "WOT",
          docId: wotRes.payload?.wot_id,
          docRef: wotRes.payload?.lot,
          searchQuery: searchQ,
        },
      };
    }
  }

  // 3. Legacy ERP URL or plain reference (unsigned)
  let extractedQuery = trimmed;
  let format: "LEGACY_URL" | "PLAIN" = "PLAIN";
  let extractedDocType: string | undefined;

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("/")) {
    format = "LEGACY_URL";
    try {
      const urlObj = new URL(trimmed, "https://localhost");
      const qParam = urlObj.searchParams.get("q");
      if (qParam) {
        extractedQuery = qParam;
      } else {
        const segs = urlObj.pathname.split("/").filter(Boolean);
        if (segs.length >= 2 && segs[0] === "doc") {
          extractedDocType = segs[1]?.toUpperCase();
          extractedQuery = decodeURIComponent(segs[segs.length - 1]);
        } else if (segs.length > 0) {
          extractedQuery = decodeURIComponent(segs[segs.length - 1]);
        }
      }
    } catch {}
  }

  return {
    status: "unsigned",
    isValid: false,
    format,
    reason: "NO_QRSIG_SIGNATURE",
    message: "No Ed25519 QRSig digital signature present in this QR/code (unsigned reference).",
    doc: {
      docType: extractedDocType,
      docRef: extractedQuery,
      searchQuery: extractedQuery,
    },
  };
}
