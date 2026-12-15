import { useEffect, useRef, useState, useCallback } from "react";
import { retainGlobalClock, useClockStore } from "@/stores/clockStore";

/**
 * Subscribes to the global 1s clock (auto-pauses when document.hidden).
 * Optionally pass a selector to avoid re-renders unless the derived slice changes.
 */
export function useNow(): number;
export function useNow<T>(selector: (nowMs: number) => T): T;
export function useNow<T>(selector?: (nowMs: number) => T): number | T {
  useEffect(() => retainGlobalClock(), []);
  return useClockStore((state) =>
    selector ? selector(state.nowMs) : state.nowMs,
  );
}

/**
 * Subscribes to whole-second epoch ticks (pauses when tab hidden).
 */
export function useNowSec(): number {
  useEffect(() => retainGlobalClock(), []);
  return useClockStore((state) => state.nowSec);
}

/**
 * Subscribes to minute-bucket updates only (1 re-render per minute max).
 */
export function useMinuteBucket(): number {
  useEffect(() => retainGlobalClock(), []);
  return useClockStore((state) => state.minuteBucket);
}

/**
 * Subscribes to YYYY-MM-DD UTC ISO date string; updates only on midnight rollover.
 */
export function useTodayIso(): string {
  useEffect(() => retainGlobalClock(), []);
  return useClockStore((state) => state.todayIso);
}

/**
 * Subscribes to YYYY-MM-DD Asia/Jakarta date string; updates only on midnight rollover.
 */
export function useJakartaTodayStr(): string {
  useEffect(() => retainGlobalClock(), []);
  return useClockStore((state) => state.jakartaDateStr);
}

/**
 * Visibility-aware recursive setTimeout interval that pauses cleanly when the tab is hidden
 * and triggers immediately on return if due.
 */
export function useVisibilityInterval(
  callback: () => void,
  delayMs: number | null,
  options?: { runImmediately?: boolean },
): void {
  const savedCb = useRef(callback);
  savedCb.current = callback;
  const runImmediately = options?.runImmediately ?? false;

  useEffect(() => {
    if (delayMs === null || delayMs <= 0) return;

    let timerId: number | null = null;
    let cancelled = false;

    const scheduleNext = () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      timerId = window.setTimeout(() => {
        timerId = null;
        if (cancelled) return;
        if (typeof document === "undefined" || !document.hidden) {
          savedCb.current();
          scheduleNext();
        }
      }, delayMs);
    };

    const onVisibility = () => {
      if (typeof document === "undefined") return;
      if (document.hidden) {
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
      } else if (timerId === null && !cancelled) {
        scheduleNext();
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }

    if (runImmediately) {
      savedCb.current();
    }
    scheduleNext();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [delayMs, runImmediately]);
}

/**
 * Standard 300ms (configurable) value debouncer for search & filter inputs.
 */
export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);

  return debounced;
}

/**
 * Standard debounced callback wrapper that cleans up pending timers on unmount.
 */
export function useDebouncedCallback<Args extends any[]>(
  callback: (...args: Args) => void,
  delayMs = 300,
): (...args: Args) => void {
  const cbRef = useRef(callback);
  cbRef.current = callback;
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  return useCallback(
    (...args: Args) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        cbRef.current(...args);
      }, delayMs);
    },
    [delayMs],
  );
}
