import React, { useMemo, useRef, useState } from "react";
import { Modal } from "@/shared/ui/Modal";
import { Button } from "@/shared/ui/Button";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { canViewDocFinancials } from "@/utils/rbacFinancials";
import { ConfidentialBadge } from "@/shared/components/ConfidentialBadge";
import { PdfPreviewWrapper } from "@/shared/components/PdfPreviewWrapper";
import { generatePDF } from "@/services/pdfExportService";
import { formatIDR } from "@/utils/format";
import { Download } from "lucide-react";
import { QrSigBadge, QrSigStampCard } from "@/shared/components/QrSigBadge";
import { SignatureIdentityBlock } from "@/shared/components/SignatureIdentityBlock";
import {
  resolveSignerIdentity,
  useUserDirectory,
} from "@/utils/signatureIdentity";

export interface MasterPrPreviewLine {
  id: string;
  wave_number: number;
  station_focus: string;
  lot_split_label?: string;
  item_id?: string;
  item_code: string;
  item_name: string;
  spec?: string;
  uom: string;
  product_node_name?: string | null;
  preferred_supplier_id?: string | null;
  preferred_supplier_name?: string | null;
  order_release_date?: string | null;
  expected_delivery_date: string;
  feasible_delivery_date?: string | null;
  production_need_date?: string | null;
  delay_gap_days?: number;
  is_expedite_required?: boolean;
  lot_sizing_policy?: string;
  lead_time_days?: number;
  open_po_credit_qty?: number;
  safety_stock_qty?: number;
  contention_shortfall_qty?: number;
  allocated_wave_qty: number;
  baseline_required_qty?: number;
  unit_price: number;
  subtotal_cost: number;
  is_rfq?: boolean;
  price_source?: string;
  price_as_of?: string | null;
  line_status:
    | "UNSYNCED"
    | "PR_DRAFTED"
    | "PR_AUTHORIZED"
    | "PO_LINKED"
    | "GRN_RECEIVED";
  po_number?: string | null;
}

export interface ConsolidatedPrLine {
  consolidated_key: string;
  pr_item_id?: string | null;
  item_id: string;
  item_code: string;
  item_name: string;
  spec?: string;
  uom: string;
  total_qty: number;
  unit_price: number;
  subtotal_cost: number;
  is_rfq?: boolean;
  price_source?: string;
  price_as_of?: string | null;
  expected_delivery_date: string;
  target_arrival_date?: string | null;
  station_need_date?: string | null;
  delay_gap_days: number;
  is_expedite_required: boolean;
  lot_sizing_policy?: string;
  preferred_supplier_id?: string | null;
  preferred_supplier_name?: string | null;
  po_number?: string | null;
  line_status: MasterPrPreviewLine["line_status"];
  wave_numbers: number[];
  source_allocations: Array<{
    plan_item_id: string;
    wave_number: number;
    station_focus: string;
    product_node_name?: string | null;
    qty: number;
    station_need_date?: string | null;
  }>;
}

export interface ReconciliationRow {
  item_code: string;
  item_name: string;
  uom: string;
  product_node_name?: string | null;
  baseline_required_qty: number;
  total_allocated_qty: number;
  moq?: number;
  expected_min_ordered_qty?: number;
  moq_surplus_qty?: number;
  variance_qty: number;
  is_balanced: boolean;
  balance_reason?: string;
  wave_splits: {
    wave_number: number;
    station_focus: string;
    allocated_qty: number;
    target_arrival_date: string;
    wave_status: string;
  }[];
}

interface MasterPrOutputPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectName: string;
  spkNumber?: string | null;
  planCode?: string | null;
  strategyLabel: string;
  masterPrNumber: string;
  masterPrStatus: string;
  createdAt?: string | null;
  requesterName?: string | null;
  lines: MasterPrPreviewLine[];
  consolidatedLines?: ConsolidatedPrLine[];
  reconciliationMatrix: ReconciliationRow[];
  totalEstimatedBudget: number;
  canAuthorizeMasterPr?: boolean;
  isAuthorizing?: boolean;
  onAuthorizeMasterPr?: () => void;
  isPushingAllPr?: boolean;
  onSyncAllWavesToPr?: () => void;
  hasSavedPlan?: boolean;
}

