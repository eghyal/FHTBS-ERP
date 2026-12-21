import crypto from "crypto";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../middleware/auth.ts";
import { supabaseServerClient } from "../db/postgresBridge.ts";
import { isCorporateBusinessEmail } from "./leadIntelligenceService.ts";

export type OtpChannel = "WHATSAPP" | "EMAIL";
export type OAuthProvider = "GOOGLE";
export type ShopAuthProvider = "OTP" | OAuthProvider;
export type AuthSessionChannel = OtpChannel | OAuthProvider;
export type OtpPurpose = "REGISTER" | "SIGN_IN";

export interface SupabaseVerifiedIdentity {
  supabaseUserId: string;
  email: string;
  emailVerified: boolean;
  provider: OAuthProvider;
  fullName?: string | null;
  avatarUrl?: string | null;
}

export const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const OTP_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const OTP_MAX_REQUESTS_PER_WINDOW = 5;
export const OTP_MAX_VERIFY_ATTEMPTS = 5;
export const SHOP_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const SHOP_CUSTOMER_COOKIE_NAME = "shop_customer_token";

export class ShopAuthError extends Error {
  status: number;
  code: string;
  meta?: Record<string, any>;

  constructor(status: number, code: string, message: string, meta?: Record<string, any>) {
    super(message);
    this.name = "ShopAuthError";
    this.status = status;
    this.code = code;
    this.meta = meta;
  }
}

export function normalizeShopEmail(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function normalizeShopPhone(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  let digits = raw.replace(/[^0-9]/g, "");
  if (!digits) return null;

  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }
  if (digits.startsWith("08")) {
    digits = `628${digits.slice(2)}`;
  } else if (digits.startsWith("8") && digits.length >= 9 && digits.length <= 13) {
    digits = `62${digits}`;
  } else if (digits.startsWith("0") && digits.length >= 9) {
    digits = `62${digits.slice(1)}`;
  }

  if (digits.length < 8 || digits.length > 15) {
    return null;
  }
  return digits;
}

export function formatDisplayPhone(normalizedPhone?: string | null): string | null {
  if (!normalizedPhone) return null;
  return normalizedPhone.startsWith("+") ? normalizedPhone : `+${normalizedPhone}`;
}

export function maskOtpTarget(channel: OtpChannel, normalizedTarget: string): string {
  if (channel === "EMAIL") {
    const [localPart, domainPart] = normalizedTarget.split("@");
    if (!domainPart) return "***";
    const visible = localPart.slice(0, Math.min(2, localPart.length));
    return `${visible}${"*".repeat(Math.max(2, localPart.length - visible.length))}@${domainPart}`;
  }

  if (normalizedTarget.length <= 6) {
    return `+${normalizedTarget}`;
  }
  const prefix = normalizedTarget.slice(0, 4);
  const suffix = normalizedTarget.slice(-3);
  return `+${prefix}${"*".repeat(Math.max(3, normalizedTarget.length - 7))}${suffix}`;
}

export function generateNumericOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function hashOtpChallenge(
  challengeId: string,
  purpose: OtpPurpose,
  channel: OtpChannel,
  targetNormalized: string,
  otpCode: string,
): string {
  return crypto
    .createHmac("sha256", JWT_SECRET)
    .update(`${challengeId}|${purpose}|${channel}|${targetNormalized}|${otpCode}`)
    .digest("hex");
}

export function verifyOtpHashConstantTime(expectedHex: string, candidateHex: string): boolean {
  try {
    const expectedBuf = Buffer.from(expectedHex, "hex");
    const candidateBuf = Buffer.from(candidateHex, "hex");
    if (expectedBuf.length === 0 || expectedBuf.length !== candidateBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuf, candidateBuf);
  } catch {
    return false;
  }
}

function inferCorporateNameFromDomain(domain: string | null): string | null {
  if (!domain) return null;
  const parts = domain.toLowerCase().split(".");
  if (parts.length === 0) return null;
  const core = parts[0]
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (l) => l.toUpperCase());
  return core.length >= 2 ? `PT ${core}` : domain;
}

export function isExternalGatewayConfigured(channel: OtpChannel): boolean {
  if (channel === "WHATSAPP") {
    return Boolean(
      (process.env.FONNTE_TOKEN || "").trim() ||
        (process.env.OTP_WHATSAPP_WEBHOOK_URL || "").trim(),
    );
  }
  return Boolean(
    (process.env.RESEND_API_KEY || "").trim() ||
      (process.env.OTP_EMAIL_WEBHOOK_URL || "").trim(),
  );
}

export async function dispatchOtpMessage(params: {
  channel: OtpChannel;
  targetNormalized: string;
  code: string;
  purpose: OtpPurpose;
  customerName?: string;
}): Promise<{ deliveryMode: "LIVE_GATEWAY" | "SANDBOX_PREVIEW"; previewCode?: string }> {
  const { channel, targetNormalized, code, purpose, customerName } = params;
  const actionLabel =
    purpose === "REGISTER" ? "pendaftaran akun baru" : "masuk ke akun Anda";

  if (channel === "WHATSAPP") {
    const fonnteToken = (process.env.FONNTE_TOKEN || "").trim();
    const webhookUrl = (process.env.OTP_WHATSAPP_WEBHOOK_URL || "").trim();

    if (fonnteToken) {
      const resp = await fetch("https://api.fonnte.com/send", {
        method: "POST",
        headers: {
          Authorization: fonnteToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          target: targetNormalized,
          message: `Kode OTP Toko Pabrik Paving Joss untuk ${actionLabel}: *${code}*\nBerlaku selama 5 menit. Jangan bagikan kode ini kepada siapa pun.`,
        }),
      });
      if (!resp.ok) {
        throw new ShopAuthError(
          502,
          "OTP_DELIVERY_FAILED",
          "Gagal mengirim kode OTP ke WhatsApp. Silakan coba kembali atau gunakan metode Email.",
        );
      }
      return { deliveryMode: "LIVE_GATEWAY" };
    }

    if (webhookUrl) {
      const parsedUrl = new URL(webhookUrl);
      if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
        throw new Error("Invalid WhatsApp webhook protocol");
      }
      const resp = await fetch(parsedUrl.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: "WHATSAPP",
          to: targetNormalized,
          code,
          purpose,
          customerName,
        }),
      });
      if (!resp.ok) {
        throw new ShopAuthError(
          502,
          "OTP_DELIVERY_FAILED",
          "Gagal mengirim kode OTP via gateway WhatsApp.",
        );
      }
      return { deliveryMode: "LIVE_GATEWAY" };
    }
  }

  if (channel === "EMAIL") {
    const resendApiKey = (process.env.RESEND_API_KEY || "").trim();
    const webhookUrl = (process.env.OTP_EMAIL_WEBHOOK_URL || "").trim();
    const fromEmail = (process.env.OTP_EMAIL_FROM || "no-reply@pavingjoss.id").trim();

    if (resendApiKey) {
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: `Paving Joss <${fromEmail}>`,
          to: [targetNormalized],
          subject: `Kode OTP Verifikasi Akun (${code}) - Toko Pabrik Paving Joss`,
          text: `Halo ${customerName || "Pelanggan"},\n\nKode OTP Anda untuk ${actionLabel} adalah: ${code}\nKode berlaku selama 5 menit. Jangan berikan kode ini kepada siapa pun.`,
        }),
      });
      if (!resp.ok) {
        throw new ShopAuthError(
          502,
          "OTP_DELIVERY_FAILED",
          "Gagal mengirim kode OTP ke Email. Silakan coba kembali atau gunakan WhatsApp.",
        );
      }
      return { deliveryMode: "LIVE_GATEWAY" };
    }

    if (webhookUrl) {
      const parsedUrl = new URL(webhookUrl);
      if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
        throw new Error("Invalid Email webhook protocol");
      }
      const resp = await fetch(parsedUrl.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: "EMAIL",
          to: targetNormalized,
          code,
          purpose,
          customerName,
        }),
      });
      if (!resp.ok) {
        throw new ShopAuthError(
          502,
          "OTP_DELIVERY_FAILED",
          "Gagal mengirim kode OTP via gateway Email.",
        );
      }
      return { deliveryMode: "LIVE_GATEWAY" };
    }
  }

  const allowSandbox = (process.env.ALLOW_OTP_SANDBOX || "true").trim().toLowerCase() !== "false";
  if (!allowSandbox) {
    throw new ShopAuthError(
      503,
      "OTP_GATEWAY_NOT_CONFIGURED",
      "Layanan pengiriman OTP belum dikonfigurasi oleh administrator.",
    );
  }

  console.info(
    `[ShopOTP Sandbox] ${purpose} via ${channel} -> ${maskOtpTarget(channel, targetNormalized)} | OTP=${code}`,
  );
  return {
    deliveryMode: "SANDBOX_PREVIEW",
    previewCode: code,
  };
}

