import React, { useEffect, useState, memo } from "react";
import { Circle, Mic } from "lucide-react";
import { cn } from "@/utils/format";
import { formatClockDuration } from "../teamTypes";

export class MicLevelEmitter {
  private value = 0;
  private listeners = new Set<(val: number) => void>();

  emit(next: number) {
    if (next === this.value) return;
    this.value = next;
    this.listeners.forEach((listener) => listener(next));
  }

  getValue(): number {
    return this.value;
  }

  subscribe(listener: (val: number) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const CallDurationClock = memo(function CallDurationClock({
  startedAtMs,
  active,
  fallbackText,
  className,
}: {
  startedAtMs?: number | null;
  active: boolean;
  fallbackText?: string;
  className?: string;
}) {
  const [elapsedSec, setElapsedSec] = useState(() =>
    active && startedAtMs ? Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)) : 0,
  );

  useEffect(() => {
    if (!active) {
      setElapsedSec(0);
      return;
    }
    const baseMs = startedAtMs || Date.now();
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [active, startedAtMs]);

  if (!active && fallbackText) {
    return <span className={className}>{fallbackText}</span>;
  }

  return <span className={className}>{formatClockDuration(elapsedSec)}</span>;
});

export const RecordingTimerBadge = memo(function RecordingTimerBadge({
  active,
  startedAtMs,
  className,
}: {
  active: boolean;
  startedAtMs: number;
  className?: string;
}) {
  const [recordingSec, setRecordingSec] = useState(0);

  useEffect(() => {
    if (!active) {
      setRecordingSec(0);
      return;
    }
    const baseMs = startedAtMs || Date.now();
    const update = () => {
      setRecordingSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [active, startedAtMs]);

  if (!active) return null;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-rose-600 font-semibold font-mono tabular-nums shrink-0",
        className,
      )}
    >
      <Circle className="w-2 h-2 fill-rose-600 text-rose-600" />
      REC {formatClockDuration(recordingSec)}
    </span>
  );
});

export const LobbyMicMeterBar = memo(function LobbyMicMeterBar({
  emitter,
  enabled,
}: {
  emitter: MicLevelEmitter;
  enabled: boolean;
}) {
  const [level, setLevel] = useState(() => (enabled ? emitter.getValue() : 0));

  useEffect(() => {
    if (!enabled) {
      setLevel(0);
      return;
    }
    setLevel(emitter.getValue());
    return emitter.subscribe(setLevel);
  }, [emitter, enabled]);

  return (
    <div className="flex items-center gap-2.5">
      <span className="text-[11px] font-medium text-stone-500 w-14 shrink-0">
        Mic Level
      </span>
      <div className="flex-1 h-1.5 bg-stone-100 rounded-full overflow-hidden">
        <div
          className={cn(
            "h-full transition-all duration-75",
            level > 75 ? "bg-emerald-600" : "bg-stone-800",
          )}
          style={{ width: `${level}%` }}
        />
      </div>
      <span className="text-[11px] font-mono tabular-nums text-stone-500 w-8 text-right">
        {level}%
      </span>
    </div>
  );
});

export const VoiceMicMeterBar = memo(function VoiceMicMeterBar({
  emitter,
  audioEnabled,
}: {
  emitter: MicLevelEmitter;
  audioEnabled: boolean;
}) {
  const [level, setLevel] = useState(() => (audioEnabled ? emitter.getValue() : 0));

  useEffect(() => {
    if (!audioEnabled) {
      setLevel(0);
      return;
    }
    setLevel(emitter.getValue());
    return emitter.subscribe(setLevel);
  }, [emitter, audioEnabled]);

  const isLocalSpeaking = level > 18 && audioEnabled;

  return (
    <>
      <div className="flex items-center justify-between gap-2 text-[10.5px] text-stone-500">
        <span className="inline-flex items-center gap-1.5">
          <Mic
            className={cn(
              "w-3 h-3",
              isLocalSpeaking ? "text-emerald-600" : "text-stone-400",
            )}
          />
          {audioEnabled ? "Your Mic Active" : "Your Mic Muted"}
        </span>
        <span className="font-mono tabular-nums">{level}%</span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-stone-100 overflow-hidden">
        <div
          className={cn(
            "h-full transition-all duration-75 rounded-full",
            audioEnabled ? "bg-emerald-600" : "bg-stone-300",
          )}
          style={{ width: `${audioEnabled ? level : 0}%` }}
        />
      </div>
    </>
  );
});
