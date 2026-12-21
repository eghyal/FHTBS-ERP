import React, { useEffect, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Loader2,
  Mail,
  Phone,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import { Modal } from "@/shared/ui/Modal";
import { syncCustomerToCloud } from "@/services/shopCustomerSyncService";

interface CustomerProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: any | null;
  onUpdated: (updatedCustomer: any) => void;
}

export function CustomerProfileModal({
  isOpen,
  onClose,
  customer,
  onUpdated,
}: CustomerProfileModalProps) {
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [company, setCompany] = useState("");
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !customer) return;
    setCustomerName(customer.customer_name || "");
    setPhone(customer.phone || "");
    setCompany(customer.company || "");
    setErrorMsg(null);
    setSuccessMsg(null);
  }, [isOpen, customer]);

  if (!customer) return null;

  const providerLabel =
    String(customer.auth_provider || "OTP").toUpperCase() === "GOOGLE"
      ? "Google"
      : customer.primary_auth_channel === "EMAIL"
      ? "OTP Email"
      : "OTP WhatsApp";

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!customerName.trim() || customerName.trim().length < 2) {
      setErrorMsg("Nama lengkap minimal 2 karakter.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/shop/customer-profile", {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          customer_name: customerName.trim(),
          phone: phone.trim(),
          company: company.trim(),
        }),
      });

      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Gagal memperbarui profil pelanggan.");
      }

      localStorage.setItem("shop_customer_session_v1", JSON.stringify(json.data));
      window.dispatchEvent(new Event("shop_customer_auth_changed"));
      syncCustomerToCloud(json.data).catch(() => {});
      onUpdated(json.data);
      setSuccessMsg("Profil pelanggan berhasil disimpan.");
      setTimeout(() => {
        onClose();
      }, 650);
    } catch (err: any) {
      setErrorMsg(err?.message || "Gagal menyimpan profil.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      uiTheme="erp"
      hideCloseButton
      className="max-w-md rounded-2xl overflow-hidden text-stone-900"
      contentClassName="p-0"
    >
      <div className="h-1.5 bg-gradient-to-r from-[#b02524] via-rose-600 to-amber-500" />
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-stone-900 tracking-tight">
              Profil Pelanggan Toko Pabrik
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">
              Lengkapi kontak WhatsApp dan nama perusahaan untuk percepat checkout &amp; RFQ proyek.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup profil pelanggan"
            className="text-stone-400 hover:text-stone-700 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Account identity summary */}
        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={
                customer.avatar_url ||
                `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(
                  customer.customer_name || "C",
                )}`
              }
              alt={customer.customer_name}
              className="w-10 h-10 rounded-xl object-cover border border-stone-200 shrink-0 bg-white"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-900 truncate">
                <Mail className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                <span className="truncate">{customer.email || "-"}</span>
              </div>
              <div className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-emerald-700 mt-0.5">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span>Terhubung via {providerLabel}</span>
              </div>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-700 font-medium">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-medium">
            {successMsg}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-3">
          <div>
            <label className="text-[11px] font-semibold text-stone-700 block mb-1">
              Nama Lengkap / PIC <span className="text-[#b02524]">*</span>
            </label>
            <div className="relative">
              <User className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-3" />
              <input
                type="text"
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Nama Anda atau PIC Purchasing"
                className="w-full pl-8.5 pr-3 py-2.5 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-900 focus:bg-white focus:border-stone-900 focus:outline-hidden font-medium"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-stone-700 block mb-1">
              Nomor WhatsApp Aktif
            </label>
            <div className="relative">
              <Phone className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-3" />
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="08xxxxxxxxxx (opsional, untuk update kirim)"
                className="w-full pl-8.5 pr-3 py-2.5 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-900 focus:bg-white focus:border-stone-900 focus:outline-hidden font-medium font-mono"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-stone-700 block mb-1">
              Nama Perusahaan / Proyek
            </label>
            <div className="relative">
              <Building2 className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-3" />
              <input
                type="text"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="PT / CV / Instansi / Proyek Pribadi"
                className="w-full pl-8.5 pr-3 py-2.5 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-900 focus:bg-white focus:border-stone-900 focus:outline-hidden font-medium"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            data-testid="save-customer-profile-btn"
            className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#b02524] hover:bg-[#961f1e] active:bg-[#7e1a19] text-white font-bold text-xs shadow-xs flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
          >
            {saving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Menyimpan Profil...</span>
              </>
            ) : (
              <span>Simpan Perubahan Profil</span>
            )}
          </button>
        </form>

        <div className="pt-1 text-center">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-stone-400">
            <ShieldCheck className="w-3.5 h-3.5 text-stone-400" />
            <span>Tersinkronisasi ke database Supabase &amp; Toko Pabrik</span>
          </span>
        </div>
      </div>
    </Modal>
  );
}
