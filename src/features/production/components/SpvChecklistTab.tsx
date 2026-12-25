import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  CheckCircle2,
  AlertOctagon,
  Clock,
  Plus,
  RefreshCw,
  Search,
  Check,
  Trash2,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Select } from "@/shared/ui/Select";
import { StatCard } from "@/shared/ui/StatCard";
import { Modal } from "@/shared/ui/Modal";
import { Textarea } from "@/shared/ui/Textarea";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { cn } from "@/utils/format";
import { CreateChecklistModal } from "./CreateChecklistModal";

interface SpvChecklistTabProps {
  user: any;
  defaultProjectId?: string;
  defaultStationId?: string;
}

export const SpvChecklistTab: React.FC<SpvChecklistTabProps> = ({
  user,
  defaultProjectId,
  defaultStationId,
}) => {
  const { showToast } = useToast();

  const [checklists, setChecklists] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>({
    total: 0,
    done: 0,
    missed: 0,
    open: 0,
    escalated: 0,
    compliance_pct: 100,
  });
  const [isLoading, setIsLoading] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [priorityFilter, setPriorityFilter] = useState<string>("ALL");
  const [shiftFilter, setShiftFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Modals
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [completingChecklist, setCompletingChecklist] = useState<any | null>(null);
  const [completionNotes, setCompletionNotes] = useState("");
  const [isSubmittingComplete, setIsSubmittingComplete] = useState(false);

  const fetchChecklists = useCallback(async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      if (defaultProjectId) params.append("project_id", defaultProjectId);
      if (defaultStationId) params.append("station_id", defaultStationId);
      if (statusFilter !== "ALL") params.append("status", statusFilter);
      if (priorityFilter !== "ALL") params.append("priority", priorityFilter);
      if (shiftFilter !== "ALL") params.append("shift", shiftFilter);
      if (searchQuery.trim()) params.append("search", searchQuery.trim());

      const res = await apiFetch(
        `/api/production/checklists?${params.toString()}`,
        {},
        user?.username,
      );
      if (res.ok && res.data) {
        setChecklists(res.data.checklists || res.data.data || []);
        if (res.data.summary) {
          setSummary(res.data.summary);
        }
      }
    } catch (err: any) {
      console.error(err);
      showToast("Failed to load SPV checklists", "error");
    } finally {
      setIsLoading(false);
    }
  }, [
    defaultProjectId,
    defaultStationId,
    statusFilter,
    priorityFilter,
    shiftFilter,
    searchQuery,
    user?.username,
    showToast,
  ]);

  useEffect(() => {
    fetchChecklists();
  }, [fetchChecklists]);

  const handleCompleteChecklist = async () => {
    if (!completingChecklist) return;
    setIsSubmittingComplete(true);
    try {
      const res = await apiFetch(
        `/api/production/checklists/${completingChecklist.id}/complete`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notes: completionNotes }),
        },
        user?.username,
      );
      if (res.ok) {
        showToast("Checklist marked as completed", "success");
        setCompletingChecklist(null);
        setCompletionNotes("");
        fetchChecklists();
      } else {
        showToast(res.data?.error || "Failed to complete checklist", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Failed to complete checklist", "error");
    } finally {
      setIsSubmittingComplete(false);
    }
  };

  const handleDeleteChecklist = async (id: string) => {
    if (!window.confirm("Are you sure you want to delete this checklist?")) return;
    try {
      const res = await apiFetch(
        `/api/production/checklists/${id}`,
        { method: "DELETE" },
        user?.username,
      );
      if (res.ok) {
        showToast("Checklist deleted successfully", "success");
        fetchChecklists();
      } else {
        showToast(res.data?.error || "Failed to delete checklist", "error");
      }
    } catch (err: any) {
      showToast(err.message || "Failed to delete checklist", "error");
    }
  };

  const isSupervisorOrAbove = useMemo(() => {
    const role = String(user?.role || "").toUpperCase();
    return [
      "SUPERVISOR",
      "MANAGER",
      "ADMIN",
      "SUPERADMIN",
      "PPIC",
      "PRODUCTION",
      "BOD",
    ].includes(role);
  }, [user?.role]);

  return (
    <div className="space-y-4">
      {/* 5 Top KPI Cards for Checklists */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard
          label="Total Checklists"
          value={summary.total || 0}
          subtitle="Registered tasks"
        />
        <StatCard
          label="Completed"
          value={summary.done || 0}
          subtitle={`${summary.compliance_pct}% compliance`}
          variant="emerald"
        />
        <StatCard
          label="Pending / Open"
          value={summary.open || 0}
          subtitle="Awaiting verification"
        />
        <StatCard
          label="Missed"
          value={summary.missed || 0}
          subtitle="Past shift deadline"
          variant={summary.missed > 0 ? "danger" : "default"}
        />
        <StatCard
          label="Escalated > 24h"
          value={summary.escalated || 0}
          subtitle="Requires manager action"
          variant={summary.escalated > 0 ? "warning" : "default"}
        />
      </div>

      {/* Escalation Warning Banner */}
      {(summary.missed > 0 || summary.escalated > 0) && (
        <div className="px-4 py-3 bg-rose-50 border border-rose-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-rose-900 shadow-2xs">
          <div>
            <strong className="font-bold text-rose-900 block">
              Compliance Alert: {summary.missed} Checklist(s) Marked MISSED
              {summary.escalated > 0 ? ` (${summary.escalated} Escalated > 24h)` : ""}
            </strong>
            <span className="text-rose-700">
              Unverified SPV instructions remain past the shift due window. Follow up before shift closing.
            </span>
          </div>
          <Button
            size="xs"
            variant="danger_soft"
            onClick={() => setStatusFilter("MISSED")}
            className="shrink-0"
          >
            Show Missed
          </Button>
        </div>
      )}

      {/* Control Bar: Filters & Actions */}
      <div className="bg-white border border-stone-200 rounded-xl p-3.5 shadow-2xs flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Status Tabs */}
          <div className="inline-flex items-center bg-stone-100 border border-stone-200 rounded-lg p-0.5 text-xs font-semibold">
            {[
              { id: "ALL", label: "All" },
              { id: "TODAY", label: "Today" },
              { id: "OPEN", label: "Pending" },
              { id: "MISSED", label: "Missed" },
              { id: "DONE", label: "Done" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={cn(
                  "px-3 py-1 rounded-md transition-all cursor-pointer",
                  statusFilter === tab.id
                    ? "bg-white text-stone-900 shadow-2xs font-bold border border-stone-200/80"
                    : "text-stone-600 hover:text-stone-900",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <Select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            wrapperClassName="w-36"
          >
            <option value="ALL">All Priorities</option>
            <option value="URGENT">Urgent</option>
            <option value="HIGH">High</option>
            <option value="NORMAL">Normal</option>
            <option value="LOW">Low</option>
          </Select>

          <Select
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value)}
            wrapperClassName="w-32"
          >
            <option value="ALL">All Shifts</option>
            <option value="SHIFT_1">Shift 1</option>
            <option value="SHIFT_2">Shift 2</option>
            <option value="SHIFT_3">Shift 3</option>
          </Select>

          <Input
            leftIcon={<Search />}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search instruction or SPV..."
            wrapperClassName="min-w-[200px]"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            onClick={fetchChecklists}
            disabled={isLoading}
            title="Refresh Checklists"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
          </Button>

          {isSupervisorOrAbove && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              leftIcon={<Plus />}
              onClick={() => setIsCreateModalOpen(true)}
            >
              Create Checklist
            </Button>
          )}
        </div>
      </div>

      {/* Checklist Cards Grid */}
      {checklists.length === 0 ? (
        <div className="bg-white border border-stone-200 rounded-xl p-10 text-center text-stone-500 shadow-2xs space-y-2">
          <h4 className="font-semibold text-stone-800 text-sm">No matching checklists</h4>
          <p className="text-xs text-stone-500 max-w-md mx-auto">
            All shift guidance tasks are completed or no pending instructions match the active filters.
          </p>
          {isSupervisorOrAbove && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus />}
              onClick={() => setIsCreateModalOpen(true)}
              className="mt-2"
            >
              Create SPV Instruction
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {checklists.map((chk) => {
            const isDone = chk.status === "DONE";
            const isMissed = chk.status === "MISSED";
            const isEscalated = Boolean(chk.escalated_at);

            return (
              <div
                key={chk.id}
                className={cn(
                  "p-4 rounded-xl border transition-colors shadow-2xs flex flex-col justify-between gap-3.5",
                  isDone
                    ? "bg-stone-50/70 border-stone-200/80 opacity-90"
                    : isMissed
                      ? "bg-rose-50/40 border-rose-200"
                      : "bg-white border-stone-200 hover:border-stone-300",
                )}
              >
                <div className="space-y-2.5">
                  {/* Top Badges Row */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border",
                          chk.priority === "URGENT"
                            ? "bg-rose-50 text-rose-800 border-rose-200"
                            : chk.priority === "HIGH"
                              ? "bg-amber-50 text-amber-800 border-amber-200"
                              : chk.priority === "LOW"
                                ? "bg-stone-100 text-stone-700 border-stone-200"
                                : "bg-stone-50 text-stone-700 border-stone-200",
                        )}
                      >
                        {chk.priority}
                      </span>

                      <span
                        className={cn(
                          "px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border inline-flex items-center gap-1",
                          isDone
                            ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                            : isMissed
                              ? "bg-rose-50 text-rose-800 border-rose-200"
                              : "bg-stone-100 text-stone-800 border-stone-200",
                        )}
                      >
                        {isDone ? (
                          <>
                            <CheckCircle2 className="w-3 h-3" />
                            <span>DONE</span>
                          </>
                        ) : isMissed ? (
                          <>
                            <AlertOctagon className="w-3 h-3" />
                            <span>MISSED</span>
                          </>
                        ) : (
                          <>
                            <Clock className="w-3 h-3" />
                            <span>PENDING</span>
                          </>
                        )}
                      </span>

                      {isEscalated && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-rose-600 text-white">
                          ESCALATED &gt; 24H
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-stone-500 font-mono">
                      {chk.shift || "SHIFT_1"}
                    </div>
                  </div>

                  {/* Title & Description */}
                  <div>
                    <h4
                      className={cn(
                        "text-sm font-semibold text-stone-900 leading-snug",
                        isDone && "line-through text-stone-500",
                      )}
                    >
                      {chk.title}
                    </h4>
                    {chk.description && (
                      <p className="text-xs text-stone-600 mt-1 leading-relaxed">
                        {chk.description}
                      </p>
                    )}
                  </div>

                  {/* Context Hierarchy Meta */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-600 bg-stone-50 border border-stone-200/70 px-2.5 py-1.5 rounded-lg">
                    <span className="font-semibold text-stone-800">
                      {chk.project_name || chk.project_id || "General Plant"}
                    </span>
                    {chk.wot_lot_number && (
                      <>
                        <span className="text-stone-400">/</span>
                        <span className="font-mono text-stone-800">Lot #{chk.wot_lot_number}</span>
                      </>
                    )}
                    {chk.station_name && (
                      <>
                        <span className="text-stone-400">/</span>
                        <span className="text-emerald-700 font-medium">{chk.station_name}</span>
                      </>
                    )}
                    {chk.process_step_name && (
                      <>
                        <span className="text-stone-400">/</span>
                        <span className="text-stone-700">{chk.process_step_name}</span>
                      </>
                    )}
                  </div>

                  {/* Target Role & Due Time */}
                  <div className="grid grid-cols-2 gap-2 text-xs text-stone-500 pt-1">
                    <div>
                      <span className="text-[10px] uppercase tracking-wider font-semibold block text-stone-400">
                        Target Role / PIC
                      </span>
                      <span className="font-medium text-stone-800">
                        {chk.assigned_role}
                        {chk.assigned_to ? ` (${chk.assigned_to})` : ""}
                      </span>
                    </div>

                    <div>
                      <span className="text-[10px] uppercase tracking-wider font-semibold block text-stone-400">
                        Due Window
                      </span>
                      <span
                        className={cn(
                          "font-mono font-medium",
                          isMissed ? "text-rose-600 font-bold" : "text-stone-800",
                        )}
                      >
                        {chk.due_at
                          ? new Date(chk.due_at).toLocaleTimeString("en-US", {
                              hour: "2-digit",
                              minute: "2-digit",
                            }) + ` · ${chk.target_date || ""}`
                          : chk.target_date || "Today"}
                      </span>
                    </div>
                  </div>

                  {/* Completion Note */}
                  {isDone && (
                    <div className="p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-lg text-xs text-emerald-900 space-y-0.5">
                      <div className="flex items-center gap-1 font-semibold text-[11px] text-emerald-800">
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          Verified by {chk.completed_by || "Operator"} on{" "}
                          {chk.completed_at
                            ? new Date(chk.completed_at).toLocaleString("en-US", {
                                dateStyle: "short",
                                timeStyle: "short",
                              })
                            : ""}
                        </span>
                      </div>
                      {chk.notes && (
                        <p className="text-emerald-800 italic pl-4.5 text-[11px]">
                          "{chk.notes}"
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Card Actions Bottom */}
                <div className="pt-2.5 border-t border-stone-100 flex items-center justify-between gap-2">
                  <div className="text-[10.5px] text-stone-400">
                    Created by <span className="text-stone-600 font-medium">{chk.created_by}</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {isSupervisorOrAbove && (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="text-stone-400 hover:text-rose-600"
                        title="Delete Checklist"
                        onClick={() => handleDeleteChecklist(chk.id)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    )}

                    {!isDone ? (
                      <Button
                        size="xs"
                        variant="primary"
                        leftIcon={<Check />}
                        onClick={() => {
                          setCompletingChecklist(chk);
                          setCompletionNotes("");
                        }}
                      >
                        Mark Done
                      </Button>
                    ) : (
                      <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Verified</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Authoring Checklist */}
      <CreateChecklistModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onSuccess={fetchChecklists}
        defaultProjectId={defaultProjectId}
        defaultStationId={defaultStationId}
        user={user}
      />

      {/* Modal Completion Notes */}
      {completingChecklist && (
        <Modal
          isOpen={Boolean(completingChecklist)}
          onClose={() => setCompletingChecklist(null)}
          title="Confirm Checklist Completion"
          size="md"
        >
          <div className="space-y-4 text-sm text-stone-700">
            <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-stone-400">
                Checklist Task
              </div>
              <div className="font-semibold text-stone-900 mt-0.5">
                {completingChecklist.title}
              </div>
              {completingChecklist.description && (
                <div className="text-xs text-stone-600 mt-1">
                  {completingChecklist.description}
                </div>
              )}
            </div>

            <Textarea
              label="Inspection Notes / Measurement Values (Optional)"
              value={completionNotes}
              onChange={(e) => setCompletionNotes(e.target.value)}
              placeholder="e.g., Oil pressure verified at 4.5 bar, bend angles within ±0.2 mm tolerance..."
              rows={3}
              autoFocus
            />

            <div className="pt-3 border-t border-stone-200 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCompletingChecklist(null)}
                disabled={isSubmittingComplete}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={handleCompleteChecklist}
                isLoading={isSubmittingComplete}
                leftIcon={<Check />}
              >
                {isSubmittingComplete ? "Saving..." : "Mark Done"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
