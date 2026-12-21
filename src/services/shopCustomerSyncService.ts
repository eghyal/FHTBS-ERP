import { supabase } from "../utils/supabase";

/**
 * Syncs verified public storefront customer profile fields (no OTP secrets or tokens)
 * directly to Supabase Cloud PostgreSQL (`public.erp_sync_records`) without blocking the UI flow.
 */
export async function syncCustomerToCloud(customerData: any) {
  if (!customerData || (!customerData.id && !customerData.email)) return;
  try {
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

    await supabase.from("erp_sync_records").upsert(
      {
        collection_name: "shop_customers",
        record_id: docId,
        payload: safePayload,
        synced_at: new Date().toISOString(),
      },
      { onConflict: "collection_name,record_id" },
    );
  } catch (err) {
    console.warn("[ShopCustomerSync] Non-blocking Supabase sync notice:", err);
  }
}
