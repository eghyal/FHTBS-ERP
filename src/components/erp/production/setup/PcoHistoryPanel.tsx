import React, { useState } from "react";
import {
  History,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  Lock,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  Boxes,
  Truck,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import { cn } from "@/utils/format";
import type { PcoDiffItem } from "./PlanningChangeOrderModal";

export interface PcoHistoryRecord {
  id: string;
  pco_number: string;
  project_id: string;
  revision_number: number;
  category: string;
  reason: string;
  requested_by?: string | null;
  authorized_by: string;
  authorized_at: string;
  changes_diff: PcoDiffItem[];
  impact_summary?: {
    protected_wots_count?: number;
    replaced_unstarted_wots_count?: number;
    regenerated_wots_count?: number;
    protected_qty?: number;
    remaining_qty?: number;
    procurement_synced_waves?: number;
    procurement_drift_alert?: {
      has_drift?: boolean;
      plan_code?: string | null;
      locked_waves_count?: number;
      message?: string;
    } | null;
  };
}

interface PcoHistoryPanelProps {
  masterStatus: "DRAFT" | "PENDING" | "REVISION" | "AUTHORIZED";
  masterRevision: number;
  masterAuthorizedBy?: string | null;
  masterAuthorizedAt?: string | null;
  lastPcoNumber?: string | null;
  history: PcoHistoryRecord[];
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  SCHEDULE_SHIFT: "Schedule Shift",
  LOT_SIZE_ADJUSTMENT: "Lot Size Adjustment",
  CAPACITY_MACHINE_CHANGE: "Capacity / Machine",
  CUSTOMER_MANDATE: "Customer Mandate",
  OTHER: "Operational Change",
};

function formatTimestamp(ts?: string | null): string {
  if (!ts) return "-";
  try {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts);
    return d.toLocaleString("en-US", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(ts);
  }
}

export const PcoHistoryPanel: React.FC<PcoHistoryPanelProps> = ({
  masterStatus,
  masterRevision,
  masterAuthorizedBy,
  masterAuthorizedAt,
  lastPcoNumber,
  history,
  isLoading,
  error,
  onRetry,
}) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 dark:border-stone-800 pb-4">
        <div>
          <h2 className="text-base font-bold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <History className="w-4 h-4 text-stone-700 dark:text-stone-300" />
            <span>Planning Change Order (PCO) Audit Trail</span>
          </h2>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 font-mono">
            Status: <strong className="text-stone-800 dark:text-stone-200">{masterStatus}</strong>
            {" · "}
            Active Revision: <strong className="text-stone-800 dark:text-stone-200">Rev {masterRevision}</strong>
            {masterAuthorizedBy ? ` · Baseline Authorized by ${masterAuthorizedBy}` : ""}
            {masterAuthorizedAt ? ` (${formatTimestamp(masterAuthorizedAt)})` : ""}
            {lastPcoNumber ? ` · Latest: ${lastPcoNumber}` : ""}
          </p>
        </div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={onRetry}
          disabled={isLoading}
          leftIcon={<RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />}
        >
          Refresh History
        </Button>
      </div>

      {/* Loading State */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="h-20 rounded-xl bg-stone-100 dark:bg-stone-800 animate-pulse border border-stone-200 dark:border-stone-700"
            />
          ))}
        </div>
      ) : error ? (
        <div className="p-5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">Failed to load PCO history</div>
              <div className="mt-0.5">{error}</div>
            </div>
          </div>
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : history.length === 0 ? (
        <div className="p-8 rounded-xl border border-dashed border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-center space-y-2">
          <div className="w-10 h-10 rounded-xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 flex items-center justify-center mx-auto text-stone-500">
            {masterStatus === "AUTHORIZED" ? (
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
            ) : (
              <Lock className="w-5 h-5 text-stone-400" />
            )}
          </div>
          <div className="text-xs font-bold text-stone-800 dark:text-stone-200">
            {masterStatus === "AUTHORIZED"
              ? `Master Plan Stable at Rev ${Math.max(1, masterRevision)} (Baseline)`
              : "No Planning Change Order (PCO) History"}
          </div>
          <p className="text-xs text-stone-500 dark:text-stone-400 max-w-md mx-auto">
            {masterStatus === "AUTHORIZED"
              ? "No post-authorization revisions yet. Controlled schedule, lot size, or capacity changes will appear here."
              : "PCO history starts once Setup & Master is authorized (Rev 1) and revised by a supervisor."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {history.map((rec, idx) => {
            const isExpanded = expandedIds[rec.id] ?? idx === 0;
            const diffs = Array.isArray(rec.changes_diff) ? rec.changes_diff : [];
            const impact = rec.impact_summary || {};
            const hasDrift = Boolean(impact.procurement_drift_alert?.has_drift);

            return (
              <div
                key={rec.id}
                className="rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden bg-white dark:bg-stone-950"
              >
                <button
                  type="button"
                  onClick={() => toggleExpand(rec.id)}
                  className="w-full px-4 py-3.5 text-left flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-stone-50/80 dark:hover:bg-stone-900/60 transition-colors cursor-pointer"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      <span className="font-mono font-bold text-stone-900 dark:text-stone-100">
                        {rec.pco_number}
                      </span>
                      <span className="text-stone-300 dark:text-stone-700">·</span>
                      <span className="font-mono font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                        Rev {rec.revision_number}
                      </span>
                      <span className="text-stone-300 dark:text-stone-700">·</span>
                      <span className="font-semibold text-stone-700 dark:text-stone-300">
                        {CATEGORY_LABELS[rec.category] || rec.category}
                      </span>
                      <span className="text-stone-300 dark:text-stone-700">·</span>
                      <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                        {diffs.length} parameter{diffs.length === 1 ? "" : "s"} changed
                      </span>
                    </div>
                    <p className="text-xs text-stone-700 dark:text-stone-300 line-clamp-2">
                      {rec.reason}
                    </p>
                  </div>

                  <div className="flex items-center justify-between lg:justify-end gap-4 shrink-0">
                    <div className="text-left lg:text-right text-[11px] text-stone-500 dark:text-stone-400 font-mono">
                      <div className="font-semibold text-stone-800 dark:text-stone-200">
                        Authorized by {rec.authorized_by}
                      </div>
                      <div>{formatTimestamp(rec.authorized_at)}</div>
                    </div>
                    <span className="text-stone-400">
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </span>
                  </div>
                </button>

                {isExpanded && (
                  <div className="border-t border-stone-200 dark:border-stone-800 p-4 bg-stone-50/50 dark:bg-stone-900/40 space-y-3">
                    {/* Diff Table */}
                    <div className="border border-stone-200 dark:border-stone-800 rounded-lg overflow-hidden bg-white dark:bg-stone-950">
                      <Table unbordered compact>
                        <TableHeader>
                          <TableRow hoverable={false}>
                            <TableHead>Changed Field</TableHead>
                            <TableHead>Before</TableHead>
                            <TableHead className="w-6 text-center">&nbsp;</TableHead>
                            <TableHead>After</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {diffs.map((d, dIdx) => (
                            <TableRow key={`${rec.id}-diff-${dIdx}`}>
                              <TableCell className="font-semibold text-stone-800 dark:text-stone-200">
                                {d.label}
                              </TableCell>
                              <TableCell className="font-mono tabular-nums text-stone-500 dark:text-stone-400 line-through">
                                {d.before}
                              </TableCell>
                              <TableCell className="px-1 text-center text-stone-400">
                                <ArrowRight className="w-3 h-3 inline" />
                              </TableCell>
                              <TableCell className="font-mono tabular-nums font-bold text-emerald-800 dark:text-emerald-300">
                                {d.after}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>

                    {/* Downstream Impact Summary */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-mono text-stone-600 dark:text-stone-400">
                      <span className="inline-flex items-center gap-1.5">
                        <Boxes className="w-3.5 h-3.5 text-stone-500" />
                        WOT Protected: <strong className="text-stone-900 dark:text-stone-100">{impact.protected_wots_count ?? 0}</strong>
                        {" · "}
                        Recalculated: <strong className="text-stone-900 dark:text-stone-100">{impact.regenerated_wots_count ?? 0}</strong>
                      </span>
                      {Number(impact.procurement_synced_waves || 0) > 0 && (
                        <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                          <Truck className="w-3.5 h-3.5" />
                          {impact.procurement_synced_waves} PLANNED wave(s) auto-synced
                        </span>
                      )}
                    </div>

                    {hasDrift && impact.procurement_drift_alert?.message && (
                      <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>{impact.procurement_drift_alert.message}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
