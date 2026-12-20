import React from "react";
import {
  Send,
  Scale,
  CheckCircle2,
  Truck,
  Check,
} from "lucide-react";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/shared/ui/Table";
import { Button } from "@/shared/ui/Button";
import { Modal } from "@/shared/ui/Modal";
import { Textarea } from "@/shared/ui/Textarea";
import { formatIDR } from "@/utils/format";
import { CONFIDENTIAL_PRICE_MASK } from "@/utils/rbacFinancials";
import {
  MasterPrPreviewLine,
  ConsolidatedPrLine,
  ReconciliationRow,
} from "@/features/procurement/components/MasterPrOutputPreviewModal";
import { PartialDeliveryValueChainPanel } from "@/features/procurement/components/PartialDeliveryValueChainPanel";
import type { ManufacturingPriorityTier } from "@/features/procurement/components/ProcurementPlanWorkspace";
import {
  addWorkingDaysIso,
  workingDaysBetweenIso,
} from "@/utils/procurementCalculator";

export function addDaysClientIso(isoDate: string, days: number): string {
  return addWorkingDaysIso(isoDate, days);
}

export function daysBetweenClientIso(startIso: string, endIso: string): number {
  return workingDaysBetweenIso(startIso, endIso);
}

export function formatStrategyLabel(mode?: string): string {
  if (mode === "BOP_PROCESS_SEQUENCE" || mode === "STATION_SEQUENCE") {
    return "JIT BOP Process Need";
  }
  if (mode === "WOT_BATCH_CADENCE" || mode === "LOT_SPLITTING") {
    return "Wave-Consolidated Release";
  }
  return "Material Window & Batch";
}

export function formatPriorityLabel(tier?: string): string {
  if (tier === "CRITICAL_MAIN") return "Critical";
  if (tier === "SUPPORTING") return "Supporting";
  return "Core";
}

function formatLotPolicyShort(policy?: string): string {
  switch (policy) {
    case "LOT_FOR_LOT":
      return "L4L";
    case "FIXED_ORDER_QTY":
      return "FOQ";
    case "PERIOD_CONSOLIDATED":
      return "POQ";
    case "MOQ_MULTIPLE":
    default:
      return "MOQ·Mult";
  }
}

interface PrOutputScheduleTabProps {
  waves: any[];
  selectedWaveNumbers: number[];
  computedMasterPrSummary: {
    masterPrNumber: string;
    masterPrStatus: string;
    lines: MasterPrPreviewLine[];
    consolidatedLines?: ConsolidatedPrLine[];
  };
  canViewPrPrices: boolean;
  displayedSavedPlan: any;
  pushingPrWaveId: string | null;
  onPushWaveToPr: (planId: string, wave: any) => void;
}

