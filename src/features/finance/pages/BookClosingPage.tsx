import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CalendarClock,
  Lock,
  Unlock,
  CheckCircle2,
  Upload,
  FileText,
  ExternalLink,
  RefreshCw,
  Plus,
  Trash2,
  Scale,
  Users,
  Paperclip,
  Search,
  ClipboardCheck,
  FileCheck2,
  AlertTriangle,
} from "lucide-react";
import { PageHeader } from "@/shared/components/PageHeader";
import { StatCard } from "@/shared/ui/StatCard";
import { Badge } from "@/shared/ui/Badge";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Select } from "@/shared/ui/Select";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
} from "@/shared/ui/Table";
import { generatePDF } from "@/services/pdfExportService";
import { uploadUniversalFile } from "@/services/cloudStorageService";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { canAccessErpRoute } from "@/utils/permissions";
import { formatIDR, cn } from "@/utils/format";
import {
  type ClosingItem,
  type ClosingWorkspaceState,
  getRecentPeriodOptions,
  getDefaultPeriodKey,
} from "@/features/finance/components/book-closing/types";
import { BookClosingHrisPrqTab } from "@/features/finance/components/book-closing/BookClosingHrisPrqTab";
import { BookClosingReportTab } from "@/features/finance/components/book-closing/BookClosingReportTab";
import { BookClosingGovernanceTab } from "@/features/finance/components/book-closing/BookClosingGovernanceTab";
import { BookClosingModals } from "@/features/finance/components/book-closing/BookClosingModals";