function buildCartSnapshot(existingSnapshotRaw: string | null, incomingItems: any[]) {
  const mergedMap = new Map<string, any>();

  if (existingSnapshotRaw) {
    try {
      const prev = JSON.parse(existingSnapshotRaw);
      if (Array.isArray(prev)) {
        for (const item of prev) {
          const key = String(item.item_id || item.item_code || item.name || "");
          if (key) mergedMap.set(key, { ...item });
        }
      }
    } catch {}
  }

  for (const i of Array.isArray(incomingItems) ? incomingItems : []) {
    const qty = Math.max(1, Number(i?.qty) || 1);
    const price =
      Number(
        i?.product?.promo_price > 0
          ? i.product.promo_price
          : i?.product?.unit_price ?? i?.price,
      ) || 0;
    const itemId = String(i?.product?.id || i?.item_id || "");
    const itemCode = String(i?.product?.item_code || i?.item_code || "");
    const itemName = String(i?.product?.name || i?.name || "Item");
    const key = itemId || itemCode || itemName;
    if (!key) continue;

    mergedMap.set(key, {
      item_id: itemId,
      item_code: itemCode,
      name: itemName,
      qty,
      uom: i?.product?.uom || i?.uom || "Unit",
      price,
      total: price * qty,
      image_url: i?.product?.image_url || i?.image_url || null,
    });
  }

  const snapshotItems = Array.from(mergedMap.values());
  let cartTotalValue = 0;
  let cartTotalItems = 0;
  for (const s of snapshotItems) {
    cartTotalValue += Number(s.total) || Number(s.price) * Number(s.qty) || 0;
    cartTotalItems += Number(s.qty) || 0;
  }

  return { snapshotItems, cartTotalValue, cartTotalItems };
}

function enforceOtpRateLimits(
  db: any,
  targetNormalized: string,
  purpose: OtpPurpose,
  nowMs: number,
) {
  const windowStartIso = new Date(nowMs - OTP_WINDOW_MS).toISOString();
  const recentRows = db
    .prepare(
      `SELECT id, created_at FROM shop_customer_otps
       WHERE target_normalized = ? AND purpose = ? AND created_at >= ?
       ORDER BY created_at DESC`,
    )
    .all(targetNormalized, purpose, windowStartIso) as Array<{ id: string; created_at: string }>;

  if (recentRows.length >= OTP_MAX_REQUESTS_PER_WINDOW) {
    throw new ShopAuthError(
      429,
      "OTP_RATE_LIMITED",
      "Terlalu banyak permintaan kode OTP. Mohon tunggu 15 menit sebelum mencoba lagi.",
    );
  }

  if (recentRows.length > 0) {
    const latestMs = Date.parse(recentRows[0].created_at);
    if (!Number.isNaN(latestMs)) {
      const elapsed = nowMs - latestMs;
      if (elapsed < OTP_RESEND_COOLDOWN_MS) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000),
        );
        throw new ShopAuthError(
          429,
          "OTP_COOLDOWN_ACTIVE",
          `Tunggu ${retryAfterSeconds} detik sebelum mengirim ulang kode OTP.`,
          { retryAfterSeconds },
        );
      }
    }
  }
}

function findLegacyPotentialCustomer(
  db: any,
  emailNormalized: string | null,
  phoneNormalized: string | null,
): any | null {
  if (emailNormalized) {
    const byEmail = db
      .prepare(
        `SELECT * FROM potential_customers
         WHERE LOWER(TRIM(COALESCE(email, ''))) = ?
           AND (shop_customer_id IS NULL OR shop_customer_id = '')
         ORDER BY last_active_at DESC
         LIMIT 1`,
      )
      .get(emailNormalized);
    if (byEmail) return byEmail;
  }

  if (phoneNormalized) {
    const candidates = db
      .prepare(
        `SELECT * FROM potential_customers
         WHERE phone IS NOT NULL AND TRIM(phone) != ''
           AND (shop_customer_id IS NULL OR shop_customer_id = '')
         ORDER BY last_active_at DESC`,
      )
      .all() as any[];

    for (const candidate of candidates) {
      if (normalizeShopPhone(candidate.phone) === phoneNormalized) {
        return candidate;
      }
    }
  }

  return null;
}

export function buildCustomerSessionPayload(shopCustomer: any, leadRow: any) {
  let parsedCart: any[] = [];
  try {
    if (leadRow?.cart_snapshot) {
      const parsed = JSON.parse(leadRow.cart_snapshot);
      if (Array.isArray(parsed)) parsedCart = parsed;
    }
  } catch {}

  const resolvedAuthProvider = String(
    shopCustomer.auth_provider || leadRow?.auth_provider || "OTP",
  ).toUpperCase();

  return {
    id: shopCustomer.id,
    shop_customer_id: shopCustomer.id,
    supabase_user_id: shopCustomer.supabase_user_id || null,
    potential_customer_id: leadRow?.id || shopCustomer.potential_customer_id || null,
    erp_customer_id: shopCustomer.erp_customer_id || leadRow?.customer_id || null,
    customer_name: shopCustomer.customer_name,
    email: shopCustomer.email,
    phone: shopCustomer.phone || null,
    company: shopCustomer.company || "",
    auth_provider: resolvedAuthProvider,
    primary_auth_channel: shopCustomer.primary_auth_channel || "WHATSAPP",
    verified_at: shopCustomer.verified_at,
    avatar_url: shopCustomer.avatar_url || null,
    activity_count: leadRow?.activity_count || 0,
    customer_segment: leadRow?.customer_segment || "CART_ACTIVE",
    lead_grade: leadRow?.lead_grade || "B",
    potential_score: leadRow?.potential_score || 60,
    persona_tag: leadRow?.persona_tag || "Retail Homeowner",
    profiling_consent: shopCustomer.profiling_consent === 1,
    marketing_consent: shopCustomer.marketing_consent === 1,
    cart_snapshot: parsedCart,
  };
}

function issueShopCustomerSession(
  db: any,
  shopCustomerId: string,
  channel: AuthSessionChannel,
  nowMs: number,
  userAgent?: string | null,
  ipAddress?: string | null,
) {
  const sessionId = `SCS-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const expiresAtIso = new Date(nowMs + SHOP_SESSION_TTL_MS).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  db.prepare(
    `INSERT INTO shop_customer_sessions (
       id, shop_customer_id, auth_channel, token_expires_at, last_seen_at, user_agent, ip_address, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    sessionId,
    shopCustomerId,
    channel,
    expiresAtIso,
    nowIso,
    userAgent || null,
    ipAddress || null,
    nowIso,
  );

  const token = jwt.sign(
    {
      sub: shopCustomerId,
      jti: sessionId,
      role: "SHOP_CUSTOMER",
      channel,
    },
    JWT_SECRET,
    { expiresIn: Math.floor(SHOP_SESSION_TTL_MS / 1000) },
  );

  return { sessionId, token, expiresAtIso };
}

