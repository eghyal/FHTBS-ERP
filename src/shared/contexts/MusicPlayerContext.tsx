import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { useLocation } from "react-router-dom";
import { apiFetch } from "@/utils/api";
import { useAuth } from "./AuthContext";
import { useToast } from "./ToastContext";
import { useMeetingSession } from "./MeetingSessionContext";
import {
  isErpOrHrisMusicScope,
  type MusicPrivacyMode,
  type MusicTrack,
  type MusicRoomSummary,
  type HydratedMusicRoomState,
  type MusicLyricsData,
  type MusicPlaylist,
  type MusicPlaylistDetail,
  type MusicLikedTrack,
} from "@/features/workspace/components/music/musicTypes";

import {
  MUSIC_LAST_ROOM_STORAGE_KEY as LAST_ROOM_STORAGE_KEY,
  MUSIC_VOLUME_STORAGE_KEY as VOLUME_STORAGE_KEY,
  loadYouTubeIframeApi,
  computeExpectedPlaybackPosition,
} from "@/features/workspace/components/music/musicEngineUtils";

interface MusicPlayerContextValue {
  rooms: MusicRoomSummary[];
  activeRoom: HydratedMusicRoomState | null;
  isHost: boolean;
  loadingRooms: boolean;
  joiningRoomId: string | null;
  deletingRoomId: string | null;
  passwordPromptRoom: MusicRoomSummary | null;
  setPasswordPromptRoom: (room: MusicRoomSummary | null) => void;
  passwordError: string | null;
  clearPasswordError: () => void;

  volume: number;
  muted: boolean;
  autoplayBlocked: boolean;
  duckedForCall: boolean;
  miniBarDismissed: boolean;

  lyrics: MusicLyricsData;
  loadingLyrics: boolean;
  reshufflingNext: boolean;

  playlists: MusicPlaylist[];
  likedTracks: MusicTrack[];
  likedKeySet: Set<string>;
  loadingPlaylists: boolean;
  loadingLikes: boolean;

  refreshRooms: () => Promise<void>;
  refreshPlaylists: () => Promise<void>;
  refreshLikes: () => Promise<void>;
  createPlaylist: (name: string, description?: string) => Promise<MusicPlaylist | null>;
  deletePlaylist: (playlistId: string) => Promise<boolean>;
  renamePlaylist: (playlistId: string, name: string, description?: string) => Promise<boolean>;
  getPlaylistDetails: (playlistId: string) => Promise<MusicPlaylistDetail | null>;
  addTrackToPlaylist: (playlistId: string, track: MusicTrack) => Promise<boolean>;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<boolean>;
  toggleLikeTrack: (track: MusicTrack) => Promise<boolean>;

  joinRoom: (roomId: string, password?: string) => Promise<boolean>;
  createRoom: (payload: {
    name: string;
    privacyMode: MusicPrivacyMode;
    password?: string;
  }) => Promise<boolean>;
  deleteRoom: (roomId: string) => Promise<boolean>;

  togglePlayPause: () => void;
  seekTo: (positionSec: number) => void;
  nextTrack: () => void;
  prevTrack: () => void;
  selectQueuedTrack: (trackId: string) => void;
  addToQueue: (track: MusicTrack) => void;
  playTrackNow: (track: MusicTrack) => void;
  playNextTrack: (track: MusicTrack) => void;
  playPlaylistNow: (tracks: MusicTrack[]) => void;
  addPlaylistToQueue: (tracks: MusicTrack[]) => void;
  removeFromQueue: (trackId: string) => void;
  clearQueue: () => void;
  reshuffleNextTrack: () => Promise<void>;
  toggleAutoplay: (enabled?: boolean) => void;

  setVolume: (vol: number) => void;
  toggleMute: () => void;
  resumeBlockedAudio: () => void;
  stopAndCloseMiniBar: () => void;
}

export interface MusicPlaybackProgressSnapshot {
  currentPositionSec: number;
  detectedDurationSec: number;
  isActivelyTicking: boolean;
}

interface MusicPlaybackProgressContextValue {
  subscribeProgress: (cb: () => void) => () => void;
  getProgressSnapshot: () => MusicPlaybackProgressSnapshot;
}

export interface MusicPlayerActionsContextValue {
  setPasswordPromptRoom: (room: MusicRoomSummary | null) => void;
  clearPasswordError: () => void;
  refreshRooms: () => Promise<void>;
  refreshPlaylists: () => Promise<void>;
  refreshLikes: () => Promise<void>;
  createPlaylist: (name: string, description?: string) => Promise<MusicPlaylist | null>;
  deletePlaylist: (playlistId: string) => Promise<boolean>;
  renamePlaylist: (playlistId: string, name: string, description?: string) => Promise<boolean>;
  getPlaylistDetails: (playlistId: string) => Promise<MusicPlaylistDetail | null>;
  addTrackToPlaylist: (playlistId: string, track: MusicTrack) => Promise<boolean>;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<boolean>;
  toggleLikeTrack: (track: MusicTrack) => Promise<boolean>;
  joinRoom: (roomId: string, password?: string) => Promise<boolean>;
  createRoom: (payload: {
    name: string;
    privacyMode: MusicPrivacyMode;
    password?: string;
  }) => Promise<boolean>;
  deleteRoom: (roomId: string) => Promise<boolean>;
  togglePlayPause: () => void;
  seekTo: (positionSec: number) => void;
  nextTrack: () => void;
  prevTrack: () => void;
  selectQueuedTrack: (trackId: string) => void;
  addToQueue: (track: MusicTrack) => void;
  playTrackNow: (track: MusicTrack) => void;
  playNextTrack: (track: MusicTrack) => void;
  playPlaylistNow: (tracks: MusicTrack[]) => void;
  addPlaylistToQueue: (tracks: MusicTrack[]) => void;
  removeFromQueue: (trackId: string) => void;
  clearQueue: () => void;
  reshuffleNextTrack: () => Promise<void>;
  toggleAutoplay: (enabled?: boolean) => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  resumeBlockedAudio: () => void;
  stopAndCloseMiniBar: () => void;
}

const MusicPlayerContext = createContext<MusicPlayerContextValue | null>(null);
const MusicPlayerActionsContext = createContext<MusicPlayerActionsContextValue | null>(null);
const MusicPlaybackProgressContext = createContext<MusicPlaybackProgressContextValue | null>(null);

