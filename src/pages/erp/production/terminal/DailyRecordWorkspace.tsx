import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  FolderKanban,
  Layers,
  Search,
  Send,
  ShieldAlert,
  User,
  Wrench,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmModal,
  EmptyState,
  Input,
  Select,
  Textarea,
} from "@/components/ui/index";
import { cn } from "@/utils/format";
import type {
  DailyRecordEntry,
  DailyRecordScope,
  TerminalProject,
  TerminalWot,
} from "./types";

interface DailyRecordWorkspaceProps {
  projects: TerminalProject[];
  loadingProjects: boolean;
  selectedProjectId: string;
  onSelectProject: (projectId: string) => void;
  wots: TerminalWot[];
  loadingWots: boolean;
  selectedWotId: string;
  onSelectWot: (wotId: string) => void;
  scopeStations?: any[];
  scopeProcesses?: any[];
  scopeRollup?: any | null;
  records: DailyRecordEntry[];
  loadingRecords: boolean;
  pendingOfflineRecords: DailyRecordEntry[];
  isOffline: boolean;
  isSubmittingRecord: boolean;
  isCompletingWot: boolean;
  onSubmitRecord: (payload: {
    scope?: DailyRecordScope;
    station_id?: string | null;
    process_step_id?: string | null;
    progress_pct?: number | null;
    blocker_flag?: boolean;
    record_date: string;
    activity: string;
    issue: string;
  }) => Promise<boolean>;
  onCompleteWot: (wot: TerminalWot) => Promise<void>;
  onOpenTravelLog: (wot: TerminalWot) => void;
  onJumpToIssueNdp: (record?: DailyRecordEntry) => void;
}

type WotFilterMode = "ALL" | "ACTIVE" | "DONE";
type LogFilterMode = "ALL" | "ISSUES";

function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getWotStatusBadgeVariant(status?: string | null) {
  const s = String(status || "").toUpperCase();
  if (s === "COMPLETED" || s === "FINISHED") return "success" as const;
  if (s === "BLOCKED_NDP") return "danger" as const;
  if (s === "RUNNING" || s === "IN_PROGRESS") return "info" as const;
  if (s === "TRANSFERRED") return "purple" as const;
  return "neutral" as const;
}

function isWotDoneStatus(status?: string | null): boolean {
  const s = String(status || "").toUpperCase();
  return s === "COMPLETED" || s === "FINISHED";
}

