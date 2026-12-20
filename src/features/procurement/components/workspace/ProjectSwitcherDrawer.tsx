import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { Modal } from "@/shared/ui/Modal";
import { formatIDR } from "@/utils/format";
import { CONFIDENTIAL_PRICE_MASK } from "@/utils/rbacFinancials";
import type { CandidateProject } from "@/features/procurement/components/ProcurementPlanWorkspace";

type SwitcherFilter = "ALL" | "READY" | "PLANNED" | "SETUP";

interface ProjectSwitcherDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  candidates: CandidateProject[];
  savedPlans: any[];
  selectedProjectId: string;
  onSelectProject: (projectId: string) => void;
  onRefresh: () => void;
  isLoading: boolean;
  canViewPrices: boolean;
}

export const ProjectSwitcherDrawer: React.FC<ProjectSwitcherDrawerProps> = ({
  isOpen,
  onClose,
  candidates,
  savedPlans,
  selectedProjectId,
  onSelectProject,
  onRefresh,
  isLoading,
  canViewPrices,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<SwitcherFilter>("ALL");

  const savedPlanByProject = useMemo(() => {
    const map = new Map<string, any>();
    for (const p of savedPlans) {
      if (p.project_id) map.set(p.project_id, p);
    }
    return map;
  }, [savedPlans]);

  const counts = useMemo(() => {
    let ready = 0;
    let planned = 0;
    let setup = 0;
    for (const c of candidates) {
      const hasPlan = Boolean(
        c.existing_plan || savedPlanByProject.has(c.project_id),
      );
      if (hasPlan) planned++;
      if (c.integration_error || c.is_ready_for_submit === false) {
        setup++;
      } else {
        ready++;
      }
    }
    return { all: candidates.length, ready, planned, setup };
  }, [candidates, savedPlanByProject]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return candidates.filter((c) => {
      const hasPlan = Boolean(
        c.existing_plan || savedPlanByProject.has(c.project_id),
      );
      const needsSetup = Boolean(
        c.integration_error || c.is_ready_for_submit === false,
      );
      if (filter === "READY" && needsSetup) return false;
      if (filter === "PLANNED" && !hasPlan) return false;
      if (filter === "SETUP" && !needsSetup) return false;
      if (!q) return true;
      return (
        String(c.project_name || "").toLowerCase().includes(q) ||
        String(c.spk_number || "").toLowerCase().includes(q) ||
        String(c.project_id || "").toLowerCase().includes(q)
      );
    });
  }, [candidates, savedPlanByProject, filter, searchQuery]);

  const getPlainStatus = (c: CandidateProject) => {
    const plan = savedPlanByProject.get(c.project_id) || c.existing_plan;
    const planStatus = String(plan?.status || "").toUpperCase();

    if (c.integration_error) {
      return {
        label: "Needs Review",
        tone: "text-rose-700 dark:text-rose-400",
        icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (planStatus === "REVISION") {
      return {
        label: "Revision Needed",
        tone: "text-amber-700 dark:text-amber-400",
        icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (
      planStatus === "AUTHORIZED" ||
      planStatus === "ORDERED" ||
      plan?.master_pr_status === "AUTHORIZED"
    ) {
      return {
        label: "Authorized",
        tone: "text-emerald-700 dark:text-emerald-400",
        icon: <Lock className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (plan) {
      return {
        label: "PR Drafted",
        tone: "text-amber-700 dark:text-amber-400",
        icon: <Clock className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (c.is_ready_for_submit === false) {
      return {
        label: "Needs Setup",
        tone: "text-amber-700 dark:text-amber-400",
        icon: <Clock className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (c.pending_item_count > 0) {
      return {
        label: "Ready",
        tone: "text-emerald-700 dark:text-emerald-400",
        icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    return {
      label: "Stock Covered",
      tone: "text-stone-500 dark:text-stone-400",
      icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
    };
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="md"
      className="sm:rounded-2xl overflow-hidden border border-stone-200/90 dark:border-stone-800 shadow-2xl"
      contentClassName="p-0 flex flex-col min-h-0 overflow-hidden"
      title={
        <div>
          <div className="text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
            Select a Project
          </div>
          <p className="text-xs font-normal text-stone-500 dark:text-stone-400 mt-0.5">
            Choose a work order to review material dates and budget.
          </p>
        </div>
      }
      headerActions={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          onClick={onRefresh}
          disabled={isLoading}
          title="Refresh project list"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-stone-500 ${isLoading ? "animate-spin" : ""}`}
          />
        </Button>
      }
    >
      {/* Search & Filter */}
      <div className="p-4 border-b border-stone-200 dark:border-stone-800 space-y-3 shrink-0 bg-stone-50/60 dark:bg-stone-900/60">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search project name or SPK..."
            className="no-base-style w-full h-9 pl-9 pr-8 text-xs rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-stone-900 dark:text-stone-100 placeholder-stone-400 focus:outline-none focus:border-stone-400 dark:focus:border-stone-600"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-stone-100 dark:bg-stone-800">
          {(
            [
              { id: "ALL", label: "All", count: counts.all },
              { id: "READY", label: "Ready", count: counts.ready },
              { id: "PLANNED", label: "Planned", count: counts.planned },
              { id: "SETUP", label: "Setup", count: counts.setup },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap truncate cursor-pointer ${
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

      {/* Project List — Dates & Budget Only */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar max-h-[56vh] divide-y divide-stone-200/80 dark:divide-stone-800">
        {filtered.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-xs font-medium text-stone-600 dark:text-stone-400">
              No matching projects found.
            </p>
            {searchQuery && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  setSearchQuery("");
                  setFilter("ALL");
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        ) : (
          filtered.map((c) => {
            const isSelected = c.project_id === selectedProjectId;
            const status = getPlainStatus(c);
            const dateRange = c.wo_start_date
              ? `${String(c.wo_start_date).slice(0, 10)} → ${
                  c.wo_end_date ? String(c.wo_end_date).slice(0, 10) : "Open"
                }`
              : "Dates not set";

            return (
              <button
                key={c.project_id}
                type="button"
                onClick={() => {
                  onSelectProject(c.project_id);
                  onClose();
                }}
                className={`w-full text-left px-5 py-3.5 transition-colors flex flex-col gap-1.5 cursor-pointer ${
                  isSelected
                    ? "bg-stone-100 dark:bg-stone-800/80"
                    : "hover:bg-stone-50 dark:hover:bg-stone-850/50"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-stone-900 dark:text-stone-100 truncate">
                      {c.project_name}
                    </div>
                    {c.spk_number && (
                      <div className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400">
                        {c.spk_number}
                      </div>
                    )}
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${status.tone}`}
                  >
                    {status.icon}
                    {status.label}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400 pt-0.5">
                  <span className="inline-flex items-center gap-1 truncate">
                    <Calendar className="w-3 h-3 shrink-0 text-stone-400" />
                    {dateRange}
                  </span>
                  <span className="font-semibold text-stone-800 dark:text-stone-200 shrink-0">
                    {canViewPrices
                      ? formatIDR(c.total_estimated_budget || 0)
                      : CONFIDENTIAL_PRICE_MASK}
                  </span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </Modal>
  );
};
