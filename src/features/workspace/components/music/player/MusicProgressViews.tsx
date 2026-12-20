import React, { useState, useEffect, useMemo, useRef, useCallback, memo } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Loader2 } from "lucide-react";
import { cn } from "@/utils/format";
import { useMusicProgressControl } from "@/shared/contexts/MusicPlayerContext";
import { formatTrackTime, type MusicTrack } from "@/features/workspace/components/music/musicTypes";

export const CompactProgressCaption = memo(function CompactProgressCaption({
  trackDurationSec,
}: {
  trackDurationSec?: number;
}) {
  const { subscribeProgress, getProgressSnapshot } = useMusicProgressControl();
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    let active = true;

    const syncDom = () => {
      const el = spanRef.current;
      if (!el) return;
      const snap = getProgressSnapshot();
      const totalDuration = snap.detectedDurationSec > 0 ? snap.detectedDurationSec : trackDurationSec || 0;
      if (totalDuration <= 0) {
        el.style.display = "none";
        return;
      }
      el.style.display = "";
      el.textContent = `· ${formatTrackTime(snap.currentPositionSec)} / ${formatTrackTime(totalDuration)}`;
    };

    const scheduleLoop = () => {
      if (!active) return;
      syncDom();
      const snap = getProgressSnapshot();
      if (snap.isActivelyTicking && typeof document !== "undefined" && !document.hidden) {
        rafId = window.requestAnimationFrame(scheduleLoop);
      } else {
        rafId = 0;
      }
    };

    const kick = () => {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
      scheduleLoop();
    };

    kick();
    const unsub = subscribeProgress(kick);
    const onVisibility = () => {
      if (!document.hidden) kick();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      unsub();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [subscribeProgress, getProgressSnapshot, trackDurationSec]);

  return (
    <span
      ref={spanRef}
      style={{ display: trackDurationSec && trackDurationSec > 0 ? undefined : "none" }}
      className="font-mono text-[10.5px] tabular-nums text-stone-500 dark:text-stone-400 whitespace-nowrap shrink-0"
    />
  );
});

export const CompactBottomProgressBar = memo(function CompactBottomProgressBar({
  expanded,
  track,
}: {
  expanded: boolean;
  track: MusicTrack | null;
}) {
  const { subscribeProgress, getProgressSnapshot } = useMusicProgressControl();
  const fillRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    let active = true;

    const syncDom = () => {
      const el = fillRef.current;
      if (!el) return;
      const snap = getProgressSnapshot();
      const totalDuration = snap.detectedDurationSec > 0 ? snap.detectedDurationSec : track?.durationSec || 0;
      const ratio =
        track && totalDuration > 0
          ? Math.max(0, Math.min(1, snap.currentPositionSec / totalDuration))
          : 0;
      el.style.transform = `scaleX(${ratio})`;
    };

    const scheduleLoop = () => {
      if (!active) return;
      syncDom();
      const snap = getProgressSnapshot();
      if (snap.isActivelyTicking && typeof document !== "undefined" && !document.hidden) {
        rafId = window.requestAnimationFrame(scheduleLoop);
      } else {
        rafId = 0;
      }
    };

    const kick = () => {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
      scheduleLoop();
    };

    kick();
    const unsub = subscribeProgress(kick);
    const onVisibility = () => {
      if (!document.hidden) kick();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      unsub();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [subscribeProgress, getProgressSnapshot, track]);

  return (
    <div
      className={cn(
        "absolute inset-x-0 bottom-0 h-1 bg-stone-200/80 dark:bg-stone-800 transition-opacity duration-150 pointer-events-none",
        expanded ? "opacity-0" : "opacity-100",
      )}
    >
      <div
        ref={fillRef}
        className="tophub-progress-fill absolute inset-0 bg-[#1c1917] dark:bg-[#f5f5f4] origin-left will-change-transform"
        style={{ transform: "scaleX(0)" }}
      />
    </div>
  );
});

