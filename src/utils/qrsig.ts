import crypto from "crypto";
import db from "../db/database.ts";
import { encryptQrPayload, decryptQrPayload, verifyAndParseWotQr } from "./qrCrypto.ts";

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
    db.exec("CREATE INDEX IF NOT EXISTS idx_users_qrsig_kid ON users(qrsig_kid);");
    schemaEnsured = true;
  } catch {
    // Non-fatal if DB isn't ready yet
  }
}

const ROLE_DISPLAY_MAP: Record<string, string> = {
  PRODUCTION: "Production",
  PRODUKSI: "Production",
  ENGINEERING: "Engineering",
  RND: "Engineering",
  RND_LAB: "Engineering",
  QA_QC: "QA & QC",
  QC_QA: "QA & QC",
  QC: "QA & QC",
  QA: "QA & QC",
  HR: "HR",
  GA: "HR",
  GA_UMUM: "HR",
  WAREHOUSE: "Warehouse",
  LOGISTIC: "Warehouse",
  LOGISTICS: "Warehouse",
  PURCHASING: "Purchasing",
  PROCUREMENT: "Purchasing",
  FINANCE: "Finance",
  ACCOUNTING: "Finance",
  SALES: "Sales",
  COMMERCIAL: "Sales",
  PPIC: "PPIC",
  FC: "FC",
  BOD: "BOD",
  DIRECTOR: "Director",
  ADMIN: "Admin",
  SUPERADMIN: "Admin",
  SUPER_ADMIN: "Admin",
  GOD_MODE: "FC",
  OPERATOR: "Operator",
  STAFF: "Staff",
};

const LEVEL_DISPLAY_MAP: Record<string, string> = {
  MANAGER: "Manager",
  SUPERVISOR: "Supervisor",
  STAFF: "Staff",
  DIRECTOR: "Director",
  SUPER_ADMIN: "Admin",
  LEAD: "Lead",
  OPERATOR: "Operator",
};

