import React from "react";
import { ArrowRight, CheckCircle2, Download, Lock } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import { PrintTemplate } from "@/components/erp/PrintTemplate";
import { PdfPreviewWrapper } from "@/components/shared/PdfPreviewWrapper";
import { formatIDR, cn } from "@/utils/format";
import type { ClosingWorkspaceState } from "./types";

interface BookClosingReportTabProps {
  periodKey: string;
  workspace: ClosingWorkspaceState;
  reportData: any;
  reportError: string | null;
  isLoadingReport: boolean;
  isExportingPdf: boolean;
  reportPdfRef: React.RefObject<HTMLDivElement | null>;
  onOpenChecklist: () => void;
  onDownloadCsv: () => void;
  onExportPdf: () => void;
}

export const BookClosingReportTab: React.FC<BookClosingReportTabProps> = React.memo(
  ({
    periodKey,
    workspace: ws,
    reportData,
    reportError,
    isLoadingReport,
    isExportingPdf,
    reportPdfRef,
    onOpenChecklist,
    onDownloadCsv,
    onExportPdf,
  }) => {
    return (
      <div className="space-y-5">
        {!ws.gates.can_generate_report || reportError ? (
          <div className="bg-white border border-stone-200/80 rounded-2xl p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200/80 flex items-center justify-center text-rose-600 shrink-0">
                <Lock className="w-4 h-4" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xs sm:text-sm font-bold text-stone-900">
                    Financial Reports Locked
                  </h3>
                  <Badge variant="danger" size="sm">
                    Requirements Pending
                  </Badge>
                </div>
                <p className="text-xs text-stone-600">
                  {reportError ||
                    "Complete all checklist verifications and balance the Trial Balance within the 15–24 closing window."}
                </p>
              </div>
            </div>

            {ws.gates.blocking_reasons.length > 0 && (
              <div className="bg-stone-50/80 border border-stone-200/80 rounded-xl p-4 space-y-2 text-xs">
                <div className="text-[11px] font-bold uppercase tracking-wider text-stone-600">
                  Blocking Conditions
                </div>
                <ul className="list-disc list-inside text-stone-700 space-y-1">
                  {ws.gates.blocking_reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
                {ws.checklist_summary.pending_titles.length > 0 && (
                  <div className="pt-2 border-t border-stone-200/80 text-[11px] text-stone-600">
                    <span className="font-semibold text-stone-800">Unverified: </span>
                    {ws.checklist_summary.pending_titles.join(" · ")}
                  </div>
                )}
              </div>
            )}

            <div>
              <Button
                size="sm"
                onClick={onOpenChecklist}
                leftIcon={<ArrowRight className="w-3.5 h-3.5" />}
              >
                Open Checklist
              </Button>
            </div>
          </div>
        ) : isLoadingReport || !reportData ? (
          <div className="bg-white border border-stone-200/80 rounded-2xl p-12 flex flex-col items-center justify-center space-y-3 shadow-2xs">
            <div className="w-7 h-7 border-2 border-stone-200 border-t-stone-900 rounded-full animate-spin" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
              Compiling Financial Statements...
            </span>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Report Action Header */}
            <div className="bg-white border border-stone-200/80 rounded-2xl p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center text-emerald-700 shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs sm:text-sm font-bold text-stone-900">
                      {reportData.is_sealed_snapshot
                        ? `Sealed Report (${reportData.snapshot_id})`
                        : `Closing Financial Statements (${periodKey})`}
                    </span>
                    {reportData.is_sealed_snapshot ? (
                      <Badge variant="success" size="sm" dot>
                        Snapshot v{reportData.version}
                      </Badge>
                    ) : (
                      <Badge variant="info" size="sm" dot>
                        Verified Live
                      </Badge>
                    )}
                  </div>
                  <div className="text-xs text-stone-500">
                    {reportData.is_sealed_snapshot
                      ? `Sealed by @${reportData.sealed_by} on ${new Date(reportData.sealed_at).toLocaleString("en-US")}`
                      : "100% checklist verified & trial balance reconciled."}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={onDownloadCsv}
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                >
                  Download CSV
                </Button>
                <Button
                  size="sm"
                  isLoading={isExportingPdf}
                  onClick={onExportPdf}
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                >
                  Export PDF
                </Button>
              </div>
            </div>

            {/* Financial Statements Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
              <div className="bg-white border border-stone-200/80 rounded-2xl p-5 shadow-2xs space-y-3">
                <div className="flex items-center justify-between border-b border-stone-100 pb-2.5">
                  <h4 className="text-xs sm:text-sm font-bold text-stone-900">
                    Income Statement ({periodKey})
                  </h4>
                  <span className="text-[11px] font-mono text-stone-400">IDR</span>
                </div>
                <div className="divide-y divide-stone-100 text-xs">
                  {[
                    { label: "Sales Revenue (4101)", val: reportData.pnl?.revenue, highlight: "subtotal" },
                    { label: "COGS · Project Raw Materials (5101)", val: -(reportData.pnl?.cogs_material || 0) },
                    { label: "COGS · Direct Labor (5102)", val: -(reportData.pnl?.cogs_labor || 0) },
                    { label: "Gross Profit", val: reportData.pnl?.gross_profit, highlight: "subtotal" },
                    { label: "OPEX · Staff Salaries (6101)", val: -(reportData.pnl?.opex_salaries || 0) },
                    { label: "OPEX · Consumables, Safety & GA (6102)", val: -(reportData.pnl?.opex_general || 0) },
                    { label: "OPEX · Logistics & Transport (6103)", val: -(reportData.pnl?.opex_logistics || 0) },
                    { label: "OPEX · Utilities (Power, Water & Internet) (6104)", val: -(reportData.pnl?.opex_utilities || 0) },
                    { label: "OPEX · Contingency / Unexpected Expenses (6105)", val: -(reportData.pnl?.opex_unexpected || 0) },
                    { label: "OPEX · Maintenance, Tooling & Plant (6106)", val: -(reportData.pnl?.opex_maintenance || 0) },
                    { label: "OPEX · R&D, Lab Testing & Prototypes (6107)", val: -(reportData.pnl?.opex_rnd || 0) },
                    { label: "Net Profit", val: reportData.pnl?.net_profit, highlight: "net" },
                  ].map((row, i) => {
                    const numVal = Number(row.val || 0);
                    return (
                      <div
                        key={i}
                        className={cn(
                          "flex justify-between items-center py-2",
                          row.highlight === "net" &&
                            "bg-stone-50/90 px-3 -mx-1 rounded-xl border-t border-stone-200/80 font-bold text-stone-900 mt-1",
                          row.highlight === "subtotal" && "font-bold text-stone-900"
                        )}
                      >
                        <span className={row.highlight ? "text-stone-900" : "text-stone-600"}>
                          {row.label}
                        </span>
                        <span
                          className={cn(
                            "font-mono tabular-nums",
                            row.highlight === "net"
                              ? numVal >= 0
                                ? "text-emerald-700"
                                : "text-rose-700"
                              : numVal < 0
                                ? "text-rose-700"
                                : "text-stone-900"
                          )}
                        >
                          {formatIDR(numVal)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white border border-stone-200/80 rounded-2xl p-5 shadow-2xs space-y-3">
                <div className="flex items-center justify-between border-b border-stone-100 pb-2.5">
                  <h4 className="text-xs sm:text-sm font-bold text-stone-900">
                    Balance Sheet &amp; Tax Position
                  </h4>
                  <span className="text-[11px] font-mono text-stone-400">Closing</span>
                </div>
                <div className="divide-y divide-stone-100 text-xs">
                  {[
                    { label: "Cash & Bank (1101)", val: reportData.balance_sheet?.cash_bank_1101 },
                    { label: "Petty Cash (1109)", val: reportData.balance_sheet?.petty_cash_1109 ?? reportData.tax_bank_summary?.gl_petty_cash_1109 },
                    { label: "Accounts Receivable (1102)", val: reportData.balance_sheet?.accounts_receivable_1102 },
                    { label: "Inventory (1103–1105)", val: reportData.balance_sheet?.inventory_total },
                    { label: "Accounts Payable (2101)", val: reportData.balance_sheet?.accounts_payable_2101 },
                    { label: "GRNI Accrual (2105)", val: reportData.balance_sheet?.grni_accrual_2105 },
                    { label: "Accrued Expenses (2107)", val: reportData.balance_sheet?.accrued_expenses_2107 ?? reportData.tax_bank_summary?.accrued_expenses_2107 },
                    { label: "Vendor WHT PPh 23/4(2) (2108)", val: reportData.balance_sheet?.wht_vendor_2108 ?? reportData.tax_bank_summary?.wht_vendor_2108 },
                    { label: "Input VAT (1106)", val: reportData.tax_bank_summary?.vat_input_1106 },
                    { label: "Net VAT Payable (2102 - 1106)", val: reportData.tax_bank_summary?.net_vat_payable },
                    { label: "BPJS Payable (2103)", val: reportData.tax_bank_summary?.bpjs_payable_2103 },
                    { label: "PPh 21 Payable (2104)", val: reportData.tax_bank_summary?.pph_payable_2104 },
                  ].map((row, i) => (
                    <div key={i} className="flex justify-between items-center py-2">
                      <span className="text-stone-600">{row.label}</span>
                      <span className="font-mono tabular-nums font-semibold text-stone-900">
                        {formatIDR(row.val || 0)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Official Trial Balance Table Card */}
            <div className="bg-white border border-stone-200/80 rounded-2xl shadow-2xs overflow-hidden">
              <div className="px-4 sm:px-5 py-3 border-b border-stone-200/80 flex flex-wrap items-center justify-between gap-2 bg-stone-50/40">
                <h4 className="text-[11px] font-bold text-stone-900 uppercase tracking-wider">
                  Trial Balance ({periodKey})
                </h4>
                <div className="flex items-center gap-2.5">
                  <Badge
                    variant={reportData.trial_balance_summary?.is_balanced ? "success" : "danger"}
                    size="sm"
                    dot
                  >
                    {reportData.trial_balance_summary?.is_balanced ? "Balanced" : "Variance"}
                  </Badge>
                  <span className="text-xs font-mono text-stone-700 font-bold tabular-nums">
                    Turnover: {formatIDR(reportData.trial_balance_summary?.period_debit || 0)}
                  </span>
                </div>
              </div>
              <Table unbordered>
                <TableHeader>
                  <TableRow>
                    <TableHead>Code</TableHead>
                    <TableHead>Account Name</TableHead>
                    <TableHead className="text-right">Period Debit</TableHead>
                    <TableHead className="text-right">Period Credit</TableHead>
                    <TableHead className="text-right">Closing Debit</TableHead>
                    <TableHead className="text-right">Closing Credit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(reportData.trial_balance || []).map((tb: any) => (
                    <TableRow key={tb.code}>
                      <TableCell className="font-mono text-xs font-semibold text-stone-900">
                        {tb.code}
                      </TableCell>
                      <TableCell className="text-xs font-medium text-stone-800">
                        {tb.name}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {tb.period_debit > 0 ? formatIDR(tb.period_debit) : "-"}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {tb.period_credit > 0 ? formatIDR(tb.period_credit) : "-"}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums font-semibold">
                        {tb.balance_debit > 0 ? formatIDR(tb.balance_debit) : "-"}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums font-semibold">
                        {tb.balance_credit > 0 ? formatIDR(tb.balance_credit) : "-"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow hoverable={false}>
                    <TableCell colSpan={2} className="text-xs font-bold text-stone-900">
                      TRIAL BALANCE TOTAL
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-bold tabular-nums">
                      {formatIDR(reportData.trial_balance_summary?.period_debit || 0)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-bold tabular-nums">
                      {formatIDR(reportData.trial_balance_summary?.period_credit || 0)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-bold tabular-nums">
                      {formatIDR(reportData.trial_balance_summary?.closing_debit || 0)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-bold tabular-nums">
                      {formatIDR(reportData.trial_balance_summary?.closing_credit || 0)}
                    </TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </div>

            {/* Hidden A4 Print Layout for PDF Export */}
            <div className="hidden">
              <PdfPreviewWrapper>
                <PrintTemplate
                  ref={reportPdfRef}
                  documentTitleId="MONTHLY BOOK CLOSING REPORT"
                  documentTitleEn="MONTHLY BOOK CLOSING REPORT"
                  documentNameId={`Accounting Period ${periodKey}`}
                  documentNameEn={`Accounting Period ${periodKey}`}
                  date={new Date().toLocaleDateString("en-US")}
                  referenceNumber={reportData.snapshot_id || `CLOSE-${periodKey}`}
                  documentId={reportData.snapshot_id || periodKey}
                  docType="BOOK_CLOSING"
                  signerIdentifier={reportData.sealed_by || reportData.closed_by || reportData.verified_by}
                  isDraft={!reportData.is_sealed_snapshot}
                  signatureStatus={reportData.is_sealed_snapshot ? "signed" : "unsigned"}
                >
                  <div className="space-y-4 text-xs">
                    <div>
                      <h4 className="font-bold text-sm border-b border-stone-300 pb-1 mb-2">
                        1. Income Statement
                      </h4>
                      <table className="w-full text-left border-collapse">
                        <tbody>
                          <tr>
                            <td className="py-1">Revenue</td>
                            <td className="text-right font-mono">
                              {formatIDR(reportData.pnl?.revenue || 0)}
                            </td>
                          </tr>
                          <tr>
                            <td className="py-1">Total COGS</td>
                            <td className="text-right font-mono">
                              {formatIDR(reportData.pnl?.total_cogs || 0)}
                            </td>
                          </tr>
                          <tr className="font-bold border-t border-stone-200">
                            <td className="py-1">Gross Profit</td>
                            <td className="text-right font-mono">
                              {formatIDR(reportData.pnl?.gross_profit || 0)}
                            </td>
                          </tr>
                          <tr>
                            <td className="py-1">Total OPEX</td>
                            <td className="text-right font-mono">
                              {formatIDR(reportData.pnl?.total_opex || 0)}
                            </td>
                          </tr>
                          <tr className="font-bold border-t border-stone-400">
                            <td className="py-1">Net Profit</td>
                            <td className="text-right font-mono">
                              {formatIDR(reportData.pnl?.net_profit || 0)}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    <div>
                      <h4 className="font-bold text-sm border-b border-stone-300 pb-1 mb-2">
                        2. Closing Checklist Manifest ({(reportData.checklist_manifest || []).length} Items)
                      </h4>
                      <table className="w-full text-left border-collapse text-[10px]">
                        <thead>
                          <tr className="border-b border-stone-300">
                            <th className="py-1">Item</th>
                            <th className="py-1">Role</th>
                            <th className="py-1">Status</th>
                            <th className="py-1">Verified By</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(reportData.checklist_manifest || []).map((it: any) => (
                            <tr key={it.id} className="border-b border-stone-100">
                              <td className="py-1">{it.title}</td>
                              <td className="py-1">{it.assigned_role}</td>
                              <td className="py-1 font-bold">{it.status}</td>
                              <td className="py-1">{it.verified_by || "-"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </PrintTemplate>
              </PdfPreviewWrapper>
            </div>
          </div>
        )}
      </div>
    );
  }
);

BookClosingReportTab.displayName = "BookClosingReportTab";