export async function requestRegisterOtp(
  db: any,
  input: {
    customer_name?: string;
    phone?: string;
    email?: string;
    company?: string;
    channel?: string;
    consents?: { terms?: boolean; marketing?: boolean; profiling?: boolean };
    avatar_url?: string;
    requester_ip?: string | null;
  },
  options?: { nowMs?: number; fixedOtpCode?: string },
) {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const channel: OtpChannel =
    String(input.channel || "WHATSAPP").trim().toUpperCase() === "EMAIL"
      ? "EMAIL"
      : "WHATSAPP";

  const cleanName = typeof input.customer_name === "string" ? input.customer_name.trim() : "";
  if (!cleanName || cleanName.length < 2) {
    throw new ShopAuthError(400, "VALIDATION_ERROR", "Nama lengkap pemesan / PIC wajib diisi.");
  }

  const emailNormalized = normalizeShopEmail(input.email);
  if (!emailNormalized) {
    throw new ShopAuthError(
      400,
      "VALIDATION_ERROR",
      "Format Email Bisnis tidak valid (contoh: nama@perusahaan.com).",
    );
  }

  const phoneNormalized = normalizeShopPhone(input.phone);
  if (!phoneNormalized) {
    throw new ShopAuthError(
      400,
      "VALIDATION_ERROR",
      "Nomor WhatsApp aktif tidak valid (contoh: 081234567890).",
    );
  }

  let cleanCompany = typeof input.company === "string" ? input.company.trim() : "";
  const { isCorporate, domain } = isCorporateBusinessEmail(emailNormalized);
  if (!cleanCompany && isCorporate) {
    cleanCompany = inferCorporateNameFromDomain(domain) || "";
  }
  if (!cleanCompany || cleanCompany.length < 2) {
    throw new ShopAuthError(
      400,
      "VALIDATION_ERROR",
      "Nama perusahaan / instansi / proyek wajib diisi.",
    );
  }

  if (input.consents?.terms === false) {
    throw new ShopAuthError(
      400,
      "TERMS_REQUIRED",
      "Harap setujui Ketentuan Layanan & Kebijakan Privasi (UU PDP).",
    );
  }

  const duplicateByEmail = db
    .prepare(
      `SELECT id, email, phone FROM shop_customers
       WHERE email_normalized = ? AND status != 'DELETED'
       LIMIT 1`,
    )
    .get(emailNormalized) as any;

  if (duplicateByEmail) {
    throw new ShopAuthError(
      409,
      "ACCOUNT_ALREADY_EXISTS",
      "Email ini sudah terdaftar sebagai akun Storefront. Silakan masuk menggunakan tab Masuk (OTP).",
      {
        conflictField: "email",
        suggestedChannel: "EMAIL",
        suggestedIdentifier: emailNormalized,
      },
    );
  }

  const duplicateByPhone = db
    .prepare(
      `SELECT id, email, phone FROM shop_customers
       WHERE phone_normalized = ? AND status != 'DELETED'
       LIMIT 1`,
    )
    .get(phoneNormalized) as any;

  if (duplicateByPhone) {
    throw new ShopAuthError(
      409,
      "ACCOUNT_ALREADY_EXISTS",
      "Nomor WhatsApp ini sudah terdaftar sebagai akun Storefront. Silakan masuk menggunakan tab Masuk (OTP).",
      {
        conflictField: "phone",
        suggestedChannel: "WHATSAPP",
        suggestedIdentifier: formatDisplayPhone(phoneNormalized),
      },
    );
  }

  const targetNormalized = channel === "EMAIL" ? emailNormalized : phoneNormalized;
  const targetRaw =
    channel === "EMAIL"
      ? emailNormalized
      : formatDisplayPhone(phoneNormalized) || phoneNormalized;

  enforceOtpRateLimits(db, targetNormalized, "REGISTER", nowMs);

  const challengeId = `OTP-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  const otpCode = options?.fixedOtpCode || generateNumericOtp();
  const otpHash = hashOtpChallenge(challengeId, "REGISTER", channel, targetNormalized, otpCode);
  const expiresAtIso = new Date(nowMs + OTP_EXPIRY_MS).toISOString();

  const pendingProfile = {
    customer_name: cleanName,
    email: emailNormalized,
    email_normalized: emailNormalized,
    phone: formatDisplayPhone(phoneNormalized),
    phone_normalized: phoneNormalized,
    company: cleanCompany,
    avatar_url:
      input.avatar_url ||
      `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(cleanName)}&backgroundColor=1c1917,b02524,2563eb`,
    profiling_consent: input.consents?.profiling !== false ? 1 : 0,
    marketing_consent: input.consents?.marketing !== false ? 1 : 0,
  };

  db.transaction(() => {
    db.prepare(
      `UPDATE shop_customer_otps
       SET consumed_at = ?
       WHERE target_normalized = ? AND purpose = 'REGISTER' AND consumed_at IS NULL`,
    ).run(nowIso, targetNormalized);

    db.prepare(
      `INSERT INTO shop_customer_otps (
         id, purpose, channel, target_raw, target_normalized, otp_hash,
         shop_customer_id, pending_profile_json, attempt_count, max_attempts,
         expires_at, requester_ip, created_at
       ) VALUES (?, 'REGISTER', ?, ?, ?, ?, NULL, ?, 0, ?, ?, ?, ?)`,
    ).run(
      challengeId,
      channel,
      targetRaw,
      targetNormalized,
      otpHash,
      JSON.stringify(pendingProfile),
      OTP_MAX_VERIFY_ATTEMPTS,
      expiresAtIso,
      input.requester_ip || null,
      nowIso,
    );
  })();

  const delivery = await dispatchOtpMessage({
    channel,
    targetNormalized,
    code: otpCode,
    purpose: "REGISTER",
    customerName: cleanName,
  });

  return {
    challenge_id: challengeId,
    purpose: "REGISTER" as const,
    channel,
    masked_target: maskOtpTarget(channel, targetNormalized),
    expires_in_seconds: Math.floor(OTP_EXPIRY_MS / 1000),
    resend_cooldown_seconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
    delivery_mode: delivery.deliveryMode,
    sandbox_preview_code: delivery.previewCode,
  };
}

export function verifyRegisterOtp(
  db: any,
  input: {
    challenge_id?: string;
    otp_code?: string;
    cart_items?: any[];
    session_id?: string;
    user_agent?: string | null;
    ip_address?: string | null;
  },
  options?: { nowMs?: number },
) {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const challengeId = typeof input.challenge_id === "string" ? input.challenge_id.trim() : "";
  const otpCode = typeof input.otp_code === "string" ? input.otp_code.replace(/\s+/g, "") : "";

  if (!challengeId || !/^\d{6}$/.test(otpCode)) {
    throw new ShopAuthError(400, "INVALID_OTP_FORMAT", "Masukkan 6 digit kode OTP yang valid.");
  }

  const challenge = db
    .prepare(
      `SELECT * FROM shop_customer_otps WHERE id = ? AND purpose = 'REGISTER' LIMIT 1`,
    )
    .get(challengeId) as any;

  if (!challenge) {
    throw new ShopAuthError(404, "OTP_CHALLENGE_NOT_FOUND", "Sesi verifikasi OTP tidak ditemukan.");
  }
  if (challenge.consumed_at) {
    throw new ShopAuthError(400, "OTP_ALREADY_USED", "Kode OTP ini sudah digunakan. Silakan minta kode baru.");
  }
  if (Date.parse(challenge.expires_at) <= nowMs) {
    throw new ShopAuthError(400, "OTP_EXPIRED", "Kode OTP telah kedaluwarsa. Silakan kirim ulang kode baru.");
  }
  if (Number(challenge.attempt_count) >= Number(challenge.max_attempts)) {
    throw new ShopAuthError(
      429,
      "OTP_MAX_ATTEMPTS",
      "Batas percobaan OTP terlampaui. Silakan kirim ulang kode OTP baru.",
    );
  }

  const candidateHash = hashOtpChallenge(
    challenge.id,
    "REGISTER",
    challenge.channel,
    challenge.target_normalized,
    otpCode,
  );
  if (!verifyOtpHashConstantTime(challenge.otp_hash, candidateHash)) {
    const nextAttempts = Number(challenge.attempt_count) + 1;
    db.prepare(`UPDATE shop_customer_otps SET attempt_count = ? WHERE id = ?`).run(
      nextAttempts,
      challenge.id,
    );
    const remaining = Math.max(0, Number(challenge.max_attempts) - nextAttempts);
    throw new ShopAuthError(
      400,
      remaining === 0 ? "OTP_MAX_ATTEMPTS" : "INVALID_OTP_CODE",
      remaining === 0
        ? "Kode OTP salah dan batas percobaan habis. Silakan minta kode OTP baru."
        : `Kode OTP tidak sesuai. Sisa percobaan: ${remaining} kali.`,
      { remainingAttempts: remaining },
    );
  }

  let profile: any = {};
  try {
    profile = JSON.parse(challenge.pending_profile_json || "{}");
  } catch {
    throw new ShopAuthError(500, "CORRUPT_CHALLENGE", "Data pendaftaran tidak valid.");
  }

  const cleanSessionId =
    typeof input.session_id === "string" && input.session_id.trim()
      ? input.session_id.trim()
      : null;

  let responseData: any = null;
  let sessionResult: { sessionId: string; token: string; expiresAtIso: string } | null = null;

  db.transaction(() => {
    const markConsumed = db
      .prepare(
        `UPDATE shop_customer_otps
         SET consumed_at = ?
         WHERE id = ? AND consumed_at IS NULL`,
      )
      .run(nowIso, challenge.id);

    if (markConsumed.changes === 0) {
      throw new ShopAuthError(400, "OTP_ALREADY_USED", "Kode OTP sudah digunakan.");
    }

    const dupCheck = db
      .prepare(
        `SELECT id FROM shop_customers
         WHERE (email_normalized = ? OR phone_normalized = ?) AND status != 'DELETED'
         LIMIT 1`,
      )
      .get(profile.email_normalized, profile.phone_normalized);

    if (dupCheck) {
      throw new ShopAuthError(
        409,
        "ACCOUNT_ALREADY_EXISTS",
        "Email atau nomor WhatsApp sudah terdaftar. Silakan masuk lewat tab Masuk (OTP).",
      );
    }

    const shopCustomerId = `SHC-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const existingLead = findLegacyPotentialCustomer(
      db,
      profile.email_normalized,
      profile.phone_normalized,
    );

    const { snapshotItems, cartTotalValue, cartTotalItems } = buildCartSnapshot(
      existingLead?.cart_snapshot || null,
      input.cart_items || [],
    );

    const { isCorporate, domain } = isCorporateBusinessEmail(profile.email_normalized);
    let initialScore = Number(existingLead?.potential_score) || 45;
    let initialPersona = existingLead?.persona_tag || "Retail Homeowner";
    let initialBuyingPower = existingLead?.buying_power_est || "Skala Retail";

    if (isCorporate) {
      initialScore = Math.max(initialScore, 88);
      initialPersona = profile.company ? "Enterprise Corporate" : "B2B Verified Partner";
      initialBuyingPower = profile.company
        ? "Skala Korporat / Kontraktor Utama"
        : `Skala Menengah - Besar (@${domain})`;
    } else if (profile.company) {
      initialScore = Math.max(initialScore, 75);
      initialPersona = "Kontraktor Sipil / Instansi";
      initialBuyingPower = "Skala Menengah / Proyek";
    } else if (cartTotalValue > 15000000) {
      initialScore = Math.max(initialScore, 68);
      initialPersona = "Developer Properti";
      initialBuyingPower = "Skala Menengah";
    }

    const initialGrade =
      initialScore >= 80 ? "A" : initialScore >= 60 ? "B" : initialScore >= 40 ? "C" : "D";

    const potentialCustomerId =
      existingLead?.id ||
      `POT-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    if (existingLead) {
      db.prepare(
        `UPDATE potential_customers
         SET customer_name = ?,
             email = ?,
             phone = ?,
             company = ?,
             auth_provider = 'OTP',
             avatar_url = ?,
             shop_customer_id = ?,
             cart_snapshot = ?,
             cart_total_value = ?,
             cart_total_items = ?,
             potential_score = ?,
             lead_grade = ?,
             persona_tag = ?,
             buying_power_est = ?,
             visitor_session_id = COALESCE(?, visitor_session_id),
             profiling_consent = ?,
             marketing_consent = ?,
             terms_accepted_at = COALESCE(terms_accepted_at, ?),
             privacy_policy_version = 'v1.0',
             customer_segment = 'CART_ACTIVE',
             last_active_at = ?
         WHERE id = ?`,
      ).run(
        profile.customer_name,
        profile.email,
        profile.phone,
        profile.company,
        profile.avatar_url,
        shopCustomerId,
        JSON.stringify(snapshotItems),
        cartTotalValue,
        cartTotalItems,
        initialScore,
        initialGrade,
        initialPersona,
        initialBuyingPower,
        cleanSessionId,
        profile.profiling_consent,
        profile.marketing_consent,
        nowIso,
        nowIso,
        potentialCustomerId,
      );
    } else {
      db.prepare(
        `INSERT INTO potential_customers (
           id, customer_name, email, phone, company, auth_provider, avatar_url,
           shop_customer_id, cart_snapshot, cart_total_value, cart_total_items,
           status, potential_score, lead_grade, customer_segment, lifecycle_stage,
           scout_status, profiling_consent, marketing_consent, terms_accepted_at,
           privacy_policy_version, persona_tag, buying_power_est, visitor_session_id,
           created_at, last_active_at
         ) VALUES (?, ?, ?, ?, ?, 'OTP', ?, ?, ?, ?, ?, 'NEW_INTENT', ?, ?, 'CART_ACTIVE', 'LEAD', 'NOT_SCOUTED', ?, ?, ?, 'v1.0', ?, ?, ?, ?, ?)`,
      ).run(
        potentialCustomerId,
        profile.customer_name,
        profile.email,
        profile.phone,
        profile.company,
        profile.avatar_url,
        shopCustomerId,
        JSON.stringify(snapshotItems),
        cartTotalValue,
        cartTotalItems,
        initialScore,
        initialGrade,
        profile.profiling_consent,
        profile.marketing_consent,
        nowIso,
        initialPersona,
        initialBuyingPower,
        cleanSessionId,
        nowIso,
        nowIso,
      );
    }

    db.prepare(
      `INSERT INTO shop_customers (
         id, customer_name, email, email_normalized, phone, phone_normalized,
         company, avatar_url, status, auth_provider, primary_auth_channel, verified_at, last_login_at,
         potential_customer_id, erp_customer_id, profiling_consent, marketing_consent,
         terms_accepted_at, privacy_policy_version, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 'OTP', ?, ?, ?, ?, ?, ?, ?, ?, 'v1.0', ?, ?)`,
    ).run(
      shopCustomerId,
      profile.customer_name,
      profile.email,
      profile.email_normalized,
      profile.phone,
      profile.phone_normalized,
      profile.company,
      profile.avatar_url,
      challenge.channel,
      nowIso,
      nowIso,
      potentialCustomerId,
      existingLead?.customer_id || null,
      profile.profiling_consent,
      profile.marketing_consent,
      nowIso,
      nowIso,
      nowIso,
    );

    const consentSuffix = crypto.randomBytes(2).toString("hex").toUpperCase();
    db.prepare(
      `INSERT INTO customer_consents (id, customer_id, consent_type, granted, policy_version, granted_at)
       VALUES (?, ?, 'TERMS', 1, 'v1.0', ?)`,
    ).run(`CST-${nowMs}-${consentSuffix}-1`, potentialCustomerId, nowIso);
    db.prepare(
      `INSERT INTO customer_consents (id, customer_id, consent_type, granted, policy_version, granted_at)
       VALUES (?, ?, 'MARKETING', ?, 'v1.0', ?)`,
    ).run(
      `CST-${nowMs}-${consentSuffix}-2`,
      potentialCustomerId,
      profile.marketing_consent,
      nowIso,
    );
    db.prepare(
      `INSERT INTO customer_consents (id, customer_id, consent_type, granted, policy_version, granted_at)
       VALUES (?, ?, 'PROFILING', ?, 'v1.0', ?)`,
    ).run(
      `CST-${nowMs}-${consentSuffix}-3`,
      potentialCustomerId,
      profile.profiling_consent,
      nowIso,
    );

    if (cleanSessionId) {
      db.prepare(
        `UPDATE visitor_activities
         SET customer_id = ?
         WHERE session_id = ? AND (customer_id IS NULL OR customer_id = '')`,
      ).run(potentialCustomerId, cleanSessionId);
    }

    const actRow = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM visitor_activities
         WHERE customer_id = ? OR (session_id = ? AND session_id IS NOT NULL)`,
      )
      .get(potentialCustomerId, cleanSessionId) as any;

    db.prepare(`UPDATE potential_customers SET activity_count = ? WHERE id = ?`).run(
      actRow?.cnt || 0,
      potentialCustomerId,
    );

    sessionResult = issueShopCustomerSession(
      db,
      shopCustomerId,
      challenge.channel as OtpChannel,
      nowMs,
      input.user_agent,
      input.ip_address,
    );

    const savedCustomer = db
      .prepare(`SELECT * FROM shop_customers WHERE id = ?`)
      .get(shopCustomerId);
    const savedLead = db
      .prepare(`SELECT * FROM potential_customers WHERE id = ?`)
      .get(potentialCustomerId);

    responseData = buildCustomerSessionPayload(savedCustomer, savedLead);
  })();

  return {
    customer: responseData,
    token: sessionResult!.token,
    session_expires_at: sessionResult!.expiresAtIso,
  };
}

