import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { formatIDR } from "@/lib/utils";
import type { CandidateProject } from "../ProcurementPlanWorkspace";

type QueueFilterMode = "ALL" | "READY" | "BLOCKED" | "PLANNED";

interface ProjectQueueSidebarProps {
  candidates: CandidateProject[];
  savedPlans: any[];
  selectedProjectId: string;
  onSelectProject: (projectId: string) => void;
  onRefresh: () => void;
  isLoading: boolean;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  canViewPrices: boolean;
}

export const ProjectQueueSidebar: React.FC<ProjectQueueSidebarProps> = ({
  candidates,
  savedPlans,
  selectedProjectId,
  onSelectProject,
  onRefresh,
  isLoading,
  isCollapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  canViewPrices,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<QueueFilterMode>("ALL");

  const savedPlanByProject = useMemo(() => {
    const map = new Map<string, any>();
    for (const p of savedPlans) {
      if (p.project_id) {
        map.set(p.project_id, p);
      }
    }
    return map;
  }, [savedPlans]);

  const counts = useMemo(() => {
    let ready = 0;
    let blocked = 0;
    let planned = 0;
    for (const c of candidates) {
      const hasPlan = Boolean(c.existing_plan || savedPlanByProject.has(c.project_id));
      if (hasPlan) planned++;
      if (c.integration_error || c.is_ready_for_submit === false) {
        blocked++;
      } else {
        ready++;
      }
    }
    return {
      all: candidates.length,
      ready,
      blocked,
      planned,
    };
  }, [candidates, savedPlanByProject]);

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return candidates.filter((c) => {
      const hasPlan = Boolean(c.existing_plan || savedPlanByProject.has(c.project_id));
      const isBlocked = Boolean(c.integration_error || c.is_ready_for_submit === false);

      if (filterMode === "READY" && isBlocked) return false;
      if (filterMode === "BLOCKED" && !isBlocked) return false;
      if (filterMode === "PLANNED" && !hasPlan) return false;

      if (!q) return true;
      return (
        String(c.project_name || "").toLowerCase().includes(q) ||
        String(c.spk_number || "").toLowerCase().includes(q) ||
        String(c.project_id || "").toLowerCase().includes(q)
      );
    });
  }, [candidates, savedPlanByProject, filterMode, searchQuery]);

  const renderStatusLine = (c: CandidateProject) => {
    const plan = savedPlanByProject.get(c.project_id) || c.existing_plan;
    const planStatus = String(plan?.status || "").toUpperCase();

    if (c.integration_error) {
      return (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold text-rose-700 dark:text-rose-400">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          ERROR
        </span>
      );
    }
    if (planStatus === "REVISION") {
      return (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold text-amber-700 dark:text-amber-400">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          REVISION
        </span>
      );
    }
    if (
      planStatus === "AUTHORIZED" ||
      planStatus === "ORDERED" ||
      plan?.master_pr_status === "AUTHORIZED"
    ) {
      return (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold text-emerald-700 dark:text-emerald-400">
          <Lock className="w-3 h-3 shrink-0" />
          AUTHORIZED
        </span>
      );
    }
    if (plan) {
      return (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold text-stone-800 dark:text-stone-200">
          <Clock className="w-3 h-3 shrink-0 text-amber-600 dark:text-amber-400" />
          PLANNED
        </span>
      );
    }
    if (c.is_ready_for_submit === false) {
      return (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold text-amber-700 dark:text-amber-400">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          GATE {c.bom_to_bop_allocation_pct ?? 0}%
        </span>
      );
    }
    if (c.pending_item_count > 0) {
      return (
        <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          READY
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-stone-500 dark:text-stone-400">
        <CheckCircle2 className="w-3 h-3 shrink-0" />
        COVERED
      </span>
    );
  };

  const sidebarBody = (
    <div className="flex flex-col h-full bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden">
      {/* Sidebar Header */}
      <div className="px-3.5 py-2.5 border-b border-stone-200 dark:border-stone-800 bg-stone-50/80 dark:bg-stone-900 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-xs font-bold text-stone-900 dark:text-stone-100 truncate">
            Project Queue
          </h2>
          <p className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400">
            {counts.ready} ready · {counts.blocked} gated · {counts.planned} planned
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            title="Refresh active project queue"
            className="p-1.5 rounded-md text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 hover:bg-stone-200/70 dark:hover:bg-stone-800 transition-colors cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={mobileOpen ? onCloseMobile : onToggleCollapse}
            title={mobileOpen ? "Close queue" : "Collapse project queue"}
            className="p-1.5 rounded-md text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 hover:bg-stone-200/70 dark:hover:bg-stone-800 transition-colors cursor-pointer"
          >
            {mobileOpen ? (
              <X className="w-3.5 h-3.5" />
            ) : (
              <PanelLeftClose className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Search + Segmented Status Filter */}
      <div className="p-2.5 border-b border-stone-200 dark:border-stone-800 space-y-2 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter SPK or project..."
            className="no-base-style w-full h-8 pl-8 pr-7 text-xs rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100 placeholder-stone-400 focus:outline-none focus:border-stone-400 dark:focus:border-stone-600"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
              title="Clear search"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-4 gap-0.5 p-0.5 rounded-lg bg-stone-100 dark:bg-stone-800">
          {(
            [
              { id: "ALL", label: "All", count: counts.all },
              { id: "READY", label: "Ready", count: counts.ready },
              { id: "BLOCKED", label: "Gate", count: counts.blocked },
              { id: "PLANNED", label: "Plan", count: counts.planned },
            ] as const
          ).map((tab) => {
            const active = filterMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`px-1.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap truncate cursor-pointer ${
                  active
                    ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-2xs"
                    : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>
      </div>

      {/* Queue List */}
      <div className="flex-1 overflow-y-auto divide-y divide-stone-200/80 dark:divide-stone-800 min-h-[260px] lg:max-h-[calc(100vh-240px)]">
        {isLoading && candidates.length === 0 ? (
          <div className="p-3 space-y-3">
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="h-16 rounded-lg bg-stone-100 dark:bg-stone-800/70 animate-pulse"
              />
            ))}
          </div>
        ) : filteredCandidates.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <div className="text-xs font-semibold text-stone-700 dark:text-stone-300">
              No matching manufacturing projects
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              Adjust your search filter or refresh active work orders.
            </p>
            {(searchQuery || filterMode !== "ALL") && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  setSearchQuery("");
                  setFilterMode("ALL");
                }}
              >
                Reset Filter
              </Button>
            )}
          </div>
        ) : (
          filteredCandidates.map((cand) => {
            const isSelected = cand.project_id === selectedProjectId;
            const contendedCount = Number(
              cand.mrp_summary?.contended_stock_items_count || 0,
            );
            const netShortage = Number(
              cand.mrp_summary?.net_shortage_qty ?? cand.total_lot_qty ?? 0,
            );
            const taktUtil = cand.takt_summary?.takt_utilization_pct;

            return (
              <button
                key={cand.project_id}
                type="button"
                onClick={() => {
                  onSelectProject(cand.project_id);
                  if (mobileOpen) onCloseMobile();
                }}
                className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-stone-500 ${
                  isSelected
                    ? "bg-stone-900 text-stone-50 dark:bg-stone-100 dark:text-stone-950"
                    : "hover:bg-stone-50 dark:hover:bg-stone-850/70 text-stone-900 dark:text-stone-100"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span
                    className={`font-mono text-[11px] font-bold truncate tabular-nums ${
                      isSelected
                        ? "text-stone-300 dark:text-stone-600"
                        : "text-stone-500 dark:text-stone-400"
                    }`}
                  >
                    {cand.spk_number || cand.project_id}
                  </span>
                  <span
                    className={
                      isSelected
                        ? "bg-white/95 dark:bg-stone-900/95 px-1.5 py-0.5 rounded"
                        : ""
                    }
                  >
                    {renderStatusLine(cand)}
                  </span>
                </div>

                <div className="text-xs font-semibold truncate leading-snug">
                  {cand.project_name}
                </div>

                <div
                  className={`mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[10.5px] tabular-nums ${
                    isSelected
                      ? "text-stone-300 dark:text-stone-700"
                      : "text-stone-500 dark:text-stone-400"
                  }`}
                >
                  <span>{cand.wo_start_date?.slice(0, 10) || "Unscheduled"}</span>
                  <span aria-hidden="true">·</span>
                  <span>{cand.pending_item_count} SKUs</span>
                  <span aria-hidden="true">·</span>
                  <span>Net {netShortage.toLocaleString("en-US")} u</span>
                  {contendedCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          isSelected
                            ? "text-amber-300 dark:text-amber-700 font-bold"
                            : "text-amber-700 dark:text-amber-400 font-bold"
                        }
                      >
                        {contendedCount} Contended
                      </span>
                    </>
                  )}
                  {typeof taktUtil === "number" && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Takt {taktUtil}%</span>
                    </>
                  )}
                </div>

                {canViewPrices && cand.total_estimated_budget > 0 && (
                  <div
                    className={`mt-0.5 font-mono text-[10.5px] tabular-nums ${
                      isSelected
                        ? "text-stone-300 dark:text-stone-600"
                        : "text-stone-500 dark:text-stone-400"
                    }`}
                  >
                    Est. {formatIDR(cand.total_estimated_budget)}
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Collapsible Queue Rail */}
      <aside className="hidden lg:block shrink-0">
        {isCollapsed ? (
          <div className="w-11 h-full min-h-[420px] bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl flex flex-col items-center py-3 gap-3">
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Expand Project Queue Sidebar"
              className="p-1.5 rounded-lg text-stone-600 hover:text-stone-950 dark:text-stone-300 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
            <div
              className="font-mono text-[10px] font-bold text-stone-500 dark:text-stone-400 tracking-wider select-none"
              style={{ writingMode: "vertical-rl" }}
            >
              QUEUE ({candidates.length})
            </div>
          </div>
        ) : (
          <div className="w-[272px] sticky top-4">{sidebarBody}</div>
        )}
      </aside>

      {/* Mobile Slide-Over Queue Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-stone-950/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 w-[300px] max-w-[85vw] h-full p-2">
            {sidebarBody}
          </div>
        </div>
      )}
    </>
  );
};
