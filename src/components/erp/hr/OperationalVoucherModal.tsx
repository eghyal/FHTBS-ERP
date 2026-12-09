import React, { memo, useRef, useState } from "react";
import {
  Paperclip,
  ExternalLink,
  Printer,
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileText,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { cn, formatIDR } from "@/utils/format";
import { getSourceLabel } from "@/utils/periodHelpers";
import { generatePDF } from "@/services/pdfExportService";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { useAuth } from "@/contexts/AuthContext";
import { SegmentedTabs } from "@/components/ui/Tabs";
import { PrintTemplate } from "@/components/erp/PrintTemplate";
import { SignatureIdentityBlock } from "@/components/shared/SignatureIdentityBlock";
import { QrSigStampCard } from "@/components/shared/QrSigBadge";
import { useUserDirectory, resolveSignerIdentity } from "@/utils/signatureIdentity";

export const OPERATIONAL_COA_LIST = [
  { key: "UTILITIES", code: "6104", shortLabel: "Utilities", label: "6104 · Utilities (Power, Water & Internet)" },
  { key: "UNEXPECTED", code: "6105", shortLabel: "Unexpected", label: "6105 · Unexpected & Emergency Expenses" },
  { key: "TRANSPORTATION", code: "6103", shortLabel: "Logistics", label: "6103 · Fuel, Tolls, Parking & Logistics" },
  { key: "CONSUMABLE", code: "6102", shortLabel: "General Ops", label: "6102 · General Ops, Consumables & HSE" },
  { key: "MAINTENANCE", code: "6106", shortLabel: "Maintenance", label: "6106 · Non-PO Facility & Machinery Service" },
  { key: "RND", code: "6107", shortLabel: "R&D / Lab", label: "6107 · Non-PO R&D & Lab Testing" },
] as const;

export interface RecurringOpexTemplate {
  id: string;
  label: string;
  category: string;
  coaCode: string;
  vendorName: string;
  paymentSource: "BANK_1101" | "PETTY_CASH_1109" | "ACCRUAL_2107";
  buildTitle: (monthLabel: string) => string;
}

export const RECURRING_OPEX_TEMPLATES: RecurringOpexTemplate[] = [
  {
    id: "pln",
    label: "PLN Electricity",
    category: "UTILITIES",
    coaCode: "6104",
    vendorName: "PT PLN (Persero)",
    paymentSource: "BANK_1101",
    buildTitle: (m) => `Plant & Office Electricity Bill — ${m}`,
  },
  {
    id: "pdam",
    label: "PDAM Water",
    category: "UTILITIES",
    coaCode: "6104",
    vendorName: "PDAM Banyuwangi",
    paymentSource: "BANK_1101",
    buildTitle: (m) => `Factory & Office Water Utility — ${m}`,
  },
  {
    id: "internet",
    label: "Internet / Telkom",
    category: "UTILITIES",
    coaCode: "6104",
    vendorName: "PT Telkom Indonesia (IndiHome / Astinet)",
    paymentSource: "BANK_1101",
    buildTitle: (m) => `Office Internet & Communication Subscription — ${m}`,
  },
  {
    id: "fuel",
    label: "Fuel & Tolls",
    category: "TRANSPORTATION",
    coaCode: "6103",
    vendorName: "Pertamina / Jasa Marga",
    paymentSource: "PETTY_CASH_1109",
    buildTitle: (m) => `Operational Fleet Fuel, Tolls & Parking — ${m}`,
  },
  {
    id: "hse",
    label: "Office & HSE",
    category: "CONSUMABLE",
    coaCode: "6102",
    vendorName: "",
    paymentSource: "PETTY_CASH_1109",
    buildTitle: (m) => `General Office Consumables & HSE Supplies — ${m}`,
  },
];

export function resolveCategoryMeta(cat?: string, coaCode?: string) {
  const upperCat = String(cat || "").toUpperCase();
  const matchedByCat = OPERATIONAL_COA_LIST.find((c) => c.key === upperCat);
  if (matchedByCat) return matchedByCat;
  const matchedByCoa = OPERATIONAL_COA_LIST.find((c) => c.code === coaCode);
  return matchedByCoa || OPERATIONAL_COA_LIST[3];
}

export interface VoucherReadiness {
  isReady: boolean;
  missingVendor: boolean;
  missingReceipt: boolean;
  missingLabels: string[];
}

export function getVoucherReadiness(v: any): VoucherReadiness {
  const missingVendor = !String(v?.vendor_name || "").trim();
  const missingReceipt = !String(v?.attachment_url || "").trim();
  const missingLabels: string[] = [];
  if (missingVendor) missingLabels.push("Vendor / Payee");
  if (missingReceipt) missingLabels.push("Supporting Receipt");
  return {
    isReady: !missingVendor && !missingReceipt,
    missingVendor,
    missingReceipt,
    missingLabels,
  };
}

export function getStatusBadgeMeta(status?: string): {
  label: string;
  variant: "warning" | "danger" | "info" | "purple" | "success" | "default";
} {
  const st = String(status || "DRAFTED").toUpperCase();
  const map: Record<
    string,
    { label: string; variant: "warning" | "danger" | "info" | "purple" | "success" | "default" }
  > = {
    DRAFTED: { label: "Drafted", variant: "warning" },
    REVISION: { label: "Revision", variant: "danger" },
    PENDING_FINANCE: { label: "Pending Finance", variant: "info" },
    ACCRUED: { label: "Accrued 2107", variant: "purple" },
    APPROVED_PAID: { label: "Paid", variant: "success" },
    REJECTED: { label: "Rejected", variant: "danger" },
    VOIDED: { label: "Voided", variant: "default" },
  };
  return map[st] || { label: st, variant: "default" };
}

function getSourceAccountCode(paymentSource?: string): { code: string; name: string } {
  const src = String(paymentSource || "").toUpperCase();
  if (src === "PETTY_CASH_1109") return { code: "1109", name: "Petty Cash" };
  if (src === "ACCRUAL_2107") return { code: "2107", name: "Accrued Operational Expenses" };
  return { code: "1101", name: "Cash & Bank" };
}

interface OperationalVoucherModalProps {
  voucher: any | null;
  onClose: () => void;
  onEdit?: (voucher: any) => void;
  canModify?: boolean;
}

export const OperationalVoucherModal = memo(function OperationalVoucherModal({
  voucher,
  onClose,
  onEdit,
  canModify = false,
}: OperationalVoucherModalProps) {
  const [modalTab, setModalTab] = useState<"SUMMARY" | "PRINT">("SUMMARY");
  const [isExporting, setIsExporting] = useState(false);
  const printRef = useRef<HTMLDivElement>(null);
  const { user } = useAuth();
  const directory = useUserDirectory();

  const st = String(voucher?.status || "DRAFTED").toUpperCase();
  const badgeMeta = getStatusBadgeMeta(st);
  const catMeta = resolveCategoryMeta(voucher?.category, voucher?.coa_code);
  const readiness = getVoucherReadiness(voucher);
  const dppVal = Number(voucher?.dpp_amount > 0 ? voucher.dpp_amount : voucher?.amount) || 0;
  const vatVal = Number(voucher?.vat_in_amount || 0);
  const whtVal = Number(voucher?.wht_amount || 0);
  const netVal = Number(voucher?.amount || 0);
  const creditAcc = getSourceAccountCode(voucher?.payment_source);

  const isTerminalNegative = st === "REJECTED" || st === "VOIDED";
  const isDraftOrRev = st === "DRAFTED" || st === "REVISION";
  const hrSigned = Boolean(voucher?.dept_authorized_by) && !isDraftOrRev;
  const financePosted = st === "APPROVED_PAID" || st === "ACCRUED";

  const handleDownloadPdf = async () => {
    if (!voucher || !printRef.current || isExporting) return;
    setIsExporting(true);
    try {
      await generatePDF(printRef.current, `OPEX-${voucher.expense_number}.pdf`, { format: "a4" });
    } catch (err) {
      console.error("Failed to generate OPEX Voucher PDF:", err);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(voucher)}
      onClose={() => {
        setModalTab("SUMMARY");
        onClose();
      }}
      title={
        voucher ? (
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="font-mono">{voucher.expense_number}</span>
            <Badge variant={badgeMeta.variant} size="sm">
              {badgeMeta.label}
            </Badge>
          </div>
        ) : (
          "Operational Voucher"
        )
      }
      description={voucher?.title || ""}
      maxWidth={modalTab === "PRINT" ? "4xl" : "xl"}
      headerActions={
        voucher ? (
          <SegmentedTabs
            size="sm"
            activeId={modalTab}
            onChange={(id) => setModalTab(id)}
            items={[
              { id: "SUMMARY", label: "Audit Summary", icon: <FileText /> },
              { id: "PRINT", label: "Official Voucher", icon: <Printer /> },
            ]}
          />
        ) : undefined
      }
      footer={
        voucher ? (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="text-[11px] text-stone-500">
              {voucher.attachment_url ? (
                <a
                  href={voucher.attachment_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>Open Supporting Receipt</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>No receipt attached yet</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {canModify && isDraftOrRev && onEdit && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onClose();
                    onEdit(voucher);
                  }}
                >
                  Edit Draft
                </Button>
              )}
              {modalTab === "PRINT" && (
                <Button
                  size="sm"
                  variant="primary"
                  isLoading={isExporting}
                  onClick={handleDownloadPdf}
                  leftIcon={<Printer className="w-3.5 h-3.5" />}
                >
                  Download PDF
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        ) : undefined
      }
    >
      {voucher && modalTab === "SUMMARY" && (
        <div className="space-y-4 text-xs">
          {/* 3-Step Governance Progress Strip */}
          <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-stone-50 border border-stone-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                  1. HR Draft
                </div>
                <div className="font-mono text-[11px] font-semibold text-stone-900 truncate">
                  @{voucher.requested_by || "hr"}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {hrSigned ? (
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : st === "REVISION" ? (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-amber-600 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                  2. HR PIN Auth
                </div>
                <div className="font-mono text-[11px] font-semibold text-stone-900 truncate">
                  {hrSigned
                    ? `@${voucher.dept_authorized_by}`
                    : st === "REVISION"
                      ? "Returned"
                      : readiness.isReady
                        ? "Ready for PIN"
                        : "Evidence Pending"}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {financePosted ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : isTerminalNegative ? (
                <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-stone-400 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                  3. Finance GL
                </div>
                <div className="font-mono text-[11px] font-semibold text-stone-900 truncate">
                  {voucher.journal_entry_number || (isTerminalNegative ? badgeMeta.label : "Awaiting")}
                </div>
              </div>
            </div>
          </div>

          {isDraftOrRev && !readiness.isReady && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Authorization Gate Locked</div>
                <div className="text-amber-800 mt-0.5">
                  Missing required evidence before HR Daily PIN release:{" "}
                  <strong>{readiness.missingLabels.join(" & ")}</strong>.
                </div>
              </div>
            </div>
          )}

          {/* Core Metadata Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-stone-50 border border-stone-200">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                Expense Category &amp; COA
              </div>
              <div className="font-semibold text-stone-900 mt-0.5">
                <span className="font-mono">{voucher.coa_code || catMeta.code}</span> ·{" "}
                {catMeta.shortLabel} <span className="text-stone-400 font-normal">(HR Liability)</span>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                Payment Source
              </div>
              <div className="font-mono font-semibold text-stone-900 mt-0.5">
                {getSourceLabel(voucher.payment_source)}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                Vendor &amp; Invoice No.
              </div>
              <div className="text-stone-900 font-medium mt-0.5">
                {voucher.vendor_name || <span className="text-amber-700">Missing Vendor</span>}{" "}
                {voucher.invoice_number ? (
                  <span className="font-mono text-stone-500">(#{voucher.invoice_number})</span>
                ) : null}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                Receipt Date &amp; Period
              </div>
              <div className="font-mono tabular-nums text-stone-900 mt-0.5">
                {voucher.expense_date || "—"} · {voucher.period_key || "—"}
              </div>
            </div>
          </div>

          {/* Financial & Double-Entry Breakdown */}
          <div className="p-3.5 rounded-xl border border-stone-200 space-y-1.5 font-mono tabular-nums">
            <div className="flex justify-between text-stone-600">
              <span>Dr {voucher.coa_code || catMeta.code} · Base Amount (DPP)</span>
              <span>{formatIDR(dppVal)}</span>
            </div>
            {vatVal > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Dr 1106 · Input VAT</span>
                <span>+{formatIDR(vatVal)}</span>
              </div>
            )}
            {whtVal > 0 && (
              <div className="flex justify-between text-amber-700">
                <span>Cr 2108 · Withholding Tax (PPh)</span>
                <span>-{formatIDR(whtVal)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-stone-900 pt-2 border-t border-stone-100 text-sm">
              <span>Cr {creditAcc.code} · Net Payable</span>
              <span>{formatIDR(netVal)}</span>
            </div>
          </div>

          {/* Audit Notes & Exceptions */}
          <div className="space-y-1.5 text-stone-600">
            {voucher.notes && (
              <div>
                <span className="font-semibold text-stone-800">Finance &amp; Audit Notes:</span>{" "}
                {voucher.notes}
              </div>
            )}
            {voucher.dept_authorized_doc && (
              <div className="text-[11px] font-mono text-emerald-700">
                {voucher.dept_authorized_doc}
              </div>
            )}
            {voucher.approved_by && (
              <div>
                <span className="font-semibold text-stone-800">Finance Processed by:</span>{" "}
                <span className="font-mono">@{voucher.approved_by}</span>
                {voucher.journal_entry_number && (
                  <span className="ml-2 font-mono text-emerald-700">
                    (GL {voucher.journal_entry_number})
                  </span>
                )}
              </div>
            )}
            {voucher.revision_note && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">
                <strong>
                  Revision Note{voucher.revised_by ? ` (@${voucher.revised_by})` : ""}:
                </strong>{" "}
                {voucher.revision_note}
              </div>
            )}
            {voucher.rejection_reason && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">
                <strong>Rejection Reason:</strong> {voucher.rejection_reason}
              </div>
            )}
            {voucher.void_reason && (
              <div className="p-2.5 rounded-lg bg-stone-100 border border-stone-200 text-stone-800">
                <strong>
                  Voided{voucher.voided_by ? ` (@${voucher.voided_by})` : ""}:
                </strong>{" "}
                {voucher.void_reason}
              </div>
            )}
          </div>
        </div>
      )}

      {voucher && modalTab === "PRINT" && (() => {
        const prepSigner = resolveSignerIdentity({
          rawSigner: voucher.requested_by,
          explicitRole: "HR",
          explicitLevel: "STAFF",
          fallbackName: "HR Staff",
          fallbackTitle: "HR Staff",
          directory,
          currentUser: user,
        });

        const hrSigner = resolveSignerIdentity({
          rawSigner: voucher.dept_authorized_by,
          explicitRole: "HR",
          explicitLevel: "MANAGER",
          fallbackName: "HR Manager",
          fallbackTitle: "HR Manager",
          directory,
          currentUser: user,
        });

        const finSigner = resolveSignerIdentity({
          rawSigner: voucher.approved_by,
          explicitRole: "FINANCE",
          explicitLevel: "MANAGER",
          fallbackName: "Finance Manager",
          fallbackTitle: "Finance Manager",
          directory,
          currentUser: user,
        });

        return (
          <div className="overflow-x-auto bg-stone-100/80 rounded-xl p-4 flex justify-center border border-stone-200">
            <PrintTemplate
              ref={printRef}
              documentTitleId="OPERATIONAL EXPENSE VOUCHER"
              documentTitleEn="OPERATIONAL EXPENSE VOUCHER (HR OPEX)"
              documentNameId="Direct Operational Expenditure Summary"
              documentNameEn="Direct Operational Expenditure Summary"
              date={voucher.expense_date || voucher.posting_date || new Date().toISOString().slice(0, 10)}
              referenceNumber={voucher.expense_number}
              documentId={voucher.id}
              docType="VOUCHER"
              signerIdentifier={hrSigned ? (hrSigner.username || hrSigner.name) : (prepSigner.username || prepSigner.name)}
              isDraft={isDraftOrRev}
              signatureStatus={hrSigned ? "signed" : "unsigned"}
              hideDefaultFooter
            >
              <div className="space-y-5 flex-1 flex flex-col justify-between">
                <div className="space-y-5">
                  {/* Voucher Metadata Grid */}
                  <div className="grid grid-cols-2 gap-4 border border-stone-300 rounded-lg p-3.5 text-xs">
                    <div className="space-y-1.5">
                      <div>
                        <span className="text-stone-500 block text-[10px] uppercase">
                          Liable Department
                        </span>
                        <strong className="text-stone-900">Human Resources (HR Operational)</strong>
                      </div>
                      <div>
                        <span className="text-stone-500 block text-[10px] uppercase">
                          Vendor / Payee
                        </span>
                        <strong className="text-stone-900">{voucher.vendor_name || "—"}</strong>
                      </div>
                      <div>
                        <span className="text-stone-500 block text-[10px] uppercase">
                          Vendor Invoice / Receipt No.
                        </span>
                        <span className="font-mono font-bold text-stone-900">
                          {voucher.invoice_number || "—"}
                        </span>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <div>
                        <span className="text-stone-500 block text-[10px] uppercase">
                          Document Status &amp; Period
                        </span>
                        <strong className="text-stone-900">
                          {badgeMeta.label.toUpperCase()} ({voucher.period_key || "—"})
                        </strong>
                      </div>
                      <div>
                        <span className="text-stone-500 block text-[10px] uppercase">
                          Payment Source / Settlement
                        </span>
                        <span className="font-mono font-bold text-stone-900">
                          {creditAcc.code} · {creditAcc.name}
                        </span>
                      </div>
                      <div>
                        <span className="text-stone-500 block text-[10px] uppercase">
                          Finance GL Journal Reference
                        </span>
                        <span className="font-mono font-bold text-stone-900">
                          {voucher.journal_entry_number || "Pending Finance Posting"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Purpose Block */}
                  <div className="border border-stone-300 rounded-lg p-3.5 text-xs">
                    <div className="text-[10px] uppercase text-stone-500 font-bold mb-1">
                      Expenditure Purpose &amp; Remarks
                    </div>
                    <div className="text-sm font-bold text-stone-900">{voucher.title}</div>
                    {voucher.notes && (
                      <div className="text-stone-600 mt-1.5 leading-relaxed">{voucher.notes}</div>
                    )}
                  </div>

                  {/* Accounting Journal & Tax Table */}
                  <div>
                    <div className="text-[10px] uppercase text-stone-500 font-bold mb-2">
                      Accounting &amp; Tax Breakdown
                    </div>
                    <table className="w-full border-collapse border border-stone-300 text-xs">
                      <thead>
                        <tr className="bg-stone-100 border-b border-stone-300 text-left">
                          <th className="p-2 border-r border-stone-300 w-20">COA</th>
                          <th className="p-2 border-r border-stone-300">Account Line</th>
                          <th className="p-2 border-r border-stone-300 text-right w-32">Debit (IDR)</th>
                          <th className="p-2 text-right w-32">Credit (IDR)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-200 font-mono tabular-nums">
                        <tr>
                          <td className="p-2 border-r border-stone-300 font-bold">
                            {voucher.coa_code || catMeta.code}
                          </td>
                          <td className="p-2 border-r border-stone-300 font-sans">
                            {catMeta.shortLabel} — Base Expense (Tax Base)
                          </td>
                          <td className="p-2 border-r border-stone-300 text-right">
                            {formatIDR(dppVal)}
                          </td>
                          <td className="p-2 text-right">—</td>
                        </tr>
                        {vatVal > 0 && (
                          <tr>
                            <td className="p-2 border-r border-stone-300 font-bold">1106</td>
                            <td className="p-2 border-r border-stone-300 font-sans">
                              Input VAT (11%)
                            </td>
                            <td className="p-2 border-r border-stone-300 text-right">
                              {formatIDR(vatVal)}
                            </td>
                            <td className="p-2 text-right">—</td>
                          </tr>
                        )}
                        {whtVal > 0 && (
                          <tr>
                            <td className="p-2 border-r border-stone-300 font-bold">2108</td>
                            <td className="p-2 border-r border-stone-300 font-sans">
                              Withholding Tax Payable (PPh 23 / 4(2))
                            </td>
                            <td className="p-2 border-r border-stone-300 text-right">—</td>
                            <td className="p-2 text-right">{formatIDR(whtVal)}</td>
                          </tr>
                        )}
                        <tr className="bg-stone-50 font-bold">
                          <td className="p-2 border-r border-stone-300">{creditAcc.code}</td>
                          <td className="p-2 border-r border-stone-300 font-sans">
                            {creditAcc.name} (Net Disbursement / Payable)
                          </td>
                          <td className="p-2 border-r border-stone-300 text-right">—</td>
                          <td className="p-2 text-right">{formatIDR(netVal)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* Supporting Receipt Verification Note */}
                  <div className="border border-stone-200 rounded-lg p-3 text-[11px] flex items-center justify-between">
                    <span className="text-stone-600">
                      Supporting Receipt Attachment:
                    </span>
                    <strong className="font-mono text-stone-900">
                      {voucher.attachment_url ? "VERIFIED & ATTACHED IN SYSTEM" : "NOT ATTACHED"}
                    </strong>
                  </div>
                </div>

                {/* Standardized Formal 3-Tier Signature Block */}
                <div className="pt-8 border-t border-stone-300 grid grid-cols-3 gap-6 text-center text-xs">
                  <div className="flex flex-col justify-between min-h-[110px]">
                    <div className="text-[10px] uppercase text-stone-500 font-bold mb-2">
                      Prepared By
                    </div>
                    <div className="h-12 flex items-center justify-center mb-1">
                      <div className="border border-stone-200 bg-stone-50 rounded-lg px-2.5 py-1 text-[8.5px] font-bold text-stone-600 uppercase tracking-wider">
                        Originator
                      </div>
                    </div>
                    <SignatureIdentityBlock
                      name={prepSigner.name}
                      departmentLevel={prepSigner.title}
                      compact
                      withTopBorder={true}
                    />
                  </div>

                  <div className="flex flex-col justify-between min-h-[110px]">
                    <div className="text-[10px] uppercase text-stone-500 font-bold mb-2">
                      HR PIN Authorization
                    </div>
                    <div className="h-12 flex items-center justify-center mb-1">
                      {hrSigned ? (
                        <QrSigStampCard
                          docType="VOUCHER"
                          docId={voucher.expense_number || voucher.id}
                          slot="HR_AUTH"
                          signerIdentifier={hrSigner.username || hrSigner.name}
                          title="HR Authorized"
                          subtitle="Ed25519 QRSig"
                          compact
                        />
                      ) : (
                        <div className="border border-dashed border-stone-300 bg-stone-50 rounded-lg px-2.5 py-1 text-[8.5px] font-bold text-stone-400 uppercase tracking-wider">
                          Pending HR PIN
                        </div>
                      )}
                    </div>
                    <SignatureIdentityBlock
                      name={hrSigned ? hrSigner.name : "Pending HR PIN"}
                      departmentLevel={hrSigner.title}
                      timestamp={hrSigned && voucher.dept_authorized_at ? String(voucher.dept_authorized_at).slice(0, 10) : null}
                      compact
                      withTopBorder={true}
                    />
                  </div>

                  <div className="flex flex-col justify-between min-h-[110px]">
                    <div className="text-[10px] uppercase text-stone-500 font-bold mb-2">
                      Finance Verification &amp; Payment
                    </div>
                    <div className="h-12 flex items-center justify-center mb-1">
                      {voucher.approved_by ? (
                        <QrSigStampCard
                          docType="VOUCHER"
                          docId={voucher.expense_number || voucher.id}
                          slot="FINANCE_VERIF"
                          signerIdentifier={finSigner.username || finSigner.name}
                          title="Finance Verified"
                          subtitle="Ed25519 QRSig"
                          compact
                        />
                      ) : (
                        <div className="border border-dashed border-stone-300 bg-stone-50 rounded-lg px-2.5 py-1 text-[8.5px] font-bold text-stone-400 uppercase tracking-wider">
                          Pending Finance
                        </div>
                      )}
                    </div>
                    <SignatureIdentityBlock
                      name={voucher.approved_by ? finSigner.name : "Pending Finance"}
                      departmentLevel={finSigner.title}
                      compact
                      withTopBorder={true}
                    />
                  </div>
                </div>
              </div>
            </PrintTemplate>
          </div>
        );
      })()}
    </Modal>
  );
});
