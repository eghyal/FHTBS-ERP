import React, { memo, useMemo } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Layers,
  Scale,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/Table";
import {
  useVirtualTableRows,
  VirtualSpacerRow,
} from "@/shared/ui/VirtualizedTable";
import { formatIDR } from "@/utils/format";
import { CONFIDENTIAL_PRICE_MASK } from "@/utils/rbacFinancials";
import type { ConsolidatedPrLine } from "@/features/procurement/components/MasterPrOutputPreviewModal";

export type DetailDrawerTab =
  | "WAVES_VENDORS"
  | "RECONCILIATION"
  | "MRP_DETAILS";

interface MasterPrSummaryTableProps {
  masterPrNumber: string;
  masterPrStatus: string;
  consolidatedLines: ConsolidatedPrLine[];
  totalBudget: number;
  canViewPrPrices: boolean;
  selectedWaveNumbers: number[];
  onClearWaveFilter: () => void;
  unbalancedCount: number;
  expediteLinesCount: number;
  isRebalancingQty: boolean;
  onRebalanceQuantities: () => void;
  onOpenDetailDrawer: (tab: DetailDrawerTab) => void;
}

function renderLineStatus(line: ConsolidatedPrLine) {
  switch (line.line_status) {
    case "PO_LINKED":
      return (
        <span className="text-stone-900 dark:text-stone-100 font-semibold">
          {line.po_number || "PO Issued"}
        </span>
      );
    case "GRN_RECEIVED":
      return (
        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
          Received
        </span>
      );
    case "PR_AUTHORIZED":
      return (
        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
          Authorized
        </span>
      );
    case "PR_DRAFTED":
      return (
        <span className="text-amber-700 dark:text-amber-400 font-semibold">
          Draft PR
        </span>
      );
    default:
      return (
        <span className="text-stone-500 dark:text-stone-400">Pending Save</span>
      );
  }
}

const MasterPrSummaryRow = memo(function MasterPrSummaryRow({
  line,
  canViewPrPrices,
}: {
  line: ConsolidatedPrLine;
  canViewPrPrices: boolean;
}) {
  const isLate = line.delay_gap_days > 0 || line.is_expedite_required;
  return (
    <TableRow className="hover:bg-stone-50/80 dark:hover:bg-stone-850/40">
      <TableCell>
        <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
          <span className="font-mono text-stone-600 dark:text-stone-300 mr-1.5">
            {line.item_code}
          </span>
          {line.item_name}
        </div>
        {line.spec && (
          <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate max-w-md">
            {line.spec}
          </div>
        )}
      </TableCell>

      <TableCell className="font-mono text-xs text-stone-600 dark:text-stone-300 tabular-nums">
        {line.wave_numbers.map((w) => `W${w}`).join(", ")}
      </TableCell>

      <TableCell className="text-right font-mono tabular-nums text-xs">
        <div
          className={
            isLate
              ? "font-semibold text-rose-700 dark:text-rose-400"
              : "font-medium text-stone-900 dark:text-stone-100"
          }
        >
          {line.expected_delivery_date}
        </div>
        {isLate && (
          <div className="text-[11px] text-rose-600 dark:text-rose-400">
            +{line.delay_gap_days}d late
          </div>
        )}
      </TableCell>

      <TableCell className="text-right font-mono tabular-nums text-xs font-bold text-stone-900 dark:text-stone-100">
        {Number(line.total_qty || 0).toLocaleString("en-US")}{" "}
        <span className="font-normal text-stone-500 dark:text-stone-400">
          {line.uom}
        </span>
      </TableCell>

      <TableCell className="text-right font-mono tabular-nums text-xs font-semibold text-stone-900 dark:text-stone-100">
        {canViewPrPrices ? (
          !line.is_rfq && line.unit_price && line.unit_price > 0 ? (
            formatIDR(line.subtotal_cost || 0)
          ) : (
            <span
              className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-sans text-[10px] font-bold uppercase tracking-wide"
              title="Harga vendor belum tersedia — perlu RFQ sebelum approval PR/PO"
            >
              RFQ
            </span>
          )
        ) : (
          CONFIDENTIAL_PRICE_MASK
        )}
      </TableCell>

      <TableCell className="text-right text-xs">
        {renderLineStatus(line)}
      </TableCell>
    </TableRow>
  );
});

