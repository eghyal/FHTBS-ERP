import React, { memo, useMemo, useState } from "react";
import {
  Archive,
  CheckSquare,
  Square,
  FileText,
  Share2,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { Loader } from "@/shared/components/Loader";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/shared/ui/Table";
import { cn } from "@/utils/format";

interface PendingPrQueuePanelProps {
  isLoading: boolean;
  pendingPrs: any[];
  selectablePrs: any[];
  selectedPrItems: Set<string>;
  onToggleSelectAll: () => void;
  onToggleSelection: (prItemId: string) => void;
  onSelectBatch?: (prItemIds: string[]) => void;
  onArchiveFinishedPrs: () => void;
  onRefresh: () => void;
  onSharePr: (pr: any) => void;
  onViewPrDetails: (prId: string) => void;
  onArchivePr: (prId: string) => void;
}

type QueueViewFilter = "ALL" | "EXPEDITE" | "BY_DATE";

export const PendingPrQueuePanel = memo(function PendingPrQueuePanel({
  isLoading,
  pendingPrs,
  selectablePrs,
  selectedPrItems,
  onToggleSelectAll,
  onToggleSelection,
  onSelectBatch,
  onArchiveFinishedPrs,
  onRefresh,
  onSharePr,
  onViewPrDetails,
  onArchivePr,
}: PendingPrQueuePanelProps) {
  const [queueFilter, setQueueFilter] = useState<QueueViewFilter>("ALL");

  const expediteCount = useMemo(
    () =>
      pendingPrs.filter(
        (pr) =>
          Boolean(pr.is_expedite_required) || Number(pr.delay_gap_days || 0) > 0,
      ).length,
    [pendingPrs],
  );

  const visiblePrs = useMemo(() => {
    if (queueFilter === "EXPEDITE") {
      return pendingPrs.filter(
        (pr) =>
          Boolean(pr.is_expedite_required) || Number(pr.delay_gap_days || 0) > 0,
      );
    }
    return pendingPrs;
  }, [pendingPrs, queueFilter]);

  const groupedBatches = useMemo(() => {
    if (queueFilter !== "BY_DATE") return null;

    const groups = new Map<
      string,
      { key: string; label: string; sublabel: string; items: any[] }
    >();

    for (const pr of visiblePrs) {
      const dt =
        pr.feasible_delivery_date || pr.expected_delivery_date || "UNSCHEDULED";
      const g: { key: string; label: string; sublabel: string; items: any[] } =
        groups.get(dt) || {
          key: dt,
          label: dt === "UNSCHEDULED" ? "Unscheduled Delivery" : `ETA ${dt}`,
          sublabel: "Clamped feasible working-day delivery window",
          items: [],
        };
      g.items.push(pr);
      groups.set(dt, g);
    }
    return Array.from(groups.values());
  }, [visiblePrs, queueFilter]);

  const renderPrRow = (pr: any) => {
    const isSelected = selectedPrItems.has(pr.pr_item_id);
    const isCancelled = pr.status === "CANCELLED";
    const isGeneralRequest = Boolean(
      pr.general_request_code ||
        (pr.project_id === "GENERAL" && pr.pr_number?.startsWith("PR-GEN")),
    );
    const originLabel = isGeneralRequest
      ? `General Req: ${pr.general_request_department || "Internal"}`
      : pr.plan_code
        ? `MRP Plan ${pr.plan_code}`
        : pr.category === "PRODUCTION_BOM_SHORTAGE"
          ? "BOM Shortage"
          : pr.category === "FLOOR_REQUEST"
            ? "Shop Floor Req"
            : pr.category || "Standard PR";

    const dueDisplay = pr.feasible_delivery_date || pr.expected_delivery_date;
    const delayDays = Number(pr.delay_gap_days || 0);
    const isExpedite = Boolean(pr.is_expedite_required) || delayDays > 0;

    let consolidatedInfo = "";
    if (pr.consolidated_sources_json) {
      try {
        const sources = JSON.parse(pr.consolidated_sources_json);
        if (Array.isArray(sources) && sources.length > 1) {
          consolidatedInfo = `Consolidated ${sources.length} waves (${sources
            .map((s: any) => `W${s.wave_number}: ${s.qty}`)
            .join(", ")})`;
        }
      } catch (_e) {}
    }

    return (
      <TableRow
        key={pr.pr_item_id}
        className={cn(
          isSelected && "bg-amber-50/40 dark:bg-amber-950/20",
          isCancelled ? "opacity-60 cursor-not-allowed" : "cursor-pointer",
        )}
        onClick={() => !isCancelled && onToggleSelection(pr.pr_item_id)}
      >
        <TableCell className="text-center">
          <div
            className={cn(
              "inline-flex",
              isSelected
                ? "text-stone-900 dark:text-stone-100"
                : "text-stone-400",
              isCancelled && "opacity-50",
            )}
          >
            {isSelected ? (
              <CheckSquare className="w-4 h-4" />
            ) : (
              <Square className="w-4 h-4" />
            )}
          </div>
        </TableCell>
        <TableCell>
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <div
                className={cn(
                  "text-xs font-mono font-bold tabular-nums flex items-center gap-2 flex-wrap",
                  isCancelled
                    ? "line-through text-stone-400"
                    : "text-stone-900 dark:text-stone-100",
                )}
              >
                <span>{pr.pr_number}</span>
                {isGeneralRequest && (
                  <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                    · Dept {pr.general_request_department || "Internal"}
                  </span>
                )}
                {(pr.urgency === "URGENT" || pr.urgency === "CRITICAL") && (
                  <span
                    className={cn(
                      "text-[11px] font-bold uppercase tracking-wider",
                      pr.urgency === "CRITICAL"
                        ? "text-rose-700 dark:text-rose-400"
                        : "text-amber-700 dark:text-amber-400",
                    )}
                  >
                    · {pr.urgency}
                  </span>
                )}
                {isExpedite && (
                  <span className="text-[11px] font-bold text-rose-700 dark:text-rose-400">
                    · {delayDays > 0 ? `+${delayDays}wd Expedite` : "Expedite"}
                  </span>
                )}
                {isCancelled && (
                  <span className="text-[11px] font-bold text-stone-500 uppercase">
                    · Cancelled
                  </span>
                )}
              </div>

              {/* Zero-Pill Metadata Line */}
              <div className="text-[11px] text-stone-500 dark:text-stone-400 font-mono tabular-nums">
                <span className="font-semibold text-stone-700 dark:text-stone-200">
                  {pr.project_name || pr.project_id}
                </span>
                <span> · </span>
                <span
                  className={cn(
                    "font-semibold",
                    isGeneralRequest || pr.plan_code
                      ? "text-stone-800 dark:text-stone-200"
                      : pr.category === "PRODUCTION_BOM_SHORTAGE" ||
                          pr.category === "FLOOR_REQUEST"
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-stone-600 dark:text-stone-400",
                  )}
                >
                  {originLabel}
                </span>
                {dueDisplay && (
                  <>
                    <span> · </span>
                    <span
                      className={cn(
                        "font-semibold",
                        isExpedite
                          ? "text-rose-700 dark:text-rose-400"
                          : "text-emerald-700 dark:text-emerald-400",
                      )}
                    >
                      ETA {dueDisplay}
                    </span>
                  </>
                )}
                {(!pr.unit_price || Number(pr.unit_price) <= 0) && (
                  <>
                    <span> · </span>
                    <span className="font-semibold text-amber-700 dark:text-amber-400">
                      Menunggu Penawaran
                    </span>
                  </>
                )}
              </div>

              {consolidatedInfo && (
                <div className="text-[11px] font-mono text-stone-600 dark:text-stone-400">
                  {consolidatedInfo}
                </div>
              )}

              {pr.general_request_title && (
                <div className="text-[11px] text-stone-600 dark:text-stone-400 line-clamp-1">
                  <span className="font-bold text-stone-700 dark:text-stone-200">
                    {pr.general_request_code}:
                  </span>{" "}
                  {pr.general_request_title}
                  {pr.requested_by ? ` (Oleh: ${pr.requested_by})` : ""}
                </div>
              )}

              {pr.drawing_reference && (
                <a
                  href={pr.drawing_reference}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-700 dark:text-stone-300 hover:text-stone-900 underline"
                >
                  <FileText className="w-3 h-3 shrink-0" />
                  <span>Drawing Reference</span>
                </a>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <Button
                size="xs"
                variant="secondary"
                onClick={(e) => {
                  e.stopPropagation();
                  onSharePr(pr);
                }}
                title="Share to Forum"
              >
                <Share2 className="w-3.5 h-3.5" />
              </Button>
              <Button
                size="xs"
                action="view"
                onClick={(e) => {
                  e.stopPropagation();
                  onViewPrDetails(pr.pr_id);
                }}
              />
              {(pr.status === "ORDERED" ||
                pr.status === "RECEIVED" ||
                pr.status === "CANCELLED") && (
                <Button
                  size="icon-sm"
                  variant="amber_soft"
                  lockKey={`archive-pr-${pr.pr_id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onArchivePr(pr.pr_id);
                  }}
                  title="Archive Purchase Request"
                >
                  <Archive className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>
          </div>
        </TableCell>
        <TableCell className="min-w-[180px]">
          <div className="text-xs font-mono font-bold text-stone-900 dark:text-stone-100 tabular-nums">
            {pr.item_code}
          </div>
          <div className="text-xs text-stone-700 dark:text-stone-300 font-medium mt-0.5">
            {pr.item_name}
          </div>
          {(pr.dimension || pr.spec || pr.lot_split_label) && (
            <div className="text-[11px] text-stone-500 dark:text-stone-400 font-mono mt-0.5">
              {[pr.lot_split_label, pr.dimension, pr.spec]
                .filter(Boolean)
                .join(" · ")}
            </div>
          )}
        </TableCell>
        <TableCell className="text-right font-mono tabular-nums">
          <div className="text-xs font-bold text-stone-900 dark:text-stone-100">
            {pr.qty}
          </div>
          <div className="text-[11px] text-stone-500 dark:text-stone-400 uppercase">
            {pr.uom}
          </div>
        </TableCell>
      </TableRow>
    );
  };

  return (
    <div className="w-full lg:w-[calc(50%-1rem)] shrink-0 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold text-stone-900 dark:text-stone-100 uppercase tracking-wider">
            Pending Purchase Requests ({pendingPrs.length})
          </h3>
          <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
            Includes authorized Master PR waves, BOM shortages &amp; shop floor requests.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="amber_soft"
            size="xs"
            lockKey="archive-finished-prs"
            onClick={onArchiveFinishedPrs}
            leftIcon={<Archive className="w-3.5 h-3.5" />}
            title="Archive Finished Requests"
          >
            <span className="hidden sm:inline">Archive Finished</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            lockKey="refresh-procurement-prs"
            onClick={onRefresh}
            className="h-8 px-2.5 border border-stone-200/80 dark:border-stone-800 text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 rounded-lg"
            title="Refresh Data"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* Interactive Filter & Grouping Bar */}
      {pendingPrs.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 p-1 bg-stone-100 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-lg">
          <button
            type="button"
            onClick={() => setQueueFilter("ALL")}
            className={cn(
              "px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0",
              queueFilter === "ALL"
                ? "bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 shadow-xs"
                : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100",
            )}
          >
            All ({pendingPrs.length})
          </button>
          <button
            type="button"
            onClick={() => setQueueFilter("EXPEDITE")}
            className={cn(
              "px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0",
              queueFilter === "EXPEDITE"
                ? "bg-white dark:bg-stone-800 text-rose-700 dark:text-rose-400 shadow-xs"
                : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100",
            )}
          >
            Expedite Risk ({expediteCount})
          </button>
          <button
            type="button"
            onClick={() => setQueueFilter("BY_DATE")}
            className={cn(
              "px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0",
              queueFilter === "BY_DATE"
                ? "bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 shadow-xs"
                : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100",
            )}
          >
            By Delivery ETA
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
          <Loader text="Loading purchase requests..." className="py-12" />
        </div>
      ) : visiblePrs.length === 0 ? (
        <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-12 text-center">
          <div className="w-11 h-11 bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-stone-400 rounded-xl flex items-center justify-center mx-auto mb-3">
            <CheckSquare className="w-5 h-5 text-stone-400" />
          </div>
          <div className="text-xs font-bold text-stone-900 dark:text-stone-100 uppercase tracking-wider">
            {queueFilter === "EXPEDITE" ? "No Expedite Alerts" : "All Caught Up"}
          </div>
          <div className="text-[11px] text-stone-500 dark:text-stone-400 mt-1">
            {queueFilter === "EXPEDITE"
              ? "No pending lines currently carry delivery expedite delays."
              : "No pending purchase requests in the queue."}
          </div>
        </div>
      ) : groupedBatches ? (
        <div className="space-y-3">
          {groupedBatches.map((grp) => {
            const selectableIds = grp.items
              .filter((p) => p.status !== "CANCELLED")
              .map((p) => p.pr_item_id);
            return (
              <div
                key={grp.key}
                className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden"
              >
                <div className="px-4 py-2.5 bg-stone-50 dark:bg-stone-850 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-stone-900 dark:text-stone-100">
                      {grp.label}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400">
                      {grp.items.length} line(s) · {grp.sublabel}
                    </div>
                  </div>
                  {onSelectBatch && selectableIds.length > 0 && (
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => onSelectBatch(selectableIds)}
                    >
                      Select Group ({selectableIds.length})
                    </Button>
                  )}
                </div>
                <Table unbordered>
                  <TableBody>{grp.items.map(renderPrRow)}</TableBody>
                </Table>
              </div>
            );
          })}
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow hoverable={false}>
              <TableHead className="w-10 text-center">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  onClick={onToggleSelectAll}
                  className="h-7 w-7 text-stone-500 hover:text-stone-900"
                  title="Toggle select all"
                >
                  {selectablePrs.length > 0 &&
                  selectedPrItems.size === selectablePrs.length ? (
                    <CheckSquare className="w-4 h-4 text-stone-900 dark:text-stone-100" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </Button>
              </TableHead>
              <TableHead>PR Document &amp; Source</TableHead>
              <TableHead>Material Specification</TableHead>
              <TableHead className="text-right">Deficit / Qty</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>{visiblePrs.map(renderPrRow)}</TableBody>
        </Table>
      )}
    </div>
  );
});
