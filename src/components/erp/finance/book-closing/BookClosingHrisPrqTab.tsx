import React from "react";
import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import { formatIDR } from "@/utils/format";
import type { ClosingWorkspaceState } from "./types";

interface BookClosingHrisPrqTabProps {
  periodKey: string;
  prq: ClosingWorkspaceState["hris_prq_summary"];
  user?: any;
  closingStatus?: string;
  attendanceDbError?: string | null;
  pendingOwoExecutions?: number;
}

export const BookClosingHrisPrqTab: React.FC<BookClosingHrisPrqTabProps> = React.memo(
  ({ periodKey, prq, closingStatus, attendanceDbError, pendingOwoExecutions = 0 }) => {
    const isQuarantined = closingStatus === "QUARANTINED_INCOMPLETE" || Boolean(attendanceDbError);
    return (
      <div className="space-y-5">
        <div className="bg-white border border-stone-200/80 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-100 pb-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-xs sm:text-sm font-bold text-stone-900">
                Payroll &amp; GL Reconciliation ({periodKey})
              </h3>
              {isQuarantined && (
                <Badge variant="danger" size="sm" dot>
                  QUARANTINED_INCOMPLETE
                </Badge>
              )}
              <Badge variant={prq.is_reconciled ? "success" : "warning"} size="sm" dot>
                {prq.is_reconciled ? "RECONCILED" : "ACTION NEEDED"}
              </Badge>
              {pendingOwoExecutions > 0 && (
                <Badge variant="warning" size="sm">
                  {pendingOwoExecutions} Pending OWO Verification
                </Badge>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="p-3.5 bg-stone-50/80 border border-stone-200/80 rounded-xl space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                  1. Requisition (PRq)
                </span>
                <Badge
                  variant={
                    prq.prq_status === "CONVERTED" || prq.prq_status === "PAID"
                      ? "success"
                      : "neutral"
                  }
                  size="sm"
                >
                  {prq.prq_status}
                </Badge>
              </div>
              <div className="text-sm font-mono font-bold text-stone-900 tabular-nums">
                {prq.requisition_number || "Not Created"}
              </div>
              <div className="text-[11px] text-stone-500 tabular-nums">
                {prq.headcount} Employees
              </div>
            </div>

            <div className="p-3.5 bg-stone-50/80 border border-stone-200/80 rounded-xl space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                  2. Disbursement (PDV)
                </span>
                <Badge variant={prq.payroll_status === "PAID" ? "success" : "warning"} size="sm">
                  {prq.payroll_status}
                </Badge>
              </div>
              <div className="text-sm font-mono font-bold text-stone-900 tabular-nums">
                {prq.voucher_number || "Not Issued"}
              </div>
              <div className="text-[11px] text-stone-500">
                {prq.payroll_paid_at
                  ? `Paid ${new Date(prq.payroll_paid_at).toLocaleDateString("en-US")}`
                  : "Awaiting disbursement"}
              </div>
            </div>

            <div className="p-3.5 bg-stone-50/80 border border-stone-200/80 rounded-xl space-y-1.5">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-stone-500">
                3. Payslips
              </span>
              <div className="text-sm font-mono font-bold text-stone-900 tabular-nums">
                {prq.payslips_paid} / {prq.payslips_total} Paid
              </div>
              <div className="text-[11px] text-stone-500">Auto-synced on disbursement</div>
            </div>

            <div className="p-3.5 bg-stone-50/80 border border-stone-200/80 rounded-xl space-y-1.5">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-stone-500">
                4. GL Journals
              </span>
              <div className="text-sm font-mono font-bold text-stone-900 tabular-nums">
                {prq.journal_entries.length} Posted
              </div>
              <div className="text-[11px] font-mono text-stone-500">
                5102 / 6101 / 2103 / 2104 / 1101
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-3 border-t border-stone-100 text-xs">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block mb-0.5">
                Gross Payroll
              </span>
              <span className="font-mono font-bold text-stone-900 tabular-nums text-sm">
                {formatIDR(prq.total_gross)}
              </span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block mb-0.5">
                Deductions
              </span>
              <span className="font-mono font-bold text-rose-700 tabular-nums text-sm">
                {formatIDR(prq.total_deductions)}
              </span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block mb-0.5">
                Net Paid
              </span>
              <span className="font-mono font-bold text-emerald-700 tabular-nums text-sm">
                {formatIDR(prq.total_net)}
              </span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block mb-0.5">
                Direct Labor (5102)
              </span>
              <span className="font-mono font-bold text-stone-900 tabular-nums text-sm">
                {formatIDR(prq.direct_labor_cost)}
              </span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block mb-0.5">
                OPEX Salary (6101)
              </span>
              <span className="font-mono font-bold text-stone-900 tabular-nums text-sm">
                {formatIDR(prq.opex_salary_cost)}
              </span>
            </div>
          </div>

          {prq.blockers.length > 0 && (
            <div className="p-3.5 bg-amber-50/60 border border-amber-200/80 rounded-xl space-y-1.5 text-xs">
              <div className="font-bold text-amber-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Open Exceptions</span>
              </div>
              <ul className="list-disc list-inside text-stone-700 space-y-0.5">
                {prq.blockers.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          )}

          {prq.journal_entries.length > 0 && (
            <div className="space-y-2 pt-1">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                Payroll Journal Entries ({prq.journal_entries.length})
              </h4>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Entry No.</TableHead>
                    <TableHead>Posting Date</TableHead>
                    <TableHead className="text-right">Debit</TableHead>
                    <TableHead className="text-right">Credit</TableHead>
                    <TableHead className="text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {prq.journal_entries.map((je) => (
                    <TableRow key={je.id}>
                      <TableCell className="font-mono font-semibold text-stone-900 text-xs">
                        {je.entry_number}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-stone-600 tabular-nums">
                        {je.entry_date?.slice(0, 10)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                        {formatIDR(je.total_debit)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                        {formatIDR(je.total_credit)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge variant="success" size="sm">
                          {je.status}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </div>
    );
  }
);

BookClosingHrisPrqTab.displayName = "BookClosingHrisPrqTab";