function formatShortDate(dateStr?: string | null): string {
  if (!dateStr) return "—";
  try {
    const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
    if (!y || !m || !d) return dateStr;
    return new Date(y, m - 1, d).toLocaleDateString("en-US", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
}

export function DailyRecordWorkspace({
  projects,
  loadingProjects,
  selectedProjectId,
  onSelectProject,
  wots,
  loadingWots,
  selectedWotId,
  onSelectWot,
  scopeStations = [],
  scopeProcesses = [],
  scopeRollup = null,
  records,
  loadingRecords,
  pendingOfflineRecords,
  isOffline,
  isSubmittingRecord,
  isCompletingWot,
  onSubmitRecord,
  onCompleteWot,
  onOpenTravelLog,
  onJumpToIssueNdp,
}: DailyRecordWorkspaceProps) {
  const [wotSearch, setWotSearch] = useState("");
  const [wotFilter, setWotFilter] = useState<WotFilterMode>("ALL");
  const [logFilter, setLogFilter] = useState<LogFilterMode>("ALL");

  // Hierarchical Scope & Progress Fields
  const [scope, setScope] = useState<DailyRecordScope>("WOT");
  const [selectedStationId, setSelectedStationId] = useState<string>("");
  const [selectedProcessId, setSelectedProcessId] = useState<string>("");
  const [progressPct, setProgressPct] = useState<string>("");
  const [blockerFlag, setBlockerFlag] = useState(false);

  // Form fields: Date, Activity, Issue (optional)
  const [recordDate, setRecordDate] = useState<string>(getTodayIsoDate);
  const [activity, setActivity] = useState("");
  const [issue, setIssue] = useState("");
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || null,
    [projects, selectedProjectId],
  );

  const selectedWot = useMemo(
    () => wots.find((w) => w.id === selectedWotId) || null,
    [wots, selectedWotId],
  );

  const projectOptions = useMemo(
    () => [
      { value: "", label: loadingProjects ? "Loading projects..." : "Select a project..." },
      ...projects.map((p) => ({
        value: p.id,
        label: p.spk_number ? `[${p.spk_number}] ${p.name}` : p.name,
        description: p.customer || undefined,
        badge: `${p.active_wots}/${p.total_wots} WOT`,
        badgeTone: p.open_issue_count > 0 ? ("warning" as const) : ("neutral" as const),
      })),
    ],
    [projects, loadingProjects],
  );

  const filteredWots = useMemo(() => {
    const q = wotSearch.trim().toLowerCase();
    return wots.filter((w) => {
      const done = isWotDoneStatus(w.status);
      if (wotFilter === "ACTIVE" && done) return false;
      if (wotFilter === "DONE" && !done) return false;
      if (!q) return true;
      return (
        String(w.display_wot_number || w.wot_number || w.lot_number || "")
          .toLowerCase()
          .includes(q) ||
        String(w.wo_number || "").toLowerCase().includes(q) ||
        String(w.current_process_name || "").toLowerCase().includes(q) ||
        String(w.current_station_name || "").toLowerCase().includes(q)
      );
    });
  }, [wots, wotSearch, wotFilter]);

  const combinedRecords = useMemo(() => {
    const merged = [...pendingOfflineRecords, ...records];
    if (logFilter === "ISSUES") {
      return merged.filter((r) => Boolean(r.has_issue) || Boolean(r.issue?.trim()));
    }
    return merged;
  }, [pendingOfflineRecords, records, logFilter]);

  const issueCountInWotLogs = useMemo(
    () =>
      [...pendingOfflineRecords, ...records].filter(
        (r) => Boolean(r.has_issue) || Boolean(r.issue?.trim()),
      ).length,
    [pendingOfflineRecords, records],
  );

  const wotIsCompleted = isWotDoneStatus(selectedWot?.status);
  const wotIsBlockedNdp =
    String(selectedWot?.status || "").toUpperCase() === "BLOCKED_NDP";

  const canSubmitScopedForm = useMemo(() => {
    if (!selectedProject || !activity.trim() || !recordDate) return false;
    if (scope === "WOT" && !selectedWot) return false;
    if (scope === "STATION" && !selectedStationId) return false;
    if (scope === "PROCESS" && !selectedProcessId) return false;
    return true;
  }, [selectedProject, activity, recordDate, scope, selectedWot, selectedStationId, selectedProcessId]);

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmitScopedForm) return;
    const parsedPct =
      progressPct.trim() !== "" && Number.isFinite(Number(progressPct))
        ? Math.max(0, Math.min(100, Number(progressPct)))
        : null;
    const ok = await onSubmitRecord({
      scope,
      station_id: scope === "STATION" || scope === "PROCESS" ? selectedStationId || null : null,
      process_step_id: scope === "PROCESS" ? selectedProcessId || null : null,
      progress_pct: parsedPct,
      blocker_flag: blockerFlag || Boolean(issue.trim()),
      record_date: recordDate,
      activity: activity.trim(),
      issue: issue.trim(),
    });
    if (ok) {
      setActivity("");
      setIssue("");
      setProgressPct("");
      setBlockerFlag(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
      {/* LEFT PANEL: Unified Project & WOT Selector */}
      <div className="lg:col-span-5">
        <Card padding="lg" className="space-y-4">
          <CardHeader
            title="Project & WOT"
            icon={<FolderKanban />}
            actions={
              selectedProject ? (
                <Badge variant="outline" size="sm" className="font-mono tabular-nums">
                  {wots.length} WOT
                </Badge>
              ) : (
                <Badge variant="neutral" size="sm" className="font-mono tabular-nums">
                  {projects.length} Projects
                </Badge>
              )
            }
          />

          <Select
            label="Project"
            searchable
            searchPlaceholder="Search project name, SPK, or customer..."
            emptyMessage="No matching projects"
            value={selectedProjectId}
            onValueChange={(val) => onSelectProject(val)}
            options={projectOptions}
          />

          <div className="border-t border-stone-200/80 pt-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold text-stone-600 uppercase tracking-wider">
                Work Order Tickets
              </span>
              {selectedProject && (
                <div className="inline-flex p-0.5 bg-stone-100 border border-stone-200 rounded-xl shrink-0">
                  {(
                    [
                      { id: "ALL", label: "All" },
                      { id: "ACTIVE", label: "Active" },
                      { id: "DONE", label: "Done" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setWotFilter(item.id)}
                      className={cn(
                        "px-2.5 py-1 text-[10.5px] font-bold rounded-lg transition-colors cursor-pointer",
                        wotFilter === item.id
                          ? "bg-white text-stone-900 shadow-2xs border border-stone-200/80"
                          : "text-stone-500 hover:text-stone-800",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {!selectedProject ? (
              <EmptyState
                icon={<FolderKanban />}
                title="No Project Selected"
                description="Choose a project above to view its work order tickets."
              />
            ) : (
              <>
                <Input
                  leftIcon={<Search />}
                  placeholder="Search WOT, WO, or process..."
                  value={wotSearch}
                  onChange={(e) => setWotSearch(e.target.value)}
                />

                <div className="max-h-[440px] overflow-y-auto space-y-2 pr-0.5 scrollbar-thin">
                  {loadingWots ? (
                    <div className="py-8 text-center text-xs text-stone-400">
                      Loading work order tickets...
                    </div>
                  ) : filteredWots.length === 0 ? (
                    <EmptyState
                      icon={<ClipboardList />}
                      title="No WOTs Found"
                      description={
                        wots.length === 0
                          ? "This project has no work order tickets yet."
                          : "No WOT matches the current filter."
                      }
                    />
                  ) : (
                    filteredWots.map((wot) => {
                      const isSelected = wot.id === selectedWotId;
                      return (
                        <button
                          key={wot.id}
                          type="button"
                          onClick={() => onSelectWot(wot.id)}
                          className={cn(
                            "w-full text-left p-3 rounded-xl border transition-all duration-150 cursor-pointer space-y-2",
                            isSelected
                              ? "bg-stone-50 border-stone-900 ring-2 ring-stone-900/10"
                              : "bg-white hover:bg-stone-50/70 border-stone-200/90 hover:border-stone-300",
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold font-mono tabular-nums text-stone-900 truncate">
                                {wot.display_wot_number}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                {wot.wo_number && (
                                  <span className="text-[10px] font-mono tabular-nums font-semibold px-1.5 py-0.5 rounded bg-stone-100 text-stone-700 border border-stone-200/70">
                                    WO: {wot.wo_number}
                                  </span>
                                )}
                                <span className="text-[10px] font-mono tabular-nums text-stone-500">
                                  Qty: {wot.qty}
                                </span>
                              </div>
                            </div>
                            <Badge
                              variant={getWotStatusBadgeVariant(wot.status)}
                              size="sm"
                              dot
                            >
                              {wot.status || "PLANNED"}
                            </Badge>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-stone-100 text-[11px] text-stone-500">
                            <span className="truncate">
                              {wot.current_process_name ||
                                wot.current_station_name ||
                                "General Production"}
                            </span>
                            {(wot.daily_record_count > 0 || wot.open_issue_count > 0) && (
                              <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                                {wot.daily_record_count > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-700 text-[10px] font-semibold">
                                    {wot.daily_record_count} log
                                  </span>
                                )}
                                {wot.open_issue_count > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                    {wot.open_issue_count} issue
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </Card>
      </div>

      {/* RIGHT PANEL: Daily Record Form & Chronological History */}
      <div className="lg:col-span-7 space-y-4">
        {!selectedProject ? (
          <Card padding="lg">
            <EmptyState
              icon={<FileText />}
              title="Select a Project"
              description="Choose a project on the left to submit a scoped daily record or inspect its roll-up."
            />
          </Card>
        ) : (
          <>
            {/* Active Project / WOT Header + Scoped Daily Record Form */}
            <Card padding="lg" className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-stone-200/80">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={selectedWot ? getWotStatusBadgeVariant(selectedWot.status) : "info"}
                      size="md"
                      dot
                    >
                      {selectedWot ? selectedWot.status || "PLANNED" : `${scope} SCOPE`}
                    </Badge>
                    {selectedWot?.wo_number && (
                      <Badge variant="outline" size="md" className="font-mono tabular-nums">
                        WO: {selectedWot.wo_number}
                      </Badge>
                    )}
                    {selectedWot && (
                      <Badge variant="neutral" size="md" className="font-mono tabular-nums">
                        Qty: {selectedWot.qty}
                      </Badge>
                    )}
                    {scopeRollup && (
                      <Badge variant="success" size="md" className="font-mono tabular-nums">
                        Roll-up: {scopeRollup.project_progress_pct ?? 0}%
                      </Badge>
                    )}
                  </div>
                  <h3 className="text-base sm:text-lg font-bold text-stone-900 font-mono tabular-nums tracking-tight pt-1">
                    {selectedWot ? selectedWot.display_wot_number : selectedProject.name}
                  </h3>
                  <p className="text-xs text-stone-500">
                    <span className="font-semibold text-stone-800">
                      {selectedProject.name}
                    </span>
                    {selectedWot?.current_process_name
                      ? ` · ${selectedWot.current_process_name}`
                      : ""}
                    {selectedWot?.current_station_name
                      ? ` · ${selectedWot.current_station_name}`
                      : ""}
                  </p>
                </div>

                {selectedWot && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      leftIcon={<Layers />}
                      onClick={() => onOpenTravelLog(selectedWot)}
                    >
                      Travel Log
                    </Button>
                    {wotIsCompleted ? (
                      <Badge variant="success" size="lg" icon={<CheckCircle2 />}>
                        Completed
                      </Badge>
                    ) : (
                      <Button
                        type="button"
                        variant="success_soft"
                        size="sm"
                        disabled={isCompletingWot || wotIsBlockedNdp || isOffline}
                        isLoading={isCompletingWot}
                        leftIcon={<CheckCircle2 />}
                        onClick={() => setShowCompleteConfirm(true)}
                        title={
                          wotIsBlockedNdp
                            ? "Resolve active NDP first"
                            : isOffline
                              ? "Unavailable offline"
                              : "Mark WOT as completed"
                        }
                      >
                        Mark WOT Completed
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {selectedWot && wotIsBlockedNdp && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <p className="text-xs text-rose-800">
                      WOT is <strong>BLOCKED_NDP</strong>. Daily records remain available; completion is locked until the NDP is resolved.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="danger_soft"
                    size="xs"
                    onClick={() => onJumpToIssueNdp()}
                  >
                    View NDP
                  </Button>
                </div>
              )}

              {selectedWot?.machine_code && (
                <div className="flex items-center gap-2 text-xs text-stone-600 bg-stone-50 border border-stone-200/80 rounded-xl px-3 py-2">
                  <Wrench className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                  <span>Machine:</span>
                  <span className="font-mono tabular-nums font-bold text-stone-900">
                    [{selectedWot.machine_code}] {selectedWot.machine_name || ""}
                  </span>
                </div>
              )}

              {/* Hierarchical Scope Daily Record Form */}
              <form onSubmit={handleFormSubmit} className="space-y-3.5 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-stone-800">
                    Daily Record Scope
                  </h4>
                  <div className="inline-flex p-0.5 bg-stone-100 border border-stone-200 rounded-xl">
                    {(["PROJECT", "WOT", "STATION", "PROCESS"] as DailyRecordScope[]).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setScope(s)}
                        className={cn(
                          "px-2.5 py-1 text-[10.5px] font-bold rounded-lg transition-colors cursor-pointer",
                          scope === s
                            ? "bg-stone-900 text-white shadow-2xs"
                            : "text-stone-500 hover:text-stone-800",
                        )}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                {(scope === "STATION" || scope === "PROCESS") && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Select
                      label={scope === "STATION" ? "Target Station *" : "Station (Filter)"}
                      value={selectedStationId}
                      onValueChange={(v) => setSelectedStationId(v)}
                      options={[
                        { value: "", label: "Select Station..." },
                        ...scopeStations.map((st) => ({
                          value: st.id,
                          label: st.station_code ? `[${st.station_code}] ${st.station_name}` : st.station_name,
                        })),
                      ]}
                    />
                    {scope === "PROCESS" && (
                      <Select
                        label="Target Process Step *"
                        value={selectedProcessId}
                        onValueChange={(v) => setSelectedProcessId(v)}
                        options={[
                          { value: "", label: "Select Process..." },
                          ...scopeProcesses
                            .filter((p) => !selectedStationId || p.station_id === selectedStationId)
                            .map((p) => ({
                              value: p.id,
                              label: `#${p.step_sequence} · ${p.process_name}`,
                            })),
                        ]}
                      />
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Input
                    label="Date"
                    type="date"
                    leftIcon={<Calendar />}
                    value={recordDate}
                    onChange={(e) => setRecordDate(e.target.value)}
                    required
                    className="font-mono tabular-nums"
                  />
                  <Input
                    label="Progress (%)"
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    placeholder="0 - 100"
                    value={progressPct}
                    onChange={(e) => setProgressPct(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                  <div className="flex flex-col justify-end space-y-1.5">
                    <span className="block text-[10px] font-bold text-stone-600 uppercase tracking-wider">
                      Active Target
                    </span>
                    <div className="h-9 px-3 rounded-xl border border-stone-200/90 bg-stone-50/80 flex items-center justify-between text-xs font-mono tabular-nums text-stone-800">
                      <span className="truncate font-semibold">
                        {scope === "WOT"
                          ? selectedWot?.display_wot_number || "Pick WOT on left"
                          : scope === "PROJECT"
                            ? selectedProject.spk_number || selectedProject.name
                            : scope}
                      </span>
                    </div>
                  </div>
                </div>

                <Textarea
                  label="Activity"
                  rows={3}
                  required
                  placeholder="Enter daily work progress..."
                  value={activity}
                  onChange={(e) => setActivity(e.target.value)}
                />

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-stone-700">Issue (Optional)</span>
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={blockerFlag}
                        onChange={(e) => setBlockerFlag(e.target.checked)}
                        className="rounded border-rose-300 text-rose-600 focus:ring-rose-500"
                      />
                      Flag as Blocker
                    </label>
                  </div>
                  <Textarea
                    rows={2}
                    placeholder="Describe any issue or blocker, if applicable..."
                    value={issue}
                    onChange={(e) => setIssue(e.target.value)}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                  {isOffline && (
                    <span className="text-[11px] text-amber-700 font-medium mr-auto">
                      Offline: record will queue for sync.
                    </span>
                  )}
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    isLoading={isSubmittingRecord}
                    disabled={!canSubmitScopedForm}
                    leftIcon={<Send />}
                  >
                    Save {scope} Record
                  </Button>
                </div>
              </form>
            </Card>

            {/* Chronological History for Selected WOT */}
            <Card padding="lg" className="space-y-3.5">
              <CardHeader
                title="Record History"
                icon={<Clock />}
                actions={
                  <div className="inline-flex p-0.5 bg-stone-100 border border-stone-200 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setLogFilter("ALL")}
                      className={cn(
                        "px-2.5 py-1 text-[10.5px] font-bold rounded-lg transition-colors cursor-pointer",
                        logFilter === "ALL"
                          ? "bg-white text-stone-900 shadow-2xs"
                          : "text-stone-500 hover:text-stone-800",
                      )}
                    >
                      All ({pendingOfflineRecords.length + records.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setLogFilter("ISSUES")}
                      className={cn(
                        "px-2.5 py-1 text-[10.5px] font-bold rounded-lg transition-colors cursor-pointer",
                        logFilter === "ISSUES"
                          ? "bg-white text-amber-800 shadow-2xs"
                          : "text-stone-500 hover:text-stone-800",
                      )}
                    >
                      Issues ({issueCountInWotLogs})
                    </button>
                  </div>
                }
              />

              {loadingRecords ? (
                <div className="py-8 text-center text-xs text-stone-400">
                  Loading records...
                </div>
              ) : combinedRecords.length === 0 ? (
                <EmptyState
                  icon={<Clock />}
                  title={
                    logFilter === "ISSUES"
                      ? "No Issues Logged"
                      : "No Daily Records"
                  }
                  description={
                    logFilter === "ISSUES"
                      ? "No issues reported for this WOT."
                      : "Submit the first daily record using the form above."
                  }
                />
              ) : (
                <div className="space-y-2.5">
                  {combinedRecords.map((entry) => {
                    const hasIssue =
                      Boolean(entry.has_issue) || Boolean(entry.issue?.trim());
                    return (
                      <div
                        key={entry.id}
                        className={cn(
                          "p-3.5 rounded-xl border transition-colors space-y-2",
                          entry.is_offline_pending
                            ? "bg-amber-50/40 border-amber-200 border-dashed"
                            : "bg-stone-50/60 border-stone-200/80",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums font-bold text-stone-900">
                              <Calendar className="w-3.5 h-3.5 text-stone-400" />
                              {formatShortDate(entry.record_date)}
                            </span>
                            {entry.wo_number && (
                              <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-white border border-stone-200 text-stone-600">
                                WO: {entry.wo_number}
                              </span>
                            )}
                            {entry.is_offline_pending && (
                              <Badge variant="warning" size="sm">
                                Pending Sync
                              </Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
                            <User className="w-3 h-3 text-stone-400" />
                            <span>{entry.reported_by || "Operator"}</span>
                          </div>
                        </div>

                        <p className="text-xs text-stone-800 leading-relaxed whitespace-pre-line">
                          {entry.activity}
                        </p>

                        {hasIssue && entry.issue && (
                          <div className="p-2.5 rounded-lg bg-amber-50/80 border border-amber-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                              <div className="min-w-0">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-900 block">
                                  Issue
                                </span>
                                <p className="text-xs text-amber-950 leading-relaxed whitespace-pre-line">
                                  {entry.issue}
                                </p>
                              </div>
                            </div>

                            {entry.ndp_number ? (
                              <Badge variant="danger" size="sm" className="shrink-0 font-mono">
                                {entry.ndp_number}
                              </Badge>
                            ) : (
                              !entry.is_offline_pending && (
                                <Button
                                  type="button"
                                  variant="warning_soft"
                                  size="xs"
                                  onClick={() => onJumpToIssueNdp(entry)}
                                >
                                  Escalate to NDP
                                </Button>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </>
        )}
      </div>

      {/* Confirm Optional WOT Completion */}
      <ConfirmModal
        isOpen={showCompleteConfirm}
        variant="positive"
        title="Mark WOT Completed?"
        message={
          selectedWot ? (
            <p className="text-stone-600 leading-relaxed">
              Mark{" "}
              <strong className="font-mono text-stone-900">
                {selectedWot.display_wot_number}
              </strong>{" "}
              in <strong>{selectedProject?.name}</strong> as{" "}
              <strong>COMPLETED</strong>? Existing daily records remain intact.
            </p>
          ) : (
            ""
          )
        }
        confirmText="Mark Completed"
        cancelText="Cancel"
        onCancel={() => setShowCompleteConfirm(false)}
        onConfirm={async () => {
          if (!selectedWot) return;
          await onCompleteWot(selectedWot);
          setShowCompleteConfirm(false);
        }}
      />
    </div>
  );
}
