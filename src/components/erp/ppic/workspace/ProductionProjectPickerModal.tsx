import React, { useMemo, useState } from "react";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import type { ActiveProjectItem } from "@/pages/erp/ppic/PpicPlanningHubPage";

type PickerFilter = "ALL" | "NEEDS_SETUP" | "COMMITTED" | "AWAITING_BOP";

interface ProductionProjectPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: ActiveProjectItem[];
  selectedProjectId: string;
  onSelectProject: (projectId: string) => void;
  onRefresh: () => void;
  isLoading: boolean;
}

export const ProductionProjectPickerModal: React.FC<
  ProductionProjectPickerModalProps
> = ({
  isOpen,
  onClose,
  projects,
  selectedProjectId,
  onSelectProject,
  onRefresh,
  isLoading,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<PickerFilter>("ALL");

  const activeOrders = useMemo(
    () =>
      projects.filter(
        (p) => p.status !== "COMPLETED" && p.status !== "FINISHED",
      ),
    [projects],
  );

  const counts = useMemo(() => {
    let needsSetup = 0;
    let committed = 0;
    let awaitingBop = 0;
    for (const p of activeOrders) {
      if (p.bop_status !== "AUTHORIZED") {
        awaitingBop++;
      } else if (p.is_master_set) {
        committed++;
      } else {
        needsSetup++;
      }
    }
    return {
      all: activeOrders.length,
      needsSetup,
      committed,
      awaitingBop,
    };
  }, [activeOrders]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeOrders.filter((p) => {
      if (filter === "AWAITING_BOP" && p.bop_status === "AUTHORIZED") {
        return false;
      }
      if (
        filter === "NEEDS_SETUP" &&
        (p.bop_status !== "AUTHORIZED" || p.is_master_set)
      ) {
        return false;
      }
      if (
        filter === "COMMITTED" &&
        (p.bop_status !== "AUTHORIZED" || !p.is_master_set)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        String(p.name || "").toLowerCase().includes(q) ||
        String(p.spk_number || "").toLowerCase().includes(q) ||
        String(p.customer_name || "").toLowerCase().includes(q) ||
        String(p.id || "").toLowerCase().includes(q)
      );
    });
  }, [activeOrders, filter, searchQuery]);

  const getPlainStatus = (p: ActiveProjectItem) => {
    if (p.bop_status !== "AUTHORIZED") {
      return {
        label: "Awaiting BOP",
        tone: "text-amber-700 dark:text-amber-400",
        icon: <Clock className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (p.is_master_set) {
      return {
        label: "Committed",
        tone: "text-emerald-700 dark:text-emerald-400",
        icon: <Lock className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    return {
      label: "Needs Setup",
      tone: "text-stone-700 dark:text-stone-300",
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
            Select Manufacturing Order
          </div>
          <p className="text-xs font-normal text-stone-500 dark:text-stone-400 mt-0.5">
            Choose a project to review production schedule, WOT batches, and BOP stages.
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
          title="Refresh manufacturing orders"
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
            placeholder="Search WO, project name, or customer..."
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
              { id: "NEEDS_SETUP", label: "Setup", count: counts.needsSetup },
              { id: "COMMITTED", label: "Floor", count: counts.committed },
              { id: "AWAITING_BOP", label: "BOP", count: counts.awaitingBop },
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

      {/* Project List — Dates, Target & WOT Lots Only */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar max-h-[56vh] divide-y divide-stone-200/80 dark:divide-stone-800">
        {filtered.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-xs font-medium text-stone-600 dark:text-stone-400">
              No matching manufacturing orders found.
            </p>
            {(searchQuery || filter !== "ALL") && (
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
          filtered.map((p) => {
            const isSelected = p.id === selectedProjectId;
            const status = getPlainStatus(p);
            const hasValidDue = p.due_date && p.due_date !== "2099-12-31";
            const dateLabel = hasValidDue
              ? `${p.start_date ? `${String(p.start_date).slice(0, 10)} → ` : "Due "}${String(p.due_date).slice(0, 10)}`
              : "Schedule not set";

            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onSelectProject(p.id);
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
                      {p.name}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400 truncate">
                      {p.spk_number || p.id}
                      {p.customer_name ? ` · ${p.customer_name}` : ""}
                    </div>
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
                    {dateLabel}
                  </span>
                  <span className="font-semibold text-stone-800 dark:text-stone-200 shrink-0">
                    {Number(p.qty || 0).toLocaleString()} {p.uom || "PCS"} ·{" "}
                    {p.is_master_set ? `${p.wot_count || 1} WOT` : "No WOT"}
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
