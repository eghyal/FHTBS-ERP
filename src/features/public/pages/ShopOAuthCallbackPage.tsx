import React, { useEffect, useState } from "react";
import { CheckCircle2, Loader2, ShieldAlert, X } from "lucide-react";
import { supabase } from "@/utils/supabase";

export const SHOP_OAUTH_CHANNEL = "shop_oauth_channel";
export const SHOP_OAUTH_STORAGE_KEY = "shop_oauth_callback_payload";

export interface ShopOAuthPopupPayload {
  type: "SHOP_OAUTH_RESULT";
  success: boolean;
  requestId?: string;
  provider?: string;
  access_token?: string;
  error?: string;
  code?: string;
  ts: number;
}

function emitResultToParent(payload: ShopOAuthPopupPayload) {
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(payload, window.location.origin);
    }
  } catch {}

  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(SHOP_OAUTH_CHANNEL);
      channel.postMessage(payload);
      channel.close();
    }
  } catch {}

  try {
    localStorage.setItem(SHOP_OAUTH_STORAGE_KEY, JSON.stringify(payload));
  } catch {}
}

export default function ShopOAuthCallbackPage() {
  const [status, setStatus] = useState<"PROCESSING" | "SUCCESS" | "ERROR">("PROCESSING");
  const [message, setMessage] = useState("Memverifikasi sesi Google Anda...");

  useEffect(() => {
    let active = true;
    let closeTimer: number | undefined;

    const handleCallback = async () => {
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const hashRaw = window.location.hash.startsWith("#")
          ? window.location.hash.slice(1)
          : window.location.hash;
        const hashParams = new URLSearchParams(hashRaw);

        const requestId = searchParams.get("req") || undefined;
        const requestedProvider = (searchParams.get("provider") || "").toUpperCase() || undefined;

        const oauthError =
          searchParams.get("error") || hashParams.get("error") || null;
        const oauthErrorDescription =
          searchParams.get("error_description") ||
          hashParams.get("error_description") ||
          null;

        if (oauthError) {
          const cancelled =
            oauthError.toLowerCase().includes("access_denied") ||
            String(oauthErrorDescription || "").toLowerCase().includes("cancel");
          const friendlyError = cancelled
            ? "Login dibatalkan oleh pengguna."
            : oauthErrorDescription || oauthError || "Otorisasi OAuth gagal.";

          emitResultToParent({
            type: "SHOP_OAUTH_RESULT",
            success: false,
            requestId,
            provider: requestedProvider,
            error: friendlyError,
            code: cancelled ? "OAUTH_CANCELLED" : "OAUTH_PROVIDER_ERROR",
            ts: Date.now(),
          });

          if (!active) return;
          setStatus("ERROR");
          setMessage(friendlyError);
          closeTimer = window.setTimeout(() => {
            try {
              window.close();
            } catch {}
          }, 1200);
          return;
        }

        // Wait briefly for Supabase detectSessionInUrl to finish PKCE/hash hydration if in flight
        let { data: sessionData, error: sessionErr } = await supabase.auth.getSession();

        if (!sessionData?.session) {
          const authCode = searchParams.get("code");
          if (authCode) {
            const exchanged = await supabase.auth.exchangeCodeForSession(authCode);
            sessionData = { session: exchanged.data?.session || null };
            sessionErr = exchanged.error;
          }
        }

        // Implicit fallback if access_token arrived in hash fragment
        const hashAccessToken = hashParams.get("access_token");
        const resolvedAccessToken =
          sessionData?.session?.access_token || hashAccessToken || "";

        if (sessionErr && !resolvedAccessToken) {
          throw new Error(sessionErr.message || "Gagal mengambil sesi Supabase Auth.");
        }

        if (!resolvedAccessToken) {
          // One extra short tick check for async listener settlement
          await new Promise((resolve) => setTimeout(resolve, 350));
          const retry = await supabase.auth.getSession();
          const retryToken = retry.data?.session?.access_token || "";
          if (!retryToken) {
            throw new Error(
              "Sesi otorisasi tidak ditemukan. Pastikan popup callback URL sudah terdaftar di Supabase Auth.",
            );
          }
          const resolvedProvider =
            String(
              retry.data?.session?.user?.app_metadata?.provider ||
                requestedProvider ||
                "",
            ).toUpperCase() || undefined;

          emitResultToParent({
            type: "SHOP_OAUTH_RESULT",
            success: true,
            requestId,
            provider: resolvedProvider,
            access_token: retryToken,
            ts: Date.now(),
          });
        } else {
          const resolvedProvider =
            String(
              sessionData?.session?.user?.app_metadata?.provider ||
                requestedProvider ||
                "",
            ).toUpperCase() || undefined;

          emitResultToParent({
            type: "SHOP_OAUTH_RESULT",
            success: true,
            requestId,
            provider: resolvedProvider,
            access_token: resolvedAccessToken,
            ts: Date.now(),
          });
        }

        // Clear client-side Supabase auth token storage so ERP anon client calls stay isolated
        await supabase.auth.signOut({ scope: "local" }).catch(() => {});

        if (!active) return;
        setStatus("SUCCESS");
        setMessage("Berhasil terhubung! Mengembalikan Anda ke Toko Pabrik...");

        closeTimer = window.setTimeout(() => {
          try {
            window.close();
          } catch {}
        }, 350);
      } catch (err: any) {
        const errText = err?.message || "Autentikasi Google gagal diproses.";
        emitResultToParent({
          type: "SHOP_OAUTH_RESULT",
          success: false,
          error: errText,
          code: "OAUTH_CALLBACK_ERROR",
          ts: Date.now(),
        });
        if (!active) return;
        setStatus("ERROR");
        setMessage(errText);
      }
    };

    void handleCallback();

    return () => {
      active = false;
      if (closeTimer) window.clearTimeout(closeTimer);
    };
  }, []);

  return (
    <div className="min-h-screen bg-stone-50 flex items-center justify-center p-6 text-stone-900">
      <div className="w-full max-w-sm bg-white border border-stone-200 rounded-2xl shadow-lg p-6 text-center space-y-4">
        <div className="flex justify-center">
          {status === "PROCESSING" && (
            <div className="w-12 h-12 rounded-2xl bg-stone-100 flex items-center justify-center text-stone-700">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          )}
          {status === "SUCCESS" && (
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <CheckCircle2 className="w-6 h-6" />
            </div>
          )}
          {status === "ERROR" && (
            <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-[#b02524]">
              <ShieldAlert className="w-6 h-6" />
            </div>
          )}
        </div>

        <div className="space-y-1">
          <h1 className="text-sm font-bold text-stone-900">
            {status === "PROCESSING"
              ? "Menyambungkan Akun..."
              : status === "SUCCESS"
              ? "Autentikasi Berhasil"
              : "Autentikasi Tidak Selesai"}
          </h1>
          <p className="text-xs text-stone-500 leading-relaxed">{message}</p>
        </div>

        <button
          type="button"
          onClick={() => {
            try {
              window.close();
            } catch {}
          }}
          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-xs font-semibold text-stone-700 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          <span>Tutup Jendela</span>
        </button>
      </div>
    </div>
  );
}
