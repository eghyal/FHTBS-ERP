import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runCrmSalesAndShopMigrations } from "../src/db/migrations/02_sales.ts";
import { runShopCustomerAuthOtpMigrations } from "../src/db/migrations/14_shop_customer_auth_otp.ts";
import {
  OTP_EXPIRY_MS,
  OTP_RESEND_COOLDOWN_MS,
  ShopAuthError,
  authenticateWithSupabaseOAuth,
  normalizeShopEmail,
  normalizeShopPhone,
  requestLoginOtp,
  requestRegisterOtp,
  resolveAuthenticatedShopCustomer,
  revokeShopCustomerSession,
  updateAuthenticatedCustomerProfile,
  verifyLoginOtp,
  verifyRegisterOtp,
} from "../src/services/shopCustomerAuthService.ts";

function createTestDb() {
  const db = new Database(":memory:");
  runCrmSalesAndShopMigrations(db);
  runShopCustomerAuthOtpMigrations(db);
  return db;
}

test("1. Canonical contact normalization unifies 08xx, +628xx, and 628xx WhatsApp formats", () => {
  assert.equal(normalizeShopPhone("0812-3456-7890"), "6281234567890");
  assert.equal(normalizeShopPhone("+62 812 3456 7890"), "6281234567890");
  assert.equal(normalizeShopPhone("6281234567890"), "6281234567890");
  assert.equal(normalizeShopPhone("81234567890"), "6281234567890");
  assert.equal(normalizeShopPhone("123"), null);

  assert.equal(normalizeShopEmail("  Budi.Santoso@Kontraktor.CO.ID "), "budi.santoso@kontraktor.co.id");
  assert.equal(normalizeShopEmail("not-an-email"), null);
});

test("2. Register 2-step OTP creates shop_customers linked 1-to-1 with potential_customers and rejects duplicates", async () => {
  const db = createTestDb();
  const baseNow = 1_780_000_000_000;

  const challenge = await requestRegisterOtp(
    db,
    {
      customer_name: "Budi Santoso",
      phone: "0812-3456-7890",
      email: "budi@ptkarya.co.id",
      company: "PT Karya Beton",
      channel: "WHATSAPP",
      consents: { terms: true, marketing: true, profiling: true },
    },
    { nowMs: baseNow, fixedOtpCode: "482910" },
  );

  assert.equal(challenge.purpose, "REGISTER");
  assert.equal(challenge.channel, "WHATSAPP");
  assert.equal(challenge.delivery_mode, "SANDBOX_PREVIEW");
  assert.equal(challenge.sandbox_preview_code, "482910");

  // Stored OTP hash must never store plaintext OTP
  const otpRow = db.prepare("SELECT * FROM shop_customer_otps WHERE id = ?").get(challenge.challenge_id) as any;
  assert.ok(otpRow);
  assert.notEqual(otpRow.otp_hash, "482910");

  // Wrong OTP increments attempts and does not authenticate
  assert.throws(
    () =>
      verifyRegisterOtp(
        db,
        { challenge_id: challenge.challenge_id, otp_code: "000000" },
        { nowMs: baseNow + 1000 },
      ),
    (err: any) => err instanceof ShopAuthError && err.code === "INVALID_OTP_CODE",
  );

  // Correct OTP activates shop_customers + linked potential_customers + session JWT
  const verified = verifyRegisterOtp(
    db,
    {
      challenge_id: challenge.challenge_id,
      otp_code: "482910",
      session_id: "VIS-TEST-1",
      cart_items: [{ item_id: "FG-1", name: "Paving K300", qty: 50, price: 85000 }],
    },
    { nowMs: baseNow + 2000 },
  );

  assert.equal(verified.customer.auth_provider, "OTP");
  assert.equal(verified.customer.email, "budi@ptkarya.co.id");
  assert.equal(verified.customer.phone, "+6281234567890");
  assert.ok(verified.customer.shop_customer_id);
  assert.ok(verified.customer.potential_customer_id);
  assert.equal(verified.customer.cart_snapshot.length, 1);

  // Re-using the same OTP fails
  assert.throws(
    () =>
      verifyRegisterOtp(
        db,
        { challenge_id: challenge.challenge_id, otp_code: "482910" },
        { nowMs: baseNow + 3000 },
      ),
    (err: any) => err instanceof ShopAuthError && err.code === "OTP_ALREADY_USED",
  );

  // Registering with same phone in a different format (+62...) or same email is rejected with 409
  await assert.rejects(
    () =>
      requestRegisterOtp(
        db,
        {
          customer_name: "Duplikat",
          phone: "+62 812 3456 7890",
          email: "lain@gmail.com",
          company: "PT Lain",
          channel: "WHATSAPP",
        },
        { nowMs: baseNow + 5000 },
      ),
    (err: any) =>
      err instanceof ShopAuthError &&
      err.status === 409 &&
      err.code === "ACCOUNT_ALREADY_EXISTS",
  );

  await assert.rejects(
    () =>
      requestRegisterOtp(
        db,
        {
          customer_name: "Duplikat Email",
          phone: "089988776655",
          email: "BUDI@PTKARYA.CO.ID",
          company: "PT Lain",
          channel: "EMAIL",
        },
        { nowMs: baseNow + 5000 },
      ),
    (err: any) =>
      err instanceof ShopAuthError &&
      err.status === 409 &&
      err.code === "ACCOUNT_ALREADY_EXISTS",
  );
});

