import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Receipt,
  Calendar,
  RefreshCw,
  Search,
  Upload,
  Paperclip,
  ExternalLink,
  Share2,
  Clock,
  CheckCircle2,
  Wallet,
  AlertTriangle,
  FileEdit,
  Eye,
  X,
  Zap,
  ShieldCheck,
  RotateCcw,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useShare } from "@/contexts/ShareContext";
import { Action, hasPermission } from "@/utils/permissions";
import { uploadUniversalFile } from "@/services/cloudStorageService";
import { cn, formatIDR } from "@/utils/format";
import {
  getCurrentPeriodKey,
  getTodayIso,
  getPeriodOptions,
  getSourceLabel,
} from "@/utils/periodHelpers";
import { PageHeader } from "@/components/shared/PageHeader";
import { ConfirmModal } from "@/components/shared/ConfirmModal";
import { AuthorizeDocModal } from "@/components/erp/AuthorizeDocModal";
import { ReviseDocModal } from "@/components/erp/ReviseDocModal";
import {
  OPERATIONAL_COA_LIST,
  RECURRING_OPEX_TEMPLATES,
  RecurringOpexTemplate,
  resolveCategoryMeta,
  getVoucherReadiness,
  getStatusBadgeMeta,
  OperationalVoucherModal,
} from "@/components/erp/hr/OperationalVoucherModal";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { CurrencyInput } from "@/components/ui/CurrencyInput";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { SegmentedTabs } from "@/components/ui/Tabs";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
} from "@/components/ui/Table";

type QueueStatusFilter =
  | "ALL"
  | "DRAFTED"
  | "REVISION"
  | "PENDING_FINANCE"
  | "ACCRUED"
  | "APPROVED_PAID"
  | "CLOSED_VOID";

