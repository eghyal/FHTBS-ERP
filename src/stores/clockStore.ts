import { create } from "zustand";

interface ClockState {
  nowMs: number;
  nowSec: number;
  minuteBucket: number;
  todayIso: string;
  jakartaDateStr: string;
  tick: () => void;
}

const jakartaDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jakarta",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function computeClockSnapshot(ms: number) {
  const sec = Math.floor(ms / 1000);
  const minuteBucket = Math.floor(sec / 60);
  const todayIso = new Date(ms).toISOString().slice(0, 10);
  let jakartaDateStr = todayIso;
  try {
    jakartaDateStr = jakartaDateFormatter.format(new Date(ms));
  } catch {
    // fallback to UTC ISO date
  }
  return { nowMs: ms, nowSec: sec, minuteBucket, todayIso, jakartaDateStr };
}

const initialSnapshot = computeClockSnapshot(Date.now());

export const useClockStore = create<ClockState>((set, get) => ({
  ...initialSnapshot,
  tick: () => {
    const ms = Date.now();
    const sec = Math.floor(ms / 1000);
    const prev = get();
    if (sec === prev.nowSec) return;
    const minuteBucket = Math.floor(sec / 60);
    if (minuteBucket === prev.minuteBucket) {
      set({ nowMs: ms, nowSec: sec });
      return;
    }
    set(computeClockSnapshot(ms));
  },
}));

let globalTimerId: number | null = null;
let subscriberCount = 0;
let visBound = false;

function handleVisibilityChange() {
  if (typeof document === "undefined") return;
  if (document.hidden) {
    if (globalTimerId !== null) {
      window.clearInterval(globalTimerId);
      globalTimerId = null;
    }
  } else {
    useClockStore.getState().tick();
    ensureTimerRunning();
  }
}

function ensureTimerRunning() {
  if (typeof window === "undefined") return;
  if (typeof document !== "undefined" && document.hidden) return;
  if (globalTimerId !== null) return;
  globalTimerId = window.setInterval(() => {
    if (typeof document !== "undefined" && document.hidden) return;
    useClockStore.getState().tick();
  }, 1000);
}

export function retainGlobalClock(): () => void {
  if (typeof window === "undefined") return () => {};
  subscriberCount += 1;
  if (!visBound && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
    visBound = true;
  }
  useClockStore.getState().tick();
  ensureTimerRunning();

  return () => {
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount === 0) {
      if (globalTimerId !== null) {
        window.clearInterval(globalTimerId);
        globalTimerId = null;
      }
      if (visBound && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        visBound = false;
      }
    }
  };
}
