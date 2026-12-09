import React, { memo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  Gauge,
  Undo2,
  Redo2,
  ShieldAlert,
} from "lucide-react";
import type {
  BopCpmAnalysisResult,
  BopValidationIssue,
  BopValidationResult,
} from "@/utils/bopGraphUtils";
import { cn } from "@/utils/format";

interface BopCpmAndValidationStripProps {
  cpm: BopCpmAnalysisResult;
  validation: BopValidationResult;
  highlightCpm: boolean;
  onToggleHighlightCpm: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  onUndo: () => void;
  onRedo: () => void;
  isEditable: boolean;
  hasUnsavedChanges: boolean;
  onFocusNode: (nodeId: string) => void;
  onOpenStations: () => void;
}

export const BopCpmAndValidationStrip = memo<BopCpmAndValidationStripProps>(
  ({
    cpm,
    validation,
    highlightCpm,
    onToggleHighlightCpm,
    canUndo,
    canRedo,
    undoCount,
    redoCount,
    onUndo,
    onRedo,
    isEditable,
    hasUnsavedChanges,
    onFocusNode,
    onOpenStations,
  }) => {
    const [showIssuesList, setShowIssuesList] = useState(false);

    const handleIssueClick = (issue: BopValidationIssue) => {
      if (issue.code === "NO_STATIONS") {
        onOpenStations();
        return;
      }
      if (issue.nodeId) {
        onFocusNode(issue.nodeId);
      }
    };

    const blockingCount = validation.errors.length;

    return (
      <div className="bg-white dark:bg-stone-900 border border-stone-200/90 dark:border-stone-800 rounded-2xl overflow-hidden">
        <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          {/* Left: Live CPM & Bottleneck Engineering Telemetry */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <div className="flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
              <span className="text-stone-500 dark:text-stone-400 font-medium">
                CPM Path:
              </span>
              <span className="font-mono tabular-nums font-bold text-stone-900 dark:text-stone-100">
                {cpm.criticalPathMinutes}m
              </span>
            </div>

            <span className="text-stone-300 dark:text-stone-700" aria-hidden="true">
              ·
            </span>

            <div className="flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="text-stone-500 dark:text-stone-400 font-medium">
                Bottleneck:
              </span>
              {cpm.bottleneckStepId ? (
                <button
                  type="button"
                  onClick={() => onFocusNode(cpm.bottleneckStepId!)}
                  className="font-mono tabular-nums font-bold text-amber-800 dark:text-amber-300 hover:underline truncate max-w-[200px]"
                  title="Jump to bottleneck step"
                >
                  {cpm.bottleneckStepName} ({cpm.bottleneckStepMinutes}m)
                </button>
              ) : (
                <span className="font-mono text-stone-400 dark:text-stone-500">
                  —
                </span>
              )}
            </div>

            <span className="text-stone-300 dark:text-stone-700" aria-hidden="true">
              ·
            </span>

            <div className="flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400 shrink-0" />
              <span className="text-stone-500 dark:text-stone-400 font-medium">
                Line Balance:
              </span>
              <span
                className={cn(
                  "font-mono tabular-nums font-bold",
                  cpm.lineBalancingEfficiencyPct >= 80
                    ? "text-emerald-700 dark:text-emerald-400"
                    : cpm.lineBalancingEfficiencyPct >= 60
                      ? "text-amber-700 dark:text-amber-400"
                      : "text-rose-700 dark:text-rose-400",
                )}
              >
                {cpm.lineBalancingEfficiencyPct}%
              </span>
              {cpm.bottleneckStationName && (
                <span className="font-mono tabular-nums text-[11px] text-stone-500 dark:text-stone-400 hidden sm:inline">
                  ({cpm.bottleneckStationName} · {cpm.bottleneckStationMinutes}m stn)
                </span>
              )}
            </div>
          </div>

          {/* Right: Controls (CPM Highlight Toggle, Undo/Redo, Strict Gate Status) */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Undo / Redo */}
            {isEditable && (
              <div className="inline-flex items-center rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/70 p-0.5">
                <button
                  type="button"
                  onClick={onUndo}
                  disabled={!canUndo}
                  title={`Undo (Ctrl+Z)${undoCount > 0 ? ` — ${undoCount} step(s)` : ""}`}
                  className={cn(
                    "inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap",
                    canUndo
                      ? "text-stone-800 dark:text-stone-200 hover:bg-white dark:hover:bg-stone-700"
                      : "text-stone-400 dark:text-stone-600 cursor-not-allowed",
                  )}
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Undo</span>
                  {undoCount > 0 && (
                    <span className="font-mono tabular-nums text-[10px] opacity-70">
                      {undoCount}
                    </span>
                  )}
                </button>
                <div className="w-px h-4 bg-stone-200 dark:bg-stone-700 mx-0.5" />
                <button
                  type="button"
                  onClick={onRedo}
                  disabled={!canRedo}
                  title={`Redo (Ctrl+Shift+Z)${redoCount > 0 ? ` — ${redoCount} step(s)` : ""}`}
                  className={cn(
                    "inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap",
                    canRedo
                      ? "text-stone-800 dark:text-stone-200 hover:bg-white dark:hover:bg-stone-700"
                      : "text-stone-400 dark:text-stone-600 cursor-not-allowed",
                  )}
                >
                  <Redo2 className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Redo</span>
                </button>
              </div>
            )}

            {/* Toggle CPM & Bottleneck Canvas Highlight */}
            <button
              type="button"
              onClick={onToggleHighlightCpm}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap shrink-0",
                highlightCpm
                  ? "bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border-rose-300 dark:border-rose-800"
                  : "bg-stone-50 dark:bg-stone-800 text-stone-600 dark:text-stone-300 border-stone-200 dark:border-stone-700 hover:text-stone-900 dark:hover:text-stone-100",
              )}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{highlightCpm ? "CPM Overlay: ON" : "CPM Overlay: OFF"}</span>
            </button>

            {/* Unsaved indicator */}
            {hasUnsavedChanges && (
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                Unsaved edits
              </span>
            )}

            {/* Strict Pre-Flight Readiness Status */}
            {blockingCount === 0 ? (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold whitespace-nowrap">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Engineering Gate Ready</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowIssuesList((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-[11px] font-semibold hover:bg-rose-100 dark:hover:bg-rose-950/80 transition-colors whitespace-nowrap"
              >
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span className="font-mono tabular-nums">
                  {blockingCount} Blocking Gate Issue{blockingCount > 1 ? "s" : ""}
                </span>
                {showIssuesList ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Blocking Validation Issues Drawer */}
        {blockingCount > 0 && showIssuesList && (
          <div className="px-4 py-3 border-t border-rose-200/80 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-rose-900 dark:text-rose-200">
              <span>
                Strict BOP Engineering Gate — resolve all items below before Submit or PIN Authorization:
              </span>
              <span className="font-mono tabular-nums text-rose-700 dark:text-rose-300">
                {blockingCount} error(s)
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
              {validation.errors.map((err, idx) => (
                <button
                  key={`${err.code}-${err.nodeId || err.bomId || idx}`}
                  type="button"
                  onClick={() => handleIssueClick(err)}
                  className="flex items-start gap-2 text-left px-2.5 py-1.5 rounded-lg bg-white dark:bg-stone-900 border border-rose-200/80 dark:border-rose-900/70 hover:border-rose-400 dark:hover:border-rose-600 transition-colors text-xs"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span className="text-stone-800 dark:text-stone-200 leading-snug">
                    {err.message}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  },
);

BopCpmAndValidationStrip.displayName = "BopCpmAndValidationStrip";
