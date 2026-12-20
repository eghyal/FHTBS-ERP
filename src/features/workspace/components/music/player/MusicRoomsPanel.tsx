import React, { useState, useCallback, memo } from "react";
import { motion } from "motion/react";
import { KeyRound, X, Headphones, Plus, Loader2, Users, Trash2, Check, Lock } from "lucide-react";
import { useToast } from "@/shared/contexts/ToastContext";
import { cn } from "@/utils/format";
import {
  getPrivacyShortLabel,
  type MusicPrivacyMode,
  type HydratedMusicRoomState,
  type MusicRoomSummary,
} from "@/features/workspace/components/music/musicTypes";
import { PrivacyIcon } from "./MusicSharedUI";

const PRIVACY_OPTIONS = [
  { id: "PUBLIC", label: "Public" },
  { id: "PUBLIC_PASSWORD", label: "Password" },
  { id: "PRIVATE", label: "Private" },
] as const;

interface MusicRoomsPanelProps {
  rooms: MusicRoomSummary[];
  activeRoom: HydratedMusicRoomState | null;
  loadingRooms: boolean;
  joiningRoomId: string | null;
  deletingRoomId: string | null;
  passwordPromptRoom: MusicRoomSummary | null;
  passwordError: string | null;
  currentUsername?: string;
  currentUserRole?: string;
  onSetPasswordPromptRoom: (room: MusicRoomSummary | null) => void;
  onClearPasswordError: () => void;
  onJoinRoom: (roomId: string, password?: string) => Promise<boolean | void>;
  onCreateRoom: (payload: {
    name: string;
    privacyMode: MusicPrivacyMode;
    password?: string;
  }) => Promise<boolean>;
  onDeleteRoom: (roomId: string) => Promise<boolean | void>;
}

export const MusicRoomsPanel = memo(function MusicRoomsPanel({
  rooms,
  activeRoom,
  loadingRooms,
  joiningRoomId,
  deletingRoomId,
  passwordPromptRoom,
  passwordError,
  currentUsername,
  currentUserRole,
  onSetPasswordPromptRoom,
  onClearPasswordError,
  onJoinRoom,
  onCreateRoom,
  onDeleteRoom,
}: MusicRoomsPanelProps) {
  const { showToast } = useToast();
  const [showCreateRoom, setShowCreateRoom] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [newPrivacyMode, setNewPrivacyMode] = useState<MusicPrivacyMode>("PUBLIC");
  const [newRoomPassword, setNewRoomPassword] = useState("");
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [joinPasswordInput, setJoinPasswordInput] = useState("");

  const handleRoomClick = useCallback(
    async (room: MusicRoomSummary) => {
      if (activeRoom?.id === room.id) return;
      if (room.privacyMode === "PUBLIC_PASSWORD" && !room.hasJoined) {
        onClearPasswordError();
        setJoinPasswordInput("");
        onSetPasswordPromptRoom(room);
        return;
      }
      await onJoinRoom(room.id);
    },
    [activeRoom?.id, onClearPasswordError, onSetPasswordPromptRoom, onJoinRoom],
  );

  const handleConfirmPasswordJoin = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!passwordPromptRoom || !joinPasswordInput.trim()) return;
      await onJoinRoom(passwordPromptRoom.id, joinPasswordInput);
    },
    [passwordPromptRoom, joinPasswordInput, onJoinRoom],
  );

  const handleCreateRoomSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!newRoomName.trim()) return;
      if (newPrivacyMode === "PUBLIC_PASSWORD" && newRoomPassword.trim().length < 3) {
        showToast("Password must be at least 3 characters", "error");
        return;
      }
      setCreatingRoom(true);
      const ok = await onCreateRoom({
        name: newRoomName.trim(),
        privacyMode: newPrivacyMode,
        password: newPrivacyMode === "PUBLIC_PASSWORD" ? newRoomPassword : undefined,
      });
      setCreatingRoom(false);
      if (ok) {
        setNewRoomName("");
        setNewRoomPassword("");
        setShowCreateRoom(false);
      }
    },
    [newRoomName, newPrivacyMode, newRoomPassword, onCreateRoom, showToast],
  );

  return (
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
                onSetPasswordPromptRoom(null);
                onClearPasswordError();
                setJoinPasswordInput("");
              }}
              className="text-stone-400 hover:text-stone-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {passwordError && (
            <p className="text-[10.5px] text-red-600 dark:text-red-400">{passwordError}</p>
          )}
          <div className="flex items-center gap-1.5">
            <input
              type="password"
              value={joinPasswordInput}
              onChange={(e) => setJoinPasswordInput(e.target.value)}
              placeholder="Enter room password"
              autoFocus
              className="flex-1 h-7 px-2.5 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:border-stone-400"
            />
            <button
              type="submit"
              disabled={!joinPasswordInput.trim() || joiningRoomId === passwordPromptRoom.id}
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
              {activeRoom.listeners.map((l) => l.displayName).join(", ")}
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
          onSubmit={handleCreateRoomSubmit}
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
            {PRIVACY_OPTIONS.map((opt) => (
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
                <PrivacyIcon mode={opt.id} className="w-2.5 h-2.5" />
                <span>{opt.label}</span>
              </button>
            ))}
          </div>

          {newPrivacyMode === "PUBLIC_PASSWORD" && (
            <input
              type="password"
              value={newRoomPassword}
              onChange={(e) => setNewRoomPassword(e.target.value)}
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
              {creatingRoom && <Loader2 className="w-3 h-3 animate-spin" />}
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
              room.isDefaultLounge || room.id.startsWith("MROOM-PRIV-");
            const canDelete =
              !isProtectedAnchor &&
              (room.ownerUsername.toLowerCase() === currentUsername?.toLowerCase() ||
                ["FC", "ADMIN", "SUPERADMIN"].includes(
                  String(currentUserRole || "").toUpperCase(),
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
                    <PrivacyIcon mode={room.privacyMode} className="w-3 h-3" />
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
                        onDeleteRoom(room.id);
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
                    disabled={isActive || joiningRoomId === room.id || isDeleting}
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
                    ) : room.privacyMode === "PUBLIC_PASSWORD" && !room.hasJoined ? (
                      <Lock className="w-2.5 h-2.5" />
                    ) : null}
                    <span>
                      {isActive
                        ? "Joined"
                        : room.privacyMode === "PUBLIC_PASSWORD" && !room.hasJoined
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
  );
});