export async function requestLoginOtp(
  db: any,
  input: {
    channel?: string;
    identifier?: string;
    email?: string;
    phone?: string;
    requester_ip?: string | null;
  },
  options?: { nowMs?: number; fixedOtpCode?: string },
) {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const channel: OtpChannel =
    String(input.channel || "WHATSAPP").trim().toUpperCase() === "EMAIL"
      ? "EMAIL"
      : "WHATSAPP";

  const rawIdentifier =
    typeof input.identifier === "string" && input.identifier.trim()
      ? input.identifier.trim()
      : channel === "EMAIL"
      ? String(input.email || "").trim()
      : String(input.phone || "").trim();

  const targetNormalized =
    channel === "EMAIL"
      ? normalizeShopEmail(rawIdentifier)
      : normalizeShopPhone(rawIdentifier);

  if (!targetNormalized) {
    throw new ShopAuthError(
      400,
      "VALIDATION_ERROR",
      channel === "EMAIL"
        ? "Masukkan alamat Email terdaftar yang valid."
        : "Masukkan Nomor WhatsApp terdaftar yang valid.",
    );
  }

  const account = db
    .prepare(
      channel === "EMAIL"
        ? `SELECT * FROM shop_customers WHERE email_normalized = ? AND status != 'DELETED' LIMIT 1`
        : `SELECT * FROM shop_customers WHERE phone_normalized = ? AND status != 'DELETED' LIMIT 1`,
    )
    .get(targetNormalized) as any;

  if (!account) {
    const legacy = findLegacyPotentialCustomer(
      db,
      channel === "EMAIL" ? targetNormalized : null,
      channel === "WHATSAPP" ? targetNormalized : null,
    );

    if (legacy) {
      const isGoogle = String(legacy.auth_provider || "").toUpperCase() === "GOOGLE";
      throw new ShopAuthError(
        403,
        "LEGACY_REQUIRES_REREGISTER",
        isGoogle
          ? "Akun Google lama sudah tidak didukung. Silakan daftar ulang sebagai akun baru dengan verifikasi OTP."
          : "Akun lama belum terverifikasi OTP. Silakan daftar ulang melalui tab Daftar Akun Baru.",
        {
          requiresReregister: true,
          channel,
          prefill:
            channel === "EMAIL"
              ? { email: targetNormalized }
              : { phone: formatDisplayPhone(targetNormalized) || rawIdentifier },
        },
      );
    }

    throw new ShopAuthError(
      404,
      "ACCOUNT_NOT_FOUND",
      "Akun belum terdaftar. Silakan lengkapi pendaftaran pada tab Daftar Akun Baru.",
      {
        channel,
        prefill:
          channel === "EMAIL"
            ? { email: targetNormalized }
            : { phone: formatDisplayPhone(targetNormalized) || rawIdentifier },
      },
    );
  }

  if (account.status !== "ACTIVE") {
    throw new ShopAuthError(
      403,
      "ACCOUNT_SUSPENDED",
      "Akun pelanggan sedang dinonaktifkan. Hubungi tim kami untuk bantuan.",
    );
  }

  enforceOtpRateLimits(db, targetNormalized, "SIGN_IN", nowMs);

  const challengeId = `OTP-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  const otpCode = options?.fixedOtpCode || generateNumericOtp();
  const otpHash = hashOtpChallenge(challengeId, "SIGN_IN", channel, targetNormalized, otpCode);
  const expiresAtIso = new Date(nowMs + OTP_EXPIRY_MS).toISOString();

  db.transaction(() => {
    db.prepare(
      `UPDATE shop_customer_otps
       SET consumed_at = ?
       WHERE target_normalized = ? AND purpose = 'SIGN_IN' AND consumed_at IS NULL`,
    ).run(nowIso, targetNormalized);

    db.prepare(
      `INSERT INTO shop_customer_otps (
         id, purpose, channel, target_raw, target_normalized, otp_hash,
         shop_customer_id, pending_profile_json, attempt_count, max_attempts,
         expires_at, requester_ip, created_at
       ) VALUES (?, 'SIGN_IN', ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?)`,
    ).run(
      challengeId,
      channel,
      rawIdentifier,
      targetNormalized,
      otpHash,
      account.id,
      OTP_MAX_VERIFY_ATTEMPTS,
      expiresAtIso,
      input.requester_ip || null,
      nowIso,
    );
  })();

  const delivery = await dispatchOtpMessage({
    channel,
    targetNormalized,
    code: otpCode,
    purpose: "SIGN_IN",
    customerName: account.customer_name,
  });

  return {
    challenge_id: challengeId,
    purpose: "SIGN_IN" as const,
    channel,
    masked_target: maskOtpTarget(channel, targetNormalized),
    expires_in_seconds: Math.floor(OTP_EXPIRY_MS / 1000),
    resend_cooldown_seconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
    delivery_mode: delivery.deliveryMode,
    sandbox_preview_code: delivery.previewCode,
  };
}

export function verifyLoginOtp(
  db: any,
  input: {
    challenge_id?: string;
    otp_code?: string;
    cart_items?: any[];
    session_id?: string;
    user_agent?: string | null;
    ip_address?: string | null;
  },
  options?: { nowMs?: number },
) {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const challengeId = typeof input.challenge_id === "string" ? input.challenge_id.trim() : "";
  const otpCode = typeof input.otp_code === "string" ? input.otp_code.replace(/\s+/g, "") : "";

  if (!challengeId || !/^\d{6}$/.test(otpCode)) {
    throw new ShopAuthError(400, "INVALID_OTP_FORMAT", "Masukkan 6 digit kode OTP yang valid.");
  }

  const challenge = db
    .prepare(
      `SELECT * FROM shop_customer_otps WHERE id = ? AND purpose = 'SIGN_IN' LIMIT 1`,
    )
    .get(challengeId) as any;

  if (!challenge) {
    throw new ShopAuthError(404, "OTP_CHALLENGE_NOT_FOUND", "Sesi verifikasi OTP tidak ditemukan.");
  }
  if (challenge.consumed_at) {
    throw new ShopAuthError(400, "OTP_ALREADY_USED", "Kode OTP ini sudah digunakan. Silakan minta kode baru.");
  }
  if (Date.parse(challenge.expires_at) <= nowMs) {
    throw new ShopAuthError(400, "OTP_EXPIRED", "Kode OTP telah kedaluwarsa. Silakan kirim ulang kode baru.");
  }
  if (Number(challenge.attempt_count) >= Number(challenge.max_attempts)) {
    throw new ShopAuthError(
      429,
      "OTP_MAX_ATTEMPTS",
      "Batas percobaan OTP terlampaui. Silakan minta kode OTP baru.",
    );
  }

  const candidateHash = hashOtpChallenge(
    challenge.id,
    "SIGN_IN",
    challenge.channel,
    challenge.target_normalized,
    otpCode,
  );
  if (!verifyOtpHashConstantTime(challenge.otp_hash, candidateHash)) {
    const nextAttempts = Number(challenge.attempt_count) + 1;
    db.prepare(`UPDATE shop_customer_otps SET attempt_count = ? WHERE id = ?`).run(
      nextAttempts,
      challenge.id,
    );
    const remaining = Math.max(0, Number(challenge.max_attempts) - nextAttempts);
    throw new ShopAuthError(
      400,
      remaining === 0 ? "OTP_MAX_ATTEMPTS" : "INVALID_OTP_CODE",
      remaining === 0
        ? "Kode OTP salah dan batas percobaan habis. Silakan minta kode OTP baru."
        : `Kode OTP tidak sesuai. Sisa percobaan: ${remaining} kali.`,
      { remainingAttempts: remaining },
    );
  }

  const cleanSessionId =
    typeof input.session_id === "string" && input.session_id.trim()
      ? input.session_id.trim()
      : null;

  let responseData: any = null;
  let sessionResult: { sessionId: string; token: string; expiresAtIso: string } | null = null;

  db.transaction(() => {
    const markConsumed = db
      .prepare(
        `UPDATE shop_customer_otps
         SET consumed_at = ?
         WHERE id = ? AND consumed_at IS NULL`,
      )
      .run(nowIso, challenge.id);

    if (markConsumed.changes === 0) {
      throw new ShopAuthError(400, "OTP_ALREADY_USED", "Kode OTP sudah digunakan.");
    }

    const account = db
      .prepare(`SELECT * FROM shop_customers WHERE id = ? AND status = 'ACTIVE' LIMIT 1`)
      .get(challenge.shop_customer_id) as any;

    if (!account) {
      throw new ShopAuthError(
        404,
        "ACCOUNT_NOT_FOUND",
        "Akun pelanggan tidak ditemukan atau tidak aktif.",
      );
    }

    let leadRow = account.potential_customer_id
      ? (db
          .prepare(`SELECT * FROM potential_customers WHERE id = ? LIMIT 1`)
          .get(account.potential_customer_id) as any)
      : null;

    if (!leadRow) {
      leadRow = db
        .prepare(`SELECT * FROM potential_customers WHERE shop_customer_id = ? LIMIT 1`)
        .get(account.id) as any;
    }

    const { snapshotItems, cartTotalValue, cartTotalItems } = buildCartSnapshot(
      leadRow?.cart_snapshot || null,
      input.cart_items || [],
    );

    const potentialCustomerId =
      leadRow?.id ||
      `POT-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    if (leadRow) {
      db.prepare(
        `UPDATE potential_customers
         SET shop_customer_id = ?,
             cart_snapshot = ?,
             cart_total_value = ?,
             cart_total_items = ?,
             visitor_session_id = COALESCE(?, visitor_session_id),
             customer_segment = 'CART_ACTIVE',
             last_active_at = ?
         WHERE id = ?`,
      ).run(
        account.id,
        JSON.stringify(snapshotItems),
        cartTotalValue,
        cartTotalItems,
        cleanSessionId,
        nowIso,
        potentialCustomerId,
      );
    } else {
      db.prepare(
        `INSERT INTO potential_customers (
           id, customer_name, email, phone, company, auth_provider, avatar_url,
           shop_customer_id, cart_snapshot, cart_total_value, cart_total_items,
           status, potential_score, lead_grade, customer_segment, lifecycle_stage,
           scout_status, profiling_consent, marketing_consent, terms_accepted_at,
           privacy_policy_version, persona_tag, visitor_session_id, created_at, last_active_at
         ) VALUES (?, ?, ?, ?, ?, 'OTP', ?, ?, ?, ?, ?, 'NEW_INTENT', 60, 'B', 'CART_ACTIVE', 'LEAD', 'NOT_SCOUTED', ?, ?, ?, 'v1.0', 'Verified Storefront Buyer', ?, ?, ?)`,
      ).run(
        potentialCustomerId,
        account.customer_name,
        account.email,
        account.phone,
        account.company,
        account.avatar_url,
        account.id,
        JSON.stringify(snapshotItems),
        cartTotalValue,
        cartTotalItems,
        account.profiling_consent,
        account.marketing_consent,
        account.terms_accepted_at || nowIso,
        cleanSessionId,
        nowIso,
        nowIso,
      );
    }

    if (cleanSessionId) {
      db.prepare(
        `UPDATE visitor_activities
         SET customer_id = ?
         WHERE session_id = ? AND (customer_id IS NULL OR customer_id = '')`,
      ).run(potentialCustomerId, cleanSessionId);
    }

    const actRow = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM visitor_activities
         WHERE customer_id = ? OR (session_id = ? AND session_id IS NOT NULL)`,
      )
      .get(potentialCustomerId, cleanSessionId) as any;

    db.prepare(`UPDATE potential_customers SET activity_count = ? WHERE id = ?`).run(
      actRow?.cnt || 0,
      potentialCustomerId,
    );

    db.prepare(
      `UPDATE shop_customers
       SET last_login_at = ?,
           verified_at = ?,
           potential_customer_id = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(nowIso, nowIso, potentialCustomerId, nowIso, account.id);

    sessionResult = issueShopCustomerSession(
      db,
      account.id,
      challenge.channel as OtpChannel,
      nowMs,
      input.user_agent,
      input.ip_address,
    );

    const savedCustomer = db
      .prepare(`SELECT * FROM shop_customers WHERE id = ?`)
      .get(account.id);
    const savedLead = db
      .prepare(`SELECT * FROM potential_customers WHERE id = ?`)
      .get(potentialCustomerId);

    responseData = buildCustomerSessionPayload(savedCustomer, savedLead);
  })();

  return {
    customer: responseData,
    token: sessionResult!.token,
    session_expires_at: sessionResult!.expiresAtIso,
  };
}