export default function BookClosing() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { showToast } = useToast();

  const initialPeriod = searchParams.get("period") || getDefaultPeriodKey();
  const [periodKey, setPeriodKey] = useState(initialPeriod);
  const [activeTab, setActiveTab] = useState<
    "CHECKLIST" | "HRIS_PRQ" | "REPORT" | "GOVERNANCE"
  >("CHECKLIST");
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | "ACTION_NEEDED" | "SUBMITTED" | "VERIFIED"
  >("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");

  const [workspace, setWorkspace] = useState<ClosingWorkspaceState | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const [editingItem, setEditingItem] = useState<ClosingItem | null>(null);
  const [formValues, setFormValues] = useState<Record<string, any>>({});
  const [attachments, setAttachments] = useState<string[]>([]);
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [isSubmittingItem, setIsSubmittingItem] = useState(false);
  const [closingActionPin, setClosingActionPin] = useState("");

  const [rejectingItem, setRejectingItem] = useState<ClosingItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const [showAddCustomModal, setShowAddCustomModal] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customDesc, setCustomDesc] = useState("");
  const [customRole, setCustomRole] = useState("FINANCE");
  const [customType, setCustomType] = useState<"UPLOAD_AND_FORM" | "FORM_ONLY">("UPLOAD_AND_FORM");
  const [customDueDay, setCustomDueDay] = useState("24");
  const [isCreatingCustom, setIsCreatingCustom] = useState(false);

  const [reportData, setReportData] = useState<any>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [isLoadingReport, setIsLoadingReport] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const reportPdfRef = useRef<HTMLDivElement>(null);

  const [softLockNotes, setSoftLockNotes] = useState("");
  const [isSoftLocking, setIsSoftLocking] = useState(false);
  const [hardClosePin, setHardClosePin] = useState("");
  const [hardCloseNotes, setHardCloseNotes] = useState("");
  const [isHardClosing, setIsHardClosing] = useState(false);
  const [reopenPin, setReopenPin] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const [isReopening, setIsReopening] = useState(false);

  const userRole = String(user?.role || "").trim().toUpperCase();
  const userLevel = String(user?.level || "").trim().toUpperCase();
  const isReopenAuthorized = ["BOD", "FC", "DIRECTOR"].includes(userRole);
  const isVerifierAuthorized =
    ["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE"].includes(userRole) ||
    userLevel === "SUPER_ADMIN" ||
    (userRole === "FINANCE" && ["MANAGER", "SUPERVISOR"].includes(userLevel));

  const periodOptions = useMemo(() => {
    const base = getRecentPeriodOptions();
    if (!base.some((o) => o.value === periodKey)) {
      base.unshift({ value: periodKey, label: periodKey });
    }
    return base;
  }, [periodKey]);

  const fetchWorkspace = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch(
        `/api/finance/closing/${encodeURIComponent(periodKey)}`,
        {},
        user?.username,
      );
      if (res.ok && res.data?.success) {
        setWorkspace(res.data as ClosingWorkspaceState);
      } else {
        showToast(res.error || "Failed to load book closing workspace", "error");
      }
    } catch {
      showToast("Unable to connect to server", "error");
    } finally {
      setIsLoading(false);
    }
  }, [periodKey, user?.username, showToast]);

  useEffect(() => {
    fetchWorkspace();
  }, [fetchWorkspace]);

  const fetchOfficialReport = useCallback(async () => {
    setIsLoadingReport(true);
    setReportError(null);
    try {
      const res = await apiFetch(
        `/api/finance/closing/${encodeURIComponent(periodKey)}/report`,
        {},
        user?.username,
      );
      if (res.ok && res.data?.success) {
        setReportData(res.data);
      } else {
        setReportData(null);
        setReportError(res.error || "Monthly report is not yet available.");
      }
    } catch {
      setReportData(null);
      setReportError("Failed to load financial report.");
    } finally {
      setIsLoadingReport(false);
    }
  }, [periodKey, user?.username]);

  useEffect(() => {
    if (activeTab === "REPORT" && workspace) {
      if (workspace.gates.can_generate_report) {
        fetchOfficialReport();
      } else {
        setReportData(null);
        setReportError(
          workspace.gates.blocking_reasons[0] ||
            "All required items and trial balance checks must pass before generating reports.",
        );
      }
    }
  }, [activeTab, workspace, fetchOfficialReport]);

  const handlePeriodChange = useCallback(
    (val: string) => {
      setPeriodKey(val);
      setSearchParams({ period: val });
      setReportData(null);
    },
    [setSearchParams],
  );

  const openSubmitModal = useCallback((item: ClosingItem) => {
    setEditingItem(item);
    const initialVals: Record<string, any> = { ...(item.payload || {}) };
    (item.form_schema || []).forEach((f) => {
      if (initialVals[f.key] === undefined) {
        initialVals[f.key] = f.type === "boolean" ? false : "";
      }
    });
    if (item.item_code === "REQ_ACCRUAL_DEPRECIATION" && !initialVals.accrual_coa_code) {
      initialVals.accrual_coa_code = "6104";
    }
    setFormValues(initialVals);
    setClosingActionPin("");
    setAttachments([...(item.attachment_urls || [])]);
  }, []);

  const handleFileUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;
      setIsUploadingFile(true);
      try {
        const uploaded: string[] = [];
        for (const file of Array.from(files)) {
          const url = await uploadUniversalFile(file, `closing/${periodKey}`);
          if (url) uploaded.push(url);
        }
        if (uploaded.length > 0) {
          setAttachments((prev) => [...prev, ...uploaded]);
          showToast(`${uploaded.length} attachment(s) uploaded`, "success");
        }
      } catch {
        showToast("Failed to upload attachment", "error");
      } finally {
        setIsUploadingFile(false);
        e.target.value = "";
      }
    },
    [periodKey, showToast],
  );

  const handleSubmitRequiredItem = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!editingItem) return;
      if (formValues.post_to_gl && !closingActionPin.trim()) {
        showToast("Enter your Daily Authorization PIN to post adjustments to the General Ledger", "error");
        return;
      }
      setIsSubmittingItem(true);
      try {
        const res = await apiFetch(
          `/api/finance/closing/${encodeURIComponent(periodKey)}/items/${encodeURIComponent(editingItem.id)}/submit`,
          {
            method: "PUT",
            body: JSON.stringify({
              payload: formValues,
              attachment_urls: attachments,
              pin: formValues.post_to_gl ? closingActionPin.trim() : undefined,
            }),
          },
          user?.username,
        );
        if (res.ok) {
          const jeNo = res.data?.journal_entry_number;
          showToast(
            jeNo
              ? `Submitted & Posted to GL (${jeNo}): ${editingItem.title}`
              : `Submitted for verification: ${editingItem.title}`,
            "success",
          );
          setEditingItem(null);
          setClosingActionPin("");
          await fetchWorkspace();
        } else {
          showToast(res.error || "Failed to submit item", "error");
        }
      } finally {
        setIsSubmittingItem(false);
      }
    },
    [editingItem, formValues, closingActionPin, periodKey, attachments, user?.username, showToast, fetchWorkspace],
  );

  const handleVerifyItem = useCallback(
    async (item: ClosingItem) => {
      setVerifyingId(item.id);
      try {
        const res = await apiFetch(
          `/api/finance/closing/${encodeURIComponent(periodKey)}/items/${encodeURIComponent(item.id)}/verify`,
          {
            method: "PUT",
            body: JSON.stringify({ action: "VERIFY" }),
          },
          user?.username,
        );
        if (res.ok) {
          showToast(`Verified: ${item.title}`, "success");
          await fetchWorkspace();
        } else {
          showToast(res.error || "Verification failed", "error");
        }
      } finally {
        setVerifyingId(null);
      }
    },
    [periodKey, user?.username, showToast, fetchWorkspace],
  );

  const handleConfirmRejectItem = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!rejectingItem || !rejectReason.trim()) return;
      setVerifyingId(rejectingItem.id);
      try {
        const res = await apiFetch(
          `/api/finance/closing/${encodeURIComponent(periodKey)}/items/${encodeURIComponent(rejectingItem.id)}/verify`,
          {
            method: "PUT",
            body: JSON.stringify({
              action: "REJECT",
              rejection_reason: rejectReason.trim(),
            }),
          },
          user?.username,
        );
        if (res.ok) {
          showToast("Item returned for revision", "info");
          setRejectingItem(null);
          setRejectReason("");
          await fetchWorkspace();
        } else {
          showToast(res.error || "Failed to return item", "error");
        }
      } finally {
        setVerifyingId(null);
      }
    },
    [rejectingItem, rejectReason, periodKey, user?.username, showToast, fetchWorkspace],
  );

  const handleAddCustomItem = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setIsCreatingCustom(true);
      try {
        const res = await apiFetch(
          `/api/finance/closing/${encodeURIComponent(periodKey)}/items`,
          {
            method: "POST",
            body: JSON.stringify({
              title: customTitle,
              description: customDesc,
              assigned_role: customRole,
              requirement_type: customType,
              due_day: Number(customDueDay) || 24,
            }),
          },
          user?.username,
        );
        if (res.ok) {
          showToast("Custom checklist item added", "success");
          setShowAddCustomModal(false);
          setCustomTitle("");
          setCustomDesc("");
          await fetchWorkspace();
        } else {
          showToast(res.error || "Failed to create item", "error");
        }
      } finally {
        setIsCreatingCustom(false);
      }
    },
    [periodKey, customTitle, customDesc, customRole, customType, customDueDay, user?.username, showToast, fetchWorkspace],
  );

  const handleDeleteCustomItem = useCallback(
    async (item: ClosingItem) => {
      const res = await apiFetch(
        `/api/finance/closing/${encodeURIComponent(periodKey)}/items/${encodeURIComponent(item.id)}`,
        { method: "DELETE" },
        user?.username,
      );
      if (res.ok) {
        showToast("Custom item removed", "info");
        await fetchWorkspace();
      } else {
        showToast(res.error || "Failed to delete item", "error");
      }
    },
    [periodKey, user?.username, showToast, fetchWorkspace],
  );

  const handleSoftLock = useCallback(async () => {
    setIsSoftLocking(true);
    try {
      const res = await apiFetch(
        `/api/finance/closing/${encodeURIComponent(periodKey)}/soft-lock`,
        {
          method: "POST",
          body: JSON.stringify({ notes: softLockNotes }),
        },
        user?.username,
      );
      if (res.ok) {
        showToast(`Period ${periodKey} soft-locked`, "success");
        setSoftLockNotes("");
        await fetchWorkspace();
      } else {
        showToast(res.error || "Failed to soft-lock period", "error");
      }
    } finally {
      setIsSoftLocking(false);
    }
  }, [periodKey, softLockNotes, user?.username, showToast, fetchWorkspace]);

  const handleHardClose = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setIsHardClosing(true);
      try {
        const res = await apiFetch(
          `/api/finance/closing/${encodeURIComponent(periodKey)}/hard-close`,
          {
            method: "POST",
            body: JSON.stringify({ pin: hardClosePin, notes: hardCloseNotes }),
          },
          user?.username,
        );
        if (res.ok) {
          showToast(`Period ${periodKey} sealed (HARD_CLOSED) and archived`, "success");
          setHardClosePin("");
          setHardCloseNotes("");
          await fetchWorkspace();
        } else {
          showToast(res.error || "Hard close rejected", "error");
        }
      } finally {
        setIsHardClosing(false);
      }
    },
    [periodKey, hardClosePin, hardCloseNotes, user?.username, showToast, fetchWorkspace],
  );

  const handleReopenPeriod = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setIsReopening(true);
      try {
        const res = await apiFetch(
          `/api/finance/closing/${encodeURIComponent(periodKey)}/reopen`,
          {
            method: "POST",
            body: JSON.stringify({ pin: reopenPin, reopen_reason: reopenReason }),
          },
          user?.username,
        );
        if (res.ok) {
          showToast(`Period ${periodKey} reopened to SOFT_LOCKED`, "success");
          setReopenPin("");
          setReopenReason("");
          await fetchWorkspace();
        } else {
          showToast(res.error || "Failed to reopen period", "error");
        }
      } finally {
        setIsReopening(false);
      }
    },
    [periodKey, reopenPin, reopenReason, user?.username, showToast, fetchWorkspace],
  );

  const handleExportReportPdf = useCallback(async () => {
    if (!reportPdfRef.current) return;
    setIsExportingPdf(true);
    try {
      await generatePDF(
        reportPdfRef.current,
        `MONTHLY_CLOSING_REPORT_${periodKey}.pdf`,
      );
      showToast("Closing report PDF exported", "success");
    } catch {
      showToast("Failed to export PDF report", "error");
    } finally {
      setIsExportingPdf(false);
    }
  }, [periodKey, showToast]);

  const handleDownloadCsvReport = useCallback(() => {
    if (!reportData) return;
    const rows: string[] = [];
    rows.push(`MONTHLY BOOK CLOSING REPORT,${periodKey}`);
    rows.push(
      `Status,${reportData.is_sealed_snapshot ? `SEALED SNAPSHOT v${reportData.version}` : "VERIFIED LIVE REPORT"}`,
    );
    rows.push(``);
    rows.push(`INCOME STATEMENT,Amount (IDR)`);
    rows.push(`Revenue,${reportData.pnl?.revenue || 0}`);
    rows.push(`COGS Material (5101),${reportData.pnl?.cogs_material || 0}`);
    rows.push(`COGS Direct Labor (5102),${reportData.pnl?.cogs_labor || 0}`);
    rows.push(`Gross Profit,${reportData.pnl?.gross_profit || 0}`);
    rows.push(`OPEX Salaries (6101),${reportData.pnl?.opex_salaries || 0}`);
    rows.push(`OPEX General (6102),${reportData.pnl?.opex_general || 0}`);
    rows.push(`OPEX Logistics (6103),${reportData.pnl?.opex_logistics || 0}`);
    rows.push(`OPEX Utilities (6104),${reportData.pnl?.opex_utilities || 0}`);
    rows.push(`OPEX Unexpected (6105),${reportData.pnl?.opex_unexpected || 0}`);
    rows.push(`OPEX Maintenance & Plant (6106),${reportData.pnl?.opex_maintenance || 0}`);
    rows.push(`OPEX R&D & Lab (6107),${reportData.pnl?.opex_rnd || 0}`);
    rows.push(`Net Profit,${reportData.pnl?.net_profit || 0}`);
    rows.push(``);
    rows.push(`BALANCE SHEET & TAX SNAPSHOT,Amount (IDR)`);
    rows.push(`Cash & Bank (1101),${reportData.balance_sheet?.cash_bank_1101 || 0}`);
    rows.push(`Petty Cash (1109),${reportData.balance_sheet?.petty_cash_1109 || 0}`);
    rows.push(`Accounts Receivable (1102),${reportData.balance_sheet?.accounts_receivable_1102 || 0}`);
    rows.push(`Inventory (1103-1105),${reportData.balance_sheet?.inventory_total || 0}`);
    rows.push(`Accounts Payable (2101),${reportData.balance_sheet?.accounts_payable_2101 || 0}`);
    rows.push(`GRNI Accrual (2105),${reportData.balance_sheet?.grni_accrual_2105 || 0}`);
    rows.push(`Accrued Expenses (2107),${reportData.balance_sheet?.accrued_expenses_2107 || 0}`);
    rows.push(`Vendor WHT Payable PPh 23/4(2) (2108),${reportData.balance_sheet?.wht_vendor_2108 || 0}`);
    rows.push(``);
    rows.push(
      `TRIAL BALANCE,Code,Account Name,Category,Period Debit,Period Credit,Closing Debit,Closing Credit`,
    );
    (reportData.trial_balance || []).forEach((tb: any) => {
      rows.push(
        `TB,${tb.code},"${String(tb.name || "").replace(/"/g, '""')}",${tb.category},${tb.period_debit || 0},${tb.period_credit || 0},${tb.balance_debit || 0},${tb.balance_credit || 0}`,
      );
    });
    rows.push(``);
    rows.push(
      `CHECKLIST MANIFEST,Code,Title,Assigned Role,Type,Status,Submitted By,Verified By`,
    );
    (reportData.checklist_manifest || []).forEach((it: any) => {
      rows.push(
        `ITEM,${it.item_code},"${String(it.title || "").replace(/"/g, '""')}",${it.assigned_role},${it.requirement_type},${it.status},${it.submitted_by || "-"},${it.verified_by || "-"}`,
      );
    });

    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Monthly_Closing_${periodKey}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast("Closing report CSV downloaded", "success");
  }, [reportData, periodKey, showToast]);

  const handleOpenChecklistTab = useCallback(() => setActiveTab("CHECKLIST"), []);
  const handleCloseEdit = useCallback(() => setEditingItem(null), []);
  const handleCloseReject = useCallback(() => setRejectingItem(null), []);
  const handleCloseAddCustom = useCallback(() => setShowAddCustomModal(false), []);

  const renderStatusBadge = useCallback((status: ClosingItem["status"]) => {
    switch (status) {
      case "VERIFIED":
        return (
          <Badge variant="success" size="sm" dot>
            VERIFIED
          </Badge>
        );
      case "SUBMITTED":
        return (
          <Badge variant="info" size="sm" dot>
            IN REVIEW
          </Badge>
        );
      case "REJECTED":
        return (
          <Badge variant="danger" size="sm" dot>
            REVISION
          </Badge>
        );
      default:
        return (
          <Badge variant="warning" size="sm" dot>
            PENDING
          </Badge>
        );
    }
  }, []);

  const renderPeriodBadge = useCallback((status?: "OPEN" | "SOFT_LOCKED" | "HARD_CLOSED") => {
    if (status === "HARD_CLOSED") {
      return (
        <Badge variant="success" size="sm" icon={<Lock className="w-3 h-3" />}>
          HARD_CLOSED
        </Badge>
      );
    }
    if (status === "SOFT_LOCKED") {
      return (
        <Badge variant="warning" size="sm" icon={<Lock className="w-3 h-3" />}>
          SOFT_LOCKED
        </Badge>
      );
    }
    return (
      <Badge variant="neutral" size="sm" icon={<Unlock className="w-3 h-3" />}>
        OPEN
      </Badge>
    );
  }, []);

  const autoGateItems = useMemo(
    () => (workspace?.items || []).filter((i) => i.requirement_type === "AUTO_GATE"),
    [workspace?.items],
  );

  const autoGatePassedCount = useMemo(
    () => autoGateItems.filter((i) => i.status === "VERIFIED").length,
    [autoGateItems],
  );

  const allInteractiveItems = useMemo(
    () => (workspace?.items || []).filter((i) => i.requirement_type !== "AUTO_GATE"),
    [workspace?.items],
  );

  const availableRoles = useMemo(() => {
    const roles = new Set<string>();
    allInteractiveItems.forEach((i) => {
      if (i.assigned_role) roles.add(i.assigned_role.toUpperCase());
    });
    return Array.from(roles).sort();
  }, [allInteractiveItems]);

  const interactiveFilterCounts = useMemo(() => {
    return {
      ALL: allInteractiveItems.length,
      ACTION_NEEDED: allInteractiveItems.filter(
        (i) => i.status === "PENDING" || i.status === "REJECTED",
      ).length,
      SUBMITTED: allInteractiveItems.filter((i) => i.status === "SUBMITTED").length,
      VERIFIED: allInteractiveItems.filter((i) => i.status === "VERIFIED").length,
    };
  }, [allInteractiveItems]);

  const interactiveItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allInteractiveItems.filter((item) => {
      if (
        statusFilter === "ACTION_NEEDED" &&
        item.status !== "PENDING" &&
        item.status !== "REJECTED"
      ) {
        return false;
      }
      if (statusFilter === "SUBMITTED" && item.status !== "SUBMITTED") {
        return false;
      }
      if (statusFilter === "VERIFIED" && item.status !== "VERIFIED") {
        return false;
      }
      if (roleFilter !== "ALL" && item.assigned_role.toUpperCase() !== roleFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.title} ${item.description} ${item.item_code} ${item.assigned_role}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allInteractiveItems, statusFilter, roleFilter, searchQuery]);

  if (isLoading && !workspace) {
    return (
      <div className="space-y-6 pb-20">
        <PageHeader
          title="Monthly Book Closing"
          subtitle="Period closing & financial audit"
          icon={<Lock className="w-5 h-5" />}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <StatCard key={idx} title="Loading" value="-" isLoading />
          ))}
        </div>
        <div className="bg-white border border-stone-200/80 rounded-2xl p-12 flex flex-col items-center justify-center space-y-3 shadow-2xs">
          <div className="w-7 h-7 border-2 border-stone-200 border-t-stone-800 rounded-full animate-spin" />
          <p className="text-[11px] font-bold text-stone-500 uppercase tracking-wider">
            Loading {periodKey} Workspace...
          </p>
        </div>
      </div>
    );
  }

  const ws = workspace;
  const win = ws?.window_status;
  const period = ws?.period;
  const prq = ws?.hris_prq_summary;
  const tbSummary = ws?.financial_preview?.trial_balance_summary;
  const isHardClosed = period?.status === "HARD_CLOSED";
  const hrisGateDiag = (ws?.items || []).find(
    (i) => i.item_code === "GATE_HRIS_ATTENDANCE_OVERTIME",
  )?.system_diagnostic;
  const isQuarantinedIncomplete =
    ws?.closing_status === "QUARANTINED_INCOMPLETE" ||
    hrisGateDiag?.closing_integrity_status === "QUARANTINED_INCOMPLETE";
  const attendanceDbError = hrisGateDiag?.attendance_db_error || null;
  const pendingOwoExecutions = Number(hrisGateDiag?.pending_owo_executions || 0);

  return (
    <div className="space-y-5 sm:space-y-6 pb-20">
      <PageHeader
        title="Monthly Book Closing"
        subtitle="Period closing & financial audit"
        icon={<Lock className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={periodKey}
              onChange={(e) => handlePeriodChange(e.target.value)}
              aria-label="Select Accounting Period"
              wrapperClassName="w-48 sm:w-52"
              leftIcon={<CalendarClock className="w-3.5 h-3.5" />}
              className="h-8 text-[11px] font-mono font-semibold"
              options={periodOptions}
            />

            <Button
              variant="secondary"
              size="icon-sm"
              onClick={fetchWorkspace}
              disabled={isLoading}
              title="Refresh workspace"
              aria-label="Refresh workspace"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
            </Button>
          </div>
        }
      />

      {/* COMPACT WINDOW & READINESS BAR */}
      {ws && win && (
        <div className="bg-white border border-stone-200/80 rounded-2xl px-4 py-3.5 shadow-2xs space-y-2.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={cn(
                  "w-8 h-8 rounded-xl border flex items-center justify-center shrink-0",
                  isHardClosed
                    ? "bg-emerald-50 border-emerald-200/80 text-emerald-700"
                    : win.is_open
                      ? "bg-amber-50 border-amber-200/80 text-amber-700"
                      : "bg-stone-100 border-stone-200/80 text-stone-600",
                )}
              >
                {isHardClosed ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : win.is_open ? (
                  <CalendarClock className="w-4 h-4" />
                ) : (
                  <Lock className="w-4 h-4" />
                )}
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs sm:text-sm font-bold text-stone-900 truncate">
                    {isHardClosed ? `Period Sealed · ${period?.period_name || periodKey}` : win.message}
                  </span>
                  <span className="text-[11px] font-mono text-stone-400">
                    Window: 15–24 Monthly (WIB)
                    {periodKey === (win.default_closing_period_key || getDefaultPeriodKey())
                      ? " · Target: M-1"
                      : ""}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 sm:gap-4 shrink-0 border-t lg:border-t-0 pt-2 lg:pt-0 border-stone-100">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                  Journals
                </span>
                <span className="text-xs font-mono font-bold text-stone-800 tabular-nums">
                  {ws.cutoff_metrics?.period_journal_count || 0}
                </span>
              </div>
              <div className="h-4 w-px bg-stone-200 hidden sm:block" />
              {renderPeriodBadge(period?.status)}
              {isQuarantinedIncomplete && (
                <Badge variant="danger" size="sm" icon={<AlertTriangle className="w-3 h-3" />}>
                  QUARANTINED_INCOMPLETE
                </Badge>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex-1 h-1.5 bg-stone-100 rounded-full overflow-hidden">
              <div
                className={cn(
                  "h-full transition-all duration-300",
                  ws.checklist_summary.all_required_satisfied
                    ? "bg-emerald-600"
                    : "bg-amber-500",
                )}
                style={{ width: `${ws.checklist_summary.completion_pct}%` }}
              />
            </div>
            <span className="text-[11px] font-mono font-bold text-stone-600 tabular-nums whitespace-nowrap">
              {ws.checklist_summary.completion_pct}% Ready
            </span>
          </div>
        </div>
      )}

      {/* FAIL-CLOSED INTEGRITY & PENDING OWO EXECUTION ALERTS */}
      {ws && isQuarantinedIncomplete && (
        <div
          data-testid="closing_quarantined_banner"
          className="p-4 rounded-2xl bg-rose-50 border border-rose-300 text-xs text-rose-950 space-y-1.5"
        >
          <div className="font-bold flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-2 text-rose-900">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>QUARANTINED_INCOMPLETE — Attendance DB Verification Unavailable</span>
            </span>
            <Badge variant="danger" size="sm">
              SOFT LOCK &amp; HARD CLOSE BLOCKED
            </Badge>
          </div>
          <p className="text-rose-800">
            Book closing is quarantined fail-closed because HRIS attendance ledger verification could not complete
            {attendanceDbError ? ` (${attendanceDbError})` : ""}. Soft Lock, Hard Close, and Official Report sealing remain blocked until attendance integrity is restored.
          </p>
        </div>
      )}

      {ws && !isHardClosed && pendingOwoExecutions > 0 && (
        <div
          data-testid="closing_pending_owo_banner"
          className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
        >
          <div className="flex items-start sm:items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              <strong>{pendingOwoExecutions} Unverified Overtime Execution(s):</strong> Worker-consented OWOs are still in <code className="font-mono">PENDING_OBSERVATION</code> / <code className="font-mono">CLARIFICATION_REQUIRED</code> and must be verified to <code className="font-mono">VERIFIED_PAYABLE</code> in HRIS before period close.
            </span>
          </div>
          <Badge variant="warning" size="sm">
            HRIS GATE BLOCKED
          </Badge>
        </div>
      )}

      {/* 4 KPI STAT CARDS */}
      {ws && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
          <StatCard
            title="Required Items"
            value={`${ws.checklist_summary.required_verified} / ${ws.checklist_summary.required_total}`}
            subtitle={`${ws.checklist_summary.completion_pct}% verified · ${ws.checklist_summary.required_pending} pending`}
            variant={ws.checklist_summary.all_required_satisfied ? "success" : "warning"}
            icon={ClipboardCheck}
          />

          <StatCard
            title="Payroll Bridge"
            value={formatIDR(prq?.total_net || 0)}
            subtitle={`PRq ${prq?.prq_status || "NONE"} · PDV ${prq?.payroll_status || "NONE"}`}
            variant={prq?.is_reconciled ? "success" : "warning"}
            icon={Users}
          />

          <StatCard
            title={`Trial Balance (${periodKey})`}
            value={formatIDR(tbSummary?.period_debit || 0)}
            subtitle={tbSummary?.is_balanced ? "Balanced" : "Variance detected"}
            variant={tbSummary?.is_balanced ? "info" : "danger"}
            icon={Scale}
          />

          <StatCard
            title="Closing Window"
            value={`Day ${win?.current_day || "-"}`}
            subtitle={
              win?.is_open
                ? `${win.days_remaining}d left (15–24)`
                : `Next: ${win?.next_window_label || "-"}`
            }
            variant={win?.is_open ? "warning" : "default"}
            icon={CalendarClock}
          />
        </div>
      )}

      {/* TAB NAVIGATION */}
      <div className="flex overflow-x-auto border-b border-stone-200 gap-6 text-xs sm:text-sm font-medium scrollbar-hide">
        {[
          {
            id: "CHECKLIST",
            label: "Checklist",
            icon: FileCheck2,
            chip: ws
              ? `${ws.checklist_summary.required_verified}/${ws.checklist_summary.required_total}`
              : undefined,
          },
          {
            id: "HRIS_PRQ",
            label: "Payroll Bridge",
            icon: Users,
            chip: prq ? (prq.is_reconciled ? "SYNC" : "PENDING") : undefined,
          },
          {
            id: "REPORT",
            label: "Financial Reports",
            icon: Scale,
          },
          {
            id: "GOVERNANCE",
            label: "Period Governance",
            icon: Lock,
            chip: ws ? String(ws.snapshots.length) : undefined,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={cn(
                "pb-3 border-b-2 inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer text-xs font-bold uppercase tracking-wider",
                active
                  ? "border-stone-900 text-stone-900"
                  : "border-transparent text-stone-500 hover:text-stone-800",
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{typeof tab.label === "string" ? tab.label.toUpperCase() : tab.label}</span>
              {tab.chip !== undefined && (
                <span className="px-1.5 py-0.5 rounded text-[11px] bg-stone-100 text-stone-600 font-mono tabular-nums">
                  {tab.chip}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CHECKLIST */}
      {activeTab === "CHECKLIST" && ws && (
        <div className="space-y-6">
          {/* SYSTEM CONTROL GATES */}
          <section className="bg-white border border-stone-200/80 rounded-2xl shadow-2xs overflow-hidden">
            <div className="px-4 sm:px-5 py-3 border-b border-stone-200/80 flex items-center justify-between gap-2 bg-stone-50/40">
              <h3 className="text-xs sm:text-sm font-bold text-stone-900">
                System Control Gates
              </h3>
              <Badge
                variant={autoGatePassedCount === autoGateItems.length ? "success" : "warning"}
                size="sm"
                dot
              >
                {autoGatePassedCount}/{autoGateItems.length} Passed
              </Badge>
            </div>

            <Table unbordered>
              <TableHeader>
                <TableRow>
                  <TableHead>Control</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Diagnostic</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {autoGateItems.map((gate) => (
                    <TableRow key={gate.id}>
                      <TableCell className="max-w-xs">
                        <div className="font-semibold text-stone-900 text-xs">
                          {gate.title}
                        </div>
                        <div className="text-[11px] text-stone-500 mt-0.5 leading-snug">
                          {gate.description}
                        </div>
                      </TableCell>
                      <TableCell>
                        <span className="text-[11px] font-mono font-semibold text-stone-600 uppercase">
                          {gate.assigned_role}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-stone-700 max-w-md">
                        {gate.system_diagnostic?.summary || "-"}
                      </TableCell>
                      <TableCell>{renderStatusBadge(gate.status)}</TableCell>
                    </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>

          {/* CLOSING CHECKLIST WORKLIST */}
          <section className="space-y-3.5">
            <div className="bg-white border border-stone-200/80 rounded-2xl p-4 shadow-2xs space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-xs sm:text-sm font-bold text-stone-900">
                    Closing Checklist
                  </h3>
                  <span className="text-[11px] font-mono text-stone-500 tabular-nums">
                    {interactiveFilterCounts.VERIFIED}/{interactiveFilterCounts.ALL} Verified
                  </span>
                </div>

                {isVerifierAuthorized && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!ws.gates.can_submit_items}
                    onClick={() => setShowAddCustomModal(true)}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    Add Item
                  </Button>
                )}
              </div>

              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2.5 border-t border-stone-100">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1">
                  <div className="w-full sm:max-w-xs">
                    <Input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search items..."
                      leftIcon={<Search className="w-3.5 h-3.5" />}
                    />
                  </div>
                  <div className="w-full sm:w-40">
                    <Select
                      value={roleFilter}
                      onChange={(e) => setRoleFilter(e.target.value)}
                      aria-label="Filter by role"
                    >
                      <option value="ALL">All Roles</option>
                      {availableRoles.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                <div className="inline-flex items-center p-1 bg-stone-100 rounded-xl text-[11px] overflow-x-auto scrollbar-hide">
                  {[
                    { id: "ALL", label: "All", count: interactiveFilterCounts.ALL },
                    {
                      id: "ACTION_NEEDED",
                      label: "Pending",
                      count: interactiveFilterCounts.ACTION_NEEDED,
                    },
                    {
                      id: "SUBMITTED",
                      label: "In Review",
                      count: interactiveFilterCounts.SUBMITTED,
                    },
                    {
                      id: "VERIFIED",
                      label: "Verified",
                      count: interactiveFilterCounts.VERIFIED,
                    },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStatusFilter(f.id as any)}
                      className={cn(
                        "px-2.5 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5",
                        statusFilter === f.id
                          ? "bg-white text-stone-900 shadow-2xs"
                          : "text-stone-600 hover:text-stone-900",
                      )}
                    >
                      <span>{f.label}</span>
                      <span className="font-mono text-[10px] opacity-75 tabular-nums">
                        {f.count}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Checklist Item</TableHead>
                  <TableHead>Role &amp; Due</TableHead>
                  <TableHead>Submission &amp; Evidence</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {interactiveItems.length === 0 ? (
                  <TableEmpty
                    colSpan={5}
                    icon={<FileText />}
                    message="No checklist items match the current filters."
                  />
                ) : (
                  interactiveItems.map((item) => {
                    const isCustom = item.item_code.startsWith("REQ_CUSTOM_");
                    return (
                      <TableRow key={item.id}>
                        <TableCell className="max-w-xs">
                          <div className="font-semibold text-stone-900 text-xs">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-stone-500 mt-0.5 leading-snug">
                            {item.description}
                          </div>
                          <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400 mt-1">
                            {item.requirement_type === "UPLOAD_AND_FORM"
                              ? "Upload & Form"
                              : "Form Only"}
                            {isCustom ? " · Custom" : ""}
                          </div>
                          {item.rejection_reason && (
                            <div className="mt-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200/80 text-[11px] text-rose-700 font-medium">
                              Revision note: {item.rejection_reason}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="text-[11px] font-mono font-semibold text-stone-700 uppercase">
                            {item.assigned_role}
                          </div>
                          <div className="text-[11px] font-mono text-stone-400 mt-0.5 tabular-nums">
                            Due Day {item.due_day}
                          </div>
                        </TableCell>
                        <TableCell className="space-y-1.5 max-w-sm">
                          {Object.keys(item.payload || {}).length === 0 ? (
                            <span className="text-xs text-stone-400">No data submitted</span>
                          ) : (
                            <div className="space-y-0.5 text-[11px] text-stone-700">
                              {Object.entries(item.payload).map(([k, v]) => {
                                const fieldDef = item.form_schema.find((f) => f.key === k);
                                const label = fieldDef?.label || k;
                                const displayVal =
                                  fieldDef?.type === "currency" && !isNaN(Number(v))
                                    ? formatIDR(Number(v))
                                    : typeof v === "boolean"
                                      ? v
                                        ? "Yes"
                                        : "No"
                                      : String(v || "-");
                                return (
                                  <div key={k} className="truncate max-w-xs">
                                    <span className="text-stone-500">{label}: </span>
                                    <span className="font-mono font-semibold text-stone-900 tabular-nums">
                                      {displayVal}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {item.attachment_urls.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {item.attachment_urls.map((url, idx) => (
                                <a
                                  key={`${url}-${idx}`}
                                  href={url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-stone-100 border border-stone-200/80 text-[11px] font-medium text-stone-700 hover:text-stone-900 hover:bg-stone-200/60 transition-colors"
                                >
                                  <Paperclip className="w-3 h-3" />
                                  <span>File #{idx + 1}</span>
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              ))}
                            </div>
                          )}

                          {item.submitted_by && (
                            <div className="text-[10px] text-stone-400 font-mono">
                              By @{item.submitted_by}
                              {item.verified_by ? ` · Verified @${item.verified_by}` : ""}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>{renderStatusBadge(item.status)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1.5 flex-wrap">
                            <Button
                              size="xs"
                              variant={item.status === "VERIFIED" ? "secondary" : "primary"}
                              disabled={!ws.gates.can_submit_items}
                              onClick={() => openSubmitModal(item)}
                              leftIcon={<Upload className="w-3 h-3" />}
                            >
                              {item.status === "PENDING" ? "Submit" : "Update"}
                            </Button>

                            {isVerifierAuthorized &&
                              item.status === "SUBMITTED" &&
                              ws.gates.can_submit_items && (
                                <>
                                  <Button
                                    size="xs"
                                    variant="success"
                                    isLoading={verifyingId === item.id}
                                    onClick={() => handleVerifyItem(item)}
                                    leftIcon={<CheckCircle2 className="w-3 h-3" />}
                                  >
                                    Verify
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="danger_soft"
                                    onClick={() => {
                                      setRejectingItem(item);
                                      setRejectReason("");
                                    }}
                                  >
                                    Reject
                                  </Button>
                                </>
                              )}

                            {isVerifierAuthorized &&
                              isCustom &&
                              ws.gates.can_submit_items && (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => handleDeleteCustomItem(item)}
                                  title="Delete custom item"
                                >
                                  <Trash2 className="w-3.5 h-3.5 text-rose-600" />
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
          </section>
        </div>
      )}

      {/* TAB 2: PAYROLL BRIDGE */}
      {activeTab === "HRIS_PRQ" && ws && prq && (
        <BookClosingHrisPrqTab
          periodKey={periodKey}
          prq={prq}
          user={user}
          closingStatus={isQuarantinedIncomplete ? "QUARANTINED_INCOMPLETE" : ws.closing_status}
          attendanceDbError={attendanceDbError}
          pendingOwoExecutions={pendingOwoExecutions}
        />
      )}

      {/* TAB 3: FINANCIAL REPORTS */}
      {activeTab === "REPORT" && ws && (
        <BookClosingReportTab
          periodKey={periodKey}
          workspace={ws}
          reportData={reportData}
          reportError={reportError}
          isLoadingReport={isLoadingReport}
          isExportingPdf={isExportingPdf}
          reportPdfRef={reportPdfRef}
          onOpenChecklist={handleOpenChecklistTab}
          onDownloadCsv={handleDownloadCsvReport}
          onExportPdf={handleExportReportPdf}
        />
      )}

      {/* TAB 4: PERIOD GOVERNANCE */}
      {activeTab === "GOVERNANCE" && ws && (
        <BookClosingGovernanceTab
          periodKey={periodKey}
          workspace={ws}
          isHardClosed={isHardClosed}
          isReopenAuthorized={isReopenAuthorized}
          userRole={userRole}
          renderPeriodBadge={renderPeriodBadge}
          softLockNotes={softLockNotes}
          setSoftLockNotes={setSoftLockNotes}
          isSoftLocking={isSoftLocking}
          onSoftLock={handleSoftLock}
          hardClosePin={hardClosePin}
          setHardClosePin={setHardClosePin}
          hardCloseNotes={hardCloseNotes}
          setHardCloseNotes={setHardCloseNotes}
          isHardClosing={isHardClosing}
          onHardClose={handleHardClose}
          reopenReason={reopenReason}
          setReopenReason={setReopenReason}
          reopenPin={reopenPin}
          setReopenPin={setReopenPin}
          isReopening={isReopening}
          onReopenPeriod={handleReopenPeriod}
        />
      )}

      {/* MODALS: SUBMIT ITEM, REQUEST REVISION, ADD CLOSING ITEM */}
      <BookClosingModals
        periodKey={periodKey}
        ws={ws}
        isVerifierAuthorized={isVerifierAuthorized}
        editingItem={editingItem}
        onCloseEdit={handleCloseEdit}
        formValues={formValues}
        setFormValues={setFormValues}
        attachments={attachments}
        setAttachments={setAttachments}
        isUploadingFile={isUploadingFile}
        isSubmittingItem={isSubmittingItem}
        closingActionPin={closingActionPin}
        setClosingActionPin={setClosingActionPin}
        onFileUpload={handleFileUpload}
        onSubmitRequiredItem={handleSubmitRequiredItem}
        rejectingItem={rejectingItem}
        onCloseReject={handleCloseReject}
        rejectReason={rejectReason}
        setRejectReason={setRejectReason}
        verifyingId={verifyingId}
        onConfirmRejectItem={handleConfirmRejectItem}
        showAddCustomModal={showAddCustomModal}
        onCloseAddCustom={handleCloseAddCustom}
        customTitle={customTitle}
        setCustomTitle={setCustomTitle}
        customDesc={customDesc}
        setCustomDesc={setCustomDesc}
        customRole={customRole}
        setCustomRole={setCustomRole}
        customType={customType}
        setCustomType={setCustomType}
        customDueDay={customDueDay}
        setCustomDueDay={setCustomDueDay}
        isCreatingCustom={isCreatingCustom}
        onAddCustomItem={handleAddCustomItem}
      />
    </div>
  );
}