function toTitleCase(raw: string): string {
  return raw
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const upper = word.toUpperCase();
      if (["FC", "HR", "PPIC", "BOD", "QC", "QA", "IT"].includes(upper)) return upper;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

export function formatDepartmentLevel(role?: string | null, level?: string | null): string {
  const cleanRole = String(role || "").trim();
  const cleanLevel = String(level || "").trim();
  const roleKey = cleanRole.toUpperCase();
  const levelKey = cleanLevel.toUpperCase();

  const deptLabel = cleanRole ? (ROLE_DISPLAY_MAP[roleKey] || toTitleCase(cleanRole)) : "Staff";
  const levelLabel = cleanLevel ? (LEVEL_DISPLAY_MAP[levelKey] || toTitleCase(cleanLevel)) : "";

  if (!levelLabel) return deptLabel;
  if (deptLabel.toLowerCase() === levelLabel.toLowerCase()) return deptLabel;
  if (deptLabel.toLowerCase().endsWith(levelLabel.toLowerCase())) return deptLabel;
  return `${deptLabel} ${levelLabel}`;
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

function generateEd25519Keypair(username: string): {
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

  const slug = username
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 12) || "user";
  const thumbprint = crypto.createHash("sha256").update(rawPub).digest("hex").slice(0, 8);
  const kid = `qrsig-${slug}-${thumbprint}`;

  return { kid, publicKeyB64u, privateKeyEnc };
}

export function findUserForQrSig(identifier: string): any | null {
  const clean = String(identifier || "").trim().replace(/^@/, "");
  if (!clean) return null;
  ensureQrSigColumns();

  return (
    db
      .prepare(
        `SELECT id, username, name, role, level, status, avatar_url, qrsig_kid, qrsig_public_key, qrsig_private_key_enc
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
    const generated = generateEd25519Keypair(user.username);
    kid = generated.kid;
    publicKey = generated.publicKeyB64u;
    privateKeyEnc = generated.privateKeyEnc;
    db.prepare(
      `UPDATE users SET qrsig_kid = ?, qrsig_public_key = ?, qrsig_private_key_enc = ? WHERE id = ?`,
    ).run(kid, publicKey, privateKeyEnc, user.id);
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
      `SELECT id, username FROM users
       WHERE (status = 'APPROVED' OR status = 'ACTIVE' OR status IS NULL)
         AND (qrsig_kid IS NULL OR qrsig_kid = '' OR qrsig_public_key IS NULL OR qrsig_private_key_enc IS NULL)`,
    )
    .all() as Array<{ id: string; username: string }>;

  let count = 0;
  for (const r of rows) {
    if (ensureUserQrSigKeypair(r.username)) {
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
      `SELECT username, name, role, level, qrsig_kid, qrsig_public_key
       FROM users
       WHERE (status = 'APPROVED' OR status = 'ACTIVE' OR status IS NULL)
         AND qrsig_kid IS NOT NULL AND qrsig_public_key IS NOT NULL
       ORDER BY name ASC`,
    )
    .all() as Array<{
      username: string;
      name: string;
      role: string;
      level: string;
      qrsig_kid: string;
      qrsig_public_key: string;
    }>;

  return rows.map((r) => ({
    kid: r.qrsig_kid,
    kty: "OKP",
    crv: "Ed25519",
    alg: "EdDSA",
    use: "sig",
    x: r.qrsig_public_key,
    sub: r.username,
    name: r.name,
    role: r.role,
    level: r.level,
    title: formatDepartmentLevel(r.role, r.level),
  }));
}

export interface QrSigPayload {
  v: 1;
  alg: "EdDSA";
  kid: string;
  sub: string;
  name: string;
  title: string;
  dept: string;
  lvl: string;
  docType: string;
  docId: string;
  docRef: string;
  slot?: string;
  iat: string;
}

export interface SignedQrSigResult {
  token: string;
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

  const payload: QrSigPayload = {
    v: 1,
    alg: "EdDSA",
    kid: identity.qrsig_kid,
    sub: identity.username,
    name: identity.name,
    title: identity.title,
    dept: identity.role,
    lvl: identity.level,
    docType: cleanDocType,
    docId: cleanDocId,
    docRef: cleanDocRef,
    ...(params.slot ? { slot: String(params.slot).trim().toUpperCase() } : {}),
    iat: params.issuedAt || new Date().toISOString(),
  };

  const payloadB64u = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signingInput = `QRSIG1.${payloadB64u}`;
  const sig = crypto.sign(null, Buffer.from(signingInput, "utf8"), privateKeyObj).toString("base64url");
  const token = `${signingInput}.${sig}`;

  return {
    token,
    payload,
    signer: {
      username: identity.username,
      name: identity.name,
      role: identity.role,
      level: identity.level,
      title: identity.title,
      kid: identity.qrsig_kid,
      avatar_url: identity.avatar_url,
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

  // Extract from URL query param ?qrsig=... or hash #qrsig=...
  try {
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("/")) {
      const u = new URL(trimmed, "https://localhost");
      const qrsigParam = u.searchParams.get("qrsig") || u.searchParams.get("sig");
      if (qrsigParam && qrsigParam.startsWith("QRSIG1.")) {
        return qrsigParam;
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

    const dbDoc = lookupDocumentInDb(payload?.docType, payload?.docId, payload?.docRef);
    const searchQuery = dbDoc.searchQuery || String(payload?.docRef || payload?.docId || "").trim();
    const kid = String(payload?.kid || "").trim();
    const claimedSub = String(payload?.sub || "").trim();

    if (!kid || !claimedSub) {
      return {
        status: "invalid",
        isValid: false,
        format: "QRSIG1",
        reason: "MISSING_SIGNER_CLAIMS",
        message: "QRSig payload is missing required key ID (kid) or signer identity.",
        token: qrSigToken,
        payload,
        doc: {
          docType: payload?.docType,
          docId: payload?.docId,
          docRef: payload?.docRef,
          issuedAt: payload?.iat,
          slot: payload?.slot,
          searchQuery,
          dbFound: dbDoc.found,
          dbStatus: dbDoc.status,
        },
      };
    }

    // Resolve public key by qrsig_kid first
    let keyUser = db
      .prepare(
        `SELECT id, username, name, role, level, status, avatar_url, qrsig_kid, qrsig_public_key
         FROM users WHERE qrsig_kid = ? LIMIT 1`,
      )
      .get(kid) as any;

    if (!keyUser) {
      // Check if user exists under sub with a different/rotated key
      const userBySub = db
        .prepare("SELECT id, username, qrsig_kid FROM users WHERE LOWER(TRIM(username)) = LOWER(?) LIMIT 1")
        .get(claimedSub) as any;

      return {
        status: "unverifiable",
        isValid: false,
        format: "QRSIG1",
        reason: userBySub ? "KEY_MISMATCH_OR_REVOKED" : "UNKNOWN_KEY_ID",
        message: userBySub
          ? `Key ID (${kid}) does not match the active registered signing key for @${userBySub.username}.`
          : `Unrecognized signing key (${kid}). Signer public key not found in ERP key registry.`,
        token: qrSigToken,
        payload,
        doc: {
          docType: payload?.docType,
          docId: payload?.docId,
          docRef: payload?.docRef,
          issuedAt: payload?.iat,
          slot: payload?.slot,
          searchQuery,
          dbFound: dbDoc.found,
          dbStatus: dbDoc.status,
        },
      };
    }

    // Check account status & subject ownership binding
    if (keyUser.status && keyUser.status !== "APPROVED" && keyUser.status !== "ACTIVE") {
      return {
        status: "invalid",
        isValid: false,
        format: "QRSIG1",
        reason: "SIGNER_SUSPENDED",
        message: `Signer account (@${keyUser.username}) is suspended or unapproved (${keyUser.status}).`,
        token: qrSigToken,
        payload,
        signer: {
          username: keyUser.username,
          name: keyUser.name || keyUser.username,
          role: keyUser.role,
          level: keyUser.level,
          title: formatDepartmentLevel(keyUser.role, keyUser.level),
          kid: keyUser.qrsig_kid,
          avatar_url: keyUser.avatar_url || null,
        },
        doc: {
          docType: payload?.docType,
          docId: payload?.docId,
          docRef: payload?.docRef,
          issuedAt: payload?.iat,
          slot: payload?.slot,
          searchQuery,
          dbFound: dbDoc.found,
          dbStatus: dbDoc.status,
        },
      };
    }

    if (keyUser.username.toLowerCase() !== claimedSub.toLowerCase()) {
      return {
        status: "invalid",
        isValid: false,
        format: "QRSIG1",
        reason: "IDENTITY_BINDING_MISMATCH",
        message: `Signature key belongs to @${keyUser.username}, but payload claims @${claimedSub}.`,
        token: qrSigToken,
        payload,
        doc: {
          docType: payload?.docType,
          docId: payload?.docId,
          docRef: payload?.docRef,
          issuedAt: payload?.iat,
          slot: payload?.slot,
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

      const resolvedTitle = formatDepartmentLevel(keyUser.role, keyUser.level);
      const signerInfo = {
        username: keyUser.username,
        name: keyUser.name || keyUser.username,
        role: keyUser.role,
        level: keyUser.level,
        title: resolvedTitle,
        kid: keyUser.qrsig_kid,
        avatar_url: keyUser.avatar_url || null,
      };

      if (!ok) {
        return {
          status: "invalid",
          isValid: false,
          format: "QRSIG1",
          reason: "SIGNATURE_MISMATCH",
          message: "Ed25519 cryptographic signature failed verification — document QR data may have been tampered.",
          token: qrSigToken,
          payload,
          signer: signerInfo,
          doc: {
            docType: payload?.docType,
            docId: payload?.docId,
            docRef: payload?.docRef,
            issuedAt: payload?.iat,
            slot: payload?.slot,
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
        message: `Authentic Ed25519 e-signature verified for ${signerInfo.name} (${signerInfo.title}).`,
        token: qrSigToken,
        payload,
        signer: signerInfo,
        doc: {
          docType: payload?.docType,
          docId: payload?.docId,
          docRef: payload?.docRef,
          issuedAt: payload?.iat,
          slot: payload?.slot,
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
        payload,
        doc: {
          docType: payload?.docType,
          docId: payload?.docId,
          docRef: payload?.docRef,
          issuedAt: payload?.iat,
          slot: payload?.slot,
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