export function resolveAuthenticatedShopCustomer(
  db: any,
  token: string | null | undefined,
  options?: { nowMs?: number },
): {
  shopCustomer: any;
  leadRow: any;
  sessionId: string;
} | null {
  if (!token || typeof token !== "string") return null;
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    if (!decoded || decoded.role !== "SHOP_CUSTOMER" || !decoded.sub || !decoded.jti) {
      return null;
    }

    const session = db
      .prepare(
        `SELECT * FROM shop_customer_sessions
         WHERE id = ? AND shop_customer_id = ? AND revoked_at IS NULL
         LIMIT 1`,
      )
      .get(decoded.jti, decoded.sub) as any;

    if (!session || Date.parse(session.token_expires_at) <= nowMs) {
      return null;
    }

    const shopCustomer = db
      .prepare(
        `SELECT * FROM shop_customers
         WHERE id = ? AND status = 'ACTIVE'
         LIMIT 1`,
      )
      .get(decoded.sub) as any;

    if (!shopCustomer) {
      return null;
    }

    db.prepare(`UPDATE shop_customer_sessions SET last_seen_at = ? WHERE id = ?`).run(
      nowIso,
      session.id,
    );

    const leadRow = shopCustomer.potential_customer_id
      ? db
          .prepare(`SELECT * FROM potential_customers WHERE id = ? LIMIT 1`)
          .get(shopCustomer.potential_customer_id)
      : db
          .prepare(`SELECT * FROM potential_customers WHERE shop_customer_id = ? LIMIT 1`)
          .get(shopCustomer.id);

    return {
      shopCustomer,
      leadRow: leadRow || null,
      sessionId: session.id,
    };
  } catch {
    return null;
  }
}