export const PrOutputScheduleTab = React.memo<PrOutputScheduleTabProps>(
  ({
    waves,
    selectedWaveNumbers,
    computedMasterPrSummary,
    canViewPrPrices,
    displayedSavedPlan,
    pushingPrWaveId,
    onPushWaveToPr,
  }) => {
    const [viewMode, setViewMode] = React.useState<"CONSOLIDATED" | "WAVES">(
      "CONSOLIDATED",
    );

    const filteredWaves = React.useMemo(
      () =>
        waves.filter(
          (wave: any) =>
            selectedWaveNumbers.length === 0 ||
            selectedWaveNumbers.includes(Number(wave.wave_number)),
        ),
      [waves, selectedWaveNumbers],
    );

    const consolidatedLines = React.useMemo(() => {
      const list = computedMasterPrSummary.consolidatedLines || [];
      if (selectedWaveNumbers.length === 0) return list;
      return list.filter((cl) =>
        cl.wave_numbers.some((wn) => selectedWaveNumbers.includes(wn)),
      );
    }, [computedMasterPrSummary.consolidatedLines, selectedWaveNumbers]);

    return (
      <div>
        <div className="px-4 py-2.5 bg-stone-50/70 dark:bg-stone-850/40 border-b border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="inline-flex items-center gap-1 p-1 bg-stone-200/70 dark:bg-stone-800 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode("CONSOLIDATED")}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                viewMode === "CONSOLIDATED"
                  ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-xs"
                  : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
              }`}
            >
              Consolidated Master PR ({consolidatedLines.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode("WAVES")}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                viewMode === "WAVES"
                  ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-xs"
                  : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
              }`}
            >
              Wave-by-Wave Breakdown ({computedMasterPrSummary.lines.length})
            </button>
          </div>

          <div className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400">
            {viewMode === "CONSOLIDATED"
              ? "Grouped by (SKU · Clamped Working-Day ETA) for Purchasing PO release"
              : "Per-wave BOP schedule & lot split lineage"}
          </div>
        </div>

        {viewMode === "CONSOLIDATED" ? (
          <Table unbordered>
            <TableHeader>
              <TableRow hoverable={false}>
                <TableHead>Master PR Line</TableHead>
                <TableHead>Material &amp; Lot Policy</TableHead>
                <TableHead>Source Waves</TableHead>
                <TableHead className="text-right">Feasible Delivery ETA</TableHead>
                <TableHead className="text-right">Consolidated Qty</TableHead>
                <TableHead className="text-right">Est. Line Cost</TableHead>
                <TableHead className="text-right">Line Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {consolidatedLines.map((cline, idx) => (
                <TableRow key={cline.consolidated_key || idx}>
                  <TableCell className="font-mono text-xs font-bold text-stone-800 dark:text-stone-200 tabular-nums">
                    <div>{computedMasterPrSummary.masterPrNumber}</div>
                    <div className="text-[11px] text-stone-500 dark:text-stone-400 font-normal">
                      Line C.{String(idx + 1).padStart(2, "0")}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="font-mono font-bold text-stone-900 dark:text-stone-100 text-xs">
                      {cline.item_code} — {cline.item_name}
                    </div>
                    <div className="text-[11px] text-stone-500 dark:text-stone-400 font-mono">
                      {[formatLotPolicyShort(cline.lot_sizing_policy), cline.spec]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-[11px] text-stone-600 dark:text-stone-300">
                    <div>{cline.wave_numbers.map((w) => `W${w}`).join(", ")}</div>
                    <div className="text-stone-500 dark:text-stone-400 truncate max-w-[200px]">
                      {cline.source_allocations
                        .map(
                          (sa) =>
                            `W${sa.wave_number}: ${sa.qty.toLocaleString("en-US")}${sa.product_node_name ? ` (${sa.product_node_name})` : ""}`,
                        )
                        .join(" · ")}
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums text-xs">
                    <div
                      className={
                        cline.delay_gap_days > 0 || cline.is_expedite_required
                          ? "font-bold text-rose-700 dark:text-rose-400"
                          : "font-bold text-emerald-800 dark:text-emerald-400"
                      }
                    >
                      {cline.expected_delivery_date}
                    </div>
                    <div className="text-[11px] text-stone-500 dark:text-stone-400">
                      {cline.delay_gap_days > 0
                        ? `+${cline.delay_gap_days}wd late vs ${cline.station_need_date || "BOP Need"} · Expedite`
                        : cline.station_need_date
                          ? `BOP Need: ${cline.station_need_date}`
                          : "Feasible Working Date"}
                    </div>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums text-xs font-bold text-stone-900 dark:text-stone-100">
                    {Number(cline.total_qty || 0).toLocaleString("en-US")}{" "}
                    <span className="font-normal text-stone-500">{cline.uom}</span>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums text-xs font-bold text-stone-900 dark:text-stone-100">
                    {canViewPrPrices
                      ? formatIDR(cline.subtotal_cost || 0)
                      : CONFIDENTIAL_PRICE_MASK}
                  </TableCell>
                  <TableCell className="text-right font-mono text-[11px]">
                    <span className="font-semibold text-stone-700 dark:text-stone-300">
                      {cline.line_status === "PO_LINKED"
                        ? cline.po_number || "PO LINKED"
                        : cline.line_status === "GRN_RECEIVED"
                          ? "GRN RECEIVED"
                          : cline.line_status === "PR_AUTHORIZED"
                            ? "AUTHORIZED"
                            : cline.line_status === "PR_DRAFTED"
                              ? "DRAFT PR"
                              : "UNSYNCED"}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div className="divide-y divide-stone-200 dark:divide-stone-800">
            {filteredWaves.map((wave: any) => {
              const waveLines = computedMasterPrSummary.lines.filter(
                (l) => l.wave_number === Number(wave.wave_number),
              );
              const waveStatus = String(wave.status || "PLANNED");
              const isWaveSynced = waveStatus !== "PLANNED";
              const clampedArrival =
                wave.feasible_arrival_date &&
                wave.feasible_arrival_date > wave.target_arrival_date
                  ? wave.feasible_arrival_date
                  : wave.target_arrival_date;
              const waveDelay = Number(wave.bottleneck_delay_days || 0);

              return (
                <div key={`pr-output-wave-${wave.id || wave.wave_number}`}>
                  <div className="bg-stone-50/70 dark:bg-stone-850/50 px-4 py-2 border-b border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      <span className="font-bold text-stone-900 dark:text-stone-100 text-[11px]">
                        WAVE {wave.wave_number}
                      </span>
                      <span className="text-stone-300 dark:text-stone-700">·</span>
                      <span className="font-sans font-semibold text-stone-900 dark:text-stone-100">
                        {wave.supplier_name || wave.station_focus}
                      </span>
                      {wave.material_summary && (
                        <>
                          <span className="text-stone-300 dark:text-stone-700">·</span>
                          <span className="font-sans text-[11px] text-stone-600 dark:text-stone-400 truncate max-w-[260px]">
                            {wave.material_summary}
                          </span>
                        </>
                      )}
                      {wave.wot_lot_range && (
                        <>
                          <span className="text-stone-300 dark:text-stone-700">·</span>
                          <span className="text-[11px] text-stone-500 dark:text-stone-400">
                            {wave.wot_lot_range}
                          </span>
                        </>
                      )}
                      <span className="text-stone-300 dark:text-stone-700">·</span>
                      <span
                        className={
                          waveStatus === "GRN_RECEIVED" ||
                          waveStatus === "PR_AUTHORIZED" ||
                          (isWaveSynced &&
                            computedMasterPrSummary.masterPrStatus === "AUTHORIZED")
                            ? "text-emerald-700 dark:text-emerald-400 text-[11px] font-bold"
                            : isWaveSynced
                              ? "text-amber-700 dark:text-amber-400 text-[11px] font-bold"
                              : "text-stone-500 dark:text-stone-400 text-[11px] font-semibold"
                        }
                      >
                        {waveStatus === "GRN_RECEIVED"
                          ? "GRN RECEIVED"
                          : waveStatus === "PO_ISSUED"
                            ? "PO LINKED"
                            : waveStatus === "PR_AUTHORIZED" ||
                                (isWaveSynced &&
                                  computedMasterPrSummary.masterPrStatus ===
                                    "AUTHORIZED")
                              ? "PR AUTHORIZED"
                              : isWaveSynced
                                ? "DRAFT PR SYNCED"
                                : "UNSYNCED WAVE"}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums">
                      <span className="text-stone-600 dark:text-stone-400">
                        Order:{" "}
                        <strong className="text-stone-900 dark:text-stone-100">
                          {wave.feasible_order_date || wave.target_order_date}
                        </strong>
                      </span>
                      <span className="text-stone-300 dark:text-stone-700">·</span>
                      <span className="text-stone-600 dark:text-stone-400">
                        Vendor ETA:{" "}
                        <strong
                          className={
                            waveDelay > 0 || wave.is_expedite_required
                              ? "text-rose-700 dark:text-rose-400"
                              : "text-emerald-700 dark:text-emerald-400"
                          }
                        >
                          {clampedArrival}
                        </strong>
                        {wave.qc_ready_date && (
                          <span className="ml-1.5 text-amber-700 dark:text-amber-400">
                            (QC Ready {wave.feasible_qc_ready_date || wave.qc_ready_date})
                          </span>
                        )}
                        {waveDelay > 0 && (
                          <span className="ml-1 text-rose-700 dark:text-rose-400 font-bold">
                            (+{waveDelay}wd Expedite)
                          </span>
                        )}
                      </span>
                      <span className="text-stone-300 dark:text-stone-700">·</span>
                      <span className="text-stone-600 dark:text-stone-400">
                        Subtotal:{" "}
                        <strong className="text-stone-900 dark:text-stone-100">
                          {canViewPrPrices
                            ? formatIDR(wave.estimated_cost || 0)
                            : CONFIDENTIAL_PRICE_MASK}
                        </strong>
                      </span>

                      {displayedSavedPlan && (
                        <Button
                          size="xs"
                          variant={isWaveSynced ? "secondary" : "primary"}
                          isLoading={pushingPrWaveId === wave.id}
                          leftIcon={<Send className="w-3 h-3" />}
                          onClick={() =>
                            onPushWaveToPr(displayedSavedPlan.id, wave)
                          }
                        >
                          {isWaveSynced
                            ? "Update Wave in Master PR"
                            : "Sync Wave to Master PR"}
                        </Button>
                      )}
                    </div>
                  </div>

                  <Table unbordered>
                    <TableHeader>
                      <TableRow hoverable={false}>
                        <TableHead>PR Schedule Line</TableHead>
                        <TableHead>Material Code &amp; Policy</TableHead>
                        <TableHead>BOP Card / Station</TableHead>
                        <TableHead>Preferred Supplier</TableHead>
                        <TableHead className="text-right">
                          Feasible Delivery Date
                        </TableHead>
                        <TableHead className="text-right">
                          Wave Split Qty
                        </TableHead>
                        <TableHead className="text-right">
                          Est. Line Cost
                        </TableHead>
                        <TableHead className="text-right">Line Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {waveLines.map((line, lIdx) => (
                        <TableRow key={line.id || lIdx}>
                          <TableCell className="font-mono text-xs font-bold text-stone-700 dark:text-stone-300 tabular-nums">
                            <div>{computedMasterPrSummary.masterPrNumber}</div>
                            <div className="text-[11px] text-stone-500">
                              Line W{line.wave_number}.
                              {String(lIdx + 1).padStart(2, "0")}
                            </div>
                          </TableCell>

                          <TableCell>
                            <div className="font-mono font-bold text-stone-900 dark:text-stone-100 text-xs">
                              {line.item_code} — {line.item_name}
                            </div>
                            <div className="text-[11px] text-stone-500 dark:text-stone-400 font-mono">
                              {[
                                formatLotPolicyShort(line.lot_sizing_policy),
                                Number(line.open_po_credit_qty || 0) > 0
                                  ? `Open PO -${line.open_po_credit_qty}`
                                  : null,
                                line.spec,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          </TableCell>

                          <TableCell>
                            {line.product_node_name ? (
                              <span className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300">
                                Card {line.product_node_name}
                              </span>
                            ) : (
                              <span className="text-xs text-stone-700 dark:text-stone-300">
                                {line.station_focus}
                              </span>
                            )}
                          </TableCell>

                          <TableCell className="text-xs font-medium text-stone-800 dark:text-stone-200">
                            {line.preferred_supplier_name ||
                              "Open / Purchasing Selection"}
                          </TableCell>

                          <TableCell className="text-right font-mono tabular-nums text-xs">
                            <div
                              className={
                                Number(line.delay_gap_days || 0) > 0 ||
                                line.is_expedite_required
                                  ? "font-bold text-rose-700 dark:text-rose-400"
                                  : "font-bold text-emerald-800 dark:text-emerald-400"
                              }
                            >
                              {line.feasible_delivery_date ||
                                line.expected_delivery_date}
                            </div>
                            {Number(line.delay_gap_days || 0) > 0 ? (
                              <div className="text-[11px] text-rose-700 dark:text-rose-400 font-semibold">
                                +{line.delay_gap_days}wd late vs {line.production_need_date} · Expedite
                              </div>
                            ) : (
                              line.production_need_date && (
                                <div className="text-[11px] text-stone-500">
                                  BOP Need: {line.production_need_date}
                                </div>
                              )
                            )}
                          </TableCell>

                          <TableCell className="text-right font-mono tabular-nums text-xs">
                            <div className="font-bold text-stone-900 dark:text-stone-100">
                              {line.allocated_wave_qty.toLocaleString("en-US")}{" "}
                              {line.uom}
                            </div>
                            {line.baseline_required_qty &&
                              line.baseline_required_qty >
                                line.allocated_wave_qty && (
                                <div className="text-[11px] text-stone-500">
                                  of{" "}
                                  {line.baseline_required_qty.toLocaleString(
                                    "en-US",
                                  )}{" "}
                                  {line.uom} total
                                </div>
                              )}
                          </TableCell>

                          <TableCell className="text-right font-mono tabular-nums text-xs font-bold text-stone-900 dark:text-stone-100">
                            {canViewPrPrices
                              ? formatIDR(line.subtotal_cost || 0)
                              : CONFIDENTIAL_PRICE_MASK}
                          </TableCell>

                          <TableCell className="text-right font-mono text-[11px] font-semibold">
                            <span
                              className={
                                line.line_status === "PO_LINKED"
                                  ? "text-stone-900 dark:text-stone-100"
                                  : line.line_status === "GRN_RECEIVED" ||
                                      line.line_status === "PR_AUTHORIZED"
                                    ? "text-emerald-700 dark:text-emerald-400"
                                    : line.line_status === "PR_DRAFTED"
                                      ? "text-amber-700 dark:text-amber-400"
                                      : "text-stone-500 dark:text-stone-400"
                              }
                            >
                              {line.line_status === "PO_LINKED"
                                ? line.po_number || "PO LINKED"
                                : line.line_status === "GRN_RECEIVED"
                                  ? "GRN RECEIVED"
                                  : line.line_status === "PR_AUTHORIZED"
                                    ? "AUTHORIZED PR"
                                    : line.line_status === "PR_DRAFTED"
                                      ? "DRAFT PR"
                                      : "UNSYNCED"}
                            </span>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  },
);
PrOutputScheduleTab.displayName = "PrOutputScheduleTab";

interface ReconciliationMatrixTabProps {
  computedReconciliationMatrix: ReconciliationRow[];
  isRebalancingQty: boolean;
  onRebalanceQuantities: () => void;
}

export const ReconciliationMatrixTab = React.memo<ReconciliationMatrixTabProps>(
  ({
    computedReconciliationMatrix,
    isRebalancingQty,
    onRebalanceQuantities,
  }) => {
    const hasUnbalanced = React.useMemo(
      () => computedReconciliationMatrix.some((r) => !r.is_balanced),
      [computedReconciliationMatrix],
    );

    return (
      <div>
        <div className="px-4 py-2.5 bg-stone-50/70 dark:bg-stone-850/40 border-b border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-stone-600 dark:text-stone-400">
            Audits each material&apos;s{" "}
            <strong className="text-stone-900 dark:text-stone-100">
              Initial BOM / PR Baseline Requirement
            </strong>{" "}
            against the sum of its{" "}
            <strong className="text-stone-900 dark:text-stone-100">
              Wave-Split Allocations
            </strong>{" "}
            to guarantee zero under-procurement or over-ordering.
          </div>

          <Button
            size="xs"
            variant={hasUnbalanced ? "primary" : "outline"}
            isLoading={isRebalancingQty}
            leftIcon={<Scale className="w-3.5 h-3.5" />}
            onClick={onRebalanceQuantities}
          >
            Normalize All Wave Splits to 100% Baseline
          </Button>
        </div>

        <Table unbordered>
          <TableHeader>
            <TableRow hoverable={false}>
              <TableHead>Material Code &amp; Name</TableHead>
              <TableHead>BOP Card</TableHead>
              <TableHead className="text-right">
                Initial Baseline Qty
              </TableHead>
              <TableHead>Wave-Split Breakdown</TableHead>
              <TableHead className="text-right">Total Wave Sum</TableHead>
              <TableHead className="text-right">Variance (Δ)</TableHead>
              <TableHead className="text-right">Audit Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {computedReconciliationMatrix.map((row) => {
              const hasMoq = Number(row.moq || 1) > 1;
              const moqSurplus = Number(row.moq_surplus_qty || 0);
              return (
                <TableRow key={row.item_code}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-stone-900 dark:text-stone-100 text-xs">
                        {row.item_code}
                      </span>
                      {hasMoq && (
                        <span className="font-mono tabular-nums text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                          MOQ {row.moq}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-stone-600 dark:text-stone-400">
                      {row.item_name}
                    </div>
                  </TableCell>

                  <TableCell>
                    {row.product_node_name ? (
                      <span className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300">
                        Card {row.product_node_name}
                      </span>
                    ) : (
                      <span className="text-xs text-stone-500">BOP Direct</span>
                    )}
                  </TableCell>

                  <TableCell className="text-right font-mono tabular-nums text-xs font-bold text-stone-900 dark:text-stone-100">
                    {row.baseline_required_qty.toLocaleString("en-US")}{" "}
                    <span className="font-normal text-stone-500">{row.uom}</span>
                  </TableCell>

                  <TableCell>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums text-[11px] text-stone-700 dark:text-stone-300">
                      {row.wave_splits.map((ws, idx) => (
                        <span
                          key={`${row.item_code}-w${ws.wave_number}-${idx}`}
                          className="inline-flex items-center gap-1"
                        >
                          <strong className="text-stone-900 dark:text-stone-100">
                            W{ws.wave_number}:
                          </strong>{" "}
                          {ws.allocated_qty.toLocaleString("en-US")} {row.uom}
                          <span className="text-stone-400 dark:text-stone-500">
                            ({ws.target_arrival_date})
                          </span>
                        </span>
                      ))}
                    </div>
                  </TableCell>

                  <TableCell className="text-right font-mono tabular-nums text-xs font-bold text-stone-900 dark:text-stone-100">
                    {row.total_allocated_qty.toLocaleString("en-US")}{" "}
                    <span className="font-normal text-stone-500">{row.uom}</span>
                  </TableCell>

                  <TableCell className="text-right font-mono tabular-nums text-xs font-bold">
                    {row.is_balanced && moqSurplus > 0 ? (
                      <span className="text-stone-800 dark:text-stone-200">
                        +{moqSurplus.toLocaleString("en-US")} {row.uom}
                        <span className="block text-[11px] font-normal text-stone-500 dark:text-stone-400">
                          MOQ buffer
                        </span>
                      </span>
                    ) : row.is_balanced ? (
                      <span className="text-emerald-700 dark:text-emerald-400">
                        0 {row.uom}
                      </span>
                    ) : (
                      <span
                        className={
                          row.variance_qty < 0
                            ? "text-rose-700 dark:text-rose-400"
                            : "text-amber-700 dark:text-amber-400"
                        }
                      >
                        {row.variance_qty > 0
                          ? `+${row.variance_qty}`
                          : row.variance_qty}{" "}
                        {row.uom}
                      </span>
                    )}
                  </TableCell>

                  <TableCell className="text-right font-mono text-[11px]">
                    {row.is_balanced && moqSurplus > 0 ? (
                      <span className="inline-flex items-center justify-end gap-1 font-bold text-stone-700 dark:text-stone-300">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        MOQ ROUNDED
                      </span>
                    ) : row.is_balanced ? (
                      <span className="inline-flex items-center justify-end gap-1 font-bold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        BALANCED
                      </span>
                    ) : row.variance_qty < 0 ? (
                      <span className="font-bold text-rose-700 dark:text-rose-400">
                        UNDER-ALLOCATED
                      </span>
                    ) : (
                      <span className="font-bold text-amber-700 dark:text-amber-400">
                        OVER-ALLOCATED
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    );
  },
);
ReconciliationMatrixTab.displayName = "ReconciliationMatrixTab";

interface WaveItemEditorTabProps {
  waves: any[];
  selectedWaveNumbers: number[];
  canViewPrPrices: boolean;
  displayedSavedPlan: any;
  pushingPrWaveId: string | null;
  onPushWaveToPr: (planId: string, wave: any) => void;
  onWaveItemQtyChange: (
    waveNumber: number,
    itemIndex: number,
    newQty: number,
  ) => void;
}

export const WaveItemEditorTab = React.memo<WaveItemEditorTabProps>(
  ({
    waves,
    selectedWaveNumbers,
    canViewPrPrices,
    displayedSavedPlan,
    pushingPrWaveId,
    onPushWaveToPr,
    onWaveItemQtyChange,
  }) => {
    const filteredWaves = React.useMemo(
      () =>
        waves.filter(
          (wave: any) =>
            selectedWaveNumbers.length === 0 ||
            selectedWaveNumbers.includes(Number(wave.wave_number)),
        ),
      [waves, selectedWaveNumbers],
    );

    return (
      <div className="divide-y divide-stone-200 dark:divide-stone-800">
        {filteredWaves.map((wave: any) => {
          const isWavePushedOrExecuted =
            wave.status && wave.status !== "PLANNED";

          return (
            <div key={wave.id || `wave-table-${wave.wave_number}`}>
              <div className="bg-stone-50/50 dark:bg-stone-850/40 px-4 py-2 border-b border-stone-100 dark:border-stone-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono font-bold text-stone-900 dark:text-stone-100">
                    Wave {wave.wave_number}
                  </span>
                  <span className="text-stone-300 dark:text-stone-700">·</span>
                  <span className="font-semibold text-stone-800 dark:text-stone-200">
                    {wave.station_focus || `Stage ${wave.wave_number}`}
                  </span>
                  {(wave.material_summary || wave.bop_process_summary) && (
                    <>
                      <span className="text-stone-300 dark:text-stone-700">·</span>
                      <span className="font-mono text-[11px] font-medium text-stone-600 dark:text-stone-400 truncate max-w-[320px]">
                        {wave.material_summary || wave.bop_process_summary}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-xs">
                  <span className="text-stone-600 dark:text-stone-400">
                    Order:{" "}
                    <strong className="text-stone-900 dark:text-stone-100">
                      {wave.target_order_date}
                    </strong>
                  </span>
                  <span className="text-stone-300 dark:text-stone-700">·</span>
                  <span>
                    ETA:{" "}
                    <strong className="text-emerald-800 dark:text-emerald-400">
                      {wave.target_arrival_date}
                    </strong>
                  </span>
                  {wave.qc_ready_date && (
                    <>
                      <span className="text-stone-300 dark:text-stone-700">·</span>
                      <span>
                        QC Ready:{" "}
                        <strong className="text-amber-700 dark:text-amber-400">
                          {wave.qc_ready_date}
                        </strong>
                      </span>
                    </>
                  )}
                  <span className="text-stone-300 dark:text-stone-700">·</span>
                  <span>
                    Cost:{" "}
                    <strong className="text-stone-900 dark:text-stone-100">
                      {canViewPrPrices
                        ? formatIDR(wave.estimated_cost || 0)
                        : CONFIDENTIAL_PRICE_MASK}
                    </strong>
                  </span>

                  {displayedSavedPlan && (
                    <Button
                      size="xs"
                      variant={isWavePushedOrExecuted ? "secondary" : "primary"}
                      isLoading={pushingPrWaveId === wave.id}
                      leftIcon={<Send className="w-3 h-3" />}
                      onClick={() =>
                        onPushWaveToPr(displayedSavedPlan.id, wave)
                      }
                    >
                      {isWavePushedOrExecuted
                        ? "Update Wave in Master PR"
                        : "Sync Wave to Master PR"}
                    </Button>
                  )}
                </div>
              </div>

              <Table unbordered>
                <TableHeader>
                  <TableRow hoverable={false}>
                    <TableHead>Item Code &amp; Name</TableHead>
                    <TableHead>BOP Product Card</TableHead>
                    <TableHead>BOP Priority</TableHead>
                    <TableHead className="text-right">Lead Time</TableHead>
                    <TableHead className="text-right">
                      Planned Delivery
                    </TableHead>
                    <TableHead className="text-right">Wave Qty</TableHead>
                    <TableHead className="text-right">Subtotal</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(wave.items || []).map((it: any, idx: number) => {
                    const priorityVal: ManufacturingPriorityTier =
                      it.priority_tier === "CRITICAL_MAIN" ||
                      it.priority_tier === "SUPPORTING"
                        ? it.priority_tier
                        : "CORE_PROCESS";

                    return (
                      <TableRow key={it.id || `${wave.wave_number}-${idx}`}>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-stone-900 dark:text-stone-100 text-xs">
                              {it.item_code} — {it.item_name}
                            </span>
                            {Number(it.moq || 1) > 1 && (
                              <span className="font-mono tabular-nums text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                                MOQ {it.moq}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-stone-400">
                            {[it.source_pr_number, it.dimension, it.spec]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </TableCell>

                        <TableCell>
                          {it.product_node_name ? (
                            <span className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300">
                              Card {it.product_node_name}
                            </span>
                          ) : (
                            <span className="text-xs text-stone-700 dark:text-stone-300">
                              {it.process_step_name || "Manufacturing"}
                            </span>
                          )}
                        </TableCell>

                        <TableCell>
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              priorityVal === "CRITICAL_MAIN"
                                ? "text-amber-700 dark:text-amber-300"
                                : priorityVal === "SUPPORTING"
                                  ? "text-stone-500 dark:text-stone-400"
                                  : "text-stone-800 dark:text-stone-200"
                            }`}
                          >
                            {formatPriorityLabel(priorityVal)}
                          </span>
                        </TableCell>

                        <TableCell className="text-right font-mono tabular-nums text-xs text-stone-600 dark:text-stone-300">
                          {Number(it.lead_time_days || 4)}wd
                        </TableCell>

                        <TableCell className="text-right font-mono tabular-nums text-xs">
                          {(() => {
                            const eta =
                              it.feasible_delivery_date ||
                              wave.feasible_arrival_date ||
                              wave.target_arrival_date;
                            const delayGap = Number(it.delay_gap_days || 0);
                            const needsExpedite =
                              delayGap > 0 || Boolean(it.is_expedite_required);
                            return (
                              <div className="inline-flex flex-col items-end">
                                <span
                                  className={
                                    needsExpedite
                                      ? "font-semibold text-amber-800 dark:text-amber-300"
                                      : "font-semibold text-emerald-800 dark:text-emerald-400"
                                  }
                                >
                                  {eta}
                                </span>
                                {needsExpedite && (
                                  <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                                    +{delayGap}wd Expedite
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </TableCell>

                        <TableCell className="text-right font-mono tabular-nums font-bold text-stone-900 dark:text-stone-100">
                          {!displayedSavedPlan ? (
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <div className="flex h-7 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-850 overflow-hidden focus-within:border-stone-500">
                                <input
                                  type="number"
                                  min={0.01}
                                  step="any"
                                  value={it.allocated_wave_qty}
                                  onChange={(e) =>
                                    onWaveItemQtyChange(
                                      wave.wave_number,
                                      idx,
                                      Number(e.target.value),
                                    )
                                  }
                                  className="no-base-style w-16 px-2 text-right font-mono text-xs bg-transparent text-stone-900 dark:text-stone-100 outline-none border-0 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                />
                                <span className="inline-flex items-center px-1.5 bg-stone-100 dark:bg-stone-800 border-l border-stone-200 dark:border-stone-700 text-[11px] font-mono text-stone-500 dark:text-stone-400">
                                  {it.uom}
                                </span>
                              </div>
                              {Number(it.moq_surplus_qty || 0) > 0 && (
                                <span className="text-[11px] font-normal text-stone-600 dark:text-stone-400">
                                  +{Number(it.moq_surplus_qty).toLocaleString("en-US")} MOQ buf
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="inline-flex flex-col items-end">
                              <span className="text-xs">
                                {Number(it.allocated_wave_qty).toLocaleString(
                                  "en-US",
                                )}{" "}
                                {it.uom}
                              </span>
                              {Number(it.moq_surplus_qty || 0) > 0 && (
                                <span className="text-[11px] font-normal text-stone-600 dark:text-stone-400">
                                  +{Number(it.moq_surplus_qty).toLocaleString("en-US")} MOQ buf
                                </span>
                              )}
                            </div>
                          )}
                        </TableCell>

                        <TableCell className="text-right font-mono tabular-nums">
                          <div className="font-bold text-stone-900 dark:text-stone-100 text-xs">
                            {canViewPrPrices
                              ? formatIDR(it.subtotal_cost || 0)
                              : CONFIDENTIAL_PRICE_MASK}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          );
        })}
      </div>
    );
  },
);
WaveItemEditorTab.displayName = "WaveItemEditorTab";

interface PartialDeliveryChainTabProps {
  displayedSavedPlan: any;
  selectedWaveNumbers: number[];
  isSaving: boolean;
  onSavePlan: () => void;
  onDataUpdated: () => void;
}

export const PartialDeliveryChainTab =
  React.memo<PartialDeliveryChainTabProps>(
    ({
      displayedSavedPlan,
      selectedWaveNumbers,
      isSaving,
      onSavePlan,
      onDataUpdated,
    }) => {
      return (
        <div className="p-4">
          {displayedSavedPlan ? (
            <PartialDeliveryValueChainPanel
              planId={displayedSavedPlan.id}
              selectedWaveNumbers={selectedWaveNumbers}
              onDataUpdated={onDataUpdated}
            />
          ) : (
            <div className="bg-stone-50 dark:bg-stone-850 border border-stone-200 dark:border-stone-800 rounded-2xl p-6 text-center space-y-3">
              <Truck className="w-7 h-7 text-stone-700 dark:text-stone-300 mx-auto" />
              <div className="text-xs font-bold text-stone-900 dark:text-stone-100">
                Submit Strategy to Activate End-to-End WOT Partial Delivery
                &amp; Flexible Customer Invoicing
              </div>
              <p className="text-xs text-stone-500 dark:text-stone-400 max-w-lg mx-auto">
                Once you click <strong>Submit Strategy</strong>, each
                Procurement Wave is bound to its WOT Lot Batch so QC can release
                Finished Goods per wave, Logistics can issue Partial Delivery
                Orders (DO), and Finance can bill either per Partial DO or
                consolidated at the end.
              </p>
              <Button
                size="sm"
                variant="primary"
                isLoading={isSaving}
                leftIcon={<Check className="w-3.5 h-3.5" />}
                onClick={onSavePlan}
              >
                Submit Strategy Now
              </Button>
            </div>
          )}
        </div>
      );
    },
  );
PartialDeliveryChainTab.displayName = "PartialDeliveryChainTab";

interface ProcurementRevisionReturnModalProps {
  isOpen: boolean;
  onClose: () => void;
  revisionNoteInput: string;
  onChangeRevisionNote: (val: string) => void;
  isRequestingRevision: boolean;
  onConfirmRevision: () => void;
}

export const ProcurementRevisionReturnModal =
  React.memo<ProcurementRevisionReturnModalProps>(
    ({
      isOpen,
      onClose,
      revisionNoteInput,
      onChangeRevisionNote,
      isRequestingRevision,
      onConfirmRevision,
    }) => {
      return (
        <Modal
          isOpen={isOpen}
          onClose={onClose}
          title="Return Strategy & Master PR for Revision"
          description="PROCUREMENT GOVERNANCE · REVISION WORKFLOW"
          maxWidth="lg"
          footer={
            <div className="flex flex-wrap items-center justify-end gap-2 w-full">
              <Button size="sm" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="primary"
                isLoading={isRequestingRevision}
                onClick={onConfirmRevision}
              >
                Confirm Return for Revision
              </Button>
            </div>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
              This will mark both the Master PR in Requisition Queue and this
              Procurement Wave Plan as <strong>REVISION</strong> so the planner
              can adjust wave schedules or quantities and resubmit.
            </p>
            <Textarea
              label="Revision Note / Instructions"
              rows={3}
              value={revisionNoteInput}
              onChange={(e) => onChangeRevisionNote(e.target.value)}
              placeholder="e.g., Please split Wave 1 into 2 smaller waves to reduce initial cash outlay..."
            />
          </div>
        </Modal>
      );
    },
  );
ProcurementRevisionReturnModal.displayName = "ProcurementRevisionReturnModal";
