import React, { useState, useEffect, useMemo, useCallback } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Music2,
  Search,
  ListMusic,
  Radio,
  AlignLeft,
  Infinity as InfinityIcon,
  Heart,
  FolderHeart,
} from "lucide-react";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { useMusicPlayer } from "@/shared/contexts/MusicPlayerContext";
import { cn } from "@/utils/format";
import {
  type MusicTrack,
  getPrivacyShortLabel,
} from "./musicTypes";
import { AddToPlaylistModal } from "./AddToPlaylistModal";
import { PrivacyIcon } from "@/features/workspace/components/music/player/MusicSharedUI";
import {
  CompactProgressCaption,
  CompactBottomProgressBar,
  ExpandedProgressScrubber,
  MusicLyricsPanel,
} from "@/features/workspace/components/music/player/MusicProgressViews";
import { MusicSearchPanel } from "@/features/workspace/components/music/player/MusicSearchPanel";
import { MusicPlaylistsPanel } from "@/features/workspace/components/music/player/MusicPlaylistsPanel";
import { MusicQueuePanel } from "@/features/workspace/components/music/player/MusicQueuePanel";
import { MusicRoomsPanel } from "@/features/workspace/components/music/player/MusicRoomsPanel";

type DrawerTab = "SEARCH" | "PLAYLISTS" | "QUEUE" | "ROOMS" | "LYRICS";

interface OverviewMusicPlayerProps {
  stage: "COMPACT" | "EXPANDED";
  onRequestExpand?: () => void;
}

const TOPHUB_MORPH_SPRING = {
  type: "spring" as const,
  stiffness: 290,
  damping: 30,
  mass: 0.9,
};

