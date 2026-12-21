import { safeExec } from "./runner.ts";

export function runShopCustomerAuthOtpMigrations(db: any) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS shop_customers (
      id TEXT PRIMARY KEY,
      customer_name TEXT NOT NULL,
      email TEXT,
      email_normalized TEXT,
      phone TEXT,
      phone_normalized TEXT,
      company TEXT,
      avatar_url TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      primary_auth_channel TEXT NOT NULL DEFAULT 'WHATSAPP',
      verified_at DATETIME NOT NULL,
      last_login_at DATETIME,
      potential_customer_id TEXT,
      erp_customer_id TEXT,
      profiling_consent INTEGER NOT NULL DEFAULT 1,
      marketing_consent INTEGER NOT NULL DEFAULT 1,
      terms_accepted_at DATETIME,
      privacy_policy_version TEXT DEFAULT 'v1.0',
      consent_withdrawn_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS shop_customer_otps (
      id TEXT PRIMARY KEY,
      purpose TEXT NOT NULL,
      channel TEXT NOT NULL,
      target_raw TEXT NOT NULL,
      target_normalized TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      shop_customer_id TEXT,
      pending_profile_json TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at DATETIME NOT NULL,
      consumed_at DATETIME,
      requester_ip TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS shop_customer_sessions (
      id TEXT PRIMARY KEY,
      shop_customer_id TEXT NOT NULL,
      auth_channel TEXT NOT NULL,
      token_expires_at DATETIME NOT NULL,
      revoked_at DATETIME,
      last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      user_agent TEXT,
      ip_address TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  safeExec(
    db,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_cust_email_unique ON shop_customers(email_normalized) WHERE email_normalized IS NOT NULL AND email_normalized != '' AND status != 'DELETED';",
  );
  safeExec(
    db,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_cust_phone_unique ON shop_customers(phone_normalized) WHERE phone_normalized IS NOT NULL AND phone_normalized != '' AND status != 'DELETED';",
  );
  safeExec(
    db,
    "CREATE INDEX IF NOT EXISTS idx_shop_cust_status ON shop_customers(status);",
  );
  safeExec(
    db,
    "CREATE INDEX IF NOT EXISTS idx_shop_cust_pot ON shop_customers(potential_customer_id);",
  );
  safeExec(
    db,
    "CREATE INDEX IF NOT EXISTS idx_shop_otp_lookup ON shop_customer_otps(target_normalized, purpose, created_at);",
  );
  safeExec(
    db,
    "CREATE INDEX IF NOT EXISTS idx_shop_otp_expires ON shop_customer_otps(expires_at);",
  );
  safeExec(
    db,
    "CREATE INDEX IF NOT EXISTS idx_shop_sess_cust ON shop_customer_sessions(shop_customer_id, revoked_at);",
  );
  safeExec(
    db,
    "CREATE INDEX IF NOT EXISTS idx_shop_sess_expires ON shop_customer_sessions(token_expires_at);",
  );

  safeExec(db, "ALTER TABLE potential_customers ADD COLUMN shop_customer_id TEXT;");
  safeExec(
    db,
    "CREATE INDEX IF NOT EXISTS idx_pot_cust_shop_customer ON potential_customers(shop_customer_id);",
  );

  safeExec(db, "ALTER TABLE shop_orders ADD COLUMN shop_customer_id TEXT;");
  safeExec(
    db,
    "CREATE INDEX IF NOT EXISTS idx_shop_orders_shop_cust ON shop_orders(shop_customer_id);",
  );

  safeExec(db, "ALTER TABLE shop_customers ADD COLUMN supabase_user_id TEXT;");
  safeExec(
    db,
    "ALTER TABLE shop_customers ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'OTP';",
  );
  safeExec(
    db,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_cust_supabase_uid_unique ON shop_customers(supabase_user_id) WHERE supabase_user_id IS NOT NULL AND supabase_user_id != '' AND status != 'DELETED';",
  );
}
