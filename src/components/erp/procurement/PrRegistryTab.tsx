import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  ClipboardList,
  Search,
  RefreshCw,
  CheckCircle2,
  Clock,
  ShieldCheck,
  Eye,
  RotateCcw,
  Waves,
  ArrowUpRight,
  Plus,
  AlertTriangle,
  Filter,
  TrendingUp,
  Package,
  FileText,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { formatIDR, cn } from "@/utils/format";
import { canViewDocFinancials } from "@/utils/rbacFinancials";
import { ConfidentialBadge } from "@/components/shared/ConfidentialBadge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { StatCard } from "@/components/ui/StatCard";
import { SegmentedTabs } from "@/components/ui/Tabs";
import { SectionCard } from "@/components/ui/SectionCard";
import { DataPagination } from "@/components/ui/DataPagination";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
} from "@/components/ui/Table";
import { AuthorizeDocModal } from "@/components/erp/AuthorizeDocModal";
import { ReviseDocModal } from "@/components/erp/ReviseDocModal";
import { PrDetailsModal } from "@/components/erp/procurement/PrDetailsModal";
import { SupplementaryProjectPrModal } from "@/components/erp/procurement/SupplementaryProjectPrModal";

interface PrRegistryTabProps {
  onSelectProjectPlan?: (projectId: string) => void;
  openCreateModalSignal?: number;
  onPrCountChange?: (count: number) => void;
}

type RegistrySubView = "PR_LIST" | "MRP_NETTING";

const SOURCE_LABELS: Record<string, string> = {
  MRP_WAVE: "MRP Wave",
  MRP_NETTING: "MRP Netting",
  SUPPLEMENTARY_PR: "Supplementary PR",
  GENERAL_REQUEST: "General Req",
  LEGACY: "Legacy PR",
};

const STATUS_TONE: Record<string, string> = {
  AUTHORIZED: "text-emerald-700 dark:text-emerald-400",
  ORDERED: "text-stone-800 dark:text-stone-200",
  PARTIAL_ORDERED: "text-amber-700 dark:text-amber-400",
  RECEIVED: "text-emerald-700 dark:text-emerald-400",
  DRAFTED: "text-amber-700 dark:text-amber-400",
  PENDING_APPROVAL: "text-amber-700 dark:text-amber-400",
  PENDING: "text-amber-700 dark:text-amber-400",
  REVISION: "text-rose-700 dark:text-rose-400",
  CANCELLED: "text-stone-400 dark:text-stone-500",
};

