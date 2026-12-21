import React, { memo } from "react";
import { useNavigate } from "react-router-dom";
import { Modal } from "@/shared/ui/Modal";
import { Button } from "@/shared/ui/Button";
import { useAuth } from "@/shared/contexts/AuthContext";
import { canViewDocFinancials } from "@/utils/rbacFinancials";
import { ConfidentialBadge } from "@/shared/components/ConfidentialBadge";
import { PdfPreviewWrapper } from "@/shared/components/PdfPreviewWrapper";
import { PrintTemplate } from "@/shared/erp/PrintTemplate";
import { Download, Stamp } from "lucide-react";
import { QrSigStampCard } from "@/shared/components/QrSigBadge";
import { SignatureIdentityBlock } from "@/shared/components/SignatureIdentityBlock";
import {
  resolveSignerIdentity,
  useUserDirectory,
} from "@/utils/signatureIdentity";
import { formatIDR, formatIDRWithDecimals } from "@/utils/format";
import {
  calculateFinancialBreakdown,
  TaxScheme,
} from "@/services/financialCalculationService";

interface PoDocumentModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedPoDetails: any;
  poDocRef: React.RefObject<HTMLDivElement | null>;
  isSubmitting: boolean;
  exportPoPdf: () => void;
  language: string;
  isPrintModeHidden?: boolean;
  maskFinancials?: boolean;
}

