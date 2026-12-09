import React, { useState, useMemo } from "react";
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  LayoutGrid,
  List,
  CalendarClock,
  Trash2,
  Check,
  X,
  ListChecks,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";
import { Modal } from "@/components/ui/Modal";
import { StatCard } from "@/components/ui/StatCard";
import { SegmentedTabs } from "@/components/ui/Tabs";
import { SectionCard } from "@/components/ui/SectionCard";
import { FilterToolbar } from "@/components/ui/FilterToolbar";
import { Select } from "@/components/ui/Select";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import { ERP_DEPARTMENT_OPTIONS } from "@/constants/rbac";
import { cn } from "@/utils/format";
import { UserAvatar } from "@/components/shared/UserAvatar";
import { formatShortDateTime, type TeamActionTask } from "./teamTypes";

interface TeamTasksViewProps {
  tasks: TeamActionTask[];
  isLoading: boolean;
  onRefresh: () => void;
  onOpenMeetingArchive: (meetingId: string) => void;
}

const STATUS_COLUMNS: Array<{ id: TeamActionTask["status"]; label: string }> = [
  { id: "OPEN", label: "Open" },
  { id: "IN_PROGRESS", label: "In Progress" },
  { id: "IN_REVIEW", label: "In Review" },
  { id: "BLOCKED", label: "Blocked" },
  { id: "COMPLETED", label: "Completed" },
];

