import React, { useState, useEffect, useRef, useMemo } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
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
  Shuffle,
  Heart,
  FolderHeart,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useMusicPlayer } from "@/contexts/MusicPlayerContext";
import { cn } from "@/utils/format";
import {
  type MusicPrivacyMode,
  type MusicTrack,
  type MusicRoomSummary,
  type MusicPlaylistDetail,
  formatTrackTime,
  getPrivacyShortLabel,
} from "@/components/erp/music/musicTypes";
import { AddToPlaylistModal } from "./AddToPlaylistModal";

type DrawerTab = "SEARCH" | "PLAYLISTS" | "QUEUE" | "ROOMS" | "LYRICS";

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
      ? "w-12 h-12 sm:w-14 sm:h-14 rounded-xl"
      : size === "sm"
        ? "w-7 h-7 rounded-lg"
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
        <Music2 className={size === "hero" ? "w-5 h-5" : "w-3.5 h-3.5"} />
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

const TOPHUB_MORPH_SPRING = {
  type: "spring" as const,
  stiffness: 290,
  damping: 30,
  mass: 0.9,
};

export const OverviewMusicPlayer: React.FC<OverviewMusicPlayerProps> = ({
  stage,
  onRequestExpand,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const prefersReducedMotion = useReducedMotion();
  const morphTransition = prefersReducedMotion
    ? { duration: 0.14 }
    : TOPHUB_MORPH_SPRING;
  const {
    rooms,
    activeRoom,
    isHost,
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
    reshufflingNext,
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
    playNextTrack,
    playPlaylistNow,
    addPlaylistToQueue,
    removeFromQueue,
    clearQueue,
    reshuffleNextTrack,
    toggleAutoplay,
    setVolume,
    toggleMute,
    resumeBlockedAudio,
    playlists,
    likedTracks,
    likedKeySet,
    loadingPlaylists,
    loadingLikes,
    createPlaylist,
    deletePlaylist,
    getPlaylistDetails,
    removeTrackFromPlaylist,
    toggleLikeTrack,
  } = useMusicPlayer();

  const expanded = stage === "EXPANDED";
  const [activeTab, setActiveTab] = useState<DrawerTab>("SEARCH");

  // Playlist drawer state
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>("LIKED");
  const [activePlaylistDetail, setActivePlaylistDetail] =
    useState<MusicPlaylistDetail | null>(null);
  const [loadingPlaylistDetail, setLoadingPlaylistDetail] = useState(false);
  const [targetTrackForPlaylist, setTargetTrackForPlaylist] =
    useState<MusicTrack | null>(null);
  const [showNewPlaylistInline, setShowNewPlaylistInline] = useState(false);
  const [inlineNewPlaylistName, setInlineNewPlaylistName] = useState("");

  useEffect(() => {
    if (selectedPlaylistId === "LIKED") {
      setActivePlaylistDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingPlaylistDetail(true);
    getPlaylistDetails(selectedPlaylistId).then((detail) => {
      if (!cancelled) {
        setActivePlaylistDetail(detail);
        setLoadingPlaylistDetail(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedPlaylistId, getPlaylistDetails]);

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
  const [heroCoverFailed, setHeroCoverFailed] = useState(false);
  useEffect(() => {
    setHeroCoverFailed(false);
  }, [track?.artworkUrl]);

  const totalDuration = useMemo(() => {
    const tDur = track?.durationSec || 0;
    return detectedDurationSec > 0 ? detectedDurationSec : tDur;
  }, [track?.durationSec, detectedDurationSec]);

  const progressPct = useMemo(() => {
    if (!track || totalDuration <= 0) return 0;
    return Math.max(0, Math.min(100, (currentPositionSec / totalDuration) * 100));
  }, [track, currentPositionSec, totalDuration]);

  const volumePct = useMemo(() => {
    if (muted) return 0;
    return Math.max(0, Math.min(100, volume));
  }, [muted, volume]);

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

  // Focused -3 / +1 queue window: up to 3 previous tracks, 1 active track, and 1 upcoming track
  const queueWindow = useMemo(() => {
    const queue = activeRoom?.queue || [];
    if (queue.length === 0) {
      return {
        prev: [] as Array<{ track: MusicTrack; queueIndex: number }>,
        current: null as { track: MusicTrack; queueIndex: number } | null,
        next: null as { track: MusicTrack; queueIndex: number } | null,
        remainingAfterNext: 0,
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
      const remainingAfterNext = Math.max(0, queue.length - (curIdx + 2));
      return { prev, current, next, remainingAfterNext };
    }
    return {
      prev: [],
      current: null,
      next: { track: queue[0], queueIndex: 0 },
      remainingAfterNext: Math.max(0, queue.length - 1),
    };
  }, [activeRoom?.queue, track?.id]);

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
    <motion.section
      aria-label="Collaborative Team Music Player"
      initial={false}
      animate={{ height: expanded ? 360 : 72 }}
      transition={morphTransition}
      className="w-full bg-white dark:bg-stone-900 border border-stone-200/85 dark:border-stone-800 rounded-2xl overflow-hidden shadow-xs flex flex-col"
    >
      {/* ==================== PERSISTENT MORPHING HERO HEADER (72px -> 112px) ==================== */}
      <motion.div
        initial={false}
        animate={{ height: expanded ? 112 : 72 }}
        transition={morphTransition}
        className="relative px-4 pt-[14px] shrink-0 overflow-hidden"
      >
        <div className="flex items-start gap-3">
          {/* Morphing Album Cover: 44x44 in Compact -> 84x84 in Expanded (symmetrical 14px top/bottom) */}
          <motion.div
            initial={false}
            animate={{
              width: expanded ? 84 : 44,
              height: expanded ? 84 : 44,
              borderRadius: expanded ? 12 : 12,
            }}
            transition={morphTransition}
            className="relative shrink-0 overflow-hidden bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700 shadow-xs flex items-center justify-center text-stone-400 select-none"
          >
            {track?.artworkUrl && !heroCoverFailed ? (
              <img
                src={track.artworkUrl}
                alt={track.title || "Music cover"}
                referrerPolicy="no-referrer"
                onError={() => setHeroCoverFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <Music2
                className={cn(
                  "transition-[width,height] duration-200",
                  expanded ? "w-7 h-7" : "w-4 h-4",
                )}
              />
            )}
          </motion.div>

          {/* Right Column beside Cover: 44px Compact / 84px Expanded aligned cleanly with Cover */}
          <div
            className={cn(
              "min-w-0 flex-1 flex flex-col",
              expanded ? "h-[84px] justify-between" : "h-[44px] justify-center",
            )}
          >
            <div className="h-[40px] flex items-center justify-between gap-2.5 shrink-0">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <p className="text-[13.5px] font-semibold leading-tight text-stone-900 dark:text-stone-100 truncate">
                    {track
                      ? track.title
                      : expanded
                        ? "Ready to Stream"
                        : "No track selected"}
                  </p>
                  {track && (
                    <button
                      type="button"
                      onClick={() => toggleLikeTrack(track)}
                      title={
                        likedKeySet.has(`${track.trackSource}:${track.externalId}`)
                          ? "Unlike song"
                          : "Like song"
                      }
                      className="w-5 h-5 rounded inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      <Heart
                        className={cn(
                          "w-3.5 h-3.5 transition-colors",
                          likedKeySet.has(`${track.trackSource}:${track.externalId}`)
                            ? "fill-rose-500 text-rose-500"
                            : "text-stone-400 hover:text-rose-500",
                        )}
                      />
                    </button>
                  )}
                  {duckedForCall && (
                    <span className="text-[10.5px] font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0">
                      · Call active
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 text-[11px] leading-tight text-stone-500 dark:text-stone-400 truncate mt-0.5">
                  <span className="truncate">
                    {track
                      ? track.artist
                      : expanded
                        ? isHost || !activeRoom
                          ? "Search online song or paste a link below"
                          : `Hosted by ${activeRoom.hostUsername || activeRoom.ownerUsername || "Host"}`
                        : "Scroll up again to browse online music"}
                  </span>
                  {track && totalDuration > 0 && !expanded && (
                    <span className="font-mono text-[10.5px] tabular-nums text-stone-500 dark:text-stone-400 whitespace-nowrap shrink-0">
                      · {formatTrackTime(currentPositionSec)} /{" "}
                      {formatTrackTime(totalDuration)}
                    </span>
                  )}
                  {activeRoom && !expanded && (
                    <>
                      <span className="text-stone-300 dark:text-stone-600 shrink-0">
                        ·
                      </span>
                      <span
                        title={`${activeRoom.name} (${getPrivacyShortLabel(activeRoom.privacyMode)})`}
                        className="inline-flex items-center gap-1 text-stone-600 dark:text-stone-300 whitespace-nowrap shrink-0 min-w-0"
                      >
                        <PrivacyIcon
                          mode={activeRoom.privacyMode}
                          className="w-3 h-3 text-stone-400 shrink-0"
                        />
                        <span className="font-medium truncate max-w-[96px]">
                          {activeRoom.name}
                        </span>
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

                <AnimatePresence initial={false}>
                  {expanded && (
                    <motion.div
                      key="hero-prev-btn"
                      initial={
                        prefersReducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, width: 0, scale: 0.85 }
                      }
                      animate={{ opacity: 1, width: 28, scale: 1 }}
                      exit={
                        prefersReducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, width: 0, scale: 0.85 }
                      }
                      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden flex items-center justify-center shrink-0"
                    >
                      <button
                        type="button"
                        onClick={prevTrack}
                        disabled={
                          (Boolean(activeRoom) && !isHost) ||
                          !activeRoom ||
                          (activeRoom.queue.length === 0 && !track)
                        }
                        title={
                          activeRoom && !isHost
                            ? `Only room host (${activeRoom.hostUsername || activeRoom.ownerUsername}) can control playback`
                            : "Previous track"
                        }
                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                        aria-label="Previous track"
                      >
                        <SkipBack className="w-3.5 h-3.5" />
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>

                <button
                  type="button"
                  disabled={Boolean(activeRoom) && !isHost}
                  title={
                    activeRoom && !isHost
                      ? `Only room host (${activeRoom.hostUsername || activeRoom.ownerUsername}) can control playback`
                      : activeRoom?.isPlaying
                        ? "Pause"
                        : "Play"
                  }
                  onClick={() => {
                    if (
                      !track &&
                      (!activeRoom ||
                        (activeRoom.queue.length === 0 &&
                          !activeRoom.autoplayEnabled))
                    ) {
                      if (expanded) {
                        setActiveTab("SEARCH");
                      } else {
                        showToast(
                          "Scroll up again to browse online music",
                          "info",
                        );
                      }
                      return;
                    }
                    togglePlayPause();
                  }}
                  className="w-8 h-8 rounded-full bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 inline-flex items-center justify-center disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0 shadow-2xs"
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
                    (Boolean(activeRoom) && !isHost) ||
                    !activeRoom ||
                    (!activeRoom.autoplayEnabled &&
                      activeRoom.queue.length === 0 &&
                      !track)
                  }
                  title={
                    activeRoom && !isHost
                      ? `Only room host (${activeRoom.hostUsername || activeRoom.ownerUsername}) can skip tracks`
                      : "Next track"
                  }
                  className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                  aria-label="Next track"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Scrubber & Room/Volume/Autoplay Row aligned inside bottom half of 84px Hero Cover */}
            <AnimatePresence initial={false}>
              {expanded && (
                <motion.div
                  key="music-hero-controls"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16, ease: "easeOut" }}
                  className="h-[40px] flex flex-col justify-between shrink-0"
                >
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
                      {totalDuration > 0
                        ? formatTrackTime(totalDuration)
                        : "0:00"}
                    </span>
                  </div>

                  <div className="h-[22px] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {activeRoom && (
                        <button
                          type="button"
                          onClick={() => setActiveTab("ROOMS")}
                          title={`Room: ${activeRoom.name} (${getPrivacyShortLabel(activeRoom.privacyMode)}) — Click to switch room`}
                          className="h-[22px] px-2 rounded-md border border-stone-200/90 dark:border-stone-700/80 bg-stone-50 dark:bg-stone-800/70 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-medium text-stone-700 dark:text-stone-200 inline-flex items-center gap-1 cursor-pointer min-w-0 max-w-[165px] transition-colors"
                        >
                          <PrivacyIcon
                            mode={activeRoom.privacyMode}
                            className="w-2.5 h-2.5 text-stone-400 shrink-0"
                          />
                          <span className="truncate">{activeRoom.name}</span>
                          {activeRoom.privacyMode !== "PRIVATE" && (
                            <span className="font-mono tabular-nums text-stone-400 shrink-0">
                              · {activeRoom.listenerCount}
                            </span>
                          )}
                        </button>
                      )}
                      {!isHost && activeRoom && (
                        <span className="text-[10px] text-stone-400 dark:text-stone-500 truncate max-w-[90px]">
                          Host: {activeRoom.hostUsername || activeRoom.ownerUsername}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={toggleMute}
                          className="w-5 h-5 rounded inline-flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:hover:text-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer shrink-0"
                          aria-label={muted ? "Unmute" : "Mute"}
                        >
                          {muted || volume === 0 ? (
                            <VolumeX className="w-3 h-3" />
                          ) : (
                            <Volume2 className="w-3 h-3" />
                          )}
                        </button>
                        <div className="group/volume relative w-12 sm:w-14 h-3 flex items-center">
                          <div className="tophub-slider-track relative w-full h-[3px] rounded-full bg-stone-200/90 dark:bg-stone-800 overflow-hidden">
                            <div
                              className="tophub-slider-fill h-full bg-stone-400 dark:bg-stone-500 transition-[width] duration-150 rounded-full"
                              style={{ width: `${volumePct}%` }}
                            />
                          </div>
                          <div
                            className="tophub-slider-point pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-[#1c1917] dark:bg-[#f5f5f4] ring-1.5 ring-white dark:ring-stone-900 shadow-xs transition-[left,transform] duration-150 group-hover/volume:scale-125"
                            style={{ left: `${volumePct}%` }}
                          />
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={muted ? 0 : volume}
                            onChange={(e) => setVolume(Number(e.target.value))}
                            aria-label="Volume"
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                          />
                        </div>
                      </div>

                      {activeRoom && (
                        <button
                          type="button"
                          disabled={!isHost}
                          onClick={() => toggleAutoplay()}
                          aria-pressed={activeRoom.autoplayEnabled}
                          title={
                            !isHost
                              ? `Only room host (${activeRoom.hostUsername || activeRoom.ownerUsername}) can toggle autoplay`
                              : activeRoom.autoplayEnabled
                                ? "Autoplay ON: automatically continues with trending & same-genre tracks"
                                : "Autoplay OFF: stops when queue finishes"
                          }
                          className={cn(
                            "h-[22px] px-2 rounded-md border text-[10px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0",
                            activeRoom.autoplayEnabled
                              ? "bg-stone-900 text-white border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100"
                              : "bg-white dark:bg-stone-900 text-stone-500 dark:text-stone-400 border-stone-200 dark:border-stone-700 hover:text-stone-900 dark:hover:text-stone-100",
                          )}
                        >
                          <InfinityIcon className="w-2.5 h-2.5 shrink-0" />
                          <span>Autoplay</span>
                        </button>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Hairline bottom progress bar in compact mode (dissolves cleanly when expanded) */}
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
      </motion.div>

      {/* ==================== FIXED 248px STUDIO DRAWER (TOTAL CARD = 360px) ==================== */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="music-expanded-drawer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="h-[248px] shrink-0 border-t border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-950/40 p-2.5 space-y-2 flex flex-col"
          >
            <div
              role="tablist"
              aria-label="Music Hub sections"
              className="grid grid-cols-5 gap-1 p-1 bg-stone-100/90 dark:bg-stone-800/90 border border-stone-200/80 dark:border-stone-700/80 rounded-xl shrink-0"
            >
              {(
                [
                  { id: "SEARCH" as DrawerTab, label: "Search", icon: Search, count: null },
                  {
                    id: "PLAYLISTS" as DrawerTab,
                    label: "Playlists",
                    icon: FolderHeart,
                    count: playlists.length + (likedTracks.length > 0 ? 1 : 0),
                  },
                  {
                    id: "QUEUE" as DrawerTab,
                    label: "Queue",
                    icon: ListMusic,
                    count: activeRoom?.queue.length ? activeRoom.queue.length : null,
                  },
                  {
                    id: "ROOMS" as DrawerTab,
                    label: "Rooms",
                    icon: Radio,
                    count: rooms.length > 0 ? rooms.length : null,
                  },
                  { id: "LYRICS" as DrawerTab, label: "Lyrics", icon: AlignLeft, count: null },
                ] as const
              ).map((tabItem) => {
                const IconComp = tabItem.icon;
                const isSelected = activeTab === tabItem.id;
                return (
                  <button
                    key={tabItem.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setActiveTab(tabItem.id)}
                    className={cn(
                      "h-7 px-1 rounded-lg inline-flex items-center justify-center gap-1 text-[10.5px] font-semibold tracking-tight transition-all cursor-pointer select-none min-w-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stone-400",
                      isSelected
                        ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 border border-stone-200/90 dark:border-stone-700 shadow-2xs"
                        : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-200/50 dark:hover:bg-stone-700/50 border border-transparent",
                    )}
                  >
                    <IconComp
                      className={cn(
                        "w-3 h-3 shrink-0",
                        isSelected
                          ? "text-stone-900 dark:text-stone-100"
                          : "text-stone-400 dark:text-stone-500",
                      )}
                    />
                    <span className="truncate">{tabItem.label}</span>
                    {tabItem.count !== null && tabItem.count > 0 && (
                      <span
                        className={cn(
                          "hidden sm:inline-flex px-1 rounded text-[9px] font-mono tabular-nums font-bold shrink-0",
                          isSelected
                            ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400"
                            : "bg-stone-200/70 dark:bg-stone-700 text-stone-600 dark:text-stone-300",
                        )}
                      >
                        {tabItem.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

                      <AnimatePresence mode="wait" initial={false}>
                        {activeTab === "SEARCH" && (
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
                                      if (
                                        searchQuery.trim().length >= 2 &&
                                        previewResults.length > 0
                                      ) {
                                        setPreviewOpen(true);
                                      }
                                    }}
                                    onKeyDown={handleSearchInputKeyDown}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder={
                                      isHost
                                        ? "Search song, artist, or paste URL..."
                                        : `Host (${activeRoom?.hostUsername || activeRoom?.ownerUsername || "Host"}) controls playback & queue`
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
                                                onClick={() => toggleLikeTrack(item)}
                                                className={cn(
                                                  "w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer",
                                                  likedKeySet.has(`${item.trackSource}:${item.externalId}`)
                                                    ? "text-rose-500 hover:text-rose-600"
                                                    : "text-stone-400 hover:text-stone-600 dark:hover:text-stone-200",
                                                )}
                                                title={likedKeySet.has(`${item.trackSource}:${item.externalId}`) ? "Unlike" : "Like song"}
                                              >
                                                <Heart
                                                  className={cn(
                                                    "w-3 h-3",
                                                    likedKeySet.has(`${item.trackSource}:${item.externalId}`) && "fill-current",
                                                  )}
                                                />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => setTargetTrackForPlaylist(item)}
                                                className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                                                title="Add to playlist"
                                              >
                                                + List
                                              </button>
                                              {isHost && (
                                                <>
                                                  <button
                                                    type="button"
                                                    onClick={() => playNextTrack(item)}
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
                                searchResults.map((item) => (
                                  <div
                                    key={`${item.trackSource}-${item.externalId}`}
                                    className="px-2.5 py-1.5 flex items-center gap-2 hover:bg-stone-50 dark:hover:bg-stone-800/60 transition-colors"
                                  >
                                    <TrackThumbnail
                                      src={item.artworkUrl}
                                      alt={item.title}
                                      size="sm"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <p className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                                        {item.title}
                                      </p>
                                      <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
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
                                        onClick={() => toggleLikeTrack(item)}
                                        className={cn(
                                          "w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer",
                                          likedKeySet.has(`${item.trackSource}:${item.externalId}`)
                                            ? "text-rose-500 hover:text-rose-600"
                                            : "text-stone-400 hover:text-stone-600 dark:hover:text-stone-200",
                                        )}
                                        title={likedKeySet.has(`${item.trackSource}:${item.externalId}`) ? "Unlike" : "Like song"}
                                      >
                                        <Heart
                                          className={cn(
                                            "w-3 h-3",
                                            likedKeySet.has(`${item.trackSource}:${item.externalId}`) && "fill-current",
                                          )}
                                        />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setTargetTrackForPlaylist(item)}
                                        className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                                        title="Add to playlist"
                                      >
                                        + List
                                      </button>
                                      {isHost && (
                                        <button
                                          type="button"
                                          onClick={() => playNextTrack(item)}
                                          className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                                          title="Play next in queue"
                                        >
                                          Next
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={!isHost}
                                        onClick={() => addToQueue(item)}
                                        className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                                        title={
                                          !isHost
                                            ? `Only room host (${activeRoom?.hostUsername || activeRoom?.ownerUsername}) can edit queue`
                                            : "Add to queue"
                                        }
                                      >
                                        + Queue
                                      </button>
                                      {isHost && (
                                        <button
                                          type="button"
                                          onClick={() => playTrackNow(item)}
                                          className="h-6 px-2 rounded bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                                        >
                                          Play
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                ))
                              )}
                            </div>
                          </motion.div>
                        )}

                        {activeTab === "PLAYLISTS" && (
                          <motion.div
                            key="tab-playlists"
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.16 }}
                            className="space-y-2 flex-1 min-h-0 flex flex-col"
                          >
                            {/* Playlist selector chips */}
                            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 shrink-0 scrollbar-thin">
                              <button
                                type="button"
                                onClick={() => setSelectedPlaylistId("LIKED")}
                                className={cn(
                                  "px-2.5 py-1 rounded-md text-[10.5px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0",
                                  selectedPlaylistId === "LIKED"
                                    ? "bg-rose-500 text-white"
                                    : "bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800",
                                )}
                              >
                                <Heart
                                  className={cn(
                                    "w-3 h-3",
                                    selectedPlaylistId === "LIKED"
                                      ? "fill-current"
                                      : "text-rose-500 fill-rose-500/30",
                                  )}
                                />
                                <span>Liked</span>
                                <span
                                  className={cn(
                                    "px-1 py-0.2 rounded text-[9px] tabular-nums",
                                    selectedPlaylistId === "LIKED"
                                      ? "bg-rose-600 text-white"
                                      : "bg-stone-100 dark:bg-stone-800 text-stone-500",
                                  )}
                                >
                                  {likedTracks.length}
                                </span>
                              </button>

                              {playlists.map((pl) => (
                                <button
                                  key={pl.id}
                                  type="button"
                                  onClick={() => setSelectedPlaylistId(pl.id)}
                                  className={cn(
                                    "px-2.5 py-1 rounded-md text-[10.5px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 max-w-[130px]",
                                    selectedPlaylistId === pl.id
                                      ? "bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900"
                                      : "bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800",
                                  )}
                                >
                                  <FolderHeart className="w-3 h-3 text-amber-500 shrink-0" />
                                  <span className="truncate">{pl.name}</span>
                                  <span
                                    className={cn(
                                      "px-1 py-0.2 rounded text-[9px] tabular-nums shrink-0",
                                      selectedPlaylistId === pl.id
                                        ? "bg-stone-800 dark:bg-stone-200 text-stone-300 dark:text-stone-700"
                                        : "bg-stone-100 dark:bg-stone-800 text-stone-500",
                                    )}
                                  >
                                    {pl.trackCount}
                                  </span>
                                </button>
                              ))}

                              <button
                                type="button"
                                onClick={() => setShowNewPlaylistInline(true)}
                                className="px-2 py-1 rounded-md text-[10.5px] font-medium border border-dashed border-stone-300 dark:border-stone-700 text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 hover:border-stone-400 flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <Plus className="w-3 h-3" />
                                <span>New</span>
                              </button>
                            </div>

                            {/* Inline New Playlist Form */}
                            {showNewPlaylistInline && (
                              <div className="p-2 bg-stone-50 dark:bg-stone-900/80 border border-stone-200/80 dark:border-stone-800 rounded-lg flex items-center gap-1.5 shrink-0">
                                <input
                                  type="text"
                                  autoFocus
                                  placeholder="Playlist name..."
                                  value={inlineNewPlaylistName}
                                  onChange={(e) => setInlineNewPlaylistName(e.target.value)}
                                  onKeyDown={async (e) => {
                                    if (e.key === "Enter" && inlineNewPlaylistName.trim()) {
                                      const res = await createPlaylist(inlineNewPlaylistName.trim());
                                      if (res) {
                                        setSelectedPlaylistId(res.id);
                                        setInlineNewPlaylistName("");
                                        setShowNewPlaylistInline(false);
                                      }
                                    } else if (e.key === "Escape") {
                                      setShowNewPlaylistInline(false);
                                      setInlineNewPlaylistName("");
                                    }
                                  }}
                                  className="flex-1 px-2 py-1 bg-white dark:bg-stone-950 border border-stone-300 dark:border-stone-700 rounded text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-1 focus:ring-stone-400"
                                />
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (!inlineNewPlaylistName.trim()) return;
                                    const res = await createPlaylist(inlineNewPlaylistName.trim());
                                    if (res) {
                                      setSelectedPlaylistId(res.id);
                                      setInlineNewPlaylistName("");
                                      setShowNewPlaylistInline(false);
                                    }
                                  }}
                                  disabled={!inlineNewPlaylistName.trim()}
                                  className="px-2 py-1 bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 rounded text-xs font-semibold disabled:opacity-50 cursor-pointer"
                                >
                                  Create
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowNewPlaylistInline(false);
                                    setInlineNewPlaylistName("");
                                  }}
                                  className="p-1 text-stone-400 hover:text-stone-600 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}

                            {/* Playlist Header & Action Dock */}
                            <div className="flex items-center justify-between gap-2 px-1 text-[11px] shrink-0">
                              <div className="min-w-0 flex-1 flex items-center gap-1.5">
                                {selectedPlaylistId === "LIKED" ? (
                                  <>
                                    <Heart className="w-3.5 h-3.5 text-rose-500 fill-current shrink-0" />
                                    <span className="font-semibold text-stone-900 dark:text-stone-100 truncate">
                                      Liked Songs
                                    </span>
                                    <span className="text-stone-400 text-[10px]">
                                      ({likedTracks.length})
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <FolderHeart className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                    <span className="font-semibold text-stone-900 dark:text-stone-100 truncate">
                                      {activePlaylistDetail?.name || "Playlist"}
                                    </span>
                                    <span className="text-stone-400 text-[10px]">
                                      ({activePlaylistDetail?.tracks?.length || 0})
                                    </span>
                                  </>
                                )}
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={
                                    !isHost ||
                                    (selectedPlaylistId === "LIKED"
                                      ? likedTracks.length === 0
                                      : !activePlaylistDetail ||
                                        activePlaylistDetail.tracks.length === 0)
                                  }
                                  onClick={() => {
                                    const tracksToPlay =
                                      selectedPlaylistId === "LIKED"
                                        ? likedTracks
                                        : activePlaylistDetail?.tracks || [];
                                    playPlaylistNow(tracksToPlay);
                                  }}
                                  className="h-6 px-2 rounded bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[10px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1 whitespace-nowrap"
                                  title={!isHost ? "Only host can play tracks" : "Play all tracks"}
                                >
                                  <Play className="w-2.5 h-2.5 fill-current" />
                                  <span>Play All</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={
                                    !isHost ||
                                    (selectedPlaylistId === "LIKED"
                                      ? likedTracks.length === 0
                                      : !activePlaylistDetail ||
                                        activePlaylistDetail.tracks.length === 0)
                                  }
                                  onClick={() => {
                                    const tracksToQueue =
                                      selectedPlaylistId === "LIKED"
                                        ? likedTracks
                                        : activePlaylistDetail?.tracks || [];
                                    addPlaylistToQueue(tracksToQueue);
                                  }}
                                  className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                                  title={!isHost ? "Only host can add to queue" : "Add all to queue"}
                                >
                                  + Queue
                                </button>

                                {selectedPlaylistId !== "LIKED" && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      if (
                                        window.confirm(
                                          `Delete playlist "${activePlaylistDetail?.name || "this playlist"}"?`,
                                        )
                                      ) {
                                        await deletePlaylist(selectedPlaylistId);
                                        setSelectedPlaylistId("LIKED");
                                      }
                                    }}
                                    className="p-1 text-stone-400 hover:text-rose-500 cursor-pointer transition-colors"
                                    title="Delete playlist"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Tracks List */}
                            <div
                              data-music-scrollable="true"
                              className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-lg flex-1 min-h-0 overflow-y-auto divide-y divide-stone-200/70 dark:divide-stone-800"
                            >
                              {selectedPlaylistId === "LIKED" ? (
                                loadingLikes ? (
                                  <div className="h-full flex items-center justify-center gap-2 text-xs text-stone-500">
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                    <span>Loading liked tracks...</span>
                                  </div>
                                ) : likedTracks.length === 0 ? (
                                  <div className="h-full px-4 flex flex-col items-center justify-center gap-1.5 text-center text-stone-500 dark:text-stone-400">
                                    <Heart className="w-6 h-6 text-stone-300 dark:text-stone-600" />
                                    <p className="text-[11px] font-medium">No liked tracks yet</p>
                                    <p className="text-[10px] text-stone-400 max-w-[220px]">
                                      Click the heart icon on any song in Search, Queue, or the player to save it here.
                                    </p>
                                  </div>
                                ) : (
                                  likedTracks.map((item) => (
                                    <div
                                      key={`liked-${item.trackSource}-${item.externalId}`}
                                      className="px-2.5 py-1.5 flex items-center gap-2 hover:bg-stone-50 dark:hover:bg-stone-800/60 transition-colors"
                                    >
                                      <TrackThumbnail
                                        src={item.artworkUrl}
                                        alt={item.title}
                                        size="sm"
                                      />
                                      <div className="min-w-0 flex-1">
                                        <p className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                                          {item.title}
                                        </p>
                                        <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
                                          <span className="font-sans">{item.artist}</span>
                                          {item.durationSec > 0
                                            ? ` · ${formatTrackTime(item.durationSec)}`
                                            : ""}
                                        </p>
                                      </div>
                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => toggleLikeTrack(item)}
                                          className="w-6 h-6 rounded flex items-center justify-center text-rose-500 hover:text-stone-400 transition-colors cursor-pointer"
                                          title="Remove from Liked"
                                        >
                                          <Heart className="w-3 h-3 fill-current" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setTargetTrackForPlaylist(item)}
                                          className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                                          title="Add to playlist"
                                        >
                                          + List
                                        </button>
                                        {isHost && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => playNextTrack(item)}
                                              className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                                              title="Play next in queue"
                                            >
                                              Next
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => playTrackNow(item)}
                                              className="h-6 px-2 rounded bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                                            >
                                              Play
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  ))
                                )
                              ) : loadingPlaylistDetail ? (
                                <div className="h-full flex items-center justify-center gap-2 text-xs text-stone-500">
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  <span>Loading playlist...</span>
                                </div>
                              ) : !activePlaylistDetail ||
                                activePlaylistDetail.tracks.length === 0 ? (
                                <div className="h-full px-4 flex flex-col items-center justify-center gap-1.5 text-center text-stone-500 dark:text-stone-400">
                                  <FolderHeart className="w-6 h-6 text-stone-300 dark:text-stone-600" />
                                  <p className="text-[11px] font-medium">Playlist is empty</p>
                                  <p className="text-[10px] text-stone-400 max-w-[220px]">
                                    Search for tracks and tap "+ List" to add songs to this playlist.
                                  </p>
                                </div>
                              ) : (
                                activePlaylistDetail.tracks.map((item) => (
                                  <div
                                    key={`pl-track-${item.id}`}
                                    className="px-2.5 py-1.5 flex items-center gap-2 hover:bg-stone-50 dark:hover:bg-stone-800/60 transition-colors"
                                  >
                                    <TrackThumbnail
                                      src={item.artworkUrl}
                                      alt={item.title}
                                      size="sm"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <p className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                                        {item.title}
                                      </p>
                                      <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
                                        <span className="font-sans">{item.artist}</span>
                                        {item.durationSec > 0
                                          ? ` · ${formatTrackTime(item.durationSec)}`
                                          : ""}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => toggleLikeTrack(item)}
                                        className={cn(
                                          "w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer",
                                          likedKeySet.has(`${item.trackSource}:${item.externalId}`)
                                            ? "text-rose-500 hover:text-rose-600"
                                            : "text-stone-400 hover:text-stone-600 dark:hover:text-stone-200",
                                        )}
                                        title={
                                          likedKeySet.has(`${item.trackSource}:${item.externalId}`)
                                            ? "Unlike"
                                            : "Like song"
                                        }
                                      >
                                        <Heart
                                          className={cn(
                                            "w-3 h-3",
                                            likedKeySet.has(`${item.trackSource}:${item.externalId}`) &&
                                              "fill-current",
                                          )}
                                        />
                                      </button>
                                      {isHost && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => playNextTrack(item)}
                                            className="h-6 px-1.5 rounded border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10px] font-semibold text-stone-600 dark:text-stone-300 cursor-pointer whitespace-nowrap"
                                            title="Play next in queue"
                                          >
                                            Next
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => playTrackNow(item)}
                                            className="h-6 px-2 rounded bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                                          >
                                            Play
                                          </button>
                                        </>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          removeTrackFromPlaylist(selectedPlaylistId, item.id)
                                        }
                                        className="p-1 text-stone-400 hover:text-rose-500 cursor-pointer"
                                        title="Remove from playlist"
                                      >
                                        <X className="w-3.5 h-3.5" />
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
                            className="space-y-1.5 flex-1 min-h-0 flex flex-col"
                          >
                            <div className="flex items-center justify-between gap-2 text-[10.5px] text-stone-500 shrink-0">
                              <span className="truncate">
                                Queue
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                {activeRoom && (
                                  <button
                                    type="button"
                                    disabled={!isHost}
                                    onClick={() => toggleAutoplay()}
                                    aria-pressed={activeRoom.autoplayEnabled}
                                    title={
                                      !isHost
                                        ? `Only room host (${activeRoom.hostUsername || activeRoom.ownerUsername}) can change autoplay`
                                        : undefined
                                    }
                                    className={cn(
                                      "text-[10.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap",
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
                                {isHost && activeRoom && activeRoom.queue.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={clearQueue}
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
                                      : `Waiting for host (${activeRoom?.hostUsername || activeRoom?.ownerUsername || "Host"}) to queue tracks`}
                                  </p>
                                  {isHost && (
                                    <div className="flex items-center gap-3">
                                      <button
                                        type="button"
                                        onClick={() => setActiveTab("SEARCH")}
                                        className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 underline underline-offset-2 cursor-pointer"
                                      >
                                        Browse music
                                      </button>
                                      <button
                                        type="button"
                                        disabled={reshufflingNext}
                                        onClick={reshuffleNextTrack}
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
                                  {/* -3 Previous Tracks */}
                                  {queueWindow.prev.map(({ track: qTrack, queueIndex }) => (
                                    <div
                                      key={qTrack.id || `prev-${qTrack.externalId}-${queueIndex}`}
                                      className="px-2.5 py-1.5 flex items-center gap-2 opacity-70 hover:opacity-100 hover:bg-stone-50 dark:hover:bg-stone-800/40 transition-colors"
                                    >
                                      <span className="w-7 text-left font-mono text-[9.5px] uppercase tracking-tight text-stone-400 shrink-0">
                                        Prev
                                      </span>
                                      <TrackThumbnail
                                        src={qTrack.artworkUrl}
                                        alt={qTrack.title}
                                        size="sm"
                                      />
                                      <button
                                        type="button"
                                        disabled={!isHost}
                                        onClick={() =>
                                          isHost && qTrack.id && selectQueuedTrack(qTrack.id)
                                        }
                                        title={
                                          !isHost
                                            ? `Only room host (${activeRoom.hostUsername || activeRoom.ownerUsername}) can switch tracks`
                                            : "Play previous track"
                                        }
                                        className={cn(
                                          "min-w-0 flex-1 text-left",
                                          isHost ? "cursor-pointer" : "cursor-default",
                                        )}
                                      >
                                        <p className="text-[11px] font-medium text-stone-700 dark:text-stone-300 truncate">
                                          {qTrack.title}
                                        </p>
                                        <p className="text-[10px] text-stone-400 truncate">
                                          {qTrack.artist}
                                        </p>
                                      </button>
                                      {isHost && qTrack.id && (
                                        <button
                                          type="button"
                                          onClick={() => removeFromQueue(qTrack.id!)}
                                          className="w-5 h-5 rounded inline-flex items-center justify-center text-stone-400 hover:text-red-600 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer shrink-0"
                                          title="Remove from queue"
                                          aria-label={`Remove ${qTrack.title}`}
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  ))}

                                  {/* Current Playing Track */}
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
                                          {queueWindow.current.track.artist} · {queueWindow.current.track.addedBy || "system"}
                                        </p>
                                      </div>
                                      {isHost && queueWindow.current.track.id && (
                                        <button
                                          type="button"
                                          onClick={() => removeFromQueue(queueWindow.current!.track.id!)}
                                          className="w-5 h-5 rounded inline-flex items-center justify-center text-stone-400 hover:text-red-600 hover:bg-stone-200/70 dark:hover:bg-stone-700 cursor-pointer shrink-0"
                                          title="Remove current track"
                                          aria-label={`Remove ${queueWindow.current.track.title}`}
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  )}

                                  {/* +1 Upcoming Next Track + Minimalist Reshuffle Button */}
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
                                          selectQueuedTrack(queueWindow.next.track.id)
                                        }
                                        title={
                                          !isHost
                                            ? `Only room host (${activeRoom.hostUsername || activeRoom.ownerUsername}) can switch tracks`
                                            : "Play next track now"
                                        }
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
                                          onClick={reshuffleNextTrack}
                                          title={
                                            !isHost
                                              ? `Only room host (${activeRoom.hostUsername || activeRoom.ownerUsername}) can reshuffle next track`
                                              : "Reshuffle next track"
                                          }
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
                                            onClick={() => removeFromQueue(queueWindow.next!.track.id!)}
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
                                          onClick={reshuffleNextTrack}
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
                        )}

                        {activeTab === "ROOMS" && (
                          <motion.div
                            key="tab-rooms"
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.16 }}
                            className="space-y-1.5 flex-1 min-h-0 flex flex-col"
                          >
                            {passwordPromptRoom && (
                              <form
                                onSubmit={handleConfirmPasswordJoin}
                                className="bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-lg p-2 space-y-1.5 shrink-0"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <KeyRound className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                                    <span className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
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
                                  <p className="text-[10.5px] text-red-600 dark:text-red-400">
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

                            <div className="flex items-center justify-between gap-2 shrink-0">
                              <span className="text-[10.5px] text-stone-500 truncate">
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
                                className="h-6 px-2 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 hover:bg-stone-100 dark:hover:bg-stone-800 text-[10.5px] font-semibold text-stone-800 dark:text-stone-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Plus className="w-3 h-3" />
                                <span>{showCreateRoom ? "Cancel" : "New Room"}</span>
                              </button>
                            </div>

                            {showCreateRoom && (
                              <form
                                onSubmit={handleCreateRoom}
                                className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-700 rounded-lg p-2 space-y-1.5 shrink-0"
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
                                        "h-6 px-1.5 rounded-md border text-[10px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap",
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
                                    className="h-6 px-2.5 rounded-md bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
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
                              className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-lg flex-1 min-h-0 overflow-y-auto divide-y divide-stone-200/70 dark:divide-stone-800"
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
                                        "px-2.5 py-1.5 flex items-center justify-between gap-2 transition-colors",
                                        isActive
                                          ? "bg-stone-100/80 dark:bg-stone-800/70"
                                          : "hover:bg-stone-50 dark:hover:bg-stone-800/40",
                                      )}
                                    >
                                      <div className="flex items-center gap-2 min-w-0 flex-1">
                                        <div className="w-6 h-6 rounded-md bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700 flex items-center justify-center text-stone-500 shrink-0">
                                          <PrivacyIcon
                                            mode={room.privacyMode}
                                            className="w-3 h-3"
                                          />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-center gap-1 min-w-0">
                                            <span className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                                              {room.name}
                                            </span>
                                            <span className="text-[10px] text-stone-400 whitespace-nowrap shrink-0">
                                              · {getPrivacyShortLabel(room.privacyMode)}
                                            </span>
                                          </div>
                                          <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate">
                                            {room.currentTrack
                                              ? room.currentTrack.title
                                              : `Host: ${room.hostUsername || room.ownerUsername}`}
                                          </p>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-1.5 shrink-0">
                                        {room.privacyMode !== "PRIVATE" && (
                                          <span className="inline-flex items-center gap-0.5 font-mono text-[10px] tabular-nums text-stone-500">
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
                                            "h-6 px-2 rounded text-[10px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0",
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
                                        onClick={() => isHost && seekTo(line.timeSec)}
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
                        )}
                      </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      <AddToPlaylistModal
        isOpen={Boolean(targetTrackForPlaylist)}
        onClose={() => setTargetTrackForPlaylist(null)}
        track={targetTrackForPlaylist}
      />
    </motion.section>
  );
};
