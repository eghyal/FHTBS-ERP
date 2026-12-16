import React, { useEffect, useState } from "react";
import {
  X,
  User,
  Phone,
  Mail,
  Building2,
  ShieldCheck,
  Loader2,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  Package,
  KeyRound,
  MessageSquare,
  RefreshCw,
} from "lucide-react";
import { syncCustomerToCloud } from "@/services/shopCustomerSyncService";
import { ShopProduct } from "@/types/shop";
import { formatIDR } from "@/utils/format";
import { getVisitorSessionId } from "@/services/visitorAnalyticsService";
import { isCorporateBusinessEmail } from "@/utils/emailDomainUtils";
import { Modal } from "@/components/ui/Modal";

export interface PendingAuthAction {
  product?: ShopProduct;
  qty?: number;
  isInstantBuy?: boolean;
  actionType?: "VIEW_DETAIL" | "ADD_CART" | "INSTANT_BUY" | "OPEN_ORDERS" | "OPEN_RFQ";
}

interface CustomerAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  pendingProduct?: PendingAuthAction | null;
  onSuccess: (customer: any) => void;
}

type AuthMode = "REGISTER" | "SIGN_IN";
type AuthStep = "FORM" | "OTP";
type OtpChannel = "WHATSAPP" | "EMAIL";

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function CustomerAuthModal({
  isOpen,
  onClose,
  pendingProduct,
  onSuccess,
}: CustomerAuthModalProps) {
  const [authMode, setAuthMode] = useState<AuthMode>("REGISTER");
  const [step, setStep] = useState<AuthStep>("FORM");
  const [otpChannel, setOtpChannel] = useState<OtpChannel>("WHATSAPP");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Form Fields
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [consentTerms, setConsentTerms] = useState(true);
  const [consentProfiling, setConsentProfiling] = useState(true);
  const [pendingImgError, setPendingImgError] = useState(false);

  // OTP Challenge State
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [maskedTarget, setMaskedTarget] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [expiresInSeconds, setExpiresInSeconds] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [deliveryMode, setDeliveryMode] = useState<"LIVE_GATEWAY" | "SANDBOX_PREVIEW" | null>(null);
  const [sandboxPreviewCode, setSandboxPreviewCode] = useState<string | null>(null);

  useEffect(() => {
    setPendingImgError(false);
    if (isOpen) {
      setStep("FORM");
      setOtpCode("");
      setChallengeId(null);
      setSandboxPreviewCode(null);
      setDeliveryMode(null);
      setErrorMsg(null);
      setInfoMsg(null);
    }
  }, [pendingProduct?.product?.id, isOpen]);

  useEffect(() => {
    if (!isOpen || step !== "OTP") return;
    const timer = setInterval(() => {
      setExpiresInSeconds((prev) => (prev > 0 ? prev - 1 : 0));
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [isOpen, step]);

  const isViewDetailAction = pendingProduct?.actionType === "VIEW_DETAIL";
  const isOpenOrdersAction = pendingProduct?.actionType === "OPEN_ORDERS";
  const isOpenRfqAction = pendingProduct?.actionType === "OPEN_RFQ";
  const hasPendingProduct = Boolean(pendingProduct?.product);
  const { isCorporate: isCorporateEmail } = isCorporateBusinessEmail(email);

  const resetOtpChallengeState = () => {
    setStep("FORM");
    setChallengeId(null);
    setOtpCode("");
    setMaskedTarget("");
    setExpiresInSeconds(0);
    setResendCooldown(0);
    setDeliveryMode(null);
    setSandboxPreviewCode(null);
  };

  const buildCartPayload = () =>
    pendingProduct?.product &&
    pendingProduct.actionType !== "VIEW_DETAIL" &&
    pendingProduct.actionType !== "OPEN_ORDERS" &&
    pendingProduct.actionType !== "OPEN_RFQ"
      ? [
          {
            product: pendingProduct.product,
            qty: pendingProduct.qty || 1,
          },
        ]
      : [];

  const handleRequestOtp = async (isResend = false) => {
    setErrorMsg(null);
    if (!isResend) {
      setInfoMsg(null);
    }

    const cleanName = fullName.trim();
    const cleanPhone = phone.trim();
    const cleanEmail = email.trim();
    const cleanCompany = company.trim();

    if (authMode === "REGISTER") {
      if (!cleanName || cleanName.length < 2) {
        setErrorMsg("Nama lengkap pemesan / PIC wajib diisi.");
        return;
      }
      if (!cleanPhone) {
        setErrorMsg("Nomor WhatsApp aktif wajib diisi.");
        return;
      }
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setErrorMsg("Email bisnis yang valid wajib diisi (contoh: nama@perusahaan.com).");
        return;
      }
      if (!cleanCompany || cleanCompany.length < 2) {
        setErrorMsg("Nama perusahaan / instansi / proyek wajib diisi.");
        return;
      }
      if (!consentTerms) {
        setErrorMsg("Harap setujui Ketentuan Layanan & Kebijakan Privasi (UU PDP).");
        return;
      }
    } else {
      if (otpChannel === "WHATSAPP" && !cleanPhone) {
        setErrorMsg("Masukkan nomor WhatsApp yang sudah terdaftar.");
        return;
      }
      if (
        otpChannel === "EMAIL" &&
        (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail))
      ) {
        setErrorMsg("Masukkan alamat email yang valid dan sudah terdaftar.");
        return;
      }
    }

    setLoading(true);
    try {
      const endpoint =
        authMode === "REGISTER"
          ? "/api/shop/auth/register/request-otp"
          : "/api/shop/auth/login/request-otp";

      const payload =
        authMode === "REGISTER"
          ? {
              customer_name: cleanName,
              phone: cleanPhone,
              email: cleanEmail,
              company: cleanCompany,
              channel: otpChannel,
              consents: {
                terms: consentTerms,
                marketing: true,
                profiling: consentProfiling,
              },
              avatar_url: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(
                cleanName,
              )}&backgroundColor=1c1917,b02524,2563eb`,
            }
          : {
              channel: otpChannel,
              identifier: otpChannel === "EMAIL" ? cleanEmail : cleanPhone,
            };

      const res = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        if (authMode === "REGISTER" && json?.code === "ACCOUNT_ALREADY_EXISTS") {
          if (json?.suggestedChannel === "EMAIL" || json?.suggestedChannel === "WHATSAPP") {
            setOtpChannel(json.suggestedChannel);
          }
          setAuthMode("SIGN_IN");
          resetOtpChallengeState();
          setErrorMsg(
            json.error ||
              "Akun sudah terdaftar. Dialihkan ke tab Masuk untuk verifikasi OTP.",
          );
          return;
        }

        if (
          authMode === "SIGN_IN" &&
          (json?.code === "LEGACY_REQUIRES_REREGISTER" || json?.code === "ACCOUNT_NOT_FOUND")
        ) {
          setAuthMode("REGISTER");
          resetOtpChallengeState();
          setErrorMsg(
            json.error ||
              "Akun belum terdaftar atau akun lama perlu verifikasi ulang. Lengkapi formulir pendaftaran di bawah.",
          );
          return;
        }

        throw new Error(json?.error || "Gagal mengirim kode OTP.");
      }

      const data = json.data;
      setChallengeId(data.challenge_id);
      setMaskedTarget(data.masked_target || "");
      setExpiresInSeconds(Number(data.expires_in_seconds) || 300);
      setResendCooldown(Number(data.resend_cooldown_seconds) || 60);
      setDeliveryMode(data.delivery_mode || null);
      setSandboxPreviewCode(data.sandbox_preview_code || null);
      setOtpCode("");
      setStep("OTP");
      setInfoMsg(
        isResend
          ? `Kode OTP baru telah dikirim ke ${data.masked_target}.`
          : `Masukkan 6 digit kode OTP yang dikirim ke ${data.masked_target}.`,
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Gagal mengirim kode OTP.");
    } finally {
      setLoading(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleRequestOtp(false);
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanOtp = otpCode.replace(/\D/g, "").slice(0, 6);
    if (!challengeId || cleanOtp.length !== 6) {
      setErrorMsg("Masukkan 6 digit angka kode OTP dengan lengkap.");
      return;
    }

    setLoading(true);
    try {
      const endpoint =
        authMode === "REGISTER"
          ? "/api/shop/auth/register/verify-otp"
          : "/api/shop/auth/login/verify-otp";

      const res = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          challenge_id: challengeId,
          otp_code: cleanOtp,
          session_id: getVisitorSessionId(),
          cart_items: buildCartPayload(),
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        if (json?.code === "ACCOUNT_ALREADY_EXISTS") {
          setAuthMode("SIGN_IN");
          resetOtpChallengeState();
        }
        throw new Error(json?.error || "Verifikasi kode OTP gagal.");
      }

      localStorage.setItem("shop_customer_session_v1", JSON.stringify(json.data));
      window.dispatchEvent(new Event("shop_customer_auth_changed"));
      syncCustomerToCloud(json.data).catch(() => {});
      onSuccess(json.data);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Kode OTP tidak valid.");
    } finally {
      setLoading(false);
    }
  };

  const productPrice =
    pendingProduct?.product
      ? (pendingProduct.product.promo_price > 0
          ? pendingProduct.product.promo_price
          : pendingProduct.product.unit_price) * (pendingProduct.qty || 1)
      : 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      uiTheme="erp"
      hideCloseButton
      className="max-w-lg rounded-2xl overflow-hidden text-stone-900"
      contentClassName="p-0"
    >
      {/* Header Ribbon */}
      <div className="h-1.5 bg-gradient-to-r from-[#b02524] via-rose-600 to-amber-500" />

      <div className="p-5 sm:p-6 space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-stone-900 tracking-tight">
              {step === "OTP"
                ? "Verifikasi Kode OTP (6 Digit)"
                : isOpenRfqAction
                ? "Masuk Akun untuk Mengajukan RFQ Proyek"
                : isOpenOrdersAction
                ? "Masuk Akun untuk Melihat Pesanan Saya"
                : isViewDetailAction
                ? "Masuk Akun untuk Melihat Detail"
                : hasPendingProduct
                ? "Verifikasi Kontak & Identitas Pemesan"
                : "Akun Pelanggan Toko Pabrik"}
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">
              {step === "OTP"
                ? `Demi keamanan akun, konfirmasikan kode OTP yang dikirim ke ${otpChannel === "WHATSAPP" ? "WhatsApp" : "Email"} Anda.`
                : isOpenRfqAction
                ? "Daftar atau masuk dengan verifikasi OTP WhatsApp/Email untuk mengajukan permintaan penawaran proyek (RFQ)."
                : isOpenOrdersAction
                ? "Masuk dengan OTP WhatsApp/Email untuk melihat riwayat pesanan terverifikasi dan mencetak invoice."
                : isViewDetailAction
                ? "Daftar atau masuk via OTP untuk membuka spesifikasi teknis dan penawaran pabrik."
                : hasPendingProduct
                ? "Verifikasi sekali dengan OTP WhatsApp/Email untuk harga pabrik resmi, PPN, dan pelacakan pengiriman."
                : "Daftar akun baru atau masuk kembali secara aman menggunakan kode OTP WhatsApp / Email."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal autentikasi"
            className="text-stone-400 hover:text-stone-700 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Pending Product Context (If Any) */}
        {pendingProduct?.product && (
          <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {pendingProduct.product.image_url && !pendingImgError ? (
                <img
                  src={pendingProduct.product.image_url}
                  alt={pendingProduct.product.name}
                  onError={() => setPendingImgError(true)}
                  className="w-10 h-10 rounded-lg object-cover border border-stone-200 shrink-0 bg-white"
                />
              ) : (
                <div
                  className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                    pendingProduct.product.category === "Paket Bundling Proyek" ||
                    pendingProduct.product.item_code?.startsWith("BND-")
                      ? "bg-red-50 border-red-200/80 text-[#b02524]"
                      : "bg-stone-100 border-stone-200 text-stone-500"
                  }`}
                >
                  <Package className="w-4 h-4" strokeWidth={1.75} />
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-bold text-stone-900 truncate">
                  {pendingProduct.product.name}
                </p>
                <p className="text-[10px] text-stone-500">
                  {isViewDetailAction
                    ? `Kategori: ${pendingProduct.product.category}`
                    : `${pendingProduct.qty || 1} ${pendingProduct.product.uom}`}
                </p>
              </div>
            </div>
            <span className="text-xs font-black text-stone-900 font-mono whitespace-nowrap shrink-0">
              {isViewDetailAction
                ? formatIDR(
                    pendingProduct.product.promo_price > 0
                      ? pendingProduct.product.promo_price
                      : pendingProduct.product.unit_price,
                  ) + `/${pendingProduct.product.uom}`
                : formatIDR(productPrice)}
            </span>
          </div>
        )}

        {/* Register vs Sign-In Toggle */}
        <div className="grid grid-cols-2 p-1 bg-stone-100 rounded-xl text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setAuthMode("REGISTER");
              resetOtpChallengeState();
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`min-h-[40px] py-2 rounded-lg transition-all cursor-pointer ${
              authMode === "REGISTER"
                ? "bg-white text-stone-900 shadow-2xs"
                : "text-stone-500 hover:text-stone-800"
            }`}
          >
            Daftar Akun Baru
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthMode("SIGN_IN");
              resetOtpChallengeState();
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`min-h-[40px] py-2 rounded-lg transition-all cursor-pointer ${
              authMode === "SIGN_IN"
                ? "bg-white text-stone-900 shadow-2xs"
                : "text-stone-500 hover:text-stone-800"
            }`}
          >
            Masuk (Sudah Terdaftar)
          </button>
        </div>

        {/* Info / Error Banners */}
        {infoMsg && (
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-medium">
            {infoMsg}
          </div>
        )}
        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-700 font-medium">
            {errorMsg}
          </div>
        )}

        {step === "FORM" ? (
          <form onSubmit={handleFormSubmit} className="space-y-3">
            {authMode === "REGISTER" ? (
              <>
                <div>
                  <label className="text-[11px] font-semibold text-stone-700 block mb-1">
                    Nama Lengkap / PIC Proyek <span className="text-[#b02524]">*</span>
                  </label>
                  <div className="relative">
                    <User className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-3" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Nama Anda atau PIC Purchasing"
                      className="w-full pl-8.5 pr-3 py-2.5 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-900 focus:bg-white focus:border-stone-900 focus:outline-hidden font-medium placeholder:text-stone-400"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-stone-700 block mb-1">
                    Nomor WhatsApp Aktif <span className="text-[#b02524]">*</span>
                  </label>
                  <div className="relative">
                    <Phone className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-3" />
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="08xxxxxxxxxx atau +628xxxxxxxxxx"
                      className="w-full pl-8.5 pr-3 py-2.5 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-900 focus:bg-white focus:border-stone-900 focus:outline-hidden font-medium font-mono placeholder:text-stone-400"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-semibold text-stone-700">
                        Email Bisnis <span className="text-[#b02524]">*</span>
                      </label>
                      {isCorporateEmail && (
                        <span className="inline-flex items-center gap-1 text-[9.5px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                          <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" /> B2B
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-3" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="nama@perusahaan.com"
                        className="w-full pl-8 pr-2.5 py-2.5 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-900 focus:bg-white focus:border-stone-900 focus:outline-hidden font-medium placeholder:text-stone-400"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-stone-700 block mb-1">
                      Nama Perusahaan / Instansi <span className="text-[#b02524]">*</span>
                    </label>
                    <div className="relative">
                      <Building2 className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-3" />
                      <input
                        type="text"
                        required
                        value={company}
                        onChange={(e) => setCompany(e.target.value)}
                        placeholder="PT / CV / Dinas / Proyek"
                        className="w-full pl-8 pr-2.5 py-2.5 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-900 focus:bg-white focus:border-stone-900 focus:outline-hidden font-medium placeholder:text-stone-400"
                      />
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="text-[11px] font-semibold text-stone-700 block mb-1.5">
                    Pilih Saluran Verifikasi Masuk
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setOtpChannel("WHATSAPP");
                        setErrorMsg(null);
                      }}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        otpChannel === "WHATSAPP"
                          ? "bg-stone-900 text-white border-stone-900"
                          : "bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100"
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>WhatsApp</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpChannel("EMAIL");
                        setErrorMsg(null);
                      }}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        otpChannel === "EMAIL"
                          ? "bg-stone-900 text-white border-stone-900"
                          : "bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100"
                      }`}
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>Email</span>
                    </button>
                  </div>
                </div>

                {otpChannel === "WHATSAPP" ? (
                  <div>
                    <label className="text-[11px] font-semibold text-stone-700 block mb-1">
                      Nomor WhatsApp Terdaftar <span className="text-[#b02524]">*</span>
                    </label>
                    <div className="relative">
                      <Phone className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-3" />
                      <input
                        type="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="08xxxxxxxxxx"
                        className="w-full pl-8.5 pr-3 py-2.5 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-900 focus:bg-white focus:border-stone-900 focus:outline-hidden font-medium font-mono placeholder:text-stone-400"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="text-[11px] font-semibold text-stone-700 block mb-1">
                      Email Terdaftar <span className="text-[#b02524]">*</span>
                    </label>
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-3" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="nama@perusahaan.com"
                        className="w-full pl-8.5 pr-3 py-2.5 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-900 focus:bg-white focus:border-stone-900 focus:outline-hidden font-medium placeholder:text-stone-400"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Channel Selector during Registration */}
            {authMode === "REGISTER" && (
              <div className="pt-1">
                <label className="text-[11px] font-semibold text-stone-700 block mb-1.5">
                  Kirim Kode OTP Verifikasi Melalui
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setOtpChannel("WHATSAPP")}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      otpChannel === "WHATSAPP"
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100"
                    }`}
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>OTP WhatsApp</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOtpChannel("EMAIL")}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      otpChannel === "EMAIL"
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100"
                    }`}
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>OTP Email</span>
                  </button>
                </div>
              </div>
            )}

            {/* PDP Consent Checkboxes (shown on Register; Sign-In implies previously granted account consent) */}
            {authMode === "REGISTER" && (
              <div className="pt-1.5 space-y-2 border-t border-stone-100 mt-2">
                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={consentTerms}
                    onChange={(e) => setConsentTerms(e.target.checked)}
                    className="mt-0.5 w-3.5 h-3.5 rounded text-[#b02524] border-stone-300 focus:ring-0 cursor-pointer"
                  />
                  <span className="text-[10.5px] text-stone-600 leading-tight">
                    Saya menyetujui Ketentuan Layanan & Kebijakan Privasi (UU PDP No. 27/2022).{" "}
                    <span className="text-red-500">*</span>
                  </span>
                </label>

                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={consentProfiling}
                    onChange={(e) => setConsentProfiling(e.target.checked)}
                    className="mt-0.5 w-3.5 h-3.5 rounded text-[#b02524] border-stone-300 focus:ring-0 cursor-pointer"
                  />
                  <span className="text-[10.5px] text-stone-500 leading-tight">
                    Dapatkan penawaran harga khusus proyek, kalkulasi estimasi kebutuhan material,
                    dan rekomendasi teknis produk berstandar SNI.
                  </span>
                </label>
              </div>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full mt-3 min-h-[44px] py-2.5 px-4 rounded-xl bg-[#b02524] hover:bg-[#961f1e] active:bg-[#7e1a19] text-white font-bold text-xs shadow-xs flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Mengirim Kode OTP...</span>
                </>
              ) : (
                <>
                  <span>
                    {authMode === "REGISTER"
                      ? `Kirim OTP & Daftar via ${otpChannel === "WHATSAPP" ? "WhatsApp" : "Email"}`
                      : `Kirim Kode OTP ke ${otpChannel === "WHATSAPP" ? "WhatsApp" : "Email"}`}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3.5">
            {/* Sandbox Preview Banner when external WhatsApp/Email Secrets are not configured yet */}
            {deliveryMode === "SANDBOX_PREVIEW" && sandboxPreviewCode && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold">
                    Mode Preview OTP (Gateway {otpChannel} Eksternal Belum Dikonfigurasi)
                  </span>
                  <button
                    type="button"
                    onClick={() => setOtpCode(sandboxPreviewCode)}
                    className="text-[10.5px] font-bold px-2.5 py-1 rounded-md bg-amber-200/80 hover:bg-amber-300 text-amber-950 transition-colors cursor-pointer"
                  >
                    Isi Otomatis
                  </button>
                </div>
                <p className="text-[11px]">
                  Gunakan kode verifikasi sementara berikut:{" "}
                  <span className="font-mono font-black text-sm tracking-widest px-1.5 py-0.5 rounded bg-white border border-amber-300">
                    {sandboxPreviewCode}
                  </span>
                </p>
              </div>
            )}

            <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <KeyRound className="w-4 h-4 text-[#b02524] shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-stone-700 truncate">
                    Dikirim ke {otpChannel === "WHATSAPP" ? "WhatsApp" : "Email"}:{" "}
                    <span className="font-mono font-bold text-stone-900">{maskedTarget}</span>
                  </p>
                  <p className="text-[10px] text-stone-500">
                    {expiresInSeconds > 0
                      ? `Berlaku selama ${formatCountdown(expiresInSeconds)}`
                      : "Kode OTP sudah kedaluwarsa, silakan kirim ulang."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  resetOtpChallengeState();
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className="text-[11px] font-semibold text-stone-600 hover:text-stone-900 px-2 py-1.5 rounded-lg hover:bg-stone-200/60 flex items-center gap-1 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Ubah</span>
              </button>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-stone-700 block mb-1.5">
                Masukkan 6 Digit Kode OTP <span className="text-[#b02524]">*</span>
              </label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="• • • • • •"
                className="w-full py-3 px-4 bg-stone-50 border border-stone-300 rounded-xl text-center text-xl font-black font-mono tracking-[0.45em] text-stone-900 focus:bg-white focus:border-stone-900 focus:outline-hidden placeholder:tracking-[0.35em] placeholder:text-stone-300"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={loading || resendCooldown > 0}
                onClick={() => handleRequestOtp(true)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg text-[11px] font-semibold text-stone-600 hover:text-stone-900 hover:bg-stone-100 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>
                  {resendCooldown > 0
                    ? `Kirim Ulang (${resendCooldown}d)`
                    : "Kirim Ulang Kode OTP"}
                </span>
              </button>
            </div>

            <button
              type="submit"
              disabled={loading || otpCode.length !== 6 || expiresInSeconds === 0}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#b02524] hover:bg-[#961f1e] active:bg-[#7e1a19] text-white font-bold text-xs shadow-xs flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Memverifikasi OTP...</span>
                </>
              ) : (
                <>
                  <span>
                    {authMode === "REGISTER"
                      ? "Verifikasi OTP & Aktifkan Akun"
                      : "Verifikasi OTP & Masuk"}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </form>
        )}

        {/* Privacy Note */}
        <div className="pt-2 text-center">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-stone-400">
            <ShieldCheck className="w-3.5 h-3.5 text-stone-400" />
            <span>Terverifikasi OTP · Data dilindungi UU PDP No. 27/2022</span>
          </span>
        </div>
      </div>
    </Modal>
  );
}
