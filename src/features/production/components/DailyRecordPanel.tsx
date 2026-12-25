import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Send,
  AlertTriangle,
  RefreshCw,
  Flag,
  RotateCcw,
  Copy,
  Sparkles,
  Calendar,
  Clock,
} from "lucide-react";
import { Badge } from "@/shared/ui/Badge";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Textarea } from "@/shared/ui/Textarea";
import { Select } from "@/shared/ui/Select";
import { EmptyState } from "@/shared/ui/EmptyState";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { cn } from "@/utils/format";
import {
  ProcessProgressStrip,
  buildEnrichedProcessSteps,
} from "../pages/terminal/ProcessProgressStrip";
import { ProcessBatchTable } from "../pages/terminal/ProcessBatchTable";
import type { BatchDailyRecordItem, DailyRecordEntry } from "../pages/terminal/types";

interface DailyRecordPanelProps {
  projectId: string;
  projectName?: string;
  selectedStepId?: string;
  selectedStationId?: string;
  defaultWotId?: string;
  onSelectStepId?: (stepId: string) => void;
  user: any;
  onRecordCreated?: () => void;
  className?: string;
}

type InputMode = "QUICK" | "BATCH";
type LogFilterMode = "ALL" | "ISSUES";

export const DailyRecordPanel: React.FC<DailyRecordPanelProps> = ({
  projectId,
  projectName,
  selectedStepId,
  defaultWotId,
  onSelectStepId,
  user,
  onRecordCreated,
  className,
}) => {
  const { showToast } = useToast();

  const [wots, setWots] = useState<any[]>([]);
  const [processes, setProcesses] = useState<any[]>([]);

  const [selectedWotId, setSelectedWotId] = useState<string>(defaultWotId || "");
  const [selectedProcessId, setSelectedProcessId] = useState<string>(selectedStepId || "");
  const [stationFilterId, setStationFilterId] = useState<string>("");

  const [inputMode, setInputMode] = useState<InputMode>("QUICK");
  const [recordDate, setRecordDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [activity, setActivity] = useState("");
  const [issue, setIssue] = useState("");
  const [progressPct, setProgressPct] = useState<string>("");
  const [blockerFlag, setBlockerFlag] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [recentRecords, setRecentRecords] = useState<DailyRecordEntry[]>([]);
  const [rollup, setRollup] = useState<any | null>(null);
  const [isLoadingRecords, setIsLoadingRecords] = useState(false);
  const [filterBySelectedProcess, setFilterBySelectedProcess] = useState(false);
  const [logFilter, setLogFilter] = useState<LogFilterMode>("ALL");

  useEffect(() => {
    if (defaultWotId) setSelectedWotId(defaultWotId);
  }, [defaultWotId]);

  useEffect(() => {
    if (selectedStepId) setSelectedProcessId(selectedStepId);
  }, [selectedStepId]);

  const loadScopeOptions = useCallback(async () => {
    if (!projectId) return;
    try {
      const res = await apiFetch(
        `/api/production/terminal/projects/${projectId}/scope-options`,
        {},
        user?.username,
      );
      if (res.ok && res.data) {
        const wList = Array.isArray(res.data.wots) ? res.data.wots : [];
        const pList = Array.isArray(res.data.processes) ? res.data.processes : [];
        setWots(wList);
        setProcesses(pList);
        setSelectedWotId((prev) => {
          if (prev && wList.some((w: any) => w.id === prev)) return prev;
          if (defaultWotId && wList.some((w: any) => w.id === defaultWotId)) return defaultWotId;
          const active = wList.find(
            (w: any) => !["COMPLETED", "FINISHED"].includes(String(w.status || "").toUpperCase()),
          );
          return (active || wList[0])?.id || "";
        });
        setSelectedProcessId((prev) => {
          if (prev && pList.some((p: any) => p.id === prev)) return prev;
          if (selectedStepId && pList.some((p: any) => p.id === selectedStepId)) return selectedStepId;
          return pList[0]?.id || "";
        });
      }
    } catch {
      // ignore
    }
  }, [projectId, user?.username, defaultWotId, selectedStepId]);

  const fetchRecentAndRollup = useCallback(async () => {
    if (!projectId) return;
    setIsLoadingRecords(true);
    try {
      const recordsUrl = selectedWotId
        ? `/api/production/terminal/wots/${encodeURIComponent(selectedWotId)}/daily-records`
        : `/api/production/terminal/projects/${encodeURIComponent(projectId)}/daily-records`;

      const [recRes, rollRes] = await Promise.all([
        apiFetch(recordsUrl, {}, user?.username),
        apiFetch(`/api/production/scope-rollup/${projectId}`, {}, user?.username),
      ]);
      if (recRes.ok && recRes.data) {
        setRecentRecords(recRes.data.records || recRes.data.data || []);
      }
      if (rollRes.ok && rollRes.data?.ok) {
        setRollup(rollRes.data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoadingRecords(false);
    }
  }, [projectId, selectedWotId, user?.username]);

  useEffect(() => {
    setStationFilterId("");
    loadScopeOptions();
  }, [loadScopeOptions]);

  useEffect(() => {
    fetchRecentAndRollup();
  }, [fetchRecentAndRollup]);

  const selectedWot = useMemo(
    () => wots.find((w) => w.id === selectedWotId) || null,
    [wots, selectedWotId],
  );

  // Auto-select WOT's current active process if user changes WOT and has not pinned a specific step
  const handleWotChange = (newWotId: string) => {
    setSelectedWotId(newWotId);
    const wObj = wots.find((w) => w.id === newWotId);
    if (wObj?.current_process_id && processes.some((p) => p.id === wObj.current_process_id)) {
      setSelectedProcessId(wObj.current_process_id);
      if (onSelectStepId) onSelectStepId(wObj.current_process_id);
    }
  };

  const enrichedSteps = useMemo(
    () =>
      buildEnrichedProcessSteps({
        scopeProcesses: processes,
        scopeRollup: rollup,
        records: recentRecords,
        pendingOfflineRecords: [],
        currentWotProcessId: selectedWot?.current_process_id,
      }),
    [processes, rollup, recentRecords, selectedWot?.current_process_id],
  );

  const activeProcessStep = useMemo(
    () => enrichedSteps.find((s) => s.id === selectedProcessId) || null,
    [enrichedSteps, selectedProcessId],
  );

  const processActivityTemplates = useMemo(() => {
    const pName = activeProcessStep?.process_name || "process step";
    return [
      {
        label: "Setup & Prep",
        text: `Setup, tooling check, and material prep completed for ${pName}.`,
        suggestedPct: null as number | null,
      },
      {
        label: "Running OK",
        text: `Executed ${pName} batch operation smoothly — inline check OK.`,
        suggestedPct: null as number | null,
      },
      {
        label: "Done 100%",
        text: `Completed ${pName} 100%, verified & ready for next station handoff.`,
        suggestedPct: 100,
      },
      {
        label: "QC / Adjust",
        text: `Performed dimensional check and adjustment on ${pName}.`,
        suggestedPct: null as number | null,
      },
    ];
  }, [activeProcessStep?.process_name]);

  const canSubmit = useMemo(() => {
    if (!activity.trim() || !selectedProcessId || !selectedWotId) return false;
    return true;
  }, [activity, selectedProcessId, selectedWotId]);

  const handleApplyProgressPreset = (preset: "PLUS_10" | number) => {
    if (preset === "PLUS_10") {
      const currentVal =
        progressPct.trim() !== "" && Number.isFinite(Number(progressPct))
          ? Number(progressPct)
          : activeProcessStep?.progress_pct || 0;
      setProgressPct(String(Math.min(100, currentVal + 10)));
      return;
    }
    setProgressPct(String(preset));
  };

  const handleDuplicateRecord = (entry: DailyRecordEntry) => {
    setInputMode("QUICK");
    if (entry.process_step_id && enrichedSteps.some((s) => s.id === entry.process_step_id)) {
      setSelectedProcessId(entry.process_step_id);
      if (onSelectStepId) onSelectStepId(entry.process_step_id);
    }
    if (
      entry.progress_pct !== null &&
      entry.progress_pct !== undefined &&
      Number.isFinite(Number(entry.progress_pct))
    ) {
      setProgressPct(String(entry.progress_pct));
    }
    setActivity(entry.activity || "");
    if (entry.issue) {
      setIssue(entry.issue);
      setBlockerFlag(Boolean(entry.blocker_flag));
    } else {
      setIssue("");
      setBlockerFlag(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) {
      showToast("Select WOT, Process Step, and enter work activity details", "error");
      return;
    }

    setIsSubmitting(true);
    try {
      const parsedPct =
        progressPct.trim() !== "" && Number.isFinite(Number(progressPct))
          ? Math.max(0, Math.min(100, Number(progressPct)))
          : undefined;
      const matchedProc = processes.find((p) => p.id === selectedProcessId);

      const payload = {
        scope: "PROCESS" as const,
        project_id: projectId,
        wot_id: selectedWotId,
        station_id: matchedProc?.station_id || undefined,
        process_step_id: selectedProcessId,
        progress_pct: parsedPct,
        blocker_flag: blockerFlag || Boolean(issue.trim()),
        record_date: recordDate,
        activity: activity.trim(),
        issue: issue.trim() || undefined,
        reported_by: user?.name || user?.username || "Shop Floor Operator",
      };

      const res = await apiFetch(
        "/api/production/terminal/daily-records",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        user?.username,
      );

      if (res.ok && (res.data?.ok || res.data?.success)) {
        showToast("Process daily log saved successfully", "success");
        setActivity("");
        setIssue("");
        setProgressPct("");
        setBlockerFlag(false);
        fetchRecentAndRollup();
        if (onRecordCreated) onRecordCreated();
      } else {
        showToast(res.data?.error || res.error || "Failed to save process log", "error");
      }
    } catch (err: any) {
      console.error(err);
      showToast(err.message || "Failed to save process log", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitBatch = async (entries: BatchDailyRecordItem[]): Promise<boolean> => {
    if (!selectedWotId || entries.length === 0) {
      showToast("Select a WOT and enter at least one process activity row", "error");
      return false;
    }

    setIsSubmitting(true);
    try {
      const res = await apiFetch(
        "/api/production/terminal/daily-records/batch",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: projectId,
            wot_id: selectedWotId,
            record_date: recordDate,
            reported_by: user?.name || user?.username || "Shop Floor Operator",
            entries,
          }),
        },
        user?.username,
      );

      if (res.ok && (res.data?.ok || res.data?.success)) {
        showToast(
          res.data?.message || `Saved ${entries.length} process log(s).`,
          "success",
        );
        fetchRecentAndRollup();
        if (onRecordCreated) onRecordCreated();
        return true;
      }
      showToast(res.data?.error || res.error || "Failed to save batch process logs", "error");
      return false;
    } catch (err: any) {
      console.error(err);
      showToast(err.message || "Failed to save batch process logs", "error");
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedProcessRecordCount = useMemo(() => {
    if (!selectedProcessId) return 0;
    return recentRecords.filter((r) => String(r.process_step_id || "") === selectedProcessId).length;
  }, [recentRecords, selectedProcessId]);

  const issueCountInLogs = useMemo(
    () =>
      recentRecords.filter((r) => Boolean(r.has_issue) || Boolean(r.issue?.trim())).length,
    [recentRecords],
  );

  const filteredRecords = useMemo(() => {
    return recentRecords.filter((r) => {
      if (filterBySelectedProcess && selectedProcessId) {
        if (String(r.process_step_id || "") !== selectedProcessId) return false;
      }
      if (logFilter === "ISSUES") {
        return Boolean(r.has_issue) || Boolean(r.issue?.trim());
      }
      return true;
    });
  }, [recentRecords, filterBySelectedProcess, selectedProcessId, logFilter]);

  const latestRecord = recentRecords[0] || null;

  return (
    <div
      className={cn(
        "bg-white border border-stone-200 rounded-xl p-4 sm:p-5 shadow-2xs space-y-4",
        className,
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
        <div className="min-w-0">
          <h4 className="font-bold text-stone-900 text-sm">
            Actual Daily Log (Per Process)
          </h4>
          <p className="text-[11px] text-stone-500 truncate">
            {projectName ? `${projectName} · ` : ""}Required WOT + Process Step attribution
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {latestRecord && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              leftIcon={<RotateCcw className="w-3 h-3" />}
              onClick={() => handleDuplicateRecord(latestRecord)}
              title="Repeat last log entry"
            >
              Repeat Last
            </Button>
          )}
          <div className="inline-flex p-0.5 bg-stone-100 border border-stone-200 rounded-xl">
            <button
              type="button"
              onClick={() => setInputMode("QUICK")}
              className={cn(
                "px-2.5 py-1 text-[10.5px] font-bold rounded-lg transition-colors cursor-pointer",
                inputMode === "QUICK"
                  ? "bg-stone-900 text-white shadow-2xs"
                  : "text-stone-600 hover:text-stone-900",
              )}
            >
              Quick Entry
            </button>
            <button
              type="button"
              onClick={() => setInputMode("BATCH")}
              className={cn(
                "px-2.5 py-1 text-[10.5px] font-bold rounded-lg transition-colors cursor-pointer",
                inputMode === "BATCH"
                  ? "bg-stone-900 text-white shadow-2xs"
                  : "text-stone-600 hover:text-stone-900",
              )}
            >
              Batch Table
            </button>
          </div>
          <Button
            type="button"
            size="icon-xs"
            variant="secondary"
            onClick={fetchRecentAndRollup}
            disabled={isLoadingRecords}
            title="Refresh Logs and Roll-Up"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoadingRecords && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* Required WOT Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <div className="sm:col-span-8">
          <Select
            label="Target Work Order Ticket (WOT) *"
            value={selectedWotId}
            onChange={(e) => handleWotChange(e.target.value)}
          >
            {wots.length === 0 ? (
              <option value="">No active WOTs — create or release WOTs first</option>
            ) : (
              wots.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.display_wot_number || w.lot_number} ({w.status || "PLANNED"}) — Qty {w.qty}
                </option>
              ))
            )}
          </Select>
        </div>

        <div className="sm:col-span-4">
          {rollup && (
            <div className="h-9 px-3 rounded-xl bg-stone-50 border border-stone-200/80 flex items-center justify-between text-xs">
              <span className="text-stone-500 font-medium">Roll-Up</span>
              <span className="font-mono font-bold text-emerald-700">
                {rollup.project_progress_pct ?? 0}%
              </span>
            </div>
          )}
        </div>
      </div>

      {!selectedWotId ? (
        <EmptyState
          icon={<Clock />}
          title="Select a WOT Required"
          description="Choose a Work Order Ticket above to record process progress."
        />
      ) : (
        <>
          {/* Live Process Progress Cards Strip */}
          <ProcessProgressStrip
            steps={enrichedSteps}
            selectedProcessId={selectedProcessId}
            onSelectProcess={(pid) => {
              setSelectedProcessId(pid);
              if (onSelectStepId) onSelectStepId(pid);
            }}
            stationFilterId={stationFilterId}
            onChangeStationFilter={setStationFilterId}
          />

          {/* Input Suite: Quick Entry or Inline Batch Table */}
          {enrichedSteps.length > 0 && (
            <div className="pt-2 border-t border-stone-100">
              {inputMode === "BATCH" ? (
                <ProcessBatchTable
                  steps={enrichedSteps}
                  recordDate={recordDate}
                  onChangeRecordDate={setRecordDate}
                  isSubmitting={isSubmitting}
                  onSubmitBatch={handleSubmitBatch}
                />
              ) : (
                <form onSubmit={handleSubmit} className="space-y-3 text-xs text-stone-700">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-stone-500">
                      Target Step
                    </span>
                    {activeProcessStep && (
                      <span className="text-[11px] font-mono font-semibold text-stone-800 bg-stone-100 border border-stone-200 px-2 py-0.5 rounded-md">
                        #{activeProcessStep.step_sequence} · {activeProcessStep.process_name}
                        {activeProcessStep.station_name ? ` (${activeProcessStep.station_name})` : ""}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-4">
                      <Input
                        label="Report Date"
                        type="date"
                        leftIcon={<Calendar />}
                        value={recordDate}
                        onChange={(e) => setRecordDate(e.target.value)}
                        className="font-mono tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <Input
                        label="Progress (%)"
                        type="number"
                        min={0}
                        max={100}
                        step={5}
                        value={progressPct}
                        onChange={(e) => setProgressPct(e.target.value)}
                        placeholder={
                          activeProcessStep ? `${activeProcessStep.progress_pct}%` : "0 - 100"
                        }
                        className="font-mono tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-5 space-y-1">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-stone-500">
                        Presets
                      </span>
                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            { label: "+10%", val: "PLUS_10" as const },
                            { label: "25%", val: 25 },
                            { label: "50%", val: 50 },
                            { label: "75%", val: 75 },
                            { label: "100%", val: 100 },
                          ] as const
                        ).map((preset) => {
                          const isActive =
                            preset.val !== "PLUS_10" && progressPct === String(preset.val);
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => handleApplyProgressPreset(preset.val)}
                              className={cn(
                                "px-2 py-1.5 rounded-lg border text-[10.5px] font-mono font-bold cursor-pointer",
                                isActive
                                  ? "bg-stone-900 text-white border-stone-900"
                                  : "bg-stone-50 hover:bg-stone-100 text-stone-700 border-stone-200",
                              )}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Quick Activity Templates */}
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold text-stone-500 uppercase tracking-wider inline-flex items-center gap-1">
                      <Sparkles className="w-3 h-3" />
                      Quick Templates
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      {processActivityTemplates.map((tpl) => (
                        <button
                          key={tpl.label}
                          type="button"
                          onClick={() => {
                            setActivity((prev) =>
                              prev.trim() ? `${prev.trim()} ${tpl.text}` : tpl.text,
                            );
                            if (tpl.suggestedPct !== null) {
                              setProgressPct(String(tpl.suggestedPct));
                            }
                          }}
                          className="px-2 py-1 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-[10.5px] font-semibold text-stone-700 cursor-pointer"
                        >
                          + {tpl.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <Textarea
                    label="Daily Process Activity *"
                    value={activity}
                    onChange={(e) => setActivity(e.target.value)}
                    placeholder={
                      activeProcessStep
                        ? `Describe shift work on #${activeProcessStep.step_sequence} ${activeProcessStep.process_name}...`
                        : "Enter process activity..."
                    }
                    rows={2}
                    required
                  />

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-stone-600 uppercase tracking-wider">
                        Issue / Blocker (Optional)
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-rose-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={blockerFlag}
                          onChange={(e) => setBlockerFlag(e.target.checked)}
                          className="rounded border-rose-300 text-rose-600 focus:ring-rose-500"
                        />
                        <Flag className="w-3 h-3" />
                        Flag as Blocker
                      </label>
                    </div>
                    <Input
                      value={issue}
                      onChange={(e) => setIssue(e.target.value)}
                      placeholder="Describe any process issue or blocker..."
                    />
                  </div>

                  <Button
                    type="submit"
                    variant="primary"
                    fullWidth
                    isLoading={isSubmitting}
                    disabled={isSubmitting || !canSubmit}
                    leftIcon={<Send />}
                  >
                    {isSubmitting ? "Saving Process Log..." : "Save Process Log"}
                  </Button>
                </form>
              )}
            </div>
          )}

          {/* Process-Filtered Recent Floor Logs */}
          <div className="pt-3 border-t border-stone-100 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-stone-800 text-[10.5px] uppercase tracking-wider">
                WOT Process Logs ({recentRecords.length})
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {activeProcessStep && (
                  <div className="inline-flex p-0.5 bg-stone-100 border border-stone-200 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setFilterBySelectedProcess(false)}
                      className={cn(
                        "px-2 py-0.5 text-[10px] font-bold rounded cursor-pointer",
                        !filterBySelectedProcess
                          ? "bg-white text-stone-900 shadow-2xs"
                          : "text-stone-500 hover:text-stone-800",
                      )}
                    >
                      All Steps
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterBySelectedProcess(true)}
                      className={cn(
                        "px-2 py-0.5 text-[10px] font-bold rounded cursor-pointer",
                        filterBySelectedProcess
                          ? "bg-white text-stone-900 shadow-2xs"
                          : "text-stone-500 hover:text-stone-800",
                      )}
                    >
                      #{activeProcessStep.step_sequence} Only ({selectedProcessRecordCount})
                    </button>
                  </div>
                )}
                <div className="inline-flex p-0.5 bg-stone-100 border border-stone-200 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setLogFilter("ALL")}
                    className={cn(
                      "px-2 py-0.5 text-[10px] font-bold rounded cursor-pointer",
                      logFilter === "ALL"
                        ? "bg-white text-stone-900 shadow-2xs"
                        : "text-stone-500 hover:text-stone-800",
                    )}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setLogFilter("ISSUES")}
                    className={cn(
                      "px-2 py-0.5 text-[10px] font-bold rounded cursor-pointer",
                      logFilter === "ISSUES"
                        ? "bg-white text-amber-800 shadow-2xs"
                        : "text-stone-500 hover:text-stone-800",
                    )}
                  >
                    Issues ({issueCountInLogs})
                  </button>
                </div>
              </div>
            </div>

            {filteredRecords.length === 0 ? (
              <div className="p-4 bg-stone-50 border border-stone-200/70 rounded-lg text-center text-stone-400 text-xs">
                No daily logs match this filter yet.
              </div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {filteredRecords.map((rec) => {
                  const isBlocker = Boolean(rec.blocker_flag) || Boolean(rec.has_issue);
                  return (
                    <div
                      key={rec.id}
                      className={cn(
                        "p-2.5 rounded-lg border text-xs space-y-1 transition-all",
                        isBlocker
                          ? "bg-rose-50/70 border-rose-200 text-rose-950"
                          : "bg-stone-50 border-stone-200/80 text-stone-800",
                      )}
                    >
                      <div className="flex items-center justify-between gap-1.5 text-[10px] text-stone-500 font-mono flex-wrap">
                        <span className="font-semibold text-stone-700">
                          {rec.record_date} · {rec.reported_by || "Operator"}
                        </span>
                        <div className="flex items-center gap-1">
                          {(rec.process_name || rec.process_step_id) && (
                            <span className="px-1.5 py-0.5 rounded font-bold bg-stone-900 text-white">
                              {rec.process_step_sequence ? `#${rec.process_step_sequence} · ` : ""}
                              {rec.process_name || rec.process_step_id}
                            </span>
                          )}
                          {rec.progress_pct !== null && rec.progress_pct !== undefined && (
                            <span className="px-1.5 py-0.5 rounded font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {rec.progress_pct}%
                            </span>
                          )}
                          {isBlocker && (
                            <Badge variant="danger" size="sm">
                              BLOCKER
                            </Badge>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDuplicateRecord(rec)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-stone-200 bg-white hover:bg-stone-100 text-[10px] font-sans font-semibold text-stone-700 cursor-pointer"
                            title="Duplicate log into form"
                          >
                            <Copy className="w-2.5 h-2.5" />
                            Duplicate
                          </button>
                        </div>
                      </div>
                      <div className="text-xs leading-snug">{rec.activity}</div>
                      {rec.issue && (
                        <div className="text-[11px] text-rose-700 italic pt-0.5 border-t border-rose-200/60 mt-1 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>{rec.issue}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