test("3. Sign-In via OTP verifies credentials, enforces cooldown/expiry/attempts, and supports session revocation", async () => {
  const db = createTestDb();
  const baseNow = 1_780_100_000_000;

  const regChallenge = await requestRegisterOtp(
    db,
    {
      customer_name: "Siti Aminah",
      phone: "085711223344",
      email: "siti@konstruksi.id",
      company: "CV Konstruksi Jaya",
      channel: "EMAIL",
      consents: { terms: true },
    },
    { nowMs: baseNow, fixedOtpCode: "112233" },
  );

  verifyRegisterOtp(
    db,
    { challenge_id: regChallenge.challenge_id, otp_code: "112233" },
    { nowMs: baseNow + 1000 },
  );

  // Sign-In OTP request via Email
  const loginChallenge = await requestLoginOtp(
    db,
    { channel: "EMAIL", identifier: "siti@konstruksi.id" },
    { nowMs: baseNow + 5000, fixedOtpCode: "654321" },
  );
  assert.equal(loginChallenge.purpose, "SIGN_IN");

  // Immediate resend within 60s cooldown is blocked
  await assert.rejects(
    () =>
      requestLoginOtp(
        db,
        { channel: "EMAIL", identifier: "siti@konstruksi.id" },
        { nowMs: baseNow + 15000 },
      ),
    (err: any) => err instanceof ShopAuthError && err.status === 429 && err.code === "OTP_COOLDOWN_ACTIVE",
  );

  // Expired OTP check (>5 minutes)
  assert.throws(
    () =>
      verifyLoginOtp(
        db,
        { challenge_id: loginChallenge.challenge_id, otp_code: "654321" },
        { nowMs: baseNow + 5000 + OTP_EXPIRY_MS + 1000 },
      ),
    (err: any) => err instanceof ShopAuthError && err.code === "OTP_EXPIRED",
  );

  // Request fresh OTP after cooldown
  const loginChallenge2 = await requestLoginOtp(
    db,
    { channel: "WHATSAPP", identifier: "085711223344" },
    { nowMs: baseNow + 5000 + OTP_RESEND_COOLDOWN_MS + 1000, fixedOtpCode: "778899" },
  );

  // Exceeding max 5 wrong attempts locks the challenge
  for (let i = 0; i < 5; i++) {
    assert.throws(
      () =>
        verifyLoginOtp(
          db,
          { challenge_id: loginChallenge2.challenge_id, otp_code: "000001" },
          { nowMs: baseNow + 5000 + OTP_RESEND_COOLDOWN_MS + 2000 + i },
        ),
      (err: any) =>
        err instanceof ShopAuthError &&
        (err.code === "INVALID_OTP_CODE" || err.code === "OTP_MAX_ATTEMPTS"),
    );
  }
  assert.throws(
    () =>
      verifyLoginOtp(
        db,
        { challenge_id: loginChallenge2.challenge_id, otp_code: "778899" },
        { nowMs: baseNow + 5000 + OTP_RESEND_COOLDOWN_MS + 3000 },
      ),
    (err: any) => err instanceof ShopAuthError && err.code === "OTP_MAX_ATTEMPTS",
  );

  // Valid login after next cooldown
  const loginChallenge3 = await requestLoginOtp(
    db,
    { channel: "WHATSAPP", identifier: "+6285711223344" },
    { nowMs: baseNow + 5000 + OTP_RESEND_COOLDOWN_MS * 2 + 5000, fixedOtpCode: "990011" },
  );

  const loginResult = verifyLoginOtp(
    db,
    { challenge_id: loginChallenge3.challenge_id, otp_code: "990011" },
    { nowMs: baseNow + 5000 + OTP_RESEND_COOLDOWN_MS * 2 + 6000 },
  );

  const activeSession = resolveAuthenticatedShopCustomer(db, loginResult.token, {
    nowMs: baseNow + 5000 + OTP_RESEND_COOLDOWN_MS * 2 + 7000,
  });
  assert.ok(activeSession);
  assert.equal(activeSession.shopCustomer.email_normalized, "siti@konstruksi.id");

  // Revoking session immediately invalidates the JWT
  revokeShopCustomerSession(db, activeSession.sessionId);
  const revokedCheck = resolveAuthenticatedShopCustomer(db, loginResult.token);
  assert.equal(revokedCheck, null);
});

