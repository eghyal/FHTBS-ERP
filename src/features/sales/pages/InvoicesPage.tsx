import { apiFetch } from "@/utils/api";
import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { useToast } from "@/shared/contexts/ToastContext";
import { useLanguage } from "@/shared/contexts/LanguageContext";
import { AuthorizeDocModal } from "@/shared/erp/AuthorizeDocModal";
import { InvoicePreviewModal } from "@/features/sales/components/InvoicePreviewModal";
import { BankAccountsModal } from "@/features/sales/components/invoices/BankAccountsModal";
import { getInvoiceDetails } from "@/features/sales/components/invoices/invoiceHelpers";
import { canViewDocFinancials } from "@/utils/rbacFinancials";
import { ConfidentialBadge } from "@/shared/components/ConfidentialBadge";
import { hasGodMode, hasPermission, Action } from "@/utils/permissions";
import {
  RotateCcw,
  FileText,
  DollarSign,
  CheckCircle2,
  Eye,
  Landmark,
  Briefcase,
  Percent,
  Coins,
  Receipt,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/shared/contexts/AuthContext";
import { ConfirmModal } from "@/shared/components/ConfirmModal";
import { PageHeader } from "@/shared/components/PageHeader";
import { cn, formatIDR, formatNumberWithDots, formatIDRWithDecimals } from "@/utils/format";
import { Modal } from "@/shared/ui/Modal";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Select } from "@/shared/ui/Select";
import { Badge } from "@/shared/ui/Badge";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
} from "@/shared/ui/Table";
import { TableSkeletonRows } from "@/shared/ui/Skeleton";
import { calculateFinancialBreakdown } from "@/services/financialCalculationService";

