import { Router, type Request, type Response } from "express";
import db from "../../db/database.ts";
import { replicateToPostgres } from "../../db/postgresBridge.ts";
import {
  SHOP_CUSTOMER_COOKIE_NAME,
  SHOP_SESSION_TTL_MS,
  ShopAuthError,
  authenticateWithSupabaseOAuth,
  buildCustomerSessionPayload,
  normalizeShopPhone,
  requestLoginOtp,
  requestRegisterOtp,
  resolveAuthenticatedShopCustomer,
  revokeShopCustomerSession,
  updateAuthenticatedCustomerProfile,
  verifyLoginOtp,
  verifyRegisterOtp,
} from "../../services/shopCustomerAuthService.ts";

function syncShopCustomerRecordToSupabase(customerData: any) {
  if (!customerData || (!customerData.id && !customerData.email)) return;
  const docId = String(customerData.id || customerData.email).replace(/\//g, "_");
  const safePayload = {
    id: customerData.id,
    shop_customer_id: customerData.shop_customer_id || customerData.id,
    supabase_user_id: customerData.supabase_user_id || null,
    potential_customer_id: customerData.potential_customer_id || null,
    erp_customer_id: customerData.erp_customer_id || null,
    customer_name: customerData.customer_name,
    email: customerData.email || null,
    phone: customerData.phone || null,
    company: customerData.company || "",
    auth_provider: customerData.auth_provider || "OTP",
    primary_auth_channel: customerData.primary_auth_channel || "WHATSAPP",
    verified_at: customerData.verified_at || null,
    profiling_consent: Boolean(customerData.profiling_consent),
    marketing_consent: Boolean(customerData.marketing_consent),
    updated_at: new Date().toISOString(),
    source: "PUBLIC_STOREFRONT",
  };
  void replicateToPostgres("shop_customers", docId, safePayload).catch((err) => {
    console.warn("[ShopAuth] Non-blocking Supabase replication notice:", err?.message || err);
  });
}

function isHttpsRequest(req: Request): boolean {
  return (
    req.secure ||
    req.headers["x-forwarded-proto"] === "https" ||
    process.env.NODE_ENV === "production"
  );
}

function getRequestIp(req: Request): string | null {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || null;
}

export function extractShopCustomerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token && token !== "null" && token !== "undefined") {
      return token;
    }
  }
  const cookieToken = req.cookies?.[SHOP_CUSTOMER_COOKIE_NAME];
  if (typeof cookieToken === "string" && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

function setShopCustomerCookie(req: Request, res: Response, token: string) {
  const isHttps = isHttpsRequest(req);
  res.cookie(SHOP_CUSTOMER_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? "none" : "lax",
    path: "/",
    maxAge: SHOP_SESSION_TTL_MS,
    ...(isHttps ? { partitioned: true } : {}),
  } as any);
}

function clearShopCustomerCookie(req: Request, res: Response) {
  const isHttps = isHttpsRequest(req);
  res.clearCookie(SHOP_CUSTOMER_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? "none" : "lax",
    path: "/",
    ...(isHttps ? { partitioned: true } : {}),
  } as any);
}

function handleShopAuthError(res: Response, err: any, fallbackMessage: string) {
  if (err instanceof ShopAuthError) {
    return res.status(err.status).json({
      success: false,
      code: err.code,
      error: err.message,
      ...(err.meta || {}),
    });
  }
  console.error("[Shop Auth API Error]:", err);
  return res.status(500).json({
    success: false,
    code: "INTERNAL_ERROR",
    error: err?.message || fallbackMessage,
  });
}