export const MasterPrSummaryTable: React.FC<MasterPrSummaryTableProps> = memo(function MasterPrSummaryTable({
  masterPrNumber,
  masterPrStatus,
  consolidatedLines,
  totalBudget,
  canViewPrPrices,
  selectedWaveNumbers,
  onClearWaveFilter,
  unbalancedCount,
  expediteLinesCount,
  isRebalancingQty,
  onRebalanceQuantities,
  onOpenDetailDrawer,
}) {
  const filteredLines = useMemo(() => {
    if (selectedWaveNumbers.length === 0) return consolidatedLines;
    return consolidatedLines.filter((cl) =>
      cl.wave_numbers.some((wn) => selectedWaveNumbers.includes(wn)),
    );
  }, [consolidatedLines, selectedWaveNumbers]);

  const unpricedLinesCount = useMemo(() => {
    return filteredLines.filter((l) => Boolean(l.is_rfq) || !l.unit_price || l.unit_price <= 0).length;
  }, [filteredLines]);

  const {
    scrollRef,
    isVirtualized,
    virtualItems,
    paddingTop,
    paddingBottom,
  } = useVirtualTableRows({
    count: filteredLines.length,
    estimateSize: 56,
    overscan: 8,
    threshold: 40,
  });

  const getPlainStatusBadge = () => {
    if (masterPrStatus === "AUTHORIZED" || masterPrStatus === "ORDERED") {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Authorized
        </span>
      );
    }
    if (masterPrStatus === "DRAFTED") {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Draft PR
        </span>
      );
    }
    if (masterPrStatus === "REVISION") {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          Revision Needed
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 dark:text-stone-400">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        Not Saved Yet
      </span>
    );
  };

  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden">
      {/* Clean Header Bar */}
      <div className="px-4 py-3 border-b border-stone-200 dark:border-stone-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <FileText className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
              Master PR Output
            </h3>
            <span className="font-mono text-xs text-stone-500 dark:text-stone-400 tabular-nums">
              · {masterPrNumber}
            </span>
            <span aria-hidden="true" className="text-stone-300 dark:text-stone-700">
              ·
            </span>
            {getPlainStatusBadge()}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-500 dark:text-stone-400 font-mono tabular-nums">
            <span>
              {filteredLines.length} item{filteredLines.length === 1 ? "" : "s"}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-stone-800 dark:text-stone-200 font-semibold">
              {canViewPrPrices ? (
                unpricedLinesCount > 0 ? (
                  <span>
                    {formatIDR(totalBudget)}{" "}
                    <span className="text-amber-700 dark:text-amber-400 font-sans text-[11px] font-medium">
                      (Est. Parsial · Terdapat {unpricedLinesCount} item RFQ — total belum final)
                    </span>
                  </span>
                ) : (
                  formatIDR(totalBudget)
                )
              ) : (
                CONFIDENTIAL_PRICE_MASK
              )}
            </span>
            {expediteLinesCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-rose-700 dark:text-rose-400 font-semibold">
                  {expediteLinesCount} item{expediteLinesCount > 1 ? "s" : ""} need earlier order
                </span>
              </>
            )}
            {selectedWaveNumbers.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-stone-900 dark:text-stone-100 font-semibold inline-flex items-center gap-1.5">
                  Showing {selectedWaveNumbers.map((n) => `W${n}`).join(", ")}
                  <button
                    type="button"
                    onClick={onClearWaveFilter}
                    className="underline text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white cursor-pointer"
                  >
                    Show All
                  </button>
                </span>
              </>
            )}
          </div>
        </div>

        {/* Clean Slide-Over Triggers */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {unbalancedCount > 0 && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              isLoading={isRebalancingQty}
              onClick={onRebalanceQuantities}
              leftIcon={<Scale className="w-3.5 h-3.5 text-amber-600" />}
              className="border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200"
            >
              Fix Balance ({unbalancedCount})
            </Button>
          )}

          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onOpenDetailDrawer("WAVES_VENDORS")}
            leftIcon={<SlidersHorizontal className="w-3.5 h-3.5" />}
          >
            Edit Wave Quantities
          </Button>

          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onOpenDetailDrawer("RECONCILIATION")}
            leftIcon={<Scale className="w-3.5 h-3.5" />}
          >
            Balance Check
            {unbalancedCount > 0 ? ` (${unbalancedCount})` : ""}
          </Button>

          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onOpenDetailDrawer("MRP_DETAILS")}
            leftIcon={<Layers className="w-3.5 h-3.5" />}
          >
            MRP &amp; Delivery Notes
          </Button>
        </div>
      </div>

      {/* Clean Consolidated Master PR Table */}
      {filteredLines.length === 0 ? (
        <div className="p-8 text-center space-y-2">
          <p className="text-xs text-stone-500 dark:text-stone-400">
            No PR lines match the selected waves.
          </p>
          {selectedWaveNumbers.length > 0 && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={onClearWaveFilter}
            >
              Show All Waves
            </Button>
          )}
        </div>
      ) : (
        <Table
          unbordered
          wrapperRef={isVirtualized ? scrollRef : undefined}
          wrapperClassName={isVirtualized ? "max-h-[65vh] overflow-y-auto" : undefined}
          preventLenis={isVirtualized}
        >
          <TableHeader>
            <TableRow hoverable={false}>
              <TableHead>Material</TableHead>
              <TableHead>Waves</TableHead>
              <TableHead className="text-right">Expected Delivery</TableHead>
              <TableHead className="text-right">Order Qty</TableHead>
              <TableHead className="text-right">Est. Amount</TableHead>
              <TableHead className="text-right">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody disableRowContainment={isVirtualized}>
            {isVirtualized ? (
              <>
                <VirtualSpacerRow height={paddingTop} colSpan={6} />
                {virtualItems.map((vRow) => {
                  const line = filteredLines[vRow.index];
                  if (!line) return null;
                  return (
                    <MasterPrSummaryRow
                      key={line.consolidated_key || vRow.index}
                      line={line}
                      canViewPrPrices={canViewPrPrices}
                    />
                  );
                })}
                <VirtualSpacerRow height={paddingBottom} colSpan={6} />
              </>
            ) : (
              filteredLines.map((line, idx) => (
                <MasterPrSummaryRow
                  key={line.consolidated_key || idx}
                  line={line}
                  canViewPrPrices={canViewPrPrices}
                />
              ))
            )}
          </TableBody>
        </Table>
      )}
    </div>
  );
});