interface PplanPageModel {
  pageNumber: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  consolidatedChunk: ConsolidatedPrLine[];
  isConsolidatedContinuation: boolean;
  breakdownChunk: MasterPrPreviewLine[];
  isBreakdownContinuation: boolean;
  showGrandTotalOnTable: boolean;
  showSignatureBlock: boolean;
}

const A4_FIRST_PAGE_BODY_BUDGET = 610;
const A4_CONT_PAGE_BODY_BUDGET = 860;
const SECTION_HEADER_HEIGHT = 56;
const GRAND_TOTAL_ROW_HEIGHT = 40;
const SIGNATURE_BLOCK_HEIGHT = 175;

function estimateConsolidatedRowHeight(line: ConsolidatedPrLine): number {
  const hasSubtitle = Boolean(line.lot_sizing_policy || line.spec);
  const longText =
    `${line.item_code} — ${line.item_name}`.length > 44 ||
    (line.spec || "").length > 52;
  return hasSubtitle ? (longText ? 56 : 46) : 38;
}

function estimateBreakdownRowHeight(line: MasterPrPreviewLine): number {
  const hasSubtitle = Boolean(line.lot_sizing_policy || line.spec);
  const longTitle = (line.item_name || "").length > 38;
  return hasSubtitle ? (longTitle ? 62 : 52) : 44;
}

function paginatePplanDocument(
  consolidatedLines: ConsolidatedPrLine[] | null,
  lines: MasterPrPreviewLine[],
): PplanPageModel[] {
  const pages: PplanPageModel[] = [];

  const createEmptyPage = (pageNum: number): PplanPageModel => ({
    pageNumber: pageNum,
    isFirstPage: pageNum === 1,
    isLastPage: false,
    consolidatedChunk: [],
    isConsolidatedContinuation: false,
    breakdownChunk: [],
    isBreakdownContinuation: false,
    showGrandTotalOnTable: false,
    showSignatureBlock: false,
  });

  let currentPage = createEmptyPage(1);
  let remaining = A4_FIRST_PAGE_BODY_BUDGET;

  const commitAndAdvancePage = () => {
    pages.push(currentPage);
    currentPage = createEmptyPage(pages.length + 1);
    remaining = A4_CONT_PAGE_BODY_BUDGET;
  };

  // 1. Flow Consolidated Master PR section (if available)
  if (consolidatedLines && consolidatedLines.length > 0) {
    if (remaining < SECTION_HEADER_HEIGHT + 48) {
      commitAndAdvancePage();
    }
    remaining -= SECTION_HEADER_HEIGHT;
    let startedHere = true;

    for (let i = 0; i < consolidatedLines.length; i++) {
      const row = consolidatedLines[i];
      const rowH = estimateConsolidatedRowHeight(row);

      if (remaining < rowH && currentPage.consolidatedChunk.length > 0) {
        commitAndAdvancePage();
        currentPage.isConsolidatedContinuation = true;
        remaining -= SECTION_HEADER_HEIGHT;
        startedHere = false;
      }

      if (!startedHere && currentPage.consolidatedChunk.length === 0) {
        currentPage.isConsolidatedContinuation = true;
      }

      currentPage.consolidatedChunk.push(row);
      remaining -= rowH;
    }

    // Visual spacing before next table section
    remaining -= 18;
  }

  // 2. Flow Per-Wave Manufacturing Breakdown section
  if (lines.length > 0) {
    if (remaining < SECTION_HEADER_HEIGHT + 52) {
      commitAndAdvancePage();
    }
    remaining -= SECTION_HEADER_HEIGHT;

    for (let i = 0; i < lines.length; i++) {
      const row = lines[i];
      const rowH = estimateBreakdownRowHeight(row);
      const isLastRow = i === lines.length - 1;
      const neededAfterRow = isLastRow ? rowH + GRAND_TOTAL_ROW_HEIGHT : rowH;

      if (remaining < neededAfterRow && currentPage.breakdownChunk.length > 0) {
        commitAndAdvancePage();
        currentPage.isBreakdownContinuation = true;
        remaining -= SECTION_HEADER_HEIGHT;
      }

      currentPage.breakdownChunk.push(row);
      remaining -= rowH;
    }

    // Reserve Grand Total row cleanly with end of breakdown table
    if (remaining >= GRAND_TOTAL_ROW_HEIGHT) {
      currentPage.showGrandTotalOnTable = true;
      remaining -= GRAND_TOTAL_ROW_HEIGHT;
    } else {
      commitAndAdvancePage();
      currentPage.showGrandTotalOnTable = true;
      remaining -= GRAND_TOTAL_ROW_HEIGHT;
    }
  } else {
    currentPage.showGrandTotalOnTable = true;
    remaining -= GRAND_TOTAL_ROW_HEIGHT;
  }

  // 3. Guarantee Signature Block fits cleanly on the FINAL page
  if (remaining >= SIGNATURE_BLOCK_HEIGHT) {
    currentPage.showSignatureBlock = true;
    pages.push(currentPage);
  } else {
    pages.push(currentPage);
    const sigPage = createEmptyPage(pages.length + 1);
    sigPage.showSignatureBlock = true;
    pages.push(sigPage);
  }

  if (pages.length > 0) {
    pages[pages.length - 1].isLastPage = true;
  }

  return pages;
}

