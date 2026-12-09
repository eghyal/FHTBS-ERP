import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Zap,
  AlertTriangle,
  Users,
  CheckCircle2,
  XCircle,
  ClipboardCheck,
  Calendar,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Paperclip,
  ExternalLink,
  Coins,
  Search,
  Wallet,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { Modal } from "@/components/ui/Modal";
import { AuthorizeDocModal } from "@/components/erp/AuthorizeDocModal";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
} from "@/components/ui/Table";
import { cn, formatIDR } from "@/utils/format";
import {
  getCurrentPeriodKey,
  getTodayIso,
  getPeriodOptions,
  getSourceLabel,
} from "@/utils/periodHelpers";

const OPEX_CATEGORY_TO_COA: Record<string, { code: string; shortLabel: string; label: string }> = {
  UTILITIES: {
    code: "6104",
    shortLabel: "Utilities",
    label: "6104 · Utilities (Power, Water & Internet)",
  },
  UNEXPECTED: {
    code: "6105",
    shortLabel: "Unexpected",
    label: "6105 · Unexpected & Emergency Expenses",
  },
  TRANSPORTATION: {
    code: "6103",
    shortLabel: "Logistics",
    label: "6103 · Fuel, Tolls, Parking & Logistics",
  },
  CONSUMABLE: {
    code: "6102",
    shortLabel: "General Ops",
    label: "6102 · General Ops, Consumables & HSE",
  },
  MAINTENANCE: {
    code: "6106",
    shortLabel: "Maintenance",
    label: "6106 · Machinery & Tooling Maintenance",
  },
  TOOLING: {
    code: "6106",
    shortLabel: "Maintenance",
    label: "6106 · Machinery & Tooling Maintenance",
  },
  INFRASTRUCTURE: {
    code: "6106",
    shortLabel: "Maintenance",
    label: "6106 · Machinery & Tooling Maintenance",
  },
  RND: {
    code: "6107",
    shortLabel: "R&D / Lab",
    label: "6107 · R&D & Lab Testing",
  },
  SPECIAL_DESIGN: {
    code: "6107",
    shortLabel: "R&D / Lab",
    label: "6107 · R&D & Lab Testing",
  },
  OTHERS: {
    code: "6102",
    shortLabel: "General Ops",
    label: "6102 · General & Miscellaneous Ops",
  },
};

const COA_OPTIONS = [
  { code: "6104", label: "6104 · Utilities (Power, Water & Internet)" },
  { code: "6105", label: "6105 · Unexpected & Emergency Expenses" },
  { code: "6103", label: "6103 · Fuel, Tolls, Parking & Logistics" },
  { code: "6102", label: "6102 · General Ops, Consumables & HSE" },
  { code: "6106", label: "6106 · Machinery & Tooling Maintenance" },
  { code: "6107", label: "6107 · R&D & Lab Testing" },
];

function resolveCoaCodeFromCat(cat?: string, existingCoa?: string): string {
  if (existingCoa && /^610[1-7]$/.test(existingCoa)) return existingCoa;
  return OPEX_CATEGORY_TO_COA[String(cat || "").toUpperCase()]?.code || "6102";
}

interface OpexAndStoHubProps {
  onRefreshAnalytics?: () => void;
}

