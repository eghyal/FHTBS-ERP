import React, { useState, useEffect, useRef, useMemo } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Music2,
  Globe,
  Lock,
  Shield,
  Search,
  ListMusic,
  Radio,
  AlignLeft,
  Plus,
  Trash2,
  X,
  Loader2,
  Users,
  Headphones,
  Check,
  KeyRound,
  Infinity as InfinityIcon,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useMusicPlayer } from "@/contexts/MusicPlayerContext";
import { SegmentedTabs } from "@/components/ui/Tabs";
import { cn } from "@/lib/utils";
import {
  type MusicPrivacyMode,
  type MusicTrack,
  type MusicRoomSummary,
  formatTrackTime,
  getPrivacyShortLabel,
} from "@/components/erp/music/musicTypes";

type DrawerTab = "SEARCH" | "QUEUE" | "ROOMS" | "LYRICS";

interface OverviewMusicPlayerProps {
  stage: "COMPACT" | "EXPANDED";
  onRequestExpand?: () => void;
}

const TRENDING_PRESET_LABEL = "Trending ID & Global";
const PRESET_QUERIES = [
  TRENDING_PRESET_LABEL,
  "Lofi Hip Hop",
  "Jazz Coffee",
  "Acoustic Focus",
];

function PrivacyIcon({
  mode,
  className,
}: {
  mode: MusicPrivacyMode;
  className?: string;
}) {
  if (mode === "PUBLIC") return <Globe className={className} />;
  if (mode === "PUBLIC_PASSWORD") return <Lock className={className} />;
  return <Shield className={className} />;
}