export const MusicPlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isAuthChecking } = useAuth();
  const { pathname } = useLocation();
  const { showToast } = useToast();
  const { socket, isConnected, activeSession, incomingCall, outgoingCall } = useMeetingSession();

  const isMusicScopeActive = useMemo(
    () => isErpOrHrisMusicScope(pathname, user?.username, isAuthChecking),
    [pathname, user?.username, isAuthChecking],
  );
  const isMusicScopeActiveRef = useRef(isMusicScopeActive);
  isMusicScopeActiveRef.current = isMusicScopeActive;

  const [rooms, setRooms] = useState<MusicRoomSummary[]>([]);
  const [activeRoom, setActiveRoom] = useState<HydratedMusicRoomState | null>(null);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [joiningRoomId, setJoiningRoomId] = useState<string | null>(null);
  const [deletingRoomId, setDeletingRoomId] = useState<string | null>(null);
  const [passwordPromptRoom, setPasswordPromptRoom] = useState<MusicRoomSummary | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const detectedDurationRef = useRef(0);
  const progressSubscribersRef = useRef(new Set<() => void>());
  const ytSampleRef = useRef<{ videoId: string | null; posSec: number; sampledAtPerf: number }>({
    videoId: null,
    posSec: 0,
    sampledAtPerf: 0,
  });
  const [volume, setVolumeState] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(VOLUME_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 100) return saved;
    } catch {}
    return 70;
  });
  const [muted, setMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [miniBarDismissed, setMiniBarDismissed] = useState(false);
  const [lyrics, setLyrics] = useState<MusicLyricsData>({ synced: [], plain: null });
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [reshufflingNext, setReshufflingNext] = useState(false);

  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [likedTracks, setLikedTracks] = useState<MusicTrack[]>([]);
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const [loadingLikes, setLoadingLikes] = useState(false);

  const likedKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const t of likedTracks) {
      set.add(`${t.trackSource}:${t.externalId}`);
    }
    return set;
  }, [likedTracks]);

  const duckedForCall = Boolean(activeSession || incomingCall || outgoingCall);

  const isHost = useMemo(() => {
    if (!activeRoom || !user?.username) return false;
    const cleanUser = user.username.trim().toLowerCase();
    const hostName = (activeRoom.hostUsername || activeRoom.ownerUsername || "")
      .trim()
      .toLowerCase();
    return Boolean(hostName) && hostName === cleanUser;
  }, [activeRoom, user?.username]);

  const activeRoomRef = useRef<HydratedMusicRoomState | null>(null);
  activeRoomRef.current = activeRoom;
  const isHostRef = useRef<boolean>(false);
  isHostRef.current = isHost;
  const deletingRoomIdRef = useRef<string | null>(null);
  deletingRoomIdRef.current = deletingRoomId;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const duckedRef = useRef(duckedForCall);
  duckedRef.current = duckedForCall;
  const miniBarDismissedRef = useRef(miniBarDismissed);
  miniBarDismissedRef.current = miniBarDismissed;
  const currentPositionRef = useRef(0);

  // Audio / YouTube engine refs
  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<any>(null);
  const ytReadyRef = useRef(false);
  const ytInitPromiseRef = useRef<Promise<any> | null>(null);
  const ytLoadedVideoIdRef = useRef<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const lastEndedTrackKeyRef = useRef<string>("");
  const lastLyricsKeyRef = useRef<string>("");
  const autoJoinedOnceRef = useRef(false);
  const prewarmYouTubeRef = useRef<(() => void) | null>(null);

  const notifyProgressSubscribers = useCallback(() => {
    progressSubscribersRef.current.forEach((cb) => {
      try {
        cb();
      } catch {}
    });
  }, []);

  const setProgressPosition = useCallback(
    (nextPos: number, nextDur?: number, notify = true) => {
      const clamped = Math.max(0, Number.isFinite(nextPos) ? nextPos : 0);
      currentPositionRef.current = clamped;
      if (typeof nextDur === "number" && Number.isFinite(nextDur)) {
        detectedDurationRef.current = Math.max(0, nextDur);
      }
      if (notify) notifyProgressSubscribers();
    },
    [notifyProgressSubscribers],
  );

  const clearPasswordError = useCallback(() => setPasswordError(null), []);

  // Compute expected server playback position at current wall time
  const getExpectedPosition = useCallback(
    (room: HydratedMusicRoomState | null): number => computeExpectedPlaybackPosition(room),
    [],
  );

  const getProgressSnapshot = useCallback((): MusicPlaybackProgressSnapshot => {
    const room = activeRoomRef.current;
    const track = room?.currentTrack;
    if (!room || !track) {
      return {
        currentPositionSec: 0,
        detectedDurationSec: 0,
        isActivelyTicking: false,
      };
    }

    const activelyPlaying = Boolean(
      room.isPlaying && !duckedRef.current && !miniBarDismissedRef.current,
    );

    if (!activelyPlaying) {
      const pausedPos = Math.max(0, room.playbackPositionSec || currentPositionRef.current || 0);
      currentPositionRef.current = pausedPos;
      return {
        currentPositionSec: pausedPos,
        detectedDurationSec: detectedDurationRef.current || track.durationSec || 0,
        isActivelyTicking: false,
      };
    }

    if (track.trackSource === "DIRECT_AUDIO" && audioElRef.current && !audioElRef.current.paused) {
      const pos = Math.max(0, audioElRef.current.currentTime || 0);
      currentPositionRef.current = pos;
      return {
        currentPositionSec: pos,
        detectedDurationSec: detectedDurationRef.current || track.durationSec || 0,
        isActivelyTicking: true,
      };
    }

    if (
      track.trackSource === "YOUTUBE" &&
      ytSampleRef.current.videoId === track.externalId &&
      ytSampleRef.current.sampledAtPerf > 0
    ) {
      const elapsedSec = Math.max(
        0,
        (performance.now() - ytSampleRef.current.sampledAtPerf) / 1000,
      );
      const maxDur = detectedDurationRef.current || track.durationSec || 0;
      const raw = ytSampleRef.current.posSec + elapsedSec;
      const pos = maxDur > 0 ? Math.min(raw, maxDur) : raw;
      currentPositionRef.current = pos;
      return {
        currentPositionSec: pos,
        detectedDurationSec: maxDur,
        isActivelyTicking: true,
      };
    }

    const expected = getExpectedPosition(room);
    currentPositionRef.current = expected;
    return {
      currentPositionSec: expected,
      detectedDurationSec: detectedDurationRef.current || track.durationSec || 0,
      isActivelyTicking: true,
    };
  }, [getExpectedPosition]);

  const subscribeProgress = useCallback((cb: () => void) => {
    progressSubscribersRef.current.add(cb);
    return () => {
      progressSubscribersRef.current.delete(cb);
    };
  }, []);

  const applyRoomState = useCallback(
    (nextState: HydratedMusicRoomState | null | undefined) => {
      if (!nextState?.id) return;
      activeRoomRef.current = nextState;
      setActiveRoom(nextState);
      ytSampleRef.current = { videoId: null, posSec: 0, sampledAtPerf: 0 };
      const expected = getExpectedPosition(nextState);
      const dur = nextState.currentTrack?.durationSec || 0;
      setProgressPosition(expected, nextState.currentTrack ? dur : 0, true);
    },
    [getExpectedPosition, setProgressPosition],
  );

  const refreshRooms = useCallback(async () => {
    if (!user?.username || !isMusicScopeActiveRef.current) return;
    setLoadingRooms(true);
    try {
      const res = await apiFetch("/api/music/rooms");
      if (res.ok && res.data?.success && Array.isArray(res.data.rooms)) {
        setRooms(res.data.rooms);
      }
    } catch {
      // silent retry on next event
    } finally {
      setLoadingRooms(false);
    }
  }, [user?.username]);

  const refreshPlaylists = useCallback(async () => {
    if (!user?.username || !isMusicScopeActiveRef.current) return;
    setLoadingPlaylists(true);
    try {
      const res = await apiFetch("/api/music/playlists");
      if (res.ok && res.data?.success && Array.isArray(res.data.playlists)) {
        setPlaylists(res.data.playlists);
      }
    } catch {
      // silent
    } finally {
      setLoadingPlaylists(false);
    }
  }, [user?.username]);

  const refreshLikes = useCallback(async () => {
    if (!user?.username || !isMusicScopeActiveRef.current) return;
    setLoadingLikes(true);
    try {
      const res = await apiFetch("/api/music/likes");
      if (res.ok && res.data?.success && Array.isArray(res.data.tracks)) {
        setLikedTracks(res.data.tracks);
      }
    } catch {
      // silent
    } finally {
      setLoadingLikes(false);
    }
  }, [user?.username]);

  const createPlaylist = useCallback(
    async (name: string, description?: string): Promise<MusicPlaylist | null> => {
      try {
        const res = await apiFetch("/api/music/playlists", {
          method: "POST",
          body: JSON.stringify({ name, description }),
        });
        if (res.ok && res.data?.success && res.data.playlist) {
          showToast(`Playlist "${name}" created`, "success");
          await refreshPlaylists();
          return res.data.playlist;
        }
        showToast(res.error || res.data?.error || "Failed to create playlist", "error");
        return null;
      } catch (err: any) {
        showToast(err?.message || "Failed to create playlist", "error");
        return null;
      }
    },
    [refreshPlaylists, showToast],
  );

  const deletePlaylist = useCallback(
    async (playlistId: string): Promise<boolean> => {
      try {
        const res = await apiFetch(`/api/music/playlists/${encodeURIComponent(playlistId)}`, {
          method: "DELETE",
        });
        if (res.ok && res.data?.success) {
          showToast("Playlist removed", "info");
          setPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
          return true;
        }
        showToast(res.error || res.data?.error || "Failed to delete playlist", "error");
        return false;
      } catch (err: any) {
        showToast(err?.message || "Failed to delete playlist", "error");
        return false;
      }
    },
    [showToast],
  );

  const renamePlaylist = useCallback(
    async (playlistId: string, name: string, description?: string): Promise<boolean> => {
      try {
        const res = await apiFetch(`/api/music/playlists/${encodeURIComponent(playlistId)}`, {
          method: "PUT",
          body: JSON.stringify({ name, description }),
        });
        if (res.ok && res.data?.success) {
          showToast("Playlist updated", "success");
          await refreshPlaylists();
          return true;
        }
        showToast(res.error || res.data?.error || "Failed to update playlist", "error");
        return false;
      } catch (err: any) {
        showToast(err?.message || "Failed to update playlist", "error");
        return false;
      }
    },
    [refreshPlaylists, showToast],
  );

  const getPlaylistDetails = useCallback(
    async (playlistId: string): Promise<MusicPlaylistDetail | null> => {
      try {
        const res = await apiFetch(`/api/music/playlists/${encodeURIComponent(playlistId)}`);
        if (res.ok && res.data?.success && res.data.playlist) {
          return res.data.playlist;
        }
        return null;
      } catch {
        return null;
      }
    },
    [],
  );

  const addTrackToPlaylist = useCallback(
    async (playlistId: string, track: MusicTrack): Promise<boolean> => {
      try {
        const res = await apiFetch(
          `/api/music/playlists/${encodeURIComponent(playlistId)}/tracks`,
          {
            method: "POST",
            body: JSON.stringify({ track }),
          },
        );
        if (res.ok && res.data?.success) {
          showToast(`Added "${track.title}" to playlist`, "success");
          await refreshPlaylists();
          return true;
        }
        showToast(res.error || res.data?.error || "Failed to add track", "error");
        return false;
      } catch (err: any) {
        showToast(err?.message || "Failed to add track", "error");
        return false;
      }
    },
    [refreshPlaylists, showToast],
  );

  const removeTrackFromPlaylist = useCallback(
    async (playlistId: string, trackId: string): Promise<boolean> => {
      try {
        const res = await apiFetch(
          `/api/music/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(trackId)}`,
          { method: "DELETE" },
        );
        if (res.ok && res.data?.success) {
          await refreshPlaylists();
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
    [refreshPlaylists],
  );

  const toggleLikeTrack = useCallback(
    async (track: MusicTrack): Promise<boolean> => {
      const key = `${track.trackSource}:${track.externalId}`;
      const isCurrentlyLiked = likedKeySet.has(key);

      // Optimistic update
      if (isCurrentlyLiked) {
        setLikedTracks((prev) => prev.filter((t) => `${t.trackSource}:${t.externalId}` !== key));
      } else {
        setLikedTracks((prev) => [track, ...prev]);
      }

      try {
        const res = await apiFetch("/api/music/likes/toggle", {
          method: "POST",
          body: JSON.stringify({ track }),
        });
        if (res.ok && res.data?.success) {
          const nowLiked = Boolean(res.data.liked);
          showToast(nowLiked ? "Added to Liked Songs" : "Removed from Liked Songs", "info");
          return nowLiked;
        } else {
          refreshLikes();
          return isCurrentlyLiked;
        }
      } catch {
        refreshLikes();
        return isCurrentlyLiked;
      }
    },
    [likedKeySet, refreshLikes, showToast],
  );

  const joinSocketChannel = useCallback(
    (
      roomId: string,
    ): Promise<{ ok: boolean; roomState?: HydratedMusicRoomState; error?: string }> => {
      return new Promise((resolve) => {
        if (!socket || !isConnected) {
          resolve({ ok: false, error: "Real-time channel connecting" });
          return;
        }
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve({ ok: false, error: "Real-time join timed out" });
          }
        }, 2500);
        socket.emit("music:join", { roomId }, (ack: any) => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve(ack || { ok: false });
          }
        });
      });
    },
    [socket, isConnected],
  );

  const joinRoom = useCallback(
    async (roomId: string, password?: string): Promise<boolean> => {
      if (!user?.username || !roomId) return false;
      setJoiningRoomId(roomId);
      setPasswordError(null);
      try {
        const res = await apiFetch(`/api/music/rooms/${encodeURIComponent(roomId)}/join`, {
          method: "POST",
          body: JSON.stringify(password ? { password } : {}),
        });

        if (!res.ok) {
          const errMsg = res.error || res.data?.error || "";
          if (
            res.status === 403 &&
            (res.data?.requiresPassword || errMsg.toLowerCase().includes("password"))
          ) {
            const targetRoom = rooms.find((r) => r.id === roomId) || null;
            if (targetRoom) setPasswordPromptRoom(targetRoom);
            if (password) {
              setPasswordError(errMsg || "Incorrect room password");
            }
            return false;
          }
          showToast(errMsg || "Unable to join music room", "error");
          return false;
        }

        const roomState = res.data?.roomState as HydratedMusicRoomState | undefined;
        if (roomState) {
          setAutoplayBlocked(false);
          setMiniBarDismissed(false);
          applyRoomState(roomState);
          try {
            localStorage.setItem(LAST_ROOM_STORAGE_KEY, roomState.id);
          } catch {}
        }

        setPasswordPromptRoom(null);
        setPasswordError(null);
        const socketAck = await joinSocketChannel(roomId);
        if (socketAck?.ok && socketAck.roomState) {
          applyRoomState(socketAck.roomState);
        }
        await refreshRooms();
        return true;
      } catch (err: any) {
        showToast(err?.message || "Failed to join music room", "error");
        return false;
      } finally {
        setJoiningRoomId(null);
      }
    },
    [user?.username, rooms, showToast, joinSocketChannel, refreshRooms, applyRoomState],
  );

  const createRoom = useCallback(
    async (payload: {
      name: string;
      privacyMode: MusicPrivacyMode;
      password?: string;
    }): Promise<boolean> => {
      try {
        const res = await apiFetch("/api/music/rooms", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          showToast(res.error || res.data?.error || "Failed to create music room", "error");
          return false;
        }
        const created: HydratedMusicRoomState | undefined = res.data?.roomState;
        await refreshRooms();
        if (created?.id) {
          setMiniBarDismissed(false);
          applyRoomState(created);
          try {
            localStorage.setItem(LAST_ROOM_STORAGE_KEY, created.id);
          } catch {}
          const socketAck = await joinSocketChannel(created.id);
          if (socketAck?.ok && socketAck.roomState) {
            applyRoomState(socketAck.roomState);
          }
        }
        showToast(`Created room "${payload.name}"`, "success");
        return true;
      } catch (err: any) {
        showToast(err?.message || "Failed to create music room", "error");
        return false;
      }
    },
    [refreshRooms, joinSocketChannel, showToast, applyRoomState],
  );

  const deleteRoom = useCallback(
    async (roomId: string): Promise<boolean> => {
      if (!roomId || deletingRoomIdRef.current === roomId) return false;
      setDeletingRoomId(roomId);
      deletingRoomIdRef.current = roomId;
      try {
        const wasActive = activeRoomRef.current?.id === roomId;
        if (wasActive && socket && isConnected) {
          socket.emit("music:leave", { roomId });
        }
        const res = await apiFetch(`/api/music/rooms/${encodeURIComponent(roomId)}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          showToast(res.error || res.data?.error || "Failed to delete room", "error");
          return false;
        }
        setRooms((prev) => prev.filter((r) => r.id !== roomId));
        if (passwordPromptRoom?.id === roomId) {
          setPasswordPromptRoom(null);
        }
        if (wasActive) {
          await joinRoom("MROOM-LOUNGE");
        } else {
          await refreshRooms();
        }
        showToast("Room removed", "info");
        return true;
      } catch (err: any) {
        showToast(err?.message || "Failed to delete room", "error");
        return false;
      } finally {
        deletingRoomIdRef.current = null;
        setDeletingRoomId(null);
      }
    },
    [socket, isConnected, refreshRooms, joinRoom, showToast, passwordPromptRoom?.id],
  );

  const emitSocketWithAck = useCallback(
    (event: string, data: any, timeoutMs = 2500): Promise<any | null> => {
      return new Promise((resolve) => {
        if (!socket || !isConnected) {
          resolve(null);
          return;
        }
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, timeoutMs);
        socket.emit(event, data, (ack: any) => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve(ack || null);
          }
        });
      });
    },
    [socket, isConnected],
  );

  const ensureJoinedActiveRoom = useCallback(async (): Promise<HydratedMusicRoomState | null> => {
    if (activeRoomRef.current) return activeRoomRef.current;
    if (!user?.username) return null;

    let preferredId = "MROOM-LOUNGE";
    try {
      const saved = localStorage.getItem(LAST_ROOM_STORAGE_KEY);
      if (saved) preferredId = saved;
    } catch {}

    if (rooms.length > 0) {
      const matched =
        rooms.find((r) => r.id === preferredId && r.hasJoined) ||
        rooms.find((r) => r.id === "MROOM-LOUNGE") ||
        rooms.find((r) => r.hasJoined);
      if (matched) preferredId = matched.id;
    }

    const ok = await joinRoom(preferredId);
    if (!ok && preferredId !== "MROOM-LOUNGE") {
      await joinRoom("MROOM-LOUNGE");
    }
    return activeRoomRef.current;
  }, [user?.username, rooms, joinRoom]);

  // Collaborative playback & queue dispatchers (socket-first with automatic HTTP REST fallback)
  const emitPlaybackUpdate = useCallback(
    async (payload: {
      action: "PLAY" | "PAUSE" | "SEEK" | "SELECT_TRACK" | "NEXT" | "PREV" | "ENDED";
      positionSec?: number;
      trackId?: string;
      finishedTrackId?: string;
    }) => {
      const room = activeRoomRef.current || (await ensureJoinedActiveRoom());
      if (!room) {
        if (payload.action !== "ENDED") {
          showToast("Join a room first", "info");
        }
        return;
      }

      const socketAck = await emitSocketWithAck("music:playback_update", {
        roomId: room.id,
        ...payload,
      });

      if (socketAck !== null) {
        if (socketAck.roomState) {
          applyRoomState(socketAck.roomState);
        }
        if (socketAck.ok === false && socketAck.error && payload.action !== "ENDED") {
          showToast(socketAck.error, "error");
        }
        return;
      }

      // HTTP REST fallback when Socket.IO is connecting or unavailable
      try {
        const res = await apiFetch(`/api/music/rooms/${encodeURIComponent(room.id)}/playback`, {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (res.data?.roomState) {
          applyRoomState(res.data.roomState);
        }
        if (!res.ok && payload.action !== "ENDED") {
          showToast(res.error || res.data?.error || "Playback update failed", "error");
        }
      } catch (err: any) {
        if (payload.action !== "ENDED") {
          showToast(err?.message || "Playback update failed", "error");
        }
      }
    },
    [ensureJoinedActiveRoom, emitSocketWithAck, applyRoomState, showToast],
  );

  const toggleAutoplay = useCallback(
    async (enabled?: boolean) => {
      const room = activeRoomRef.current || (await ensureJoinedActiveRoom());
      if (!room) {
        showToast("Join a room first", "info");
        return;
      }
      const cleanUser = String(user?.username || "")
        .trim()
        .toLowerCase();
      const roomHost = String(room.hostUsername || room.ownerUsername || "")
        .trim()
        .toLowerCase();
      if (!isHostRef.current && roomHost !== cleanUser) {
        showToast(
          `Only room host (${room.hostUsername || room.ownerUsername}) can change autoplay`,
          "info",
        );
        return;
      }
      const nextEnabled = typeof enabled === "boolean" ? enabled : !room.autoplayEnabled;
      setActiveRoom((prev) =>
        prev && prev.id === room.id ? { ...prev, autoplayEnabled: nextEnabled } : prev,
      );

      const socketAck = await emitSocketWithAck("music:autoplay_toggle", {
        roomId: room.id,
        enabled: nextEnabled,
      });

      if (socketAck !== null) {
        if (socketAck.roomState) applyRoomState(socketAck.roomState);
        if (socketAck.ok === false && socketAck.error) {
          showToast(socketAck.error, "error");
        } else {
          showToast(
            nextEnabled ? "Autoplay on: trending & same-genre queue continuation" : "Autoplay off",
            "info",
          );
        }
        return;
      }

      try {
        const res = await apiFetch(`/api/music/rooms/${encodeURIComponent(room.id)}/autoplay`, {
          method: "POST",
          body: JSON.stringify({ enabled: nextEnabled }),
        });
        if (res.data?.roomState) applyRoomState(res.data.roomState);
        if (!res.ok) {
          showToast(res.error || res.data?.error || "Failed to update autoplay", "error");
        } else {
          showToast(
            nextEnabled ? "Autoplay on: trending & same-genre queue continuation" : "Autoplay off",
            "info",
          );
        }
      } catch (err: any) {
        showToast(err?.message || "Failed to update autoplay", "error");
      }
    },
    [ensureJoinedActiveRoom, emitSocketWithAck, applyRoomState, showToast, user?.username],
  );

  const emitQueueMutation = useCallback(
    async (payload: {
      op:
        "ADD" | "PLAY_NOW" | "PLAY_NEXT" | "REMOVE" | "CLEAR" | "RESHUFFLE_NEXT" | "LOAD_PLAYLIST";
      track?: MusicTrack;
      tracks?: MusicTrack[];
      trackId?: string;
      playImmediately?: boolean;
    }): Promise<boolean> => {
      const room = activeRoomRef.current || (await ensureJoinedActiveRoom());
      if (!room) {
        showToast("Join a room first", "info");
        return false;
      }

      const socketAck = await emitSocketWithAck("music:queue_mutate", {
        roomId: room.id,
        ...payload,
      });

      if (socketAck !== null) {
        if (socketAck.roomState) applyRoomState(socketAck.roomState);
        if (socketAck.ok === false) {
          if (socketAck.error) showToast(socketAck.error, "error");
          return false;
        }
        return true;
      }

      // HTTP REST fallback when Socket.IO is connecting or unavailable
      try {
        const res = await apiFetch(`/api/music/rooms/${encodeURIComponent(room.id)}/queue`, {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (res.data?.roomState) applyRoomState(res.data.roomState);
        if (!res.ok) {
          showToast(res.error || res.data?.error || "Queue update failed", "error");
          return false;
        }
        return true;
      } catch (err: any) {
        showToast(err?.message || "Queue update failed", "error");
        return false;
      }
    },
    [ensureJoinedActiveRoom, emitSocketWithAck, applyRoomState, showToast],
  );

  const notifyHostOnly = useCallback(
    (room: HydratedMusicRoomState | null) => {
      const hostName = room?.hostUsername || room?.ownerUsername || "Host";
      showToast(`Only the room host (${hostName}) can control playback or edit the queue`, "info");
    },
    [showToast],
  );

  const togglePlayPause = useCallback(() => {
    const room = activeRoomRef.current;
    if (!room) {
      setAutoplayBlocked(false);
      setMiniBarDismissed(false);
      prewarmYouTubeRef.current?.();
      void emitPlaybackUpdate({ action: "PLAY" });
      return;
    }
    if (!isHostRef.current) {
      notifyHostOnly(room);
      return;
    }
    prewarmYouTubeRef.current?.();
    if (!room.currentTrack && room.queue.length === 0) {
      if (room.autoplayEnabled) {
        setAutoplayBlocked(false);
        setMiniBarDismissed(false);
        void emitPlaybackUpdate({ action: "NEXT" });
        return;
      }
      showToast("Search or add an online track first", "info");
      return;
    }
    setAutoplayBlocked(false);
    setMiniBarDismissed(false);
    if (room.isPlaying) {
      void emitPlaybackUpdate({ action: "PAUSE", positionSec: currentPositionRef.current });
    } else {
      void emitPlaybackUpdate({ action: "PLAY", positionSec: currentPositionRef.current });
    }
  }, [emitPlaybackUpdate, showToast, notifyHostOnly]);

  const seekTo = useCallback(
    (positionSec: number) => {
      const room = activeRoomRef.current;
      if (!room) return;
      if (!isHostRef.current) {
        notifyHostOnly(room);
        return;
      }
      const nextPos = Math.max(0, positionSec);
      ytSampleRef.current = {
        videoId: room.currentTrack?.trackSource === "YOUTUBE" ? room.currentTrack.externalId : null,
        posSec: nextPos,
        sampledAtPerf: performance.now(),
      };
      setProgressPosition(nextPos, undefined, true);
      void emitPlaybackUpdate({ action: "SEEK", positionSec: nextPos });
    },
    [emitPlaybackUpdate, notifyHostOnly, setProgressPosition],
  );

  const nextTrack = useCallback(() => {
    const room = activeRoomRef.current;
    if (room && !isHostRef.current) {
      notifyHostOnly(room);
      return;
    }
    setAutoplayBlocked(false);
    setMiniBarDismissed(false);
    prewarmYouTubeRef.current?.();
    void emitPlaybackUpdate({ action: "NEXT" });
  }, [emitPlaybackUpdate, notifyHostOnly]);

  const prevTrack = useCallback(() => {
    const room = activeRoomRef.current;
    if (room && !isHostRef.current) {
      notifyHostOnly(room);
      return;
    }
    setMiniBarDismissed(false);
    prewarmYouTubeRef.current?.();
    void emitPlaybackUpdate({ action: "PREV" });
  }, [emitPlaybackUpdate, notifyHostOnly]);

  const selectQueuedTrack = useCallback(
    (trackId: string) => {
      const room = activeRoomRef.current;
      if (room && !isHostRef.current) {
        notifyHostOnly(room);
        return;
      }
      setAutoplayBlocked(false);
      setMiniBarDismissed(false);
      prewarmYouTubeRef.current?.();
      void emitPlaybackUpdate({ action: "SELECT_TRACK", trackId });
    },
    [emitPlaybackUpdate, notifyHostOnly],
  );

  const addToQueue = useCallback(
    (track: MusicTrack) => {
      const room = activeRoomRef.current;
      if (room && !isHostRef.current) {
        notifyHostOnly(room);
        return;
      }
      emitQueueMutation({ op: "ADD", track }).then((ok) => {
        if (ok) showToast(`Added "${track.title}" to queue`, "success");
      });
    },
    [emitQueueMutation, showToast, notifyHostOnly],
  );

  const playTrackNow = useCallback(
    (track: MusicTrack) => {
      const room = activeRoomRef.current;
      if (room && !isHostRef.current) {
        notifyHostOnly(room);
        return;
      }
      setAutoplayBlocked(false);
      setMiniBarDismissed(false);
      if (track.trackSource !== "DIRECT_AUDIO") {
        prewarmYouTubeRef.current?.();
      }
      void emitQueueMutation({ op: "PLAY_NOW", track });
    },
    [emitQueueMutation, notifyHostOnly],
  );

  const playNextTrack = useCallback(
    (track: MusicTrack) => {
      const room = activeRoomRef.current;
      if (room && !isHostRef.current) {
        notifyHostOnly(room);
        return;
      }
      setAutoplayBlocked(false);
      setMiniBarDismissed(false);
      emitQueueMutation({ op: "PLAY_NEXT", track }).then((ok) => {
        if (ok) showToast(`"${track.title}" will play next`, "success");
      });
    },
    [emitQueueMutation, showToast, notifyHostOnly],
  );

  const playPlaylistNow = useCallback(
    (tracks: MusicTrack[]) => {
      const room = activeRoomRef.current;
      if (room && !isHostRef.current) {
        notifyHostOnly(room);
        return;
      }
      if (!tracks || tracks.length === 0) return;
      setAutoplayBlocked(false);
      setMiniBarDismissed(false);
      prewarmYouTubeRef.current?.();
      emitQueueMutation({ op: "LOAD_PLAYLIST", tracks, playImmediately: true }).then((ok) => {
        if (ok) showToast(`Playing playlist (${tracks.length} tracks)`, "success");
      });
    },
    [emitQueueMutation, showToast, notifyHostOnly],
  );

  const addPlaylistToQueue = useCallback(
    (tracks: MusicTrack[]) => {
      const room = activeRoomRef.current;
      if (room && !isHostRef.current) {
        notifyHostOnly(room);
        return;
      }
      if (!tracks || tracks.length === 0) return;
      emitQueueMutation({ op: "LOAD_PLAYLIST", tracks, playImmediately: false }).then((ok) => {
        if (ok) showToast(`Added ${tracks.length} tracks to queue`, "success");
      });
    },
    [emitQueueMutation, showToast, notifyHostOnly],
  );

  const stopAndCloseMiniBar = useCallback(() => {
    setMiniBarDismissed(true);
    miniBarDismissedRef.current = true;
    setAutoplayBlocked(false);

    if (audioElRef.current) {
      audioElRef.current.pause();
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.pauseVideo();
      } catch {}
    }

    const room = activeRoomRef.current;
    if (!room) return;

    if (isHostRef.current && (room.privacyMode === "PRIVATE" || room.listenerCount <= 1)) {
      if (socket && isConnected && room.isPlaying) {
        socket.emit("music:playback_update", {
          roomId: room.id,
          action: "PAUSE",
          positionSec: 0,
        });
      }
      setActiveRoom((prev) =>
        prev ? { ...prev, isPlaying: false, playbackPositionSec: 0 } : null,
      );
      setProgressPosition(0, undefined, true);
    } else {
      if (socket && isConnected) {
        socket.emit("music:leave", { roomId: room.id });
      }
      setActiveRoom((prev) => (prev ? { ...prev, isPlaying: false } : null));
    }
  }, [socket, isConnected]);

  const removeFromQueue = useCallback(
    (trackId: string) => {
      const room = activeRoomRef.current;
      if (!room) return;
      if (!isHostRef.current) {
        notifyHostOnly(room);
        return;
      }
      emitQueueMutation({ op: "REMOVE", trackId });
    },
    [emitQueueMutation, notifyHostOnly],
  );

  const clearQueue = useCallback(() => {
    const room = activeRoomRef.current;
    if (!room) return;
    if (!isHostRef.current) {
      notifyHostOnly(room);
      return;
    }
    emitQueueMutation({ op: "CLEAR" });
  }, [emitQueueMutation, notifyHostOnly]);

  const reshuffleNextTrack = useCallback(async () => {
    const room = activeRoomRef.current;
    if (!room) return;
    if (!isHostRef.current) {
      notifyHostOnly(room);
      return;
    }
    setReshufflingNext(true);
    try {
      await emitQueueMutation({ op: "RESHUFFLE_NEXT" });
    } finally {
      setReshufflingNext(false);
    }
  }, [emitQueueMutation, notifyHostOnly]);

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(vol)));
    setVolumeState(clamped);
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
    } catch {}
    if (clamped > 0 && mutedRef.current) setMuted(false);
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((prev) => !prev);
  }, []);

  // Auto-advance & Two-Tier Trending/Same-Genre Autoplay when a track finishes playing
  // Non-host listeners never skip/advance tracks early while host is active
  const handleLocalTrackEnded = useCallback(() => {
    if (!isMusicScopeActiveRef.current) return;
    const room = activeRoomRef.current;
    if (!room || !room.currentTrack || !room.isPlaying) return;
    if (!isHostRef.current) {
      // Allow fallback ENDED only if server host is offline and track genuinely elapsed
      const dur = room.currentTrack.durationSec || 0;
      const elapsed = getExpectedPosition(room);
      const hostConnected = room.listeners.some(
        (l) =>
          l.username.trim().toLowerCase() ===
          (room.hostUsername || room.ownerUsername || "").trim().toLowerCase(),
      );
      if (hostConnected || dur <= 0 || elapsed < Math.max(0, dur - 3)) {
        return;
      }
    }
    const finishedTrackId = room.currentTrack.id || room.currentTrack.externalId;
    const trackKey = `${room.id}:${finishedTrackId}:${Math.floor(Date.now() / 3000)}`;
    if (lastEndedTrackKeyRef.current === trackKey) return;
    lastEndedTrackKeyRef.current = trackKey;
    emitPlaybackUpdate({ action: "ENDED", finishedTrackId });
  }, [emitPlaybackUpdate, getExpectedPosition]);

  const handleLocalTrackEndedRef = useRef(handleLocalTrackEnded);
  handleLocalTrackEndedRef.current = handleLocalTrackEnded;

  // Initialize hidden HTML5 <audio> element once
  useEffect(() => {
    const audio = new Audio();
    audio.preload = "auto";
    audio.addEventListener("ended", () => {
      handleLocalTrackEndedRef.current();
    });
    audio.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setProgressPosition(currentPositionRef.current, audio.duration, true);
      }
    });
    audioElRef.current = audio;

    return () => {
      audio.pause();
      audio.src = "";
      audioElRef.current = null;
    };
  }, [setProgressPosition]);

  // Reset when user logs out, and pause / skip background music when outside ERP & HRIS scope
  useEffect(() => {
    if (!user?.username) {
      setRooms([]);
      setPlaylists([]);
      setLikedTracks([]);
      setActiveRoom(null);
      ytSampleRef.current = { videoId: null, posSec: 0, sampledAtPerf: 0 };
      setProgressPosition(0, 0, true);
      autoJoinedOnceRef.current = false;
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current.src = "";
      }
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.stopVideo();
        } catch {}
      }
      return;
    }
    if (!isMusicScopeActive) {
      setAutoplayBlocked(false);
      if (audioElRef.current && !audioElRef.current.paused) {
        audioElRef.current.pause();
      }
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {}
      }
      return;
    }
    refreshRooms();
    refreshPlaylists();
    refreshLikes();
  }, [
    user?.username,
    isMusicScopeActive,
    refreshRooms,
    refreshPlaylists,
    refreshLikes,
    setProgressPosition,
  ]);

  // Auto-join default or previously used accessible room immediately via HTTP REST (ERP & HRIS only)
  useEffect(() => {
    if (
      !user?.username ||
      !isMusicScopeActive ||
      activeRoomRef.current ||
      autoJoinedOnceRef.current ||
      rooms.length === 0
    ) {
      return;
    }

    let preferredId = "MROOM-LOUNGE";
    try {
      const saved = localStorage.getItem(LAST_ROOM_STORAGE_KEY);
      if (saved && rooms.some((r) => r.id === saved && r.hasJoined)) {
        preferredId = saved;
      }
    } catch {}

    const target =
      rooms.find((r) => r.id === preferredId && r.hasJoined) ||
      rooms.find((r) => r.id === "MROOM-LOUNGE") ||
      rooms.find((r) => r.hasJoined);

    if (target) {
      autoJoinedOnceRef.current = true;
      joinRoom(target.id);
    }
  }, [user?.username, isMusicScopeActive, rooms, joinRoom]);

  // Subscribe/re-subscribe active room on Socket.IO whenever socket connects or reconnects inside ERP & HRIS
  useEffect(() => {
    if (!user?.username || !isMusicScopeActive || !isConnected || !socket || !activeRoom?.id)
      return;
    joinSocketChannel(activeRoom.id).then((ack) => {
      if (ack?.ok && ack.roomState) {
        applyRoomState(ack.roomState);
      }
    });
  }, [
    user?.username,
    isMusicScopeActive,
    isConnected,
    socket,
    activeRoom?.id,
    joinSocketChannel,
    applyRoomState,
  ]);

  // Listen for real-time music room events over shared team Socket.IO channel
  useEffect(() => {
    if (!socket) return;

    const handleRoomState = (nextState: HydratedMusicRoomState) => {
      if (!nextState?.id) return;
      if (activeRoomRef.current && activeRoomRef.current.id !== nextState.id) return;
      setActiveRoom(nextState);
      ytSampleRef.current = { videoId: null, posSec: 0, sampledAtPerf: 0 };
      setProgressPosition(
        getExpectedPosition(nextState),
        nextState.currentTrack?.durationSec || detectedDurationRef.current,
        true,
      );
    };

    const handleListenersUpdate = (payload: {
      roomId: string;
      listeners: HydratedMusicRoomState["listeners"];
      listenerCount: number;
      hostUsername?: string;
    }) => {
      setActiveRoom((prev) =>
        prev && prev.id === payload.roomId
          ? {
              ...prev,
              listeners: payload.listeners,
              listenerCount: payload.listenerCount,
              hostUsername: payload.hostUsername || prev.hostUsername,
            }
          : prev,
      );
    };

    const handleRoomsChanged = () => {
      refreshRooms();
    };

    const handleRoomClosed = (payload: { roomId: string }) => {
      if (deletingRoomIdRef.current === payload.roomId) {
        return;
      }
      if (activeRoomRef.current?.id === payload.roomId) {
        showToast("Current music room was closed", "info");
        joinRoom("MROOM-LOUNGE");
      }
      refreshRooms();
    };

    socket.on("music:room_state", handleRoomState);
    socket.on("music:listeners_update", handleListenersUpdate);
    socket.on("music:rooms_changed", handleRoomsChanged);
    socket.on("music:room_closed", handleRoomClosed);

    return () => {
      socket.off("music:room_state", handleRoomState);
      socket.off("music:listeners_update", handleListenersUpdate);
      socket.off("music:rooms_changed", handleRoomsChanged);
      socket.off("music:room_closed", handleRoomClosed);
    };
  }, [socket, refreshRooms, joinRoom, showToast, getExpectedPosition]);

  // Ensure YouTube Player exists lazily when a YouTube track is active (concurrency-safe)
  const ensureYouTubePlayer = useCallback(async () => {
    if (ytPlayerRef.current && ytReadyRef.current) return ytPlayerRef.current;
    if (ytInitPromiseRef.current) return ytInitPromiseRef.current;
    if (!ytHostRef.current) return null;

    const promise = (async () => {
      const YT = await loadYouTubeIframeApi();
      if (!YT || !YT.Player || !ytHostRef.current) return null;
      if (ytPlayerRef.current && ytReadyRef.current) return ytPlayerRef.current;

      return await new Promise((resolve) => {
        let settled = false;
        const finish = (val: any) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        const readyTimeout = window.setTimeout(() => {
          finish(ytReadyRef.current ? ytPlayerRef.current : null);
        }, 8000);

        try {
          ytHostRef.current!.innerHTML = "";
          const mountNode = document.createElement("div");
          ytHostRef.current!.appendChild(mountNode);

          const player = new YT.Player(mountNode, {
            height: "120",
            width: "120",
            playerVars: {
              autoplay: 0,
              controls: 0,
              disablekb: 1,
              enablejsapi: 1,
              fs: 0,
              modestbranding: 1,
              playsinline: 1,
              rel: 0,
              origin: window.location.origin,
            },
            events: {
              onReady: () => {
                window.clearTimeout(readyTimeout);
                ytReadyRef.current = true;
                try {
                  player.setVolume(mutedRef.current ? 0 : volumeRef.current);
                } catch {}
                finish(player);
              },
              onStateChange: (evt: any) => {
                const state = evt?.data;
                if (state === YT.PlayerState.PLAYING) {
                  if (!isMusicScopeActiveRef.current) {
                    try {
                      player.pauseVideo();
                    } catch {}
                    return;
                  }
                  setAutoplayBlocked(false);
                  try {
                    const dur = Number(player.getDuration?.() || 0);
                    const cur = Number(player.getCurrentTime?.() || 0);
                    const vid = activeRoomRef.current?.currentTrack?.externalId || null;
                    ytSampleRef.current = {
                      videoId: vid,
                      posSec: Math.max(0, cur),
                      sampledAtPerf: performance.now(),
                    };
                    setProgressPosition(cur, dur > 0 ? dur : detectedDurationRef.current, true);
                  } catch {}
                } else if (state === YT.PlayerState.ENDED) {
                  if (isMusicScopeActiveRef.current) {
                    handleLocalTrackEndedRef.current();
                  }
                }
              },
              onError: () => {
                // Only the room host advances past a broken/unembeddable YouTube track
                if (
                  isMusicScopeActiveRef.current &&
                  isHostRef.current &&
                  activeRoomRef.current?.isPlaying
                ) {
                  setAutoplayBlocked(false);
                  window.setTimeout(() => {
                    if (
                      isMusicScopeActiveRef.current &&
                      isHostRef.current &&
                      activeRoomRef.current?.isPlaying
                    ) {
                      handleLocalTrackEndedRef.current();
                    }
                  }, 900);
                }
              },
            },
          });
          ytPlayerRef.current = player;
        } catch {
          window.clearTimeout(readyTimeout);
          finish(null);
        }
      });
    })();

    ytInitPromiseRef.current = promise;
    try {
      const resolvedPlayer = await promise;
      if (!ytReadyRef.current) {
        ytInitPromiseRef.current = null;
        ytPlayerRef.current = null;
      }
      return resolvedPlayer;
    } catch {
      ytInitPromiseRef.current = null;
      ytPlayerRef.current = null;
      return null;
    }
  }, []);

  prewarmYouTubeRef.current = () => {
    if (!isMusicScopeActiveRef.current) return;
    void ensureYouTubePlayer();
  };

  // Apply volume & mute changes smoothly to both engines
  useEffect(() => {
    const effectiveVol = muted || duckedForCall ? 0 : volume;
    if (audioElRef.current) {
      audioElRef.current.volume = effectiveVol / 100;
      audioElRef.current.muted = muted || duckedForCall;
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        if (muted || duckedForCall) {
          ytPlayerRef.current.mute();
        } else {
          ytPlayerRef.current.unMute();
          ytPlayerRef.current.setVolume(volume);
        }
      } catch {}
    }
  }, [volume, muted, duckedForCall]);

  // Synchronize underlying HTML5 / YouTube engines with server-authoritative room state (ERP & HRIS only)
  useEffect(() => {
    const room = activeRoom;
    const track = room?.currentTrack || null;
    const shouldPlay = Boolean(
      isMusicScopeActive && room?.isPlaying && track && !duckedForCall && !miniBarDismissed,
    );
    const targetPos = getExpectedPosition(room);
    const audio = audioElRef.current;

    if (!isMusicScopeActive) {
      if (audio && !audio.paused) {
        audio.pause();
      }
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {}
      }
      setAutoplayBlocked(false);
      ytSampleRef.current = { videoId: null, posSec: 0, sampledAtPerf: 0 };
      return;
    }

    if (!track) {
      ytLoadedVideoIdRef.current = null;
      if (audio) {
        audio.pause();
        if (audio.src) audio.removeAttribute("src");
      }
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {}
      }
      ytSampleRef.current = { videoId: null, posSec: 0, sampledAtPerf: 0 };
      setProgressPosition(0, 0, true);
      return;
    }

    if (track.trackSource === "DIRECT_AUDIO" && track.streamUrl) {
      // Stop YouTube player if switching engines
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.pauseVideo();
        } catch {}
      }
      ytLoadedVideoIdRef.current = null;

      if (audio) {
        if (audio.src !== track.streamUrl) {
          audio.src = track.streamUrl;
          audio.currentTime = targetPos;
        } else if (Math.abs(audio.currentTime - targetPos) > 2.4) {
          audio.currentTime = targetPos;
        }
        audio.volume = mutedRef.current || duckedRef.current ? 0 : volumeRef.current / 100;

        if (shouldPlay) {
          audio
            .play()
            .then(() => setAutoplayBlocked(false))
            .catch(() => setAutoplayBlocked(true));
        } else {
          audio.pause();
          setAutoplayBlocked(false);
        }
      }
      return;
    }

    // Track is YOUTUBE -> Pause HTML5 audio and route to headless YT player
    if (audio && !audio.paused) {
      audio.pause();
    }

    let cancelled = false;
    (async () => {
      const player = await ensureYouTubePlayer();
      if (cancelled || !player || !ytReadyRef.current) return;

      const isNewVideo = ytLoadedVideoIdRef.current !== track.externalId;
      ytLoadedVideoIdRef.current = track.externalId;

      try {
        if (mutedRef.current || duckedRef.current) {
          player.mute();
        } else {
          player.unMute();
          player.setVolume(volumeRef.current);
        }

        if (isNewVideo) {
          if (shouldPlay) {
            player.loadVideoById({ videoId: track.externalId, startSeconds: targetPos });
          } else {
            player.cueVideoById({ videoId: track.externalId, startSeconds: targetPos });
          }
        } else {
          const curYtTime = Number(player.getCurrentTime?.() || 0);
          if (Math.abs(curYtTime - targetPos) > 2.5) {
            player.seekTo(targetPos, true);
          }
          const ytState = player.getPlayerState?.();
          if (shouldPlay && ytState !== 1) {
            player.playVideo();
          } else if (!shouldPlay && (ytState === 1 || ytState === 3)) {
            player.pauseVideo();
          }
        }

        if (shouldPlay) {
          window.setTimeout(() => {
            if (cancelled) return;
            try {
              const st = player.getPlayerState?.();
              if (activeRoomRef.current?.isPlaying && !duckedRef.current && st !== 1 && st !== 3) {
                setAutoplayBlocked(true);
              }
            } catch {}
          }, 1200);
        } else {
          setAutoplayBlocked(false);
        }
      } catch {}
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeRoom,
    isMusicScopeActive,
    duckedForCall,
    miniBarDismissed,
    ensureYouTubePlayer,
    getExpectedPosition,
  ]);

  const resumeBlockedAudio = useCallback(() => {
    if (!isMusicScopeActiveRef.current) return;
    setAutoplayBlocked(false);
    const room = activeRoomRef.current;
    if (!room?.currentTrack) return;
    const targetPos = getExpectedPosition(room);

    if (room.currentTrack.trackSource === "DIRECT_AUDIO" && audioElRef.current) {
      audioElRef.current.currentTime = targetPos;
      audioElRef.current.play().catch(() => {});
    } else if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.seekTo(targetPos, true);
        if (!mutedRef.current && !duckedRef.current) {
          ytPlayerRef.current.unMute();
          ytPlayerRef.current.setVolume(volumeRef.current);
        }
        ytPlayerRef.current.playVideo();
      } catch {}
    }
  }, [getExpectedPosition]);

  // Visibility-aware background engine sampler (0 React re-renders)
  useEffect(() => {
    const syncEngineSample = () => {
      if (!isMusicScopeActiveRef.current) return;
      if (typeof document !== "undefined" && document.hidden) return;
      const room = activeRoomRef.current;
      const track = room?.currentTrack;
      if (!room || !track) return;

      if (!room.isPlaying || duckedRef.current || miniBarDismissedRef.current) {
        ytSampleRef.current = { videoId: null, posSec: 0, sampledAtPerf: 0 };
        const pausedPos = Math.max(0, room.playbackPositionSec || 0);
        const changed = Math.abs(currentPositionRef.current - pausedPos) > 0.01;
        if (changed) {
          setProgressPosition(pausedPos, undefined, true);
        }
        return;
      }

      if (
        track.trackSource === "DIRECT_AUDIO" &&
        audioElRef.current &&
        !audioElRef.current.paused
      ) {
        setProgressPosition(audioElRef.current.currentTime || 0, undefined, false);
        return;
      }

      if (track.trackSource === "YOUTUBE" && ytPlayerRef.current && ytReadyRef.current) {
        try {
          const st = ytPlayerRef.current.getPlayerState?.();
          if (st === 1) {
            const cur = Number(ytPlayerRef.current.getCurrentTime?.() || 0);
            const dur = Number(ytPlayerRef.current.getDuration?.() || 0);
            const prevDur = detectedDurationRef.current;
            ytSampleRef.current = {
              videoId: track.externalId,
              posSec: Math.max(0, cur),
              sampledAtPerf: performance.now(),
            };
            setProgressPosition(
              cur,
              dur > 0 ? dur : prevDur,
              dur > 0 && Math.abs(dur - prevDur) > 0.2,
            );
            return;
          }
        } catch {}
      }

      setProgressPosition(getExpectedPosition(room), undefined, false);
    };

    if (!isMusicScopeActive) return;

    syncEngineSample();
    const timer = window.setInterval(syncEngineSample, 500);
    const onVisibility = () => {
      if (!document.hidden) syncEngineSample();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isMusicScopeActive, getExpectedPosition, setProgressPosition]);

  // Fetch synced lyrics cleanly whenever active track changes inside ERP & HRIS
  useEffect(() => {
    const track = activeRoom?.currentTrack;
    if (!track || !user?.username || !isMusicScopeActive) {
      lastLyricsKeyRef.current = "";
      setLyrics({ synced: [], plain: null });
      return;
    }

    const key = `${track.externalId}::${track.title}`;
    if (lastLyricsKeyRef.current === key) return;
    lastLyricsKeyRef.current = key;

    let cancelled = false;
    setLoadingLyrics(true);
    const params = new URLSearchParams({
      title: track.title,
      artist: track.artist || "",
      duration: String(Math.round(track.durationSec || 0)),
    });

    apiFetch(`/api/music/lyrics?${params.toString()}`)
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.data?.success) {
          setLyrics({
            synced: Array.isArray(res.data.synced) ? res.data.synced : [],
            plain: res.data.plain || null,
          });
        } else {
          setLyrics({ synced: [], plain: null });
        }
      })
      .catch(() => {
        if (!cancelled) setLyrics({ synced: [], plain: null });
      })
      .finally(() => {
        if (!cancelled) setLoadingLyrics(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeRoom?.currentTrack, user?.username, isMusicScopeActive]);

  const playerContextValue = useMemo<MusicPlayerContextValue>(
    () => ({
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
      miniBarDismissed,
      lyrics,
      loadingLyrics,
      reshufflingNext,
      playlists,
      likedTracks,
      likedKeySet,
      loadingPlaylists,
      loadingLikes,
      refreshRooms,
      refreshPlaylists,
      refreshLikes,
      createPlaylist,
      deletePlaylist,
      renamePlaylist,
      getPlaylistDetails,
      addTrackToPlaylist,
      removeTrackFromPlaylist,
      toggleLikeTrack,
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
      stopAndCloseMiniBar,
    }),
    [
      rooms,
      activeRoom,
      isHost,
      loadingRooms,
      joiningRoomId,
      deletingRoomId,
      passwordPromptRoom,
      passwordError,
      clearPasswordError,
      volume,
      muted,
      autoplayBlocked,
      duckedForCall,
      miniBarDismissed,
      lyrics,
      loadingLyrics,
      reshufflingNext,
      playlists,
      likedTracks,
      likedKeySet,
      loadingPlaylists,
      loadingLikes,
      refreshRooms,
      refreshPlaylists,
      refreshLikes,
      createPlaylist,
      deletePlaylist,
      renamePlaylist,
      getPlaylistDetails,
      addTrackToPlaylist,
      removeTrackFromPlaylist,
      toggleLikeTrack,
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
      stopAndCloseMiniBar,
    ],
  );

  const actionsContextValue = useMemo<MusicPlayerActionsContextValue>(
    () => ({
      setPasswordPromptRoom,
      clearPasswordError,
      refreshRooms,
      refreshPlaylists,
      refreshLikes,
      createPlaylist,
      deletePlaylist,
      renamePlaylist,
      getPlaylistDetails,
      addTrackToPlaylist,
      removeTrackFromPlaylist,
      toggleLikeTrack,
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
      stopAndCloseMiniBar,
    }),
    [
      clearPasswordError,
      refreshRooms,
      refreshPlaylists,
      refreshLikes,
      createPlaylist,
      deletePlaylist,
      renamePlaylist,
      getPlaylistDetails,
      addTrackToPlaylist,
      removeTrackFromPlaylist,
      toggleLikeTrack,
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
      stopAndCloseMiniBar,
    ],
  );

  const progressContextValue = useMemo<MusicPlaybackProgressContextValue>(
    () => ({
      subscribeProgress,
      getProgressSnapshot,
    }),
    [subscribeProgress, getProgressSnapshot],
  );

  return (
    <MusicPlayerContext.Provider value={playerContextValue}>
      <MusicPlayerActionsContext.Provider value={actionsContextValue}>
        <MusicPlaybackProgressContext.Provider value={progressContextValue}>
          {children}
        </MusicPlaybackProgressContext.Provider>
      </MusicPlayerActionsContext.Provider>
      {/* Offscreen 1x1 host container for built-in YouTube Audio/Video IFrame engine */}
      <div
        ref={ytHostRef}
        aria-hidden="true"
        className="fixed -bottom-16 -left-16 w-px h-px opacity-0 pointer-events-none overflow-hidden"
      />
    </MusicPlayerContext.Provider>
  );
};

export function useMusicPlayer(): MusicPlayerContextValue {
  const ctx = useContext(MusicPlayerContext);
  if (!ctx) {
    throw new Error("useMusicPlayer must be used inside MusicPlayerProvider");
  }
  return ctx;
}

export function useMusicActions(): MusicPlayerActionsContextValue {
  const ctx = useContext(MusicPlayerActionsContext);
  if (!ctx) {
    throw new Error("useMusicActions must be used inside MusicPlayerProvider");
  }
  return ctx;
}

export function useMusicProgressControl(): MusicPlaybackProgressContextValue {
  const ctx = useContext(MusicPlaybackProgressContext);
  if (!ctx) {
    throw new Error("useMusicProgressControl must be used inside MusicPlayerProvider");
  }
  return ctx;
}