export default function Invoices() {
  const [searchParams] = useSearchParams();
  const [invoices, setInvoices] = useState<any[]>([]);
  const [unbilled, setUnbilled] = useState<any[]>([]);
  const [entitlements, setEntitlements] = useState<any[]>([]);
  const [selectedEntitlementIds, setSelectedEntitlementIds] = useState<string[]>([]);
  const [showEntitlementModal, setShowEntitlementModal] = useState(false);
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [quotations, setQuotations] = useState<any[]>([]);
  const [selectedQuoId, setSelectedQuoId] = useState("");
  const { showToast } = useToast();
  const { user, requireDailyPin } = useAuth();
  const canViewPrices = canViewDocFinancials(user, "INVOICE");
  const isFinanceAuthorized =
    hasGodMode(user) ||
    user?.role === "FC" ||
    user?.role === "FINANCE" ||
    user?.role === "DIRECTOR" ||
    user?.role === "BOD" ||
    user?.role === "ADMIN" ||
    user?.role === "SUPERADMIN" ||
    hasPermission(user, Action.VIEW_FINANCE);

  const displayedInvoices = useMemo(() => {
    if (isFinanceAuthorized) {
      return Array.isArray(invoices) ? invoices : [];
    }
    const highlight = searchParams.get("highlight");
    if (!highlight) return [];
    return (Array.isArray(invoices) ? invoices : []).filter(
      (inv: any) =>
        inv.id === highlight ||
        inv.ci_number === highlight ||
        inv.invoice_number === highlight,
    );
  }, [invoices, isFinanceAuthorized, searchParams]);

  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showDpInvoiceModal, setShowDpInvoiceModal] = useState(false);
  const [dpPercentage, setDpPercentage] = useState("30");
  const [confirmVoid, setConfirmVoid] = useState<{
    isOpen: boolean;
    id: string;
    amount: number;
  }>({ isOpen: false, id: "", amount: 0 });
  const [voidPin, setVoidPin] = useState("");
  const [showRegisterBankModal, setShowRegisterBankModal] = useState(false);
  const [selectedDn, setSelectedDn] = useState<any>(null);
  const [selectedDnItems, setSelectedDnItems] = useState<any[]>([]);
  const [bankAccountId, setBankAccountId] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("Net 30");
  const [jobDescription, setJobDescription] = useState("");
  const [invoiceAuthPin, setInvoiceAuthPin] = useState("");
  const [dpAuthPin, setDpAuthPin] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { t } = useLanguage();

  const [newBank, setNewBank] = useState({
    bank_name: "",
    account_number: "",
    account_holder: "",
    branch: "",
  });

  const [deletingBankId, setDeletingBankId] = useState<string | null>(null);

  const [previewInvoice, setPreviewInvoice] = useState<any>(null);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [selectedInvoiceForPay, setSelectedInvoiceForPay] = useState<any>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("BANK TRANSFER");
  const [paymentNotes, setPaymentNotes] = useState("");

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [invRes, unbRes, entRes, bankRes, quoRes] = await Promise.all([
        apiFetch("/api/sales/invoices", {}, user?.username),
        apiFetch("/api/sales/unbilled-deliveries", {}, user?.username),
        apiFetch("/api/sales/billing-entitlements", {}, user?.username),
        apiFetch("/api/bank-accounts", {}, user?.username),
        apiFetch("/api/quotations", {}, user?.username),
      ]);
      if (invRes.ok) setInvoices(Array.isArray(invRes.data) ? invRes.data : []);
      if (unbRes.ok) setUnbilled(Array.isArray(unbRes.data) ? unbRes.data : []);
      if (entRes.ok) {
        const rows = Array.isArray(entRes.data?.data) ? entRes.data.data : [];
        setEntitlements(rows.filter((r: any) => Number(r.unbilled_qty || 0) > 0 && !r.is_legacy_quarantined));
      }
      if (bankRes.ok) setBankAccounts(Array.isArray(bankRes.data) ? bankRes.data : []);
      if (quoRes.ok) {
        const rawQuos = Array.isArray(quoRes.data)
          ? quoRes.data
          : Array.isArray(quoRes.data?.data)
          ? quoRes.data.data
          : [];
        setQuotations(rawQuos);
      }
    } catch {
      showToast("Error fetching invoices", "error");
    } finally {
      setIsLoading(false);
    }
  }, [user?.username, showToast]);

  const handleReverseAllocation = useCallback(
    async (allocationId: string) => {
      try {
        const res = await apiFetch(
          `/api/finance/receipts/${allocationId}/reverse`,
          {
            method: "POST",
            body: JSON.stringify({ reason: "Installment reversed via Invoices UI" }),
          },
          user?.username,
        );
        if (res.ok) {
          showToast("Installment receipt reversed & AR balance restored", "success");
          fetchData();
        } else {
          showToast(res.error || "Failed to reverse receipt allocation", "error");
        }
      } catch {
        showToast("Network error reversing receipt", "error");
      }
    },
    [user?.username, showToast, fetchData],
  );

  const handleIssueFromEntitlements = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (selectedEntitlementIds.length === 0) {
        showToast("Select at least one billing entitlement", "error");
        return;
      }
      setIsSubmitting(true);
      try {
        const res = await apiFetch(
          "/api/sales/invoices/from-entitlements",
          {
            method: "POST",
            body: JSON.stringify({
              entitlement_ids: selectedEntitlementIds,
              payment_terms: paymentTerms,
              bank_account_id: bankAccountId || bankAccounts[0]?.id || null,
            }),
          },
          user?.username,
        );
        if (res.ok) {
          showToast(`Issued ${res.data?.ci_number || "Commercial Invoice"} from entitlements`, "success");
          setShowEntitlementModal(false);
          setSelectedEntitlementIds([]);
          fetchData();
        } else {
          showToast(res.error || "Failed to issue invoice from entitlements", "error");
        }
      } catch {
        showToast("Error issuing invoice from entitlements", "error");
      } finally {
        setIsSubmitting(false);
      }
    },
    [selectedEntitlementIds, paymentTerms, bankAccountId, bankAccounts, user?.username, showToast, fetchData],
  );

  const handleVoidPayment = useCallback(async () => {
    if (!confirmVoid.id) return;
    if (!requireDailyPin("Void Payment")) return;
    if (!/^\d{6}$/.test(voidPin)) {
      showToast("Please enter your 6-digit Daily Auth PIN to void this payment.", "error");
      return;
    }
    try {
      const res = await apiFetch(
        `/api/finance/invoices/${confirmVoid.id}/void`,
        {
          method: "PUT",
          body: JSON.stringify({
            pin: voidPin,
            notes: "Voided by user via UI",
          }),
        },
        user?.username,
      );

      if (res.ok) {
        showToast("Payment voided successfully", "success");
        setVoidPin("");
        setConfirmVoid({ isOpen: false, id: "", amount: 0 });
        fetchData();
      } else {
        showToast(res.error || "Failed to void payment", "error");
      }
    } catch {
      showToast("Error voiding payment", "error");
    }
  }, [confirmVoid.id, voidPin, requireDailyPin, user?.username, showToast, fetchData]);

  const handlePayInvoice = useCallback(
    async (submittedPin: string) => {
      if (!selectedInvoiceForPay || !submittedPin) return;
      setIsSubmitting(true);
      try {
        const payDetails = getInvoiceDetails(selectedInvoiceForPay);
        const amountToSend =
          paymentAmount && Number(paymentAmount) > 0
            ? Number(paymentAmount)
            : payDetails.remaining;

        const res = await apiFetch(
          `/api/finance/invoices/${selectedInvoiceForPay.id}/pay`,
          {
            method: "PUT",
            body: JSON.stringify({
              pin: submittedPin,
              amount: amountToSend,
              payment_method: paymentMethod,
              notes: paymentNotes,
            }),
          },
          user?.username,
        );
        if (res.ok) {
          showToast("Invoice marked as PAID. Revenue recorded.", "success");
          setShowPayModal(false);
          setInvoices((prev) =>
            prev.map((inv) =>
              inv.id === selectedInvoiceForPay.id
                ? {
                    ...inv,
                    status: "PAID",
                    amount_paid: inv.total_amount,
                    updated_at: new Date().toISOString(),
                  }
                : inv,
            ),
          );
          setSelectedInvoiceForPay(null);
          fetchData();
        } else {
          showToast(res.error || "Failed to mark as paid", "error");
        }
      } catch {
        showToast("Error processing payment", "error");
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      selectedInvoiceForPay,
      paymentAmount,
      paymentMethod,
      paymentNotes,
      user?.username,
      showToast,
      fetchData,
    ],
  );

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    const highlight = searchParams.get("highlight");
    if (highlight && invoices.length > 0) {
      const found = invoices.find(
        (inv: any) =>
          inv.id === highlight ||
          inv.ci_number === highlight ||
          inv.invoice_number === highlight,
      );
      if (found) {
        setPreviewInvoice(found);
        setShowPreviewModal(true);
      }
    }
  }, [searchParams, invoices]);

  const handleSelectDn = useCallback(
    async (dn: any) => {
      if (!dn) {
        setSelectedDn(null);
        setSelectedDnItems([]);
        return;
      }
      setSelectedDn(dn);
      setSelectedDnItems(dn.items || []);
      setBankAccountId(bankAccounts[0]?.id || "BNK-DEFAULT");
      setPaymentTerms("Net 30");

      const baseTitle =
        dn.quotation_title ||
        dn.project_names ||
        dn.project_name ||
        `Commercial Delivery (DN: ${dn.dn_number})`;
      setJobDescription(baseTitle);

      setShowInvoiceModal(true);

      // Fetch full delivery note item details async
      try {
        const res = await apiFetch(
          `/api/sales/deliveries/${dn.id}`,
          {},
          user?.username,
        );
        if (res.ok && res.data && res.data.items && res.data.items.length > 0) {
          setSelectedDnItems(res.data.items);
        }
      } catch (err) {
        console.error("Failed to load DN details", err);
      }
    },
    [bankAccounts, user?.username],
  );

  const handleCreateInvoice = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedDn) {
        showToast("Please select a Delivery Note first", "error");
        return;
      }
      if (!invoiceAuthPin.trim()) {
        showToast("Daily Authorization PIN is required to issue Commercial Invoice", "error");
        return;
      }
      setIsSubmitting(true);
      try {
        const res = await apiFetch(
          `/api/sales/invoice/${selectedDn.id}`,
          {
            method: "POST",
            body: JSON.stringify({
              pin: invoiceAuthPin.trim(),
              bank_account_id: bankAccountId,
              payment_terms: paymentTerms,
              job_description: jobDescription,
            }),
          },
          user?.username,
        );

        if (res.ok) {
          showToast("Commercial Invoice issued successfully", "success");
          setShowInvoiceModal(false);
          setJobDescription("");
          setInvoiceAuthPin("");
          setSelectedDn(null);
          setSelectedDnItems([]);
          fetchData();
        } else {
          showToast(res.error || "Failed to issue invoice", "error");
        }
      } catch {
        showToast("Failed to process invoice", "error");
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      selectedDn,
      invoiceAuthPin,
      bankAccountId,
      paymentTerms,
      jobDescription,
      user?.username,
      showToast,
      fetchData,
    ],
  );

  const handleCreateDpInvoice = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedQuoId) {
        showToast("Please select an approved quotation first", "error");
        return;
      }
      if (!dpAuthPin.trim()) {
        showToast("Daily Authorization PIN is required to issue Down Payment Invoice", "error");
        return;
      }
      setIsSubmitting(true);
      try {
        const res = await apiFetch(
          `/api/sales/quotations/${selectedQuoId}/create-dp-invoice`,
          {
            method: "POST",
            body: JSON.stringify({
              pin: dpAuthPin.trim(),
              dp_percentage: Number(dpPercentage) || 30,
              bank_account_id: bankAccountId || bankAccounts[0]?.id || "BNK-DEFAULT",
              payment_terms: "Due on Receipt",
            }),
          },
          user?.username,
        );
        if (res.ok) {
          const ciNum = res.data?.data?.ci_number || res.data?.ci_number || "CI-DP";
          showToast(
            res.data?.already_exists
              ? `Down Payment Invoice ${ciNum} was already issued for this quotation.`
              : `Down Payment Invoice ${ciNum} issued and journaled to COA 2106!`,
            "success",
          );
          setShowDpInvoiceModal(false);
          setSelectedQuoId("");
          setDpAuthPin("");
          fetchData();
        } else {
          showToast(res.error || "Failed to issue Down Payment Invoice", "error");
        }
      } catch {
        showToast("Network error while issuing Down Payment Invoice", "error");
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      selectedQuoId,
      dpAuthPin,
      dpPercentage,
      bankAccountId,
      bankAccounts,
      user?.username,
      showToast,
      fetchData,
    ],
  );

  const handleDeleteBank = useCallback(
    async (id: string) => {
      try {
        const res = await apiFetch(
          `/api/bank-accounts/${id}`,
          { method: "DELETE" },
          user?.username,
        );
        if (res.ok) {
          showToast(t("Bank account deleted"), "success");
          const bankRes = await apiFetch("/api/bank-accounts", {}, user?.username);
          if (bankRes.ok) setBankAccounts(bankRes.data);
        } else {
          showToast(res.error || "Failed to delete bank account", "error");
        }
      } catch (e) {
        console.error("Delete bank account error:", e);
        showToast("Failed to delete", "error");
      }
    },
    [user?.username, showToast, t],
  );

  const handleRegisterBank = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!newBank.bank_name || !newBank.account_number || !newBank.account_holder) {
        showToast("Please fill in all required fields", "error");
        return;
      }
      setIsSubmitting(true);
      try {
        const res = await apiFetch(
          "/api/bank-accounts",
          {
            method: "POST",
            body: JSON.stringify(newBank),
          },
          user?.username,
        );
        if (res.ok) {
          showToast("Bank Account registered successfully", "success");
          setShowRegisterBankModal(false);
          setNewBank({
            bank_name: "",
            account_number: "",
            account_holder: "",
            branch: "",
          });

          // Refresh bank accounts list
          const bankRes = await apiFetch("/api/bank-accounts", {}, user?.username);
          if (bankRes.ok) {
            const acts = bankRes.data;
            setBankAccounts(acts);
            if (acts.length > 0) {
              setBankAccountId(acts[0].id);
            }
          }
        } else {
          showToast(res.error || "Failed to register bank account", "error");
        }
      } catch {
        showToast("Error registering bank account", "error");
      } finally {
        setIsSubmitting(false);
      }
    },
    [newBank, user?.username, showToast],
  );

  const handleCloseBankModal = useCallback(() => setShowRegisterBankModal(false), []);
  const handleClosePreviewModal = useCallback(() => setShowPreviewModal(false), []);

  return (
    <div className="space-y-5 pb-24 animate-in fade-in duration-300">
      <ConfirmModal
        isOpen={confirmVoid.isOpen}
        title="Void Payment"
        message={`Are you sure you want to void this payment? This will reverse the transaction and update the ledger. Amount to reverse: ${confirmVoid.amount}`}
        onConfirm={handleVoidPayment}
        onCancel={() => {
          setVoidPin("");
          setConfirmVoid({ isOpen: false, id: "", amount: 0 });
        }}
      >
        <div className="space-y-1.5">
          <label className="text-[11px] font-semibold text-stone-700 block">
            6-Digit Daily Auth PIN
          </label>
          <Input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={voidPin}
            onChange={(e) => setVoidPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="Enter 6-digit PIN"
            className="font-mono text-center tracking-[0.4em]"
          />
        </div>
      </ConfirmModal>

      <ConfirmModal
        isOpen={!!deletingBankId}
        title="Remove Bank Account"
        message="Are you sure you want to remove this bank account?"
        onConfirm={() => {
          if (deletingBankId) return handleDeleteBank(deletingBankId);
        }}
        onCancel={() => setDeletingBankId(null)}
      />

      <PageHeader
        title="Account Receivables"
        subtitle="Customer billing & settlement"
        icon={<Receipt className="w-5 h-5" />}
        actions={
          isFinanceAuthorized ? (
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                onClick={() => setShowRegisterBankModal(true)}
                variant="secondary"
                size="sm"
                leftIcon={<Landmark className="w-4 h-4" />}
              >
                {t("Bank Accounts")}
              </Button>
              <Button
                onClick={() => {
                  setBankAccountId(bankAccounts[0]?.id || "BNK-DEFAULT");
                  setShowDpInvoiceModal(true);
                }}
                variant="secondary"
                size="sm"
                leftIcon={<Percent className="w-4 h-4 text-amber-600" />}
              >
                Down Payment Invoice
              </Button>
              {entitlements.length > 0 && (
                <Button
                  onClick={() => {
                    setBankAccountId(bankAccounts[0]?.id || "");
                    setShowEntitlementModal(true);
                  }}
                  variant="secondary"
                  size="sm"
                  leftIcon={<FileText className="w-4 h-4 text-emerald-600" />}
                >
                  From Entitlements ({entitlements.length})
                </Button>
              )}
              <Button
                onClick={() => setShowInvoiceModal(true)}
                variant="primary"
                size="sm"
                leftIcon={<DollarSign className="w-4 h-4" />}
              >
                {t("New Invoice")}
              </Button>
            </div>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                window.location.href = "/erp";
              }}
            >
              Back to Dashboard
            </Button>
          )
        }
      />

      {/* Cross-Department Read-Only Isolation Banner */}
      {!isFinanceAuthorized && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 shadow-2xs mb-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
            <div>
              <span className="font-semibold">Cross-Department Read-Only Mode:</span>{" "}
              <span>
                Viewing shared invoice strictly in isolation. Full accounting ledger and billing actions are protected.
              </span>
            </div>
          </div>
          <Button
            variant="secondary"
            size="xs"
            onClick={() => {
              window.location.href = "/erp";
            }}
            className="shrink-0"
          >
            Return to Dashboard
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-10 gap-5">
        {/* Pending Invoices (60%) */}
        <div className="lg:col-span-6 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-stone-900 flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-stone-500" />
              {t("Unpaid Invoices")}
              <span className="ml-1 bg-stone-100 text-stone-700 border border-stone-200/80 py-0.5 px-2 rounded-md text-[10px] font-mono tabular-nums">
                {
                  displayedInvoices.filter(
                    (i) => i.status !== "PAID" && i.status !== "FINISHED",
                  ).length
                }
              </span>
            </h3>
          </div>

          <Table>
            <TableHeader>
              <TableRow hoverable={false}>
                <TableHead>{t("Invoice & Customer")}</TableHead>
                <TableHead className="text-right">{t("Amount Detail")}</TableHead>
                <TableHead className="text-right">{t("Action")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableSkeletonRows colSpan={3} columns={3} rows={4} />
              ) : displayedInvoices.filter(
                  (i) => i.status !== "PAID" && i.status !== "FINISHED",
                ).length === 0 ? (
                <TableEmpty
                  colSpan={3}
                  icon={<CheckCircle2 className="w-7 h-7 text-stone-300" />}
                  message={`${t("All Clear")} — ${t("No pending invoices")}`}
                />
              ) : (
                displayedInvoices
                  .filter(
                    (i) => i.status !== "PAID" && i.status !== "FINISHED",
                  )
                  .map((inv) => {
                    const details = getInvoiceDetails(inv);
                    return (
                      <TableRow key={inv.id} className="group">
                        <TableCell>
                          <div className="flex items-center gap-3.5">
                            <div className="w-9 h-9 rounded-lg bg-stone-100 border border-stone-200/80 text-stone-600 flex items-center justify-center shrink-0">
                              <FileText className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs sm:text-sm font-bold font-mono tabular-nums text-stone-900">
                                  {inv.ci_number}
                                </span>
                                {inv.invoice_category === "DOWN_PAYMENT" && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200/80">
                                    DP Invoice
                                  </span>
                                )}
                                {inv.invoice_category === "FINAL_SETTLEMENT" && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase bg-emerald-50 text-emerald-800 border border-emerald-200/80">
                                    Settlement
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] font-bold text-stone-500 mt-0.5 tracking-wider uppercase">
                                {inv.customer_name}
                              </div>
                              {inv.job_description && (
                                <div className="text-[11px] text-stone-500 line-clamp-1 mt-0.5">
                                  {inv.job_description}
                                </div>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-col items-end font-mono tabular-nums">
                            <div className="text-xs sm:text-sm font-bold tracking-tight text-stone-900">
                              {canViewPrices ? (
                                formatIDR(details.total_amount)
                              ) : (
                                <ConfidentialBadge />
                              )}
                            </div>
                            {canViewPrices && (
                              <div className="text-[10px] text-stone-500 font-medium mt-0.5">
                                Taxable Base: {formatIDR(details.dpp)}
                              </div>
                            )}
                            {canViewPrices && details.dp_deducted > 0 && (
                              <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                                DP Applied: -{formatIDR(details.dp_deducted)}
                              </div>
                            )}
                            {canViewPrices && details.disputed_amount > 0 && (
                              <div className="text-[10px] text-rose-600 font-semibold mt-0.5">
                                Disputed: {formatIDR(details.disputed_amount)}
                              </div>
                            )}
                            {canViewPrices && (details.amount_paid > 0 || details.remaining !== details.total_amount) && (
                              <div className="text-[10px] text-amber-700 font-bold mt-0.5">
                                Open AR: {formatIDR(details.remaining)}
                              </div>
                            )}
                            {Array.isArray(inv.allocations) &&
                              inv.allocations.some((a: any) => a.status === "ACTIVE") &&
                              ["FC", "BOD"].includes(user?.role || "") && (
                                <div className="mt-1 flex flex-col items-end gap-0.5">
                                  {inv.allocations
                                    .filter((a: any) => a.status === "ACTIVE")
                                    .map((a: any) => (
                                      <button
                                        key={a.id}
                                        type="button"
                                        onClick={() => handleReverseAllocation(a.id)}
                                        className="text-[10px] font-mono text-rose-600 hover:underline"
                                      >
                                        Reverse {formatIDR(a.allocated_amount)}
                                      </button>
                                    ))}
                                </div>
                              )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center gap-1.5 justify-end">
                            <Button
                              size="xs"
                              action="view"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewInvoice(inv);
                                setShowPreviewModal(true);
                              }}
                              title="Preview & Export Invoice PDF"
                            />
                            {isFinanceAuthorized && (
                              <Button
                                size="xs"
                                variant="primary"
                                leftIcon={<Coins className="w-3.5 h-3.5" />}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedInvoiceForPay(inv);
                                  const details = getInvoiceDetails(inv);
                                  setPaymentAmount(
                                    details.remaining > 0
                                      ? details.remaining.toString()
                                      : details.total_amount.toString(),
                                  );
                                  setShowPayModal(true);
                                }}
                              >
                                {t("Receive")}
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
              )}
            </TableBody>
          </Table>
        </div>

        {/* Paid Invoices (40%) */}
        <div className="lg:col-span-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-stone-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-stone-500" />
              {t("Received Payments")}
              <span className="ml-1 bg-stone-100 text-stone-700 border border-stone-200/80 py-0.5 px-2 rounded-md text-[10px] font-mono tabular-nums">
                {
                  displayedInvoices.filter(
                    (i) => i.status === "PAID" || i.status === "FINISHED",
                  ).length
                }
              </span>
            </h3>
          </div>

          <Table>
            <TableHeader>
              <TableRow hoverable={false}>
                <TableHead>{t("Invoice & Customer")}</TableHead>
                <TableHead className="text-right">{t("Amount Detail")}</TableHead>
                <TableHead className="text-right">{t("Action")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableSkeletonRows colSpan={3} columns={3} rows={4} />
              ) : displayedInvoices.filter(
                  (i) => i.status === "PAID" || i.status === "FINISHED",
                ).length === 0 ? (
                <TableEmpty colSpan={3} message={t("No received payments")} />
              ) : (
                displayedInvoices
                  .filter(
                    (i) => i.status === "PAID" || i.status === "FINISHED",
                  )
                  .map((inv) => {
                    const details = getInvoiceDetails(inv);
                    return (
                      <TableRow key={inv.id} className="group">
                        <TableCell>
                          <div className="text-xs font-bold font-mono tabular-nums text-stone-900 flex items-center gap-1.5">
                            {inv.ci_number}
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          </div>
                          <div className="text-[10px] font-bold text-stone-500 mt-1 tracking-wider uppercase">
                            {inv.customer_name}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-col items-end font-mono tabular-nums">
                            <div className="text-xs sm:text-sm font-bold tracking-tight text-stone-900">
                              {canViewPrices ? (
                                formatIDR(details.total_amount)
                              ) : (
                                <ConfidentialBadge />
                              )}
                            </div>
                            {canViewPrices && (
                              <div className="text-[10px] text-stone-500 font-medium mt-0.5">
                                Taxable Base: {formatIDR(details.dpp)}
                              </div>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="xs"
                              action="view"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewInvoice(inv);
                                setShowPreviewModal(true);
                              }}
                              title="Preview & Export Invoice PDF"
                            />
                            {["FC", "BOD"].includes(user?.role || "") && (
                              <Button
                                size="xs"
                                variant="danger_soft"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (!requireDailyPin("Void Payment")) return;
                                  setVoidPin("");
                                  setConfirmVoid({
                                    isOpen: true,
                                    id: inv.id,
                                    amount: details.total_amount,
                                  });
                                }}
                                title={t("Void Payment")}
                                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                              />
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Pay Modal */}
      <AuthorizeDocModal
        isOpen={showPayModal && !!selectedInvoiceForPay}
        onClose={() => {
          setShowPayModal(false);
          setSelectedInvoiceForPay(null);
        }}
        docType="Payment Receipt"
        docNumber={selectedInvoiceForPay?.invoice_number || ""}
        status={selectedInvoiceForPay?.status}
        partnerName={selectedInvoiceForPay?.customer_name}
        amount={selectedInvoiceForPay ? getInvoiceDetails(selectedInvoiceForPay).remaining : 0}
        subtitle="Log payment receipt and centrally record it in the Finance Hub."
        isSubmitting={isSubmitting}
        onAuthorize={handlePayInvoice}
      >
        {selectedInvoiceForPay && (() => {
          const payDetails = getInvoiceDetails(selectedInvoiceForPay);
          return (
            <div className="space-y-4 pt-4 border-t border-stone-100">
              <div className="space-y-2">
                <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest">
                  {t("Amount Received")}
                </label>
                <input
                  type="number"
                  placeholder={String(payDetails.remaining)}
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-bold font-mono text-stone-900 focus:bg-white focus:border-stone-400 outline-none transition-all"
                />
                <p className="text-[10px] text-stone-400 font-bold uppercase tracking-widest">
                  Leave empty to receive remaining balance: {formatIDR(payDetails.remaining)}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest">
                    {t("Payment Method")}
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-bold text-stone-700 focus:bg-white focus:border-stone-400 outline-none transition-all"
                  >
                    <option value="BANK TRANSFER">Bank Transfer</option>
                    <option value="CASH">Cash</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest">
                    {t("Notes")}
                  </label>
                  <input
                    type="text"
                    placeholder="Optional notes"
                    value={paymentNotes}
                    onChange={(e) => setPaymentNotes(e.target.value)}
                    className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-bold focus:bg-white focus:border-stone-400 outline-none transition-all"
                  />
                </div>
              </div>
            </div>
          );
        })()}
      </AuthorizeDocModal>

      {/* New Invoice Modal */}
      <Modal
        isOpen={showInvoiceModal}
        onClose={() => setShowInvoiceModal(false)}
        title="Issue Commercial Invoice (Automated)"
        maxWidth="5xl"
        contentClassName="p-0"
      >
        <form
          onSubmit={handleCreateInvoice}
          className="font-sans text-stone-900 bg-white"
        >
          <div className="p-6 space-y-6">
            <div className="space-y-2">
              <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block">
                Select Delivery Note
              </label>
              <select
                value={selectedDn?.id || ""}
                onChange={(e) => {
                  const dn = unbilled.find((d) => d.id === e.target.value);
                  handleSelectDn(dn);
                }}
                required
                className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl text-sm font-bold text-stone-700 focus:bg-white focus:border-stone-400 outline-none transition-all"
              >
                <option value="" disabled>
                  Select a Delivery Note ready for billing...
                </option>
                {unbilled.map((dn) => (
                  <option key={dn.id} value={dn.id}>
                    {dn.dn_number} - {dn.customer_name} ({dn.items_count} items)
                  </option>
                ))}
              </select>
            </div>

            {selectedDn && (() => {
              const dnItemsTotal = selectedDnItems.reduce(
                (sum: number, it: any) => sum + (Number(it.subtotal) || (Number(it.qty || 1) * (Number(it.unit_price) || 0))),
                0
              );
              const grossVal = dnItemsTotal > 0 ? dnItemsTotal : (Number(selectedDn.quotation_gross_amount) || Number(selectedDn.quotation_amount) || 0);
              const discRate = Number(selectedDn.quotation_discount_rate) || 0;
              const roundVal = Number(selectedDn.quotation_rounding_factor) || 0;
              const ppnRateVal = selectedDn.quotation_tax_rate !== undefined && selectedDn.quotation_tax_rate !== null ? Number(selectedDn.quotation_tax_rate) : 12;
              const pphRateVal = selectedDn.quotation_pph_rate !== undefined && selectedDn.quotation_pph_rate !== null ? Number(selectedDn.quotation_pph_rate) : 2;

              const fBreakdown = calculateFinancialBreakdown({
                items: [],
                grossAmount: grossVal,
                discountRate: discRate,
                taxRate: ppnRateVal,
                pphRate: pphRateVal,
                taxScheme: selectedDn.quotation_tax_scheme || (ppnRateVal > 0 ? "DPP_NILAI_LAIN" : "NON_PKP"),
                roundingFactor: roundVal,
              });

              const dppVal = fBreakdown.dpp;
              const ppnVal = fBreakdown.ppnAmount;
              const pphVal = fBreakdown.pphAmount;
              const grandTotalVal = fBreakdown.grandTotal;
              const dppNilaiLainVal = fBreakdown.dppNilaiLain;
              const isDppNilaiLainVal = fBreakdown.isDppNilaiLain;
              const discVal = fBreakdown.discountAmount;

              return (
                <div className="space-y-5 pt-4 border-t border-stone-100">
                  {/* Delivery & Customer Info Card */}
                  <div className="p-4 bg-stone-50 border border-stone-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                        Customer & Project
                      </div>
                      <div className="text-sm font-bold text-stone-900 mt-0.5">
                        {selectedDn.customer_name}
                      </div>
                      <div className="text-xs text-stone-600">
                        {selectedDn.project_names || selectedDn.project_name || selectedDn.quotation_title || "Commercial Trade Delivery"}
                      </div>
                    </div>
                    <div className="sm:text-right">
                      <div className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                        Delivery Note No.
                      </div>
                      <div className="font-mono font-bold text-stone-900 text-sm">
                        {selectedDn.dn_number}
                      </div>
                    </div>
                  </div>

                  {/* Delivery Items Substance */}
                  {selectedDnItems.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block">
                          Delivery Items
                        </label>
                        <span className="text-[10px] text-stone-400 font-medium">
                          {selectedDnItems.length} line items
                        </span>
                      </div>
                      <div className="border border-stone-200 rounded-xl overflow-x-auto bg-white">
                        <Table compact className="min-w-[600px]">
                        <TableHeader>
                          <TableRow hoverable={false}>
                            <TableHead>Item / Description</TableHead>
                            <TableHead className="text-center w-16">Qty</TableHead>
                            <TableHead className="text-center w-16">UOM</TableHead>
                            <TableHead className="text-right w-28">Unit Price</TableHead>
                            <TableHead className="text-right w-32">Subtotal</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {selectedDnItems.map((item, idx) => (
                            <TableRow key={idx}>
                              <TableCell className="font-semibold text-stone-900">
                                {item.item_name || item.remarks || "Item"}
                                {item.item_code && (
                                  <div className="text-[10px] text-stone-400 font-mono tabular-nums">
                                    {item.item_code}
                                  </div>
                                )}
                              </TableCell>
                              <TableCell className="text-center font-bold text-stone-800 font-mono tabular-nums">
                                {item.qty}
                              </TableCell>
                              <TableCell className="text-center text-stone-500 font-medium uppercase text-[10px]">
                                {item.uom || "SET"}
                              </TableCell>
                              <TableCell className="text-right font-mono tabular-nums text-stone-700">
                                {formatNumberWithDots(item.unit_price || 0)}
                              </TableCell>
                              <TableCell className="text-right font-mono tabular-nums font-bold text-stone-900">
                                {formatNumberWithDots(item.subtotal || (item.qty * (item.unit_price || 0)))}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                        </Table>
                      </div>
                    </div>
                  )}

                  {/* Financial Breakdown Card */}
                  <div className="p-5 bg-stone-50/70 border border-stone-200 rounded-2xl space-y-3">
                    <div className="flex items-center justify-between pb-2 border-b border-stone-200">
                      <div className="text-[10px] font-bold text-stone-600 uppercase tracking-widest flex items-center gap-1.5">
                        <DollarSign className="w-3.5 h-3.5 text-stone-700" />
                        Invoice Value Breakdown ({selectedDn.is_partial ? "Partial Lot Billing" : "Aligned with Quotation"})
                      </div>
                      <div className="flex items-center gap-1.5">
                        {selectedDn.is_partial && (
                          <Badge variant="warning" size="sm">
                            Partial Shipment
                          </Badge>
                        )}
                        <Badge variant="success" size="sm">
                          Auto-Integrated
                        </Badge>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs">
                      <div className="flex justify-between text-stone-700">
                        <span>Gross Subtotal:</span>
                        <span className="font-mono font-semibold">{formatIDR(grossVal)}</span>
                      </div>

                      {discRate > 0 && (
                        <div className="flex justify-between text-stone-600">
                          <span>Quotation Discount ({discRate}%):</span>
                          <span className="font-mono text-rose-600 font-medium">- {formatIDR(discVal)}</span>
                        </div>
                      )}

                      {roundVal !== 0 && (
                        <div className="flex justify-between text-stone-600">
                          <span>Rounding Factor:</span>
                          <span className="font-mono text-amber-700 font-medium">
                            {roundVal > 0 ? `- ${formatIDR(roundVal)}` : `+ ${formatIDR(Math.abs(roundVal))}`}
                          </span>
                        </div>
                      )}

                      <div className="flex justify-between items-center py-1.5 px-2.5 bg-emerald-50/70 border border-emerald-200/80 rounded-xl text-emerald-950 font-bold">
                        <div className="flex items-center gap-1.5">
                          <span>Taxable Base:</span>
                          <span className="text-[9px] text-emerald-700 bg-emerald-100 font-medium px-1.5 py-0.5 rounded">
                            ERP Revenue Base
                          </span>
                        </div>
                        <span className="font-mono text-sm">{formatIDR(dppVal)}</span>
                      </div>

                      {isDppNilaiLainVal && (
                        <div className="flex justify-between text-stone-500 bg-stone-50 px-2 py-0.5 rounded text-[10px]">
                          <span>Alternative Tax Base (11/12):</span>
                          <span className="font-mono font-bold text-stone-700">
                            {formatIDRWithDecimals(dppNilaiLainVal, 2)}
                          </span>
                        </div>
                      )}

                      {ppnVal > 0 && (
                        <div className="flex justify-between text-stone-600">
                          <span>VAT ({isDppNilaiLainVal ? 12 : ppnRateVal}% - Tax Payable):</span>
                          <span className="font-mono text-stone-800 font-medium">+ {formatIDR(ppnVal)}</span>
                        </div>
                      )}

                      {pphVal > 0 && (
                        <div className="flex justify-between text-stone-600">
                          <span>Withholding Tax ({pphRateVal}% - Deduction):</span>
                          <span className="font-mono text-stone-800 font-medium">- {formatIDR(pphVal)}</span>
                        </div>
                      )}

                      {Number(selectedDn.dp_remaining_balance || 0) > 0 && (
                        <div className="flex justify-between text-stone-800 bg-stone-100 border border-stone-200 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold">
                          <span>Available COA 2106 DP Advance (Auto Knock-Off):</span>
                          <span className="font-mono font-bold">
                            {formatIDR(Number(selectedDn.dp_remaining_balance || 0))}
                          </span>
                        </div>
                      )}

                      <div className="flex justify-between items-center pt-2 border-t border-stone-200 text-stone-900 font-black text-sm">
                        <span>Grand Total:</span>
                        <span className="font-mono text-base text-stone-900 bg-stone-100 px-3 py-1 rounded-xl">
                          {formatIDR(grandTotalVal)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Metadata Configuration */}
                  <div className="space-y-4 pt-1">
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block">
                        Job Description
                      </label>
                      <input
                        type="text"
                        value={jobDescription}
                        onChange={(e) => setJobDescription(e.target.value)}
                        required
                        placeholder="Invoice job description..."
                        className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs font-bold focus:bg-white focus:border-stone-400 outline-none transition-all"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block">
                          Payment Terms
                        </label>
                        <select
                          value={paymentTerms}
                          onChange={(e) => setPaymentTerms(e.target.value)}
                          className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs font-bold text-stone-700 focus:bg-white focus:border-stone-400 outline-none transition-all"
                        >
                          <option value="Net 14">Net 14 (14 Days)</option>
                          <option value="Net 30">Net 30 (30 Days)</option>
                          <option value="Net 45">Net 45 (45 Days)</option>
                          <option value="Net 60">Net 60 (60 Days)</option>
                          <option value="Net 90">Net 90 (90 Days)</option>
                          <option value="Due on Receipt">Due on Receipt (Immediate)</option>
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block">
                          Beneficiary Bank Account
                        </label>
                        <select
                          value={bankAccountId}
                          onChange={(e) => setBankAccountId(e.target.value)}
                          required
                          className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs font-bold text-stone-700 focus:bg-white focus:border-stone-400 outline-none transition-all"
                        >
                          {bankAccounts.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.bank_name} - {b.account_number}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block">
                        Daily Authorization PIN (Required)
                      </label>
                      <input
                        type="password"
                        value={invoiceAuthPin}
                        onChange={(e) => setInvoiceAuthPin(e.target.value)}
                        required
                        placeholder="Enter 6-digit Daily Auth PIN to issue invoice..."
                        className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs font-mono tracking-widest font-bold focus:bg-white focus:border-stone-400 outline-none transition-all"
                      />
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="p-4 md:px-8 md:py-5 border-t border-stone-100 bg-stone-50 flex justify-end gap-3 rounded-b-2xl">
            <Button
              type="button"
              variant="secondary"
              disabled={isSubmitting}
              onClick={() => setShowInvoiceModal(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              isLoading={isSubmitting}
              disabled={!selectedDn}
            >
              Issue Automated Invoice
            </Button>
          </div>
        </form>
      </Modal>

      {/* B2B Down Payment (DP) Invoice Modal */}
      <Modal
        isOpen={showDpInvoiceModal}
        onClose={() => setShowDpInvoiceModal(false)}
        title="Issue B2B Down Payment Invoice · COA 2106"
        maxWidth="2xl"
      >
        <form onSubmit={handleCreateDpInvoice} className="space-y-4 text-xs text-stone-700">
          <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl text-[11px] text-stone-600">
            Issuing a Down Payment Invoice from an approved quotation records a <strong>Customer Advance Liability (COA 2106)</strong>. When the Delivery Order is billed, the advance balance is automatically deducted from the final settlement invoice.
          </div>

          <div className="space-y-1.5">
            <Select
              label="Select Approved Quotation"
              value={selectedQuoId}
              onChange={(e) => setSelectedQuoId(e.target.value)}
              required
            >
              <option value="" disabled>
                Select an APPROVED Quotation...
              </option>
              {quotations
                .filter((q: any) => q.status === "APPROVED")
                .map((q: any) => (
                  <option key={q.id} value={q.id}>
                    {q.quotation_number} — {q.customer_name} ({formatIDR(q.grand_total || q.amount || 0)})
                  </option>
                ))}
            </Select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Input
                label="Down Payment (%)"
                type="number"
                min={5}
                max={90}
                value={dpPercentage}
                onChange={(e) => setDpPercentage(e.target.value)}
                required
                className="font-mono tabular-nums font-bold"
              />
            </div>

            <div className="space-y-1.5">
              <Select
                label="Beneficiary Bank Account"
                value={bankAccountId}
                onChange={(e) => setBankAccountId(e.target.value)}
              >
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bank_name} - {b.account_number}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Input
              label="Daily Authorization PIN (Required)"
              type="password"
              value={dpAuthPin}
              onChange={(e) => setDpAuthPin(e.target.value)}
              placeholder="Enter 6-digit Daily Auth PIN..."
              required
              className="font-mono tracking-widest font-bold"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-stone-200">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowDpInvoiceModal(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              isLoading={isSubmitting}
              disabled={!selectedQuoId || !dpAuthPin.trim()}
            >
              Issue DP Invoice
            </Button>
          </div>
        </form>
      </Modal>

      {/* Register Bank Modal */}
      <BankAccountsModal
        isOpen={showRegisterBankModal}
        onClose={handleCloseBankModal}
        bankAccounts={bankAccounts}
        newBank={newBank}
        setNewBank={setNewBank}
        isSubmitting={isSubmitting}
        onRegisterBank={handleRegisterBank}
        onRequestDeleteBank={setDeletingBankId}
        t={t}
      />

      {/* Billing Entitlements Modal */}
      <Modal
        isOpen={showEntitlementModal}
        onClose={() => setShowEntitlementModal(false)}
        title="Issue Invoice from Verified Billing Entitlements"
        maxWidth="2xl"
      >
        <form onSubmit={handleIssueFromEntitlements} className="space-y-4 text-xs">
          <div className="max-h-72 overflow-y-auto border border-stone-200 rounded-xl divide-y divide-stone-100">
            {entitlements.map((ent) => {
              const checked = selectedEntitlementIds.includes(ent.id);
              return (
                <label
                  key={ent.id}
                  className="flex items-center justify-between gap-3 p-3 hover:bg-stone-50 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setSelectedEntitlementIds((prev) =>
                          e.target.checked
                            ? [...prev, ent.id]
                            : prev.filter((id) => id !== ent.id),
                        );
                      }}
                    />
                    <div>
                      <div className="font-mono font-bold text-stone-900">
                        {ent.dn_number} · {ent.item_name || ent.item_code || ent.item_id}
                      </div>
                      <div className="text-[11px] text-stone-500">
                        {ent.customer_name || ent.customer_id} · Mode: {ent.trigger_mode}
                      </div>
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-bold text-stone-900">
                      {ent.unbilled_qty} {ent.uom || "PCS"}
                    </div>
                    <div className="text-[11px] text-stone-500">
                      @ {formatIDR(Number(ent.unit_price || 0))}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Payment Terms"
              value={paymentTerms}
              onChange={(e) => setPaymentTerms(e.target.value)}
            >
              <option value="Net 14">Net 14</option>
              <option value="Net 30">Net 30</option>
              <option value="Net 45">Net 45</option>
              <option value="Net 60">Net 60</option>
              <option value="Due on Receipt">Due on Receipt</option>
            </Select>
            <Select
              label="Beneficiary Bank Account"
              value={bankAccountId}
              onChange={(e) => setBankAccountId(e.target.value)}
            >
              {bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bank_name} - {b.account_number}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
            <Button type="button" variant="secondary" onClick={() => setShowEntitlementModal(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              isLoading={isSubmitting}
              disabled={selectedEntitlementIds.length === 0}
            >
              Issue Entitlement Invoice ({selectedEntitlementIds.length})
            </Button>
          </div>
        </form>
      </Modal>

      {/* Invoice Preview & PDF Export Modal (Unified Component) */}
      <InvoicePreviewModal
        isOpen={showPreviewModal}
        onClose={handleClosePreviewModal}
        invoice={previewInvoice}
        bankAccounts={bankAccounts}
      />
    </div>
  );
}