export const OpexAndStoHub: React.FC<OpexAndStoHubProps> = ({
  onRefreshAnalytics,
}) => {
  const { user, requireDailyPin } = useAuth();
  const { showToast } = useToast();

  const [periodKey, setPeriodKey] = useState<string>(getCurrentPeriodKey());
  const [opexData, setOpexData] = useState<any>(null);
  const [stoSessions, setStoSessions] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  // Clean Hub View & Filtering
  const [activeHubTab, setActiveHubTab] = useState<"VOUCHERS" | "COMMITMENTS" | "TREASURY">(
    "VOUCHERS"
  );
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | "PENDING_FINANCE" | "ACCRUED" | "APPROVED_PAID"
  >("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Modal 1: Authorize / Accrue Pending OPEX
  const [selectedOpexForAuth, setSelectedOpexForAuth] = useState<any>(null);
  const [authCoaCode, setAuthCoaCode] = useState<string>("6104");
  const [authPostingDate, setAuthPostingDate] = useState<string>(getTodayIso);
  const [authPaymentSource, setAuthPaymentSource] = useState<
    "BANK_1101" | "PETTY_CASH_1109" | "ACCRUAL_2107"
  >("BANK_1101");
  const [authPin, setAuthPin] = useState<string>("");
  const [isAuthorizingOpex, setIsAuthorizingOpex] = useState<boolean>(false);

  // Modal 2: Return for HR Revision or Reject Pending OPEX
  const [selectedOpexForReject, setSelectedOpexForReject] = useState<any>(null);
  const [rejectMode, setRejectMode] = useState<"RETURN_REVISION" | "REJECT">("RETURN_REVISION");
  const [rejectReason, setRejectReason] = useState<string>("");
  const [rejectPin, setRejectPin] = useState<string>("");
  const [isRejectingOpex, setIsRejectingOpex] = useState<boolean>(false);

  // Modal 4: Settle Accrued OPEX (Dr 2107 / Cr 1101 or 1109)
  const [selectedOpexForSettle, setSelectedOpexForSettle] = useState<any>(null);
  const [settleSource, setSettleSource] = useState<"BANK_1101" | "PETTY_CASH_1109">("BANK_1101");
  const [settleDate, setSettleDate] = useState<string>(getTodayIso);
  const [settleNotes, setSettleNotes] = useState<string>("");
  const [settlePin, setSettlePin] = useState<string>("");
  const [isSettlingOpex, setIsSettlingOpex] = useState<boolean>(false);

  // Modal 5: Void & Reversal OPEX
  const [selectedOpexForVoid, setSelectedOpexForVoid] = useState<any>(null);
  const [voidDate, setVoidDate] = useState<string>(getTodayIso);
  const [voidReason, setVoidReason] = useState<string>("");
  const [voidPin, setVoidPin] = useState<string>("");
  const [isVoidingOpex, setIsVoidingOpex] = useState<boolean>(false);

  // STO Authorization
  const [selectedStoForAuth, setSelectedStoForAuth] = useState<any>(null);
  const [isAuthorizingSto, setIsAuthorizingSto] = useState<boolean>(false);
  const [expandedStoId, setExpandedStoId] = useState<string | null>(null);

  const userRole = String(user?.role || "").toUpperCase();
  const userLevel = String(user?.level || "").toUpperCase();
  const canAuthorizeFinance =
    ["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE"].includes(
      userRole
    ) ||
    userLevel === "SUPER_ADMIN" ||
    (userRole === "FINANCE" && ["MANAGER", "SUPERVISOR"].includes(userLevel));

  const fetchHubData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [opexRes, stoRes] = await Promise.all([
        apiFetch(
          `/api/finance/opex?period_key=${encodeURIComponent(periodKey)}`,
          {},
          user?.username
        ),
        apiFetch(
          `/api/inventory/sto?period_key=${encodeURIComponent(periodKey)}`,
          {},
          user?.username
        ),
      ]);

      if (opexRes.ok && opexRes.data) {
        setOpexData(opexRes.data);
      }
      if (stoRes.ok && stoRes.data) {
        setStoSessions(
          Array.isArray(stoRes.data.sessions) ? stoRes.data.sessions : []
        );
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  }, [periodKey, user?.username]);

  useEffect(() => {
    fetchHubData();
  }, [fetchHubData]);

  const openAuthModal = (item: any) => {
    if (!requireDailyPin("OPEX Authorization")) return;
    setSelectedOpexForAuth(item);
    setAuthCoaCode(resolveCoaCodeFromCat(item.category, item.coa_code));
    setAuthPostingDate(item.posting_date || item.expense_date || getTodayIso());
    const src = String(item.payment_source || "").toUpperCase();
    setAuthPaymentSource(
      src === "PETTY_CASH_1109"
        ? "PETTY_CASH_1109"
        : src === "ACCRUAL_2107"
          ? "ACCRUAL_2107"
          : "BANK_1101"
    );
    setAuthPin("");
  };

  const handleConfirmAuthorizeOpex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOpexForAuth) return;
    if (!requireDailyPin("OPEX Authorization")) return;
    if (!/^\d{6}$/.test(authPin.trim())) {
      showToast("Please enter a valid 6-digit Daily Auth PIN.", "error");
      return;
    }
    setIsAuthorizingOpex(true);
    try {
      const isAccrual = authPaymentSource === "ACCRUAL_2107";
      const res = await apiFetch(
        `/api/finance/opex/${encodeURIComponent(selectedOpexForAuth.id)}/authorize`,
        {
          method: "POST",
          body: JSON.stringify({
            action: "APPROVE",
            pin: authPin.trim(),
            coa_code: authCoaCode,
            posting_date: authPostingDate,
            payment_source: authPaymentSource,
            settlement_mode: isAccrual ? "ACCRUE_2107" : "IMMEDIATE_CASH",
            payment_method:
              authPaymentSource === "PETTY_CASH_1109"
                ? "PETTY CASH"
                : isAccrual
                  ? "ACCRUAL 2107"
                  : "BANK TRANSFER",
          }),
        },
        user?.username
      );
      if (res.ok) {
        showToast(
          isAccrual
            ? `OPEX ${selectedOpexForAuth.expense_number} accrued (2107) · GL ${res.data?.journal_entry_number || ""}`
            : `OPEX ${selectedOpexForAuth.expense_number} disbursed & posted to GL ${res.data?.journal_entry_number || ""}`,
          "success"
        );
        setSelectedOpexForAuth(null);
        setAuthPin("");
        fetchHubData();
        if (onRefreshAnalytics) onRefreshAnalytics();
      } else {
        showToast(res.error || "Failed to authorize OPEX", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Network error while authorizing OPEX", "error");
    } finally {
      setIsAuthorizingOpex(false);
    }
  };

  const handleConfirmRejectOpex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOpexForReject) return;
    if (rejectReason.trim().length < 3) {
      showToast(
        rejectMode === "RETURN_REVISION"
          ? "Revision note must be at least 3 characters."
          : "Rejection reason must be at least 3 characters.",
        "error"
      );
      return;
    }
    if (rejectMode === "REJECT") {
      if (!requireDailyPin("OPEX Rejection")) return;
      if (!/^\d{6}$/.test(rejectPin.trim())) {
        showToast("Please enter a valid 6-digit Daily Auth PIN.", "error");
        return;
      }
    }
    setIsRejectingOpex(true);
    try {
      const payload =
        rejectMode === "RETURN_REVISION"
          ? {
              action: "RETURN_REVISION",
              revision_note: rejectReason.trim(),
            }
          : {
              action: "REJECT",
              pin: rejectPin.trim(),
              rejection_reason: rejectReason.trim(),
            };
      const res = await apiFetch(
        `/api/finance/opex/${encodeURIComponent(selectedOpexForReject.id)}/authorize`,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
        user?.username
      );
      if (res.ok) {
        showToast(
          rejectMode === "RETURN_REVISION"
            ? `Voucher ${selectedOpexForReject.expense_number} returned to HR Operational for revision`
            : `Voucher ${selectedOpexForReject.expense_number} permanently rejected`,
          "info"
        );
        setSelectedOpexForReject(null);
        setRejectReason("");
        setRejectPin("");
        fetchHubData();
        if (onRefreshAnalytics) onRefreshAnalytics();
      } else {
        showToast(res.error || "Failed to process OPEX return/rejection", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Network error while processing OPEX voucher", "error");
    } finally {
      setIsRejectingOpex(false);
    }
  };

  const handleConfirmSettleOpex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOpexForSettle) return;
    if (!requireDailyPin("OPEX Settlement")) return;
    if (!/^\d{6}$/.test(settlePin.trim())) {
      showToast("Please enter a valid 6-digit Daily Auth PIN.", "error");
      return;
    }
    setIsSettlingOpex(true);
    try {
      const res = await apiFetch(
        `/api/finance/opex/${encodeURIComponent(selectedOpexForSettle.id)}/settle`,
        {
          method: "POST",
          body: JSON.stringify({
            pin: settlePin.trim(),
            payment_source: settleSource,
            posting_date: settleDate,
            notes: settleNotes.trim(),
          }),
        },
        user?.username
      );
      if (res.ok) {
        showToast(
          `Accrual ${selectedOpexForSettle.expense_number} settled · GL ${res.data?.settled_journal_number || ""}`,
          "success"
        );
        setSelectedOpexForSettle(null);
        setSettlePin("");
        setSettleNotes("");
        fetchHubData();
        if (onRefreshAnalytics) onRefreshAnalytics();
      } else {
        showToast(res.error || "Failed to settle accrued OPEX", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Network error while settling accrual", "error");
    } finally {
      setIsSettlingOpex(false);
    }
  };

  const handleConfirmVoidOpex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOpexForVoid) return;
    if (voidReason.trim().length < 5) {
      showToast("Void reason must be at least 5 characters.", "error");
      return;
    }
    if (!requireDailyPin("OPEX Void")) return;
    if (!/^\d{6}$/.test(voidPin.trim())) {
      showToast("Please enter a valid 6-digit Daily Auth PIN.", "error");
      return;
    }
    setIsVoidingOpex(true);
    try {
      const res = await apiFetch(
        `/api/finance/opex/${encodeURIComponent(selectedOpexForVoid.id)}/void`,
        {
          method: "POST",
          body: JSON.stringify({
            pin: voidPin.trim(),
            void_reason: voidReason.trim(),
            void_date: voidDate,
          }),
        },
        user?.username
      );
      if (res.ok) {
        showToast(
          `OPEX ${selectedOpexForVoid.expense_number} voided & reversed (${res.data?.reversal_journal_number || ""})`,
          "success"
        );
        setSelectedOpexForVoid(null);
        setVoidPin("");
        setVoidReason("");
        fetchHubData();
        if (onRefreshAnalytics) onRefreshAnalytics();
      } else {
        showToast(res.error || "Failed to void OPEX voucher", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Network error while voiding OPEX", "error");
    } finally {
      setIsVoidingOpex(false);
    }
  };

  const handleAuthorizeSto = async (submittedPin: string) => {
    if (!selectedStoForAuth) return;
    if (!requireDailyPin("STO Authorization")) return;
    if (!/^\d{6}$/.test(submittedPin.trim())) {
      showToast("Please enter a valid 6-digit Daily Auth PIN.", "error");
      return;
    }
    setIsAuthorizingSto(true);
    try {
      const res = await apiFetch(
        `/api/inventory/sto/${encodeURIComponent(selectedStoForAuth.id)}/authorize`,
        {
          method: "POST",
          body: JSON.stringify({
            action: "AUTHORIZE",
            pin: submittedPin,
          }),
        },
        user?.username
      );
      if (res.ok) {
        showToast(
          `STO ${selectedStoForAuth.sto_number} authorized. Inventory balances and GL adjusted.`,
          "success"
        );
        setSelectedStoForAuth(null);
        fetchHubData();
        if (onRefreshAnalytics) onRefreshAnalytics();
      } else {
        showToast(res.error || "Failed to authorize STO session", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Network error while authorizing STO", "error");
    } finally {
      setIsAuthorizingSto(false);
    }
  };

  const handleRejectSto = async (sto: any) => {
    try {
      const res = await apiFetch(
        `/api/inventory/sto/${encodeURIComponent(sto.id)}/authorize`,
        {
          method: "POST",
          body: JSON.stringify({
            action: "REJECT",
            rejection_reason: "Please re-verify physical warehouse stock counts.",
          }),
        },
        user?.username
      );
      if (res.ok) {
        showToast(`STO ${sto.sto_number} returned to Warehouse`, "info");
        fetchHubData();
      } else {
        showToast(res.error || "Failed to return STO session", "error");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const summary = opexData?.summary || {
    payroll_opex: 0,
    utilities: 0,
    unexpected: 0,
    logistics: 0,
    maintenance: 0,
    rnd: 0,
    consumable: 0,
    others: 0,
    pending_count: 0,
    pending_amount: 0,
    accrued_count: 0,
    accrued_amount: 0,
    total_approved_opex: 0,
    po_commitment_total: 0,
    gl_bank_1101: 0,
    gl_petty_cash_1109: 0,
    gl_accrued_2107: 0,
    gl_vat_in_1106: 0,
    gl_wht_2108: 0,
  };
  const payrollSync = opexData?.payroll_sync || null;
  const requests = Array.isArray(opexData?.requests) ? opexData.requests : [];
  const linkedPoCommitments = Array.isArray(opexData?.linked_po_commitments)
    ? opexData.linked_po_commitments
    : [];

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((req: any) => {
      const st = String(req.status || "PENDING_FINANCE").toUpperCase();
      if (statusFilter !== "ALL" && st !== statusFilter) return false;
      if (!q) return true;
      return (
        String(req.expense_number || "").toLowerCase().includes(q) ||
        String(req.title || "").toLowerCase().includes(q) ||
        String(req.vendor_name || "").toLowerCase().includes(q) ||
        String(req.department || "").toLowerCase().includes(q) ||
        String(req.coa_code || "").toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, searchQuery]);

  const utilitiesAndFleetTotal =
    Number(summary.utilities || 0) + Number(summary.logistics || 0);
  const plantAndGeneralTotal =
    Number(summary.unexpected || 0) +
    Number(summary.maintenance || 0) +
    Number(summary.rnd || 0) +
    Number(summary.consumable || 0) +
    Number(summary.others || 0);

  return (
    <div className="space-y-4">
      {/* 1. OPERATIONAL EXPENSE (OPEX) HUB */}
      <div className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 shadow-2xs space-y-5">
        {/* Clean ERP Section Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-stone-100 pb-4">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-stone-100 border border-stone-200 flex items-center justify-center text-stone-800 shrink-0">
              <Zap className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-stone-900 tracking-tight">
                  Operational Expense (OPEX) Hub
                </h3>
                {(summary.pending_count > 0 || summary.accrued_count > 0) && (
                  <span className="text-xs font-medium text-stone-500 font-mono tabular-nums">
                    {summary.pending_count > 0 && (
                      <span className="text-amber-700 font-semibold">
                        {summary.pending_count} pending
                      </span>
                    )}
                    {summary.pending_count > 0 && summary.accrued_count > 0 && " · "}
                    {summary.accrued_count > 0 && (
                      <span className="text-stone-700 font-semibold">
                        {summary.accrued_count} accrued
                      </span>
                    )}
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                Direct departmental vouchers, tax splits, and period accrual control.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="w-44">
              <Select
                value={periodKey}
                onChange={(e) => setPeriodKey(e.target.value)}
                leftIcon={<Calendar className="w-3.5 h-3.5" />}
                options={getPeriodOptions()}
                className="h-8 text-xs font-mono font-semibold"
              />
            </div>
            <Button
              size="icon-sm"
              variant="secondary"
              onClick={fetchHubData}
              disabled={isLoading}
              title="Refresh OPEX & STO"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
            </Button>
          </div>
        </div>

        {/* 4 Concise Hairline KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="border border-stone-200/90 rounded-xl p-3.5 flex flex-col justify-between bg-stone-50/40">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-stone-500">
                Payroll OPEX (6101)
              </span>
              <Users className="w-3.5 h-3.5 text-stone-400" />
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-stone-900 my-1.5">
              {formatIDR(summary.payroll_opex || 0)}
            </div>
            <div className="text-[11px] text-stone-500 truncate font-mono">
              {payrollSync?.voucher_number ||
                payrollSync?.requisition_number ||
                "Synced from Payroll"}
            </div>
          </div>

          <div className="border border-stone-200/90 rounded-xl p-3.5 flex flex-col justify-between bg-stone-50/40">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-stone-500">
                Utilities &amp; Logistics
              </span>
              <Zap className="w-3.5 h-3.5 text-stone-400" />
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-stone-900 my-1.5">
              {formatIDR(utilitiesAndFleetTotal)}
            </div>
            <div className="text-[11px] text-stone-500 truncate">
              COA 6103–6104 · Power, water &amp; fleet
            </div>
          </div>

          <div className="border border-stone-200/90 rounded-xl p-3.5 flex flex-col justify-between bg-stone-50/40">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-stone-500">
                Plant, R&amp;D &amp; Unexpected
              </span>
              <AlertTriangle className="w-3.5 h-3.5 text-stone-400" />
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-stone-900 my-1.5">
              {formatIDR(plantAndGeneralTotal)}
            </div>
            <div className="text-[11px] text-stone-500 truncate">
              COA 6102, 6105–6107 · Ops &amp; R&amp;D
            </div>
          </div>

          <div className="border border-stone-200/90 rounded-xl p-3.5 flex flex-col justify-between bg-white">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-stone-500">
                Period Realized ({periodKey})
              </span>
              <Wallet className="w-3.5 h-3.5 text-emerald-600" />
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-emerald-700 my-1.5">
              {formatIDR(summary.total_approved_opex || 0)}
            </div>
            <div className="text-[11px] text-stone-500 font-mono tabular-nums truncate">
              Pending {formatIDR(summary.pending_amount || 0)}
            </div>
          </div>
        </div>

        {/* Clean Segmented Workspace Bar + Filter Controls */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1">
          <div className="inline-flex items-center gap-1 p-1 bg-stone-100 border border-stone-200/70 rounded-xl w-fit">
            <button
              type="button"
              onClick={() => setActiveHubTab("VOUCHERS")}
              className={cn(
                "px-3 py-1.5 text-xs font-bold uppercase tracking-wider rounded-lg transition-all cursor-pointer whitespace-nowrap",
                activeHubTab === "VOUCHERS"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900"
              )}
            >
              VOUCHERS{" "}
              <span className="font-mono tabular-nums text-[11px] text-stone-400 ml-1">
                {requests.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveHubTab("COMMITMENTS")}
              className={cn(
                "px-3 py-1.5 text-xs font-bold uppercase tracking-wider rounded-lg transition-all cursor-pointer whitespace-nowrap",
                activeHubTab === "COMMITMENTS"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900"
              )}
            >
              PO COMMITMENTS{" "}
              <span className="font-mono tabular-nums text-[11px] text-stone-400 ml-1">
                {linkedPoCommitments.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveHubTab("TREASURY")}
              className={cn(
                "px-3 py-1.5 text-xs font-bold uppercase tracking-wider rounded-lg transition-all cursor-pointer whitespace-nowrap",
                activeHubTab === "TREASURY"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900"
              )}
            >
              GL TREASURY &amp; TAX
            </button>
          </div>

          {activeHubTab === "VOUCHERS" && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-0.5 p-1 bg-stone-50 border border-stone-200 rounded-xl">
                {(
                  [
                    { key: "ALL", label: "All" },
                    { key: "PENDING_FINANCE", label: "Pending" },
                    { key: "ACCRUED", label: "Accrued" },
                    { key: "APPROVED_PAID", label: "Paid" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setStatusFilter(item.key)}
                    className={cn(
                      "px-2.5 py-1 text-[11px] font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap",
                      statusFilter === item.key
                        ? "bg-stone-900 text-white"
                        : "text-stone-600 hover:text-stone-900"
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="w-52">
                <Input
                  type="text"
                  placeholder="Search voucher, vendor, COA..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  leftIcon={<Search className="w-3.5 h-3.5" />}
                  className="h-8 text-xs"
                />
              </div>
            </div>
          )}
        </div>

        {/* TAB 1: DIRECT OPEX VOUCHERS TABLE */}
        {activeHubTab === "VOUCHERS" && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Voucher</TableHead>
                <TableHead>Department &amp; COA</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="text-right">Amount (IDR)</TableHead>
                <TableHead className="text-center">Status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {statusFilter === "ALL" &&
                !searchQuery.trim() &&
                payrollSync &&
                (payrollSync.opex_salary_cost > 0 || payrollSync.total_gross > 0) && (
                  <TableRow className="bg-stone-50/60">
                    <TableCell className="whitespace-nowrap">
                      <div className="font-mono text-xs font-bold text-stone-900 tabular-nums">
                        {payrollSync.voucher_number ||
                          payrollSync.requisition_number ||
                          `PRQ-${periodKey}`}
                      </div>
                      <div className="text-[11px] font-mono text-stone-400 tabular-nums">
                        {periodKey}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="text-xs font-semibold text-stone-800">HR &amp; Payroll</div>
                      <div className="text-[11px] font-mono text-stone-500">COA 6101 · Salary</div>
                    </TableCell>
                    <TableCell>
                      <div className="text-xs font-semibold text-stone-900">
                        Operational Payroll Sync ({payrollSync.headcount || 0} Employees)
                      </div>
                      <div className="text-[11px] text-stone-500">
                        Automated PRq → PDV disbursement
                      </div>
                    </TableCell>
                    <TableCell className="text-xs font-mono text-stone-600 whitespace-nowrap">
                      Bank (1101)
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums text-xs font-bold text-stone-900 whitespace-nowrap">
                      {formatIDR(payrollSync.opex_salary_cost || 0)}
                    </TableCell>
                    <TableCell className="text-center whitespace-nowrap">
                      <Badge
                        variant={payrollSync.payroll_status === "PAID" ? "success" : "warning"}
                        size="sm"
                      >
                        {payrollSync.payroll_status === "PAID" ? "Paid" : payrollSync.prq_status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <span className="text-[11px] font-mono text-stone-400">
                        Auto-Synced
                      </span>
                    </TableCell>
                  </TableRow>
                )}

              {filteredRequests.length === 0 &&
              (!payrollSync ||
                (payrollSync.opex_salary_cost || 0) === 0 ||
                statusFilter !== "ALL" ||
                Boolean(searchQuery.trim())) ? (
                <TableEmpty
                  colSpan={7}
                  message={`No OPEX vouchers found for ${periodKey}.`}
                />
              ) : (
                filteredRequests.map((req: any) => {
                  const coaCode = resolveCoaCodeFromCat(req.category, req.coa_code);
                  const catMeta = OPEX_CATEGORY_TO_COA[String(req.category || "").toUpperCase()];
                  const dppVal = Number(req.dpp_amount > 0 ? req.dpp_amount : req.amount) || 0;
                  const vatVal = Number(req.vat_in_amount || 0);
                  const whtVal = Number(req.wht_amount || 0);
                  const hasTaxSplit = vatVal > 0 || whtVal > 0;

                  const subMeta = [
                    req.vendor_name || null,
                    req.invoice_number ? `#${req.invoice_number}` : null,
                    req.dept_authorized_by ? `HR Auth @${req.dept_authorized_by}` : null,
                    req.journal_entry_number ? `GL ${req.journal_entry_number}` : null,
                    req.settled_journal_number ? `Settled ${req.settled_journal_number}` : null,
                    req.reversal_journal_number ? `Rev ${req.reversal_journal_number}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ");

                  const statusLabel =
                    req.status === "APPROVED_PAID"
                      ? "Paid"
                      : req.status === "ACCRUED"
                        ? "Accrued"
                        : req.status === "PENDING_FINANCE"
                          ? "Pending"
                          : req.status === "VOIDED"
                            ? "Voided"
                            : req.status === "REJECTED"
                              ? "Rejected"
                              : req.status;

                  return (
                    <TableRow
                      key={req.id}
                      className={req.status === "VOIDED" ? "opacity-60 bg-stone-50/40" : undefined}
                    >
                      <TableCell className="whitespace-nowrap">
                        <div className="font-mono text-xs font-bold text-stone-900 tabular-nums">
                          {req.expense_number}
                        </div>
                        <div className="text-[11px] font-mono text-stone-400 tabular-nums mt-0.5">
                          {req.expense_date || req.created_at?.slice(0, 10) || periodKey}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="text-xs font-semibold text-stone-800 uppercase">
                          {req.department || "OPERATIONS"}
                        </div>
                        <div className="text-[11px] font-mono text-stone-500 mt-0.5">
                          COA {coaCode} · {catMeta?.shortLabel || req.category}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-xs">
                        <div className="text-xs font-semibold text-stone-900 truncate" title={req.title}>
                          {req.title}
                        </div>
                        <div className="text-[11px] text-stone-500 mt-0.5 flex items-center gap-2 flex-wrap">
                          {subMeta && <span className="truncate">{subMeta}</span>}
                          {req.attachment_url && (
                            <a
                              href={req.attachment_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline shrink-0"
                            >
                              <Paperclip className="w-3 h-3" />
                              <span>Receipt</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                        {(req.void_reason || req.rejection_reason) && (
                          <div className="text-[11px] text-rose-700 mt-0.5 truncate" title={req.void_reason || req.rejection_reason}>
                            {req.void_reason || req.rejection_reason}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs font-mono text-stone-600 whitespace-nowrap">
                        {getSourceLabel(req.payment_source)}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums whitespace-nowrap">
                        <div
                          className={cn(
                            "text-xs font-bold",
                            req.status === "VOIDED" ? "line-through text-stone-400" : "text-stone-900"
                          )}
                        >
                          {formatIDR(req.amount || 0)}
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
                        <Badge
                          variant={
                            req.status === "APPROVED_PAID"
                              ? "success"
                              : req.status === "ACCRUED"
                                ? "info"
                                : req.status === "REJECTED" || req.status === "VOIDED"
                                  ? "danger"
                                  : "warning"
                          }
                          size="sm"
                        >
                          {statusLabel}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {req.status === "PENDING_FINANCE" && canAuthorizeFinance ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="xs"
                              variant="success"
                              onClick={() => openAuthModal(req)}
                              leftIcon={<CheckCircle2 className="w-3 h-3" />}
                            >
                              Approve
                            </Button>
                            <Button
                              size="icon-xs"
                              variant="danger_soft"
                              onClick={() => {
                                setSelectedOpexForReject(req);
                                setRejectMode("RETURN_REVISION");
                                setRejectReason("");
                                setRejectPin("");
                              }}
                              title="Return to HR Operational or Reject"
                            >
                              <XCircle className="w-3.5 h-3.5 text-rose-600" />
                            </Button>
                          </div>
                        ) : req.status === "ACCRUED" && canAuthorizeFinance ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="xs"
                              variant="primary"
                              onClick={() => {
                                setSelectedOpexForSettle(req);
                                setSettleSource("BANK_1101");
                                setSettleDate(getTodayIso());
                                setSettleNotes("");
                                setSettlePin("");
                              }}
                              leftIcon={<Coins className="w-3 h-3" />}
                            >
                              Settle
                            </Button>
                            <Button
                              size="icon-xs"
                              variant="danger_soft"
                              onClick={() => {
                                setSelectedOpexForVoid(req);
                                setVoidDate(getTodayIso());
                                setVoidReason("");
                                setVoidPin("");
                              }}
                              title="Void & reverse accrual"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-rose-600" />
                            </Button>
                          </div>
                        ) : req.status === "APPROVED_PAID" && canAuthorizeFinance ? (
                          <div className="flex items-center justify-end gap-2">
                            {req.approved_by && (
                              <span className="text-[11px] font-mono text-stone-400">
                                @{req.approved_by}
                              </span>
                            )}
                            <Button
                              size="xs"
                              variant="danger_soft"
                              onClick={() => {
                                setSelectedOpexForVoid(req);
                                setVoidDate(getTodayIso());
                                setVoidReason("");
                                setVoidPin("");
                              }}
                              leftIcon={<RotateCcw className="w-3 h-3" />}
                              title="Void & post GL reversal"
                            >
                              Void
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-mono text-stone-400">
                            {req.voided_by
                              ? `Voided @${req.voided_by}`
                              : req.approved_by
                                ? `@${req.approved_by}`
                                : "—"}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        )}

        {/* TAB 2: LINKED PROCUREMENT COMMITMENTS (READ-ONLY) */}
        {activeHubTab === "COMMITMENTS" && (
          <div className="space-y-3">
            <div className="text-xs text-stone-500">
              Non-project purchasing commitments (PR → PO → GRN) totaling{" "}
              <strong className="font-mono tabular-nums text-stone-900">
                {formatIDR(summary.po_commitment_total || 0)}
              </strong>
              . Settled in Accounts Payable.
            </div>

            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>PR / PO</TableHead>
                  <TableHead>Department &amp; COA</TableHead>
                  <TableHead>Item &amp; Supplier</TableHead>
                  <TableHead>GRN &amp; Bill</TableHead>
                  <TableHead className="text-right">Amount (IDR)</TableHead>
                  <TableHead className="text-center">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {linkedPoCommitments.length === 0 ? (
                  <TableEmpty
                    colSpan={6}
                    message={`No non-project procurement commitments for ${periodKey}.`}
                  />
                ) : (
                  linkedPoCommitments.map((c: any) => (
                    <TableRow key={c.pr_id + (c.po_id || "")}>
                      <TableCell className="font-mono text-xs tabular-nums whitespace-nowrap">
                        <div className="font-bold text-stone-900">{c.pr_number}</div>
                        {c.po_number && (
                          <div className="text-[11px] text-stone-600 font-semibold">
                            {c.po_number}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs font-mono text-stone-700 whitespace-nowrap">
                        {c.department || "OPERATIONS"} ·{" "}
                        {c.expense_coa_code || resolveCoaCodeFromCat(c.category)}
                      </TableCell>
                      <TableCell>
                        <div className="text-xs font-semibold text-stone-900">
                          {c.title || c.category}
                        </div>
                        <div className="text-[11px] text-stone-500">
                          {c.supplier_name || `PR Status: ${c.pr_status}`}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs font-mono text-stone-600 whitespace-nowrap">
                        <div>GRN: {c.grn_status || "Pending"}</div>
                        {c.bill_journal_entry_number && (
                          <div className="text-[11px] text-emerald-700 font-semibold">
                            Bill GL: {c.bill_journal_entry_number}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold tabular-nums text-stone-900 whitespace-nowrap">
                        {formatIDR(c.po_id ? c.po_total : c.estimated_cost || 0)}
                      </TableCell>
                      <TableCell className="text-center whitespace-nowrap">
                        <Badge
                          variant={
                            c.po_payment_status === "PAID"
                              ? "success"
                              : c.po_id
                                ? "info"
                                : "warning"
                          }
                          size="sm"
                        >
                          {c.po_payment_status === "PAID"
                            ? "Paid in AP"
                            : c.po_status || c.pr_status}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}

        {/* TAB 3: LIVE GL TREASURY & TAX CONTROL */}
        {activeHubTab === "TREASURY" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="border border-stone-200 rounded-xl p-3.5 bg-stone-50/40">
                <div className="text-[11px] font-semibold text-stone-500">
                  Cash &amp; Bank (1101)
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-stone-900 mt-1">
                  {formatIDR(summary.gl_bank_1101 || 0)}
                </div>
              </div>
              <div className="border border-stone-200 rounded-xl p-3.5 bg-stone-50/40">
                <div className="text-[11px] font-semibold text-stone-500">
                  Petty Cash (1109)
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-stone-900 mt-1">
                  {formatIDR(summary.gl_petty_cash_1109 || 0)}
                </div>
              </div>
              <div className="border border-stone-200 rounded-xl p-3.5 bg-stone-50/40">
                <div className="text-[11px] font-semibold text-stone-500">
                  Accrued Expenses (2107)
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-stone-900 mt-1">
                  {formatIDR(summary.gl_accrued_2107 || 0)}
                </div>
              </div>
              <div className="border border-stone-200 rounded-xl p-3.5 bg-stone-50/40">
                <div className="text-[11px] font-semibold text-stone-500">
                  Input VAT (1106)
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-emerald-700 mt-1">
                  {formatIDR(summary.gl_vat_in_1106 || 0)}
                </div>
              </div>
              <div className="border border-stone-200 rounded-xl p-3.5 bg-stone-50/40">
                <div className="text-[11px] font-semibold text-stone-500">
                  WHT Payable (2108)
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-amber-800 mt-1">
                  {formatIDR(summary.gl_wht_2108 || 0)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 dark:text-stone-400 pt-1">
              <span>Live cumulative balances aggregated from General Ledger lines.</span>
            </div>
          </div>
        )}
      </div>

      {/* 2. STOCK TAKING OPNAME (STO) AUTHORIZATION PANEL */}
      <div className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-stone-100 border border-stone-200 flex items-center justify-center text-stone-800 shrink-0">
              <ClipboardCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-stone-900 tracking-tight">
                Stock Taking Opname (STO) Authorization
              </h3>
              <p className="text-xs text-stone-500 mt-0.5">
                Review warehouse physical stock variances and authorize GL inventory adjustments ({periodKey}).
              </p>
            </div>
          </div>
        </div>

        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>STO Session</TableHead>
              <TableHead>Period</TableHead>
              <TableHead className="text-right">SKUs Counted</TableHead>
              <TableHead className="text-right">Variance</TableHead>
              <TableHead className="text-right">Net Value</TableHead>
              <TableHead className="text-center">Status</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {stoSessions.length === 0 ? (
              <TableEmpty
                colSpan={7}
                message={`No Stock Taking Opname (STO) sessions submitted for ${periodKey}.`}
              />
            ) : (
              stoSessions.map((sto: any) => {
                const isExpanded = expandedStoId === sto.id;
                const discrepancyItems = Array.isArray(sto.items)
                  ? sto.items.filter(
                      (i: any) => Math.abs(Number(i.variance_qty || 0)) > 0.0001
                    )
                  : [];

                return (
                  <React.Fragment key={sto.id}>
                    <TableRow>
                      <TableCell className="whitespace-nowrap">
                        <div className="font-mono text-xs font-bold text-stone-900">
                          {sto.sto_number}
                        </div>
                        <div className="text-[11px] text-stone-400 font-mono">
                          by @{sto.counted_by || "warehouse"}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-stone-700 whitespace-nowrap">
                        {sto.period_key}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums text-xs font-semibold text-stone-900 whitespace-nowrap">
                        {sto.total_skus_counted} SKUs
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums text-xs whitespace-nowrap">
                        {Number(sto.discrepancy_count || 0) === 0 ? (
                          <Badge variant="success" size="sm">
                            0 Variance
                          </Badge>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedStoId(isExpanded ? null : sto.id)
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 font-semibold text-xs cursor-pointer"
                          >
                            <span>{sto.discrepancy_count} Variance</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                          </button>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums text-xs font-bold whitespace-nowrap">
                        <span
                          className={cn(
                            Number(sto.total_variance_value || 0) === 0
                              ? "text-stone-700"
                              : Number(sto.total_variance_value || 0) > 0
                                ? "text-emerald-700"
                                : "text-rose-600"
                          )}
                        >
                          {Number(sto.total_variance_value || 0) > 0 ? "+" : ""}
                          {formatIDR(sto.total_variance_value || 0)}
                        </span>
                      </TableCell>
                      <TableCell className="text-center whitespace-nowrap">
                        <Badge
                          variant={
                            sto.status === "AUTHORIZED"
                              ? "success"
                              : sto.status === "SUBMITTED"
                                ? "info"
                                : sto.status === "REJECTED"
                                  ? "danger"
                                  : "warning"
                          }
                          size="sm"
                        >
                          {sto.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {sto.status === "SUBMITTED" && canAuthorizeFinance ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="xs"
                              variant="primary"
                              onClick={() => setSelectedStoForAuth(sto)}
                              leftIcon={<CheckCircle2 className="w-3 h-3" />}
                            >
                              Authorize
                            </Button>
                            <Button
                              size="icon-xs"
                              variant="danger_soft"
                              onClick={() => handleRejectSto(sto)}
                              title="Return to Warehouse"
                            >
                              <XCircle className="w-3.5 h-3.5 text-rose-600" />
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-mono text-stone-400">
                            {sto.authorized_by
                              ? `@${sto.authorized_by}`
                              : sto.status}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>

                    {isExpanded && discrepancyItems.length > 0 && (
                      <TableRow className="bg-stone-50/80">
                        <TableCell colSpan={7}>
                          <div className="p-2.5 space-y-2">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-stone-600">
                              Physical vs ERP Variance Breakdown ({discrepancyItems.length} SKUs)
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                              {discrepancyItems.map((it: any) => (
                                <div
                                  key={it.id || it.item_id}
                                  className="bg-white border border-stone-200 rounded-lg p-2.5 text-xs flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <div className="font-mono font-bold text-stone-900 truncate">
                                      {it.item_code} · {it.item_name}
                                    </div>
                                    <div className="text-[11px] text-stone-500 font-mono">
                                      ERP: {it.erp_physical_qty} → Actual: {it.real_physical_qty}{" "}
                                      {it.uom}
                                    </div>
                                  </div>
                                  <div className="text-right font-mono tabular-nums shrink-0">
                                    <div
                                      className={cn(
                                        "font-bold",
                                        it.variance_qty > 0
                                          ? "text-emerald-700"
                                          : "text-rose-600"
                                      )}
                                    >
                                      {it.variance_qty > 0
                                        ? `+${it.variance_qty}`
                                        : it.variance_qty}{" "}
                                      {it.uom}
                                    </div>
                                    <div className="text-[10px] text-stone-500">
                                      {formatIDR(it.variance_value || 0)}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Modal 1: Authorize / Accrue Pending OPEX */}
      <Modal
        isOpen={!!selectedOpexForAuth}
        onClose={() => setSelectedOpexForAuth(null)}
        title={`Authorize OPEX: ${selectedOpexForAuth?.expense_number || ""}`}
        description={selectedOpexForAuth?.title || ""}
        maxWidth="2xl"
      >
        {selectedOpexForAuth && (
          <form onSubmit={handleConfirmAuthorizeOpex} className="space-y-4">
            <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-stone-500">Department / Requester:</span>
                <span className="font-mono font-semibold text-stone-900">
                  {selectedOpexForAuth.department} · @{selectedOpexForAuth.requested_by}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-500">Voucher Amount:</span>
                <span className="font-mono font-bold text-stone-900 text-sm tabular-nums">
                  {formatIDR(selectedOpexForAuth.amount || 0)}
                </span>
              </div>
              {Number(selectedOpexForAuth.vat_in_amount || 0) > 0 && (
                <div className="text-[11px] font-mono text-stone-500">
                  Includes Input VAT (1106): {formatIDR(selectedOpexForAuth.vat_in_amount)}
                  {Number(selectedOpexForAuth.wht_amount || 0) > 0
                    ? ` · WHT (2108): ${formatIDR(selectedOpexForAuth.wht_amount)}`
                    : ""}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Expense COA Account (Debit)"
                value={authCoaCode}
                onChange={(e) => setAuthCoaCode(e.target.value)}
              >
                {COA_OPTIONS.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </Select>
              <Input
                label="GL Posting Date"
                type="date"
                required
                value={authPostingDate}
                onChange={(e) => setAuthPostingDate(e.target.value)}
                className="font-mono"
              />
            </div>

            <Select
              label="Settlement / GL Credit Account"
              value={authPaymentSource}
              onChange={(e) =>
                setAuthPaymentSource(
                  e.target.value as "BANK_1101" | "PETTY_CASH_1109" | "ACCRUAL_2107"
                )
              }
            >
              <option value="BANK_1101">Disburse via Bank (Credit 1101)</option>
              <option value="PETTY_CASH_1109">Disburse via Petty Cash (Credit 1109)</option>
              <option value="ACCRUAL_2107">Recognize Period Accrual (Credit 2107)</option>
            </Select>

            <Input
              label="6-Digit Daily Auth PIN *"
              type="password"
              inputMode="numeric"
              required
              maxLength={6}
              value={authPin}
              onChange={(e) => setAuthPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="Enter 6-digit numeric PIN"
              className="font-mono text-center tracking-[0.4em]"
            />

            <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
              <Button type="button" variant="secondary" onClick={() => setSelectedOpexForAuth(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="success" isLoading={isAuthorizingOpex}>
                {authPaymentSource === "ACCRUAL_2107"
                  ? "Recognize Accrual (2107)"
                  : "Approve & Post to GL"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal 2: Return for HR Revision or Permanently Reject OPEX */}
      <Modal
        isOpen={!!selectedOpexForReject}
        onClose={() => setSelectedOpexForReject(null)}
        title={
          rejectMode === "RETURN_REVISION"
            ? `Return to HR Operational: ${selectedOpexForReject?.expense_number || ""}`
            : `Reject OPEX: ${selectedOpexForReject?.expense_number || ""}`
        }
        description={selectedOpexForReject?.title || ""}
        maxWidth="xl"
      >
        <form onSubmit={handleConfirmRejectOpex} className="space-y-4">
          <div className="inline-flex items-center gap-1 p-1 bg-stone-100 border border-stone-200 rounded-xl w-full">
            <button
              type="button"
              onClick={() => setRejectMode("RETURN_REVISION")}
              className={cn(
                "flex-1 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer",
                rejectMode === "RETURN_REVISION"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900"
              )}
            >
              Return for Revision (HR Operational)
            </button>
            <button
              type="button"
              onClick={() => setRejectMode("REJECT")}
              className={cn(
                "flex-1 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer",
                rejectMode === "REJECT"
                  ? "bg-white text-rose-700 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900"
              )}
            >
              Permanently Reject
            </button>
          </div>

          <div
            className={cn(
              "p-3 rounded-xl border text-xs",
              rejectMode === "RETURN_REVISION"
                ? "bg-amber-50/70 border-amber-200 text-amber-900"
                : "bg-rose-50 border-rose-200 text-rose-900"
            )}
          >
            {rejectMode === "RETURN_REVISION"
              ? "Returns this voucher back to HR Operational (REVISION) and clears its prior HR PIN signature. HR must update and obtain a fresh Four-Eyes Daily PIN authorization before resubmission."
              : "Permanently rejects and closes this OPEX voucher. Use Return for Revision if HR should fix details instead."}
          </div>

          <Textarea
            label={
              rejectMode === "RETURN_REVISION"
                ? "Revision Instructions for HR Operational *"
                : "Rejection Reason *"
            }
            rows={3}
            required
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder={
              rejectMode === "RETURN_REVISION"
                ? "Specify what HR needs to correct (e.g., attach tax invoice, split VAT 11%, revise COA)..."
                : "Specify the reason for permanent rejection..."
            }
          />

          {rejectMode === "REJECT" && (
            <Input
              label="6-Digit Daily Auth PIN *"
              type="password"
              inputMode="numeric"
              required
              maxLength={6}
              value={rejectPin}
              onChange={(e) => setRejectPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="Enter 6-digit numeric PIN"
              className="font-mono text-center tracking-[0.4em]"
            />
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
            <Button type="button" variant="secondary" onClick={() => setSelectedOpexForReject(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={rejectMode === "RETURN_REVISION" ? "amber_soft" : "danger"}
              isLoading={isRejectingOpex}
            >
              {rejectMode === "RETURN_REVISION" ? "Return to HR Operational" : "Reject Voucher"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal 4: Settle Accrued OPEX (Dr 2107 / Cr 1101 or 1109) */}
      <Modal
        isOpen={!!selectedOpexForSettle}
        onClose={() => setSelectedOpexForSettle(null)}
        title={`Settle Accrual (2107): ${selectedOpexForSettle?.expense_number || ""}`}
        description={selectedOpexForSettle?.title || ""}
        maxWidth="xl"
      >
        {selectedOpexForSettle && (
          <form onSubmit={handleConfirmSettleOpex} className="space-y-4">
            <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 text-xs flex justify-between items-center">
              <span className="text-stone-600">Accrued Liability (Dr 2107):</span>
              <span className="font-mono font-bold text-stone-900 text-sm tabular-nums">
                {formatIDR(selectedOpexForSettle.amount || 0)}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Payment Source"
                value={settleSource}
                onChange={(e) =>
                  setSettleSource(e.target.value as "BANK_1101" | "PETTY_CASH_1109")
                }
              >
                <option value="BANK_1101">1101 · Cash &amp; Bank</option>
                <option value="PETTY_CASH_1109">1109 · Operational Petty Cash</option>
              </Select>
              <Input
                label="Settlement Date"
                type="date"
                required
                value={settleDate}
                onChange={(e) => setSettleDate(e.target.value)}
                className="font-mono"
              />
            </div>
            <Input
              label="Transfer Reference / Payment Note"
              value={settleNotes}
              onChange={(e) => setSettleNotes(e.target.value)}
              placeholder="e.g. Bank Transfer Ref #8821..."
            />
            <Input
              label="6-Digit Daily Auth PIN *"
              type="password"
              inputMode="numeric"
              required
              maxLength={6}
              value={settlePin}
              onChange={(e) => setSettlePin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="Enter 6-digit numeric PIN"
              className="font-mono text-center tracking-[0.4em]"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
              <Button type="button" variant="secondary" onClick={() => setSelectedOpexForSettle(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" isLoading={isSettlingOpex}>
                Settle &amp; Post GL
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal 5: Void & Reversal OPEX */}
      <Modal
        isOpen={!!selectedOpexForVoid}
        onClose={() => setSelectedOpexForVoid(null)}
        title={`Void & Reverse OPEX: ${selectedOpexForVoid?.expense_number || ""}`}
        description={selectedOpexForVoid?.title || ""}
        maxWidth="xl"
      >
        {selectedOpexForVoid && (
          <form onSubmit={handleConfirmVoidOpex} className="space-y-4">
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1">
              <div className="font-bold">Accounting Reversal Confirmation</div>
              <p>
                A symmetric reversal entry (VOID_REVERSAL) of{" "}
                <strong className="font-mono">{formatIDR(selectedOpexForVoid.amount || 0)}</strong>{" "}
                will be posted to restore General Ledger balances while preserving the full audit trail.
              </p>
            </div>
            <Input
              label="Reversal Date"
              type="date"
              required
              value={voidDate}
              onChange={(e) => setVoidDate(e.target.value)}
              className="font-mono"
            />
            <Textarea
              label="Void Reason (Min. 5 characters) *"
              rows={3}
              required
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="e.g. Duplicate entry / incorrect amount / wrong COA..."
            />
            <Input
              label="6-Digit Daily Auth PIN *"
              type="password"
              inputMode="numeric"
              required
              maxLength={6}
              value={voidPin}
              onChange={(e) => setVoidPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="Enter 6-digit numeric PIN"
              className="font-mono text-center tracking-[0.4em]"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
              <Button type="button" variant="secondary" onClick={() => setSelectedOpexForVoid(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" isLoading={isVoidingOpex}>
                Execute Void &amp; Reversal
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* PIN Modal for STO Authorization */}
      <AuthorizeDocModal
        isOpen={!!selectedStoForAuth}
        onClose={() => setSelectedStoForAuth(null)}
        docType="Authorize Stock Taking Opname (STO)"
        docNumber={selectedStoForAuth?.sto_number || ""}
        amount={Math.abs(Number(selectedStoForAuth?.total_variance_value || 0))}
        subtitle={`Adjust ${selectedStoForAuth?.discrepancy_count || 0} variance SKUs & post automatic GL inventory adjustment`}
        isSubmitting={isAuthorizingSto}
        onAuthorize={handleAuthorizeSto}
      />
    </div>
  );
};