export function registerCustomerAuthOrdersRoutes(shopRouter: Router) {
  shopRouter.post("/api/track/activity", (req, res) => {
    try {
      const {
        session_id,
        customer_id,
        module,
        activity_type,
        title,
        details,
        page_url,
        user_agent,
      } = req.body;

      if (!session_id || !module || !activity_type || !title) {
        return res.status(400).json({ success: false, error: "Missing required fields" });
      }

      const activityId = `ACT-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
      const now = new Date().toISOString();

      let resolvedLeadId: string | null = null;
      if (typeof customer_id === "string" && customer_id.trim()) {
        const cleanCid = customer_id.trim();
        const leadByIdOrShop = db
          .prepare(
            "SELECT id FROM potential_customers WHERE id = ? OR shop_customer_id = ? LIMIT 1",
          )
          .get(cleanCid, cleanCid) as any;
        resolvedLeadId = leadByIdOrShop?.id || null;
      }
      if (!resolvedLeadId) {
        const matched = db
          .prepare("SELECT id FROM potential_customers WHERE visitor_session_id = ? LIMIT 1")
          .get(session_id) as any;
        if (matched) {
          resolvedLeadId = matched.id;
        }
      }

      db.prepare(`
        INSERT INTO visitor_activities (
          id, session_id, customer_id, module, activity_type, title, details, page_url, user_agent, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        activityId,
        session_id,
        resolvedLeadId,
        module,
        activity_type,
        title,
        typeof details === "string" ? details : details ? JSON.stringify(details) : null,
        page_url || null,
        user_agent || null,
        now,
      );

      if (resolvedLeadId) {
        db.prepare(`
          UPDATE potential_customers
          SET last_active_at = ?,
              activity_count = COALESCE(activity_count, 0) + 1
          WHERE id = ?
        `).run(now, resolvedLeadId);
      }

      res.json({ success: true, activity_id: activityId });
    } catch (err: any) {
      console.error("[Shop API] Activity tracking error:", err);
      res.status(500).json({ success: false, error: err.message || "Failed to record activity" });
    }
  });

  shopRouter.get("/api/shop/customer-session", (req, res) => {
    try {
      const token = extractShopCustomerToken(req);
      if (!token) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Sesi pelanggan tidak aktif. Silakan masuk atau daftar dengan OTP.",
        });
      }

      const authSession = resolveAuthenticatedShopCustomer(db, token);
      if (!authSession) {
        clearShopCustomerCookie(req, res);
        return res.status(401).json({
          success: false,
          code: "SESSION_EXPIRED",
          error: "Sesi login telah berakhir atau dicabut. Silakan masuk kembali dengan OTP.",
        });
      }

      return res.json({
        success: true,
        data: buildCustomerSessionPayload(authSession.shopCustomer, authSession.leadRow),
      });
    } catch (err: any) {
      console.error("[Shop API] Error fetching customer-session:", err);
      return res.status(500).json({
        success: false,
        error: err.message || "Gagal memuat sesi pelanggan.",
      });
    }
  });

  shopRouter.post("/api/shop/auth/register/request-otp", async (req, res) => {
    try {
      const result = await requestRegisterOtp(db, {
        ...(req.body || {}),
        requester_ip: getRequestIp(req),
      });
      return res.json({
        success: true,
        data: result,
      });
    } catch (err: any) {
      return handleShopAuthError(res, err, "Gagal mengirim kode OTP pendaftaran.");
    }
  });

  shopRouter.post("/api/shop/auth/register/verify-otp", (req, res) => {
    try {
      const result = verifyRegisterOtp(db, {
        ...(req.body || {}),
        user_agent: String(req.headers["user-agent"] || ""),
        ip_address: getRequestIp(req),
      });
      setShopCustomerCookie(req, res, result.token);
      syncShopCustomerRecordToSupabase(result.customer);
      return res.json({
        success: true,
        data: result.customer,
        session_expires_at: result.session_expires_at,
      });
    } catch (err: any) {
      return handleShopAuthError(res, err, "Gagal memverifikasi kode OTP pendaftaran.");
    }
  });

  shopRouter.post("/api/shop/auth/login/request-otp", async (req, res) => {
    try {
      const result = await requestLoginOtp(db, {
        ...(req.body || {}),
        requester_ip: getRequestIp(req),
      });
      return res.json({
        success: true,
        data: result,
      });
    } catch (err: any) {
      return handleShopAuthError(res, err, "Gagal mengirim kode OTP masuk.");
    }
  });

  shopRouter.post("/api/shop/auth/login/verify-otp", (req, res) => {
    try {
      const result = verifyLoginOtp(db, {
        ...(req.body || {}),
        user_agent: String(req.headers["user-agent"] || ""),
        ip_address: getRequestIp(req),
      });
      setShopCustomerCookie(req, res, result.token);
      syncShopCustomerRecordToSupabase(result.customer);
      return res.json({
        success: true,
        data: result.customer,
        session_expires_at: result.session_expires_at,
      });
    } catch (err: any) {
      return handleShopAuthError(res, err, "Gagal memverifikasi kode OTP masuk.");
    }
  });

  shopRouter.post("/api/shop/auth/oauth/exchange", async (req, res) => {
    try {
      const result = await authenticateWithSupabaseOAuth(db, {
        ...(req.body || {}),
        user_agent: String(req.headers["user-agent"] || ""),
        ip_address: getRequestIp(req),
      });
      setShopCustomerCookie(req, res, result.token);
      syncShopCustomerRecordToSupabase(result.customer);
      return res.json({
        success: true,
        data: result.customer,
        is_new_account: result.isNewAccount,
        session_expires_at: result.session_expires_at,
      });
    } catch (err: any) {
      return handleShopAuthError(
        res,
        err,
        "Gagal menghubungkan akun Google dengan sesi Toko Pabrik.",
      );
    }
  });

  shopRouter.patch("/api/shop/customer-profile", (req, res) => {
    try {
      const authSession = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
      if (!authSession) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Masuk akun diperlukan untuk memperbarui profil pelanggan.",
        });
      }

      const updatedCustomer = updateAuthenticatedCustomerProfile(
        db,
        authSession.shopCustomer.id,
        req.body || {},
      );
      syncShopCustomerRecordToSupabase(updatedCustomer);
      return res.json({
        success: true,
        data: updatedCustomer,
      });
    } catch (err: any) {
      return handleShopAuthError(res, err, "Gagal memperbarui profil pelanggan.");
    }
  });

  shopRouter.post("/api/shop/auth/logout", (req, res) => {
    try {
      const token = extractShopCustomerToken(req);
      const authSession = resolveAuthenticatedShopCustomer(db, token);
      if (authSession?.sessionId) {
        revokeShopCustomerSession(db, authSession.sessionId);
      }
      clearShopCustomerCookie(req, res);
      return res.json({ success: true });
    } catch (err: any) {
      clearShopCustomerCookie(req, res);
      return res.status(500).json({ success: false, error: err.message || "Logout failed" });
    }
  });

  shopRouter.post("/api/shop/customer-auth", (_req, res) => {
    return res.status(410).json({
      success: false,
      code: "OTP_REQUIRED",
      error:
        "Autentikasi langsung tanpa verifikasi OTP sudah dinonaktifkan. Silakan daftar atau masuk menggunakan kode OTP WhatsApp / Email.",
    });
  });

  shopRouter.post("/api/auth/consent", (req, res) => {
    try {
      const authSession = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
      if (!authSession) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Masuk dengan akun terverifikasi OTP diperlukan untuk mengubah persetujuan privasi.",
        });
      }

      const { shopCustomer, leadRow } = authSession;
      const { marketing, profiling } = req.body || {};
      const now = new Date().toISOString();
      const newMarketing =
        marketing !== undefined ? (marketing ? 1 : 0) : shopCustomer.marketing_consent;
      const newProfiling =
        profiling !== undefined ? (profiling ? 1 : 0) : shopCustomer.profiling_consent;

      db.transaction(() => {
        if (shopCustomer.profiling_consent === 1 && newProfiling === 0) {
          db.prepare(`
            UPDATE shop_customers
            SET profiling_consent = 0,
                marketing_consent = ?,
                consent_withdrawn_at = ?,
                updated_at = ?
            WHERE id = ?
          `).run(newMarketing, now, now, shopCustomer.id);

          if (leadRow?.id) {
            db.prepare(`
              UPDATE potential_customers
              SET profiling_consent = 0,
                  marketing_consent = ?,
                  consent_withdrawn_at = ?,
                  scout_summary = 'Data dianonimkan atas penarikan persetujuan profiling (UU PDP No. 27/2022)',
                  scout_sources = '[]',
                  sources_json = '[]',
                  key_talking_points = '[]',
                  scout_confidence = 'LOW'
              WHERE id = ?
            `).run(newMarketing, now, leadRow.id);

            db.prepare(`
              INSERT INTO customer_consents (id, customer_id, consent_type, granted, policy_version, withdrawn_at)
              VALUES (?, ?, 'PROFILING', 0, 'v1.0', ?)
            `).run(`CST-${Date.now()}-WITHDRAW`, leadRow.id, now);
          }
        } else {
          db.prepare(`
            UPDATE shop_customers
            SET profiling_consent = ?,
                marketing_consent = ?,
                updated_at = ?
            WHERE id = ?
          `).run(newProfiling, newMarketing, now, shopCustomer.id);

          if (leadRow?.id) {
            db.prepare(`
              UPDATE potential_customers
              SET profiling_consent = ?,
                  marketing_consent = ?
              WHERE id = ?
            `).run(newProfiling, newMarketing, leadRow.id);

            db.prepare(`
              INSERT INTO customer_consents (id, customer_id, consent_type, granted, policy_version, granted_at)
              VALUES (?, ?, 'PROFILING', ?, 'v1.0', ?)
            `).run(`CST-${Date.now()}-UPDATE`, leadRow.id, newProfiling, now);
          }
        }
      })();

      return res.json({
        success: true,
        message: "Preferensi persetujuan privasi berhasil diperbarui.",
        consent_state: {
          marketing: Boolean(newMarketing),
          profiling: Boolean(newProfiling),
        },
      });
    } catch (err: any) {
      console.error("[Shop API] Error updating consent:", err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  shopRouter.post("/api/auth/erasure-request", (req, res) => {
    try {
      const authSession = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
      if (!authSession) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Masuk dengan akun terverifikasi OTP diperlukan untuk penghapusan data pribadi.",
        });
      }

      const { shopCustomer, leadRow } = authSession;
      const reason =
        typeof req.body?.reason === "string" && req.body.reason.trim()
          ? req.body.reason.trim()
          : "Permohonan mandiri penghapusan data";

      const now = new Date().toISOString();
      const requestId = `ERA-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

      db.transaction(() => {
        const targetAuditId = leadRow?.id || shopCustomer.id;
        db.prepare(`
          INSERT INTO erasure_requests (id, customer_id, reason, requested_at, status, completed_at, propagated_tables)
          VALUES (?, ?, ?, ?, 'COMPLETED', ?, ?)
        `).run(
          requestId,
          targetAuditId,
          reason,
          now,
          now,
          JSON.stringify([
            "shop_customers",
            "shop_customer_sessions",
            "shop_customer_otps",
            "potential_customers",
            "visitor_activities",
            "customer_consents",
            "outreach_activities",
          ]),
        );

        if (leadRow?.id) {
          db.prepare(`
            DELETE FROM visitor_activities
            WHERE customer_id = ? OR (session_id = ? AND session_id IS NOT NULL AND session_id != '')
          `).run(leadRow.id, leadRow.visitor_session_id || "");

          db.prepare(`DELETE FROM outreach_activities WHERE customer_id = ?`).run(leadRow.id);
          db.prepare(`DELETE FROM customer_consents WHERE customer_id = ?`).run(leadRow.id);
          db.prepare(`DELETE FROM potential_customers WHERE id = ?`).run(leadRow.id);
        }

        db.prepare(`DELETE FROM shop_customer_sessions WHERE shop_customer_id = ?`).run(
          shopCustomer.id,
        );
        db.prepare(
          `DELETE FROM shop_customer_otps WHERE shop_customer_id = ? OR target_normalized IN (?, ?)`,
        ).run(
          shopCustomer.id,
          shopCustomer.email_normalized || "",
          shopCustomer.phone_normalized || "",
        );
        db.prepare(`DELETE FROM shop_customers WHERE id = ?`).run(shopCustomer.id);
      })();

      clearShopCustomerCookie(req, res);

      return res.json({
        success: true,
        request_id: requestId,
        status: "COMPLETED",
        message: "Data pribadi dan seluruh jejak penelusuran berhasil dihapus permanen sesuai hak UU PDP.",
      });
    } catch (err: any) {
      console.error("[Shop API] Erasure request error:", err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  shopRouter.post("/api/shop/customer-cart-sync", (req, res) => {
    try {
      const authSession = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
      if (!authSession) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Sesi pelanggan tidak aktif.",
        });
      }

      const { shopCustomer, leadRow } = authSession;
      const { cart_items = [] } = req.body || {};
      const items = Array.isArray(cart_items) ? cart_items : [];
      let cartTotalValue = 0;
      let cartTotalItems = 0;
      const snapshotItems = items.map((i: any) => {
        const qty = Number(i.qty) || 1;
        const price =
          Number(i.product?.promo_price > 0 ? i.product.promo_price : i.product?.unit_price) || 0;
        cartTotalValue += price * qty;
        cartTotalItems += qty;
        return {
          item_id: i.product?.id || i.item_id || "",
          item_code: i.product?.item_code || i.item_code || "",
          name: i.product?.name || i.name || "Item",
          qty,
          uom: i.product?.uom || i.uom || "Unit",
          price,
          total: price * qty,
          image_url: i.product?.image_url || i.image_url || null,
        };
      });

      if (leadRow?.id) {
        db.prepare(`
          UPDATE potential_customers
          SET cart_snapshot = ?,
              cart_total_value = ?,
              cart_total_items = ?,
              last_active_at = ?
          WHERE id = ?
        `).run(
          JSON.stringify(snapshotItems),
          cartTotalValue,
          cartTotalItems,
          new Date().toISOString(),
          leadRow.id,
        );
      } else {
        db.prepare(`
          UPDATE potential_customers
          SET cart_snapshot = ?,
              cart_total_value = ?,
              cart_total_items = ?,
              last_active_at = ?
          WHERE shop_customer_id = ?
        `).run(
          JSON.stringify(snapshotItems),
          cartTotalValue,
          cartTotalItems,
          new Date().toISOString(),
          shopCustomer.id,
        );
      }

      return res.json({ success: true });
    } catch (err: any) {
      console.error("[Shop API] Error syncing cart snapshot:", err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  shopRouter.get("/api/shop/customer-orders", (req, res) => {
    try {
      const authSession = resolveAuthenticatedShopCustomer(db, extractShopCustomerToken(req));
      if (!authSession) {
        return res.status(401).json({
          success: false,
          code: "SESSION_REQUIRED",
          error: "Masuk dengan akun terverifikasi OTP untuk melihat daftar pesanan Anda.",
        });
      }

      const { shopCustomer, leadRow } = authSession;
      const email = shopCustomer.email_normalized || "";
      const phoneNormalized = shopCustomer.phone_normalized || "";
      const phoneSuffix = phoneNormalized.length >= 8 ? phoneNormalized.slice(-9) : "";
      const erpCustomerId = shopCustomer.erp_customer_id || leadRow?.customer_id || "";

      const conditions: string[] = ["o.shop_customer_id = ?"];
      const params: any[] = [shopCustomer.id];

      if (erpCustomerId) {
        conditions.push("o.customer_id = ?");
        params.push(erpCustomerId);
      }
      if (leadRow?.converted_order_id) {
        conditions.push("o.order_number = ?");
        params.push(String(leadRow.converted_order_id).trim());
      }
      if (email) {
        conditions.push("LOWER(TRIM(COALESCE(o.customer_email, ''))) = ?");
        params.push(email);
      }
      if (phoneSuffix) {
        conditions.push(
          "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(o.customer_phone, ''), '-', ''), ' ', ''), '+', ''), '(', '') LIKE ?",
        );
        params.push(`%${phoneSuffix}`);
      }

      const sql = `
        SELECT o.*
        FROM shop_orders o
        WHERE ${conditions.join(" OR ")}
        ORDER BY o.created_at DESC
      `;

      const orders = db.prepare(sql).all(...params) as any[];
      const verifiedOrders = orders.filter((ord) => {
        if (ord.shop_customer_id === shopCustomer.id) return true;
        if (erpCustomerId && ord.customer_id === erpCustomerId) return true;
        if (leadRow?.converted_order_id && ord.order_number === leadRow.converted_order_id) {
          return true;
        }
        if (email && String(ord.customer_email || "").trim().toLowerCase() === email) {
          return true;
        }
        if (phoneNormalized && normalizeShopPhone(ord.customer_phone) === phoneNormalized) {
          return true;
        }
        return false;
      });

      if (verifiedOrders.length === 0) {
        return res.json({ success: true, data: [] });
      }

      const orderIds = verifiedOrders.map((o) => o.id);
      const orderPlaceholders = orderIds.map(() => "?").join(", ");
      const allItems = db.prepare(`
        SELECT 
          soi.*,
          COALESCE(i.shop_image_url, '') as image_url,
          COALESCE(i.category, 'Material Beton') as category,
          COALESCE(i.shop_availability_type, 'AUTO') as availability_type,
          COALESCE(i.shop_moq, 1) as moq
        FROM shop_order_items soi
        LEFT JOIN items i ON soi.item_id = i.id
        WHERE soi.order_id IN (${orderPlaceholders})
      `).all(...orderIds) as any[];

      const itemsByOrderId = new Map<string, any[]>();
      for (const item of allItems) {
        const list = itemsByOrderId.get(item.order_id) || [];
        list.push(item);
        itemsByOrderId.set(item.order_id, list);
      }

      const paymentInstructions = {
        bank_transfer: {
          bank_name: "BCA (Bank Central Asia)",
          account_number: "8920-1111-3993",
          account_holder: "CV. Batu Emas Group (Paving Joss)",
        },
        qris: {
          merchant_name: "PAVING JOSS - CV BATU EMAS",
          nmid: "ID1020039201928",
        },
        pickup_location: "Pabrik Utama Paving Joss: Dusun Petahunan, Gambiran, Kab. Banyuwangi, Jawa Timur 68486",
        whatsapp_support: "+6281111113993",
      };

      const enriched = verifiedOrders.map((ord) => ({
        ...ord,
        items: itemsByOrderId.get(ord.id) || [],
        payment_instructions: paymentInstructions,
      }));

      res.json({
        success: true,
        data: enriched,
      });
    } catch (err: any) {
      console.error("[Shop API] Error fetching customer orders:", err);
      res.status(500).json({
        success: false,
        error: err.message || "Gagal memuat riwayat pesanan pelanggan.",
      });
    }
  });

  shopRouter.get("/api/shop/orders/:orderNumber", (req, res) => {
    try {
      const { orderNumber } = req.params;
      const order = db.prepare(`
        SELECT * FROM shop_orders WHERE order_number = ? OR id = ?
      `).get(orderNumber, orderNumber) as any;

      if (!order) {
        return res.status(404).json({ success: false, error: "Order not found" });
      }

      const items = db.prepare(`
        SELECT 
          soi.*,
          COALESCE(i.shop_image_url, '') as image_url,
          COALESCE(i.category, 'Material Beton') as category,
          COALESCE(i.shop_availability_type, 'AUTO') as availability_type,
          COALESCE(i.shop_moq, 1) as moq
        FROM shop_order_items soi
        LEFT JOIN items i ON soi.item_id = i.id
        WHERE soi.order_id = ?
      `).all(order.id);

      const paymentInstructions = {
        bank_transfer: {
          bank_name: "BCA (Bank Central Asia)",
          account_number: "8920-1111-3993",
          account_holder: "CV. Batu Emas Group (Paving Joss)",
        },
        qris: {
          merchant_name: "PAVING JOSS - CV BATU EMAS",
          nmid: "ID1020039201928",
        },
        pickup_location: "Pabrik Utama Paving Joss: Dusun Petahunan, Gambiran, Kab. Banyuwangi, Jawa Timur 68486",
        whatsapp_support: "+6281111113993",
      };

      res.json({
        success: true,
        data: {
          ...order,
          items,
          payment_instructions: paymentInstructions,
        },
      });
    } catch (err: any) {
      console.error("[Shop API] Tracking error:", err);
      res.status(500).json({ success: false, error: "Failed to fetch order details" });
    }
  });

  shopRouter.post("/api/shop/orders/:orderNumber/confirm-payment", (req, res) => {
    try {
      const { orderNumber } = req.params;
      const { payment_ref, payment_proof_url, sender_name } = req.body;

      const order = db.prepare(`
        SELECT * FROM shop_orders WHERE order_number = ? OR id = ?
      `).get(orderNumber, orderNumber) as any;

      if (!order) {
        return res.status(404).json({ success: false, error: "Order not found" });
      }

      const resolvedRef =
        payment_ref && String(payment_ref).trim()
          ? String(payment_ref).trim()
          : sender_name && String(sender_name).trim()
          ? `Transfer a.n. ${String(sender_name).trim()}`
          : order.payment_ref || "Konfirmasi pembayaran dikirim pelanggan";

      db.prepare(`
        UPDATE shop_orders
        SET payment_ref = ?,
            payment_proof_url = COALESCE(?, payment_proof_url),
            payment_status = CASE WHEN payment_status = 'PAID' THEN 'PAID' ELSE 'AWAITING_VERIFICATION' END,
            order_status = CASE WHEN order_status IN ('PROCESSING', 'DISPATCHED', 'COMPLETED') THEN order_status ELSE 'PAYMENT_SUBMITTED' END
        WHERE id = ?
      `).run(
        resolvedRef,
        payment_proof_url || null,
        order.id
      );

      const updatedOrder = db.prepare(`SELECT * FROM shop_orders WHERE id = ?`).get(order.id) as any;
      const items = db.prepare(`
        SELECT 
          soi.*,
          COALESCE(i.shop_image_url, '') as image_url,
          COALESCE(i.category, 'Material Beton') as category,
          COALESCE(i.shop_availability_type, 'AUTO') as availability_type,
          COALESCE(i.shop_moq, 1) as moq
        FROM shop_order_items soi
        LEFT JOIN items i ON soi.item_id = i.id
        WHERE soi.order_id = ?
      `).all(order.id);

      res.json({
        success: true,
        message: "Konfirmasi dan bukti pembayaran berhasil disimpan. Tim Finance sedang memverifikasi.",
        data: {
          ...updatedOrder,
          items,
        },
      });
    } catch (err: any) {
      console.error("[Shop API] Payment confirm error:", err);
      res.status(500).json({ success: false, error: "Failed to confirm payment" });
    }
  });
}