export function TeamTasksView({
  tasks,
  isLoading,
  onRefresh,
  onOpenMeetingArchive,
}: TeamTasksViewProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [viewMode, setViewMode] = useState<"TABLE" | "BOARD">("TABLE");
  const [scope, setScope] = useState<"ALL" | "MINE" | "CREATED">("ALL");
  const [deptFilter, setDeptFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("ALL");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [search, setSearch] = useState("");

  const [editingTask, setEditingTask] = useState<TeamActionTask | null>(null);
  const [statusInput, setStatusInput] = useState<TeamActionTask["status"]>("OPEN");
  const [progressInput, setProgressInput] = useState(0);
  const [completionNotes, setCompletionNotes] = useState("");
  const [blockerNote, setBlockerNote] = useState("");
  const [isSavingTask, setIsSavingTask] = useState(false);

  const [extTask, setExtTask] = useState<TeamActionTask | null>(null);
  const [extDueDate, setExtDueDate] = useState("");
  const [extReason, setExtReason] = useState("");
  const [isSubmittingExt, setIsSubmittingExt] = useState(false);

  const isExecutive = useMemo(() => {
    const r = String(user?.role || "").toUpperCase();
    return (
      ["FC", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE", "DIRECTOR", "BOD"].includes(r) ||
      user?.level === "MANAGER"
    );
  }, [user?.role, user?.level]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (scope === "MINE" && t.assignee_username !== user?.username) return false;
      if (scope === "CREATED" && t.created_by !== user?.username) return false;
      if (deptFilter !== "ALL" && t.department !== deptFilter) return false;
      if (priorityFilter !== "ALL" && t.priority !== priorityFilter) return false;
      if (overdueOnly && !t.is_overdue) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hay =
          `${t.title} ${t.assignee_username} ${t.department} ${t.meeting_title || ""} ${t.linked_entity_label || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, scope, deptFilter, priorityFilter, overdueOnly, search, user?.username]);

  const kpis = useMemo(() => {
    const myOpen = tasks.filter(
      (t) => t.assignee_username === user?.username && t.status !== "COMPLETED",
    ).length;
    const mineTotal = tasks.filter((t) => t.assignee_username === user?.username).length;
    const createdTotal = tasks.filter((t) => t.created_by === user?.username).length;
    const dueSoon = tasks.filter((t) => t.is_due_soon).length;
    const overdue = tasks.filter((t) => t.is_overdue).length;
    const completed = tasks.filter((t) => t.status === "COMPLETED").length;
    const completionRate = tasks.length > 0 ? Math.round((completed / tasks.length) * 100) : 0;
    return {
      myOpen,
      mineTotal,
      createdTotal,
      dueSoon,
      overdue,
      completed,
      completionRate,
    };
  }, [tasks, user?.username]);

  const hasActiveFilters = Boolean(
    scope !== "ALL" ||
      deptFilter !== "ALL" ||
      priorityFilter !== "ALL" ||
      overdueOnly ||
      search.trim(),
  );

  const resetFilters = () => {
    setScope("ALL");
    setDeptFilter("ALL");
    setPriorityFilter("ALL");
    setOverdueOnly(false);
    setSearch("");
  };

  const openTaskModal = (task: TeamActionTask) => {
    setEditingTask(task);
    setStatusInput(task.status);
    setProgressInput(task.progress || 0);
    setCompletionNotes(task.completion_notes || "");
    setBlockerNote(task.blocker_note || "");
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;
    setIsSavingTask(true);
    try {
      const res = await apiFetch(
        `/api/team/tasks/${editingTask.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status: statusInput,
            progress: statusInput === "COMPLETED" ? 100 : progressInput,
            completionNotes,
            blockerNote,
          }),
        },
        user?.username,
      );
      if (!res.ok) throw new Error(res.data?.error || "Failed to update task");
      showToast("Task updated.", "success");
      setEditingTask(null);
      onRefresh();
    } catch (err: any) {
      showToast(err?.message || "Update failed.", "error");
    } finally {
      setIsSavingTask(false);
    }
  };

  const handleQuickStatus = async (task: TeamActionTask, nextStatus: TeamActionTask["status"]) => {
    try {
      const res = await apiFetch(
        `/api/team/tasks/${task.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status: nextStatus,
            progress:
              nextStatus === "COMPLETED"
                ? 100
                : nextStatus === "IN_PROGRESS"
                  ? Math.max(25, task.progress)
                  : task.progress,
          }),
        },
        user?.username,
      );
      if (!res.ok) throw new Error(res.data?.error || "Status update failed");
      showToast(`Marked ${nextStatus.replace("_", " ").toLowerCase()}.`, "success");
      onRefresh();
    } catch (err: any) {
      showToast(err?.message || "Unable to update status.", "error");
    }
  };

  const handleSubmitExtension = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extTask || !extDueDate || !extReason.trim()) return;
    setIsSubmittingExt(true);
    try {
      const res = await apiFetch(
        `/api/team/tasks/${extTask.id}/extension`,
        {
          method: "POST",
          body: JSON.stringify({ requestedDueDate: extDueDate, reason: extReason.trim() }),
        },
        user?.username,
      );
      if (!res.ok) throw new Error(res.data?.error || "Extension request failed");
      showToast("Extension request sent.", "success");
      setExtTask(null);
      setExtDueDate("");
      setExtReason("");
      onRefresh();
    } catch (err: any) {
      showToast(err?.message || "Failed to request extension.", "error");
    } finally {
      setIsSubmittingExt(false);
    }
  };

  const handleDecideExtension = async (taskId: string, decision: "APPROVED" | "REJECTED") => {
    try {
      const res = await apiFetch(
        `/api/team/tasks/${taskId}/extension`,
        {
          method: "PATCH",
          body: JSON.stringify({ decision }),
        },
        user?.username,
      );
      if (!res.ok) throw new Error(res.data?.error || "Failed to review extension");
      showToast(`Extension ${decision.toLowerCase()}.`, "success");
      onRefresh();
    } catch (err: any) {
      showToast(err?.message || "Review action failed.", "error");
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    try {
      const res = await apiFetch(`/api/team/tasks/${taskId}`, { method: "DELETE" }, user?.username);
      if (!res.ok) throw new Error(res.data?.error || "Delete failed");
      showToast("Task deleted.", "success");
      onRefresh();
    } catch (err: any) {
      showToast(err?.message || "Failed to delete task.", "error");
    }
  };

  const renderDeadline = (t: TeamActionTask) => {
    if (t.status === "COMPLETED") {
      return (
        <span className="text-xs font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
          Done
        </span>
      );
    }
    if (t.is_overdue) {
      const hrs = Math.abs(Math.round(t.hours_remaining || 0));
      return (
        <span className="text-xs font-mono tabular-nums font-semibold text-rose-700 dark:text-rose-400">
          Overdue {hrs >= 24 ? `${Math.floor(hrs / 24)}d` : `${hrs}h`}
        </span>
      );
    }
    if (t.is_due_soon) {
      return (
        <span className="text-xs font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
          Due {Math.max(1, Math.round(t.hours_remaining || 1))}h
        </span>
      );
    }
    return (
      <span className="text-xs font-mono tabular-nums text-stone-600 dark:text-stone-400">
        {formatShortDateTime(t.due_date)}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard
          title="My Open"
          value={kpis.myOpen}
          subtitle="Assigned to you"
          icon={<ListChecks />}
          variant="default"
          isLoading={isLoading}
        />
        <StatCard
          title="Due 24h"
          value={kpis.dueSoon}
          subtitle="Upcoming targets"
          icon={<Clock />}
          variant="warning"
          isLoading={isLoading}
        />
        <StatCard
          title="Overdue"
          value={kpis.overdue}
          subtitle="Past deadline"
          icon={<AlertTriangle />}
          variant="danger"
          isLoading={isLoading}
        />
        <StatCard
          title="Completion"
          value={`${kpis.completionRate}%`}
          subtitle={`${kpis.completed} of ${tasks.length} resolved`}
          icon={<CheckCircle2 />}
          variant="success"
          isLoading={isLoading}
        />
      </div>

      <SectionCard
        flush
        icon={<ListChecks />}
        title="Meeting Action Tasks"
        subtitle={`${filteredTasks.length} ${filteredTasks.length === 1 ? "task" : "tasks"} · Action items assigned from team meetings & minutes`}
        actions={
          <SegmentedTabs
            size="sm"
            mobileColumns={3}
            activeId={scope}
            onChange={(val) => setScope(val)}
            items={[
              { id: "ALL", label: "All", count: tasks.length },
              { id: "MINE", label: "Mine", count: kpis.mineTotal },
              { id: "CREATED", label: "Created", count: kpis.createdTotal },
            ]}
          />
        }
      >
        {/* Standardized Single-Row Filter Bar */}
        <div className="px-4 py-3 sm:px-5 border-b border-stone-200/80 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-900/50 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <FilterToolbar
            className="w-full lg:justify-between"
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search tasks, owner, meeting..."
            selects={[
              {
                id: "team-task-dept-filter",
                value: deptFilter,
                onChange: setDeptFilter,
                ariaLabel: "Filter by department",
                className: "w-full sm:w-44",
                options: [
                  { value: "ALL", label: "All Departments" },
                  ...ERP_DEPARTMENT_OPTIONS.map((d) => ({
                    value: d.value,
                    label: d.label,
                  })),
                ],
              },
              {
                id: "team-task-priority-filter",
                value: priorityFilter,
                onChange: setPriorityFilter,
                ariaLabel: "Filter by priority",
                className: "w-full sm:w-36",
                options: [
                  { value: "ALL", label: "All Priorities" },
                  { value: "CRITICAL", label: "Critical" },
                  { value: "HIGH", label: "High" },
                  { value: "MEDIUM", label: "Medium" },
                  { value: "LOW", label: "Low" },
                ],
              },
            ]}
            hasActiveFilters={hasActiveFilters}
            onReset={resetFilters}
            onRefresh={onRefresh}
            isRefreshing={isLoading}
            refreshTitle="Refresh meeting tasks"
            extraActions={
              <>
                <Button
                  type="button"
                  variant={overdueOnly ? "danger_soft" : "secondary"}
                  size="sm"
                  onClick={() => setOverdueOnly((v) => !v)}
                  leftIcon={<AlertTriangle className="w-3.5 h-3.5" />}
                >
                  Overdue
                </Button>

                <div
                  role="group"
                  aria-label="View mode"
                  className="inline-flex items-center gap-0.5 p-0.5 bg-stone-100/90 dark:bg-stone-800/90 border border-stone-200/80 dark:border-stone-700/80 rounded-xl shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setViewMode("TABLE")}
                    aria-pressed={viewMode === "TABLE"}
                    aria-label="Table view"
                    title="Table view"
                    className={cn(
                      "w-7 h-7 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                      viewMode === "TABLE"
                        ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 border border-stone-200/90 dark:border-stone-700 shadow-2xs"
                        : "text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 border border-transparent",
                    )}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("BOARD")}
                    aria-pressed={viewMode === "BOARD"}
                    aria-label="Board view"
                    title="Board view"
                    className={cn(
                      "w-7 h-7 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                      viewMode === "BOARD"
                        ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 border border-stone-200/90 dark:border-stone-700 shadow-2xs"
                        : "text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 border border-transparent",
                    )}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            }
          />
        </div>

        {filteredTasks.length === 0 ? (
          <div className="p-4 sm:p-5">
            <EmptyState
              icon={<ListChecks />}
              title={
                hasActiveFilters
                  ? "No matching action tasks"
                  : "No meeting action tasks yet"
              }
              description={
                hasActiveFilters
                  ? "Adjust your search query, department, priority, or overdue filters to see tasks."
                  : "Action tasks published from team meetings or minutes will appear here for tracking."
              }
              action={
                hasActiveFilters ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={resetFilters}
                  >
                    Reset Filters
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : viewMode === "TABLE" ? (
          <Table unbordered>
            <TableHeader>
              <TableRow hoverable={false}>
                <TableHead>Task</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Deadline</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredTasks.map((t) => {
                const canDecideExt =
                  t.extension_status === "PENDING" &&
                  (t.created_by === user?.username || isExecutive);
                return (
                  <TableRow key={t.id}>
                    <TableCell className="max-w-sm">
                      <button
                        type="button"
                        onClick={() => openTaskModal(t)}
                        className="font-semibold text-stone-900 dark:text-stone-100 hover:underline text-left cursor-pointer block truncate max-w-full"
                      >
                        {t.title}
                      </button>
                      {(t.meeting_title || t.linked_entity_label) && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                          {t.meeting_title && (
                            <button
                              type="button"
                              onClick={() => onOpenMeetingArchive(t.meeting_id)}
                              className="hover:text-stone-900 dark:hover:text-stone-100 underline decoration-stone-300 cursor-pointer"
                            >
                              {t.meeting_title}
                            </button>
                          )}
                          {t.meeting_title && t.linked_entity_label && (
                            <span className="text-stone-300 dark:text-stone-600" aria-hidden="true">
                              ·
                            </span>
                          )}
                          {t.linked_entity_label && (
                            <span className="font-mono text-stone-500 dark:text-stone-400">
                              {t.linked_entity_type} {t.linked_entity_label}
                            </span>
                          )}
                        </div>
                      )}
                      {t.extension_status === "PENDING" && t.extension_requested_due && (
                        <div className="mt-1.5 px-2.5 py-1.5 bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 rounded-lg text-[11px] text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
                          <span className="truncate">
                            Extension →{" "}
                            <span className="font-mono tabular-nums font-semibold">
                              {formatShortDateTime(t.extension_requested_due)}
                            </span>
                          </span>
                          {canDecideExt && (
                            <div className="flex items-center gap-1 shrink-0">
                              <Button
                                type="button"
                                variant="success"
                                size="icon-xs"
                                onClick={() => handleDecideExtension(t.id, "APPROVED")}
                                title="Approve"
                              >
                                <Check className="w-3 h-3" />
                              </Button>
                              <Button
                                type="button"
                                variant="danger"
                                size="icon-xs"
                                onClick={() => handleDecideExtension(t.id, "REJECTED")}
                                title="Reject"
                              >
                                <X className="w-3 h-3" />
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <UserAvatar
                          src={t.assignee_avatar_url}
                          name={t.assignee_name}
                          username={t.assignee_username}
                          size="sm"
                          rounded="full"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-stone-900 dark:text-stone-100 truncate">
                            {t.assignee_name || t.assignee_username}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                            {t.department}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span
                        className={cn(
                          "text-[11px] font-mono font-semibold",
                          t.priority === "CRITICAL"
                            ? "text-rose-700 dark:text-rose-400"
                            : t.priority === "HIGH"
                              ? "text-amber-700 dark:text-amber-400"
                              : "text-stone-600 dark:text-stone-400",
                        )}
                      >
                        {t.priority}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{renderDeadline(t)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <div className="w-32 shrink-0">
                          <Select
                            aria-label={`Status for ${t.title}`}
                            value={t.status}
                            onChange={(e) =>
                              handleQuickStatus(
                                t,
                                e.target.value as TeamActionTask["status"],
                              )
                            }
                            className="h-7 min-h-0 py-0.5 text-[11px] rounded-lg"
                            options={STATUS_COLUMNS.map((c) => ({
                              value: c.id,
                              label: c.label,
                            }))}
                          />
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-stone-400">
                          {t.progress}%
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {t.status !== "COMPLETED" && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => {
                              setExtTask(t);
                              setExtDueDate(t.due_date.slice(0, 16));
                            }}
                            title="Request extension"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        {(t.created_by === user?.username || isExecutive) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => handleDeleteTask(t.id)}
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <div className="p-4 sm:p-5 bg-stone-50/40 dark:bg-stone-950/30 grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3">
            {STATUS_COLUMNS.map((col) => {
              const colTasks = filteredTasks.filter((t) => t.status === col.id);
              return (
                <div
                  key={col.id}
                  className="bg-stone-50/80 dark:bg-stone-900/70 border border-stone-200/80 dark:border-stone-800 rounded-xl p-2.5 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between px-1 py-0.5">
                    <span className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                      {col.label}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-stone-400">
                      {colTasks.length}
                    </span>
                  </div>
                  <div className="space-y-2 min-h-[120px]">
                    {colTasks.map((t) => (
                      <div
                        key={t.id}
                        onClick={() => openTaskModal(t)}
                        className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-xl p-3 hover:border-stone-300 dark:hover:border-stone-700 transition-colors cursor-pointer space-y-2 shadow-2xs"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-stone-400">
                          <span className="truncate">{t.department}</span>
                          <span
                            className={cn(
                              "font-mono font-semibold shrink-0",
                              t.priority === "CRITICAL"
                                ? "text-rose-700 dark:text-rose-400"
                                : t.priority === "HIGH"
                                  ? "text-amber-700 dark:text-amber-400"
                                  : "text-stone-500 dark:text-stone-400",
                            )}
                          >
                            {t.priority}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-stone-900 dark:text-stone-100 leading-snug">
                          {t.title}
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-stone-400 pt-1.5 border-t border-stone-100 dark:border-stone-800">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <UserAvatar
                              src={t.assignee_avatar_url}
                              name={t.assignee_name}
                              username={t.assignee_username}
                              size="xs"
                              rounded="full"
                            />
                            <span className="truncate">{t.assignee_name || `@${t.assignee_username}`}</span>
                          </div>
                          {renderDeadline(t)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      {/* Task Detail Modal */}
      <Modal
        isOpen={!!editingTask}
        onClose={() => setEditingTask(null)}
        maxWidth="lg"
        title={editingTask ? `Task · ${editingTask.id}` : "Task"}
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditingTask(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleSaveTask}
              isLoading={isSavingTask}
            >
              Save
            </Button>
          </div>
        }
      >
        {editingTask && (
          <form onSubmit={handleSaveTask} className="space-y-4 text-xs">
            <div className="space-y-1">
              <div className="font-semibold text-sm text-stone-900">{editingTask.title}</div>
              {editingTask.description && (
                <p className="text-stone-600">{editingTask.description}</p>
              )}
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-stone-500">
                <span className="inline-flex items-center gap-1.5">
                  <UserAvatar
                    src={editingTask.assignee_avatar_url}
                    name={editingTask.assignee_name}
                    username={editingTask.assignee_username}
                    size="xs"
                    rounded="full"
                  />
                  <span>@{editingTask.assignee_username}</span>
                </span>
                <span>·</span>
                <span>{editingTask.department}</span>
                <span>·</span>
                <span>Due {formatShortDateTime(editingTask.due_date)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">Status</label>
                <select
                  value={statusInput}
                  onChange={(e) => setStatusInput(e.target.value as TeamActionTask["status"])}
                  className="w-full h-9 px-2.5 rounded-xl border border-stone-200 bg-white text-xs font-medium"
                >
                  {STATUS_COLUMNS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Progress ({progressInput}%)
                </label>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={progressInput}
                  onChange={(e) => setProgressInput(Number(e.target.value))}
                  className="w-full mt-2 accent-stone-900"
                />
              </div>
            </div>

            {statusInput === "BLOCKED" && (
              <div>
                <label className="block text-[11px] font-semibold text-rose-700 mb-1">Blocker</label>
                <Textarea
                  rows={2}
                  value={blockerNote}
                  onChange={(e) => setBlockerNote(e.target.value)}
                  placeholder="Describe blocker..."
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">Notes</label>
              <Textarea
                rows={3}
                value={completionNotes}
                onChange={(e) => setCompletionNotes(e.target.value)}
                placeholder="Execution notes..."
              />
            </div>
          </form>
        )}
      </Modal>

      {/* Deadline Extension Modal */}
      <Modal
        isOpen={!!extTask}
        onClose={() => setExtTask(null)}
        maxWidth="md"
        title="Request Extension"
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setExtTask(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleSubmitExtension}
              isLoading={isSubmittingExt}
            >
              Submit
            </Button>
          </div>
        }
      >
        <form onSubmit={handleSubmitExtension} className="space-y-3 text-xs">
          <div className="font-semibold text-stone-900">{extTask?.title}</div>
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              New Deadline
            </label>
            <input
              type="datetime-local"
              value={extDueDate}
              onChange={(e) => setExtDueDate(e.target.value)}
              className="w-full h-9 px-3 rounded-xl border border-stone-200 bg-white text-xs font-mono"
              required
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">Reason</label>
            <Textarea
              rows={3}
              value={extReason}
              onChange={(e) => setExtReason(e.target.value)}
              placeholder="Reason for extension..."
              required
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}
