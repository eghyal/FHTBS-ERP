import React, { useState, useEffect, useRef, useCallback, memo } from "react";
import { motion } from "motion/react";
import { Search, Loader2, X, Heart } from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useToast } from "@/shared/contexts/ToastContext";
import { cn } from "@/utils/format";
import { formatTrackTime, type MusicTrack } from "@/features/workspace/components/music/musicTypes";
import { TrackThumbnail } from "./MusicSharedUI";

const TRENDING_PRESET_LABEL = "Trending ID & Global";
const PRESET_QUERIES = [
  TRENDING_PRESET_LABEL,
  "Lofi Hip Hop",
  "Jazz Coffee",
  "Acoustic Focus",
];

interface MusicSearchPanelProps {
  expanded: boolean;
  isHost: boolean;
  hostDisplayLabel: string;
  likedKeySet: Set<string>;
  onToggleLikeTrack: (track: MusicTrack) => void;
  onSelectTrackForPlaylist: (track: MusicTrack) => void;
  onPlayNextTrack: (track: MusicTrack) => void;
  onAddToQueue: (track: MusicTrack) => void;
  onPlayTrackNow: (track: MusicTrack) => void;
}

export const MusicSearchPanel = memo(function MusicSearchPanel({
  expanded,
  isHost,
  hostDisplayLabel,
  likedKeySet,
  onToggleLikeTrack,
  onSelectTrackForPlaylist,
  onPlayNextTrack,
  onAddToQueue,
  onPlayTrackNow,
}: MusicSearchPanelProps) {
  const { showToast } = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<MusicTrack[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [previewResults, setPreviewResults] = useState<MusicTrack[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewHighlightIdx, setPreviewHighlightIdx] = useState(-1);

  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewSeqRef = useRef(0);
  const suppressNextPreviewRef = useRef(false);

  useEffect(() => {
    if (!expanded) {
      setPreviewOpen(false);
      return;
    }

    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      previewAbortRef.current?.abort();
      previewSeqRef.current += 1;
      setPreviewResults([]);
      setPreviewLoading(false);
      setPreviewOpen(false);
      setPreviewHighlightIdx(-1);
      return;
    }

    if (suppressNextPreviewRef.current) {
      suppressNextPreviewRef.current = false;
      return;
    }

    const seq = ++previewSeqRef.current;
    setPreviewLoading(true);
    const controller = new AbortController();
    previewAbortRef.current?.abort();
    previewAbortRef.current = controller;

    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch(
          `/api/music/search?q=${encodeURIComponent(trimmed)}&mode=preview&limit=7`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted || previewSeqRef.current !== seq) return;
        if (res.ok && res.data?.success && Array.isArray(res.data.tracks)) {
          setPreviewResults(res.data.tracks);
          setPreviewOpen(true);
          setPreviewHighlightIdx(-1);
        } else {
          setPreviewResults([]);
        }
      } catch {
        if (!controller.signal.aborted && previewSeqRef.current === seq) {
          setPreviewResults([]);
        }
      } finally {
        if (!controller.signal.aborted && previewSeqRef.current === seq) {
          setPreviewLoading(false);
        }
      }
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, expanded]);

  useEffect(() => {
    if (!previewOpen) return;
    const handleOutsideMouseDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setPreviewOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideMouseDown);
    return () => document.removeEventListener("mousedown", handleOutsideMouseDown);
  }, [previewOpen]);

  const executeSearch = useCallback(
    async (queryOverride?: string) => {
      const q = (queryOverride ?? searchQuery).trim();
      if (!q) return;
      suppressNextPreviewRef.current = true;
      previewAbortRef.current?.abort();
      previewSeqRef.current += 1;
      setPreviewOpen(false);
      setPreviewLoading(false);
      if (queryOverride !== undefined) setSearchQuery(queryOverride);
      setSearching(true);
      setHasSearched(true);
      try {
        const endpoint =
          q === TRENDING_PRESET_LABEL
            ? "/api/music/trending?region=MIX"
            : `/api/music/search?q=${encodeURIComponent(q)}`;
        const res = await apiFetch(endpoint);
        if (res.ok && res.data?.success && Array.isArray(res.data.tracks)) {
          setSearchResults(res.data.tracks);
        } else {
          setSearchResults([]);
          showToast(res.error || res.data?.error || "Music search failed", "error");
        }
      } catch {
        setSearchResults([]);
        showToast("Unable to reach online music catalog", "error");
      } finally {
        setSearching(false);
      }
    },
    [searchQuery, showToast],
  );

  const handlePreviewPlay = useCallback(
    (item: MusicTrack) => {
      setPreviewOpen(false);
      onPlayTrackNow(item);
    },
    [onPlayTrackNow],
  );

  const handleSearchInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (!previewOpen || previewResults.length === 0) {
        if (e.key === "ArrowDown" && previewResults.length > 0) {
          e.preventDefault();
          setPreviewOpen(true);
          setPreviewHighlightIdx(0);
        }
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        setPreviewOpen(false);
        setPreviewHighlightIdx(-1);
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setPreviewHighlightIdx((prev) =>
          prev + 1 >= previewResults.length ? 0 : prev + 1,
        );
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        setPreviewHighlightIdx((prev) =>
          prev <= 0 ? previewResults.length - 1 : prev - 1,
        );
        return;
      }

      if (e.key === "Enter" && previewHighlightIdx >= 0) {
        const chosen = previewResults[previewHighlightIdx];
        if (chosen) {
          e.preventDefault();
          handlePreviewPlay(chosen);
        }
      }
    },
    [previewOpen, previewResults, previewHighlightIdx, handlePreviewPlay],
  );

  return (
    <motion.div
      key="tab-search"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.16 }}
      className="space-y-1.5 flex-1 min-h-0 flex flex-col"
    >
      <div ref={searchBoxRef} className="relative shrink-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            executeSearch();
          }}
          className="flex items-center gap-1.5"
        >
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => {
                if (searchQuery.trim().length >= 2 && previewResults.length > 0) {
                  setPreviewOpen(true);
                }
              }}
              onKeyDown={handleSearchInputKeyDown}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isHost
                  ? "Search song, artist, or paste URL..."
                  : `Host (${hostDisplayLabel}) controls playback & queue`
              }
              aria-autocomplete="list"
              aria-expanded={previewOpen}
              className="w-full h-7 pl-8 pr-7 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-stone-400"
            />
            {previewLoading ? (
              <Loader2 className="w-3.5 h-3.5 text-stone-400 animate-spin absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            ) : (
              searchQuery.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setPreviewResults([]);
                    setPreviewOpen(false);
                  }}
                  aria-label="Clear search query"
                  className="w-5 h-5 rounded inline-flex items-center justify-center text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )
            )}
          </div>
          <button
            type="submit"
            disabled={searching || !searchQuery.trim()}
            className="h-7 px-2.5 rounded-lg bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
          >
            {searching && <Loader2 className="w-3 h-3 animate-spin" />}
            <span>Search</span>
          </button>
        </form>

        {previewOpen && searchQuery.trim().length >= 2 && (
          <div
            role="listbox"
            aria-label="Live music search preview"
            className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl shadow-lg overflow-hidden"
          >
            <div className="px-2.5 py-1 border-b border-stone-200/80 dark:border-stone-800 flex items-center justify-between gap-2 bg-stone-50/70 dark:bg-stone-950/50">
              <span className="text-[10.5px] font-medium text-stone-500 dark:text-stone-400 truncate">
                {previewLoading
                  ? "Looking up matching songs & artists..."
                  : previewResults.length > 0
                    ? isHost
                      ? `Quick matches (${previewResults.length}) · Play or add to queue`
                      : `Preview (${previewResults.length}) · Host-only playback`
                    : "No live preview matches"}
              </span>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="text-[10.5px] font-medium text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer whitespace-nowrap shrink-0"
              >
                Esc
              </button>
            </div>

            <div
              data-music-scrollable="true"
              className="max-h-[124px] overflow-y-auto divide-y divide-stone-200/70 dark:divide-stone-800"
            >
              {previewLoading && previewResults.length === 0 ? (
                <div className="py-4 flex items-center justify-center gap-2 text-[11px] text-stone-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Fetching live preview...</span>
                </div>
              ) : previewResults.length === 0 ? (
                <div className="py-3 px-3 text-center text-[11px] text-stone-500 dark:text-stone-400">
                  Press Enter to search full online catalog
                </div>
              ) : (
                previewResults.map((item, idx) => {
                  const highlighted = idx === previewHighlightIdx;
                  const liked = likedKeySet.has(`${item.trackSource}:${item.externalId}`);
                  return (
                    <div
                      key={`prev-${item.trackSource}-${item.externalId}`}
                      role="option"
                      aria-selected={highlighted}
                      onMouseEnter={() => setPreviewHighlightIdx(idx)}
                      className={cn(
                        "px-2.5 py-1.5 flex items-center gap-2 transition-colors",
                        highlighted
                          ? "bg-stone-100/90 dark:bg-stone-800/80"
                          : "hover:bg-stone-50 dark:hover:bg-stone-800/50",
                      )}
                    >
                      <TrackThumbnail src={item.artworkUrl} alt={item.title} size="sm" />
                      <button
                        type="button"
                        disabled={!isHost}
                        onClick={() => handlePreviewPlay(item)}
                        className={cn(
                          "min-w-0 flex-1 text-left",
                          isHost ? "cursor-pointer" : "cursor-default",
                        )}
                      >
                        <p className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                          {item.title}
                        </p>
                        <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
                          <span className="font-sans">{item.artist}</span>
                          {item.genre ? ` · ${item.genre}` : ""}
                          {item.durationSec > 0 ? ` · ${formatTrackTime(item.durationSec)}` : ""}
                        </p>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleLikeTrack(item)}
                          className={cn(
                            "w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer",
                            liked
                              ? "text-rose-500 hover:text-rose-600"
                              : "text-stone-400 hover:text-stone-600 dark:hover:text-stone-200",
                          )}
                          title={liked ? "Unlike" : "Like song"}
                        >
                          <Heart className={cn("w-3 h-3", liked && "fill-current")} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectTrackForPlaylist(item)}
                          className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                          title="Add to playlist"
                        >
                          + List
                        </button>
                        {isHost && (
                          <>
                            <button
                              type="button"
                              onClick={() => onPlayNextTrack(item)}
                              className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                              title="Play next in queue"
                            >
                              Next
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePreviewPlay(item)}
                              className="h-6 px-2 rounded bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                            >
                              Play
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {previewResults.length > 0 && (
              <button
                type="button"
                onClick={() => executeSearch()}
                className="w-full px-2.5 py-1 border-t border-stone-200/80 dark:border-stone-800 bg-stone-50/60 dark:bg-stone-950/40 hover:bg-stone-100 dark:hover:bg-stone-800 text-left text-[10.5px] font-semibold text-stone-700 dark:text-stone-200 cursor-pointer truncate"
              >
                Show full results for “{searchQuery.trim()}”
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1 shrink-0">
        {PRESET_QUERIES.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => executeSearch(preset)}
            className="px-2 py-0.5 rounded-md border border-stone-200/80 dark:border-stone-700 bg-white dark:bg-stone-900 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-medium text-stone-600 dark:text-stone-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {preset}
          </button>
        ))}
      </div>

      <div
        data-music-scrollable="true"
        className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-lg flex-1 min-h-0 overflow-y-auto divide-y divide-stone-200/70 dark:divide-stone-800"
      >
        {searching ? (
          <div className="h-full flex items-center justify-center gap-2 text-xs text-stone-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Searching online...</span>
          </div>
        ) : searchResults.length === 0 ? (
          <div className="h-full px-4 flex items-center justify-center text-center text-[11px] text-stone-500 dark:text-stone-400">
            {hasSearched
              ? "No tracks matched. Try another query or paste a direct link."
              : "Search any online song or paste a YouTube / audio link."}
          </div>
        ) : (
          searchResults.map((item) => {
            const liked = likedKeySet.has(`${item.trackSource}:${item.externalId}`);
            return (
              <div
                key={`${item.trackSource}-${item.externalId}`}
                className="px-2.5 py-1.5 flex items-center gap-2 hover:bg-stone-50 dark:hover:bg-stone-800/60 transition-colors"
              >
                <TrackThumbnail src={item.artworkUrl} alt={item.title} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                    {item.title}
                  </p>
                  <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
                    <span className="font-sans">{item.artist}</span>
                    {item.genre ? ` · ${item.genre}` : ""}
                    {item.durationSec > 0 ? ` · ${formatTrackTime(item.durationSec)}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleLikeTrack(item)}
                    className={cn(
                      "w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer",
                      liked
                        ? "text-rose-500 hover:text-rose-600"
                        : "text-stone-400 hover:text-stone-600 dark:hover:text-stone-200",
                    )}
                    title={liked ? "Unlike" : "Like song"}
                  >
                    <Heart className={cn("w-3 h-3", liked && "fill-current")} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTrackForPlaylist(item)}
                    className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                    title="Add to playlist"
                  >
                    + List
                  </button>
                  {isHost && (
                    <button
                      type="button"
                      onClick={() => onPlayNextTrack(item)}
                      className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                      title="Play next in queue"
                    >
                      Next
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!isHost}
                    onClick={() => onAddToQueue(item)}
                    className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                    title={!isHost ? `Only room host (${hostDisplayLabel}) can edit queue` : "Add to queue"}
                  >
                    + Queue
                  </button>
                  {isHost && (
                    <button
                      type="button"
                      onClick={() => onPlayTrackNow(item)}
                      className="h-6 px-2 rounded bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Play
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </motion.div>
  );
});