export const ExpandedProgressScrubber = memo(function ExpandedProgressScrubber({
  track,
  isHost,
  onSeekTo,
}: {
  track: MusicTrack | null;
  isHost: boolean;
  onSeekTo: (sec: number) => void;
}) {
  const { subscribeProgress, getProgressSnapshot } = useMusicProgressControl();
  const [hasDuration, setHasDuration] = useState(() => Boolean(track && (track.durationSec || 0) > 0));
  const curTimeRef = useRef<HTMLSpanElement | null>(null);
  const totalTimeRef = useRef<HTMLSpanElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const knobTrackRef = useRef<HTMLDivElement | null>(null);
  const rangeInputRef = useRef<HTMLInputElement | null>(null);
  const isDraggingRef = useRef(false);
  const totalDurRef = useRef(track?.durationSec || 0);

  useEffect(() => {
    setHasDuration(Boolean(track && (track.durationSec || 0) > 0));
  }, [track]);

  useEffect(() => {
    let rafId = 0;
    let active = true;

    const syncDom = () => {
      const snap = getProgressSnapshot();
      const totalDuration = snap.detectedDurationSec > 0 ? snap.detectedDurationSec : track?.durationSec || 0;
      totalDurRef.current = totalDuration;
      if (track && totalDuration > 0) {
        setHasDuration((prev) => (prev ? prev : true));
      }

      const ratio =
        track && totalDuration > 0
          ? Math.max(0, Math.min(1, snap.currentPositionSec / totalDuration))
          : 0;
      const pct = ratio * 100;

      if (curTimeRef.current) {
        curTimeRef.current.textContent = formatTrackTime(snap.currentPositionSec);
      }
      if (totalTimeRef.current) {
        totalTimeRef.current.textContent = totalDuration > 0 ? formatTrackTime(totalDuration) : "0:00";
      }
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${ratio})`;
      }
      if (knobTrackRef.current) {
        knobTrackRef.current.style.transform = `translate3d(${pct}%, 0, 0)`;
      }
      if (rangeInputRef.current && !isDraggingRef.current && totalDuration > 0) {
        const floorDur = Math.max(1, Math.floor(totalDuration));
        rangeInputRef.current.max = String(floorDur);
        rangeInputRef.current.value = String(Math.min(Math.floor(snap.currentPositionSec), floorDur));
      }
    };

    const scheduleLoop = () => {
      if (!active) return;
      syncDom();
      const snap = getProgressSnapshot();
      if (snap.isActivelyTicking && typeof document !== "undefined" && !document.hidden) {
        rafId = window.requestAnimationFrame(scheduleLoop);
      } else {
        rafId = 0;
      }
    };

    const kick = () => {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
      scheduleLoop();
    };

    kick();
    const unsub = subscribeProgress(kick);
    const onVisibility = () => {
      if (!document.hidden) kick();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      unsub();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [subscribeProgress, getProgressSnapshot, track]);

  const handleScrub = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const totalDuration = totalDurRef.current;
      if (!track || totalDuration <= 0) return;
      const nextSec = Number(e.target.value);
      if (Number.isFinite(nextSec)) {
        const ratio = Math.max(0, Math.min(1, nextSec / totalDuration));
        if (curTimeRef.current) curTimeRef.current.textContent = formatTrackTime(nextSec);
        if (fillRef.current) fillRef.current.style.transform = `scaleX(${ratio})`;
        if (knobTrackRef.current) knobTrackRef.current.style.transform = `translate3d(${ratio * 100}%, 0, 0)`;
        onSeekTo(nextSec);
      }
    },
    [track, onSeekTo],
  );

  return (
    <div className="h-[14px] flex items-center gap-2">
      <span
        ref={curTimeRef}
        className="font-mono text-[10px] tabular-nums font-medium text-stone-500 dark:text-stone-300 shrink-0 w-7"
      >
        0:00
      </span>
      <div className="group/scrubber relative flex-1 h-3 flex items-center">
        <div className="tophub-slider-track relative w-full h-[3px] rounded-full bg-stone-200/90 dark:bg-stone-800 overflow-hidden">
          <div
            ref={fillRef}
            className="tophub-slider-fill w-full h-full bg-stone-500 dark:bg-stone-400 rounded-full origin-left will-change-transform"
            style={{ transform: "scaleX(0)" }}
          />
        </div>
        {track && hasDuration && (
          <>
            <div
              ref={knobTrackRef}
              className="pointer-events-none absolute inset-y-0 inset-x-0 will-change-transform"
              style={{ transform: "translate3d(0%, 0, 0)" }}
            >
              <div className="tophub-slider-point absolute top-1/2 left-0 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-[#1c1917] dark:bg-[#f5f5f4] ring-1.5 ring-white dark:ring-stone-900 shadow-xs transition-transform duration-150 group-hover/scrubber:scale-125" />
            </div>
            {isHost && (
              <input
                ref={rangeInputRef}
                type="range"
                min={0}
                max={Math.max(1, Math.floor(track?.durationSec || 1))}
                defaultValue={0}
                onPointerDown={() => {
                  isDraggingRef.current = true;
                }}
                onPointerUp={() => {
                  isDraggingRef.current = false;
                }}
                onBlur={() => {
                  isDraggingRef.current = false;
                }}
                onChange={handleScrub}
                aria-label="Seek track progress"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            )}
          </>
        )}
      </div>
      <span
        ref={totalTimeRef}
        className="font-mono text-[10px] tabular-nums text-stone-400 shrink-0 w-7 text-right"
      >
        {track?.durationSec && track.durationSec > 0 ? formatTrackTime(track.durationSec) : "0:00"}
      </span>
    </div>
  );
});

export interface SyncedLyricLine {
  timeSec: number;
  text: string;
}

function findLyricIndex(lines: SyncedLyricLine[] | null | undefined, posSec: number): number {
  if (!lines || lines.length === 0) return -1;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (posSec + 0.35 >= lines[i].timeSec) {
      idx = i;
    } else {
      break;
    }
  }
  return idx;
}

export const MusicLyricsPanel = memo(function MusicLyricsPanel({
  track,
  lyrics,
  loadingLyrics,
  isHost,
  onSeekTo,
}: {
  track: MusicTrack | null;
  lyrics: { synced?: SyncedLyricLine[] | null; plain?: string | null };
  loadingLyrics: boolean;
  isHost: boolean;
  onSeekTo: (sec: number) => void;
}) {
  const { subscribeProgress, getProgressSnapshot } = useMusicProgressControl();
  const [activeLyricIndex, setActiveLyricIndex] = useState<number>(() =>
    findLyricIndex(lyrics.synced, getProgressSnapshot().currentPositionSec),
  );
  const activeLyricRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const syncIndex = () => {
      const next = findLyricIndex(lyrics.synced, getProgressSnapshot().currentPositionSec);
      setActiveLyricIndex((prev) => (prev === next ? prev : next));
    };

    syncIndex();
    const unsub = subscribeProgress(syncIndex);
    if (!lyrics.synced || lyrics.synced.length === 0) {
      return unsub;
    }

    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (!getProgressSnapshot().isActivelyTicking) return;
      syncIndex();
    }, 200);

    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, [lyrics.synced, subscribeProgress, getProgressSnapshot]);

  const visibleSyncedLyrics = useMemo(() => {
    if (!lyrics.synced || lyrics.synced.length === 0) return [];
    const start = activeLyricIndex <= 0 ? 0 : activeLyricIndex - 1;
    const end =
      activeLyricIndex < 0
        ? Math.min(lyrics.synced.length, 4)
        : Math.min(lyrics.synced.length, activeLyricIndex + 4);
    return lyrics.synced.slice(start, end).map((line, offset) => ({
      line,
      index: start + offset,
      relativePos:
        activeLyricIndex < 0 ? offset + 1 : start + offset - activeLyricIndex,
    }));
  }, [lyrics.synced, activeLyricIndex]);

  useEffect(() => {
    if (activeLyricRef.current) {
      activeLyricRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [activeLyricIndex]);

  return (
    <motion.div
      key="tab-lyrics"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.16 }}
      data-music-scrollable="true"
      className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-lg p-2.5 flex-1 min-h-0 overflow-y-auto"
    >
      {!track ? (
        <div className="h-full flex items-center justify-center text-xs text-stone-400">
          Play an online track to view synced lyrics
        </div>
      ) : loadingLyrics ? (
        <div className="h-full flex items-center justify-center gap-2 text-xs text-stone-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Fetching lyrics...</span>
        </div>
      ) : visibleSyncedLyrics.length > 0 ? (
        <div className="min-h-full flex flex-col justify-center items-center gap-1.5 text-center py-1">
          <AnimatePresence initial={false} mode="popLayout">
            {visibleSyncedLyrics.map(({ line, index, relativePos }) => {
              const isCurrentLine = index === activeLyricIndex;
              const isPrevLine = relativePos < 0;
              const isNextFirst = relativePos === 1;
              return (
                <motion.div
                  key={`${line.timeSec}-${index}`}
                  layout="position"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{
                    duration: 0.22,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  ref={isCurrentLine ? activeLyricRef : null}
                  onClick={() => isHost && onSeekTo(line.timeSec)}
                  className={cn(
                    "transition-colors duration-200 px-2.5 py-0.5 rounded max-w-full leading-snug",
                    isHost ? "cursor-pointer" : "cursor-default",
                    isCurrentLine
                      ? "text-[13.5px] font-bold text-stone-900 dark:text-stone-100"
                      : isPrevLine
                        ? "text-[11px] text-stone-400/80 dark:text-stone-500 hover:text-stone-600"
                        : isNextFirst
                          ? "text-[12px] font-medium text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100"
                          : "text-[11px] text-stone-400 dark:text-stone-500 hover:text-stone-600",
                  )}
                >
                  {line.text}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      ) : lyrics.plain ? (
        <pre className="whitespace-pre-wrap font-sans text-[11.5px] text-stone-600 dark:text-stone-300 leading-relaxed text-center">
          {lyrics.plain}
        </pre>
      ) : (
        <div className="h-full flex items-center justify-center text-xs text-stone-400">
          No synced lyrics found for "{track.title}"
        </div>
      )}
    </motion.div>
  );
});