test("4. Legacy unverified accounts in potential_customers are rejected on Sign-In and upgraded cleanly upon OTP re-registration", async () => {
  const db = createTestDb();
  const baseNow = 1_780_200_000_000;

  db.prepare(`
    INSERT INTO potential_customers (
      id, customer_name, email, phone, company, auth_provider, status, cart_snapshot
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    "POT-LEGACY-1",
    "Akun Lama",
    "lama@example.com",
    "081399887766",
    "PT Lama",
    "FORM",
    "NEW_INTENT",
    JSON.stringify([{ item_id: "FG-OLD", name: "Kansteen", qty: 10, price: 50000 }]),
  );

  await assert.rejects(
    () => requestLoginOtp(db, { channel: "EMAIL", identifier: "lama@example.com" }, { nowMs: baseNow }),
    (err: any) =>
      err instanceof ShopAuthError &&
      err.status === 403 &&
      err.code === "LEGACY_REQUIRES_REREGISTER",
  );

  await assert.rejects(
    () => requestLoginOtp(db, { channel: "EMAIL", identifier: "tidakterdaftar@example.com" }, { nowMs: baseNow }),
    (err: any) => err instanceof ShopAuthError && err.status === 404 && err.code === "ACCOUNT_NOT_FOUND",
  );

  // Re-registering via OTP upgrades legacy lead and links shop_customers cleanly
  const reregChallenge = await requestRegisterOtp(
    db,
    {
      customer_name: "Akun Lama Verified",
      phone: "081399887766",
      email: "lama@example.com",
      company: "PT Lama Tbk",
      channel: "WHATSAPP",
      consents: { terms: true },
    },
    { nowMs: baseNow + 1000, fixedOtpCode: "334455" },
  );

  const verified = verifyRegisterOtp(
    db,
    { challenge_id: reregChallenge.challenge_id, otp_code: "334455" },
    { nowMs: baseNow + 2000 },
  );

  assert.equal(verified.customer.potential_customer_id, "POT-LEGACY-1");
  assert.equal(verified.customer.cart_snapshot.length, 1);

  const updatedLead = db.prepare("SELECT shop_customer_id, auth_provider FROM potential_customers WHERE id = ?").get("POT-LEGACY-1") as any;
  assert.equal(updatedLead.shop_customer_id, verified.customer.shop_customer_id);
  assert.equal(updatedLead.auth_provider, "OTP");
});

test("5. Google OAuth quick sign-in creates unified shop_customers without requiring WhatsApp phone and links cart/session", async () => {
  const db = createTestDb();
  const baseNow = 1_780_300_000_000;

  const googleResult = await authenticateWithSupabaseOAuth(
    db,
    {
      access_token: "sb-google-token",
      provider: "GOOGLE",
      session_id: "VIS-GOOGLE-1",
      cart_items: [{ item_id: "FG-2", name: "Kansteen K300", qty: 20, price: 45000 }],
    },
    {
      nowMs: baseNow,
      verifyToken: async () => ({
        supabaseUserId: "supa-uid-google-1",
        email: "andi.proyek@gmail.com",
        emailVerified: true,
        provider: "GOOGLE",
        fullName: "Andi Wijaya",
        avatarUrl: "https://lh3.googleusercontent.com/a/example",
      }),
    },
  );

  assert.equal(googleResult.isNewAccount, true);
  assert.equal(googleResult.customer.auth_provider, "GOOGLE");
  assert.equal(googleResult.customer.supabase_user_id, "supa-uid-google-1");
  assert.equal(googleResult.customer.email, "andi.proyek@gmail.com");
  assert.equal(googleResult.customer.phone, null);
  assert.equal(googleResult.customer.cart_snapshot.length, 1);

  const session = resolveAuthenticatedShopCustomer(db, googleResult.token, {
    nowMs: baseNow + 1000,
  });
  assert.ok(session);
  assert.equal(session.shopCustomer.id, googleResult.customer.id);

  // Customer can complete WhatsApp & company post-login via profile update
  const updated = updateAuthenticatedCustomerProfile(
    db,
    googleResult.customer.id,
    {
      customer_name: "Andi Wijaya ST",
      phone: "0812-9988-7766",
      company: "CV Wijaya Konstruksi",
    },
    { nowMs: baseNow + 2000 },
  );

  assert.equal(updated.customer_name, "Andi Wijaya ST");
  assert.equal(updated.phone, "+6281299887766");
  assert.equal(updated.company, "CV Wijaya Konstruksi");
});

test("6. Google OAuth quick sign-in automatically merges with existing OTP account by verified email and preserves phone/company/ERP ID", async () => {
  const db = createTestDb();
  const baseNow = 1_780_400_000_000;

  const regChallenge = await requestRegisterOtp(
    db,
    {
      customer_name: "Rina Kartika",
      phone: "081511223344",
      email: "rina@konstruksi.co.id",
      company: "PT Kartika Beton",
      channel: "EMAIL",
      consents: { terms: true },
    },
    { nowMs: baseNow, fixedOtpCode: "778899" },
  );

  const otpRegistered = verifyRegisterOtp(
    db,
    { challenge_id: regChallenge.challenge_id, otp_code: "778899" },
    { nowMs: baseNow + 1000 },
  );

  db.prepare("UPDATE shop_customers SET erp_customer_id = ? WHERE id = ?").run(
    "CUS-ERP-99",
    otpRegistered.customer.id,
  );

  const googleMerged = await authenticateWithSupabaseOAuth(
    db,
    {
      access_token: "sb-google-token",
      provider: "GOOGLE",
    },
    {
      nowMs: baseNow + 5000,
      verifyToken: async () => ({
        supabaseUserId: "supa-uid-google-99",
        email: "RINA@KONSTRUKSI.CO.ID",
        emailVerified: true,
        provider: "GOOGLE",
        fullName: "Rina Google",
      }),
    },
  );

  assert.equal(googleMerged.isNewAccount, false);
  assert.equal(googleMerged.customer.id, otpRegistered.customer.id);
  assert.equal(googleMerged.customer.supabase_user_id, "supa-uid-google-99");
  assert.equal(googleMerged.customer.phone, "+6281511223344");
  assert.equal(googleMerged.customer.company, "PT Kartika Beton");
  assert.equal(googleMerged.customer.erp_customer_id, "CUS-ERP-99");
  assert.equal(googleMerged.customer.auth_provider, "GOOGLE");
});

test("7. Suspended accounts, unsupported OAuth providers, and duplicate phone updates are blocked cleanly", async () => {
  const db = createTestDb();
  const baseNow = 1_780_500_000_000;

  const first = await authenticateWithSupabaseOAuth(
    db,
    { access_token: "tok-1", provider: "GOOGLE" },
    {
      nowMs: baseNow,
      verifyToken: async () => ({
        supabaseUserId: "uid-1",
        email: "satu@gmail.com",
        emailVerified: true,
        provider: "GOOGLE",
        fullName: "User Satu",
      }),
    },
  );

  const second = await authenticateWithSupabaseOAuth(
    db,
    { access_token: "tok-2", provider: "GOOGLE" },
    {
      nowMs: baseNow + 1000,
      verifyToken: async () => ({
        supabaseUserId: "uid-2",
        email: "dua@gmail.com",
        emailVerified: true,
        provider: "GOOGLE",
        fullName: "User Dua",
      }),
    },
  );

  updateAuthenticatedCustomerProfile(db, first.customer.id, { phone: "081122334455" });

  assert.throws(
    () => updateAuthenticatedCustomerProfile(db, second.customer.id, { phone: "+6281122334455" }),
    (err: any) =>
      err instanceof ShopAuthError &&
      err.status === 409 &&
      err.code === "PHONE_ALREADY_IN_USE",
  );

  await assert.rejects(
    () =>
      authenticateWithSupabaseOAuth(
        db,
        { access_token: "tok-apple", provider: "APPLE" },
        {
          nowMs: baseNow + 1500,
          verifyToken: async () => ({
            supabaseUserId: "uid-apple",
            email: "apple@icloud.com",
            emailVerified: true,
            provider: "APPLE" as any,
            fullName: "Apple User",
          }),
        },
      ),
    (err: any) =>
      err instanceof ShopAuthError &&
      err.status === 400 &&
      err.code === "UNSUPPORTED_OAUTH_PROVIDER",
  );

  db.prepare("UPDATE shop_customers SET status = 'SUSPENDED' WHERE id = ?").run(first.customer.id);

  await assert.rejects(
    () =>
      authenticateWithSupabaseOAuth(
        db,
        { access_token: "tok-1b", provider: "GOOGLE" },
        {
          nowMs: baseNow + 2000,
          verifyToken: async () => ({
            supabaseUserId: "uid-1",
            email: "satu@gmail.com",
            emailVerified: true,
            provider: "GOOGLE",
            fullName: "User Satu",
          }),
        },
      ),
    (err: any) =>
      err instanceof ShopAuthError &&
      err.status === 403 &&
      err.code === "ACCOUNT_SUSPENDED",
  );
});

test("8. Google GIS id_token + nonce flow issues unified session without browser Supabase call", async () => {
  const db = createTestDb();
  const nowMs = 1_750_000_900_000;
  let receivedNonce: string | null | undefined;
  let receivedIdToken: string | undefined;

  const res = await authenticateWithSupabaseOAuth(
    db,
    {
      id_token: "google.jwt.credential",
      nonce: "raw-nonce-abc123",
      provider: "GOOGLE",
      session_id: "VIS-GIS-1",
    },
    {
      nowMs,
      verifyIdToken: async (idToken, nonce) => {
        receivedIdToken = idToken;
        receivedNonce = nonce;
        return {
          supabaseUserId: "sb-uid-gis-1",
          email: "gis.buyer@gmail.com",
          emailVerified: true,
          provider: "GOOGLE",
          fullName: "GIS Buyer",
        };
      },
    },
  );

  assert.equal(receivedIdToken, "google.jwt.credential");
  assert.equal(receivedNonce, "raw-nonce-abc123");
  assert.equal(res.isNewAccount, true);
  assert.equal(res.customer.supabase_user_id, "sb-uid-gis-1");
  assert.equal(res.customer.auth_provider, "GOOGLE");
  assert.equal(res.customer.email, "gis.buyer@gmail.com");
});

