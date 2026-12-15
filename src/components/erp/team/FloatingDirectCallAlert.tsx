import React, { useEffect, useRef, useState } from "react";
import {
  Phone,
  PhoneOff,
  Video,
  GripHorizontal,
  Volume2,
  VolumeX,
  Check,
  X,
} from "lucide-react";
import { cn } from "@/utils/format";
import { UserAvatar } from "@/components/shared/UserAvatar";
import { useNowSec } from "@/hooks/useNow";
import type {
  IncomingDirectCall,
  OutgoingDirectCall,
} from "./teamTypes";

interface FloatingDirectCallAlertProps {
  incomingCall: IncomingDirectCall | null;
  outgoingCall: OutgoingDirectCall | null;
  responding: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onCancelOutgoing: () => void;
}

export const FloatingDirectCallAlert: React.FC<FloatingDirectCallAlertProps> = ({
  incomingCall,
  outgoingCall,
  responding,
  onAccept,
  onDecline,
  onCancelOutgoing,
}) => {
  const activeAlert = incomingCall || outgoingCall;
  const isIncoming = Boolean(incomingCall);
  const nowSec = useNowSec();

  const [ringMuted, setRingMuted] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number }>(() => {
    const w = typeof window !== "undefined" ? window.innerWidth : 1280;
    return {
      x: Math.max(16, w - 376),
      y: 24,
    };
  });
  const dragOffsetRef = useRef<{ dx: number; dy: number } | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingPosRef = useRef<{ x: number; y: number } | null>(null);

  const secondsLeft = activeAlert
    ? Math.max(0, Math.ceil(activeAlert.expiresAtMs / 1000 - nowSec))
    : 45;

  // Subtle Web Audio API ringtone (incoming) or ringback tone (outgoing)
  useEffect(() => {
    if (!activeAlert || ringMuted) return;

    let audioCtx: AudioContext | null = null;
    let timerId: number | null = null;
    let cancelled = false;

    const playCycle = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        if (!audioCtx) {
          const Ctx = window.AudioContext || (window as any).webkitAudioContext;
          if (!Ctx) return;
          audioCtx = new Ctx();
        }
        if (audioCtx.state === "suspended") {
          audioCtx.resume().catch(() => {});
        }
        const now = audioCtx.currentTime;
        const notes = isIncoming ? [587.33, 739.99, 880] : [440, 480];
        notes.forEach((freq, idx) => {
          if (!audioCtx) return;
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = "sine";
          osc.frequency.value = freq;
          const start = now + (isIncoming ? idx * 0.14 : 0);
          const dur = isIncoming ? 0.22 : 0.45;
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.exponentialRampToValueAtTime(isIncoming ? 0.08 : 0.04, start + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(start);
          osc.stop(start + dur + 0.02);
        });
      } catch {
        // Ignore audio autoplay block until user gesture
      }
    };

    const delayMs = isIncoming ? 2400 : 3200;
    const schedule = () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      timerId = window.setTimeout(() => {
        timerId = null;
        if (cancelled) return;
        playCycle();
        schedule();
      }, delayMs);
    };

    const onVis = () => {
      if (document.hidden) {
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
      } else if (timerId === null && !cancelled) {
        schedule();
      }
    };

    document.addEventListener("visibilitychange", onVis);
    playCycle();
    schedule();

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
      if (timerId !== null) window.clearTimeout(timerId);
      audioCtx?.close().catch(() => {});
    };
  }, [activeAlert?.callId, isIncoming, ringMuted]);

  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
      }
    };
  }, []);

  if (!activeAlert) return null;

  const peer = isIncoming ? activeAlert.caller : activeAlert.callee;
  const isVoiceOnly = activeAlert.mode === "DIRECT_CALL";

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    dragOffsetRef.current = {
      dx: e.clientX - position.x,
      dy: e.clientY - position.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragOffsetRef.current) return;
    const maxX = Math.max(16, window.innerWidth - 360);
    const maxY = Math.max(16, window.innerHeight - 190);
    pendingPosRef.current = {
      x: Math.min(maxX, Math.max(12, e.clientX - dragOffsetRef.current.dx)),
      y: Math.min(maxY, Math.max(12, e.clientY - dragOffsetRef.current.dy)),
    };
    if (dragRafRef.current === null) {
      dragRafRef.current = window.requestAnimationFrame(() => {
        dragRafRef.current = null;
        if (pendingPosRef.current) {
          setPosition(pendingPosRef.current);
        }
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragOffsetRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  return (
    <div
      style={{ left: `${position.x}px`, top: `${position.y}px` }}
      className="fixed z-[110] w-[348px] max-w-[calc(100vw-24px)] bg-white border border-stone-200/95 rounded-2xl shadow-2xl overflow-hidden select-none animate-in fade-in slide-in-from-top-2 duration-200"
      role="dialog"
      aria-label={isIncoming ? "Incoming direct call" : "Outgoing direct call"}
    >
      {/* Draggable Header Strip */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="px-3.5 py-2 bg-stone-50 border-b border-stone-200/80 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing"
      >
        <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
          <GripHorizontal className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          <span
            className={cn(
              "font-semibold uppercase tracking-wide shrink-0",
              isIncoming ? "text-emerald-700" : "text-stone-700",
            )}
          >
            {isIncoming ? "Incoming Call" : "Ringing"}
          </span>
          <span className="text-stone-300" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-stone-600 truncate">
            {isVoiceOnly ? (
              <>
                <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
                Voice Only
              </>
            ) : (
              <>
                <Video className="w-3 h-3 text-stone-700 shrink-0" />
                Direct Meeting
              </>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[10.5px] font-mono tabular-nums text-stone-400">
            {secondsLeft}s
          </span>
          <button
            type="button"
            onClick={() => setRingMuted((m) => !m)}
            className="p-1 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 transition-colors cursor-pointer"
            title={ringMuted ? "Unmute ringtone" : "Mute ringtone"}
          >
            {ringMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Peer Profile & Call Actions */}
      <div className="p-4 space-y-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0">
            <UserAvatar
              src={peer.avatarUrl}
              name={peer.name}
              username={peer.username}
              size="lg"
              rounded="2xl"
              className="w-12 h-12 shadow-sm"
              fallbackClassName="bg-stone-900 text-white border-stone-800"
            />
            <span
              className={cn(
                "absolute -bottom-1 -right-1 w-5 h-5 rounded-full border-2 border-white flex items-center justify-center text-white shadow-xs",
                isVoiceOnly ? "bg-emerald-600" : "bg-stone-800",
              )}
            >
              {isVoiceOnly ? <Phone className="w-2.5 h-2.5" /> : <Video className="w-2.5 h-2.5" />}
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <h4 className="text-sm font-bold text-stone-900 truncate leading-snug">
              {peer.name}
            </h4>
            <p className="text-[11.5px] text-stone-500 truncate mt-0.5">
              <span className="font-mono">@{peer.username}</span>
              {peer.department && (
                <>
                  <span className="mx-1.5 text-stone-300" aria-hidden="true">·</span>
                  <span>{peer.department}</span>
                </>
              )}
            </p>
            <p className="text-[11px] font-medium text-stone-600 mt-1">
              {isIncoming
                ? isVoiceOnly
                  ? "Calling you (Audio only)"
                  : "Inviting you to a direct video meeting"
                : isVoiceOnly
                  ? "Calling · Audio only..."
                  : "Ringing · Direct video..."}
            </p>
          </div>
        </div>

        {isIncoming ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={responding}
              onClick={onDecline}
              className="h-9 px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              Decline
            </button>
            <button
              type="button"
              disabled={responding}
              onClick={onAccept}
              className="h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Check className="w-3.5 h-3.5" />
              {responding ? "Connecting..." : "Accept"}
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={responding}
            onClick={onCancelOutgoing}
            className="w-full h-9 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <PhoneOff className="w-3.5 h-3.5" />
            {responding ? "Cancelling..." : "Cancel Call"}
          </button>
        )}
      </div>
    </div>
  );
};
