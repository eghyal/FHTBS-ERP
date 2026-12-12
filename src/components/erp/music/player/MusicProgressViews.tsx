import React, { useEffect, useMemo, useRef, useCallback, memo } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Loader2 } from "lucide-react";
import { cn } from "@/utils/format";
import { useMusicProgress } from "@/contexts/MusicPlayerContext";
import { formatTrackTime, type MusicTrack } from "@/components/erp/music/musicTypes";

export const CompactProgressCaption = memo(function CompactProgressCaption({
  trackDurationSec,
}: {
  trackDurationSec?: number;
}) {
  const { currentPositionSec, detectedDurationSec } = useMusicProgress();
  const totalDuration = detectedDurationSec > 0 ? detectedDurationSec : trackDurationSec || 0;
  if (totalDuration <= 0) return null;

  return (
    <span className="font-mono text-[10.5px] tabular-nums text-stone-500 dark:text-stone-400 whitespace-nowrap shrink-0">
      · {formatTrackTime(currentPositionSec)} / {formatTrackTime(totalDuration)}
    </span>
  );
});

export const CompactBottomProgressBar = memo(function CompactBottomProgressBar({
  expanded,
  track,
}: {
  expanded: boolean;
  track: MusicTrack | null;
}) {
  const { currentPositionSec, detectedDurationSec } = useMusicProgress();
  const totalDuration = detectedDurationSec > 0 ? detectedDurationSec : track?.durationSec || 0;
  const progressPct =
    track && totalDuration > 0
      ? Math.max(0, Math.min(100, (currentPositionSec / totalDuration) * 100))
      : 0;

  return (
    <div
      className={cn(
        "absolute inset-x-0 bottom-0 h-1 bg-stone-200/80 dark:bg-stone-800 transition-opacity duration-150 pointer-events-none",
        expanded ? "opacity-0" : "opacity-100",
      )}
    >
      <div
        className="tophub-progress-fill absolute inset-y-0 left-0 bg-[#1c1917] dark:bg-[#f5f5f4] transition-[width] duration-200"
        style={{ width: `${progressPct}%` }}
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
  const { currentPositionSec, detectedDurationSec } = useMusicProgress();
  const totalDuration = useMemo(() => {
    const tDur = track?.durationSec || 0;
    return detectedDurationSec > 0 ? detectedDurationSec : tDur;
  }, [track?.durationSec, detectedDurationSec]);

  const progressPct = useMemo(() => {
    if (!track || totalDuration <= 0) return 0;
    return Math.max(0, Math.min(100, (currentPositionSec / totalDuration) * 100));
  }, [track, currentPositionSec, totalDuration]);

  const handleScrub = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!track || totalDuration <= 0) return;
      const nextSec = Number(e.target.value);
      if (Number.isFinite(nextSec)) {
        onSeekTo(nextSec);
      }
    },
    [track, totalDuration, onSeekTo],
  );

  return (
    <div className="h-[14px] flex items-center gap-2">
      <span className="font-mono text-[10px] tabular-nums font-medium text-stone-500 dark:text-stone-300 shrink-0 w-7">
        {formatTrackTime(currentPositionSec)}
      </span>
      <div className="group/scrubber relative flex-1 h-3 flex items-center">
        <div className="tophub-slider-track relative w-full h-[3px] rounded-full bg-stone-200/90 dark:bg-stone-800 overflow-hidden">
          <div
            className="tophub-slider-fill h-full bg-stone-500 dark:bg-stone-400 transition-[width] duration-150 rounded-full"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        {track && totalDuration > 0 && (
          <>
            <div
              className="tophub-slider-point pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-[#1c1917] dark:bg-[#f5f5f4] ring-1.5 ring-white dark:ring-stone-900 shadow-xs transition-[left,transform] duration-150 group-hover/scrubber:scale-125"
              style={{ left: `${progressPct}%` }}
            />
            {isHost && (
              <input
                type="range"
                min={0}
                max={Math.max(1, Math.floor(totalDuration))}
                value={Math.min(
                  Math.floor(currentPositionSec),
                  Math.floor(totalDuration),
                )}
                onChange={handleScrub}
                aria-label="Seek track progress"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            )}
          </>
        )}
      </div>
      <span className="font-mono text-[10px] tabular-nums text-stone-400 shrink-0 w-7 text-right">
        {totalDuration > 0 ? formatTrackTime(totalDuration) : "0:00"}
      </span>
    </div>
  );
});

export interface SyncedLyricLine {
  timeSec: number;
  text: string;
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
  const { currentPositionSec } = useMusicProgress();
  const activeLyricRef = useRef<HTMLDivElement | null>(null);

  const activeLyricIndex = useMemo(() => {
    if (!lyrics.synced || lyrics.synced.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.synced.length; i++) {
      if (currentPositionSec + 0.35 >= lyrics.synced[i].timeSec) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [lyrics.synced, currentPositionSec]);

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