export const OverviewMusicPlayer: React.FC<OverviewMusicPlayerProps> = React.memo(({
  stage,
  onRequestExpand,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const prefersReducedMotion = useReducedMotion();
  const morphTransition = useMemo(
    () => (prefersReducedMotion ? { duration: 0.14 } : TOPHUB_MORPH_SPRING),
    [prefersReducedMotion],
  );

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
    loadingLikes,
    createPlaylist,
    deletePlaylist,
    getPlaylistDetails,
    removeTrackFromPlaylist,
    toggleLikeTrack,
  } = useMusicPlayer();

  const expanded = stage === "EXPANDED";
  const [activeTab, setActiveTab] = useState<DrawerTab>("SEARCH");
  const [targetTrackForPlaylist, setTargetTrackForPlaylist] =
    useState<MusicTrack | null>(null);

  const track = activeRoom?.currentTrack || null;
  const [heroCoverFailed, setHeroCoverFailed] = useState(false);
  useEffect(() => {
    setHeroCoverFailed(false);
  }, [track?.artworkUrl]);

  const volumePct = useMemo(() => {
    if (muted) return 0;
    return Math.max(0, Math.min(100, volume));
  }, [muted, volume]);

  const hostDisplayLabel =
    activeRoom?.hostUsername || activeRoom?.ownerUsername || "Host";

  useEffect(() => {
    if (passwordPromptRoom) {
      onRequestExpand?.();
      setActiveTab("ROOMS");
    }
  }, [passwordPromptRoom, onRequestExpand]);

  const handlePlayButtonClick = useCallback(() => {
    if (
      !track &&
      (!activeRoom ||
        (activeRoom.queue.length === 0 && !activeRoom.autoplayEnabled))
    ) {
      if (expanded) {
        setActiveTab("SEARCH");
      } else {
        showToast("Scroll up again to browse online music", "info");
      }
      return;
    }
    togglePlayPause();
  }, [track, activeRoom, expanded, showToast, togglePlayPause]);

  const handleBrowseMusic = useCallback(() => setActiveTab("SEARCH"), []);
  const handleClosePlaylistModal = useCallback(
    () => setTargetTrackForPlaylist(null),
    [],
  );

  const tabs = useMemo(
    () =>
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
      ] as const,
    [playlists.length, likedTracks.length, activeRoom?.queue.length, rooms.length],
  );

  const isTrackLiked = track
    ? likedKeySet.has(`${track.trackSource}:${track.externalId}`)
    : false;

  return (
    <motion.section
      aria-label="Collaborative Team Music Player"
      initial={false}
      animate={{ height: expanded ? 360 : 72 }}
      transition={morphTransition}
      className="w-full bg-white dark:bg-stone-900 border border-stone-200/85 dark:border-stone-800 rounded-2xl overflow-hidden shadow-xs flex flex-col"
    >
      {/* PERSISTENT MORPHING HERO HEADER (72px -> 112px) */}
      <motion.div
        initial={false}
        animate={{ height: expanded ? 112 : 72 }}
        transition={morphTransition}
        className="relative px-4 pt-[14px] shrink-0 overflow-hidden"
      >
        <div className="flex items-start gap-3">
          <motion.div
            initial={false}
            animate={{
              width: expanded ? 84 : 44,
              height: expanded ? 84 : 44,
              borderRadius: 12,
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
                      title={isTrackLiked ? "Unlike song" : "Like song"}
                      className="w-5 h-5 rounded inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      <Heart
                        className={cn(
                          "w-3.5 h-3.5 transition-colors",
                          isTrackLiked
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
                          : `Hosted by ${hostDisplayLabel}`
                        : "Scroll up again to browse online music"}
                  </span>
                  {track && !expanded && (
                    <CompactProgressCaption trackDurationSec={track.durationSec} />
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
                            ? `Only room host (${hostDisplayLabel}) can control playback`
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
                      ? `Only room host (${hostDisplayLabel}) can control playback`
                      : activeRoom?.isPlaying
                        ? "Pause"
                        : "Play"
                  }
                  onClick={handlePlayButtonClick}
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
                      ? `Only room host (${hostDisplayLabel}) can skip tracks`
                      : "Next track"
                  }
                  className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:text-stone-400 dark:hover:text-stone-100 dark:hover:bg-stone-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                  aria-label="Next track"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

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
                  <ExpandedProgressScrubber
                    track={track}
                    isHost={isHost}
                    onSeekTo={seekTo}
                  />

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
                          Host: {hostDisplayLabel}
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
                              ? `Only room host (${hostDisplayLabel}) can toggle autoplay`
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

        <CompactBottomProgressBar expanded={expanded} track={track} />
      </motion.div>

      {/* FIXED 248px STUDIO DRAWER */}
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
              {tabs.map((tabItem) => {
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
                <MusicSearchPanel
                  expanded={expanded}
                  isHost={isHost}
                  hostDisplayLabel={hostDisplayLabel}
                  likedKeySet={likedKeySet}
                  onToggleLikeTrack={toggleLikeTrack}
                  onSelectTrackForPlaylist={setTargetTrackForPlaylist}
                  onPlayNextTrack={playNextTrack}
                  onAddToQueue={addToQueue}
                  onPlayTrackNow={playTrackNow}
                />
              )}

              {activeTab === "PLAYLISTS" && (
                <MusicPlaylistsPanel
                  isHost={isHost}
                  playlists={playlists}
                  likedTracks={likedTracks}
                  likedKeySet={likedKeySet}
                  loadingLikes={loadingLikes}
                  getPlaylistDetails={getPlaylistDetails}
                  createPlaylist={createPlaylist}
                  deletePlaylist={deletePlaylist}
                  removeTrackFromPlaylist={removeTrackFromPlaylist}
                  onToggleLikeTrack={toggleLikeTrack}
                  onSelectTrackForPlaylist={setTargetTrackForPlaylist}
                  onPlayNextTrack={playNextTrack}
                  onPlayTrackNow={playTrackNow}
                  onPlayPlaylistNow={playPlaylistNow}
                  onAddPlaylistToQueue={addPlaylistToQueue}
                />
              )}

              {activeTab === "QUEUE" && (
                <MusicQueuePanel
                  activeRoom={activeRoom}
                  track={track}
                  isHost={isHost}
                  hostDisplayLabel={hostDisplayLabel}
                  reshufflingNext={reshufflingNext}
                  onToggleAutoplay={toggleAutoplay}
                  onClearQueue={clearQueue}
                  onBrowseMusic={handleBrowseMusic}
                  onReshuffleNextTrack={reshuffleNextTrack}
                  onSelectQueuedTrack={selectQueuedTrack}
                  onRemoveFromQueue={removeFromQueue}
                />
              )}

              {activeTab === "ROOMS" && (
                <MusicRoomsPanel
                  rooms={rooms}
                  activeRoom={activeRoom}
                  loadingRooms={loadingRooms}
                  joiningRoomId={joiningRoomId}
                  deletingRoomId={deletingRoomId}
                  passwordPromptRoom={passwordPromptRoom}
                  passwordError={passwordError}
                  currentUsername={user?.username}
                  currentUserRole={user?.role}
                  onSetPasswordPromptRoom={setPasswordPromptRoom}
                  onClearPasswordError={clearPasswordError}
                  onJoinRoom={joinRoom}
                  onCreateRoom={createRoom}
                  onDeleteRoom={deleteRoom}
                />
              )}

              {activeTab === "LYRICS" && (
                <MusicLyricsPanel
                  track={track}
                  lyrics={lyrics}
                  loadingLyrics={loadingLyrics}
                  isHost={isHost}
                  onSeekTo={seekTo}
                />
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      <AddToPlaylistModal
        isOpen={Boolean(targetTrackForPlaylist)}
        onClose={handleClosePlaylistModal}
        track={targetTrackForPlaylist}
      />
    </motion.section>
  );
});
