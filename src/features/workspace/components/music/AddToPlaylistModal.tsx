import React, { useState } from "react";
import { Plus, Check, Music2, FolderPlus, X } from "lucide-react";
import { Modal } from "@/shared/ui/Modal";
import { Button } from "@/shared/ui/Button";
import { useMusicPlayer } from "@/shared/contexts/MusicPlayerContext";
import type { MusicTrack } from "./musicTypes";

interface AddToPlaylistModalProps {
  isOpen: boolean;
  onClose: () => void;
  track: MusicTrack | null;
}

export const AddToPlaylistModal: React.FC<AddToPlaylistModalProps> = React.memo(({
  isOpen,
  onClose,
  track,
}) => {
  const { playlists, createPlaylist, addTrackToPlaylist } = useMusicPlayer();
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [addedPlaylistIds, setAddedPlaylistIds] = useState<Set<string>>(new Set());
  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  if (!track) return null;

  const handleAddToExisting = async (playlistId: string) => {
    setIsSubmitting(true);
    const ok = await addTrackToPlaylist(playlistId, track);
    setIsSubmitting(false);
    if (ok) {
      setAddedPlaylistIds((prev) => new Set([...prev, playlistId]));
      if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        onClose();
        setAddedPlaylistIds(new Set());
      }, 400);
    }
  };

  const handleCreateAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlaylistName.trim()) return;
    setIsSubmitting(true);
    const created = await createPlaylist(newPlaylistName.trim());
    if (created) {
      await addTrackToPlaylist(created.id, track);
      setNewPlaylistName("");
      setIsCreatingNew(false);
      onClose();
    }
    setIsSubmitting(false);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Add to Playlist"
      size="sm"
    >
      <div className="space-y-3 p-1">
        {/* Track Preview Header */}
        <div className="flex items-center gap-2.5 p-2 rounded-xl bg-stone-50 dark:bg-stone-850 border border-stone-200/80 dark:border-stone-800">
          {track.artworkUrl ? (
            <img
              src={track.artworkUrl}
              alt={track.title}
              className="w-10 h-10 rounded-lg object-cover border border-stone-200 dark:border-stone-700 shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded-lg bg-stone-200 dark:bg-stone-800 flex items-center justify-center text-stone-400 shrink-0">
              <Music2 className="w-5 h-5" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
              {track.title}
            </p>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
              {track.artist}
            </p>
          </div>
        </div>

        {/* Existing Playlists List */}
        <div className="space-y-1 max-h-52 overflow-y-auto">
          {playlists.length === 0 && !isCreatingNew ? (
            <div className="text-center py-5 space-y-2">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                You don't have any playlists yet.
              </p>
              <Button
                type="button"
                size="xs"
                variant="outline"
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                onClick={() => setIsCreatingNew(true)}
              >
                Create your first playlist
              </Button>
            </div>
          ) : (
            playlists.map((playlist) => {
              const isAdded = addedPlaylistIds.has(playlist.id);
              return (
                <button
                  key={playlist.id}
                  type="button"
                  disabled={isSubmitting || isAdded}
                  onClick={() => handleAddToExisting(playlist.id)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200/80 dark:border-stone-800 hover:bg-stone-50 dark:hover:bg-stone-850 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer disabled:opacity-50"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                      {playlist.name}
                    </p>
                    <p className="text-[10px] text-stone-400 font-mono tabular-nums">
                      {playlist.trackCount} {playlist.trackCount === 1 ? "song" : "songs"}
                    </p>
                  </div>
                  {isAdded ? (
                    <span className="w-6 h-6 rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  ) : (
                    <Plus className="w-4 h-4 text-stone-400 shrink-0" />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Create New Playlist Form / Trigger */}
        {isCreatingNew ? (
          <form
            onSubmit={handleCreateAndAdd}
            className="pt-2 border-t border-stone-200 dark:border-stone-800 space-y-2"
          >
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                placeholder="New playlist name..."
                maxLength={80}
                className="flex-1 h-8 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:border-stone-400"
              />
              <Button
                type="submit"
                size="xs"
                variant="primary"
                disabled={isSubmitting || !newPlaylistName.trim()}
              >
                Create
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                onClick={() => {
                  setIsCreatingNew(false);
                  setNewPlaylistName("");
                }}
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>
          </form>
        ) : (
          playlists.length > 0 && (
            <div className="pt-2 border-t border-stone-200 dark:border-stone-800 flex justify-end">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                leftIcon={<FolderPlus className="w-3.5 h-3.5" />}
                onClick={() => setIsCreatingNew(true)}
              >
                New Playlist
              </Button>
            </div>
          )
        )}
      </div>
    </Modal>
  );
});