function getCurrentMonthLabel(isoDate: string): string {
  const parsed = new Date(`${isoDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return getCurrentPeriodKey();
  return parsed.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

function getSourceCreditCode(src: "BANK_1101" | "PETTY_CASH_1109" | "ACCRUAL_2107"): string {
  if (src === "PETTY_CASH_1109") return "1109 · Petty Cash";
  if (src === "ACCRUAL_2107") return "2107 · Accrued OPEX";
  return "1101 · Cash & Bank";
}

export default function Operational() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const { shareToForum } = useShare();

  // Period filter lives strictly inside the Voucher Queue tab (defaults to ALL so cross-month drafts never disappear)
  const [queuePeriod, setQueuePeriod] = useState<string>("ALL");
  const [activeTab, setActiveTab] = useState<"FORM" | "QUEUE">("FORM");
  const [statusFilter, setStatusFilter] = useState<QueueStatusFilter>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [opexData, setOpexData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Voucher Form State (strictly HR liability; supports Create Draft and Edit/Resubmit Draft or Revision)
  const [editingVoucher, setEditingVoucher] = useState<any>(null);
  const [category, setCategory] = useState<string>("UTILITIES");
  const [coaCode, setCoaCode] = useState<string>("6104");
  const [expenseDate, setExpenseDate] = useState<string>(getTodayIso);
  const [paymentSource, setPaymentSource] = useState<
    "BANK_1101" | "PETTY_CASH_1109" | "ACCRUAL_2107"
  >("BANK_1101");
  const [title, setTitle] = useState<string>("");
  const [vendorName, setVendorName] = useState<string>("");
  const [invoiceNumber, setInvoiceNumber] = useState<string>("");
  const [dppAmount, setDppAmount] = useState<number>(0);
  const [vatInAmount, setVatInAmount] = useState<number>(0);
  const [whtAmount, setWhtAmount] = useState<number>(0);
  const [taxSchemeTag, setTaxSchemeTag] = useState<string>("NON_PKP");
  const [attachmentUrl, setAttachmentUrl] = useState<string>("");
  const [isUploadingReceipt, setIsUploadingReceipt] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>("");

  // Authorization / Revision / Detail / Delete Modal States
  const [selectedVoucherForAuth, setSelectedVoucherForAuth] = useState<any>(null);
  const [showAuthorizeModal, setShowAuthorizeModal] = useState<boolean>(false);
  const [showReviseModal, setShowReviseModal] = useState<boolean>(false);
  const [viewingVoucher, setViewingVoucher] = useState<any>(null);
  const [confirmDelete, setConfirmDelete] = useState<any>(null);

  const canSubmit = hasPermission(user, Action.SUBMIT_OPERATIONAL_OPEX);
  const canAuthorize = hasPermission(user, Action.AUTH_OPERATIONAL_OPEX);
  const effectiveTab: "FORM" | "QUEUE" = activeTab === "FORM" && !canSubmit ? "QUEUE" : activeTab;

  const roleUpper = String(user?.role || "").toUpperCase();
  const levelUpper = String(user?.level || "STAFF").toUpperCase();
  const isExec =
    ["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE"].includes(
      roleUpper,
    ) || levelUpper === "SUPER_ADMIN";
  const isStaff = !isExec && levelUpper === "STAFF";

  const periodFilterOptions = useMemo(
    () => [{ value: "ALL", label: "All Periods" }, ...getPeriodOptions()],
    [],
  );

  const fetchVouchers = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch(
        `/api/finance/opex?period_key=${encodeURIComponent(queuePeriod)}&include_drafts=1`,
        {},
        user?.username,
      );
      if (res.ok && res.data) {
        setOpexData(res.data);
      } else {
        showToast(res.error || "Failed to load operational vouchers", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Network error while loading operational vouchers", "error");
    } finally {
      setIsLoading(false);
    }
  }, [queuePeriod, user?.username, showToast]);

  useEffect(() => {
    fetchVouchers();
  }, [fetchVouchers]);

  const requests: any[] = useMemo(
    () => (Array.isArray(opexData?.requests) ? opexData.requests : []),
    [opexData?.requests],
  );

  const summary = opexData?.summary || {
    draft_count: 0,
    revision_count: 0,
    draft_and_revision_count: 0,
    pending_count: 0,
    pending_amount: 0,
    accrued_count: 0,
    accrued_amount: 0,
    approved_paid_count: 0,
    approved_paid_amount: 0,
    rejected_count: 0,
    voided_count: 0,
  };

  // Financial & Tax Validation Guards
  const parsedDpp = Math.max(0, Number(dppAmount) || 0);
  const parsedVat = Math.max(0, Number(vatInAmount) || 0);
  const parsedWht = Math.max(0, Number(whtAmount) || 0);
  const computedNet = Math.max(0, parsedDpp + parsedVat - parsedWht);

  const vatExceedsLimit = parsedDpp > 0 && parsedVat > Math.round(parsedDpp * 0.25);
  const whtExceedsDpp = parsedDpp > 0 && parsedWht > parsedDpp;
  const hasMathError = vatExceedsLimit || whtExceedsDpp || (parsedDpp > 0 && computedNet <= 0);

  // Live Duplicate Vendor + Invoice Number Conflict Detector
  const duplicateConflict = useMemo(() => {
    const cleanVendor = vendorName.trim().toLowerCase();
    const cleanInvoice = invoiceNumber.trim().toLowerCase();
    if (!cleanVendor || !cleanInvoice) return null;

    return (
      requests.find((v) => {
        if (editingVoucher?.id && v.id === editingVoucher.id) return false;
        const st = String(v.status || "").toUpperCase();
        if (st === "VOIDED" || st === "REJECTED") return false;
        return (
          String(v.vendor_name || "").trim().toLowerCase() === cleanVendor &&
          String(v.invoice_number || "").trim().toLowerCase() === cleanInvoice
        );
      }) || null
    );
  }, [requests, vendorName, invoiceNumber, editingVoucher?.id]);

  // Evidence readiness preview inside the form
  const formReadiness = useMemo(
    () =>
      getVoucherReadiness({
        vendor_name: vendorName,
        attachment_url: attachmentUrl,
      }),
    [vendorName, attachmentUrl],
  );

  const handleCategoryChange = useCallback((nextCat: string) => {
    setCategory(nextCat);
    const meta = OPERATIONAL_COA_LIST.find((c) => c.key === nextCat);
    if (meta) setCoaCode(meta.code);
  }, []);

  const handleApplyTemplate = useCallback(
    (tpl: RecurringOpexTemplate) => {
      const monthLabel = getCurrentMonthLabel(expenseDate);
      setCategory(tpl.category);
      setCoaCode(tpl.coaCode);
      setPaymentSource(tpl.paymentSource);
      setTitle(tpl.buildTitle(monthLabel));
      if (tpl.vendorName) {
        setVendorName(tpl.vendorName);
      }
      showToast(`Applied preset: ${tpl.label}`, "info");
    },
    [expenseDate, showToast],
  );

  const handleApplyTaxPreset = useCallback(
    (mode: "NON_PKP" | "VAT_11" | "PPH_23" | "PPH_4_2") => {
      if (mode === "NON_PKP") {
        setVatInAmount(0);
        setWhtAmount(0);
        setTaxSchemeTag("NON_PKP");
        return;
      }
      if (parsedDpp <= 0) {
        showToast("Enter Base Amount (DPP) first before applying a tax preset.", "info");
        return;
      }
      if (mode === "VAT_11") {
        setVatInAmount(Math.round(parsedDpp * 0.11));
        setTaxSchemeTag(parsedWht > 0 ? "PKP_11_WHT" : "PKP_11");
      } else if (mode === "PPH_23") {
        setWhtAmount(Math.round(parsedDpp * 0.02));
        setTaxSchemeTag(parsedVat > 0 ? "PKP_11_PPH_23" : "PPH_23");
      } else if (mode === "PPH_4_2") {
        setWhtAmount(Math.round(parsedDpp * 0.1));
        setTaxSchemeTag(parsedVat > 0 ? "PKP_11_PPH_4_2" : "PPH_4_2");
      }
    },
    [parsedDpp, parsedVat, parsedWht, showToast],
  );

  const resetForm = useCallback(() => {
    setEditingVoucher(null);
    setCategory("UTILITIES");
    setCoaCode("6104");
    setExpenseDate(getTodayIso());
    setPaymentSource("BANK_1101");
    setTitle("");
    setVendorName("");
    setInvoiceNumber("");
    setDppAmount(0);
    setVatInAmount(0);
    setWhtAmount(0);
    setTaxSchemeTag("NON_PKP");
    setAttachmentUrl("");
    setNotes("");
  }, []);

  const handleStartEdit = useCallback((voucher: any) => {
    const meta = resolveCategoryMeta(voucher.category, voucher.coa_code);
    setEditingVoucher(voucher);
    setCategory(meta.key);
    setCoaCode(voucher.coa_code || meta.code);
    setExpenseDate(voucher.expense_date || getTodayIso());
    const src = String(voucher.payment_source || "").toUpperCase();
    setPaymentSource(
      src === "PETTY_CASH_1109"
        ? "PETTY_CASH_1109"
        : src === "ACCRUAL_2107"
          ? "ACCRUAL_2107"
          : "BANK_1101",
    );
    setTitle(voucher.title || "");
    setVendorName(voucher.vendor_name || "");
    setInvoiceNumber(voucher.invoice_number || "");
    const baseDpp = Number(voucher.dpp_amount > 0 ? voucher.dpp_amount : voucher.amount) || 0;
    setDppAmount(baseDpp);
    setVatInAmount(Number(voucher.vat_in_amount || 0));
    setWhtAmount(Number(voucher.wht_amount || 0));
    setTaxSchemeTag(voucher.tax_scheme || "NON_PKP");
    setAttachmentUrl(voucher.attachment_url || "");
    setNotes(voucher.notes || "");
    setActiveTab("FORM");
  }, []);

  const handleReceiptUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingReceipt(true);
    try {
      const folderPeriod = expenseDate.slice(0, 7) || getCurrentPeriodKey();
      const url = await uploadUniversalFile(file, `opex/${folderPeriod}`);
      if (url) {
        setAttachmentUrl(url);
        showToast("Supporting receipt uploaded successfully", "success");
      }
    } catch {
      showToast("Failed to upload receipt file", "error");
    } finally {
      setIsUploadingReceipt(false);
      e.target.value = "";
    }
  };

  const handleSubmitVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast("Voucher title / purpose is required.", "error");
      return;
    }
    if (parsedDpp <= 0) {
      showToast("Base amount (DPP) must be greater than 0.", "error");
      return;
    }
    if (whtExceedsDpp) {
      showToast("Withholding tax (WHT) cannot exceed base amount (DPP).", "error");
      return;
    }
    if (vatExceedsLimit) {
      showToast("Input VAT exceeds statutory limit (max 25% of DPP).", "error");
      return;
    }
    if (duplicateConflict) {
      showToast(
        `Duplicate invoice blocked: matches ${duplicateConflict.expense_number}.`,
        "error",
      );
      return;
    }

    const derivedTaxScheme =
      parsedVat > 0 && parsedWht > 0
        ? taxSchemeTag.startsWith("PKP_11")
          ? taxSchemeTag
          : "PKP_11_WHT"
        : parsedVat > 0
          ? "PKP_11"
          : parsedWht > 0
            ? taxSchemeTag === "PPH_4_2"
              ? "PPH_4_2"
              : "PPH_23"
            : "NON_PKP";

    setIsSubmitting(true);
    try {
      const payload = {
        department: "HR",
        category,
        coa_code: coaCode,
        title: title.trim(),
        amount: computedNet,
        dpp_amount: parsedDpp,
        vat_in_amount: parsedVat,
        wht_amount: parsedWht,
        tax_scheme: derivedTaxScheme,
        vendor_name: vendorName.trim() || undefined,
        invoice_number: invoiceNumber.trim() || undefined,
        payment_source: paymentSource,
        settlement_mode: paymentSource === "ACCRUAL_2107" ? "ACCRUE_2107" : "IMMEDIATE_CASH",
        payment_method:
          paymentSource === "PETTY_CASH_1109"
            ? "PETTY CASH"
            : paymentSource === "ACCRUAL_2107"
              ? "ACCRUAL 2107"
              : "BANK TRANSFER",
        expense_date: expenseDate,
        posting_date: expenseDate,
        attachment_url: attachmentUrl.trim() || undefined,
        notes: notes.trim() || undefined,
        submit_mode: "DRAFTED",
      };

      const isEdit = Boolean(editingVoucher?.id);
      const endpoint = isEdit
        ? `/api/finance/opex/${encodeURIComponent(editingVoucher.id)}`
        : "/api/finance/opex";
      const res = await apiFetch(
        endpoint,
        {
          method: isEdit ? "PUT" : "POST",
          body: JSON.stringify(payload),
        },
        user?.username,
      );

      if (res.ok) {
        const readinessNote = !formReadiness.isReady
          ? ` (attach ${formReadiness.missingLabels.join(" & ")} before HR PIN authorization)`
          : "";
        showToast(
          isEdit
            ? `Voucher ${editingVoucher.expense_number} updated & queued as Draft${readinessNote}`
            : `Voucher ${res.data?.expense_number || ""} saved as Draft${readinessNote}`,
          "success",
        );
        resetForm();
        setActiveTab("QUEUE");
        fetchVouchers();
      } else {
        showToast(res.error || "Failed to save OPEX voucher", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Network error while saving voucher", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAuthorizeVoucher = async (pin: string) => {
    if (!selectedVoucherForAuth) return;
    setIsSubmitting(true);
    try {
      const digitalSig = `Digitally Authorized by ${user?.name || user?.username} (${user?.role}) on ${new Date().toISOString()}`;
      const res = await apiFetch(
        `/api/finance/opex/${encodeURIComponent(selectedVoucherForAuth.id)}/dept-authorize`,
        {
          method: "POST",
          body: JSON.stringify({
            pin,
            authorized_doc: digitalSig,
          }),
        },
        user?.username,
      );
      if (res.ok) {
        showToast(
          `Voucher ${selectedVoucherForAuth.expense_number} authorized & routed to Finance OPEX Hub`,
          "success",
        );
        setShowAuthorizeModal(false);
        setSelectedVoucherForAuth(null);
        fetchVouchers();
      } else {
        showToast(res.error || "Failed to authorize voucher", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error authorizing OPEX voucher", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReviseVoucher = async (note: string) => {
    if (!selectedVoucherForAuth || !note.trim()) return;
    setIsSubmitting(true);
    try {
      const res = await apiFetch(
        `/api/finance/opex/${encodeURIComponent(selectedVoucherForAuth.id)}/dept-revise`,
        {
          method: "POST",
          body: JSON.stringify({
            revision_note: note.trim(),
          }),
        },
        user?.username,
      );
      if (res.ok) {
        showToast(
          `Voucher ${selectedVoucherForAuth.expense_number} returned for revision`,
          "info",
        );
        setShowReviseModal(false);
        setSelectedVoucherForAuth(null);
        fetchVouchers();
      } else {
        showToast(res.error || "Failed to return voucher for revision", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error returning voucher for revision", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    try {
      const res = await apiFetch(
        `/api/finance/opex/${encodeURIComponent(confirmDelete.id)}`,
        { method: "DELETE" },
        user?.username,
      );
      if (res.ok) {
        showToast(`Draft ${confirmDelete.expense_number} deleted`, "success");
        setConfirmDelete(null);
        if (editingVoucher?.id === confirmDelete.id) {
          resetForm();
        }
        fetchVouchers();
      } else {
        showToast(res.error || "Failed to delete voucher draft", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error deleting voucher draft", "error");
    }
  };

  const filteredVouchers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((v) => {
      const st = String(v.status || "DRAFTED").toUpperCase();
      if (statusFilter === "CLOSED_VOID") {
        if (st !== "REJECTED" && st !== "VOIDED") return false;
      } else if (statusFilter !== "ALL" && st !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        String(v.expense_number || "").toLowerCase().includes(q) ||
        String(v.title || "").toLowerCase().includes(q) ||
        String(v.vendor_name || "").toLowerCase().includes(q) ||
        String(v.invoice_number || "").toLowerCase().includes(q) ||
        String(v.coa_code || "").toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, searchQuery]);

  const primaryTabs = useMemo(() => {
    const items: Array<{ id: "FORM" | "QUEUE"; label: string; count?: number }> = [];
    if (canSubmit) {
      items.push({
        id: "FORM",
        label: editingVoucher ? `Edit ${editingVoucher.expense_number}` : "Submit Voucher",
      });
    }
    items.push({
      id: "QUEUE",
      label: "Voucher Queue",
      count: requests.length,
    });
    return items;
  }, [canSubmit, editingVoucher, requests.length]);

  const selectedPeriodLabel = useMemo(() => {
    if (queuePeriod === "ALL") return "All Periods";
    return periodFilterOptions.find((o) => o.value === queuePeriod)?.label || queuePeriod;
  }, [queuePeriod, periodFilterOptions]);

  const viewingCanModify = useMemo(() => {
    if (!viewingVoucher || !canSubmit) return false;
    const isOwner =
      String(viewingVoucher.requested_by || "").trim().toLowerCase() ===
      String(user?.username || "").trim().toLowerCase();
    return !isStaff || isOwner;
  }, [viewingVoucher, canSubmit, isStaff, user?.username]);

  return (
    <div className="space-y-5 pb-20">
      {/* Clean Header — No Month Dropdown Clutter */}
      <PageHeader
        title="Operational"
        subtitle="HR direct operational expense vouchers, receipt verification & Finance GL handoff"
        icon={<Receipt className="w-5 h-5" />}
        actions={
          <Button
            size="icon-sm"
            variant="secondary"
            onClick={fetchVouchers}
            disabled={isLoading}
            title="Refresh Operational Vouchers"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
          </Button>
        }
      />

      {/* 4 Concise Hairline KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col justify-between shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-stone-500">Draft &amp; Revision</span>
            <FileEdit className="w-3.5 h-3.5 text-amber-600" />
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-stone-900 my-1">
            {summary.draft_and_revision_count || 0}
          </div>
          <div className="text-[11px] text-stone-500 font-mono tabular-nums">
            {summary.draft_count || 0} draft · {summary.revision_count || 0} revision
          </div>
        </div>

        <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col justify-between shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-stone-500">Pending Finance</span>
            <Clock className="w-3.5 h-3.5 text-stone-600" />
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-stone-900 my-1">
            {summary.pending_count || 0}
          </div>
          <div className="text-[11px] text-stone-500 font-mono tabular-nums truncate">
            {formatIDR(summary.pending_amount || 0)}
          </div>
        </div>

        <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col justify-between shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-stone-500">Approved &amp; Paid</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 my-1">
            {formatIDR(summary.approved_paid_amount || 0)}
          </div>
          <div className="text-[11px] text-stone-500 font-mono tabular-nums">
            {summary.approved_paid_count || 0} posted · {selectedPeriodLabel}
          </div>
        </div>

        <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col justify-between shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-stone-500">Accrued (2107)</span>
            <Wallet className="w-3.5 h-3.5 text-stone-500" />
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-stone-900 my-1">
            {formatIDR(summary.accrued_amount || 0)}
          </div>
          <div className="text-[11px] text-stone-500 font-mono tabular-nums">
            {summary.accrued_count || 0} open accruals
          </div>
        </div>
      </div>

      {/* Primary Segmented Navigation + Queue-Only Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          activeId={effectiveTab}
          onChange={(id) => setActiveTab(id)}
          items={primaryTabs}
        />

        {effectiveTab === "QUEUE" && (
          <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto justify-end">
            <div className="w-40">
              <Select
                value={queuePeriod}
                onChange={(e) => setQueuePeriod(e.target.value)}
                leftIcon={<Calendar className="w-3.5 h-3.5" />}
                options={periodFilterOptions}
                className="h-8 text-xs font-mono font-semibold"
              />
            </div>

            <div className="inline-flex items-center gap-0.5 p-1 bg-stone-100/90 border border-stone-200/80 rounded-xl overflow-x-auto max-w-full">
              {(
                [
                  { key: "ALL", label: "All" },
                  { key: "DRAFTED", label: "Drafted" },
                  { key: "REVISION", label: "Revision" },
                  { key: "PENDING_FINANCE", label: "Pending Finance" },
                  { key: "ACCRUED", label: "Accrued" },
                  { key: "APPROVED_PAID", label: "Paid" },
                  { key: "CLOSED_VOID", label: "Rejected / Void" },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setStatusFilter(item.key)}
                  className={cn(
                    "px-2.5 py-1 text-[11px] font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0",
                    statusFilter === item.key
                      ? "bg-stone-900 text-white"
                      : "text-stone-600 hover:text-stone-900",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="w-full sm:w-56">
              <Input
                type="text"
                placeholder="Search voucher, vendor, invoice, COA..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                leftIcon={<Search className="w-3.5 h-3.5" />}
                className="h-8 text-xs"
              />
            </div>
          </div>
        )}
      </div>

      {/* TAB 1: SUBMIT / EDIT OPEX VOUCHER (DEFAULT VIEW) */}
      {effectiveTab === "FORM" && canSubmit && (
        <form
          onSubmit={handleSubmitVoucher}
          className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 shadow-2xs space-y-5"
        >
          {/* Form Header + Governance Pipeline */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-stone-100">
            <div>
              <h2 className="text-sm font-bold text-stone-900">
                {editingVoucher
                  ? `Update Operational Voucher (${editingVoucher.expense_number})`
                  : "Direct Operational Expense Voucher"}
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-500 mt-1">
                <span>1. HR Draft</span>
                <span aria-hidden="true">→</span>
                <span>2. Receipt + Vendor &amp; HR Daily PIN</span>
                <span aria-hidden="true">→</span>
                <span>3. Finance GL &amp; Settlement</span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums text-stone-600 whitespace-nowrap">
              <span>HR Liability</span>
              <span aria-hidden="true" className="text-stone-300">·</span>
              <span className="font-bold text-stone-900">
                COA {coaCode} · {resolveCategoryMeta(category, coaCode).shortLabel}
              </span>
            </div>
          </div>

          {/* Quick-Fill Recurring Expense Templates (only shown when creating new voucher) */}
          {!editingVoucher && (
            <div className="flex flex-wrap items-center gap-2 pb-4 border-b border-stone-100">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-stone-400 mr-1">
                <Zap className="w-3.5 h-3.5 text-amber-600" />
                <span>Quick Fill:</span>
              </span>
              {RECURRING_OPEX_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => handleApplyTemplate(tpl)}
                  className="px-2.5 py-1 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 hover:border-stone-300 text-[11px] font-semibold text-stone-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          )}

          {/* Revision Notice Banner (when editing returned voucher) */}
          {editingVoucher?.status === "REVISION" && editingVoucher?.revision_note && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="text-xs text-rose-900 min-w-0">
                  <div className="font-bold">
                    Revision Required{" "}
                    {editingVoucher.revised_by ? `by @${editingVoucher.revised_by}` : ""}
                  </div>
                  <p className="text-rose-800 mt-0.5">{editingVoucher.revision_note}</p>
                </div>
              </div>
              <Button type="button" size="xs" variant="secondary" onClick={resetForm}>
                Cancel Edit
              </Button>
            </div>
          )}

          {/* Row 1: Category/COA, Receipt Date, Payment Source (3 balanced columns, HR enforced) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Select
              label="Expense Category & COA"
              value={category}
              onChange={(e) => handleCategoryChange(e.target.value)}
            >
              {OPERATIONAL_COA_LIST.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </Select>

            <Input
              label="Receipt / Invoice Date"
              type="date"
              required
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
              className="font-mono"
            />

            <Select
              label="Requested Payment Source"
              value={paymentSource}
              onChange={(e) =>
                setPaymentSource(
                  e.target.value as "BANK_1101" | "PETTY_CASH_1109" | "ACCRUAL_2107",
                )
              }
            >
              <option value="BANK_1101">1101 · Cash &amp; Bank</option>
              <option value="PETTY_CASH_1109">1109 · Petty Cash</option>
              <option value="ACCRUAL_2107">2107 · Month-End Accrual</option>
            </Select>
          </div>

          {/* Row 2: Title, Vendor, Invoice No. + Live Duplicate Guard */}
          <div className="space-y-3 pb-5 border-b border-stone-100">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="sm:col-span-2">
                <Input
                  label="Voucher Title / Purpose *"
                  type="text"
                  required
                  placeholder="e.g. Monthly Plant Electricity Bill / Fleet Fuel & Tolls"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <Input
                label="Vendor / Payee"
                type="text"
                placeholder="e.g. PT PLN, PDAM, Pertamina"
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                helperText="Required before HR PIN auth"
              />

              <Input
                label="Invoice / Receipt No."
                type="text"
                placeholder="e.g. INV-2026-1104"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                className="font-mono"
                error={duplicateConflict ? "Duplicate vendor + invoice" : undefined}
              />
            </div>

            {duplicateConflict && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-900">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Duplicate Billing Blocked</div>
                  <p className="text-rose-800 mt-0.5">
                    Vendor <strong>{duplicateConflict.vendor_name}</strong> with Invoice{" "}
                    <span className="font-mono font-bold">#{duplicateConflict.invoice_number}</span>{" "}
                    is already active under{" "}
                    <span className="font-mono font-bold">{duplicateConflict.expense_number}</span>{" "}
                    ({getStatusBadgeMeta(duplicateConflict.status).label}). Verify the invoice
                    number before submitting.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Row 3: Formatted IDR Currency Inputs & Tax Presets */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                Financial Amount &amp; Tax Split (IDR)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleApplyTaxPreset("NON_PKP")}
                  className="px-2 py-0.5 rounded-md border border-stone-200 bg-stone-50 hover:bg-stone-100 text-[11px] font-semibold text-stone-600 cursor-pointer transition-colors"
                >
                  Non-PKP (Clear Tax)
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyTaxPreset("VAT_11")}
                  className="px-2 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-mono font-semibold text-emerald-700 cursor-pointer transition-colors"
                >
                  +11% VAT
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyTaxPreset("PPH_23")}
                  className="px-2 py-0.5 rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100 text-[11px] font-mono font-semibold text-amber-800 cursor-pointer transition-colors"
                >
                  PPh 23 (-2%)
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyTaxPreset("PPH_4_2")}
                  className="px-2 py-0.5 rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100 text-[11px] font-mono font-semibold text-amber-800 cursor-pointer transition-colors"
                >
                  PPh 4(2) (-10%)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <CurrencyInput
                label="Base Amount / DPP (IDR) *"
                value={dppAmount || ""}
                onChange={(val) => setDppAmount(val)}
                placeholder="0"
              />

              <CurrencyInput
                label="Input VAT 11% (COA 1106)"
                value={vatInAmount || ""}
                onChange={(val) => setVatInAmount(val)}
                placeholder="0"
                error={vatExceedsLimit ? "Exceeds statutory limit (max 25% of DPP)" : undefined}
              />

              <CurrencyInput
                label="WHT 23 / 4(2) (COA 2108)"
                value={whtAmount || ""}
                onChange={(val) => setWhtAmount(val)}
                placeholder="0"
                error={whtExceedsDpp ? "WHT cannot exceed Base Amount (DPP)" : undefined}
              />
            </div>

            {/* Live Double-Entry GL Preview Bar */}
            <div className="p-3 rounded-xl bg-stone-50 border border-stone-200/80 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums text-stone-600">
                <span>
                  Dr {coaCode}:{" "}
                  <strong className="text-stone-900">{formatIDR(parsedDpp)}</strong>
                </span>
                {parsedVat > 0 && (
                  <span>
                    Dr 1106:{" "}
                    <strong className="text-emerald-700">+{formatIDR(parsedVat)}</strong>
                  </span>
                )}
                {parsedWht > 0 && (
                  <span>
                    Cr 2108:{" "}
                    <strong className="text-amber-700">-{formatIDR(parsedWht)}</strong>
                  </span>
                )}
                <span>
                  Cr {getSourceCreditCode(paymentSource)}
                </span>
              </div>
              <div className="font-mono tabular-nums text-stone-900">
                <span className="text-stone-500 font-sans mr-1.5">Net Payable:</span>
                <strong className="text-sm">{formatIDR(computedNet)}</strong>
              </div>
            </div>
          </div>

          {/* Row 4: Supporting Receipt Upload & Finance Notes */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-stone-100">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-stone-600">
                  Supporting Receipt / Invoice PDF
                </label>
                <span className="text-[10.5px] font-medium text-stone-400">
                  Required before HR PIN authorization
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <label className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-800 cursor-pointer transition-colors shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{isUploadingReceipt ? "Uploading..." : "Upload File"}</span>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    onChange={handleReceiptUpload}
                    disabled={isUploadingReceipt}
                    className="hidden"
                  />
                </label>
                <Input
                  type="text"
                  placeholder="Or paste receipt URL..."
                  value={attachmentUrl}
                  onChange={(e) => setAttachmentUrl(e.target.value)}
                  wrapperClassName="flex-1 min-w-[180px]"
                />
                {attachmentUrl && (
                  <div className="inline-flex items-center gap-1.5 shrink-0">
                    <a
                      href={attachmentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>View</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <button
                      type="button"
                      onClick={() => setAttachmentUrl("")}
                      className="p-1 rounded-md text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                      title="Remove attachment"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <Textarea
              label="Finance & Audit Notes"
              rows={2}
              placeholder="Billing period, vehicle plate/odometer, or emergency justification..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {/* Submit Footer with Readiness Indicator */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-stone-100">
            <div className="text-xs">
              {formReadiness.isReady ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Complete evidence attached — ready for HR Daily PIN authorization after draft save.</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Draft save allowed; missing{" "}
                    <strong>{formReadiness.missingLabels.join(" & ")}</strong> will be required
                    before HR PIN release.
                  </span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 ml-auto shrink-0">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={resetForm}
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
              >
                {editingVoucher ? "Cancel Edit" : "Reset"}
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                isLoading={isSubmitting}
                disabled={
                  isSubmitting ||
                  isUploadingReceipt ||
                  Boolean(duplicateConflict) ||
                  hasMathError
                }
              >
                {editingVoucher ? "Save & Resubmit Draft" : "Submit as Draft"}
              </Button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: VOUCHER QUEUE */}
      {effectiveTab === "QUEUE" && (
        <div className="bg-white border border-stone-200 rounded-2xl overflow-hidden shadow-2xs">
          <Table unbordered>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Voucher &amp; Date</TableHead>
                <TableHead>Category &amp; COA</TableHead>
                <TableHead>Description, Vendor &amp; Evidence</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="text-right">Amount (IDR)</TableHead>
                <TableHead className="text-center">Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableEmpty colSpan={7} message="Loading operational vouchers..." />
              ) : filteredVouchers.length === 0 ? (
                <TableEmpty
                  colSpan={7}
                  message={
                    searchQuery.trim() || statusFilter !== "ALL"
                      ? `No vouchers match the active filter (${selectedPeriodLabel}).`
                      : `No operational vouchers found for ${selectedPeriodLabel}.`
                  }
                  action={
                    canSubmit ? (
                      <Button
                        size="xs"
                        variant="primary"
                        onClick={() => {
                          resetForm();
                          setActiveTab("FORM");
                        }}
                      >
                        Create New Voucher
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                filteredVouchers.map((v) => {
                  const st = String(v.status || "DRAFTED").toUpperCase();
                  const catMeta = resolveCategoryMeta(v.category, v.coa_code);
                  const dppVal = Number(v.dpp_amount > 0 ? v.dpp_amount : v.amount) || 0;
                  const vatVal = Number(v.vat_in_amount || 0);
                  const whtVal = Number(v.wht_amount || 0);
                  const hasTaxSplit = vatVal > 0 || whtVal > 0;
                  const badgeMeta = getStatusBadgeMeta(st);
                  const readiness = getVoucherReadiness(v);

                  const isOwner =
                    String(v.requested_by || "").trim().toLowerCase() ===
                    String(user?.username || "").trim().toLowerCase();
                  const blockedByFourEyes = !isExec && isOwner;
                  const blockedByEvidence = !readiness.isReady;
                  const canModifyVoucher = canSubmit && (!isStaff || isOwner);

                  const authTooltip = blockedByFourEyes
                    ? "Four-eyes rule: voucher creator cannot self-authorize"
                    : blockedByEvidence
                      ? `Authorization locked: missing ${readiness.missingLabels.join(" & ")} (click Edit first)`
                      : "Authorize with Daily PIN & Route to Finance";

                  return (
                    <TableRow
                      key={v.id}
                      className={st === "VOIDED" ? "opacity-60 bg-stone-50/40" : undefined}
                    >
                      <TableCell className="whitespace-nowrap">
                        <div className="font-mono text-xs font-bold text-stone-900 tabular-nums">
                          {v.expense_number}
                        </div>
                        <div className="text-[11px] font-mono text-stone-400 tabular-nums mt-0.5">
                          {v.expense_date || v.posting_date || v.period_key}
                        </div>
                      </TableCell>

                      <TableCell className="whitespace-nowrap">
                        <div className="text-xs font-semibold text-stone-800">
                          {catMeta.shortLabel}
                        </div>
                        <div className="text-[11px] font-mono text-stone-500 mt-0.5">
                          COA {v.coa_code || catMeta.code}
                        </div>
                      </TableCell>

                      <TableCell className="max-w-sm">
                        <div
                          className="text-xs font-semibold text-stone-900 truncate"
                          title={v.title}
                        >
                          {v.title}
                        </div>
                        <div className="text-[11px] text-stone-500 mt-0.5 flex items-center gap-2 flex-wrap">
                          {v.vendor_name ? (
                            <span className="truncate">{v.vendor_name}</span>
                          ) : (
                            <span className="text-amber-700 font-medium">Missing Vendor</span>
                          )}
                          {v.invoice_number && (
                            <span className="font-mono">#{v.invoice_number}</span>
                          )}
                          {v.journal_entry_number && (
                            <span className="font-mono text-emerald-700 font-semibold">
                              GL {v.journal_entry_number}
                            </span>
                          )}
                          {v.attachment_url ? (
                            <a
                              href={v.attachment_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium shrink-0"
                            >
                              <Paperclip className="w-3 h-3" />
                              <span>Receipt</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          ) : (
                            (st === "DRAFTED" || st === "REVISION") && (
                              <span className="inline-flex items-center gap-1 text-amber-700 font-medium shrink-0">
                                <AlertTriangle className="w-3 h-3" />
                                <span>Missing Receipt</span>
                              </span>
                            )
                          )}
                        </div>
                        {st === "REVISION" && v.revision_note && (
                          <div
                            className="text-[11px] text-rose-700 font-medium mt-1 truncate"
                            title={v.revision_note}
                          >
                            Revision: {v.revision_note}
                          </div>
                        )}
                        {(v.rejection_reason || v.void_reason) && (
                          <div
                            className="text-[11px] text-rose-700 mt-1 truncate"
                            title={v.rejection_reason || v.void_reason}
                          >
                            {v.rejection_reason || v.void_reason}
                          </div>
                        )}
                      </TableCell>

                      <TableCell className="text-xs font-mono text-stone-600 whitespace-nowrap">
                        {getSourceLabel(v.payment_source)}
                      </TableCell>

                      <TableCell className="text-right font-mono tabular-nums whitespace-nowrap">
                        <div
                          className={cn(
                            "text-xs font-bold",
                            st === "VOIDED" ? "line-through text-stone-400" : "text-stone-900",
                          )}
                        >
                          {formatIDR(v.amount || 0)}
                        </div>
                        {hasTaxSplit && (
                          <div className="text-[10px] text-stone-400 mt-0.5">
                            Base {formatIDR(dppVal)}
                            {vatVal > 0 ? ` · VAT ${formatIDR(vatVal)}` : ""}
                            {whtVal > 0 ? ` · WHT ${formatIDR(whtVal)}` : ""}
                          </div>
                        )}
                      </TableCell>

                      <TableCell className="text-center whitespace-nowrap">
                        <Badge variant={badgeMeta.variant} size="sm">
                          {badgeMeta.label}
                        </Badge>
                      </TableCell>

                      <TableCell className="text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="icon-xs"
                            variant="secondary"
                            onClick={() => setViewingVoucher(v)}
                            title="Inspect & Print Official Voucher"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </Button>

                          {st === "DRAFTED" && canAuthorize && (
                            <>
                              <Button
                                size="xs"
                                action="authorize"
                                disabled={blockedByFourEyes || blockedByEvidence}
                                onClick={() => {
                                  if (blockedByFourEyes || blockedByEvidence) return;
                                  setSelectedVoucherForAuth(v);
                                  setShowAuthorizeModal(true);
                                }}
                                title={authTooltip}
                              >
                                Authorize
                              </Button>
                              <Button
                                size="icon-xs"
                                action="revise"
                                onClick={() => {
                                  setSelectedVoucherForAuth(v);
                                  setShowReviseModal(true);
                                }}
                                title="Return for Revision"
                              />
                            </>
                          )}

                          {st === "DRAFTED" && canModifyVoucher && (
                            <Button
                              size="xs"
                              variant="secondary"
                              onClick={() => handleStartEdit(v)}
                            >
                              Edit
                            </Button>
                          )}

                          {st === "REVISION" && canModifyVoucher && (
                            <Button
                              size="xs"
                              variant="primary"
                              onClick={() => handleStartEdit(v)}
                            >
                              Edit &amp; Resubmit
                            </Button>
                          )}

                          {(st === "DRAFTED" || st === "REVISION") && canModifyVoucher && (
                            <Button
                              size="icon-xs"
                              action="delete"
                              onClick={() => setConfirmDelete(v)}
                              title="Delete Draft"
                            />
                          )}

                          <Button
                            size="icon-xs"
                            variant="ghost"
                            onClick={() =>
                              shareToForum(
                                "OPEX Voucher",
                                v.id,
                                `${v.expense_number} · ${v.title}`,
                                `Operational OPEX Voucher ${v.expense_number} (${v.coa_code}) valued at ${formatIDR(v.amount || 0)} — Status: ${badgeMeta.label}`,
                                { status: st, amount: v.amount },
                              )
                            }
                            title="Share via Message"
                          >
                            <Share2 className="w-3.5 h-3.5 text-stone-500" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Departmental PIN Authorization Modal */}
      <AuthorizeDocModal
        isOpen={showAuthorizeModal && !!selectedVoucherForAuth}
        onClose={() => {
          setShowAuthorizeModal(false);
          setSelectedVoucherForAuth(null);
        }}
        docType="OPEX Voucher"
        docNumber={selectedVoucherForAuth?.expense_number || ""}
        docId={selectedVoucherForAuth?.id}
        subtitle="HR DEPARTMENTAL PIN AUTHORIZATION"
        status={selectedVoucherForAuth?.status || "DRAFTED"}
        partnerLabel="Vendor / Payee"
        partnerName={selectedVoucherForAuth?.vendor_name || "Human Resources"}
        projectName={selectedVoucherForAuth?.title}
        amount={selectedVoucherForAuth?.amount}
        isSubmitting={isSubmitting}
        onAuthorize={handleAuthorizeVoucher}
        submitLabel="Authorize & Route to Finance"
      />

      {/* Departmental Revision Modal */}
      <ReviseDocModal
        isOpen={showReviseModal && !!selectedVoucherForAuth}
        onClose={() => {
          setShowReviseModal(false);
          setSelectedVoucherForAuth(null);
        }}
        docType="OPEX Voucher"
        docNumber={selectedVoucherForAuth?.expense_number || ""}
        subtitle="RETURN OPEX VOUCHER FOR REVISION"
        status={selectedVoucherForAuth?.status || "DRAFTED"}
        partnerLabel="Vendor / Payee"
        partnerName={selectedVoucherForAuth?.vendor_name || "Human Resources"}
        projectName={selectedVoucherForAuth?.title}
        amount={selectedVoucherForAuth?.amount}
        isSubmitting={isSubmitting}
        onRevise={handleReviseVoucher}
      />

      {/* Official Inspection & Printable A4 Voucher Modal */}
      <OperationalVoucherModal
        voucher={viewingVoucher}
        onClose={() => setViewingVoucher(null)}
        onEdit={handleStartEdit}
        canModify={viewingCanModify}
      />

      {/* Delete Draft Confirmation Modal */}
      <ConfirmModal
        isOpen={!!confirmDelete}
        title="Delete OPEX Draft?"
        message={`Are you sure you want to permanently remove ${confirmDelete?.expense_number || "this draft"}?`}
        confirmText="Delete Draft"
        variant="destructive"
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
