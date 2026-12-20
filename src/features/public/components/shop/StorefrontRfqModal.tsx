import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  Mail,
  Package,
  Phone,
  Send,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Modal } from "@/shared/ui/Modal";
import { Textarea } from "@/shared/ui/Textarea";
import { useToast } from "@/shared/contexts/ToastContext";
import { ShopProduct } from "@/types/shop";
import { apiFetch } from "@/utils/api";

interface StorefrontRfqModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProduct: ShopProduct | null;
  initialPrefill?: { qty?: string; notes?: string } | null;
  customer: {
    customer_name?: string;
    company?: string;
    phone?: string;
    email?: string;
  } | null;
}

export const StorefrontRfqModal: React.FC<StorefrontRfqModalProps> = ({
  isOpen,
  onClose,
  selectedProduct,
  initialPrefill,
  customer,
}) => {
  const { showToast } = useToast();
  const [contactImgError, setContactImgError] = useState(false);
  const [rfqSubmitting, setRfqSubmitting] = useState(false);
  const [rfqResult, setRfqResult] = useState<{
    quotation_number: string;
    item_name: string;
    qty: number | string;
    uom: string;
  } | null>(null);
  const [rfqForm, setRfqForm] = useState({
    customer_name: "",
    company: "",
    phone: "",
    email: "",
    project_location: "",
    qty: "200",
    notes: "",
  });

  useEffect(() => {
    setContactImgError(false);
  }, [selectedProduct]);

  useEffect(() => {
    if (!isOpen) return;
    setRfqResult(null);
    setRfqForm((prev) => ({
      ...prev,
      customer_name: customer?.customer_name || prev.customer_name,
      company: customer?.company || prev.company,
      phone: customer?.phone || prev.phone,
      email: customer?.email || prev.email,
      qty: initialPrefill?.qty || prev.qty,
      notes: initialPrefill?.notes ?? prev.notes,
    }));
  }, [isOpen, customer, initialPrefill]);

  const handleClose = () => {
    setRfqResult(null);
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      maxWidth="2xl"
      title="Ajukan Penawaran Proyek (RFQ) & Kontak Sales"
    >
      <div className="space-y-5 text-stone-800">
        {selectedProduct && (
          <div className="flex items-center gap-3 p-3 bg-stone-50 border border-stone-200/80 rounded-2xl">
            {selectedProduct.image_url && !contactImgError ? (
              <img
                src={selectedProduct.image_url}
                alt={selectedProduct.name}
                width={48}
                height={48}
                loading="lazy"
                decoding="async"
                onError={() => setContactImgError(true)}
                className="w-12 h-12 rounded-xl object-cover border border-stone-200 shrink-0"
              />
            ) : (
              <div
                className={`w-12 h-12 rounded-xl border flex items-center justify-center shrink-0 ${
                  selectedProduct.category === "Paket Bundling Proyek" ||
                  selectedProduct.item_code?.startsWith("BND-")
                    ? "bg-red-50 border-red-200/80 text-[#b02524]"
                    : "bg-stone-100 border-stone-200 text-stone-500"
                }`}
              >
                <Package className="w-5 h-5" strokeWidth={1.75} />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-mono text-stone-400 font-bold">
                {selectedProduct.item_code}
              </div>
              <div className="text-xs font-bold text-stone-900 truncate">
                {selectedProduct.name}
              </div>
              <div className="text-[11px] text-amber-800 font-semibold mt-0.5">
                Made to Order / Penawaran Proyek ({selectedProduct.uom})
              </div>
            </div>
          </div>
        )}

        {rfqResult ? (
          <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-center space-y-3">
            <div className="w-11 h-11 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 bg-white px-2.5 py-0.5 rounded-full border border-emerald-200">
                Tersinkronisasi ke Sales ERP
              </span>
              <h4 className="text-base font-black text-stone-900 mt-1.5">
                Draf Quotation Resmi Terbit:{" "}
                <span className="font-mono text-[#b02524]">
                  {rfqResult.quotation_number}
                </span>
              </h4>
              <p className="text-xs text-stone-600 mt-1">
                Permintaan penawaran untuk{" "}
                <strong>
                  {rfqResult.item_name} ({rfqResult.qty} {rfqResult.uom})
                </strong>{" "}
                telah masuk ke daftar Quotations Sales ERP kami.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <a
                href={`https://wa.me/6281111113993?text=${encodeURIComponent(
                  `Halo Sales Paving Joss, saya sudah mengajukan RFQ di Toko Pabrik dengan Nomor Quotation: ${rfqResult.quotation_number} (${rfqResult.item_name} - ${rfqResult.qty} ${rfqResult.uom}).`,
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Konfirmasi via WhatsApp</span>
              </a>
              <button
                type="button"
                onClick={() => setRfqResult(null)}
                className="px-4 py-2 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-bold cursor-pointer"
              >
                Buat RFQ Lain
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const cName =
                rfqForm.customer_name.trim() || customer?.customer_name || "";
              const cPhone = rfqForm.phone.trim() || customer?.phone || "";
              const cEmail = rfqForm.email.trim() || customer?.email || "";
              if (!cName || (!cPhone && !cEmail)) {
                showToast(
                  "Mohon isi Nama serta Nomor WhatsApp atau Email Anda.",
                  "error",
                );
                return;
              }
              setRfqSubmitting(true);
              try {
                const res = await apiFetch("/api/public/rfq", {
                  method: "POST",
                  body: JSON.stringify({
                    customer_name: cName,
                    company: rfqForm.company.trim() || customer?.company || cName,
                    phone: cPhone,
                    email: cEmail,
                    project_location:
                      rfqForm.project_location.trim() || "Jawa Timur",
                    item_id: selectedProduct?.id || null,
                    item_name: selectedProduct?.name || "Paket Material Proyek",
                    item_code: selectedProduct?.item_code || null,
                    uom: selectedProduct?.uom || "M2",
                    unit_price: selectedProduct?.unit_price || 0,
                    qty: Number(rfqForm.qty) || 100,
                    notes: rfqForm.notes,
                    source_module: "SHOP_STOREFRONT",
                  }),
                });
                if (res.ok && res.data) {
                  setRfqResult(res.data.data || res.data);
                  showToast(
                    "Permintaan Penawaran (RFQ) tercatat di Sales ERP!",
                    "success",
                  );
                } else {
                  showToast(
                    res.error || "Gagal mengirim permintaan penawaran",
                    "error",
                  );
                }
              } catch {
                showToast("Kesalahan jaringan saat mengirim RFQ", "error");
              } finally {
                setRfqSubmitting(false);
              }
            }}
            className="p-4 rounded-2xl bg-stone-50 border border-stone-200/90 space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-stone-900 uppercase tracking-wider flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[#b02524]" />
                <span>Formulir RFQ Cepat (Otomatis Masuk Sales ERP)</span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Input
                type="text"
                required
                placeholder="Nama Lengkap / PIC *"
                value={rfqForm.customer_name || customer?.customer_name || ""}
                onChange={(e) =>
                  setRfqForm({ ...rfqForm, customer_name: e.target.value })
                }
              />
              <Input
                type="text"
                placeholder="Nama Perusahaan / Kontraktor"
                value={rfqForm.company || customer?.company || ""}
                onChange={(e) =>
                  setRfqForm({ ...rfqForm, company: e.target.value })
                }
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <Input
                type="tel"
                required
                placeholder="No. WhatsApp *"
                value={rfqForm.phone || customer?.phone || ""}
                onChange={(e) =>
                  setRfqForm({ ...rfqForm, phone: e.target.value })
                }
                className="font-mono tabular-nums"
              />
              <Input
                type="text"
                required
                placeholder="Lokasi Proyek (Kota) *"
                value={rfqForm.project_location}
                onChange={(e) =>
                  setRfqForm({ ...rfqForm, project_location: e.target.value })
                }
              />
              <Input
                type="number"
                min={1}
                required
                placeholder={`Volume (${selectedProduct?.uom || "M2"}) *`}
                value={rfqForm.qty}
                onChange={(e) =>
                  setRfqForm({ ...rfqForm, qty: e.target.value })
                }
                className="font-mono tabular-nums font-bold"
              />
            </div>

            <Textarea
              rows={2}
              placeholder="Catatan spesifikasi / mutu beton / jadwal pengiriman proyek..."
              value={rfqForm.notes}
              onChange={(e) =>
                setRfqForm({ ...rfqForm, notes: e.target.value })
              }
            />

            <Button
              type="submit"
              variant="primary"
              isLoading={rfqSubmitting}
              leftIcon={<Send className="w-3.5 h-3.5" />}
              className="w-full bg-[#b02524] hover:bg-[#961f1e] border-[#b02524]"
            >
              {rfqSubmitting
                ? "Membuat Quotation..."
                : "Terbitkan Permintaan Penawaran (RFQ)"}
            </Button>
          </form>
        )}

        <div className="space-y-2.5 pt-2 border-t border-stone-100">
          <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
            Atau Hubungi Langsung Tim Komersial
          </span>
          <div className="p-3.5 rounded-2xl border border-stone-200 bg-white hover:border-emerald-300 transition-colors flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-100 flex items-center justify-center shrink-0">
                <Phone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
                  Telepon / WhatsApp
                </span>
                <div className="text-sm font-bold text-stone-900 font-mono tracking-tight truncate">
                  0811-1111-3993
                </div>
              </div>
            </div>

            <a
              href={`https://wa.me/6281111113993?text=${encodeURIComponent(
                `Halo Sales Paving Joss, saya ingin meminta penawaran harga untuk produk: ${
                  selectedProduct?.name || "Material Made to Order"
                } (${selectedProduct?.item_code || "-"})`,
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0 transition-colors shadow-2xs inline-flex items-center gap-1.5"
            >
              <span>WhatsApp</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="p-3.5 rounded-2xl border border-stone-200 bg-white hover:border-blue-300 transition-colors flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 border border-blue-100 flex items-center justify-center shrink-0">
                <Mail className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
                  Email Resmi
                </span>
                <div className="text-sm font-bold text-stone-900 font-mono tracking-tight truncate">
                  pavingjoss@gmail.com
                </div>
              </div>
            </div>

            <a
              href={`mailto:pavingjoss@gmail.com?subject=${encodeURIComponent(
                `Permintaan Penawaran Harga - ${selectedProduct?.name || "Material Made to Order"}`,
              )}&body=${encodeURIComponent(
                `Halo Tim Sales Paving Joss,\n\nSaya ingin mengajukan permintaan penawaran harga untuk produk:\nNama Produk: ${
                  selectedProduct?.name || "-"
                }\nKode SKU: ${selectedProduct?.item_code || "-"}\n\nNama / Perusahaan: \nNo. Telp / WhatsApp: \nEstimasi Kebutuhan Volume: \n\nTerima kasih.`,
              )}`}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shrink-0 transition-colors shadow-2xs inline-flex items-center gap-1.5"
            >
              <span>Kirim Email</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </Modal>
  );
};
