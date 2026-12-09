import React, { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Search,
  Database,
  X,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  ClipboardList,
  Briefcase,
  ShoppingCart,
  Activity,
  RefreshCw,
  Scan,
  Clock,
  ArrowRight,
  CornerDownRight,
  CheckCircle,
  Package,
  FileText,
  Truck,
  Receipt,
  Calendar,
  DollarSign,
  Cloud,
  ShieldCheck,
  ShieldAlert,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { motion, AnimatePresence } from "motion/react";
import { useToast } from "@/contexts/ToastContext";
import type { QrSigVerificationResult } from "@/utils/signatureIdentity";
import { SignatureIdentityBlock } from "@/components/shared/SignatureIdentityBlock";
import { UserAvatar } from "@/components/shared/UserAvatar";
import { PageHeader } from "@/components/shared/PageHeader";
import {
  Button,
  Card,
  Badge,
  Input,
  StatCard,
  EmptyState,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  Tabs,
  Loader,
} from "@/components/ui/index";
import { lazy, Suspense, useMemo } from "react";
import { IntegrityReconciliationWidget } from "@/components/erp/IntegrityReconciliationWidget";
import { DatabaseBackupPanel } from "@/components/erp/DatabaseBackupPanel";

const ScannerModal = lazy(() =>
  import("@/components/shared/ScannerModal").then((m) => ({
    default: m.ScannerModal,
  })),
);

import { cn, formatIDR } from "@/utils/format";

export default function DataCenter() {
  const { showToast } = useToast();
  const [query, setQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [results, setResults] = useState<any[]>([]);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [qrVerification, setQrVerification] = useState<QrSigVerificationResult | null>(null);
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(
    new Set(),
  );
  const [expandedDocs, setExpandedDocs] = useState<Set<string>>(new Set());

  const location = useLocation();
  const navigate = useNavigate();

  const toggleDocExpand = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const newSet = new Set(expandedDocs);
    if (newSet.has(id)) {
      newSet.delete(id);
    } else {
      newSet.add(id);
    }
    setExpandedDocs(newSet);
  };

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const q = params.get("q") || "";
    setQuery(q);
    performSearch(q);
  }, [location.search]);

  const performSearch = async (searchTerm: string) => {
    setIsSearching(true);
    let targetQuery = searchTerm;

    if (searchTerm && searchTerm.includes("QRSIG1.")) {
      try {
        const tokenMatch = searchTerm.match(/QRSIG1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
        const tokenToVerify = tokenMatch ? tokenMatch[0] : searchTerm;
        const verifyRes = await apiFetch("/api/qrsig/verify", {
          method: "POST",
          body: JSON.stringify({ token: tokenToVerify }),
        });
        if (verifyRes.ok && verifyRes.data) {
          const result = verifyRes.data as QrSigVerificationResult;
          setQrVerification(result);
          if (result.status === "verified") {
            showToast(
              `Valid Document e-Signature: ${result.signer?.name || "Authorized"} (${result.signer?.title || "Department Staff"})`,
              "success",
            );
          } else if (result.status === "invalid") {
            showToast(
              `Cryptographic signature validation failed: ${result.reason || "Invalid"}`,
              "error",
            );
          } else if (result.status === "unverifiable") {
            showToast(
              `Signature unverifiable: ${result.reason || "Unknown key"}`,
              "warning",
            );
          }
          if (result.doc?.searchQuery) {
            targetQuery = result.doc.searchQuery;
          }
        }
      } catch (err) {
        console.error("Verification during search error:", err);
      }
    }

    try {
      const res = await apiFetch(
        `/api/datacenter/master-trace?q=${encodeURIComponent(targetQuery)}`,
      );
      if (res.ok) {
        const hits = Array.isArray(res.data) ? res.data : res.data?.data || [];
        setResults(hits);
        // Expand all if searching
        if (targetQuery.length >= 2) {
          const ids = new Set(hits.map((p: any) => p.id));
          setExpandedProjects(ids as any);
        } else {
          setExpandedProjects(new Set());
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsSearching(false);
    }
  };

  useEffect(() => {
    const delayDebounceFn = setTimeout(() => {
      const params = new URLSearchParams(location.search);
      const urlQ = params.get("q") || "";
      if (query !== urlQ) {
        navigate(
          query
            ? `/data-center?q=${encodeURIComponent(query)}`
            : "/data-center",
          { replace: true },
        );
      }
    }, 400);
    return () => clearTimeout(delayDebounceFn);
  }, [query, navigate, location.search]);

  const handleScanSuccess = async (decodedText: string) => {
    let finalQuery = decodedText;
    try {
      if (decodedText.startsWith("http")) {
        const url = new URL(decodedText);
        const qParam = url.searchParams.get("q");
        if (qParam) finalQuery = qParam;
      }
    } catch (e) {}

    try {
      const verifyRes = await apiFetch("/api/qrsig/verify", {
        method: "POST",
        body: JSON.stringify({ token: decodedText }),
      });
      if (verifyRes.ok && verifyRes.data) {
        const result = verifyRes.data as QrSigVerificationResult;
        setQrVerification(result);
        if (result.status === "verified") {
          showToast(
            `Valid Document e-Signature: ${result.signer?.name || "Authorized"} (${result.signer?.title || "Department Staff"})`,
            "success",
          );
        } else if (result.status === "invalid") {
          showToast(
            `Cryptographic signature validation failed: ${result.reason || "Invalid"}`,
            "error",
          );
        } else if (result.status === "unverifiable") {
          showToast(
            `Signature unverifiable: ${result.reason || "Missing public key"}`,
            "warning",
          );
        } else if (result.status === "unsigned") {
          showToast("Scanned item traced in ledger", "info");
        }
        if (result.doc?.searchQuery) {
          finalQuery = result.doc.searchQuery;
        }
      }
    } catch (err) {
      console.error("QR verification error:", err);
    }

    setQuery(finalQuery);
    navigate(`/data-center?q=${encodeURIComponent(finalQuery)}`, {
      replace: true,
    });
    setIsScannerOpen(false);
  };

  const [activeTab, setActiveTab] = useState<"lineage" | "integrity" | "backup">("lineage");

  const toggleExpand = (id: string) => {
    const newSet = new Set(expandedProjects);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setExpandedProjects(newSet);
  };

  return (
    <div className="space-y-6 pb-20 animate-in fade-in duration-500">
      <PageHeader
        title="Master Data & Lineage"
        subtitle="Document lineage & database backups"
        icon={<Database className="w-5 h-5" />}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              onClick={() => setIsScannerOpen(true)}
              leftIcon={<Scan className="w-3.5 h-3.5" />}
            >
              <span className="hidden md:inline">Scan Barcode / QR</span>
              <span className="md:hidden">Scan</span>
            </Button>
          </div>
        }
      />

      {/* Mode Switcher Tabs */}
      <Tabs
        activeId={activeTab}
        onChange={setActiveTab}
        items={[
          {
            id: "lineage",
            label: "Lineage & Master Trace",
            icon: <Database className="w-3.5 h-3.5 text-stone-600" />,
            badge: results.length > 0 ? results.length : undefined,
          },
          {
            id: "integrity",
            label: "Accounting & Stock Integrity",
            icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />,
            badge: "AUDIT",
          },
          {
            id: "backup",
            label: "Cadangan PITR & Snapshot",
            icon: <Cloud className="w-3.5 h-3.5 text-stone-700" />,
            badge: "LAYER-2",
          },
        ]}
      />

      {activeTab === "integrity" && (
        <IntegrityReconciliationWidget onDataChanged={() => performSearch(query)} />
      )}

      {activeTab === "backup" && (
        <DatabaseBackupPanel onDataChanged={() => performSearch(query)} />
      )}

      {activeTab === "lineage" && (
        <>
          <Card padding="none" className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="w-full sm:max-w-md">
          <Input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value) setQrVerification(null);
            }}
            placeholder="Search Project ID, PR, PO, GRN, SKU, or Client..."
            icon={<Search className="w-3.5 h-3.5" />}
            rightIcon={
              query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setQrVerification(null);
                    navigate("/data-center");
                  }}
                  className="p-1 hover:bg-stone-100 rounded text-stone-400 hover:text-stone-700 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : undefined
            }
          />
        </div>
        <div className="flex items-center gap-2 self-end sm:self-auto">
          <Button
            variant="secondary"
            size="xs"
            onClick={() =>
              setExpandedProjects(new Set(results.map((r) => r.id)))
            }
            disabled={results.length === 0}
          >
            Expand All
          </Button>
          <Button
            variant="secondary"
            size="xs"
            onClick={() => setExpandedProjects(new Set())}
            disabled={expandedProjects.size === 0}
          >
            Collapse All
          </Button>
          <Button
            variant="secondary"
            size="icon-xs"
            onClick={() => performSearch(query)}
            disabled={isSearching}
            title="Refresh Data Center"
            aria-label="Refresh Data Center"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isSearching && "animate-spin")} />
          </Button>
        </div>
      </Card>

      {/* Inline Cryptographic e-Signature Verification Banner */}
      <AnimatePresence>
        {qrVerification && qrVerification.status !== "unsigned" && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className={cn(
              "rounded-2xl border p-4 sm:p-5 transition-all shadow-xs",
              qrVerification.status === "verified"
                ? "bg-emerald-50/90 border-emerald-300 text-emerald-950"
                : qrVerification.status === "invalid"
                  ? "bg-rose-50/90 border-rose-300 text-rose-950"
                  : "bg-amber-50/90 border-amber-300 text-amber-950",
            )}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                <div
                  className={cn(
                    "w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border shadow-xs",
                    qrVerification.status === "verified"
                      ? "bg-emerald-600 text-white border-emerald-700"
                      : qrVerification.status === "invalid"
                        ? "bg-rose-600 text-white border-rose-700"
                        : "bg-amber-500 text-white border-amber-600",
                  )}
                >
                  {qrVerification.status === "verified" ? (
                    <ShieldCheck className="w-5 h-5" />
                  ) : (
                    <ShieldAlert className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={cn(
                        "px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase tracking-wider",
                        qrVerification.status === "verified"
                          ? "bg-emerald-200/90 text-emerald-900"
                          : qrVerification.status === "invalid"
                            ? "bg-rose-200/90 text-rose-900"
                            : "bg-amber-200/90 text-amber-900",
                      )}
                    >
                      {qrVerification.status === "verified"
                        ? "Ed25519 Verified Document E-Signature"
                        : qrVerification.status === "invalid"
                          ? "Invalid / Tampered E-Signature"
                          : "Unverifiable Signature Key"}
                    </span>
                    <span className="text-[10px] font-mono text-stone-500">
                      RFC 8032 (QRSig v1)
                    </span>
                  </div>

                  <p className="text-xs font-semibold leading-relaxed">
                    {qrVerification.status === "verified"
                      ? "Cryptographic signature matches registered signer public key and document content hash."
                      : qrVerification.reason ||
                        "Digital signature cryptographic validation did not pass."}
                  </p>

                  {qrVerification.signer && (
                    <div className="pt-2 mt-2 border-t border-emerald-200/80 flex items-center gap-3">
                      <UserAvatar
                        src={qrVerification.signer.avatar_url}
                        name={qrVerification.signer.name}
                        username={qrVerification.signer.username}
                        size="md"
                        className="border-emerald-300 shadow-xs"
                      />
                      <div className="min-w-0">
                        <SignatureIdentityBlock
                          name={qrVerification.signer.name}
                          departmentLevel={qrVerification.signer.title}
                          align="left"
                          withTopBorder={false}
                          compact
                        />
                        <div className="flex items-center gap-2 mt-0.5 text-[9.5px] font-mono text-stone-600 flex-wrap">
                          {qrVerification.doc?.docRef && (
                            <span>Doc: <strong>{qrVerification.doc.docRef}</strong></span>
                          )}
                          {qrVerification.doc?.slot && (
                            <span className="uppercase">Role: {qrVerification.doc.slot}</span>
                          )}
                          <span>KID: {qrVerification.signer.kid.slice(0, 16)}...</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setQrVerification(null)}
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-200/60 transition-colors cursor-pointer shrink-0"
                title="Dismiss signature banner"
                aria-label="Dismiss signature banner"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="space-y-6">
        <AnimatePresence mode="wait">
          {isSearching ? (
            <motion.div
              key="loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-col items-center justify-center py-20 bg-white border border-stone-200/80 rounded-2xl"
            >
              <RefreshCw className="w-7 h-7 text-stone-700 animate-spin mb-3" />
              <span className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                Tracing System Ledger...
              </span>
            </motion.div>
          ) : results.length === 0 ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
            >
              <Card padding="none">
                <EmptyState
                  icon={<Database className="w-6 h-6" />}
                  title="No trace records found"
                  description="We couldn't find any supply chain lineage matching your query. Try scanning a barcode/QR code on materials or adjust search filters."
                />
              </Card>
            </motion.div>
          ) : (
            <motion.div
              key="list"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="card-elegant rounded-2xl overflow-hidden"
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Project / Identity</TableHead>
                    <TableHead>Trace Activity</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>BOM Count</TableHead>
                    <TableHead className="text-right">Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {results.map((proj) => {
                    const isExpanded = expandedProjects.has(proj.id);
                    const numPrs = proj.prs?.length || 0;
                    const numPos = proj.pos?.length || 0;
                    const numGrns = proj.grns?.length || 0;

                    return (
                      <React.Fragment key={proj.id}>
                        <TableRow
                          onClick={() => toggleExpand(proj.id)}
                          className="group cursor-pointer"
                        >
                          <TableCell>
                            <div className="flex items-center gap-4">
                              <div className="w-10 h-10 rounded-xl bg-stone-50 border border-stone-200 flex items-center justify-center shrink-0">
                                <Briefcase className="w-4 h-4 text-stone-500" />
                              </div>
                              <div className="min-w-0">
                                <span className="font-bold font-mono tabular-nums text-stone-900 text-sm truncate block">
                                  {proj.id}
                                </span>
                                <div className="text-[10px] text-stone-500 font-bold uppercase tracking-wider truncate max-w-[220px]">
                                  {proj.name}
                                </div>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2 flex-wrap">
                              {numPrs > 0 && (
                                <Badge variant="info" size="sm" dot>
                                  {numPrs} PR
                                </Badge>
                              )}
                              {numPos > 0 && (
                                <Badge variant="warning" size="sm" dot>
                                  {numPos} PO
                                </Badge>
                              )}
                              {numGrns > 0 && (
                                <Badge variant="success" size="sm" dot>
                                  {numGrns} GRN
                                </Badge>
                              )}
                              {numPrs === 0 &&
                                numPos === 0 &&
                                numGrns === 0 && (
                                  <span className="text-[10px] text-stone-400 font-bold uppercase tracking-widest">
                                    No activity logs
                                  </span>
                                )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                proj.status === "ACTIVE"
                                  ? "success"
                                  : proj.status === "FINISHED"
                                    ? "info"
                                    : proj.status === "CANCELLED"
                                      ? "danger"
                                      : "neutral"
                              }
                              size="sm"
                            >
                              {proj.status}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <span className="text-xs font-bold font-mono tabular-nums text-stone-700">
                              {proj.bom_count || 0} Components
                            </span>
                          </TableCell>
                          <TableCell className="text-right">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleExpand(proj.id);
                              }}
                              className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-stone-50 hover:bg-stone-100 text-stone-500 hover:text-stone-900 transition-colors border border-stone-200/50"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4" />
                              ) : (
                                <ChevronRight className="w-4 h-4" />
                              )}
                            </button>
                          </TableCell>
                        </TableRow>

                        {/* Expanded lineage panel with modern clean horizontal stepper layout */}
                        {isExpanded && (
                          <TableRow className="bg-stone-50/20">
                            <TableCell
                              colSpan={5}
                              className="px-6 py-6 border-b border-stone-100 bg-stone-50/10"
                            >
                              <div className="space-y-6">
                                {/* MASTER ERP LINEAGE METRICS */}
                                <div className="bg-white p-6 rounded-2xl border border-stone-200/90 shadow-3xs space-y-6">
                                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-stone-100">
                                      <div>
                                        <h4 className="text-xs font-bold text-stone-900 uppercase tracking-wider">
                                          End-to-End Operational Lineage Ledger
                                        </h4>
                                        <p className="text-[10px] text-stone-500 font-medium mt-1">
                                          Real-time trace integrity from initial
                                          Sales Quotation down to Commercial
                                          Invoice billing.
                                        </p>
                                      </div>
                                      <span className="text-[10px] text-stone-500 font-bold bg-stone-50 border border-stone-200 px-3 py-1.5 rounded-xl uppercase tracking-[0.1em]">
                                        Linked Status Traceability
                                      </span>
                                    </div>

                                    {/* 6-Step Visual Bento Process Map */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
                                      {/* STEP 1: QUOTATION */}
                                      <div
                                        className={cn(
                                          "p-4 rounded-2xl border text-xs transition-all flex flex-col justify-between space-y-3 shadow-3xs",
                                          proj.quotation
                                            ? "bg-emerald-50/15 border-emerald-200/60"
                                            : "bg-stone-50/20 border-stone-250/50",
                                        )}
                                      >
                                        <div className="space-y-1.5">
                                          <div className="flex justify-between items-start">
                                            <span className="text-[8px] font-bold text-stone-400 uppercase tracking-widest">
                                              1. Quotation
                                            </span>
                                            {proj.quotation ? (
                                              <span className="bg-emerald-50 text-emerald-700 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase">
                                                Linked
                                              </span>
                                            ) : (
                                              <span className="bg-stone-100 text-stone-500 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase">
                                                Pending
                                              </span>
                                            )}
                                          </div>
                                          {proj.quotation ? (
                                            <div className="space-y-1 text-stone-800">
                                              <div className="font-bold font-mono text-stone-900 truncate">
                                                {
                                                  proj.quotation
                                                    .quotation_number
                                                }
                                              </div>
                                              <div className="text-[9px] font-bold text-stone-600 truncate">
                                                {proj.quotation.title}
                                              </div>
                                              <div className="text-[9px] text-stone-500 font-medium truncate">
                                                Client:{" "}
                                                {proj.quotation.customer_name}
                                              </div>
                                            </div>
                                          ) : (
                                            <div className="text-[9px] text-stone-400 font-medium">
                                              No associated sales quotation was
                                              found.
                                            </div>
                                          )}
                                        </div>
                                        {proj.quotation && (
                                          <div className="text-[10px] font-mono font-bold text-stone-600 bg-emerald-50/45 px-2 py-1 rounded w-fit mt-1">
                                            {formatIDR(
                                              proj.quotation.amount || 0,
                                            )}
                                          </div>
                                        )}
                                      </div>

                                      {/* STEP 2: NOTICE TO PROCEED (NTP) */}
                                      <div
                                        className={cn(
                                          "p-4 rounded-2xl border text-xs transition-all flex flex-col justify-between space-y-3 shadow-3xs",
                                          proj.ntp
                                            ? "bg-emerald-50/15 border-emerald-200/60"
                                            : "bg-stone-50/20 border-stone-250/50",
                                        )}
                                      >
                                        <div className="space-y-1.5">
                                          <div className="flex justify-between items-start">
                                            <span className="text-[8px] font-bold text-stone-400 uppercase tracking-widest">
                                              2. Notice to Proceed (NTP)
                                            </span>
                                            {proj.ntp ? (
                                              <span className="bg-emerald-50 text-emerald-700 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase font-mono">
                                                Released
                                              </span>
                                            ) : (
                                              <span className="bg-stone-100 text-stone-500 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase font-mono">
                                                Pending
                                              </span>
                                            )}
                                          </div>
                                          {proj.ntp ? (
                                            <div className="space-y-1 text-stone-800">
                                              <div className="font-bold font-mono text-stone-900 truncate">
                                                {proj.ntp.ntp_number}
                                              </div>
                                              <div className="text-[9px] text-stone-500 font-medium font-mono">
                                                Issued:{" "}
                                                {new Date(
                                                  proj.ntp.created_at,
                                                ).toLocaleDateString("en-US", {
                                                  timeZone: "Asia/Jakarta",
                                                })}
                                              </div>
                                              <div className="text-[8px] text-stone-400 uppercase font-bold tracking-wider mt-1">
                                                OFFICIAL DOCUMENT
                                              </div>
                                            </div>
                                          ) : (
                                            <div className="text-[9px] text-stone-400 font-medium">
                                              Awaiting Notice to Proceed (NTP)
                                              authorization.
                                            </div>
                                          )}
                                        </div>
                                      </div>

                                      {/* STEP 3: MANUFACTURING / PURCHASING */}
                                      <div
                                        className={cn(
                                          "p-4 rounded-2xl border text-xs transition-all flex flex-col justify-between space-y-3 shadow-3xs",
                                          (proj.prs?.length || 0) > 0
                                            ? "bg-emerald-50/15 border-emerald-200/60"
                                            : "bg-stone-50/20 border-stone-250/50",
                                        )}
                                      >
                                        <div className="space-y-1.5">
                                          <div className="flex justify-between items-start">
                                            <span className="text-[8px] font-bold text-stone-400 uppercase tracking-widest">
                                              3. Materials
                                            </span>
                                            {(proj.prs?.length || 0) > 0 ? (
                                              <span className="bg-emerald-50 text-emerald-700 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase">
                                                Procuring
                                              </span>
                                            ) : (
                                              <span className="bg-stone-100 text-stone-500 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase">
                                                None
                                              </span>
                                            )}
                                          </div>
                                          <div className="space-y-1 font-mono text-[9px] text-stone-600 font-bold">
                                            <div className="flex justify-between items-center text-stone-700">
                                              <span>Requisitions:</span>
                                              <span className="text-stone-900">
                                                {proj.prs?.length || 0} PR
                                              </span>
                                            </div>
                                            <div className="flex justify-between items-center text-stone-700">
                                              <span>Purchases:</span>
                                              <span className="text-stone-900">
                                                {proj.pos?.length || 0} PO
                                              </span>
                                            </div>
                                            <div className="flex justify-between items-center text-stone-700">
                                              <span>Receipts:</span>
                                              <span className="text-stone-900">
                                                {proj.grns?.length || 0} GRN
                                              </span>
                                            </div>
                                          </div>
                                        </div>
                                      </div>

                                      {/* STEP 4: FINISHED GOODS */}
                                      <div
                                        className={cn(
                                          "p-4 rounded-2xl border text-xs transition-all flex flex-col justify-between space-y-3 shadow-3xs",
                                          proj.finished_goods &&
                                            proj.finished_goods.length > 0
                                            ? "bg-emerald-50/15 border-emerald-200/60"
                                            : "bg-stone-50/20 border-stone-250/50",
                                        )}
                                      >
                                        <div className="space-y-1.5">
                                          <div className="flex justify-between items-start">
                                            <span className="text-[8px] font-bold text-stone-400 uppercase tracking-widest">
                                              4. Finished Goods
                                            </span>
                                            {proj.finished_goods &&
                                            proj.finished_goods.length > 0 ? (
                                              <span className="bg-emerald-50 text-emerald-700 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase">
                                                Recorded
                                              </span>
                                            ) : (
                                              <span className="bg-stone-100 text-stone-500 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase">
                                                Awaiting
                                              </span>
                                            )}
                                          </div>
                                          {proj.finished_goods &&
                                          proj.finished_goods.length > 0 ? (
                                            <div className="space-y-1 text-stone-805 font-sans">
                                              <div className="font-bold font-mono text-stone-900 truncate">
                                                {proj.finished_goods[0]
                                                  .item_code ||
                                                  proj.finished_goods[0].id}
                                              </div>
                                              <div className="text-[9px] text-stone-600 truncate font-semibold">
                                                {
                                                  proj.finished_goods[0]
                                                    .item_name
                                                }
                                              </div>
                                              <div className="text-[9px] font-bold text-emerald-800 bg-emerald-50/50 px-1.5 py-0.5 rounded w-fit mt-1">
                                                Produced:{" "}
                                                {proj.finished_goods[0]
                                                  .free_stock ||
                                                  proj.finished_goods[0].qty ||
                                                  0}{" "}
                                                units
                                              </div>
                                            </div>
                                          ) : (
                                            <div className="text-[9px] text-stone-400 font-medium font-sans">
                                              No production outputs registered.
                                            </div>
                                          )}
                                        </div>
                                      </div>

                                      {/* STEP 5: DELIVERY NOTE */}
                                      <div
                                        className={cn(
                                          "p-4 rounded-2xl border text-xs transition-all flex flex-col justify-between space-y-3 shadow-3xs",
                                          proj.delivery_notes &&
                                            proj.delivery_notes.length > 0
                                            ? "bg-emerald-50/15 border-emerald-200/60"
                                            : "bg-stone-50/20 border-stone-250/50",
                                        )}
                                      >
                                        <div className="space-y-1.5">
                                          <div className="flex justify-between items-start">
                                            <span className="text-[8px] font-bold text-stone-400 uppercase tracking-widest">
                                              5. Delivery Note
                                            </span>
                                            {proj.delivery_notes &&
                                            proj.delivery_notes.length > 0 ? (
                                              <span className="bg-emerald-50 text-emerald-700 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase">
                                                Shipped
                                              </span>
                                            ) : (
                                              <span className="bg-stone-100 text-stone-500 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase">
                                                Awaiting
                                              </span>
                                            )}
                                          </div>
                                          {proj.delivery_notes &&
                                          proj.delivery_notes.length > 0 ? (
                                            <div className="space-y-1 text-stone-800">
                                              <div className="font-bold font-mono text-stone-900 truncate">
                                                {
                                                  proj.delivery_notes[0]
                                                    .delivery_note_number
                                                }
                                              </div>
                                              <div className="text-[9px] text-stone-500 font-medium font-mono">
                                                Sent:{" "}
                                                {new Date(
                                                  proj.delivery_notes[0]
                                                    .created_at ||
                                                    proj.delivery_notes[0]
                                                      .delivery_date,
                                                ).toLocaleDateString("en-US", {
                                                  timeZone: "Asia/Jakarta",
                                                })}
                                              </div>
                                              <div className="text-[9px] text-stone-600 truncate font-semibold">
                                                Recipient:{" "}
                                                {proj.delivery_notes[0]
                                                  .recipient_name || "N/A"}
                                              </div>
                                            </div>
                                          ) : (
                                            <div className="text-[9px] text-stone-400 font-medium">
                                              No shipping records verified.
                                            </div>
                                          )}
                                        </div>
                                      </div>

                                      {/* STEP 6: COMMERCIAL INVOICE */}
                                      <div
                                        className={cn(
                                          "p-4 rounded-2xl border text-xs transition-all flex flex-col justify-between space-y-3 shadow-3xs",
                                          proj.commercial_invoices &&
                                            proj.commercial_invoices.length > 0
                                            ? "bg-emerald-50/15 border-emerald-200/60"
                                            : "bg-stone-50/20 border-stone-250/50",
                                        )}
                                      >
                                        <div className="space-y-1.5">
                                          <div className="flex justify-between items-start">
                                            <span className="text-[8px] font-bold text-stone-400 uppercase tracking-widest">
                                              6. Invoice
                                            </span>
                                            {proj.commercial_invoices &&
                                            proj.commercial_invoices.length >
                                              0 ? (
                                              <span
                                                className={cn(
                                                  "text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase",
                                                  proj.commercial_invoices[0]
                                                    .status === "PAID"
                                                    ? "bg-emerald-100 text-emerald-800"
                                                    : "bg-amber-100 text-amber-800",
                                                )}
                                              >
                                                {
                                                  proj.commercial_invoices[0]
                                                    .status
                                                }
                                              </span>
                                            ) : (
                                              <span className="bg-stone-100 text-stone-500 text-[8px] px-1.5 py-0.5 rounded font-extrabold uppercase">
                                                Unbilled
                                              </span>
                                            )}
                                          </div>
                                          {proj.commercial_invoices &&
                                          proj.commercial_invoices.length >
                                            0 ? (
                                            <div className="space-y-1 text-stone-800">
                                              <div className="font-bold font-mono text-stone-900 truncate">
                                                {
                                                  proj.commercial_invoices[0]
                                                    .invoice_number
                                                }
                                              </div>
                                              <div className="text-[9px] text-stone-550 font-mono font-medium">
                                                Due:{" "}
                                                {new Date(
                                                  proj.commercial_invoices[0]
                                                    .due_date,
                                                ).toLocaleDateString("en-US", {
                                                  timeZone: "Asia/Jakarta",
                                                })}
                                              </div>
                                              <div className="text-[9.5px] font-bold text-stone-800 font-mono mt-1">
                                                {formatIDR(
                                                  proj.commercial_invoices[0]
                                                    .total_amount || 0,
                                                )}
                                              </div>
                                            </div>
                                          ) : (
                                            <div className="text-[9px] text-stone-400 font-medium">
                                              Invoicing has not been completed.
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex justify-between border-b border-stone-200/55 pb-4 mt-8">
                                    <span className="text-[10px] text-stone-500 font-bold bg-white border border-stone-200 px-4 py-2 rounded-xl shadow-xs uppercase tracking-[0.2em]">
                                      Manufacturing flow details: PR &rarr; PO
                                      &rarr; GRN
                                    </span>
                                  </div>

                                  {(() => {
                                    const prAssociatedIds = new Set<string>();
                                    const flows: Array<{
                                      prs: any[];
                                      po: any | null;
                                      grns: any[];
                                    }> = [];

                                    // 1. Group PO-driven transactions
                                    proj.pos?.forEach((po: any) => {
                                      const associatedPrs =
                                        proj.prs?.filter((pr: any) => {
                                          if (po.pr_numbers) {
                                            return po.pr_numbers
                                              .toLowerCase()
                                              .includes(
                                                pr.pr_number.toLowerCase(),
                                              );
                                          }
                                          const poCodes =
                                            po.items?.map(
                                              (it: any) => it.item_code,
                                            ) || [];
                                          const prCodes =
                                            pr.items?.map(
                                              (it: any) => it.item_code,
                                            ) || [];
                                          return prCodes.some((c: string) =>
                                            poCodes.includes(c),
                                          );
                                        }) || [];

                                      associatedPrs.forEach((pr: any) =>
                                        prAssociatedIds.add(pr.id),
                                      );

                                      const associatedGrns =
                                        proj.grns?.filter(
                                          (grn: any) => grn.po_id === po.id,
                                        ) || [];

                                      flows.push({
                                        prs: associatedPrs,
                                        po: po,
                                        grns: associatedGrns,
                                      });
                                    });

                                    // 2. Fetch standalone/waiting PR transactions
                                    proj.prs?.forEach((pr: any) => {
                                      if (!prAssociatedIds.has(pr.id)) {
                                        flows.push({
                                          prs: [pr],
                                          po: null,
                                          grns: [],
                                        });
                                      }
                                    });

                                    if (flows.length === 0) {
                                      return (
                                        <div className="border border-dashed border-stone-200 rounded-3xl p-8 text-center bg-white">
                                          <span className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                                            No Lineage Flow Found
                                          </span>
                                        </div>
                                      );
                                    }

                                    return (
                                      <div className="space-y-6">
                                        {flows.map((flow, idx) => (
                                          <div
                                            key={idx}
                                            className="bg-white border border-stone-200 rounded-3xl p-6 shadow-3xs relative overflow-hidden"
                                          >
                                            {/* Flow Index badge */}
                                            <div className="flex items-center justify-between mb-4 pb-3 border-b border-stone-100">
                                              <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-700 bg-emerald-50 border border-emerald-100/50 px-2.5 py-1 rounded-lg">
                                                Flow Transaction #{idx + 1}
                                              </span>
                                              <span className="text-[9px] font-mono text-stone-400 font-bold">
                                                {flow.po
                                                  ? `Linked: PO ${flow.po.po_number}`
                                                  : "Draft Phase"}
                                              </span>
                                            </div>

                                            {/* Responsive horizontal flow stepper column wrapper */}
                                            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
                                              {/* Component 1: PR columns details */}
                                              <div className="bg-stone-50/50 rounded-2xl p-4 border border-stone-100 flex flex-col justify-between">
                                                <div>
                                                  <div className="flex items-center gap-2 mb-3">
                                                    <div className="w-5.5 h-5.5 rounded-lg bg-stone-100 border border-stone-200 flex items-center justify-center text-stone-700 shrink-0">
                                                      <ClipboardList className="w-3.5 h-3.5" />
                                                    </div>
                                                    <h4 className="text-[9px] font-bold uppercase tracking-widest text-stone-400">
                                                      1. Purchase Requests (
                                                      {flow.prs.length})
                                                    </h4>
                                                  </div>

                                                  <div className="space-y-3">
                                                    {flow.prs.map((pr: any) => {
                                                      const isDocExpanded =
                                                        expandedDocs.has(pr.id);
                                                      return (
                                                        <div
                                                          key={pr.id}
                                                          onClick={(e) =>
                                                            toggleDocExpand(
                                                              pr.id,
                                                              e,
                                                            )
                                                          }
                                                          className={cn(
                                                            "bg-white border rounded-2xl p-3.5 shadow-3xs cursor-pointer select-none transition-all",
                                                            isDocExpanded
                                                              ? "border-stone-500 ring-2 ring-stone-900/5"
                                                              : "border-stone-200/80 hover:border-stone-300",
                                                          )}
                                                        >
                                                          <div className="flex justify-between items-start mb-1">
                                                            <span className="text-xs font-bold text-stone-900">
                                                              {pr.pr_number}
                                                            </span>
                                                            <span className="text-[8px] font-extrabold px-1.5 py-0.5 rounded-md bg-stone-150/70 text-stone-600 uppercase tracking-widest">
                                                              {pr.status}
                                                            </span>
                                                          </div>
                                                          <div className="flex items-center gap-1.5 text-[9px] text-stone-550 font-bold uppercase tracking-wider mt-2.5">
                                                            <Clock className="w-3 h-3 text-stone-400" />
                                                            Urgency:{" "}
                                                            <span
                                                              className={cn(
                                                                pr.urgency ===
                                                                  "URGENT"
                                                                  ? "text-amber-600 font-bold"
                                                                  : "text-stone-500",
                                                              )}
                                                            >
                                                              {pr.urgency}
                                                            </span>
                                                          </div>

                                                          {pr.items &&
                                                            pr.items.length >
                                                              0 && (
                                                              <div className="mt-3 flex items-center justify-between text-[8px] font-bold uppercase tracking-wider text-stone-400 hover:text-stone-600 border-t border-stone-100 pt-2.5 transition-colors">
                                                                <span>
                                                                  Items (
                                                                  {
                                                                    pr.items
                                                                      .length
                                                                  }
                                                                  )
                                                                </span>
                                                                <ChevronDown
                                                                  className={cn(
                                                                    "w-3 h-3 transition-transform duration-250",
                                                                    isDocExpanded &&
                                                                      "rotate-180 text-stone-900",
                                                                  )}
                                                                />
                                                              </div>
                                                            )}

                                                          {isDocExpanded &&
                                                            pr.items && (
                                                              <div className="mt-2.5 space-y-1.5">
                                                                {pr.items.map(
                                                                  (
                                                                    item: any,
                                                                  ) => (
                                                                    <div
                                                                      key={
                                                                        item.id
                                                                      }
                                                                      className="text-[9px] bg-stone-50 rounded-xl p-2 border border-stone-100 font-sans"
                                                                    >
                                                                      <div className="font-extrabold text-stone-800 line-clamp-2">
                                                                        {
                                                                          item.item_name
                                                                        }
                                                                      </div>
                                                                      <div className="text-[7.5px] text-stone-400 font-mono mt-0.5 uppercase tracking-wide">
                                                                        {
                                                                          item.item_code
                                                                        }
                                                                      </div>
                                                                      <div className="flex items-center justify-between mt-1.5 text-[8px] font-bold text-stone-500">
                                                                        <span className="bg-white border border-stone-200/50 px-1 py-0.5 rounded text-stone-700">
                                                                          Qty:{" "}
                                                                          {
                                                                            item.qty
                                                                          }
                                                                        </span>
                                                                      </div>
                                                                      {(item.dimension ||
                                                                        item.spec) && (
                                                                        <div className="text-[7.5px] text-stone-405 bg-stone-100/50 p-1 rounded mt-1.5 font-medium truncate">
                                                                          {item.dimension && (
                                                                            <span>
                                                                              Dim:{" "}
                                                                              {
                                                                                item.dimension
                                                                              }
                                                                            </span>
                                                                          )}
                                                                          {item.dimension &&
                                                                            item.spec && (
                                                                              <span className="mx-1">
                                                                                |
                                                                              </span>
                                                                            )}
                                                                          {item.spec && (
                                                                            <span>
                                                                              Spec:{" "}
                                                                              {
                                                                                item.spec
                                                                              }
                                                                            </span>
                                                                          )}
                                                                        </div>
                                                                      )}
                                                                    </div>
                                                                  ),
                                                                )}
                                                              </div>
                                                            )}
                                                        </div>
                                                      );
                                                    })}
                                                  </div>
                                                </div>
                                              </div>

                                              {/* Component 2: PO Details */}
                                              <div className="bg-stone-50/50 rounded-2xl p-4 border border-stone-100 flex flex-col justify-between">
                                                <div>
                                                  <div className="flex items-center gap-2 mb-3">
                                                    <div className="w-5.5 h-5.5 rounded-lg bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-600 shrink-0">
                                                      <ShoppingCart className="w-3.5 h-3.5" />
                                                    </div>
                                                    <h4 className="text-[9px] font-bold uppercase tracking-widest text-stone-400">
                                                      2. Purchase Order
                                                    </h4>
                                                  </div>

                                                  {flow.po ? (
                                                    (() => {
                                                      const po = flow.po;
                                                      const isDocExpanded =
                                                        expandedDocs.has(po.id);
                                                      return (
                                                        <div
                                                          onClick={(e) =>
                                                            toggleDocExpand(
                                                              po.id,
                                                              e,
                                                            )
                                                          }
                                                          className={cn(
                                                            "bg-white border rounded-2xl p-3.5 shadow-3xs cursor-pointer select-none transition-all",
                                                            isDocExpanded
                                                              ? "border-amber-400 ring-2 ring-amber-900/[0.02]"
                                                              : "border-stone-200/80 hover:border-stone-300",
                                                          )}
                                                        >
                                                          <div className="flex justify-between items-start mb-1">
                                                            <span className="text-xs font-bold text-stone-900">
                                                              {po.po_number}
                                                            </span>
                                                            <span className="text-[8px] font-extrabold px-1.5 py-0.5 rounded-md bg-stone-150/70 text-stone-600 uppercase tracking-widest">
                                                              {po.status}
                                                            </span>
                                                          </div>
                                                          <div className="text-[9px] text-stone-550 font-bold uppercase tracking-wider mt-2.5 truncate">
                                                            Vendor:{" "}
                                                            <span className="text-stone-850 font-bold">
                                                              {po.supplier_name ||
                                                                "N/A"}
                                                            </span>
                                                          </div>

                                                          {po.items &&
                                                            po.items.length >
                                                              0 && (
                                                              <div className="mt-3 flex items-center justify-between text-[8px] font-bold uppercase tracking-wider text-stone-400 hover:text-stone-600 border-t border-stone-100 pt-2.5 transition-colors">
                                                                <span>
                                                                  Items (
                                                                  {
                                                                    po.items
                                                                      .length
                                                                  }
                                                                  )
                                                                </span>
                                                                <ChevronDown
                                                                  className={cn(
                                                                    "w-3 h-3 transition-transform duration-250",
                                                                    isDocExpanded &&
                                                                      "rotate-180 text-stone-900",
                                                                  )}
                                                                />
                                                              </div>
                                                            )}

                                                          {isDocExpanded &&
                                                            po.items && (
                                                              <div className="mt-2.5 space-y-1.5">
                                                                {po.items.map(
                                                                  (
                                                                    item: any,
                                                                  ) => (
                                                                    <div
                                                                      key={
                                                                        item.id
                                                                      }
                                                                      className="text-[9px] bg-stone-50 rounded-xl p-2 border border-stone-100 font-sans"
                                                                    >
                                                                      <div className="font-extrabold text-stone-800 line-clamp-2">
                                                                        {
                                                                          item.item_name
                                                                        }
                                                                      </div>
                                                                      <div className="text-[7.5px] text-stone-400 font-mono mt-0.5 uppercase tracking-wide">
                                                                        {
                                                                          item.item_code
                                                                        }
                                                                      </div>
                                                                      <div className="flex items-center justify-between mt-1.5 text-[8px] font-bold text-stone-500">
                                                                        <span className="bg-white border border-stone-200/50 px-1 py-0.5 rounded text-stone-700">
                                                                          Qty:{" "}
                                                                          {
                                                                            item.qty
                                                                          }
                                                                        </span>
                                                                      </div>
                                                                      {(item.dimension ||
                                                                        item.spec) && (
                                                                        <div className="text-[7.5px] text-stone-405 bg-stone-100/50 p-1 rounded mt-1.5 font-medium truncate">
                                                                          {item.dimension && (
                                                                            <span>
                                                                              Dim:{" "}
                                                                              {
                                                                                item.dimension
                                                                              }
                                                                            </span>
                                                                          )}
                                                                          {item.dimension &&
                                                                            item.spec && (
                                                                              <span className="mx-1">
                                                                                |
                                                                              </span>
                                                                            )}
                                                                          {item.spec && (
                                                                            <span>
                                                                              Spec:{" "}
                                                                              {
                                                                                item.spec
                                                                              }
                                                                            </span>
                                                                          )}
                                                                        </div>
                                                                      )}
                                                                    </div>
                                                                  ),
                                                                )}
                                                              </div>
                                                            )}
                                                        </div>
                                                      );
                                                    })()
                                                  ) : (
                                                    <div className="border border-dashed border-stone-200 rounded-2xl p-5 text-center bg-stone-100/20 py-8">
                                                      <span className="text-[9px] font-bold uppercase tracking-widest text-stone-400 block mb-1">
                                                        Awaiting PO Output
                                                      </span>
                                                      <p className="text-[8px] text-stone-400 font-bold max-w-[180px] mx-auto leading-normal">
                                                        The engineering
                                                        requisition is
                                                        registered but vendor
                                                        purchase orders have not
                                                        been created.
                                                      </p>
                                                    </div>
                                                  )}
                                                </div>
                                              </div>

                                              {/* Component 3: Consolidated GRN Details */}
                                              <div className="bg-stone-50/50 rounded-2xl p-4 border border-stone-100 flex flex-col justify-between">
                                                <div>
                                                  <div className="flex items-center gap-2 mb-3">
                                                    <div className="w-5.5 h-5.5 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
                                                      <Package className="w-3.5 h-3.5" />
                                                    </div>
                                                    <h4 className="text-[9px] font-bold uppercase tracking-widest text-stone-400">
                                                      3. Goods Receipts
                                                      (Unified)
                                                    </h4>
                                                  </div>

                                                  {flow.grns &&
                                                  flow.grns.length > 0 ? (
                                                    <div className="space-y-3">
                                                      {flow.grns.map(
                                                        (grn: any) => {
                                                          const isDocExpanded =
                                                            expandedDocs.has(
                                                              grn.id,
                                                            );
                                                          const isRejected =
                                                            grn.qc_status ===
                                                            "REJECTED";
                                                          return (
                                                            <div
                                                              key={grn.id}
                                                              onClick={(e) =>
                                                                toggleDocExpand(
                                                                  grn.id,
                                                                  e,
                                                                )
                                                              }
                                                              className={cn(
                                                                "border rounded-2xl p-3.5 shadow-3xs cursor-pointer select-none transition-all",
                                                                isDocExpanded
                                                                  ? isRejected
                                                                    ? "border-rose-450 ring-2 ring-rose-950/[0.01] bg-white text-stone-900"
                                                                    : "border-emerald-400 ring-2 ring-emerald-900/[0.02] bg-white"
                                                                  : "border-stone-200/80 bg-white hover:border-stone-300",
                                                                isRejected
                                                                  ? "bg-rose-50/30 border-rose-200"
                                                                  : "",
                                                              )}
                                                            >
                                                              <div className="flex justify-between items-start mb-1">
                                                                <div>
                                                                  <span className="text-xs font-bold text-stone-900 block">
                                                                    {grn.grn_id}
                                                                  </span>
                                                                  {grn.rejected_grn_doc && (
                                                                    <span className="inline-flex mt-0.5 text-[7px] bg-amber-50 text-amber-705 border border-amber-200 px-1 py-0.2 rounded font-bold font-mono">
                                                                      REISSUE OF{" "}
                                                                      {
                                                                        grn.rejected_grn_doc
                                                                      }
                                                                    </span>
                                                                  )}
                                                                </div>
                                                                <span
                                                                  className={cn(
                                                                    "text-[8px] font-bold px-1.5 py-0.5 rounded-md uppercase tracking-widest",
                                                                    grn.qc_status ===
                                                                      "PASSED"
                                                                      ? "bg-emerald-50 text-emerald-700 border border-emerald-100"
                                                                      : grn.qc_status ===
                                                                          "REJECTED"
                                                                        ? "bg-rose-50 text-rose-700 border border-rose-200"
                                                                        : "bg-stone-100 text-stone-600",
                                                                  )}
                                                                >
                                                                  {grn.qc_status ||
                                                                    "PENDING"}
                                                                </span>
                                                              </div>
                                                              <div className="text-[9px] text-stone-550 font-bold uppercase tracking-wider mt-2.5 flex items-center gap-1.5">
                                                                <CheckCircle className="w-3.5 h-3.5 text-stone-400" />
                                                                Received:{" "}
                                                                <span className="text-stone-850 font-bold">
                                                                  {grn.received_date
                                                                    ? new Date(
                                                                        grn.received_date,
                                                                      ).toLocaleDateString(
                                                                        "en-US",
                                                                        {
                                                                          timeZone:
                                                                            "Asia/Jakarta",
                                                                        },
                                                                      )
                                                                    : "-"}
                                                                </span>
                                                              </div>

                                                              {grn.items &&
                                                                grn.items
                                                                  .length >
                                                                  0 && (
                                                                  <div className="mt-3 flex items-center justify-between text-[8px] font-bold uppercase tracking-wider text-stone-400 hover:text-stone-600 border-t border-stone-100 pt-2.5 transition-colors">
                                                                    <span>
                                                                      Items (
                                                                      {
                                                                        grn
                                                                          .items
                                                                          .length
                                                                      }
                                                                      )
                                                                    </span>
                                                                    <ChevronDown
                                                                      className={cn(
                                                                        "w-3 h-3 transition-transform duration-250",
                                                                        isDocExpanded &&
                                                                          "rotate-180 text-stone-900",
                                                                      )}
                                                                    />
                                                                  </div>
                                                                )}

                                                              {isDocExpanded &&
                                                                grn.items && (
                                                                  <div className="mt-2.5 space-y-1.5">
                                                                    {grn.items.map(
                                                                      (
                                                                        item: any,
                                                                      ) => (
                                                                        <div
                                                                          key={
                                                                            item.id
                                                                          }
                                                                          className="text-[9px] bg-stone-50 rounded-xl p-2 border border-stone-100 font-sans"
                                                                        >
                                                                          <div className="font-extrabold text-stone-800 line-clamp-2">
                                                                            {
                                                                              item.item_name
                                                                            }
                                                                          </div>
                                                                          <div className="text-[7.5px] text-stone-400 font-mono mt-0.5 uppercase tracking-wide">
                                                                            {
                                                                              item.item_code
                                                                            }
                                                                          </div>
                                                                          <div className="flex items-center justify-between mt-1.5 text-[8px] font-bold text-stone-500">
                                                                            <span className="bg-white border border-stone-200/50 px-1 py-0.5 rounded text-stone-700">
                                                                              Qty
                                                                              Recv:{" "}
                                                                              {
                                                                                item.qty
                                                                              }
                                                                            </span>
                                                                          </div>
                                                                        </div>
                                                                      ),
                                                                    )}
                                                                  </div>
                                                                )}
                                                            </div>
                                                          );
                                                        },
                                                      )}
                                                    </div>
                                                  ) : (
                                                    <div className="border border-dashed border-stone-200 rounded-2xl p-5 text-center bg-stone-100/20 py-8">
                                                      <span className="text-[9px] font-bold uppercase tracking-widest text-stone-400 block mb-1">
                                                        Awaiting Delivery
                                                      </span>
                                                      <p className="text-[8px] text-stone-400 font-bold max-w-[180px] mx-auto leading-normal">
                                                        Supplier has not
                                                        delivery components. GRN
                                                        record will instantiate
                                                        upon physical quality
                                                        check.
                                                      </p>
                                                    </div>
                                                  )}
                                                </div>
                                              </div>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    );
                                  })()}
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </motion.div>
          )}
        </AnimatePresence>
      </div>
      </>
      )}

      <AnimatePresence>
        {isScannerOpen && (
          <Suspense fallback={<Loader fullScreen text="Loading Scanner..." />}>
            <ScannerModal
              isOpen={isScannerOpen}
              onScan={handleScanSuccess}
              onClose={() => setIsScannerOpen(false)}
            />
          </Suspense>
        )}
      </AnimatePresence>
    </div>
  );
}
