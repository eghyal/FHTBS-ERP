import React, { useMemo, useState } from "react";
import { AlertTriangle, Check, Send, Sparkles } from "lucide-react";
import { Badge, Button, Input } from "@/shared/ui/index";
import { cn } from "@/utils/format";
import type { BatchDailyRecordItem } from "./types";
import type { EnrichedProcessStep } from "./ProcessProgressStrip";

interface BatchDraftRow {
  progressPct: string;
  activity: string;
  hasIssue: boolean;
  issue: string;
}

interface ProcessBatchTableProps {
  steps: EnrichedProcessStep[];
  recordDate: string;
  onChangeRecordDate: (val: string) => void;
  isSubmitting: boolean;
  onSubmitBatch: (entries: BatchDailyRecordItem[]) => Promise<boolean>;
}

const QUICK_ROW_ACTIVITY = [
  { label: "Setup OK", text: (name: string) => `Setup & preparation completed for ${name}.` },
  { label: "In Progress", text: (name: string) => `${name} running smoothly on schedule.` },
  { label: "Done 100%", text: (name: string) => `Completed ${name} 100%, verified & ready for next step.` },
];

export function ProcessBatchTable({
  steps,
  recordDate,
  onChangeRecordDate,
  isSubmitting,
  onSubmitBatch,
}: ProcessBatchTableProps) {
  const [drafts, setDrafts] = useState<Record<string, BatchDraftRow>>({});

  const updateRow = (stepId: string, patch: Partial<BatchDraftRow>) => {
    setDrafts((prev) => {
      const current = prev[stepId] || {
        progressPct: "",
        activity: "",
        hasIssue: false,
        issue: "",
      };
      return {
        ...prev,
        [stepId]: { ...current, ...patch },
      };
    });
  };

  const readyEntries = useMemo<BatchDailyRecordItem[]>(() => {
    const out: BatchDailyRecordItem[] = [];
    for (const step of steps) {
      const draft = drafts[step.id];
      if (!draft || !draft.activity.trim()) continue;
      const pct =
        draft.progressPct.trim() !== "" && Number.isFinite(Number(draft.progressPct))
          ? Math.max(0, Math.min(100, Number(draft.progressPct)))
          : null;
      out.push({
        process_step_id: step.id,
        station_id: step.station_id,
        progress_pct: pct,
        blocker_flag: draft.hasIssue || Boolean(draft.issue.trim()),
        record_date: recordDate,
        activity: draft.activity.trim(),
        issue: draft.issue.trim() || undefined,
      });
    }
    return out;
  }, [steps, drafts, recordDate]);

  const handleApplyQuickRow = (step: EnrichedProcessStep, presetIdx: number) => {
    const preset = QUICK_ROW_ACTIVITY[presetIdx];
    if (!preset) return;
    updateRow(step.id, {
      activity: preset.text(step.process_name),
      progressPct:
        presetIdx === 2
          ? "100"
          : presetIdx === 1
            ? String(Math.min(100, Math.max(50, step.progress_pct + 25)))
            : String(Math.max(10, step.progress_pct)),
    });
  };

  const handleFillActiveOrIncomplete = () => {
    const targets = steps.filter((s) => s.is_wot_current || s.progress_pct < 100);
    if (targets.length === 0) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const s of targets.slice(0, 3)) {
        if (next[s.id]?.activity?.trim()) continue;
        next[s.id] = {
          progressPct: String(Math.min(100, s.progress_pct + 25)),
          activity: `Processed ${s.process_name} batch shift work.`,
          hasIssue: false,
          issue: "",
        };
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readyEntries.length === 0) return;
    const ok = await onSubmitBatch(readyEntries);
    if (ok) {
      setDrafts({});
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {/* Batch Controls Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-stone-50 border border-stone-200/80 rounded-xl px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-stone-600">
            Batch Date
          </span>
          <input
            type="date"
            value={recordDate}
            onChange={(e) => onChangeRecordDate(e.target.value)}
            required
            className="h-8 px-2.5 rounded-lg border border-stone-200 bg-white text-xs font-mono tabular-nums text-stone-900"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="secondary"
            size="xs"
            leftIcon={<Sparkles className="w-3 h-3" />}
            onClick={handleFillActiveOrIncomplete}
          >
            Pre-fill Active Steps
          </Button>
          {Object.keys(drafts).length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setDrafts({})}
            >
              Clear Drafts
            </Button>
          )}
        </div>
      </div>

      {/* Multi-Process Grid Rows */}
      <div className="space-y-2 max-h-[440px] overflow-y-auto pr-0.5">
        {steps.map((step) => {
          const draft = drafts[step.id] || {
            progressPct: "",
            activity: "",
            hasIssue: false,
            issue: "",
          };
          const isReady = Boolean(draft.activity.trim());
          return (
            <div
              key={step.id}
              className={cn(
                "rounded-xl border p-3 transition-colors space-y-2",
                isReady
                  ? "bg-emerald-50/30 border-emerald-300"
                  : "bg-white border-stone-200/90",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono tabular-nums text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-stone-100 text-stone-800 border border-stone-200">
                    #{step.step_sequence}
                  </span>
                  <span className="text-xs font-bold text-stone-900 truncate">
                    {step.process_name}
                  </span>
                  {step.station_name && (
                    <span className="text-[10.5px] text-stone-500 truncate">
                      · {step.station_name}
                    </span>
                  )}
                  {step.is_wot_current && (
                    <Badge variant="info" size="sm">
                      Active
                    </Badge>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[10.5px] font-mono tabular-nums text-stone-500">
                    Now: {step.progress_pct}%
                  </span>
                  {QUICK_ROW_ACTIVITY.map((preset, idx) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => handleApplyQuickRow(step, idx)}
                      className="px-2 py-0.5 rounded-md border border-stone-200 bg-stone-50 hover:bg-stone-100 text-[10px] font-semibold text-stone-700 cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                <div className="sm:col-span-3 flex items-center gap-1">
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    placeholder={`${step.progress_pct}%`}
                    value={draft.progressPct}
                    onChange={(e) => updateRow(step.id, { progressPct: e.target.value })}
                    className="font-mono tabular-nums text-xs h-8"
                  />
                  <button
                    type="button"
                    onClick={() => updateRow(step.id, { progressPct: "100" })}
                    title="Set 100%"
                    className={cn(
                      "h-8 px-2 rounded-lg border text-[10.5px] font-mono font-bold cursor-pointer shrink-0",
                      draft.progressPct === "100"
                        ? "bg-emerald-600 text-white border-emerald-600"
                        : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
                    )}
                  >
                    100%
                  </button>
                </div>

                <div className="sm:col-span-7">
                  <Input
                    placeholder={`Log activity for ${step.process_name}...`}
                    value={draft.activity}
                    onChange={(e) => updateRow(step.id, { activity: e.target.value })}
                    className="text-xs h-8"
                  />
                </div>

                <div className="sm:col-span-2 flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateRow(step.id, { hasIssue: !draft.hasIssue })
                    }
                    className={cn(
                      "h-8 px-2.5 rounded-lg border text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer",
                      draft.hasIssue || draft.issue.trim()
                        ? "bg-rose-50 text-rose-700 border-rose-200"
                        : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50",
                    )}
                  >
                    <AlertTriangle className="w-3 h-3" />
                    Issue
                  </button>
                  {isReady && (
                    <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                  )}
                </div>
              </div>

              {(draft.hasIssue || draft.issue.trim()) && (
                <Input
                  placeholder="Describe blocker / issue for this process step..."
                  value={draft.issue}
                  onChange={(e) => updateRow(step.id, { issue: e.target.value })}
                  className="text-xs h-8 border-rose-200 bg-rose-50/40"
                />
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-stone-200/80">
        <span className="text-[11px] text-stone-500">
          Only rows with activity text ({readyEntries.length}) will be submitted.
        </span>
        <Button
          type="submit"
          variant="primary"
          size="md"
          isLoading={isSubmitting}
          disabled={isSubmitting || readyEntries.length === 0}
          leftIcon={<Send />}
        >
          Save {readyEntries.length || ""} Process Log{readyEntries.length === 1 ? "" : "s"}
        </Button>
      </div>
    </form>
  );
}
