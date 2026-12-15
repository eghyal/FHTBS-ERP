import React, { useEffect, useRef } from "react";
import { retainGlobalClock, useClockStore } from "@/stores/clockStore";

const LIVE_CLOCK_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const HEADER_CLOCK_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function formatLiveClockWib(date: Date): string {
  const parts = LIVE_CLOCK_FORMATTER.formatToParts(date);
  let year = "";
  let month = "";
  let day = "";
  let hour = "";
  let minute = "";
  let second = "";
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === "year") year = p.value;
    else if (p.type === "month") month = p.value;
    else if (p.type === "day") day = p.value;
    else if (p.type === "hour") hour = p.value;
    else if (p.type === "minute") minute = p.value;
    else if (p.type === "second") second = p.value;
  }
  return `${year}-${month}-${day} ${hour}:${minute}:${second} WIB`;
}

export const LiveClock = React.memo(function LiveClock() {
  const spanRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const release = retainGlobalClock();
    const writeTime = (ms: number) => {
      if (spanRef.current) {
        spanRef.current.textContent = formatLiveClockWib(new Date(ms));
      }
    };

    writeTime(useClockStore.getState().nowMs);
    let lastSec = useClockStore.getState().nowSec;
    const unsub = useClockStore.subscribe((state) => {
      if (state.nowSec !== lastSec) {
        lastSec = state.nowSec;
        writeTime(state.nowMs);
      }
    });

    return () => {
      unsub();
      release();
    };
  }, []);

  return (
    <span
      ref={spanRef}
      className="text-[10px] text-stone-300 font-mono tabular-nums tracking-tighter"
    />
  );
});

export const HeaderClock = React.memo(function HeaderClock() {
  const spanRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const release = retainGlobalClock();
    const writeTime = (ms: number) => {
      if (spanRef.current) {
        spanRef.current.textContent = HEADER_CLOCK_FORMATTER.format(new Date(ms));
      }
    };

    writeTime(useClockStore.getState().nowMs);
    let lastSec = useClockStore.getState().nowSec;
    const unsub = useClockStore.subscribe((state) => {
      if (state.nowSec !== lastSec) {
        lastSec = state.nowSec;
        writeTime(state.nowMs);
      }
    });

    return () => {
      unsub();
      release();
    };
  }, []);

  return (
    <span ref={spanRef} className="font-mono tabular-nums text-stone-600">
      --:--:--
    </span>
  );
});