export function revokeShopCustomerSession(
  db: any,
  sessionId: string | null | undefined,
  options?: { nowMs?: number },
) {
  if (!sessionId) return;
  const nowIso = new Date(options?.nowMs ?? Date.now()).toISOString();
  db.prepare(
    `UPDATE shop_customer_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?`,
  ).run(nowIso, sessionId);
}

function normalizeOAuthProvider(raw?: string | null): OAuthProvider | null {
  const upper = String(raw || "").trim().toUpperCase();
  if (upper === "GOOGLE") {
    return upper;
  }
  return null;
}

function normalizeSupabaseUserIdentity(
  user: any,
  requestedProvider?: string | null,
): SupabaseVerifiedIdentity {
  const rawProviders: string[] = [
    String(user?.app_metadata?.provider || ""),
    ...(Array.isArray(user?.app_metadata?.providers)
      ? user.app_metadata.providers.map((p: any) => String(p || ""))
      : []),
    ...(Array.isArray(user?.identities)
      ? user.identities.map((id: any) => String(id?.provider || ""))
      : []),
    String(requestedProvider || ""),
  ];

  const resolvedProvider =
    rawProviders.map((p) => normalizeOAuthProvider(p)).find((p) => p !== null) || null;

  if (!resolvedProvider) {
    throw new ShopAuthError(
      400,
      "UNSUPPORTED_OAUTH_PROVIDER",
      "Hanya Quick Sign-In Google yang didukung pada Toko Pabrik.",
    );
  }

  const emailNormalized = normalizeShopEmail(user?.email);
  if (!emailNormalized) {
    throw new ShopAuthError(
      400,
      "OAUTH_EMAIL_REQUIRED",
      "Akun Anda tidak membagikan alamat email. Pastikan izin email disetujui saat masuk.",
    );
  }

  const meta = (user?.user_metadata || {}) as Record<string, any>;
  const emailVerified = Boolean(
    user?.email_confirmed_at ||
      user?.confirmed_at ||
      meta.email_verified === true ||
      meta.verified_email === true,
  );

  const displayNameRaw =
    meta.full_name ||
    meta.name ||
    [meta.given_name, meta.family_name].filter(Boolean).join(" ") ||
    emailNormalized.split("@")[0];

  const fullName = String(displayNameRaw || "").trim() || "Pelanggan Toko Pabrik";
  const avatarUrl =
    typeof meta.avatar_url === "string" && meta.avatar_url.trim()
      ? meta.avatar_url.trim()
      : typeof meta.picture === "string" && meta.picture.trim()
      ? meta.picture.trim()
      : `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(fullName)}&backgroundColor=1c1917,b02524,2563eb`;

  return {
    supabaseUserId: user.id,
    email: emailNormalized,
    emailVerified,
    provider: resolvedProvider,
    fullName,
    avatarUrl,
  };
}

export async function verifySupabaseOAuthToken(
  accessToken: string,
  requestedProvider?: string | null,
): Promise<SupabaseVerifiedIdentity> {
  const cleanToken = typeof accessToken === "string" ? accessToken.trim() : "";
  if (!cleanToken) {
    throw new ShopAuthError(
      400,
      "OAUTH_TOKEN_REQUIRED",
      "Token autentikasi Supabase tidak ditemukan.",
    );
  }

  const { data, error } = await supabaseServerClient.auth.getUser(cleanToken);
  if (error || !data?.user) {
    throw new ShopAuthError(
      401,
      "INVALID_SUPABASE_TOKEN",
      error?.message || "Sesi login Google tidak valid atau telah kedaluwarsa.",
    );
  }

  return normalizeSupabaseUserIdentity(data.user, requestedProvider);
}

export async function verifySupabaseGoogleIdToken(
  idToken: string,
  nonce?: string | null,
  requestedProvider?: string | null,
): Promise<SupabaseVerifiedIdentity> {
  const provider = normalizeOAuthProvider(requestedProvider || "GOOGLE");
  if (!provider) {
    throw new ShopAuthError(
      400,
      "UNSUPPORTED_OAUTH_PROVIDER",
      "Hanya Quick Sign-In Google yang didukung pada Toko Pabrik.",
    );
  }

  const cleanIdToken = typeof idToken === "string" ? idToken.trim() : "";
  if (!cleanIdToken) {
    throw new ShopAuthError(
      400,
      "OAUTH_TOKEN_REQUIRED",
      "Token kredensial Google tidak ditemukan.",
    );
  }

  const cleanNonce = typeof nonce === "string" && nonce.trim() ? nonce.trim() : undefined;
  const { data, error } = await supabaseServerClient.auth.signInWithIdToken({
    provider: "google",
    token: cleanIdToken,
    ...(cleanNonce ? { nonce: cleanNonce } : {}),
  });

  if (error || !data?.user) {
    throw new ShopAuthError(
      401,
      "INVALID_GOOGLE_ID_TOKEN",
      error?.message || "Verifikasi Google ID Token ke server Supabase gagal.",
    );
  }

  return normalizeSupabaseUserIdentity(data.user, "GOOGLE");
}

