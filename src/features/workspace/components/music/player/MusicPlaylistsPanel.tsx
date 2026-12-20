import React, { useState, useEffect, memo } from "react";
import { motion } from "motion/react";
import { Heart, FolderHeart, Plus, X, Play, Trash2, Loader2 } from "lucide-react";
import { cn } from "@/utils/format";
import {
  formatTrackTime,
  type MusicTrack,
  type MusicPlaylist,
  type MusicPlaylistDetail,
} from "@/features/workspace/components/music/musicTypes";
import { TrackThumbnail } from "./MusicSharedUI";

interface MusicPlaylistsPanelProps {
  isHost: boolean;
  playlists: MusicPlaylist[];
  likedTracks: MusicTrack[];
  likedKeySet: Set<string>;
  loadingLikes: boolean;
  getPlaylistDetails: (id: string) => Promise<MusicPlaylistDetail | null>;
  createPlaylist: (name: string) => Promise<MusicPlaylist | null>;
  deletePlaylist: (id: string) => Promise<boolean>;
  removeTrackFromPlaylist: (playlistId: string, itemId: string) => Promise<boolean>;
  onToggleLikeTrack: (track: MusicTrack) => void;
  onSelectTrackForPlaylist: (track: MusicTrack) => void;
  onPlayNextTrack: (track: MusicTrack) => void;
  onPlayTrackNow: (track: MusicTrack) => void;
  onPlayPlaylistNow: (tracks: MusicTrack[]) => void;
  onAddPlaylistToQueue: (tracks: MusicTrack[]) => void;
}

export const MusicPlaylistsPanel = memo(function MusicPlaylistsPanel({
  isHost,
  playlists,
  likedTracks,
  likedKeySet,
  loadingLikes,
  getPlaylistDetails,
  createPlaylist,
  deletePlaylist,
  removeTrackFromPlaylist,
  onToggleLikeTrack,
  onSelectTrackForPlaylist,
  onPlayNextTrack,
  onPlayTrackNow,
  onPlayPlaylistNow,
  onAddPlaylistToQueue,
}: MusicPlaylistsPanelProps) {
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>("LIKED");
  const [activePlaylistDetail, setActivePlaylistDetail] =
    useState<MusicPlaylistDetail | null>(null);
  const [loadingPlaylistDetail, setLoadingPlaylistDetail] = useState(false);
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

  const activeTracks =
    selectedPlaylistId === "LIKED"
      ? likedTracks
      : activePlaylistDetail?.tracks || [];

  return (
    <motion.div
      key="tab-playlists"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.16 }}
      className="space-y-2 flex-1 min-h-0 flex flex-col"
    >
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

      <div className="flex items-center justify-between gap-2 px-1 text-[11px] shrink-0">
        <div className="min-w-0 flex-1 flex items-center gap-1.5">
          {selectedPlaylistId === "LIKED" ? (
            <>
              <Heart className="w-3.5 h-3.5 text-rose-500 fill-current shrink-0" />
              <span className="font-semibold text-stone-900 dark:text-stone-100 truncate">
                Liked Songs
              </span>
              <span className="text-stone-400 text-[10px]">({likedTracks.length})</span>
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
            disabled={!isHost || activeTracks.length === 0}
            onClick={() => onPlayPlaylistNow(activeTracks)}
            className="h-6 px-2 rounded bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[10px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1 whitespace-nowrap"
            title={!isHost ? "Only host can play tracks" : "Play all tracks"}
          >
            <Play className="w-2.5 h-2.5 fill-current" />
            <span>Play All</span>
          </button>

          <button
            type="button"
            disabled={!isHost || activeTracks.length === 0}
            onClick={() => onAddPlaylistToQueue(activeTracks)}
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
                <TrackThumbnail src={item.artworkUrl} alt={item.title} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                    {item.title}
                  </p>
                  <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
                    <span className="font-sans">{item.artist}</span>
                    {item.durationSec > 0 ? ` · ${formatTrackTime(item.durationSec)}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleLikeTrack(item)}
                    className="w-6 h-6 rounded flex items-center justify-center text-rose-500 hover:text-stone-400 transition-colors cursor-pointer"
                    title="Remove from Liked"
                  >
                    <Heart className="w-3 h-3 fill-current" />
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
                        onClick={() => onPlayTrackNow(item)}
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
        ) : !activePlaylistDetail || activePlaylistDetail.tracks.length === 0 ? (
          <div className="h-full px-4 flex flex-col items-center justify-center gap-1.5 text-center text-stone-500 dark:text-stone-400">
            <FolderHeart className="w-6 h-6 text-stone-300 dark:text-stone-600" />
            <p className="text-[11px] font-medium">Playlist is empty</p>
            <p className="text-[10px] text-stone-400 max-w-[220px]">
              Search for tracks and tap "+ List" to add songs to this playlist.
            </p>
          </div>
        ) : (
          activePlaylistDetail.tracks.map((item) => {
            const liked = likedKeySet.has(`${item.trackSource}:${item.externalId}`);
            return (
              <div
                key={`pl-track-${item.id}`}
                className="px-2.5 py-1.5 flex items-center gap-2 hover:bg-stone-50 dark:hover:bg-stone-800/60 transition-colors"
              >
                <TrackThumbnail src={item.artworkUrl} alt={item.title} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate">
                    {item.title}
                  </p>
                  <p className="text-[10px] text-stone-500 dark:text-stone-400 truncate font-mono tabular-nums">
                    <span className="font-sans">{item.artist}</span>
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
                        onClick={() => onPlayTrackNow(item)}
                        className="h-6 px-2 rounded bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Play
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      selectedPlaylistId &&
                      item.id &&
                      removeTrackFromPlaylist(selectedPlaylistId, item.id)
                    }
                    className="p-1 text-stone-400 hover:text-rose-500 cursor-pointer"
                    title="Remove from playlist"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </motion.div>
  );
});