export const PrRegistryTab = memo(function PrRegistryTab({
  onSelectProjectPlan,
  openCreateModalSignal = 0,
  onPrCountChange,
}: PrRegistryTabProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [activeSubView, setActiveSubView] = useState<RegistrySubView>("PR_LIST");
  const [prs, setPrs] = useState<any[]>([]);
  const [mrpCandidates, setMrpCandidates] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [prPage, setPrPage] = useState(1);
  const [prPageSize, setPrPageSize] = useState(15);
  const [mrpPage, setMrpPage] = useState(1);
  const [mrpPageSize, setMrpPageSize] = useState(15);

  const [selectedPrDetail, setSelectedPrDetail] = useState<any>(null);
  const [showPrModal, setShowPrModal] = useState(false);

  const [showSupModal, setShowSupModal] = useState(false);
  const [supInitialProjectId, setSupInitialProjectId] = useState<string | null>(null);

  const [authPrTarget, setAuthPrTarget] = useState<any>(null);
  const [isAuthorizing, setIsAuthorizing] = useState(false);

  const [revisePrTarget, setRevisePrTarget] = useState<any>(null);
  const [isRevising, setIsRevising] = useState(false);

  const canViewPrPrices = canViewDocFinancials(user, "PR");

  const fetchRegistryAndNetting = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [prsRes, candRes] = await Promise.all([
        apiFetch("/api/purchasing/prs", {}, user?.username),
        apiFetch("/api/purchasing/procurement-plans/candidates", {}, user?.username),
      ]);

      const errors: string[] = [];

      if (prsRes.ok && Array.isArray(prsRes.data)) {
        setPrs(prsRes.data);
        onPrCountChange?.(prsRes.data.length);
      } else {
        errors.push(
          `PR Registry API (${prsRes.status || "ERR"}): ${prsRes.error || "Failed to load Purchase Requests"}`,
        );
      }

      if (candRes.ok && candRes.data) {
        const list = Array.isArray(candRes.data.pr_candidates)
          ? candRes.data.pr_candidates
          : [];
        setMrpCandidates(list);
      } else {
        errors.push(
          `MRP Netting API (${candRes.status || "ERR"}): ${candRes.error || "Failed to load active project netting"}`,
        );
      }

      if (errors.length > 0) {
        const msg = errors.join(" · ");
        setLoadError(msg);
        showToast(msg, "error");
      }
    } catch (err: any) {
      console.error("Failed to fetch PR Registry & MRP Netting:", err);
      const errMsg = err?.message || "Failed to load PR Registry & MRP Netting data";
      setLoadError(errMsg);
      showToast(errMsg, "error");
    } finally {
      setIsLoading(false);
    }
  }, [onPrCountChange, showToast, user?.username]);

  useEffect(() => {
    fetchRegistryAndNetting();
  }, [fetchRegistryAndNetting]);

  useEffect(() => {
    if (openCreateModalSignal > 0) {
      setSupInitialProjectId(null);
      setShowSupModal(true);
    }
  }, [openCreateModalSignal]);

  const handleViewPrDetails = useCallback(
    async (prId: string) => {
      try {
        const res = await apiFetch(`/api/purchasing/pr/${prId}`, {}, user?.username);
        if (res.ok && res.data) {
          setSelectedPrDetail(res.data);
          setShowPrModal(true);
        } else {
          showToast(res.error || "Failed to load PR details", "error");
        }
      } catch (err) {
        console.error(err);
        showToast("Failed to load PR details", "error");
      }
    },
    [showToast, user?.username],
  );

  const handleAuthorizePr = useCallback(
    async (pin: string) => {
      if (!authPrTarget || !pin.trim()) return;
      setIsAuthorizing(true);
      try {
        const res = await apiFetch(
          "/api/purchasing/authorize-pr",
          {
            method: "POST",
            body: JSON.stringify({
              pr_id: authPrTarget.id,
              pin: pin.trim(),
              authorized_doc: `Authorized via MRP PR Registry by ${user?.name || user?.username}`,
            }),
          },
          user?.username,
        );
        if (res.ok) {
          showToast(res.data?.message || `${authPrTarget.pr_number} authorized`, "success");
          setAuthPrTarget(null);
          fetchRegistryAndNetting();
        } else {
          showToast(res.error || "Authorization failed", "error");
        }
      } catch (err: any) {
        showToast(err?.message || "Authorization error", "error");
      } finally {
        setIsAuthorizing(false);
      }
    },
    [authPrTarget, fetchRegistryAndNetting, showToast, user?.name, user?.username],
  );

  const handleRevisePr = useCallback(
    async (revisionNote: string) => {
      if (!revisePrTarget || !revisionNote.trim()) return;
      setIsRevising(true);
      try {
        const res = await apiFetch(
          "/api/purchasing/revise-pr",
          {
            method: "POST",
            body: JSON.stringify({
              pr_id: revisePrTarget.id,
              revision_note: revisionNote.trim(),
            }),
          },
          user?.username,
        );
        if (res.ok) {
          showToast(
            res.data?.message || `${revisePrTarget.pr_number} returned for revision`,
            "success",
          );
          setRevisePrTarget(null);
          fetchRegistryAndNetting();
        } else {
          showToast(res.error || "Failed to return PR for revision", "error");
        }
      } catch (err: any) {
        showToast(err?.message || "Revision request failed", "error");
      } finally {
        setIsRevising(false);
      }
    },
    [fetchRegistryAndNetting, revisePrTarget, showToast, user?.username],
  );

  const normalizedPrs = useMemo(() => {
    return prs.map((pr) => {
      const status = String(pr.status || "DRAFTED").toUpperCase();
      const source = String(
        pr.source_type ||
          (pr.general_request_id
            ? "GENERAL_REQUEST"
            : pr.procurement_plan_id
              ? "MRP_WAVE"
              : "MRP_NETTING"),
      ).toUpperCase();
      return { ...pr, _status: status, _source: source };
    });
  }, [prs]);

  const stats = useMemo(() => {
    const total = normalizedPrs.length;
    const totalEstimatedValue = normalizedPrs.reduce(
      (sum, p) => sum + Number(p.total_estimated_cost || 0),
      0,
    );
    const pendingAuth = normalizedPrs.filter((p) =>
      ["DRAFTED", "PENDING_APPROVAL", "PENDING", "REVISION"].includes(p._status),
    ).length;
    const revisionCount = normalizedPrs.filter((p) => p._status === "REVISION").length;
    const authorized = normalizedPrs.filter((p) =>
      ["AUTHORIZED", "PARTIAL_ORDERED"].includes(p._status),
    ).length;
    const mrpLinked = normalizedPrs.filter(
      (p) => p._source === "MRP_WAVE" || Boolean(p.procurement_plan_id),
    ).length;
    const totalNetShortage = mrpCandidates.reduce(
      (sum, c) => sum + Number(c.mrp_summary?.net_shortage_qty || 0),
      0,
    );
    const readyProjects = mrpCandidates.filter((c) => c.is_ready_for_submit !== false).length;
    return {
      total,
      totalEstimatedValue,
      pendingAuth,
      revisionCount,
      authorized,
      mrpLinked,
      totalNetShortage,
      readyProjects,
    };
  }, [mrpCandidates, normalizedPrs]);

  const filteredPrs = useMemo(() => {
    return normalizedPrs.filter((pr) => {
      if (statusFilter === "PENDING") {
        if (!["DRAFTED", "PENDING_APPROVAL", "PENDING", "REVISION"].includes(pr._status)) {
          return false;
        }
      } else if (statusFilter !== "ALL" && pr._status !== statusFilter) {
        return false;
      }

      if (sourceFilter !== "ALL" && pr._source !== sourceFilter) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hit =
          String(pr.pr_number || "").toLowerCase().includes(q) ||
          String(pr.project_name || "").toLowerCase().includes(q) ||
          String(pr.spk_number || "").toLowerCase().includes(q) ||
          String(pr.po_numbers || "").toLowerCase().includes(q) ||
          String(pr.procurement_plan_code || "").toLowerCase().includes(q) ||
          String(pr.created_by || "").toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [normalizedPrs, searchQuery, sourceFilter, statusFilter]);

  const filteredMrpCandidates = useMemo(() => {
    if (!searchQuery.trim()) return mrpCandidates;
    const q = searchQuery.toLowerCase();
    return mrpCandidates.filter(
      (c) =>
        String(c.project_id || "").toLowerCase().includes(q) ||
        String(c.project_name || "").toLowerCase().includes(q) ||
        String(c.spk_number || "").toLowerCase().includes(q),
    );
  }, [mrpCandidates, searchQuery]);

  const paginatedPrs = useMemo(() => {
    const start = (prPage - 1) * prPageSize;
    return filteredPrs.slice(start, start + prPageSize);
  }, [filteredPrs, prPage, prPageSize]);

  const paginatedMrpCandidates = useMemo(() => {
    const start = (mrpPage - 1) * mrpPageSize;
    return filteredMrpCandidates.slice(start, start + mrpPageSize);
  }, [filteredMrpCandidates, mrpPage, mrpPageSize]);

  useEffect(() => {
    setPrPage(1);
    setMrpPage(1);
  }, [searchQuery, statusFilter, sourceFilter, activeSubView]);

  const canAuthorize = [
    "PPIC",
    "FC",
    "BOD",
    "DIRECTOR",
    "ADMIN",
    "SUPERADMIN",
    "GOD_MODE",
  ].includes(String(user?.role || "").toUpperCase());

  const hasActiveFilters =
    Boolean(searchQuery.trim()) || statusFilter !== "ALL" || sourceFilter !== "ALL";

  return (
    <div className="space-y-5">
      {/* 1. Standard 4-Column ERP KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard
          title="Active PR Value"
          value={
            canViewPrPrices ? (
              formatIDR(stats.totalEstimatedValue)
            ) : (
              <ConfidentialBadge size="sm" />
            )
          }
          subtitle={`${stats.total} active PR document(s)`}
          icon={TrendingUp}
          variant="emerald"
          isLoading={isLoading}
          className="dark:bg-stone-900 dark:border-stone-800"
        />
        <StatCard
          title="Pending Gate 2 Auth"
          value={stats.pendingAuth}
          subtitle={
            stats.revisionCount > 0
              ? `${stats.revisionCount} returned for revision`
              : "Blocked from PO until authorized"
          }
          icon={Clock}
          variant={stats.pendingAuth > 0 ? "amber" : "default"}
          isLoading={isLoading}
          className="dark:bg-stone-900 dark:border-stone-800"
        />
        <StatCard
          title="Authorized for PO"
          value={stats.authorized}
          subtitle="Ready in Purchasing PO queue"
          icon={ShieldCheck}
          variant="success"
          isLoading={isLoading}
          className="dark:bg-stone-900 dark:border-stone-800"
        />
        <StatCard
          title="Live MRP Net Shortage"
          value={`${stats.totalNetShortage} unit`}
          subtitle={`${mrpCandidates.length} active project(s) · ${stats.readyProjects} ready`}
          icon={Package}
          variant={stats.totalNetShortage > 0 ? "amber" : "default"}
          isLoading={isLoading}
          className="dark:bg-stone-900 dark:border-stone-800"
        />
      </div>

      {/* Explicit API Error & Recovery Banner */}
      {loadError && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 rounded-2xl text-xs">
          <div className="flex items-start gap-2.5 text-rose-900 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">PR Registry &amp; MRP API Error:</span>{" "}
              <span className="font-mono text-[11px]">{loadError}</span>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={fetchRegistryAndNetting}
            leftIcon={<RefreshCw className="w-3 h-3" />}
            className="shrink-0"
          >
            Retry
          </Button>
        </div>
      )}

      {/* 2. Standard Standalone ERP Filter & View Toolbar */}
      <div className="flex flex-col lg:flex-row gap-2.5 sm:gap-3 items-stretch lg:items-center justify-between bg-white dark:bg-stone-900 p-3 sm:p-3.5 rounded-2xl border border-stone-200/80 dark:border-stone-800 shadow-2xs">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 min-w-0">
          {/* Interactive View Switcher (PR Registry vs Live MRP Netting) */}
          <SegmentedTabs
            size="sm"
            activeId={activeSubView}
            onChange={(val) => setActiveSubView(val as RegistrySubView)}
            items={[
              {
                id: "PR_LIST",
                label: "PR Registry",
                badge: filteredPrs.length,
              },
              {
                id: "MRP_NETTING",
                label: "MRP Netting",
                badge: mrpCandidates.length,
              },
            ]}
          />

          <div className="w-full sm:max-w-md flex-1">
            <Input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeSubView === "PR_LIST"
                  ? "Search PR number, SPK, project, plan code, or PO..."
                  : "Search active project name, ID, or SPK..."
              }
              leftIcon={<Search className="w-3.5 h-3.5" />}
            />
          </div>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 justify-end">
          {activeSubView === "PR_LIST" && (
            <>
              <Select
                wrapperClassName="w-full sm:w-44 shrink-0"
                leftIcon={<Filter />}
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                aria-label="Filter Source"
                options={[
                  { value: "ALL", label: "All Sources" },
                  { value: "MRP_WAVE", label: "MRP Wave" },
                  { value: "MRP_NETTING", label: "MRP Netting" },
                  { value: "SUPPLEMENTARY_PR", label: "Supplementary PR" },
                  { value: "GENERAL_REQUEST", label: "General Req" },
                ]}
              />
              <Select
                wrapperClassName="w-full sm:w-40 shrink-0"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter Status"
                options={[
                  { value: "ALL", label: "All Statuses" },
                  { value: "PENDING", label: "Pending Auth" },
                  { value: "AUTHORIZED", label: "Authorized" },
                  { value: "PARTIAL_ORDERED", label: "Partial PO" },
                  { value: "ORDERED", label: "Ordered" },
                  { value: "RECEIVED", label: "Received" },
                  { value: "REVISION", label: "Needs Revision" },
                ]}
              />
            </>
          )}

          {hasActiveFilters && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setSearchQuery("");
                setStatusFilter("ALL");
                setSourceFilter("ALL");
              }}
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
            >
              Reset
            </Button>
          )}

          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={fetchRegistryAndNetting}
            disabled={isLoading}
            title="Refresh PR Registry & MRP Netting"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* 3. Standard Standalone ERP Data Table (Single-Elevation, Zero Nested Cards) */}
      {activeSubView === "PR_LIST" ? (
        <SectionCard
          flush
          footer={
            <DataPagination
              currentPage={prPage}
              pageSize={prPageSize}
              totalItems={filteredPrs.length}
              onPageChange={setPrPage}
              onPageSizeChange={(size) => {
                setPrPageSize(size);
                setPrPage(1);
              }}
              itemLabel="purchase requests"
            />
          }
        >
        <Table unbordered className="min-w-[880px]">
          <TableHeader>
            <TableRow hoverable={false}>
              <TableHead>PR Reference &amp; Source</TableHead>
              <TableHead>Project / SPK</TableHead>
              <TableHead>Gate 2 Status</TableHead>
              <TableHead>Downstream PO / GRN</TableHead>
              <TableHead className="text-right">Est. Value &amp; Lines</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableEmpty
                colSpan={6}
                icon={<RefreshCw className="w-6 h-6 text-stone-300 animate-spin" />}
                message="Loading Purchase Request registry..."
              />
            ) : paginatedPrs.length === 0 ? (
              <TableEmpty
                colSpan={6}
                icon={<ClipboardList className="w-7 h-7 text-stone-300" />}
                message={
                  hasActiveFilters
                    ? "No Purchase Requests match the current filters."
                    : "No active Purchase Requests yet. Submit an MRP Wave Plan or create a Supplementary PR."
                }
                action={
                  !hasActiveFilters ? (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setSupInitialProjectId(null);
                        setShowSupModal(true);
                      }}
                      leftIcon={<Plus className="w-3.5 h-3.5" />}
                    >
                      New Supplementary PR
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              paginatedPrs.map((pr) => {
                const isPending = [
                  "DRAFTED",
                  "PENDING_APPROVAL",
                  "PENDING",
                  "REVISION",
                ].includes(pr._status);
                const isAuthorizedForPo = [
                  "AUTHORIZED",
                  "PARTIAL_ORDERED",
                ].includes(pr._status);
                const isProjectPr =
                  Boolean(pr.project_id) &&
                  !["GENERAL", "CONSUMABLE", "TRANSPORTATION", "OTHERS"].includes(
                    String(pr.project_id).toUpperCase(),
                  );
                const createdLabel = pr.created_at
                  ? new Date(pr.created_at).toLocaleDateString("en-GB", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })
                  : null;

                return (
                  <TableRow
                    key={pr.id}
                    className="group cursor-pointer"
                    onClick={() => handleViewPrDetails(pr.id)}
                  >
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700 text-stone-600 dark:text-stone-300 flex items-center justify-center shrink-0">
                          {isAuthorizedForPo || pr._status === "ORDERED" || pr._status === "RECEIVED" ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          ) : pr._source === "MRP_WAVE" ? (
                            <Waves className="w-4 h-4 text-stone-700 dark:text-stone-300" />
                          ) : (
                            <FileText className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold font-mono tabular-nums text-stone-900 dark:text-stone-100">
                              {pr.pr_number}
                            </span>
                            {createdLabel && (
                              <span className="text-[11px] font-mono tabular-nums text-stone-400 dark:text-stone-500">
                                · {createdLabel}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 truncate">
                            <span>{SOURCE_LABELS[pr._source] || pr._source}</span>
                            {pr.procurement_plan_code && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span className="font-mono">{pr.procurement_plan_code}</span>
                              </>
                            )}
                            {pr.created_by && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span>{pr.created_by}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </TableCell>

                    <TableCell>
                      <div className="text-xs font-semibold text-stone-900 dark:text-stone-100 max-w-[230px] truncate">
                        {pr.project_name || pr.project_id}
                      </div>
                      <div className="text-[11px] text-stone-500 dark:text-stone-400 font-mono tabular-nums mt-0.5">
                        {pr.spk_number || pr.department || "GENERAL"}
                        {pr.category && pr.category !== "PROJECT" && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span>{String(pr.category).replace(/_/g, " ")}</span>
                          </>
                        )}
                      </div>
                    </TableCell>

                    <TableCell>
                      <div
                        className={cn(
                          "text-xs font-bold tracking-tight",
                          STATUS_TONE[pr._status] || "text-stone-600 dark:text-stone-300",
                        )}
                      >
                        {pr._status.replace(/_/g, " ")}
                      </div>
                      {pr.revision_note && pr._status === "REVISION" && (
                        <div className="text-[10.5px] text-rose-600 dark:text-rose-400 max-w-[180px] truncate mt-0.5">
                          Note: {pr.revision_note}
                        </div>
                      )}
                    </TableCell>

                    <TableCell>
                      {pr.po_numbers ? (
                        <div className="text-xs font-mono tabular-nums text-stone-800 dark:text-stone-200">
                          {pr.po_numbers}
                          {pr.grn_ids && (
                            <span className="block text-[10.5px] text-emerald-700 dark:text-emerald-400">
                              GRN recorded
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-stone-400 dark:text-stone-500">
                          Awaiting PO issuance
                        </span>
                      )}
                    </TableCell>

                    <TableCell className="text-right font-mono tabular-nums">
                      <div className="text-xs font-bold text-stone-900 dark:text-stone-100">
                        {canViewPrPrices ? (
                          formatIDR(Number(pr.total_estimated_cost || 0))
                        ) : (
                          <ConfidentialBadge size="xs" />
                        )}
                      </div>
                      <div className="text-[11px] text-stone-500 dark:text-stone-400">
                        {Number(pr.item_count || 0)} line(s)
                      </div>
                    </TableCell>

                    <TableCell
                      className="text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => handleViewPrDetails(pr.id)}
                          leftIcon={<Eye className="w-3.5 h-3.5" />}
                        >
                          Detail
                        </Button>
                        {onSelectProjectPlan && isProjectPr && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => onSelectProjectPlan(pr.project_id)}
                            leftIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
                          >
                            Wave Plan
                          </Button>
                        )}
                        {isPending && canAuthorize && (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => setRevisePrTarget(pr)}
                              title="Return PR for Revision"
                              className="text-rose-600 hover:text-rose-700"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="primary"
                              size="xs"
                              onClick={() => setAuthPrTarget(pr)}
                              leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                            >
                              Authorize
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
        </SectionCard>
      ) : (
        /* Live Active Project MRP Netting Ledger Table */
        <SectionCard
          flush
          footer={
            <DataPagination
              currentPage={mrpPage}
              pageSize={mrpPageSize}
              totalItems={filteredMrpCandidates.length}
              onPageChange={setMrpPage}
              onPageSizeChange={(size) => {
                setMrpPageSize(size);
                setMrpPage(1);
              }}
              itemLabel="projects"
            />
          }
        >
        <Table unbordered className="min-w-[920px]">
          <TableHeader>
            <TableRow hoverable={false}>
              <TableHead>Active Manufacturing Project</TableHead>
              <TableHead>ISA-95 Engineering Gate</TableHead>
              <TableHead className="text-right">Gross BOM</TableHead>
              <TableHead className="text-right">Free Stock</TableHead>
              <TableHead className="text-right">Reserved / PR</TableHead>
              <TableHead className="text-right">Net Shortage</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableEmpty
                colSpan={7}
                icon={<RefreshCw className="w-6 h-6 text-stone-300 animate-spin" />}
                message="Syncing live MRP Netting across active manufacturing projects..."
              />
            ) : paginatedMrpCandidates.length === 0 ? (
              <TableEmpty
                colSpan={7}
                icon={<Package className="w-7 h-7 text-stone-300" />}
                message="No active manufacturing projects match your search."
              />
            ) : (
              paginatedMrpCandidates.map((cand) => {
                const summary = cand.mrp_summary || {};
                const isReady = cand.is_ready_for_submit !== false && !cand.integration_error;
                const netShortage = Number(summary.net_shortage_qty || 0);
                const reservedPlusPr =
                  Number(summary.project_allocated_qty || 0) +
                  Number(summary.existing_pr_qty || 0);
                const allocPct = Number(
                  cand.bom_to_bop_allocation_pct ?? summary.bom_to_bop_allocation_pct ?? 100,
                );

                return (
                  <TableRow key={cand.project_id} className="group">
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700 text-stone-600 dark:text-stone-300 flex items-center justify-center shrink-0">
                          <Waves className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-stone-900 dark:text-stone-100 truncate">
                            {cand.project_name}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400">
                            <span>{cand.project_id}</span>
                            {cand.spk_number && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span>{cand.spk_number}</span>
                              </>
                            )}
                            {cand.existing_plan?.plan_code && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span className="text-emerald-700 dark:text-emerald-400">
                                  {cand.existing_plan.plan_code}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </TableCell>

                    <TableCell>
                      <div
                        className={cn(
                          "text-xs font-bold",
                          cand.integration_error
                            ? "text-rose-700 dark:text-rose-400"
                            : isReady
                              ? "text-emerald-700 dark:text-emerald-400"
                              : "text-amber-700 dark:text-amber-400",
                        )}
                      >
                        {cand.integration_error
                          ? "Integration Error"
                          : isReady
                            ? "READY FOR MRP"
                            : "GATE BLOCKED"}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400 mt-0.5">
                        BOM: {cand.bom_status || "DRAFT"} · BOP: {cand.bop_status || "DRAFT"} ·{" "}
                        {allocPct}%
                      </div>
                    </TableCell>

                    <TableCell className="text-right font-mono tabular-nums font-semibold text-stone-900 dark:text-stone-100">
                      {Number(summary.gross_bom_total_qty || 0)}
                    </TableCell>

                    <TableCell className="text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                      {Number(summary.warehouse_free_usable_qty || 0)}
                    </TableCell>

                    <TableCell className="text-right font-mono tabular-nums text-stone-600 dark:text-stone-300">
                      {reservedPlusPr}
                    </TableCell>

                    <TableCell className="text-right font-mono tabular-nums">
                      <span
                        className={cn(
                          "text-xs font-bold",
                          netShortage > 0
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-emerald-700 dark:text-emerald-400",
                        )}
                      >
                        {netShortage}
                      </span>
                    </TableCell>

                    <TableCell className="text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {onSelectProjectPlan && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="xs"
                            onClick={() => onSelectProjectPlan(cand.project_id)}
                            leftIcon={<Waves className="w-3 h-3" />}
                          >
                            Wave Plan
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            setSupInitialProjectId(cand.project_id);
                            setShowSupModal(true);
                          }}
                          leftIcon={<Plus className="w-3 h-3" />}
                        >
                          Sup. PR
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
        </SectionCard>
      )}

      {/* Standard ERP Modals */}
      <PrDetailsModal
        isOpen={showPrModal && selectedPrDetail !== null}
        onClose={() => setShowPrModal(false)}
        selectedPrDetails={selectedPrDetail}
      />

      <AuthorizeDocModal
        isOpen={authPrTarget !== null}
        onClose={() => setAuthPrTarget(null)}
        docType="PURCHASE REQUEST"
        docNumber={authPrTarget?.pr_number || ""}
        docId={authPrTarget?.id}
        projectName={authPrTarget?.project_name || authPrTarget?.project_id}
        amount={Number(authPrTarget?.total_estimated_cost || 0)}
        status={authPrTarget?._status || "DRAFTED"}
        isSubmitting={isAuthorizing}
        onAuthorize={handleAuthorizePr}
        approvalTitle="Authorize Purchase Request (ISA-95 Gate 2)"
        approvalDescription="Authorizing this PR unlocks Purchase Order (PO) issuance by Purchasing."
      />

      <ReviseDocModal
        isOpen={revisePrTarget !== null}
        onClose={() => setRevisePrTarget(null)}
        docType="PURCHASE REQUEST"
        docNumber={revisePrTarget?.pr_number || ""}
        subtitle="RETURN PR FOR REVISION"
        status={revisePrTarget?._status || "DRAFTED"}
        projectName={revisePrTarget?.project_name || revisePrTarget?.project_id}
        amount={Number(revisePrTarget?.total_estimated_cost || 0)}
        isSubmitting={isRevising}
        onRevise={handleRevisePr}
      />

      <SupplementaryProjectPrModal
        isOpen={showSupModal}
        onClose={() => setShowSupModal(false)}
        initialProjectId={supInitialProjectId}
        onSuccess={() => {
          fetchRegistryAndNetting();
        }}
      />
    </div>
  );
});