export async function authenticateWithSupabaseOAuth(
  db: any,
  input: {
    access_token?: string;
    id_token?: string;
    nonce?: string;
    provider?: string;
    cart_items?: any[];
    session_id?: string;
    consents?: { terms?: boolean; marketing?: boolean; profiling?: boolean };
    user_agent?: string | null;
    ip_address?: string | null;
  },
  options?: {
    nowMs?: number;
    verifyToken?: (
      accessToken: string,
      requestedProvider?: string | null,
    ) => Promise<SupabaseVerifiedIdentity>;
    verifyIdToken?: (
      idToken: string,
      nonce?: string | null,
      requestedProvider?: string | null,
    ) => Promise<SupabaseVerifiedIdentity>;
  },
) {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const hasIdToken = typeof input.id_token === "string" && input.id_token.trim().length > 0;
  const identity = hasIdToken
    ? await (options?.verifyIdToken || verifySupabaseGoogleIdToken)(
        input.id_token || "",
        input.nonce,
        input.provider || "GOOGLE",
      )
    : await (options?.verifyToken || verifySupabaseOAuthToken)(
        input.access_token || "",
        input.provider,
      );

  const emailNormalized = normalizeShopEmail(identity.email);
  if (!emailNormalized) {
    throw new ShopAuthError(
      400,
      "OAUTH_EMAIL_REQUIRED",
      "Email akun Google tidak valid.",
    );
  }

  const provider = normalizeOAuthProvider(identity.provider);
  if (!provider) {
    throw new ShopAuthError(
      400,
      "UNSUPPORTED_OAUTH_PROVIDER",
      "Provider login tidak didukung.",
    );
  }

  const cleanName =
    String(identity.fullName || "").trim() ||
    emailNormalized.split("@")[0] ||
    "Pelanggan Toko Pabrik";

  const avatarUrl =
    String(identity.avatarUrl || "").trim() ||
    `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(cleanName)}&backgroundColor=1c1917,b02524,2563eb`;

  const cleanSessionId =
    typeof input.session_id === "string" && input.session_id.trim()
      ? input.session_id.trim()
      : null;

  const profilingConsent = input.consents?.profiling !== false ? 1 : 0;
  const marketingConsent = input.consents?.marketing !== false ? 1 : 0;

  let responseData: any = null;
  let sessionResult: { sessionId: string; token: string; expiresAtIso: string } | null = null;
  let isNewAccount = false;

  db.transaction(() => {
    let account = db
      .prepare(
        `SELECT * FROM shop_customers
         WHERE supabase_user_id = ? AND status != 'DELETED'
         LIMIT 1`,
      )
      .get(identity.supabaseUserId) as any;

    if (!account && identity.emailVerified) {
      account = db
        .prepare(
          `SELECT * FROM shop_customers
           WHERE email_normalized = ? AND status != 'DELETED'
           LIMIT 1`,
        )
        .get(emailNormalized) as any;
    } else if (!account && !identity.emailVerified) {
      throw new ShopAuthError(
        403,
        "OAUTH_EMAIL_UNVERIFIED",
        "Email pada akun ini belum terverifikasi. Silakan verifikasi email Anda atau gunakan OTP WhatsApp/Email.",
      );
    }

    if (account && account.status !== "ACTIVE") {
      throw new ShopAuthError(
        403,
        "ACCOUNT_SUSPENDED",
        "Akun pelanggan sedang dinonaktifkan. Hubungi tim kami untuk bantuan.",
      );
    }

    if (account) {
      // Auto-merge with existing account (preserving phone, company, ERP link, and order history)
      let leadRow = account.potential_customer_id
        ? (db
            .prepare(`SELECT * FROM potential_customers WHERE id = ? LIMIT 1`)
            .get(account.potential_customer_id) as any)
        : null;

      if (!leadRow) {
        leadRow = db
          .prepare(`SELECT * FROM potential_customers WHERE shop_customer_id = ? LIMIT 1`)
          .get(account.id) as any;
      }
      if (!leadRow) {
        leadRow = findLegacyPotentialCustomer(
          db,
          emailNormalized,
          account.phone_normalized || null,
        );
      }

      const { snapshotItems, cartTotalValue, cartTotalItems } = buildCartSnapshot(
        leadRow?.cart_snapshot || null,
        input.cart_items || [],
      );

      const potentialCustomerId =
        leadRow?.id ||
        `POT-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

      if (leadRow) {
        db.prepare(
          `UPDATE potential_customers
           SET shop_customer_id = ?,
               avatar_url = COALESCE(NULLIF(avatar_url, ''), ?),
               cart_snapshot = ?,
               cart_total_value = ?,
               cart_total_items = ?,
               visitor_session_id = COALESCE(?, visitor_session_id),
               customer_segment = 'CART_ACTIVE',
               last_active_at = ?
           WHERE id = ?`,
        ).run(
          account.id,
          avatarUrl,
          JSON.stringify(snapshotItems),
          cartTotalValue,
          cartTotalItems,
          cleanSessionId,
          nowIso,
          potentialCustomerId,
        );
      } else {
        db.prepare(
          `INSERT INTO potential_customers (
             id, customer_name, email, phone, company, auth_provider, avatar_url,
             shop_customer_id, cart_snapshot, cart_total_value, cart_total_items,
             status, potential_score, lead_grade, customer_segment, lifecycle_stage,
             scout_status, profiling_consent, marketing_consent, terms_accepted_at,
             privacy_policy_version, persona_tag, visitor_session_id, created_at, last_active_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW_INTENT', 60, 'B', 'CART_ACTIVE', 'LEAD', 'NOT_SCOUTED', ?, ?, ?, 'v1.0', 'Verified Storefront Buyer', ?, ?, ?)`,
        ).run(
          potentialCustomerId,
          account.customer_name || cleanName,
          account.email || emailNormalized,
          account.phone || null,
          account.company || "",
          provider,
          account.avatar_url || avatarUrl,
          account.id,
          JSON.stringify(snapshotItems),
          cartTotalValue,
          cartTotalItems,
          account.profiling_consent,
          account.marketing_consent,
          account.terms_accepted_at || nowIso,
          cleanSessionId,
          nowIso,
          nowIso,
        );
      }

      if (cleanSessionId) {
        db.prepare(
          `UPDATE visitor_activities
           SET customer_id = ?
           WHERE session_id = ? AND (customer_id IS NULL OR customer_id = '')`,
        ).run(potentialCustomerId, cleanSessionId);
      }

      const actRow = db
        .prepare(
          `SELECT COUNT(*) as cnt FROM visitor_activities
           WHERE customer_id = ? OR (session_id = ? AND session_id IS NOT NULL)`,
        )
        .get(potentialCustomerId, cleanSessionId) as any;

      db.prepare(`UPDATE potential_customers SET activity_count = ? WHERE id = ?`).run(
        actRow?.cnt || 0,
        potentialCustomerId,
      );

      db.prepare(
        `UPDATE shop_customers
         SET supabase_user_id = COALESCE(NULLIF(supabase_user_id, ''), ?),
             auth_provider = ?,
             avatar_url = COALESCE(NULLIF(avatar_url, ''), ?),
             customer_name = COALESCE(NULLIF(customer_name, ''), ?),
             potential_customer_id = ?,
             verified_at = ?,
             last_login_at = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(
        identity.supabaseUserId,
        provider,
        avatarUrl,
        cleanName,
        potentialCustomerId,
        nowIso,
        nowIso,
        nowIso,
        account.id,
      );

      sessionResult = issueShopCustomerSession(
        db,
        account.id,
        provider,
        nowMs,
        input.user_agent,
        input.ip_address,
      );

      const savedCustomer = db
        .prepare(`SELECT * FROM shop_customers WHERE id = ?`)
        .get(account.id);
      const savedLead = db
        .prepare(`SELECT * FROM potential_customers WHERE id = ?`)
        .get(potentialCustomerId);

      responseData = buildCustomerSessionPayload(savedCustomer, savedLead);
    } else {
      isNewAccount = true;
      const shopCustomerId = `SHC-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
      const existingLead = findLegacyPotentialCustomer(db, emailNormalized, null);

      const { snapshotItems, cartTotalValue, cartTotalItems } = buildCartSnapshot(
        existingLead?.cart_snapshot || null,
        input.cart_items || [],
      );

      const { isCorporate, domain } = isCorporateBusinessEmail(emailNormalized);
      const resolvedCompany =
        existingLead?.company && String(existingLead.company).trim()
          ? String(existingLead.company).trim()
          : isCorporate
          ? inferCorporateNameFromDomain(domain) || ""
          : "";

      const resolvedPhoneNormalized = existingLead?.phone
        ? normalizeShopPhone(existingLead.phone)
        : null;
      const resolvedPhoneDisplay = resolvedPhoneNormalized
        ? formatDisplayPhone(resolvedPhoneNormalized)
        : null;

      let initialScore = Number(existingLead?.potential_score) || 50;
      let initialPersona = existingLead?.persona_tag || "Retail Homeowner";
      let initialBuyingPower = existingLead?.buying_power_est || "Skala Retail";

      if (isCorporate) {
        initialScore = Math.max(initialScore, 88);
        initialPersona = resolvedCompany ? "Enterprise Corporate" : "B2B Verified Partner";
        initialBuyingPower = resolvedCompany
          ? "Skala Korporat / Kontraktor Utama"
          : `Skala Menengah - Besar (@${domain})`;
      } else if (resolvedCompany) {
        initialScore = Math.max(initialScore, 75);
        initialPersona = "Kontraktor Sipil / Instansi";
        initialBuyingPower = "Skala Menengah / Proyek";
      } else if (cartTotalValue > 15000000) {
        initialScore = Math.max(initialScore, 68);
        initialPersona = "Developer Properti";
        initialBuyingPower = "Skala Menengah";
      }

      const initialGrade =
        initialScore >= 80 ? "A" : initialScore >= 60 ? "B" : initialScore >= 40 ? "C" : "D";

      const potentialCustomerId =
        existingLead?.id ||
        `POT-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

      if (existingLead) {
        db.prepare(
          `UPDATE potential_customers
           SET customer_name = COALESCE(NULLIF(customer_name, ''), ?),
               email = ?,
               phone = COALESCE(phone, ?),
               company = COALESCE(NULLIF(company, ''), ?),
               auth_provider = ?,
               avatar_url = ?,
               shop_customer_id = ?,
               cart_snapshot = ?,
               cart_total_value = ?,
               cart_total_items = ?,
               potential_score = ?,
               lead_grade = ?,
               persona_tag = ?,
               buying_power_est = ?,
               visitor_session_id = COALESCE(?, visitor_session_id),
               profiling_consent = ?,
               marketing_consent = ?,
               terms_accepted_at = COALESCE(terms_accepted_at, ?),
               privacy_policy_version = 'v1.0',
               customer_segment = 'CART_ACTIVE',
               last_active_at = ?
           WHERE id = ?`,
        ).run(
          cleanName,
          emailNormalized,
          resolvedPhoneDisplay,
          resolvedCompany,
          provider,
          avatarUrl,
          shopCustomerId,
          JSON.stringify(snapshotItems),
          cartTotalValue,
          cartTotalItems,
          initialScore,
          initialGrade,
          initialPersona,
          initialBuyingPower,
          cleanSessionId,
          profilingConsent,
          marketingConsent,
          nowIso,
          nowIso,
          potentialCustomerId,
        );
      } else {
        db.prepare(
          `INSERT INTO potential_customers (
             id, customer_name, email, phone, company, auth_provider, avatar_url,
             shop_customer_id, cart_snapshot, cart_total_value, cart_total_items,
             status, potential_score, lead_grade, customer_segment, lifecycle_stage,
             scout_status, profiling_consent, marketing_consent, terms_accepted_at,
             privacy_policy_version, persona_tag, buying_power_est, visitor_session_id,
             created_at, last_active_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW_INTENT', ?, ?, 'CART_ACTIVE', 'LEAD', 'NOT_SCOUTED', ?, ?, ?, 'v1.0', ?, ?, ?, ?, ?)`,
        ).run(
          potentialCustomerId,
          cleanName,
          emailNormalized,
          resolvedPhoneDisplay,
          resolvedCompany,
          provider,
          avatarUrl,
          shopCustomerId,
          JSON.stringify(snapshotItems),
          cartTotalValue,
          cartTotalItems,
          initialScore,
          initialGrade,
          profilingConsent,
          marketingConsent,
          nowIso,
          initialPersona,
          initialBuyingPower,
          cleanSessionId,
          nowIso,
          nowIso,
        );
      }

      db.prepare(
        `INSERT INTO shop_customers (
           id, supabase_user_id, customer_name, email, email_normalized, phone, phone_normalized,
           company, avatar_url, status, auth_provider, primary_auth_channel, verified_at, last_login_at,
           potential_customer_id, erp_customer_id, profiling_consent, marketing_consent,
           terms_accepted_at, privacy_policy_version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'v1.0', ?, ?)`,
      ).run(
        shopCustomerId,
        identity.supabaseUserId,
        cleanName,
        emailNormalized,
        emailNormalized,
        resolvedPhoneDisplay,
        resolvedPhoneNormalized,
        resolvedCompany,
        avatarUrl,
        provider,
        provider,
        nowIso,
        nowIso,
        potentialCustomerId,
        existingLead?.customer_id || null,
        profilingConsent,
        marketingConsent,
        nowIso,
        nowIso,
        nowIso,
      );

      const consentSuffix = crypto.randomBytes(2).toString("hex").toUpperCase();
      db.prepare(
        `INSERT INTO customer_consents (id, customer_id, consent_type, granted, policy_version, granted_at)
         VALUES (?, ?, 'TERMS', 1, 'v1.0', ?)`,
      ).run(`CST-${nowMs}-${consentSuffix}-1`, potentialCustomerId, nowIso);
      db.prepare(
        `INSERT INTO customer_consents (id, customer_id, consent_type, granted, policy_version, granted_at)
         VALUES (?, ?, 'MARKETING', ?, 'v1.0', ?)`,
      ).run(`CST-${nowMs}-${consentSuffix}-2`, potentialCustomerId, marketingConsent, nowIso);
      db.prepare(
        `INSERT INTO customer_consents (id, customer_id, consent_type, granted, policy_version, granted_at)
         VALUES (?, ?, 'PROFILING', ?, 'v1.0', ?)`,
      ).run(`CST-${nowMs}-${consentSuffix}-3`, potentialCustomerId, profilingConsent, nowIso);

      if (cleanSessionId) {
        db.prepare(
          `UPDATE visitor_activities
           SET customer_id = ?
           WHERE session_id = ? AND (customer_id IS NULL OR customer_id = '')`,
        ).run(potentialCustomerId, cleanSessionId);
      }

      const actRow = db
        .prepare(
          `SELECT COUNT(*) as cnt FROM visitor_activities
           WHERE customer_id = ? OR (session_id = ? AND session_id IS NOT NULL)`,
        )
        .get(potentialCustomerId, cleanSessionId) as any;

      db.prepare(`UPDATE potential_customers SET activity_count = ? WHERE id = ?`).run(
        actRow?.cnt || 0,
        potentialCustomerId,
      );

      sessionResult = issueShopCustomerSession(
        db,
        shopCustomerId,
        provider,
        nowMs,
        input.user_agent,
        input.ip_address,
      );

      const savedCustomer = db
        .prepare(`SELECT * FROM shop_customers WHERE id = ?`)
        .get(shopCustomerId);
      const savedLead = db
        .prepare(`SELECT * FROM potential_customers WHERE id = ?`)
        .get(potentialCustomerId);

      responseData = buildCustomerSessionPayload(savedCustomer, savedLead);
    }
  })();

  return {
    customer: responseData,
    token: sessionResult!.token,
    session_expires_at: sessionResult!.expiresAtIso,
    isNewAccount,
  };
}