export const PoDocumentModal = memo(function PoDocumentModal({
  isOpen,
  onClose,
  selectedPoDetails,
  poDocRef,
  isSubmitting,
  exportPoPdf,
  language,
  isPrintModeHidden,
  maskFinancials,
}: PoDocumentModalProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const directory = useUserDirectory();
  const canViewPrices =
    maskFinancials !== undefined
      ? !maskFinancials
      : canViewDocFinancials(user, "PO");

  if (!selectedPoDetails) return null;

  const creatorIdentity = resolveSignerIdentity({
    rawSigner: selectedPoDetails.created_by,
    explicitName: selectedPoDetails.created_by_name,
    fallbackName: "Procurement Officer",
    fallbackTitle: "Purchasing Staff",
    directory,
    currentUser: user,
  });

  const isPoApproved =
    selectedPoDetails.auth_doc_name?.includes("Digitally") ||
    ["APPROVED", "ORDERED", "PARTIAL_RECEIVED", "RECEIVED"].includes(
      String(selectedPoDetails.status || "").toUpperCase(),
    );

  const approverIdentity = resolveSignerIdentity({
    rawSigner:
      selectedPoDetails.auth_doc_name || selectedPoDetails.approved_by,
    explicitName: selectedPoDetails.approved_by_name,
    fallbackName: "Procurement Manager",
    fallbackTitle: "Purchasing Manager",
    directory,
    currentUser: isPoApproved ? user : null,
  });

  const printContent = (
    <PdfPreviewWrapper>
      <PrintTemplate
        ref={poDocRef}
        documentTitleId="PURCHASE ORDER"
        documentTitleEn="PURCHASE ORDER"
        documentNameId="purchase order"
        documentNameEn="purchase order"
        date={
          selectedPoDetails.created_at
            ? new Date(selectedPoDetails.created_at).toLocaleDateString(
                "en-US",
                {
                  timeZone: "Asia/Jakarta",
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                },
              )
            : ""
        }
        referenceNumber={selectedPoDetails.po_number || selectedPoDetails.id}
        documentId={selectedPoDetails.po_number || selectedPoDetails.id}
        docType="PO"
        signerIdentifier={approverIdentity.username || creatorIdentity.username}
        isDraft={selectedPoDetails.status === "DRAFTED"}
      >
            {/* PO Details Header */}
            <div className="grid grid-cols-2 gap-6 mb-6">
              <div>
                <div className="text-xs text-stone-900 uppercase tracking-widest font-black mb-2">
                  Supplier Partner
                </div>
                <div className="text-xl font-black text-stone-900 uppercase">
                  {selectedPoDetails.supplier_name}
                </div>
                <div className="text-xs text-stone-600 mt-2 font-bold flex flex-col gap-0.5">
                  <div>Corporate Partner • Registered Supplier</div>
                  {selectedPoDetails.supplier_npwp && (
                    <div className="font-mono text-stone-700">
                      Tax ID: {selectedPoDetails.supplier_npwp}
                    </div>
                  )}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-stone-900 uppercase tracking-widest font-black mb-2">
                  Expected Delivery
                </div>
                <div className="text-lg font-black text-stone-900 font-mono">
                  {selectedPoDetails.expected_date || "TBD"}
                </div>
                {selectedPoDetails.urgency && selectedPoDetails.urgency !== "NORMAL" && (
                  <div className="text-xs font-extrabold text-rose-600 uppercase tracking-wider mt-1">
                    {selectedPoDetails.urgency} PRIORITY REQUEST
                  </div>
                )}
              </div>
            </div>

            {/* Subject / Reference Area */}
            <div className="mb-6 p-4 bg-white rounded-lg border border-stone-200">
              <div className="text-xs text-stone-900 uppercase tracking-widest font-black mb-1">
                Project & Purchase Requisition Reference
              </div>
              <div className="text-sm font-black text-stone-900 tracking-tight leading-tight uppercase flex items-center justify-between">
                <div>
                  <span className="text-stone-500 font-normal text-xs mr-2">Project System:</span>
                  {selectedPoDetails.project_ids || selectedPoDetails.project_name || "-"}
                </div>
                <div>
                  <span className="text-stone-500 font-normal text-xs mr-2">PR Ref:</span>
                  <span className="font-mono text-stone-900">{selectedPoDetails.pr_numbers || "-"}</span>
                </div>
              </div>
            </div>

            {/* Items Table */}
            <div className="flex-1 w-full">
              <div className="text-sm text-stone-900 uppercase tracking-widest font-black mb-3 ml-1">
                Purchase Order Specifications
              </div>
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-stone-300 bg-white">
                    <th className="py-3 px-3 font-extrabold text-stone-900 uppercase tracking-wider text-xs">
                      Item & Description
                    </th>
                    <th className="py-3 px-3 font-extrabold text-stone-900 text-center uppercase tracking-wider text-xs w-20">
                      Qty
                    </th>
                    <th className="py-3 px-3 font-extrabold text-stone-900 text-center uppercase tracking-wider text-xs w-20">
                      UOM
                    </th>
                    <th className="py-3 px-3 font-extrabold text-stone-900 text-right uppercase tracking-wider text-xs w-32">
                      Price / Unit
                    </th>
                    <th className="py-3 px-3 font-extrabold text-stone-900 text-right uppercase tracking-wider text-xs w-36">
                      Subtotal
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-150">
                  {selectedPoDetails.items &&
                    selectedPoDetails.items.map((item: any, idx: number) => {
                      const unitPrice =
                        item.unit_price > 0
                          ? item.unit_price
                          : item.db_unit_price || 0;
                      return (
                        <tr key={item.id || idx}>
                          <td className="py-4 px-3">
                            <div className="font-mono font-bold text-stone-900 text-xs">{item.item_code}</div>
                            <div className="text-sm font-black text-stone-900 uppercase tracking-tight mt-0.5">{item.item_name}</div>
                            {(item.dimension || item.spec) && (
                              <div className="text-[10px] text-stone-500 mt-0.5 font-medium">
                                {[item.dimension, item.spec]
                                  .filter(Boolean)
                                  .join(" • ")}
                              </div>
                            )}
                          </td>
                          <td className="py-4 px-3 text-center font-bold text-stone-900 text-sm tabular-nums">
                            {item.qty}
                          </td>
                          <td className="py-4 px-3 text-center text-stone-600 font-extrabold uppercase tracking-wider text-xs">
                            {item.uom}
                          </td>
                          <td className="py-4 px-3 text-right text-stone-800 font-mono font-bold text-sm">
                            {canViewPrices
                              ? formatIDR(unitPrice || 0)
                              : <ConfidentialBadge />}
                          </td>
                          <td className="py-4 px-3 text-right text-stone-900 font-mono font-black text-sm">
                            {canViewPrices
                              ? formatIDR(item.qty * unitPrice)
                              : <ConfidentialBadge />}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>

              {/* Summary Calculations */}
              {(() => {
                const itemsSubtotal = selectedPoDetails.items
                  ? selectedPoDetails.items.reduce(
                      (sum: number, item: any) =>
                        sum +
                        Number(item.qty) *
                          (Number(item.unit_price) ||
                            Number(item.db_unit_price) ||
                            0),
                      0,
                    )
                  : 0;

                const baseAmount = itemsSubtotal > 0 ? itemsSubtotal : Number(selectedPoDetails.dpp || selectedPoDetails.total_amount || 0);
                const taxScheme = (selectedPoDetails.tax_scheme || "DPP_NILAI_LAIN") as TaxScheme;
                const ppnRate = selectedPoDetails.ppn_rate !== undefined && selectedPoDetails.ppn_rate !== null ? Number(selectedPoDetails.ppn_rate) : 12;
                const pphRate = selectedPoDetails.pph_rate !== undefined && selectedPoDetails.pph_rate !== null ? Number(selectedPoDetails.pph_rate) : 0;
                const roundingFactor = Number(selectedPoDetails.rounding_factor || 0);

                const breakdown = calculateFinancialBreakdown({
                  grossAmount: baseAmount,
                  taxScheme,
                  taxRate: ppnRate,
                  pphRate,
                  roundingFactor,
                });

                return (
                  <div className="mt-4 flex justify-end">
                    <div className="w-[460px] space-y-2">
                      <div className="flex justify-between items-center text-xs uppercase tracking-wider px-3 font-bold gap-2">
                        <span className="text-stone-900 whitespace-nowrap">
                          Taxable Base (Net Total)
                        </span>
                        <span className="font-mono text-stone-950 font-bold whitespace-nowrap">
                          {canViewPrices
                            ? formatIDR(breakdown.dpp)
                            : <ConfidentialBadge />}
                        </span>
                      </div>

                      {breakdown.isDppNilaiLain && (
                        <div className="flex justify-between items-center text-xs uppercase tracking-wider px-3 font-medium text-stone-500 gap-2 bg-stone-50 py-1 rounded">
                          <span className="text-[10px] whitespace-nowrap">
                            Adjusted Tax Base (11/12):
                          </span>
                          <span className="font-mono font-bold text-stone-700 whitespace-nowrap">
                            {canViewPrices
                              ? formatIDRWithDecimals(breakdown.dppNilaiLain, 2)
                              : <ConfidentialBadge />}
                          </span>
                        </div>
                      )}

                      <div className="flex justify-between items-center text-xs uppercase tracking-wider px-3 font-bold gap-2">
                        <span className="text-stone-900 whitespace-nowrap">
                          VAT{" "}
                          <span className="font-semibold text-[10px] text-stone-500">
                            ({breakdown.isDppNilaiLain ? `12%` : `${breakdown.taxRate}%`})
                          </span>
                        </span>
                        <span className="font-mono text-stone-950 font-bold whitespace-nowrap">
                          {canViewPrices
                            ? `+ ${formatIDR(breakdown.ppnAmount)}`
                            : <ConfidentialBadge />}
                        </span>
                      </div>

                      {breakdown.roundingFactor !== 0 && (
                        <div className="flex justify-between items-center text-xs uppercase tracking-wider px-3 font-medium text-stone-500 gap-2">
                          <span className="whitespace-nowrap">Rounding Adjustment:</span>
                          <span className="font-mono whitespace-nowrap">
                            {canViewPrices
                              ? `${breakdown.roundingFactor > 0 ? "+" : ""}${formatIDR(breakdown.roundingFactor)}`
                              : <ConfidentialBadge />}
                          </span>
                        </div>
                      )}

                      <div className="flex justify-between items-center bg-white text-stone-900 p-3.5 rounded-xl border border-stone-200 mt-2 shadow-xs font-bold gap-3">
                        <span className="text-xs font-black uppercase tracking-wider text-stone-900 whitespace-nowrap">
                          GRAND TOTAL <span className="font-bold text-[10px] text-stone-500 font-normal">/ TOTAL PO</span>
                        </span>
                        <span className="text-base font-black tracking-tight font-mono text-stone-900 whitespace-nowrap">
                          {canViewPrices
                            ? formatIDR(breakdown.grandTotal)
                            : <ConfidentialBadge size="sm" />}
                        </span>
                      </div>

                      {breakdown.pphRate > 0 && (
                        <div className="mt-2 p-2.5 bg-stone-50 border border-stone-200 rounded-lg space-y-1 text-xs">
                          <div className="flex justify-between items-center text-stone-600">
                            <span className="text-[11px] font-semibold">
                              Withholding Tax ({breakdown.pphRate}%):
                            </span>
                            <span className="font-mono font-bold text-rose-600">
                              {canViewPrices ? `- ${formatIDR(breakdown.pphAmount)}` : <ConfidentialBadge />}
                            </span>
                          </div>
                          <div className="flex justify-between items-center pt-1 border-t border-stone-200 text-stone-900 font-black">
                            <span className="text-[11px] uppercase tracking-wider">
                              Net Payable to Supplier:
                            </span>
                            <span className="font-mono text-sm text-emerald-700">
                              {canViewPrices ? formatIDR(breakdown.netPayable) : <ConfidentialBadge />}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Signatures */}
            <div className="mt-4 pt-3 border-t border-stone-200 grid grid-cols-2 gap-8 text-center">
              <div className="flex flex-col items-center">
                <div className="text-[10px] font-black uppercase tracking-wider text-stone-900 mb-1.5">
                  Created By
                </div>
                <div className="min-h-12 flex items-center justify-center my-0.5">
                  <QrSigStampCard
                    docType="PO"
                    docId={selectedPoDetails.po_number || selectedPoDetails.id}
                    docRef={selectedPoDetails.po_number || selectedPoDetails.id}
                    slot="CREATED_BY"
                    signerIdentifier={creatorIdentity.username}
                    title="Validated System"
                    subtitle={new Date(
                      selectedPoDetails.created_at || Date.now(),
                    ).toLocaleDateString("en-US")}
                    compact
                  />
                </div>
                <SignatureIdentityBlock
                  name={creatorIdentity.name}
                  departmentLevel={creatorIdentity.title}
                  compact
                  className="w-56"
                />
              </div>
              <div className="flex flex-col items-center">
                <div className="text-[10px] font-black uppercase tracking-wider text-stone-900 mb-1.5">
                  Approved By
                </div>
                <div className="min-h-12 flex items-center justify-center my-0.5">
                  {isPoApproved ? (
                    <QrSigStampCard
                      docType="PO"
                      docId={selectedPoDetails.po_number || selectedPoDetails.id}
                      docRef={selectedPoDetails.po_number || selectedPoDetails.id}
                      slot="APPROVED_BY"
                      signerIdentifier={approverIdentity.username}
                      title="Validated Securely"
                      subtitle="Ed25519 QRSig"
                      compact
                    />
                  ) : (
                    <div className="border border-dashed border-stone-300 rounded-lg px-3 py-2 bg-stone-50 flex items-center justify-center">
                      <span className="text-[9.5px] font-bold text-stone-400 uppercase tracking-wider">
                        Awaiting PIN Authorization
                      </span>
                    </div>
                  )}
                </div>
                <SignatureIdentityBlock
                  name={approverIdentity.name}
                  departmentLevel={approverIdentity.title}
                  compact
                  className="w-56"
                />
              </div>
            </div>
          </PrintTemplate>
    </PdfPreviewWrapper>
  );

  if (isPrintModeHidden) {
    return (
      <div style={{ position: "absolute", top: -9999, left: -9999, opacity: 0, pointerEvents: "none" }}>
        {printContent}
      </div>
    );
  }

  const handleOpenInStampStudio = () => {
    const poRef = selectedPoDetails.po_number || selectedPoDetails.id || "PO";
    const params = new URLSearchParams();
    params.set("title", `Purchase Order ${poRef}`);
    params.set(
      "filename",
      `${String(poRef).replace(/[/\\]+/g, "_ ").replace(/[^a-zA-Z0-9._ -]/g, "_")}.pdf`,
    );
    params.set("intent", "STAMP");
    params.set("mode", isPoApproved ? "DIRECT" : "AUTHORIZED");
    params.set("returnUrl", "/procurement");
    onClose();
    navigate(`/stamp-it?${params.toString()}`);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Purchase Order: ${selectedPoDetails.po_number || selectedPoDetails.id}`}
      maxWidth="6xl"
      contentClassName="p-0 flex flex-col min-h-0 bg-stone-100 dark:bg-stone-950"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2.5">
          <div className="text-[11px] text-stone-500 hidden sm:block">
            {language === "ID"
              ? "Ekspor PDF lalu bubuhkan stempel/QRSig di Stamp it! Studio."
              : "Export PDF or continue signing & sealing inside Stamp it! Studio."}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2.5 ml-auto">
            <Button variant="secondary" size="sm" onClick={onClose}>
              {language === "ID" ? "Tutup" : "Close"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleOpenInStampStudio}
              leftIcon={<Stamp className="w-4 h-4 text-amber-700" />}
              className="border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100"
            >
              {language === "ID" ? "Buka Stamp it! Studio" : "Open Stamp it! Studio"}
            </Button>
            <Button
              variant="dark"
              size="sm"
              onClick={exportPoPdf}
              isLoading={isSubmitting}
              leftIcon={!isSubmitting ? <Download className="w-4 h-4" /> : undefined}
            >
              {isSubmitting ? "Generating..." : "Export PDF (A4)"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Stamp className="w-4 h-4 text-amber-700 shrink-0" />
          <span className="truncate">
            {language === "ID"
              ? "Mode Migrasi Stempel: Pemberian stempel perusahaan & QRSig terpusat di Stamp it! Studio."
              : "Unified Stamping Migration: Export clean PO PDF and apply wet seals or Ed25519 QRSig in Stamp it! Studio."}
          </span>
        </div>
        <button
          type="button"
          onClick={handleOpenInStampStudio}
          className="text-[11px] font-bold text-amber-900 underline underline-offset-2 hover:text-stone-950 cursor-pointer shrink-0"
        >
          {language === "ID" ? "Ke Stamp it! Studio →" : "Go to Stamp it! Studio →"}
        </button>
      </div>
      <div className="flex-1 min-h-0 w-full bg-stone-100/80 dark:bg-stone-950/80 p-3 sm:p-6 custom-scrollbar overflow-y-auto">
        {printContent}
      </div>
    </Modal>
  );
});
