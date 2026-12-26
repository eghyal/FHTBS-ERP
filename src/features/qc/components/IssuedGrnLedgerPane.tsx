import React, { memo, useEffect, useMemo, useState } from "react";
import {
  FileCheck2,
  Search,
  PackageCheck,
  Clock,
  Printer,
  X,
  Ban,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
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
import { cn } from "@/utils/format";

interface IssuedGrnLedgerPaneProps {
  filteredGrns: any[];
  searchGrnQuery: string;
  setSearchGrnQuery: (val: string) => void;
  grnStatusFilter: string;
  setGrnStatusFilter: (val: string) => void;
  canCreateGrn: boolean;
  onUpdateGrnQcStatus: (grnId: string, qcStatus: string) => void;
  onOpenGrnReport: (grn: any) => void;
}

const ITEMS_PER_PAGE = 7;

function formatGrnDate(raw?: string | null): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getGrnMetrics(grn: any) {
  const isIntaken =
    Boolean(grn.inventory_updated_at) ||
    Number(grn.intake_completed || 0) === 1;
  const items = Array.isArray(grn.items) ? grn.items : [];
  const totalPassed = items.reduce(
    (s: number, it: any) =>
      s +
      Number(
        it.effective_qty_passed ??
          it.qty_passed ??
          (grn.qc_status === "REJECTED" ? 0 : it.qty_received || 0),
      ),
    0,
  );
  const totalRejected = items.reduce(
    (s: number, it: any) =>
      s +
      Number(
        it.effective_qty_rejected ??
          it.qty_rejected ??
          (grn.qc_status === "REJECTED" ? it.qty_received || 0 : 0),
      ),
    0,
  );
  return { isIntaken, itemsCount: items.length, totalPassed, totalRejected };
}

function WarehouseStatusPill({
  qcStatus,
  isIntaken,
}: {
  qcStatus?: string;
  isIntaken: boolean;
}) {
  if (qcStatus === "PENDING_QC") {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-300 leading-none">
        <Clock className="w-2.5 h-2.5 shrink-0" />
        IQC Quarantine
      </span>
    );
  }
  if (qcStatus === "REJECTED") {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 leading-none">
        <Ban className="w-2.5 h-2.5 shrink-0" />
        {isIntaken ? "Returned" : "Blocked"}
      </span>
    );
  }
  if (isIntaken) {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 leading-none">
        <PackageCheck className="w-2.5 h-2.5 shrink-0" />
        Intaken
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 leading-none">
      <Clock className="w-2.5 h-2.5 shrink-0" />
      Pending Intake
    </span>
  );
}