export const MasterPrOutputPreviewModal: React.FC<
  MasterPrOutputPreviewModalProps
> = ({
  isOpen,
  onClose,
  projectName,
  spkNumber,
  planCode,
  strategyLabel,
  masterPrNumber,
  masterPrStatus,
  createdAt,
  requesterName,
  lines,
  consolidatedLines,
  totalEstimatedBudget,
}) => {
  const { user } = useAuth();
  const directory = useUserDirectory();
  const { showToast } = useToast();
  const printDocRef = useRef<HTMLDivElement | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const canViewPrices = canViewDocFinancials(user, "PR");
  const isDraftOrUnsynced =
    masterPrStatus === "UNSYNCED" ||
    masterPrStatus === "DRAFTED" ||
    masterPrStatus === "PENDING";
  const isAuthorizedOrOrdered =
    masterPrStatus === "AUTHORIZED" ||
    masterPrStatus === "APPROVED" ||
    masterPrStatus === "ORDERED" ||
    masterPrStatus === "PARTIAL_PO";

  const docRefNumber = planCode || masterPrNumber || "PP-DRAFT";

  const creatorIdentity = resolveSignerIdentity({
    rawSigner: requesterName,
    fallbackName: requesterName || user?.name || "Procurement Planner",
    fallbackTitle: "Purchasing Staff",
    directory,
    currentUser: user,
  });

  const approverIdentity = resolveSignerIdentity({
    fallbackName: "Department Manager",
    fallbackTitle: "Purchasing Manager",
    directory,
  });

  const formattedDate = useMemo(() => {
    const raw = createdAt ? new Date(createdAt) : new Date();
    return raw.toLocaleDateString("en-US", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }, [createdAt]);

  const formatDeliveryDateUpper = (rawDate?: string | null) => {
    if (!rawDate) return "-";
    try {
      const d = new Date(rawDate);
      if (isNaN(d.getTime())) return String(rawDate).toUpperCase();
      return d
        .toLocaleDateString("en-US", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        })
        .toUpperCase();
    } catch {
      return String(rawDate).toUpperCase();
    }
  };

  const displayConsolidated = useMemo(
    () =>
      Array.isArray(consolidatedLines) && consolidatedLines.length > 0
        ? consolidatedLines
        : null,
    [consolidatedLines],
  );

  const pages = useMemo(
    () => paginatePplanDocument(displayConsolidated, lines),
    [displayConsolidated, lines],
  );

  const handleExportPdf = async () => {
    if (!printDocRef.current) return;
    setIsExporting(true);
    try {
      const safeRef = docRefNumber.replace(/[^a-zA-Z0-9-_]/g, "_");
      await generatePDF(
        printDocRef.current,
        `${safeRef}_${projectName.replace(/\s+/g, "_")}.pdf`,
        {
          orientation: "portrait",
          format: "a4",
        },
      );
      showToast("Procurement Plan PDF exported", "success");
    } catch (err) {
      console.error("Failed to export Procurement Plan PDF:", err);
      showToast("Failed to export PDF", "error");
    } finally {
      setIsExporting(false);
    }
  };

  if (!isOpen) return null;

  const totalWaveCount = new Set(lines.map((l) => l.wave_number)).size;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2.5">
          <span>Procurement Plan Document</span>
          <span className="text-xs font-mono font-normal text-stone-500 dark:text-stone-400">
            · {pages.length} A4 Page{pages.length === 1 ? "" : "s"}
          </span>
        </div>
      }
      maxWidth="6xl"
      contentClassName="p-0 flex flex-col min-h-0 bg-stone-100 dark:bg-stone-950"
      footer={
        <div className="w-full flex flex-wrap items-center justify-end gap-2.5">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="dark"
            size="sm"
            onClick={handleExportPdf}
            isLoading={isExporting}
            leftIcon={!isExporting ? <Download className="w-4 h-4" /> : undefined}
          >
            {isExporting
              ? "Generating..."
              : `Export PDF (${pages.length} A4 Page${pages.length === 1 ? "" : "s"})`}
          </Button>
        </div>
      }
    >
      <div className="flex-1 min-h-0 w-full bg-stone-100/80 dark:bg-stone-950/80 p-3 sm:p-6 custom-scrollbar overflow-y-auto">
        <PdfPreviewWrapper>
          <div ref={printDocRef} className="flex flex-col gap-6 w-[794px]">
            <style>{`
              @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap');
              .print-area {
                font-family: 'Plus Jakarta Sans', sans-serif !important;
                color: #000000 !important;
                background-color: #ffffff !important;
                box-sizing: border-box !important;
              }
              .print-area * {
                font-family: 'Plus Jakarta Sans', sans-serif;
                color: #000000;
              }
              .print-area .text-stone-400,
              .print-area .text-stone-500,
              .print-area .text-stone-600,
              .print-area .en-text {
                color: #6b7280 !important;
                font-weight: 500 !important;
              }
              .print-area .text-stone-900,
              .print-area .text-stone-800,
              .print-area .id-text {
                color: #000000 !important;
              }
              .print-area .text-3xl { font-size: 18px !important; line-height: 24px !important; }
              .print-area .text-2xl { font-size: 16px !important; line-height: 22px !important; }
              .print-area .text-xl  { font-size: 14.5px !important; line-height: 20px !important; }
              .print-area .text-lg  { font-size: 13.5px !important; line-height: 18px !important; }
              .print-area .text-base{ font-size: 12px !important; line-height: 16px !important; }
              .print-area .text-sm  { font-size: 11px !important; line-height: 15px !important; }
              .print-area .text-xs  { font-size: 10px !important; line-height: 14px !important; }
              .print-area .text-\\[10px\\] { font-size: 10px !important; line-height: 14px !important; }
              .print-area .text-\\[9px\\]  { font-size: 9px !important; line-height: 12px !important; }
              .print-area .font-mono { font-family: 'JetBrains Mono', monospace !important; }
              .print-area .border-stone-100,
              .print-area .border-stone-150,
              .print-area .border-stone-200,
              .print-area .border-stone-300 {
                border-color: #d1d5db !important;
              }
              .print-area .mb-6 { margin-bottom: 10px !important; }
              .print-area .mb-4 { margin-bottom: 8px !important; }
              .print-area .mb-3 { margin-bottom: 6px !important; }
              .print-area .mb-2 { margin-bottom: 4px !important; }
              .print-area .mt-6 { margin-top: 10px !important; }
              .print-area .pt-6 { padding-top: 10px !important; }
              .print-area .pt-4 { padding-top: 8px !important; }
              .print-area .pt-3 { padding-top: 6px !important; }
              .print-area .py-3 { padding-top: 7px !important; padding-bottom: 7px !important; }
              .print-area .py-2\\.5 { padding-top: 6px !important; padding-bottom: 6px !important; }
              .print-area .px-3 { padding-left: 8px !important; padding-right: 8px !important; }
              .print-area .p-4 { padding: 12px !important; }
              .print-area tr, .print-area table {
                page-break-inside: avoid;
                break-inside: avoid;
              }
            `}</style>

            {pages.map((page) => (
              <div
                key={`pplan-page-${page.pageNumber}`}
                data-studio-page={page.pageNumber}
                className="print-area bg-white relative p-[15mm] w-[794px] h-[1123px] overflow-hidden flex flex-col shadow-2xl shrink-0"
              >
                {isDraftOrUnsynced && (
                  <div className="absolute inset-0 flex items-center justify-center opacity-[0.03] pointer-events-none rotate-[-45deg] select-none text-[150px] font-black uppercase tracking-tighter text-stone-900 z-0">
                    DRAFT
                  </div>
                )}

                {/* HEADER: Full Letterhead on Page 1, Compact Official Header on Continuation Pages */}
                {page.isFirstPage ? (
                  <>
                    <div className="w-full border-b-[2.5px] border-black pb-3 mb-4 bg-white relative z-10 flex items-center gap-4 shrink-0">
                      <div className="w-13 h-13 shrink-0 flex items-center justify-center">
                        <img
                          src="/logo.png"
                          alt="Logo"
                          className="w-full h-full object-contain"
                          referrerPolicy="no-referrer"
                          crossOrigin="anonymous"
                        />
                      </div>
                      <div className="flex-1">
                        <h1
                          className="font-black text-black tracking-tight uppercase leading-none mb-1.5"
                          style={{ fontSize: "16px", lineHeight: "18px" }}
                        >
                          CV. BATU EMAS GROUP
                        </h1>
                        <div
                          className="font-semibold en-text leading-normal max-w-xl"
                          style={{
                            fontSize: "10.5px",
                            lineHeight: "15px",
                            color: "#374151",
                          }}
                        >
                          Dusun Petahunan, Jajag, Gambiran, Banyuwangi Regency, East Java 68486
                          <br />
                          <span className="font-bold text-stone-900">Phone:</span> 0811-1111-3993 &nbsp;|&nbsp;{" "}
                          <span className="font-bold text-stone-900">Email:</span> pavingjoss@gmail.com
                        </div>
                      </div>
                      <div className="flex items-center gap-3 text-right">
                        <div className="flex flex-col items-end">
                          <div
                            className="font-bold tracking-widest uppercase mb-0.5"
                            style={{ fontSize: "9px", color: "#6b7280" }}
                          >
                            {isDraftOrUnsynced ? "Doc Ref ID:" : "Valid Doc ID:"}
                          </div>
                          <div
                            className="font-mono font-bold text-black border border-stone-300 px-2 py-0.5 bg-stone-50 rounded-xs"
                            style={{ fontSize: "10px" }}
                          >
                            {docRefNumber}
                          </div>
                        </div>
                        {!isDraftOrUnsynced ? (
                          <div className="w-11 h-11 bg-white border border-stone-300 p-0.5 flex items-center justify-center shrink-0 rounded-xs shadow-2xs">
                            <QrSigBadge
                              docType="PR"
                              docId={docRefNumber}
                              docRef={docRefNumber}
                              slot="HEADER_VALIDATION"
                              signerIdentifier={
                                isAuthorizedOrOrdered
                                  ? approverIdentity.username || creatorIdentity.username
                                  : creatorIdentity.username
                              }
                              fallbackValue={`https://fhtbs-erp.shared/doc/${docRefNumber}`}
                              size={38}
                            />
                          </div>
                        ) : (
                          <div className="h-11 px-2.5 bg-stone-50 border border-dashed border-stone-300 flex flex-col items-center justify-center shrink-0 rounded-xs">
                            <span
                              className="font-black uppercase tracking-wider text-stone-500"
                              style={{ fontSize: "7.5px", lineHeight: "10px" }}
                            >
                              PENDING
                            </span>
                            <span
                              className="font-bold uppercase tracking-wider text-stone-400"
                              style={{ fontSize: "7px", lineHeight: "9px" }}
                            >
                              AUTHORIZATION
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex justify-between items-end mb-3.5 w-full shrink-0 border-b border-gray-200 pb-2.5">
                      <div className="flex-1 pr-4">
                        <h2 className="text-xs font-black text-black uppercase tracking-widest leading-none mb-1">
                          PROCUREMENT PLAN
                        </h2>
                        <p className="text-[8px] font-bold en-text uppercase tracking-widest leading-none">
                          CONSOLIDATED MATERIAL PURCHASE PLAN
                        </p>
                      </div>

                      <div className="flex gap-6 shrink-0 text-right">
                        <div>
                          <div className="text-[7.5px] font-bold en-text uppercase tracking-widest mb-0.5">
                            DATE
                          </div>
                          <div className="text-[9.5px] font-black text-black">
                            {formattedDate}
                          </div>
                        </div>
                        <div>
                          <div className="text-[7.5px] font-bold en-text uppercase tracking-widest mb-0.5">
                            REFERENCE / REF.
                          </div>
                          <div className="text-[9.5px] font-black text-black font-mono tracking-tight">
                            {docRefNumber}
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="w-full border-b-2 border-black pb-2 mb-4 bg-white relative z-10 flex items-center justify-between gap-4 shrink-0">
                    <div>
                      <div className="text-xs font-black text-black uppercase tracking-widest leading-none">
                        CV. BATU EMAS GROUP — PROCUREMENT PLAN (CONTINUATION)
                      </div>
                      <div className="text-[9px] en-text mt-1 uppercase tracking-wider">
                        {projectName}
                        {spkNumber ? ` · WO: ${spkNumber}` : ""}
                      </div>
                    </div>
                    <div className="text-right font-mono text-[9.5px] font-bold text-black">
                      <div>Ref: {docRefNumber}</div>
                      <div className="en-text font-semibold">
                        Page {page.pageNumber} of {pages.length}
                      </div>
                    </div>
                  </div>
                )}

                {/* DYNAMIC BODY CONTENT */}
                <div className="flex-1 min-h-0 w-full z-10 relative flex flex-col text-sm overflow-hidden pb-3">
                  {/* Page 1 Project Header & Execution Strategy */}
                  {page.isFirstPage && (
                    <>
                      <div className="grid grid-cols-2 gap-6 mb-5">
                        <div>
                          <div className="text-xs text-stone-900 uppercase tracking-widest font-black mb-1.5">
                            Project Assignment
                          </div>
                          <div className="text-xl font-black text-stone-900 uppercase">
                            {projectName}
                          </div>
                          <div className="text-xs text-stone-600 mt-1.5 font-bold">
                            Corporate Project Intake · Consolidated MRP Procurement Plan
                          </div>
                        </div>

                        <div className="text-right">
                          <div className="text-xs text-stone-900 uppercase tracking-widest font-black mb-1.5">
                            Document References
                          </div>
                          <div className="text-base font-black text-stone-900 font-mono">
                            Ref: {masterPrNumber}
                          </div>
                          {spkNumber && (
                            <div className="text-xs font-bold text-stone-800 font-mono mt-0.5">
                              WO: {spkNumber}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="mb-5 p-3.5 bg-white rounded-lg border border-stone-200">
                        <div className="text-xs text-stone-900 uppercase tracking-widest font-black mb-1">
                          Execution Strategy &amp; Wave Reference
                        </div>
                        <div className="text-sm font-black text-stone-900 tracking-tight leading-tight uppercase">
                          <span className="text-stone-500 font-normal text-xs mr-2">
                            Strategy Mode:
                          </span>
                          <span className="font-mono text-stone-900">
                            {strategyLabel} ({totalWaveCount} Wave Schedule
                            {displayConsolidated
                              ? ` · ${displayConsolidated.length} Consolidated PR Lines`
                              : ""}
                            )
                          </span>
                        </div>
                      </div>
                    </>
                  )}

                  {/* Section 1: Consolidated Master PR Output Summary */}
                  {page.consolidatedChunk.length > 0 && (
                    <div className="w-full mb-5">
                      <div className="text-sm text-stone-900 uppercase tracking-widest font-black mb-2.5 ml-1">
                        Consolidated Master PR Lines (By SKU &amp; Feasible Delivery)
                        {page.isConsolidatedContinuation ? " — Continued" : ""}
                      </div>
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-stone-300 bg-white">
                            <th className="py-2 px-3 font-extrabold text-stone-900 uppercase tracking-wider text-xs w-24">
                              Waves
                            </th>
                            <th className="py-2 px-3 font-extrabold text-stone-900 uppercase tracking-wider text-xs">
                              Item Code &amp; Specification
                            </th>
                            <th className="py-2 px-3 font-extrabold text-stone-900 text-center uppercase tracking-wider text-xs w-28">
                              Qty
                            </th>
                            <th className="py-2 px-3 font-extrabold text-stone-900 text-center uppercase tracking-wider text-xs w-36">
                              Expected Delivery
                            </th>
                            <th className="py-2 px-3 font-extrabold text-stone-900 text-right uppercase tracking-wider text-xs w-32">
                              Est. Amount
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-150">
                          {page.consolidatedChunk.map((cline) => (
                            <tr key={cline.consolidated_key}>
                              <td className="py-2.5 px-3 font-mono font-bold text-stone-900 text-xs">
                                {cline.wave_numbers.map((wn) => `W${wn}`).join(", ")}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="font-mono font-bold text-stone-900 text-xs">
                                  {cline.item_code} — {cline.item_name}
                                </div>
                                {(cline.lot_sizing_policy || cline.spec) && (
                                  <div className="text-[10px] text-stone-500 mt-0.5 font-medium">
                                    {[cline.lot_sizing_policy, cline.spec]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-center font-bold text-stone-900 text-xs tabular-nums">
                                {Number(cline.total_qty).toLocaleString("en-US")}{" "}
                                {cline.uom}
                              </td>
                              <td className="py-2.5 px-3 text-center font-mono text-xs whitespace-nowrap">
                                <div className="font-bold text-stone-900 uppercase">
                                  {formatDeliveryDateUpper(cline.expected_delivery_date)}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-stone-900 text-xs tabular-nums">
                                {canViewPrices ? (
                                  formatIDR(cline.subtotal_cost || 0)
                                ) : (
                                  <ConfidentialBadge />
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Section 2: Per-Wave Manufacturing Breakdown */}
                  {(page.breakdownChunk.length > 0 ||
                    (page.showGrandTotalOnTable && lines.length === 0)) && (
                    <div className="w-full">
                      <div className="text-sm text-stone-900 uppercase tracking-widest font-black mb-2.5 ml-1">
                        Per-Wave Manufacturing Breakdown
                        {page.isBreakdownContinuation ? " — Continued" : ""}
                      </div>
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-stone-300 bg-white">
                            <th className="py-2.5 px-3 font-extrabold text-stone-900 uppercase tracking-wider text-xs w-20">
                              Wave
                            </th>
                            <th className="py-2.5 px-3 font-extrabold text-stone-900 uppercase tracking-wider text-xs">
                              Item Code &amp; Description
                            </th>
                            <th className="py-2.5 px-3 font-extrabold text-stone-900 text-center uppercase tracking-wider text-xs w-24">
                              Quantity
                            </th>
                            <th className="py-2.5 px-3 font-extrabold text-stone-900 text-center uppercase tracking-wider text-xs w-20">
                              UOM
                            </th>
                            <th className="py-2.5 px-3 font-extrabold text-stone-900 text-center uppercase tracking-wider text-xs w-32">
                              Expected Delivery
                            </th>
                            <th className="py-2.5 px-3 font-extrabold text-stone-900 text-right uppercase tracking-wider text-xs w-32">
                              Est. Amount
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-150">
                          {page.breakdownChunk.map((line, idx) => (
                            <tr key={line.id || `line-${idx}`}>
                              <td className="py-3 px-3 font-mono font-bold text-stone-900 text-xs">
                                Wave {line.wave_number}
                              </td>
                              <td className="py-3 px-3">
                                <div className="font-mono font-bold text-stone-900 text-xs">
                                  {line.item_code}
                                </div>
                                <div className="text-sm font-black text-stone-900 uppercase tracking-tight mt-0.5">
                                  {line.item_name}
                                </div>
                                {(line.lot_sizing_policy || line.spec) && (
                                  <div className="text-[10px] text-stone-500 mt-0.5 font-medium">
                                    {[line.lot_sizing_policy, line.spec]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-3 text-center font-bold text-stone-900 text-sm tabular-nums">
                                {Number(line.allocated_wave_qty) || 0}
                              </td>
                              <td className="py-3 px-3 text-center text-stone-600 font-extrabold uppercase tracking-wider text-xs">
                                {line.uom}
                              </td>
                              <td className="py-3 px-3 text-center text-stone-900 font-mono text-xs font-bold uppercase whitespace-nowrap">
                                {formatDeliveryDateUpper(line.expected_delivery_date)}
                              </td>
                              <td className="py-3 px-3 text-right font-mono font-bold text-stone-900 text-xs tabular-nums">
                                {canViewPrices ? (
                                  formatIDR(line.subtotal_cost || 0)
                                ) : (
                                  <ConfidentialBadge />
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        {page.showGrandTotalOnTable && (
                          <tfoot>
                            <tr className="border-t border-stone-300">
                              <td
                                colSpan={5}
                                className="py-3 px-3 text-right font-extrabold text-stone-900 uppercase tracking-wider text-xs"
                              >
                                Est. Grand Total
                              </td>
                              <td className="py-3 px-3 text-right font-mono font-black text-stone-900 text-sm tabular-nums">
                                {canViewPrices ? (
                                  formatIDR(totalEstimatedBudget)
                                ) : (
                                  <ConfidentialBadge size="sm" />
                                )}
                              </td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  )}

                  {/* Signature-Only Final Page Summary Recap if items filled previous page */}
                  {page.isLastPage &&
                    page.showSignatureBlock &&
                    page.consolidatedChunk.length === 0 &&
                    page.breakdownChunk.length === 0 && (
                      <div className="mb-4 p-4 rounded-lg border border-stone-200 bg-white flex items-center justify-between">
                        <div>
                          <div className="text-xs font-black uppercase tracking-widest text-stone-900">
                            Document Authorization Summary
                          </div>
                          <div className="text-[10px] en-text mt-0.5">
                            {projectName} · {totalWaveCount} Scheduled Waves · {lines.length} Breakdown Lines
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[9px] font-bold uppercase tracking-wider en-text">
                            Est. Grand Total
                          </div>
                          <div className="text-sm font-mono font-black text-stone-900 tabular-nums">
                            {canViewPrices ? (
                              formatIDR(totalEstimatedBudget)
                            ) : (
                              <ConfidentialBadge size="sm" />
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                  {/* Adaptive Final-Page Signature Block */}
                  {page.showSignatureBlock && (
                    <div className="mt-auto pt-5 border-t border-stone-200 grid grid-cols-2 gap-8 text-center">
                      <div className="flex flex-col items-center">
                        <div className="text-[10px] font-black uppercase tracking-wider text-stone-900 mb-2">
                          Prepared By
                        </div>
                        <div className="min-h-14 flex items-center justify-center">
                          <QrSigStampCard
                            docType="PR"
                            docId={docRefNumber}
                            docRef={docRefNumber}
                            slot="PREPARED_BY"
                            signerIdentifier={creatorIdentity.username}
                            title="Validated Plan"
                            subtitle={formattedDate}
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
                        <div className="text-[10px] font-black uppercase tracking-wider text-stone-900 mb-2">
                          Approved By
                        </div>
                        <div className="min-h-14 flex items-center justify-center">
                          {isAuthorizedOrOrdered ? (
                            <QrSigStampCard
                              docType="PR"
                              docId={docRefNumber}
                              docRef={docRefNumber}
                              slot="APPROVED_BY"
                              signerIdentifier={
                                approverIdentity.username ||
                                creatorIdentity.username
                              }
                              title="Digitally Authorized"
                              subtitle="Ed25519 QRSig"
                              compact
                            />
                          ) : (
                            <div className="border border-dashed border-stone-300 rounded-lg px-4 py-2 bg-stone-50">
                              <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider">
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
                  )}
                </div>

                {/* OFFICIAL DOCUMENT FOOTER (Anchored at bottom of every A4 page) */}
                <div className="mt-auto pt-3 border-t-2 border-black z-20 bg-white shrink-0">
                  <div className="flex justify-between items-end">
                    <div className="max-w-[70%]">
                      {isAuthorizedOrOrdered ? (
                        <>
                          <div className="text-[10px] text-black font-bold uppercase tracking-wide leading-tight mb-1">
                            This document has been digitally authorized and computationally verified. Legally valid with system verification.
                          </div>
                          <div className="text-[9px] en-text uppercase tracking-wide leading-tight">
                            Official system registry reference: {docRefNumber}.
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="text-[10px] text-black font-bold uppercase tracking-wide leading-tight mb-1">
                            This document is computationally issued and validated. Valid without physical signature.
                          </div>
                          <div className="text-[9px] en-text uppercase tracking-wide leading-tight">
                            Official system registry reference: {docRefNumber}.
                          </div>
                        </>
                      )}
                    </div>

                    <div className="text-right max-w-[30%]">
                      <span className="text-[10px] text-black block font-bold uppercase tracking-wide">
                        procurement plan
                      </span>
                      <span className="text-[9px] en-text block uppercase tracking-wide">
                        Page {page.pageNumber} of {pages.length}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </PdfPreviewWrapper>
      </div>
    </Modal>
  );
};