function TrackThumbnail({
  src,
  alt,
  size = "md",
  className,
}: {
  src?: string | null;
  alt: string;
  size?: "sm" | "md" | "hero";
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const boxClass =
    size === "hero"
      ? "w-16 h-16 sm:w-20 sm:h-20 rounded-xl"
      : size === "sm"
        ? "w-8 h-8 rounded-lg"
        : "w-11 h-11 rounded-xl";

  if (!src || failed) {
    return (
      <div
        className={cn(
          boxClass,
          "bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700 flex items-center justify-center text-stone-400 shrink-0 select-none",
          className,
        )}
      >
        <Music2 className={size === "hero" ? "w-7 h-7" : "w-4 h-4"} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn(
        boxClass,
        "object-cover border border-stone-200/80 dark:border-stone-700 shrink-0 bg-stone-100 select-none",
        className,
      )}
    />
  );
}

export const OverviewMusicPlayer: React.FC<OverviewMusicPlayerProps> = ({
  stage,
  onRequestExpand,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const {
    rooms,
    activeRoom,
    loadingRooms,
    joiningRoomId,
    deletingRoomId,
    passwordPromptRoom,
    setPasswordPromptRoom,
    passwordError,
    clearPasswordError,
    currentPositionSec,
    detectedDurationSec,
    volume,
    muted,
    autoplayBlocked,
    duckedForCall,
    lyrics,
    loadingLyrics,
    joinRoom,
    createRoom,
    deleteRoom,
    togglePlayPause,
    seekTo,
    nextTrack,
    prevTrack,
    selectQueuedTrack,
    addToQueue,
    playTrackNow,
    removeFromQueue,
    clearQueue,
    toggleAutoplay,
    setVolume,
    toggleMute,
    resumeBlockedAudio,
  } = useMusicPlayer();

  const expanded = stage === "EXPANDED";
  const [activeTab, setActiveTab] = useState<DrawerTab>("SEARCH");

  // Search & live preview state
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

  // Room creation state
  const [showCreateRoom, setShowCreateRoom] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [newPrivacyMode, setNewPrivacyMode] =
    useState<MusicPrivacyMode>("PUBLIC");
  const [newRoomPassword, setNewRoomPassword] = useState("");
  const [creatingRoom, setCreatingRoom] = useState(false);

  // Password join state
  const [joinPasswordInput, setJoinPasswordInput] = useState("");

  // Synced lyrics scroll ref
  const activeLyricRef = useRef<HTMLDivElement | null>(null);

  const track = activeRoom?.currentTrack || null;
  const totalDuration = useMemo(() => {
    const tDur = track?.durationSec || 0;
    return detectedDurationSec > 0 ? detectedDurationSec : tDur;
  }, [track?.durationSec, detectedDurationSec]);

  const progressPct = useMemo(() => {
    if (!track || totalDuration <= 0) return 0;
    return Math.max(0, Math.min(100, (currentPositionSec / totalDuration) * 100));
  }, [track, currentPositionSec, totalDuration]);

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

  // Focused -1 / +3 lyrics window: 1 previous, current active line, and 3 upcoming lines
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
      relativePos: activeLyricIndex < 0 ? offset + 1 : start + offset - activeLyricIndex,
    }));
  }, [lyrics.synced, activeLyricIndex]);

  useEffect(() => {
    if (expanded && activeTab === "LYRICS" && activeLyricRef.current) {
      activeLyricRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [activeLyricIndex, expanded, activeTab]);

  useEffect(() => {
    if (passwordPromptRoom) {
      onRequestExpand?.();
      setActiveTab("ROOMS");
      setJoinPasswordInput("");
    }
  }, [passwordPromptRoom, onRequestExpand]);

  // Debounced live search preview option list (BitChord-style instant song & artist preview)
  useEffect(() => {
    if (!expanded || activeTab !== "SEARCH") {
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
  }, [searchQuery, expanded, activeTab]);

  // Dismiss live preview dropdown when clicking outside the search area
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

  const executeSearch = async (queryOverride?: string) => {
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
  };

  const handlePreviewPlay = (item: MusicTrack) => {
    setPreviewOpen(false);
    playTrackNow(item);
  };

  const handleSearchInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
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
  };

  const handleRoomClick = async (room: MusicRoomSummary) => {
    if (activeRoom?.id === room.id) return;
    if (room.privacyMode === "PUBLIC_PASSWORD" && !room.hasJoined) {
      clearPasswordError();
      setJoinPasswordInput("");
      setPasswordPromptRoom(room);
      return;
    }
    await joinRoom(room.id);
  };

  const handleConfirmPasswordJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordPromptRoom || !joinPasswordInput.trim()) return;
    await joinRoom(passwordPromptRoom.id, joinPasswordInput);
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    if (
      newPrivacyMode === "PUBLIC_PASSWORD" &&
      newRoomPassword.trim().length < 3
    ) {
      showToast("Password must be at least 3 characters", "error");
      return;
    }
    setCreatingRoom(true);
    const ok = await createRoom({
      name: newRoomName.trim(),
      privacyMode: newPrivacyMode,
      password:
        newPrivacyMode === "PUBLIC_PASSWORD" ? newRoomPassword : undefined,
    });
    setCreatingRoom(false);
    if (ok) {
      setNewRoomName("");
      setNewRoomPassword("");
      setShowCreateRoom(false);
    }
  };

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!track || totalDuration <= 0) return;
    const nextSec = Number(e.target.value);
    if (Number.isFinite(nextSec)) {
      seekTo(nextSec);
    }
  };

  return (
    <section
      aria-label="Collaborative Team Music Player"
      className="w-full h-full bg-white dark:bg-stone-900 border border-stone-200/85 dark:border-stone-800 rounded-2xl overflow-hidden shadow-xs flex flex-col justify-between"
    >
      {!expanded ? (
        /* ==================== COMPACT REVEALED MODE ==================== */
        <motion.div
          key="music-compact-shell"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.22, ease: "easeOut" }}
          className="flex flex-col justify-between h-full"
        >
          <div className="px-3.5 py-3 flex items-center gap-3">
            <div className="shrink-0">
              <TrackThumbnail
                src={track?.artworkUrl}
                alt={track?.title || "Music player"}
                size="md"
              />
            </div>

            <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-[13px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                            {track ? track.title : "No track selected"}
                          </p>
                          {duckedForCall && (
                            <span className="text-[10.5px] font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0">
                              · Call active
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-stone-500 dark:text-stone-400 truncate mt-0.5">
                          <span className="truncate">
                            {track
                              ? track.artist
                              : "Scroll up again to browse online music"}
                          </span>
                          {track && totalDuration > 0 && (
                            <span className="font-mono text-[10.5px] tabular-nums text-stone-500 dark:text-stone-400 whitespace-nowrap shrink-0">
                              · {formatTrackTime(currentPositionSec)} /{" "}
                              {formatTrackTime(totalDuration)}
                            </span>
                          )}
                          {activeRoom && (
                            <>
                              <span className="text-stone-300 dark:text-stone-600">
                                ·
                              </span>
                              <span className="inline-flex items-center gap-1 text-stone-600 dark:text-stone-300 whitespace-nowrap shrink-0">
                                <PrivacyIcon
                                  mode={activeRoom.privacyMode}
                                  className="w-3 h-3 text-stone-400"
                                />
                                <span className="font-medium truncate max-w-[96px]">
                                  {activeRoom.name}
                                </span>
                                {activeRoom.privacyMode !== "PRIVATE" && (
                                  <span className="font-mono tabular-nums text-stone-400">
                                    · {activeRoom.listenerCount}
                                  </span>
                                )}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {autoplayBlocked && activeRoom?.isPlaying && (
                          <button
                            type="button"
                            onClick={resumeBlockedAudio}
                            className="h-7 px-2 rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-100 dark:bg-stone-800 text-[10.5px] font-semibold text-stone-800 dark:text-stone-200 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Sync
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            if (
                              !track &&
                              (!activeRoom ||
                                (activeRoom.queue.length === 0 &&
                                  !activeRoom.autoplayEnabled))
                            ) {
                              showToast(
                                "Scroll up again to browse online music",
                                "info",
                              );
                              return;
                            }
                            togglePlayPause();
                          }}
                          className="w-8 h-8 rounded-full bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                          aria-label={activeRoom?.isPlaying ? "Pause" : "Play"}
                        >
                          {activeRoom?.isPlaying && !duckedForCall ? (
                            <Pause className="w-3.5 h-3.5 fill-current" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={nextTrack}
                          disabled={
                            !activeRoom ||
                            (!activeRoom.autoplayEnabled &&
                              activeRoom.queue.length === 0 &&
                              !track)
                          }
                          className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:hover:text-stone-100 dark:hover:bg-stone-800 disabled:opacity-35 transition-colors cursor-pointer shrink-0"
                          aria-label="Next track"
                        >
                          <SkipForward className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Hairline bottom progress bar */}
                    <div className="relative h-1 bg-stone-200/80 dark:bg-stone-800">
                      <div
                        className="tophub-progress-fill absolute inset-y-0 left-0 bg-[#1c1917] dark:bg-[#f5f5f4] transition-[width] duration-200"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </motion.div>
                ) : (
                  /* ==================== EXPANDED STUDIO MODE (FITS ABOVE THE FOLD) ==================== */
                  <motion.div
                    key="music-expanded-shell"
                    initial={{ height: 68, opacity: 0.9 }}
                    animate={{ height: "auto", opacity: 1 }}
                    transition={{
                      height: { duration: 0.42, ease: [0.22, 1, 0.36, 1] },
                      opacity: { duration: 0.26, ease: "easeOut" },
                    }}
                    className="flex flex-col flex-1 overflow-hidden"
                  >
                    {/* Compact Horizontal Hero Section so Queue / Rooms / Lyrics are immediately visible without page scrolling */}
                    <div className="px-4 pt-3 pb-2.5 space-y-2.5">
                      {/* Horizontal Cover Art + Track Info + Room Switch */}
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          duration: 0.26,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                        className="flex items-center gap-3.5"
                      >
                        <div className="shadow-xs rounded-xl shrink-0">
                          <TrackThumbnail
                            src={track?.artworkUrl}
                            alt={track?.title || "Music cover"}
                            size="hero"
                          />
                        </div>

                        <div className="min-w-0 flex-1 text-left space-y-1">
                          {activeRoom ? (
                            <button
                              type="button"
                              onClick={() => setActiveTab("ROOMS")}
                              className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 transition-colors cursor-pointer min-w-0 max-w-full"
                            >
                              <PrivacyIcon
                                mode={activeRoom.privacyMode}
                                className="w-3 h-3 text-stone-400 shrink-0"
                              />
                              <span className="truncate font-semibold text-stone-700 dark:text-stone-200">
                                {activeRoom.name}
                              </span>
                              <span className="text-stone-300 dark:text-stone-600">
                                ·
                              </span>
                              <span className="whitespace-nowrap">
                                {getPrivacyShortLabel(activeRoom.privacyMode)}
                              </span>
                              {activeRoom.privacyMode !== "PRIVATE" && (
                                <span className="font-mono tabular-nums whitespace-nowrap">
                                  · {activeRoom.listenerCount} listening
                                </span>
                              )}
                            </button>
                          ) : (
                            <span className="text-[10.5px] font-semibold text-stone-500">
                              Music Hub
                            </span>
                          )}

                          <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100 truncate">
                            {track ? track.title : "Ready to Stream"}
                          </h3>

                          <p className="text-[11.5px] text-stone-500 dark:text-stone-400 truncate">
                            {track
                              ? track.artist
                              : "Search online music or paste a YouTube / MP3 link"}
                            {track?.addedBy?.startsWith("Autoplay")
                              ? ` · ${track.addedBy}`
                              : ""}
                            {duckedForCall ? " · Paused for call" : ""}
                          </p>
                        </div>
                      </motion.div>

                      {/* Scrubber & Tabular Timestamps + Transport Bar */}
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          duration: 0.28,
                          delay: 0.06,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                        className="space-y-2.5"
                      >
                      {/* Scrubber & Tabular Timestamps */}
                      <div className="space-y-1">
                        <div className="group/scrubber relative h-3 flex items-center">
                          <div className="relative w-full h-1.5 rounded-full bg-stone-200/90 dark:bg-stone-800 overflow-hidden">
                            <div
                              className="tophub-progress-fill h-full bg-[#1c1917] dark:bg-[#f5f5f4] transition-[width] duration-150 rounded-full"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                          {track && totalDuration > 0 && (
                            <>
                              <div
                                className="tophub-progress-fill pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[#1c1917] dark:bg-[#f5f5f4] ring-2 ring-white dark:ring-stone-900 shadow-xs transition-[left,transform] duration-150 group-hover/scrubber:scale-125"
                                style={{ left: `${progressPct}%` }}
                              />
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
                            </>
                          )}
                        </div>
                        <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                          <span className="font-medium text-stone-600 dark:text-stone-300">
                            {formatTrackTime(currentPositionSec)}
                          </span>
                          <span className="text-stone-400">
                            {totalDuration > 0
                              ? formatTrackTime(totalDuration)
                              : "0:00"}
                          </span>
                        </div>
                      </div>

                      {/* Centered Transport Bar + Local Volume */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <button
                            type="button"
                            onClick={toggleMute}
                            className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:hover:text-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer shrink-0"
                            aria-label={muted ? "Unmute" : "Mute"}
                          >
                            {muted || volume === 0 ? (
                              <VolumeX className="w-3.5 h-3.5" />
                            ) : (
                              <Volume2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={muted ? 0 : volume}
                            onChange={(e) => setVolume(Number(e.target.value))}
                            aria-label="Volume"
                            className="w-16 h-1 accent-stone-800 dark:accent-stone-200 cursor-pointer"
                          />
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={prevTrack}
                            disabled={
                              !activeRoom ||
                              (activeRoom.queue.length === 0 && !track)
                            }
                            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-35 transition-colors cursor-pointer shrink-0"
                            aria-label="Previous track"
                          >
                            <SkipBack className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (
                                !track &&
                                (!activeRoom ||
                                  (activeRoom.queue.length === 0 &&
                                    !activeRoom.autoplayEnabled))
                              ) {
                                setActiveTab("SEARCH");
                                return;
                              }
                              togglePlayPause();
                            }}
                            className="w-10 h-10 rounded-full bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 inline-flex items-center justify-center transition-transform active:scale-95 cursor-pointer shrink-0"
                            aria-label={activeRoom?.isPlaying ? "Pause" : "Play"}
                          >
                            {activeRoom?.isPlaying && !duckedForCall ? (
                              <Pause className="w-4 h-4 fill-current" />
                            ) : (
                              <Play className="w-4 h-4 fill-current ml-0.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={nextTrack}
                            disabled={
                              !activeRoom ||
                              (!activeRoom.autoplayEnabled &&
                                activeRoom.queue.length === 0 &&
                                !track)
                            }
                            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-35 transition-colors cursor-pointer shrink-0"
                            aria-label="Next track"
                          >
                            <SkipForward className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex items-center justify-end gap-1.5 shrink-0">
                          {autoplayBlocked && activeRoom?.isPlaying && (
                            <button
                              type="button"
                              onClick={resumeBlockedAudio}
                              className="h-7 px-2 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-100 dark:bg-stone-800 text-[10.5px] font-semibold text-stone-800 dark:text-stone-200 cursor-pointer whitespace-nowrap"
                            >
                              Sync Audio
                            </button>
                          )}

                          {activeRoom && (
                            <button
                              type="button"
                              onClick={() => toggleAutoplay()}
                              aria-pressed={activeRoom.autoplayEnabled}
                              title={
                                activeRoom.autoplayEnabled
                                  ? "Autoplay ON: automatically continues with trending & same-genre tracks"
                                  : "Autoplay OFF: stops when queue finishes"
                              }
                              className={cn(
                                "h-7 px-2 rounded-md border text-[10.5px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0",
                                activeRoom.autoplayEnabled
                                  ? "bg-stone-900 text-white border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100"
                                  : "bg-white dark:bg-stone-900 text-stone-500 dark:text-stone-400 border-stone-200 dark:border-stone-700 hover:text-stone-900 dark:hover:text-stone-100",
                              )}
                            >
                              <InfinityIcon className="w-3 h-3 shrink-0" />
                              <span>Autoplay</span>
                            </button>
                          )}
                        </div>
                      </div>
                      </motion.div>
                    </div>

                    {/* Square Drawer Section: Tabs + Compact Panel */}
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.32,
                        delay: 0.11,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      className="border-t border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-950/40 p-3 space-y-2.5 flex-1 flex flex-col"
                    >
                      <div className="flex justify-center">
                        <SegmentedTabs
                          size="sm"
                          mobileColumns={4}
                          activeId={activeTab}
                          onChange={(tab) => setActiveTab(tab as DrawerTab)}
                          className="w-full"
                          items={[
                            {
                              id: "SEARCH",
                              label: "Search",
                              icon: <Search />,
                            },
                            {
                              id: "QUEUE",
                              label: "Queue",
                              icon: <ListMusic />,
                              count: activeRoom?.queue.length || 0,
                            },
                            {
                              id: "ROOMS",
                              label: "Rooms",
                              icon: <Radio />,
                              count: rooms.length,
                            },
                            {
                              id: "LYRICS",
                              label: "Lyrics",
                              icon: <AlignLeft />,
                            },
                          ]}
                        />
                      </div>

                      <AnimatePresence mode="wait" initial={false}>
                        {activeTab === "SEARCH" && (
                          <motion.div
                            key="tab-search"
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.16 }}
                            className="space-y-2 flex-1 flex flex-col"
                          >
                            <div ref={searchBoxRef} className="relative">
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
                                      if (
                                        searchQuery.trim().length >= 2 &&
                                        previewResults.length > 0
                                      ) {
                                        setPreviewOpen(true);
                                      }
                                    }}
                                    onKeyDown={handleSearchInputKeyDown}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="Search song, artist, or paste URL..."
                                    aria-autocomplete="list"
                                    aria-expanded={previewOpen}
                                    className="w-full h-8 pl-8 pr-7 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-stone-400"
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
                                  className="h-8 px-3 rounded-lg bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[11.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  {searching && (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  )}
                                  <span>Search</span>
                                </button>
                              </form>

                              {/* Live Search Preview Option List (BitChord quick-pick cards) */}
                              {previewOpen && searchQuery.trim().length >= 2 && (
                                <div
                                  role="listbox"
                                  aria-label="Live music search preview"
                                  className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl shadow-lg overflow-hidden"
                                >
                                  <div className="px-2.5 py-1.5 border-b border-stone-200/80 dark:border-stone-800 flex items-center justify-between gap-2 bg-stone-50/70 dark:bg-stone-950/50">
                                    <span className="text-[10.5px] font-medium text-stone-500 dark:text-stone-400 truncate">
                                      {previewLoading
                                        ? "Looking up matching songs & artists..."
                                        : previewResults.length > 0
                                          ? `Quick matches (${previewResults.length}) · Play or add to queue`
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
                                    className="max-h-[152px] overflow-y-auto divide-y divide-stone-200/70 dark:divide-stone-800"
                                  >
                                    {previewLoading && previewResults.length === 0 ? (
                                      <div className="py-5 flex items-center justify-center gap-2 text-[11.5px] text-stone-500">
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        <span>Fetching live preview...</span>
                                      </div>
                                    ) : previewResults.length === 0 ? (
                                      <div className="py-4 px-3 text-center text-[11px] text-stone-500 dark:text-stone-400">
                                        Press Enter to search full online catalog
                                      </div>
                                    ) : (
                                      previewResults.map((item, idx) => {
                                        const highlighted = idx === previewHighlightIdx;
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
                                            <TrackThumbnail
                                              src={item.artworkUrl}
                                              alt={item.title}
                                              size="sm"
                                            />
                                            <button
                                              type="button"
                                              onClick={() => handlePreviewPlay(item)}
                                              className="min-w-0 flex-1 text-left cursor-pointer"
                                            >
                                              <p className="text-[11.5px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                                                {item.title}
                                              </p>
                                              <p className="text-[10.5px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
                                                <span className="font-sans">
                                                  {item.artist}
                                                </span>
                                                {item.genre ? ` · ${item.genre}` : ""}
                                                {item.durationSec > 0
                                                  ? ` · ${formatTrackTime(item.durationSec)}`
                                                  : ""}
                                              </p>
                                            </button>
                                            <div className="flex items-center gap-1 shrink-0">
                                              <button
                                                type="button"
                                                onClick={() => addToQueue(item)}
                                                className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10.5px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                                              >
                                                + Queue
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handlePreviewPlay(item)}
                                                className="h-6 px-2 rounded bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[10.5px] font-semibold cursor-pointer whitespace-nowrap"
                                              >
                                                Play
                                              </button>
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
                                      className="w-full px-2.5 py-1.5 border-t border-stone-200/80 dark:border-stone-800 bg-stone-50/60 dark:bg-stone-950/40 hover:bg-stone-100 dark:hover:bg-stone-800 text-left text-[10.5px] font-semibold text-stone-700 dark:text-stone-200 cursor-pointer truncate"
                                    >
                                      Show full results for “{searchQuery.trim()}”
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1">
                              {PRESET_QUERIES.map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => executeSearch(preset)}
                                  className="px-2 py-0.5 rounded-md border border-stone-200/80 dark:border-stone-700 bg-white dark:bg-stone-900 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10.5px] font-medium text-stone-600 dark:text-stone-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>

                            <div
                              data-music-scrollable="true"
                              className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-lg h-40 flex-1 min-h-[160px] overflow-y-auto divide-y divide-stone-200/70 dark:divide-stone-800"
                            >
                              {searching ? (
                                <div className="h-full flex items-center justify-center gap-2 text-xs text-stone-500">
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  <span>Searching online...</span>
                                </div>
                              ) : searchResults.length === 0 ? (
                                <div className="h-full px-4 flex items-center justify-center text-center text-[11.5px] text-stone-500 dark:text-stone-400">
                                  {hasSearched
                                    ? "No tracks matched. Try another query or paste a direct link."
                                    : "Search any online song or paste a YouTube / audio link."}
                                </div>
                              ) : (
                                searchResults.map((item) => (
                                  <div
                                    key={`${item.trackSource}-${item.externalId}`}
                                    className="px-2.5 py-2 flex items-center gap-2.5 hover:bg-stone-50 dark:hover:bg-stone-800/60 transition-colors"
                                  >
                                    <TrackThumbnail
                                      src={item.artworkUrl}
                                      alt={item.title}
                                      size="sm"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <p className="text-[11.5px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                                        {item.title}
                                      </p>
                                      <p className="text-[10.5px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
                                        <span className="font-sans">
                                          {item.artist}
                                        </span>
                                        {item.genre ? ` · ${item.genre}` : ""}
                                        {item.durationSec > 0
                                          ? ` · ${formatTrackTime(item.durationSec)}`
                                          : ""}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => addToQueue(item)}
                                        className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10.5px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                                        title="Add to queue"
                                      >
                                        + Queue
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => playTrackNow(item)}
                                        className="h-6 px-2 rounded bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[10.5px] font-semibold cursor-pointer whitespace-nowrap"
                                      >
                                        Play
                                      </button>
                                    </div>
                                  </div>
                                ))
                              )}
                            </div>
                          </motion.div>
                        )}

                        {activeTab === "QUEUE" && (
                          <motion.div
                            key="tab-queue"
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.16 }}
                            className="space-y-2 flex-1 flex flex-col"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500">
                              <span className="truncate">
                                {activeRoom?.privacyMode === "PRIVATE"
                                  ? "Personal queue"
                                  : "Shared collaborative queue"}
                                {activeRoom?.autoplayEnabled
                                  ? " · Autoplay ID & Global"
                                  : ""}
                              </span>
                              <div className="flex items-center gap-2.5 shrink-0">
                                {activeRoom && (
                                  <button
                                    type="button"
                                    onClick={() => toggleAutoplay()}
                                    aria-pressed={activeRoom.autoplayEnabled}
                                    className={cn(
                                      "text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap",
                                      activeRoom.autoplayEnabled
                                        ? "text-stone-900 dark:text-stone-100"
                                        : "text-stone-400 hover:text-stone-600 dark:hover:text-stone-300",
                                    )}
                                  >
                                    <InfinityIcon className="w-3 h-3" />
                                    <span>
                                      {activeRoom.autoplayEnabled
                                        ? "Autoplay On"
                                        : "Autoplay Off"}
                                    </span>
                                  </button>
                                )}
                                {activeRoom && activeRoom.queue.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={clearQueue}
                                    className="text-[11px] font-semibold text-stone-500 hover:text-red-600 cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    Clear all
                                  </button>
                                )}
                              </div>
                            </div>

                            <div
                              data-music-scrollable="true"
                              className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-lg h-44 flex-1 min-h-[168px] overflow-y-auto divide-y divide-stone-200/70 dark:divide-stone-800"
                            >
                              {!activeRoom || activeRoom.queue.length === 0 ? (
                                <div className="h-full px-4 flex flex-col items-center justify-center gap-1.5 text-center">
                                  <p className="text-[11.5px] text-stone-500 dark:text-stone-400">
                                    Queue is empty
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => setActiveTab("SEARCH")}
                                    className="text-[11.5px] font-semibold text-stone-900 dark:text-stone-100 underline underline-offset-2 cursor-pointer"
                                  >
                                    Browse online music
                                  </button>
                                </div>
                              ) : (
                                activeRoom.queue.map((qTrack, idx) => {
                                  const isCurrent =
                                    track?.id && qTrack.id && track.id === qTrack.id;
                                  return (
                                    <div
                                      key={qTrack.id || `${qTrack.externalId}-${idx}`}
                                      className={cn(
                                        "px-2.5 py-2 flex items-center gap-2.5 transition-colors",
                                        isCurrent
                                          ? "bg-stone-100/90 dark:bg-stone-800/80"
                                          : "hover:bg-stone-50 dark:hover:bg-stone-800/40",
                                      )}
                                    >
                                      <span className="w-4 text-center font-mono text-[10.5px] tabular-nums text-stone-400 shrink-0">
                                        {idx + 1}
                                      </span>
                                      <TrackThumbnail
                                        src={qTrack.artworkUrl}
                                        alt={qTrack.title}
                                        size="sm"
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          qTrack.id && selectQueuedTrack(qTrack.id)
                                        }
                                        className="min-w-0 flex-1 text-left cursor-pointer"
                                      >
                                        <p className="text-[11.5px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                                          {qTrack.title}
                                        </p>
                                        <p className="text-[10.5px] text-stone-500 dark:text-stone-400 truncate">
                                          {qTrack.artist} · {qTrack.addedBy || "system"}
                                        </p>
                                      </button>
                                      {qTrack.id && (
                                        <button
                                          type="button"
                                          onClick={() => removeFromQueue(qTrack.id!)}
                                          className="w-6 h-6 rounded inline-flex items-center justify-center text-stone-400 hover:text-red-600 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer shrink-0"
                                          title="Remove from queue"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          </motion.div>
                        )}

                        {activeTab === "ROOMS" && (
                          <motion.div
                            key="tab-rooms"
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.16 }}
                            className="space-y-2 flex-1 flex flex-col"
                          >
                            {passwordPromptRoom && (
                              <form
                                onSubmit={handleConfirmPasswordJoin}
                                className="bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-lg p-2.5 space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <KeyRound className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                                    <span className="text-[11.5px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                                      Password for "{passwordPromptRoom.name}"
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPasswordPromptRoom(null);
                                      clearPasswordError();
                                    }}
                                    className="text-stone-400 hover:text-stone-700 cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                                {passwordError && (
                                  <p className="text-[11px] text-red-600 dark:text-red-400">
                                    {passwordError}
                                  </p>
                                )}
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="password"
                                    value={joinPasswordInput}
                                    onChange={(e) =>
                                      setJoinPasswordInput(e.target.value)
                                    }
                                    placeholder="Enter room password"
                                    autoFocus
                                    className="flex-1 h-7 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:border-stone-400"
                                  />
                                  <button
                                    type="submit"
                                    disabled={
                                      !joinPasswordInput.trim() ||
                                      joiningRoomId === passwordPromptRoom.id
                                    }
                                    className="h-7 px-2.5 rounded-md bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-45"
                                  >
                                    Unlock
                                  </button>
                                </div>
                              </form>
                            )}

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-stone-500 truncate">
                                {activeRoom && activeRoom.listeners.length > 0 && activeRoom.privacyMode !== "PRIVATE" ? (
                                  <span className="inline-flex items-center gap-1">
                                    <Headphones className="w-3 h-3 shrink-0" />
                                    {activeRoom.listeners
                                      .map((l) => l.displayName)
                                      .join(", ")}
                                  </span>
                                ) : (
                                  "Public, password, or private focus rooms"
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowCreateRoom((v) => !v)}
                                className="h-6 px-2 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 hover:bg-stone-100 dark:hover:bg-stone-800 text-[11px] font-semibold text-stone-800 dark:text-stone-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Plus className="w-3 h-3" />
                                <span>{showCreateRoom ? "Cancel" : "New Room"}</span>
                              </button>
                            </div>

                            {showCreateRoom && (
                              <form
                                onSubmit={handleCreateRoom}
                                className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-700 rounded-lg p-2.5 space-y-2"
                              >
                                <input
                                  type="text"
                                  value={newRoomName}
                                  onChange={(e) => setNewRoomName(e.target.value)}
                                  placeholder="Room name (e.g. Ops Chill)"
                                  required
                                  maxLength={60}
                                  className="w-full h-7 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:border-stone-400"
                                />
                                <div className="grid grid-cols-3 gap-1">
                                  {(
                                    [
                                      { id: "PUBLIC", label: "Public" },
                                      { id: "PUBLIC_PASSWORD", label: "Password" },
                                      { id: "PRIVATE", label: "Private" },
                                    ] as const
                                  ).map((opt) => (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      onClick={() => setNewPrivacyMode(opt.id)}
                                      className={cn(
                                        "h-7 px-1.5 rounded-md border text-[10.5px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap",
                                        newPrivacyMode === opt.id
                                          ? "bg-stone-900 text-white border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100"
                                          : "bg-white dark:bg-stone-800 text-stone-600 dark:text-stone-300 border-stone-200 dark:border-stone-700",
                                      )}
                                    >
                                      <PrivacyIcon
                                        mode={opt.id}
                                        className="w-2.5 h-2.5"
                                      />
                                      <span>{opt.label}</span>
                                    </button>
                                  ))}
                                </div>

                                {newPrivacyMode === "PUBLIC_PASSWORD" && (
                                  <input
                                    type="password"
                                    value={newRoomPassword}
                                    onChange={(e) =>
                                      setNewRoomPassword(e.target.value)
                                    }
                                    placeholder="Room password (min 3 chars)"
                                    required
                                    minLength={3}
                                    className="w-full h-7 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:border-stone-400"
                                  />
                                )}

                                <div className="flex justify-end">
                                  <button
                                    type="submit"
                                    disabled={creatingRoom || !newRoomName.trim()}
                                    className="h-7 px-3 rounded-md bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                                  >
                                    {creatingRoom && (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    )}
                                    <span>Create & Join</span>
                                  </button>
                                </div>
                              </form>
                            )}

                            <div
                              data-music-scrollable="true"
                              className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-lg h-40 flex-1 min-h-[160px] overflow-y-auto divide-y divide-stone-200/70 dark:divide-stone-800"
                            >
                              {loadingRooms && rooms.length === 0 ? (
                                <div className="h-full flex items-center justify-center gap-2 text-xs text-stone-500">
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  <span>Loading rooms...</span>
                                </div>
                              ) : (
                                rooms.map((room) => {
                                  const isActive = activeRoom?.id === room.id;
                                  const isDeleting = deletingRoomId === room.id;
                                  const isProtectedAnchor =
                                    room.isDefaultLounge ||
                                    room.id.startsWith("MROOM-PRIV-");
                                  const canDelete =
                                    !isProtectedAnchor &&
                                    (room.ownerUsername.toLowerCase() ===
                                      user?.username?.toLowerCase() ||
                                      ["FC", "ADMIN", "SUPERADMIN"].includes(
                                        String(user?.role || "").toUpperCase(),
                                      ));

                                  return (
                                    <div
                                      key={room.id}
                                      className={cn(
                                        "px-2.5 py-2 flex items-center justify-between gap-2 transition-colors",
                                        isActive
                                          ? "bg-stone-100/80 dark:bg-stone-800/70"
                                          : "hover:bg-stone-50 dark:hover:bg-stone-800/40",
                                      )}
                                    >
                                      <div className="flex items-center gap-2 min-w-0 flex-1">
                                        <div className="w-7 h-7 rounded-md bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700 flex items-center justify-center text-stone-500 shrink-0">
                                          <PrivacyIcon
                                            mode={room.privacyMode}
                                            className="w-3.5 h-3.5"
                                          />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-center gap-1 min-w-0">
                                            <span className="text-[11.5px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                                              {room.name}
                                            </span>
                                            <span className="text-[10.5px] text-stone-400 whitespace-nowrap shrink-0">
                                              · {getPrivacyShortLabel(room.privacyMode)}
                                            </span>
                                          </div>
                                          <p className="text-[10.5px] text-stone-500 dark:text-stone-400 truncate">
                                            {room.currentTrack
                                              ? room.currentTrack.title
                                              : `Host: ${room.ownerUsername}`}
                                          </p>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-1.5 shrink-0">
                                        {room.privacyMode !== "PRIVATE" && (
                                          <span className="inline-flex items-center gap-0.5 font-mono text-[10.5px] tabular-nums text-stone-500">
                                            <Users className="w-3 h-3 text-stone-400" />
                                            {room.listenerCount}
                                          </span>
                                        )}

                                        {canDelete && (
                                          <button
                                            type="button"
                                            disabled={isDeleting}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              deleteRoom(room.id);
                                            }}
                                            className="w-6 h-6 rounded inline-flex items-center justify-center text-stone-400 hover:text-red-600 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-45 cursor-pointer shrink-0"
                                            title="Remove room"
                                            aria-label={`Remove room ${room.name}`}
                                          >
                                            {isDeleting ? (
                                              <Loader2 className="w-3 h-3 animate-spin" />
                                            ) : (
                                              <Trash2 className="w-3 h-3" />
                                            )}
                                          </button>
                                        )}

                                        <button
                                          type="button"
                                          disabled={
                                            isActive ||
                                            joiningRoomId === room.id ||
                                            isDeleting
                                          }
                                          onClick={() => handleRoomClick(room)}
                                          className={cn(
                                            "h-6 px-2 rounded text-[10.5px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0",
                                            isActive
                                              ? "bg-stone-200/80 dark:bg-stone-700 text-stone-700 dark:text-stone-200 cursor-default"
                                              : "bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 cursor-pointer",
                                          )}
                                        >
                                          {joiningRoomId === room.id ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : isActive ? (
                                            <Check className="w-3 h-3" />
                                          ) : room.privacyMode ===
                                              "PUBLIC_PASSWORD" &&
                                            !room.hasJoined ? (
                                            <Lock className="w-2.5 h-2.5" />
                                          ) : null}
                                          <span>
                                            {isActive
                                              ? "Joined"
                                              : room.privacyMode ===
                                                    "PUBLIC_PASSWORD" &&
                                                  !room.hasJoined
                                                ? "Unlock"
                                                : "Join"}
                                          </span>
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          </motion.div>
                        )}

                        {activeTab === "LYRICS" && (
                          <motion.div
                            key="tab-lyrics"
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.16 }}
                            data-music-scrollable="true"
                            className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-lg p-3 h-44 flex-1 min-h-[168px] overflow-y-auto"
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
                                        onClick={() => seekTo(line.timeSec)}
                                        className={cn(
                                          "cursor-pointer transition-colors duration-200 px-2.5 py-0.5 rounded max-w-full leading-snug",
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
                        )}
                      </AnimatePresence>
                    </motion.div>
                  </motion.div>
                )}
    </section>
  );
};