export const IssuedGrnLedgerPane = memo(function IssuedGrnLedgerPane({
  filteredGrns,
  searchGrnQuery,
  setSearchGrnQuery,
  grnStatusFilter,
  setGrnStatusFilter,
  canCreateGrn,
  onUpdateGrnQcStatus,
  onOpenGrnReport,
}: IssuedGrnLedgerPaneProps) {
  const [page, setPage] = useState(1);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredGrns.length / ITEMS_PER_PAGE),
  );

  useEffect(() => {
    setPage(1);
  }, [searchGrnQuery, grnStatusFilter]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const paginatedGrns = useMemo(() => {
    const start = (page - 1) * ITEMS_PER_PAGE;
    return filteredGrns.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredGrns, page]);

  const startIdx =
    filteredGrns.length === 0 ? 0 : (page - 1) * ITEMS_PER_PAGE + 1;
  const endIdx = Math.min(filteredGrns.length, page * ITEMS_PER_PAGE);

  const renderQcControl = (grn: any, isIntaken: boolean) => {
    if (!isIntaken && canCreateGrn) {
      return (
        <Select
          value={grn.qc_status || "PASSED"}
          onChange={(e) => {
            if (e.target.value !== "PENDING_QC") {
              onUpdateGrnQcStatus(grn.id, e.target.value);
            }
          }}
          wrapperClassName="w-full"
          className={cn(
            "h-7 px-2 text-[10px] font-bold uppercase tracking-wider rounded-lg",
            grn.qc_status === "PASSED"
              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
              : grn.qc_status === "PENDING_QC"
                ? "bg-amber-50 text-amber-900 border-amber-300"
                : grn.qc_status === "CONDITIONAL"
                  ? "bg-amber-50 text-amber-800 border-amber-200"
                  : "bg-rose-50 text-rose-800 border-rose-200",
          )}
        >
          {grn.qc_status === "PENDING_QC" && (
            <option value="PENDING_QC">PENDING IQC</option>
          )}
          <option value="PASSED">PASSED</option>
          <option value="CONDITIONAL">CONDITIONAL</option>
          <option value="REJECTED">REJECTED</option>
        </Select>
      );
    }

    return (
      <Badge
        size="sm"
        variant={
          grn.qc_status === "PASSED"
            ? "success"
            : grn.qc_status === "CONDITIONAL" || grn.qc_status === "PENDING_QC"
              ? "warning"
              : "danger"
        }
      >
        {grn.qc_status === "PENDING_QC"
          ? "PENDING IQC"
          : grn.qc_status || "PASSED"}
      </Badge>
    );
  };

  return (
    <div className="lg:col-span-7 xl:col-span-8 bg-white border border-stone-200/80 rounded-2xl shadow-2xs overflow-hidden flex flex-col">
      {/* Header & Filter Bar */}
      <div className="p-4 border-b border-stone-200/80 bg-stone-50/70 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileCheck2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <h2 className="text-xs font-bold text-stone-900 uppercase tracking-wider truncate">
              Issued GRN &amp; Inspection Disposition Ledger
            </h2>
          </div>
          <Badge variant="neutral" className="font-mono tabular-nums shrink-0">
            {filteredGrns.length} GRNs
          </Badge>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="flex-1 min-w-0">
            <Input
              type="text"
              placeholder="Search GRN ID, PO number, supplier, or inspector..."
              value={searchGrnQuery}
              onChange={(e) => setSearchGrnQuery(e.target.value)}
              leftIcon={<Search className="w-3.5 h-3.5" />}
            />
          </div>
          <div className="w-full sm:w-52 shrink-0">
            <Select
              value={grnStatusFilter}
              onChange={(e) => setGrnStatusFilter(e.target.value)}
              options={[
                { value: "ALL", label: "All Issued GRNs" },
                { value: "PENDING_QC", label: "Pending IQC Quarantine" },
                {
                  value: "PENDING_INTAKE",
                  label: "Awaiting Warehouse Intake",
                },
                { value: "INTAKEN", label: "Intaken to Stock" },
                { value: "PASSED", label: "QC Passed" },
                { value: "CONDITIONAL", label: "QC Conditional (Split)" },
                { value: "REJECTED", label: "QC Rejected" },
              ]}
            />
          </div>
          {(searchGrnQuery || grnStatusFilter !== "ALL") && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchGrnQuery("");
                setGrnStatusFilter("ALL");
              }}
              leftIcon={<X className="w-3.5 h-3.5" />}
            >
              Reset
            </Button>
          )}
        </div>
      </div>

      {/* Desktop Compact Non-Scrolling Table */}
      <div className="hidden md:block">
        <Table
          unbordered
          compact
          wrapperClassName="overflow-x-hidden"
          className="table-fixed w-full"
        >
          <TableHeader>
            <TableRow hoverable={false}>
              <TableHead className="w-[24%] whitespace-normal">
                GRN &amp; Date
              </TableHead>
              <TableHead className="w-[25%] whitespace-normal">
                PO &amp; Supplier
              </TableHead>
              <TableHead className="w-[14%] text-center whitespace-normal">
                Pass / Rej
              </TableHead>
              <TableHead className="w-[26%] whitespace-normal">
                QC &amp; Warehouse
              </TableHead>
              <TableHead className="w-[11%] text-right whitespace-normal">
                Report
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginatedGrns.length === 0 ? (
              <TableEmpty
                colSpan={5}
                message="No Goods Receipt Notes (GRN) match the current filter."
              />
            ) : (
              paginatedGrns.map((grn) => {
                const { isIntaken, itemsCount, totalPassed, totalRejected } =
                  getGrnMetrics(grn);

                return (
                  <TableRow key={grn.id}>
                    <TableCell className="align-middle">
                      <div
                        className="font-mono text-xs font-bold text-stone-900 tabular-nums truncate"
                        title={grn.id}
                      >
                        {grn.id}
                      </div>
                      <div className="text-[10.5px] font-mono text-stone-500 tabular-nums mt-0.5 truncate">
                        {formatGrnDate(grn.received_date)}
                      </div>
                    </TableCell>

                    <TableCell className="align-middle">
                      <div
                        className="font-mono text-xs font-bold text-stone-900 tabular-nums truncate"
                        title={grn.po_number}
                      >
                        {grn.po_number}
                      </div>
                      <div
                        className="text-[11px] text-stone-500 truncate mt-0.5"
                        title={grn.supplier_name}
                      >
                        {grn.supplier_name}
                      </div>
                    </TableCell>

                    <TableCell className="text-center align-middle">
                      <div className="font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className="font-bold text-emerald-700">
                          {totalPassed}P
                        </span>
                        <span className="text-stone-300 mx-0.5">/</span>
                        <span
                          className={cn(
                            "font-bold",
                            totalRejected > 0
                              ? "text-rose-600"
                              : "text-stone-400",
                          )}
                        >
                          {totalRejected}R
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-stone-400 mt-0.5">
                        {itemsCount} item{itemsCount === 1 ? "" : "s"}
                      </div>
                    </TableCell>

                    <TableCell className="align-middle">
                      <div className="space-y-1.5 max-w-[175px]">
                        {renderQcControl(grn, isIntaken)}
                        <div className="flex items-center">
                          <WarehouseStatusPill
                            qcStatus={grn.qc_status}
                            isIntaken={isIntaken}
                          />
                        </div>
                      </div>
                    </TableCell>

                    <TableCell className="text-right align-middle">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => onOpenGrnReport(grn)}
                        leftIcon={<Printer className="w-3 h-3" />}
                        title="Open Official GRN Report"
                      >
                        GRN
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Mobile / Narrow Screen Stacked Card View (Zero Horizontal Scroll) */}
      <div className="md:hidden divide-y divide-stone-100">
        {paginatedGrns.length === 0 ? (
          <div className="p-8 text-center text-xs text-stone-500">
            No Goods Receipt Notes (GRN) match the current filter.
          </div>
        ) : (
          paginatedGrns.map((grn) => {
            const { isIntaken, totalPassed, totalRejected } = getGrnMetrics(grn);
            return (
              <div key={grn.id} className="p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-bold text-stone-900 truncate">
                      {grn.id}
                    </div>
                    <div className="text-[11px] text-stone-500 truncate">
                      <span className="font-mono font-semibold text-stone-700">
                        {grn.po_number}
                      </span>{" "}
                      · {grn.supplier_name}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-xs tabular-nums">
                      <span className="font-bold text-emerald-700">
                        {totalPassed}P
                      </span>
                      <span className="text-stone-300 mx-1">/</span>
                      <span
                        className={cn(
                          "font-bold",
                          totalRejected > 0 ? "text-rose-600" : "text-stone-400",
                        )}
                      >
                        {totalRejected}R
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-stone-400">
                      {formatGrnDate(grn.received_date)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-100">
                  <div className="flex items-center gap-2 flex-1 min-w-[160px]">
                    <div className="w-32 shrink-0">
                      {renderQcControl(grn, isIntaken)}
                    </div>
                    <WarehouseStatusPill
                      qcStatus={grn.qc_status}
                      isIntaken={isIntaken}
                    />
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onOpenGrnReport(grn)}
                    leftIcon={<Printer className="w-3 h-3" />}
                  >
                    GRN
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Pagination Footer (Zero Vertical Scrolling) */}
      {filteredGrns.length > 0 && (
        <div className="px-4 py-2.5 border-t border-stone-200/80 bg-stone-50/60 flex items-center justify-between gap-2 text-[11px] text-stone-600">
          <span className="font-mono tabular-nums">
            Showing <strong className="text-stone-900">{startIdx}–{endIdx}</strong> of{" "}
            <strong className="text-stone-900">{filteredGrns.length}</strong>
          </span>

          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                size="icon-xs"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                title="Previous Page"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </Button>
              <span className="font-mono tabular-nums font-semibold text-stone-800 px-1.5">
                {page} / {totalPages}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="icon-xs"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                title="Next Page"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