export function updateAuthenticatedCustomerProfile(
  db: any,
  shopCustomerId: string,
  input: {
    customer_name?: string;
    phone?: string | null;
    company?: string | null;
  },
  options?: { nowMs?: number },
) {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const existing = db
    .prepare(`SELECT * FROM shop_customers WHERE id = ? AND status = 'ACTIVE' LIMIT 1`)
    .get(shopCustomerId) as any;

  if (!existing) {
    throw new ShopAuthError(404, "ACCOUNT_NOT_FOUND", "Akun pelanggan tidak ditemukan.");
  }

  const nextName =
    typeof input.customer_name === "string"
      ? input.customer_name.trim()
      : existing.customer_name;
  if (!nextName || nextName.length < 2) {
    throw new ShopAuthError(
      400,
      "VALIDATION_ERROR",
      "Nama lengkap pemesan minimal 2 karakter.",
    );
  }

  let nextPhoneNormalized: string | null = existing.phone_normalized || null;
  let nextPhoneDisplay: string | null = existing.phone || null;

  if (input.phone !== undefined) {
    const rawPhone = typeof input.phone === "string" ? input.phone.trim() : "";
    if (!rawPhone) {
      nextPhoneNormalized = null;
      nextPhoneDisplay = null;
    } else {
      const normalized = normalizeShopPhone(rawPhone);
      if (!normalized) {
        throw new ShopAuthError(
          400,
          "VALIDATION_ERROR",
          "Format nomor WhatsApp tidak valid (contoh: 081234567890).",
        );
      }

      const phoneConflict = db
        .prepare(
          `SELECT id FROM shop_customers
           WHERE phone_normalized = ? AND id != ? AND status != 'DELETED'
           LIMIT 1`,
        )
        .get(normalized, shopCustomerId) as any;

      if (phoneConflict) {
        throw new ShopAuthError(
          409,
          "PHONE_ALREADY_IN_USE",
          "Nomor WhatsApp ini sudah terhubung ke akun pelanggan lain.",
        );
      }

      nextPhoneNormalized = normalized;
      nextPhoneDisplay = formatDisplayPhone(normalized);
    }
  }

  const nextCompany =
    input.company !== undefined
      ? typeof input.company === "string"
        ? input.company.trim()
        : ""
      : existing.company || "";

  let updatedPayload: any = null;

  db.transaction(() => {
    db.prepare(
      `UPDATE shop_customers
       SET customer_name = ?,
           phone = ?,
           phone_normalized = ?,
           company = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      nextName,
      nextPhoneDisplay,
      nextPhoneNormalized,
      nextCompany,
      nowIso,
      shopCustomerId,
    );

    const leadRow = existing.potential_customer_id
      ? (db
          .prepare(`SELECT * FROM potential_customers WHERE id = ? LIMIT 1`)
          .get(existing.potential_customer_id) as any)
      : (db
          .prepare(`SELECT * FROM potential_customers WHERE shop_customer_id = ? LIMIT 1`)
          .get(shopCustomerId) as any);

    if (leadRow) {
      const { isCorporate } = isCorporateBusinessEmail(existing.email_normalized);
      let nextScore = Number(leadRow.potential_score) || 50;
      let nextPersona = leadRow.persona_tag || "Retail Homeowner";

      if (nextCompany && !isCorporate) {
        nextScore = Math.max(nextScore, 75);
        nextPersona = "Kontraktor Sipil / Instansi";
      }

      const nextGrade =
        nextScore >= 80 ? "A" : nextScore >= 60 ? "B" : nextScore >= 40 ? "C" : "D";

      db.prepare(
        `UPDATE potential_customers
         SET customer_name = ?,
             phone = ?,
             company = ?,
             potential_score = ?,
             lead_grade = ?,
             persona_tag = ?,
             last_active_at = ?
         WHERE id = ?`,
      ).run(
        nextName,
        nextPhoneDisplay,
        nextCompany,
        nextScore,
        nextGrade,
        nextPersona,
        nowIso,
        leadRow.id,
      );
    }

    const savedCustomer = db
      .prepare(`SELECT * FROM shop_customers WHERE id = ?`)
      .get(shopCustomerId);
    const savedLead = existing.potential_customer_id
      ? db
          .prepare(`SELECT * FROM potential_customers WHERE id = ?`)
          .get(existing.potential_customer_id)
      : db
          .prepare(`SELECT * FROM potential_customers WHERE shop_customer_id = ?`)
          .get(shopCustomerId);

    updatedPayload = buildCustomerSessionPayload(savedCustomer, savedLead);
  })();

  return updatedPayload;
}
