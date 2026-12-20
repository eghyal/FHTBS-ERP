import React, { useMemo, memo } from "react";
import { motion } from "motion/react";
import { Infinity as InfinityIcon, Loader2, Shuffle, X } from "lucide-react";
import { cn } from "@/utils/format";
import type { HydratedMusicRoomState, MusicTrack } from "@/features/workspace/components/music/musicTypes";
import { TrackThumbnail } from "./MusicSharedUI";

interface MusicQueuePanelProps {
  activeRoom: HydratedMusicRoomState | null;
  track: MusicTrack | null;
  isHost: boolean;
  hostDisplayLabel: string;
  reshufflingNext: boolean;
  onToggleAutoplay: () => void;
  onClearQueue: () => void;
  onBrowseMusic: () => void;
  onReshuffleNextTrack: () => void;
  onSelectQueuedTrack: (trackId: string) => void;
  onRemoveFromQueue: (trackId: string) => void;
}

export const MusicQueuePanel = memo(function MusicQueuePanel({
  activeRoom,
  track,
  isHost,
  hostDisplayLabel,
  reshufflingNext,
  onToggleAutoplay,
  onClearQueue,
  onBrowseMusic,
  onReshuffleNextTrack,
  onSelectQueuedTrack,
  onRemoveFromQueue,
}: MusicQueuePanelProps) {
  const queueWindow = useMemo(() => {
    const queue = activeRoom?.queue || [];
    if (queue.length === 0) {
      return {
        prev: [] as Array<{ track: MusicTrack; queueIndex: number }>,
        current: null as { track: MusicTrack; queueIndex: number } | null,
        next: null as { track: MusicTrack; queueIndex: number } | null,
      };
    }
    const curIdx = track?.id ? queue.findIndex((q) => q.id === track.id) : -1;
    if (curIdx >= 0) {
      const start = Math.max(0, curIdx - 3);
      const prev = queue.slice(start, curIdx).map((item, offset) => ({
        track: item,
        queueIndex: start + offset,
      }));
      const current = { track: queue[curIdx], queueIndex: curIdx };
      const next =
        curIdx + 1 < queue.length
          ? { track: queue[curIdx + 1], queueIndex: curIdx + 1 }
          : null;
      return { prev, current, next };
    }
    return {
      prev: [],
      current: null,
      next: { track: queue[0], queueIndex: 0 },
    };
  }, [activeRoom?.queue, track?.id]);

  return (
    <motion.div
      key="tab-queue"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.16 }}
      className="space-y-1.5 flex-1 min-h-0 flex flex-col"
    >
      <div className="flex items-center justify-between gap-2 text-[10.5px] text-stone-500 shrink-0">
        <span className="truncate">Queue</span>
        <div className="flex items-center gap-2 shrink-0">
          {activeRoom && (
            <button
              type="button"
              disabled={!isHost}
              onClick={onToggleAutoplay}
              aria-pressed={activeRoom.autoplayEnabled}
              title={!isHost ? `Only room host (${hostDisplayLabel}) can change autoplay` : undefined}
              className={cn(
                "text-[10.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap",
                activeRoom.autoplayEnabled
                  ? "text-stone-900 dark:text-stone-100"
                  : "text-stone-400 hover:text-stone-600 dark:hover:text-stone-300",
              )}
            >
              <InfinityIcon className="w-3 h-3" />
              <span>{activeRoom.autoplayEnabled ? "Autoplay On" : "Autoplay Off"}</span>
            </button>
          )}
          {isHost && activeRoom && activeRoom.queue.length > 0 && (
            <button
              type="button"
              onClick={onClearQueue}
              className="text-[10.5px] font-semibold text-stone-500 hover:text-red-600 cursor-pointer whitespace-nowrap shrink-0"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div
        data-music-scrollable="true"
        className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-lg flex-1 min-h-0 overflow-y-auto divide-y divide-stone-200/70 dark:divide-stone-800"
      >
        {!activeRoom || activeRoom.queue.length === 0 ? (
          <div className="h-full px-4 flex flex-col items-center justify-center gap-1.5 text-center">
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              {isHost
                ? "Queue is empty"
                : `Waiting for host (${hostDisplayLabel}) to queue tracks`}
            </p>
            {isHost && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={onBrowseMusic}
                  className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 underline underline-offset-2 cursor-pointer"
                >
                  Browse music
                </button>
                <button
                  type="button"
                  disabled={reshufflingNext}
                  onClick={onReshuffleNextTrack}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer disabled:opacity-45"
                >
                  {reshufflingNext ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Shuffle className="w-3 h-3" />
                  )}
                  <span>Suggest next</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {queueWindow.prev.map(({ track: qTrack, queueIndex }) => (
              <div
                key={qTrack.id || `prev-${qTrack.externalId}-${queueIndex}`}
                className="px-2.5 py-1.5 flex items-center gap-2 opacity-70 hover:opacity-100 hover:bg-stone-50 dark:hover:bg-stone-800/40 transition-colors"
              >
                <span className="w-7 text-left font-mono text-[9.5px] uppercase tracking-tight text-stone-400 shrink-0">
                  Prev
                </span>
                <TrackThumbnail src={qTrack.artworkUrl} alt={qTrack.title} size="sm" />
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => isHost && qTrack.id && onSelectQueuedTrack(qTrack.id)}
                  title={!isHost ? `Only room host (${hostDisplayLabel}) can switch tracks` : "Play previous track"}
                  className={cn(
                    "min-w-0 flex-1 text-left",
                    isHost ? "cursor-pointer" : "cursor-default",
                  )}
                >
                  <p className="text-[11px] font-medium text-stone-700 dark:text-stone-300 truncate">
                    {qTrack.title}
                  </p>
                  <p className="text-[10px] text-stone-400 truncate">{qTrack.artist}</p>
                </button>
                {isHost && qTrack.id && (
                  <button
                    type="button"
                    onClick={() => onRemoveFromQueue(qTrack.id!)}
                    className="w-5 h-5 rounded inline-flex items-center justify-center text-stone-400 hover:text-red-600 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer shrink-0"
                    title="Remove from queue"
                    aria-label={`Remove ${qTrack.title}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}

            {queueWindow.current && (
              <div
                key={queueWindow.current.track.id || `cur-${queueWindow.current.queueIndex}`}
                className="px-2.5 py-1.5 flex items-center gap-2 bg-stone-100/90 dark:bg-stone-800/80"
              >
                <span className="w-7 text-left font-mono text-[9.5px] font-bold uppercase tracking-tight text-emerald-700 dark:text-emerald-400 shrink-0">
                  Now
                </span>
                <TrackThumbnail
                  src={queueWindow.current.track.artworkUrl}
                  alt={queueWindow.current.track.title}
                  size="sm"
                />
                <div className="min-w-0 flex-1 text-left">
                  <p className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                    {queueWindow.current.track.title}
                  </p>
                  <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate">
                    {queueWindow.current.track.artist} ·{" "}
                    {queueWindow.current.track.addedBy || "system"}
                  </p>
                </div>
                {isHost && queueWindow.current.track.id && (
                  <button
                    type="button"
                    onClick={() => onRemoveFromQueue(queueWindow.current!.track.id!)}
                    className="w-5 h-5 rounded inline-flex items-center justify-center text-stone-400 hover:text-red-600 hover:bg-stone-200/70 dark:hover:bg-stone-700 cursor-pointer shrink-0"
                    title="Remove current track"
                    aria-label={`Remove ${queueWindow.current.track.title}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            {queueWindow.next ? (
              <div
                key={queueWindow.next.track.id || `next-${queueWindow.next.queueIndex}`}
                className="px-2.5 py-1.5 flex items-center gap-2 hover:bg-stone-50 dark:hover:bg-stone-800/40 transition-colors"
              >
                <span className="w-7 text-left font-mono text-[9.5px] font-semibold uppercase tracking-tight text-stone-500 dark:text-stone-400 shrink-0">
                  Next
                </span>
                <TrackThumbnail
                  src={queueWindow.next.track.artworkUrl}
                  alt={queueWindow.next.track.title}
                  size="sm"
                />
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() =>
                    isHost &&
                    queueWindow.next?.track.id &&
                    onSelectQueuedTrack(queueWindow.next.track.id)
                  }
                  title={!isHost ? `Only room host (${hostDisplayLabel}) can switch tracks` : "Play next track now"}
                  className={cn(
                    "min-w-0 flex-1 text-left",
                    isHost ? "cursor-pointer" : "cursor-default",
                  )}
                >
                  <p className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                    {queueWindow.next.track.title}
                  </p>
                  <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate">
                    {queueWindow.next.track.artist} · {queueWindow.next.track.addedBy || "system"}
                  </p>
                </button>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    disabled={!isHost || reshufflingNext}
                    onClick={onReshuffleNextTrack}
                    title={!isHost ? `Only room host (${hostDisplayLabel}) can reshuffle next track` : "Reshuffle next track"}
                    aria-label="Reshuffle next track"
                    className="w-6 h-6 rounded inline-flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                  >
                    {reshufflingNext ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Shuffle className="w-3 h-3" />
                    )}
                  </button>
                  {isHost && queueWindow.next.track.id && (
                    <button
                      type="button"
                      onClick={() => onRemoveFromQueue(queueWindow.next!.track.id!)}
                      className="w-5 h-5 rounded inline-flex items-center justify-center text-stone-400 hover:text-red-600 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer shrink-0"
                      title="Remove from queue"
                      aria-label={`Remove ${queueWindow.next.track.title}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10.5px] text-stone-400 dark:text-stone-500">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 text-left font-mono text-[9.5px] uppercase tracking-tight shrink-0">
                    Next
                  </span>
                  <span className="truncate">
                    {activeRoom.autoplayEnabled
                      ? "Autoplay picks next track automatically"
                      : "End of queue"}
                  </span>
                </div>
                {isHost && (
                  <button
                    type="button"
                    disabled={reshufflingNext}
                    onClick={onReshuffleNextTrack}
                    title="Discover & stage next track"
                    aria-label="Discover next track"
                    className="w-6 h-6 rounded inline-flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    {reshufflingNext ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Shuffle className="w-3 h-3" />
                    )}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </motion.div>
  );
});
