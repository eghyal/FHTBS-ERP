import { useState, useCallback, useEffect, useRef } from "react";
import type { BoPStepRow } from "@/features/production/components/bopTypes";

interface BopHistorySnapshot {
  steps: BoPStepRow[];
  label: string;
  timestamp: number;
}

const MAX_HISTORY_DEPTH = 30;

function cloneSteps(steps: BoPStepRow[]): BoPStepRow[] {
  return steps.map((s) => ({
    ...s,
    predecessor_ids: Array.isArray(s.predecessor_ids)
      ? [...s.predecessor_ids]
      : [],
    alternative_machine_ids: Array.isArray(s.alternative_machine_ids)
      ? [...s.alternative_machine_ids]
      : undefined,
    qc_parameters: Array.isArray(s.qc_parameters)
      ? s.qc_parameters.map((q) => ({ ...q }))
      : undefined,
    bom_allocations: Array.isArray(s.bom_allocations)
      ? s.bom_allocations.map((a) => ({ ...a }))
      : undefined,
    procurement_summary: s.procurement_summary
      ? { ...s.procurement_summary }
      : s.procurement_summary,
  }));
}

export interface UseBopHistoryOptions {
  enabled: boolean;
  onStepsRestored?: (action: "UNDO" | "REDO", label: string) => void;
}

/**
 * Deterministic Undo/Redo history stack for BOP routing edits (30-step depth).
 * Automatically binds Ctrl+Z / Cmd+Z (Undo) and Ctrl+Shift+Z / Ctrl+Y (Redo)
 * while safely ignoring active text inputs, textareas, and select elements.
 */
export function useBopHistory({
  enabled,
  onStepsRestored,
}: UseBopHistoryOptions) {
  const [steps, setStepsRaw] = useState<BoPStepRow[]>([]);
  const [past, setPast] = useState<BopHistorySnapshot[]>([]);
  const [future, setFuture] = useState<BopHistorySnapshot[]>([]);

  const stepsRef = useRef<BoPStepRow[]>(steps);
  stepsRef.current = steps;

  const lastCommitMetaRef = useRef<{ key: string; ts: number } | null>(null);
  const onStepsRestoredRef = useRef(onStepsRestored);
  onStepsRestoredRef.current = onStepsRestored;

  const resetHistory = useCallback((initialSteps: BoPStepRow[]) => {
    const cloned = cloneSteps(initialSteps);
    stepsRef.current = cloned;
    setStepsRaw(cloned);
    setPast([]);
    setFuture([]);
    lastCommitMetaRef.current = null;
  }, []);

  /**
   * Commits a state mutation to `steps` and records an undo snapshot.
   * Optional `coalesceKey` merges rapid keystrokes on the same field within 800ms
   * into a single undo step so typing a process name doesn't flood history.
   */
  const commitSteps = useCallback(
    (
      updater: BoPStepRow[] | ((prev: BoPStepRow[]) => BoPStepRow[]),
      label = "Edit Routing",
      coalesceKey?: string,
    ) => {
      const prevSteps = stepsRef.current;
      const nextSteps =
        typeof updater === "function" ? updater(prevSteps) : updater;

      const now = Date.now();
      const lastMeta = lastCommitMetaRef.current;
      const shouldCoalesce =
        Boolean(coalesceKey) &&
        lastMeta !== null &&
        lastMeta.key === coalesceKey &&
        now - lastMeta.ts < 800;

      if (!shouldCoalesce) {
        setPast((p) => [
          ...p.slice(-(MAX_HISTORY_DEPTH - 1)),
          { steps: cloneSteps(prevSteps), label, timestamp: now },
        ]);
      }

      lastCommitMetaRef.current = coalesceKey
        ? { key: coalesceKey, ts: now }
        : null;
      setFuture([]);
      stepsRef.current = nextSteps;
      setStepsRaw(nextSteps);
    },
    [],
  );

  const undo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const target = prevPast[prevPast.length - 1];
      const currentSnapshot: BopHistorySnapshot = {
        steps: cloneSteps(stepsRef.current),
        label: target.label,
        timestamp: Date.now(),
      };
      setFuture((prevFuture) => [
        ...prevFuture.slice(-(MAX_HISTORY_DEPTH - 1)),
        currentSnapshot,
      ]);
      const restored = cloneSteps(target.steps);
      stepsRef.current = restored;
      setStepsRaw(restored);
      lastCommitMetaRef.current = null;
      onStepsRestoredRef.current?.("UNDO", target.label);
      return prevPast.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const target = prevFuture[prevFuture.length - 1];
      const currentSnapshot: BopHistorySnapshot = {
        steps: cloneSteps(stepsRef.current),
        label: target.label,
        timestamp: Date.now(),
      };
      setPast((prevPast) => [
        ...prevPast.slice(-(MAX_HISTORY_DEPTH - 1)),
        currentSnapshot,
      ]);
      const restored = cloneSteps(target.steps);
      stepsRef.current = restored;
      setStepsRaw(restored);
      lastCommitMetaRef.current = null;
      onStepsRestoredRef.current?.("REDO", target.label);
      return prevFuture.slice(0, -1);
    });
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      const isMod = e.ctrlKey || e.metaKey;
      if (!isMod) return;

      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        if (past.length > 0) {
          e.preventDefault();
          undo();
        }
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        if (future.length > 0) {
          e.preventDefault();
          redo();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, past.length, future.length, undo, redo]);

  return {
    steps,
    stepsRef,
    setStepsDirect: setStepsRaw,
    commitSteps,
    resetHistory,
    undo,
    redo,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undoCount: past.length,
    redoCount: future.length,
  };
}
