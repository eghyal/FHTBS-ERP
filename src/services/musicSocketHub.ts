/**
 * Real-Time Collaborative Music Room Engine & Socket.IO Hub
 * Manages server-authoritative playback timestamps, collaborative queue mutations,
 * room access validation (PUBLIC, PUBLIC_PASSWORD, PRIVATE), and live listener presence.
 */

import type { Server as SocketIOServer, Socket } from "socket.io";
import crypto from "crypto";
import db from "../db/database.ts";
import {
  inferGenreLabel,
  resolveNextAutoplayTrack,
} from "./musicDiscoveryService.ts";

export type MusicPrivacyMode = "PUBLIC" | "PUBLIC_PASSWORD" | "PRIVATE";
export type MusicTrackSource = "YOUTUBE" | "DIRECT_AUDIO";

export interface MusicTrackPayload {
  id: string;
  trackSource: MusicTrackSource;
  externalId: string;
  title: string;
  artist: string;
  album?: string | null;
  genre?: string | null;
  artworkUrl?: string | null;
  streamUrl?: string | null;
  durationSec: number;
  addedBy: string;
  sortOrder: number;
}

export interface MusicListenerInfo {
  username: string;
  displayName: string;
  department: string;
  joinedAt: string;
}

export interface HydratedMusicRoomState {
  id: string;
  name: string;
  privacyMode: MusicPrivacyMode;
  ownerUsername: string;
  hostUsername: string;
  hasPassword: boolean;
  autoplayEnabled: boolean;
  currentTrack: MusicTrackPayload | null;
  isPlaying: boolean;
  playbackPositionSec: number;
  playbackUpdatedAtMs: number;
  queue: MusicTrackPayload[];
  listeners: MusicListenerInfo[];
  listenerCount: number;
}

export interface MusicRoomSummary {
  id: string;
  name: string;
  privacyMode: MusicPrivacyMode;
  ownerUsername: string;
  hostUsername: string;
  hasPassword: boolean;
  autoplayEnabled: boolean;
  hasJoined: boolean;
  isDefaultLounge: boolean;
  isPersonalPrivate: boolean;
  currentTrack: MusicTrackPayload | null;
  isPlaying: boolean;
  listenerCount: number;
  queueCount: number;
}

interface ListenerSocketEntry {
  socketId: string;
  username: string;
  displayName: string;
  department: string;
  joinedAt: string;
}

// In-memory runtime presence: roomId -> Map<socketId, ListenerSocketEntry>
const activeMusicListeners = new Map<string, Map<string, ListenerSocketEntry>>();
// Reverse index for O(1) disconnect cleanup: socketId -> Set<roomId>
const socketMusicRooms = new Map<string, Set<string>>();
// Stable session host username for system-seeded rooms (e.g. MROOM-LOUNGE)
const activeSessionHostByRoom = new Map<string, string>();
// REST fallback host tracking when listeners join/control via HTTP before Socket.IO connects
const activeRestHostByRoom = new Map<string, { username: string; seenAtMs: number }>();
const REST_HOST_TTL_MS = 2 * 60 * 1000;
// In-memory anti-repeat externalId window (last 25 played per room)
const roomRecentExternalIds = new Map<string, string[]>();
// Per-room locks preventing concurrent autoplay or reshuffle operations
const roomAutoplayInFlight = new Map<string, boolean>();
const roomReshuffleInFlight = new Map<string, boolean>();

function recordPlayedExternalId(roomId: string, externalId?: string | null) {
  if (!roomId || !externalId) return;
  const list = roomRecentExternalIds.get(roomId) || [];
  const next = [externalId, ...list.filter((x) => x !== externalId)].slice(0, 25);
  roomRecentExternalIds.set(roomId, next);
}

export function getRoomListeners(roomId: string): MusicListenerInfo[] {
  const roomMap = activeMusicListeners.get(roomId);
  if (!roomMap || roomMap.size === 0) return [];
  const deduped = new Map<string, MusicListenerInfo>();
  for (const entry of roomMap.values()) {
    const key = entry.username.toLowerCase();
    if (!deduped.has(key)) {
      deduped.set(key, {
        username: entry.username,
        displayName: entry.displayName,
        department: entry.department,
        joinedAt: entry.joinedAt,
      });
    }
  }
  return Array.from(deduped.values());
}

export function getRoomListenerCount(roomId: string): number {
  return getRoomListeners(roomId).length;
}

/**
 * Promotes an acting REST user as host of a system-owned room (e.g. MROOM-LOUNGE)
 * when no connected socket listener is currently holding host.
 */
export function ensureRestHostForSystemRoom(roomRow: any, username: string): void {
  const owner = String(roomRow?.owner_username || "").trim();
  const cleanUser = String(username || "").trim();
  if (!roomRow?.id || !cleanUser || owner.toLowerCase() !== "system") return;

  const roomId = String(roomRow.id);
  const listeners = getRoomListeners(roomId);
  if (listeners.length > 0) return;

  const existing = activeRestHostByRoom.get(roomId);
  if (!existing || Date.now() - existing.seenAtMs > REST_HOST_TTL_MS) {
    activeRestHostByRoom.set(roomId, { username: cleanUser, seenAtMs: Date.now() });
    activeSessionHostByRoom.set(roomId, cleanUser);
  } else if (existing.username.trim().toLowerCase() === cleanUser.toLowerCase()) {
    existing.seenAtMs = Date.now();
  }
}

/**
 * Resolves the authoritative Host username for a room:
 * - User-created & Private rooms: the room creator (`owner_username`).
 * - System-seeded Team Lounge (`owner_username === 'system'`): the earliest active
 *   connected listener currently in the room (auto-promotes on leave/disconnect),
 *   or the active REST host when sockets haven't attached yet.
 */
export function resolveEffectiveHostUsername(roomRow: any): string {
  const owner = String(roomRow?.owner_username || "").trim();
  if (owner && owner.toLowerCase() !== "system") {
    return owner;
  }
  const roomId = String(roomRow?.id || "");
  const listeners = getRoomListeners(roomId);
  if (listeners.length === 0) {
    const restHost = activeRestHostByRoom.get(roomId);
    if (restHost && Date.now() - restHost.seenAtMs <= REST_HOST_TTL_MS) {
      return restHost.username;
    }
    activeSessionHostByRoom.delete(roomId);
    activeRestHostByRoom.delete(roomId);
    return owner || "system";
  }
  const trackedHost = activeSessionHostByRoom.get(roomId);
  if (trackedHost) {
    const stillConnected = listeners.find(
      (l) => l.username.trim().toLowerCase() === trackedHost.trim().toLowerCase(),
    );
    if (stillConnected) {
      return stillConnected.username;
    }
  }
  const promoted = listeners[0].username;
  activeSessionHostByRoom.set(roomId, promoted);
  activeRestHostByRoom.set(roomId, { username: promoted, seenAtMs: Date.now() });
  return promoted;
}

export function isUserRoomHost(roomRow: any, username: string): boolean {
  const cleanUser = String(username || "").trim().toLowerCase();
  if (!cleanUser) return false;
  const host = resolveEffectiveHostUsername(roomRow).trim().toLowerCase();
  return Boolean(host) && host === cleanUser;
}

export function isHostCurrentlyConnected(roomRow: any): boolean {
  const host = resolveEffectiveHostUsername(roomRow).trim().toLowerCase();
  if (!host || host === "system") return false;
  return getRoomListeners(String(roomRow?.id || "")).some(
    (l) => l.username.trim().toLowerCase() === host,
  );
}

function parseTrackJson(raw: string | null | undefined): MusicTrackPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.title) return null;
    return {
      id: String(parsed.id || ""),
      trackSource: parsed.trackSource === "DIRECT_AUDIO" ? "DIRECT_AUDIO" : "YOUTUBE",
      externalId: String(parsed.externalId || ""),
      title: String(parsed.title || "Untitled Track"),
      artist: String(parsed.artist || "Unknown Artist"),
      album: parsed.album ? String(parsed.album) : null,
      genre: parsed.genre ? String(parsed.genre) : null,
      artworkUrl: parsed.artworkUrl ? String(parsed.artworkUrl) : null,
      streamUrl: parsed.streamUrl ? String(parsed.streamUrl) : null,
      durationSec: Number(parsed.durationSec || 0),
      addedBy: String(parsed.addedBy || "system"),
      sortOrder: Number(parsed.sortOrder || 0),
    };
  } catch {
    return null;
  }
}

function rowToTrack(row: any): MusicTrackPayload {
  return {
    id: String(row.id),
    trackSource: row.track_source === "DIRECT_AUDIO" ? "DIRECT_AUDIO" : "YOUTUBE",
    externalId: String(row.external_id),
    title: String(row.title),
    artist: String(row.artist),
    album: row.album || null,
    genre: row.genre || null,
    artworkUrl: row.artwork_url || null,
    streamUrl: row.stream_url || null,
    durationSec: Number(row.duration_sec || 0),
    addedBy: String(row.added_by || "system"),
    sortOrder: Number(row.sort_order || 0),
  };
}

export function computeLivePositionSec(
  row: { is_playing?: number; playback_position_sec?: number; playback_updated_at?: number },
  currentTrack: MusicTrackPayload | null,
): number {
  const basePos = Math.max(0, Number(row.playback_position_sec || 0));
  if (Number(row.is_playing || 0) !== 1) {
    return basePos;
  }
  const updatedAtMs = Number(row.playback_updated_at || Date.now());
  const elapsed = Math.max(0, (Date.now() - updatedAtMs) / 1000);
  const live = basePos + elapsed;
  if (currentTrack && currentTrack.durationSec > 0) {
    return Math.min(live, currentTrack.durationSec);
  }
  return live;
}

export function ensurePersonalPrivateRoom(username: string, displayName?: string): string {
  const cleanUser = String(username || "").trim();
  const existing = db
    .prepare(
      `SELECT id FROM music_rooms
       WHERE privacy_mode = 'PRIVATE' AND TRIM(owner_username) = TRIM(?) COLLATE NOCASE
       ORDER BY created_at ASC LIMIT 1`,
    )
    .get(cleanUser) as { id: string } | undefined;

  if (existing?.id) return existing.id;

  const slug = cleanUser
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 12);
  const roomId = `MROOM-PRIV-${slug || crypto.randomBytes(4).toString("hex")}`;
  const labelName = displayName ? `${displayName.split(" ")[0]}'s Focus` : "Private Focus";

  db.prepare(
    `INSERT OR IGNORE INTO music_rooms (
       id, name, privacy_mode, owner_username, is_playing, playback_position_sec, playback_updated_at
     ) VALUES (?, ?, 'PRIVATE', ?, 0, 0, ?)`,
  ).run(roomId, labelName, cleanUser, Date.now());

  db.prepare(
    `INSERT OR IGNORE INTO music_room_members (room_id, username) VALUES (?, ?)`,
  ).run(roomId, cleanUser);

  return roomId;
}

export function canUserAccessRoom(roomRow: any, username: string): boolean {
  if (!roomRow || !username) return false;
  const cleanUser = String(username).trim().toLowerCase();
  const owner = String(roomRow.owner_username || "").trim().toLowerCase();
  const mode = String(roomRow.privacy_mode || "PUBLIC") as MusicPrivacyMode;

  if (mode === "PUBLIC") return true;
  if (mode === "PRIVATE") return owner === cleanUser;
  if (mode === "PUBLIC_PASSWORD") {
    if (owner === cleanUser) return true;
    const member = db
      .prepare(
        `SELECT 1 FROM music_room_members
         WHERE room_id = ? AND TRIM(username) = TRIM(?) COLLATE NOCASE`,
      )
      .get(roomRow.id, username);
    return Boolean(member);
  }
  return false;
}

export function buildHydratedRoomState(roomId: string): HydratedMusicRoomState | null {
  const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any;
  if (!room) return null;

  const queueRows = db
    .prepare(
      "SELECT * FROM music_room_tracks WHERE room_id = ? ORDER BY sort_order ASC, created_at ASC",
    )
    .all(roomId) as any[];

  const queue = queueRows.map(rowToTrack);
  let currentTrack = parseTrackJson(room.current_track_json);

  // Refresh metadata from queue if present, or preserve inline track snapshot
  if (currentTrack) {
    const matched = queue.find((t) => t.id === currentTrack!.id);
    if (matched) currentTrack = matched;
  }

  const listeners = getRoomListeners(roomId);
  const nowMs = Date.now();
  const isPlaying = Number(room.is_playing || 0) === 1 && Boolean(currentTrack);
  const playbackPositionSec = computeLivePositionSec(
    {
      is_playing: isPlaying ? 1 : 0,
      playback_position_sec: room.playback_position_sec,
      playback_updated_at: room.playback_updated_at,
    },
    currentTrack,
  );

  return {
    id: String(room.id),
    name: String(room.name),
    privacyMode: (room.privacy_mode || "PUBLIC") as MusicPrivacyMode,
    ownerUsername: String(room.owner_username),
    hostUsername: resolveEffectiveHostUsername(room),
    hasPassword: Boolean(room.password_hash),
    autoplayEnabled: room.autoplay_enabled === undefined ? true : Number(room.autoplay_enabled) !== 0,
    currentTrack,
    isPlaying,
    playbackPositionSec,
    playbackUpdatedAtMs: nowMs,
    queue,
    listeners,
    listenerCount: listeners.length,
  };
}

export function listVisibleRoomsForUser(username: string, displayName?: string): MusicRoomSummary[] {
  ensurePersonalPrivateRoom(username, displayName);
  const cleanUser = String(username || "").trim();

  const rows = db
    .prepare(
      `SELECT r.*,
         (SELECT COUNT(*) FROM music_room_tracks t WHERE t.room_id = r.id) AS queue_count,
         EXISTS(
           SELECT 1 FROM music_room_members m
           WHERE m.room_id = r.id AND TRIM(m.username) = TRIM(?) COLLATE NOCASE
         ) AS is_member
       FROM music_rooms r
       WHERE r.privacy_mode IN ('PUBLIC', 'PUBLIC_PASSWORD')
          OR (r.privacy_mode = 'PRIVATE' AND TRIM(r.owner_username) = TRIM(?) COLLATE NOCASE)
       ORDER BY
         CASE WHEN r.id = 'MROOM-LOUNGE' THEN 0 ELSE 1 END,
         CASE WHEN r.privacy_mode = 'PUBLIC' THEN 0 WHEN r.privacy_mode = 'PUBLIC_PASSWORD' THEN 1 ELSE 2 END,
         r.created_at ASC`,
    )
    .all(cleanUser, cleanUser) as any[];

  return rows.map((row) => {
    const currentTrack = parseTrackJson(row.current_track_json);
    const privacyMode = row.privacy_mode as MusicPrivacyMode;
    const isOwner =
      String(row.owner_username || "").trim().toLowerCase() === cleanUser.toLowerCase();
    return {
      id: String(row.id),
      name: String(row.name),
      privacyMode,
      ownerUsername: String(row.owner_username),
      hostUsername: resolveEffectiveHostUsername(row),
      hasPassword: Boolean(row.password_hash),
      autoplayEnabled: row.autoplay_enabled === undefined ? true : Number(row.autoplay_enabled) !== 0,
      hasJoined: privacyMode !== "PUBLIC_PASSWORD" || isOwner || Boolean(row.is_member),
      isDefaultLounge: row.id === "MROOM-LOUNGE",
      isPersonalPrivate: privacyMode === "PRIVATE",
      currentTrack,
      isPlaying: Number(row.is_playing || 0) === 1 && Boolean(currentTrack),
      listenerCount: getRoomListenerCount(String(row.id)),
      queueCount: Number(row.queue_count || 0),
    };
  });
}

export function broadcastMusicRoomsChanged(io?: SocketIOServer) {
  const targetIo = io || ((global as any).io as SocketIOServer | undefined);
  if (!targetIo) return;
  targetIo.emit("music:rooms_changed", { ts: Date.now() });
}

export function broadcastMusicRoomState(io: SocketIOServer | undefined, roomId: string) {
  const targetIo = io || ((global as any).io as SocketIOServer | undefined);
  if (!targetIo) return;
  const state = buildHydratedRoomState(roomId);
  if (!state) return;
  targetIo.to(`music:${roomId}`).emit("music:room_state", state);
}

function removeSocketFromMusicRoom(io: SocketIOServer, socket: Socket, roomId: string) {
  socket.leave(`music:${roomId}`);
  const roomMap = activeMusicListeners.get(roomId);
  if (roomMap) {
    roomMap.delete(socket.id);
    if (roomMap.size === 0) {
      activeMusicListeners.delete(roomId);
    }
  }
  const tracked = socketMusicRooms.get(socket.id);
  if (tracked) {
    tracked.delete(roomId);
    if (tracked.size === 0) socketMusicRooms.delete(socket.id);
  }
  const roomRow = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any;
  const listeners = getRoomListeners(roomId);
  const hostUsername = roomRow ? resolveEffectiveHostUsername(roomRow) : listeners[0]?.username || "system";
  io.to(`music:${roomId}`).emit("music:listeners_update", {
    roomId,
    listeners,
    listenerCount: listeners.length,
    hostUsername,
  });
}

export function leaveAllMusicRooms(io: SocketIOServer, socket: Socket) {
  const joined = socketMusicRooms.get(socket.id);
  if (!joined || joined.size === 0) return;
  for (const roomId of Array.from(joined)) {
    removeSocketFromMusicRoom(io, socket, roomId);
  }
  broadcastMusicRoomsChanged(io);
}

export function attachMusicSocketHandlers(
  io: SocketIOServer,
  socket: Socket,
  username: string,
  displayName: string,
  department: string,
) {
  const joinSocketIntoMusicRoom = (roomId: string, roomRow: any) => {
    const previouslyJoined = socketMusicRooms.get(socket.id);
    if (previouslyJoined && previouslyJoined.has(roomId)) {
      return;
    }
    if (previouslyJoined) {
      for (const prevId of Array.from(previouslyJoined)) {
        if (prevId !== roomId) {
          removeSocketFromMusicRoom(io, socket, prevId);
        }
      }
    }

    socket.join(`music:${roomId}`);
    if (!activeMusicListeners.has(roomId)) {
      activeMusicListeners.set(roomId, new Map());
    }
    activeMusicListeners.get(roomId)!.set(socket.id, {
      socketId: socket.id,
      username,
      displayName,
      department,
      joinedAt: new Date().toISOString(),
    });

    if (!socketMusicRooms.has(socket.id)) {
      socketMusicRooms.set(socket.id, new Set());
    }
    socketMusicRooms.get(socket.id)!.add(roomId);

    try {
      db.prepare("INSERT OR IGNORE INTO music_room_members (room_id, username) VALUES (?, ?)").run(
        roomId,
        username,
      );
    } catch {}

    if (String(roomRow.owner_username || "").trim().toLowerCase() === "system") {
      resolveEffectiveHostUsername(roomRow);
    }
  };

  socket.on("music:join", (payload: { roomId?: string }, ack?: (res: any) => void) => {
    const roomId = String(payload?.roomId || "").trim();
    if (!roomId) {
      if (typeof ack === "function") ack({ ok: false, error: "Room ID is required" });
      return;
    }

    const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any;
    if (!room) {
      if (typeof ack === "function") ack({ ok: false, error: "Music room not found" });
      return;
    }

    if (!canUserAccessRoom(room, username)) {
      if (typeof ack === "function") {
        ack({
          ok: false,
          requiresPassword: room.privacy_mode === "PUBLIC_PASSWORD",
          error:
            room.privacy_mode === "PUBLIC_PASSWORD"
              ? "Password verification required before joining this room"
              : "Access denied to private room",
        });
      }
      return;
    }

    joinSocketIntoMusicRoom(roomId, room);

    const state = buildHydratedRoomState(roomId);
    if (state) {
      io.to(`music:${roomId}`).emit("music:listeners_update", {
        roomId,
        listeners: state.listeners,
        listenerCount: state.listenerCount,
        hostUsername: state.hostUsername,
      });
    }
    broadcastMusicRoomsChanged(io);

    if (typeof ack === "function") {
      ack({ ok: true, roomState: state });
    }
  });

  socket.on("music:leave", (payload?: { roomId?: string }) => {
    const roomId = payload?.roomId ? String(payload.roomId).trim() : null;
    if (roomId) {
      removeSocketFromMusicRoom(io, socket, roomId);
      broadcastMusicRoomsChanged(io);
    } else {
      leaveAllMusicRooms(io, socket);
    }
  });

  socket.on(
    "music:autoplay_toggle",
    (
      payload: { roomId?: string; enabled?: boolean },
      ack?: (res: any) => void,
    ) => {
      const roomId = String(payload?.roomId || "").trim();
      const room = roomId ? (db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any) : null;
      if (room && canUserAccessRoom(room, username)) {
        joinSocketIntoMusicRoom(roomId, room);
      }
      const res = executeMusicAutoplayToggle({
        io,
        roomId,
        username,
        enabled: payload?.enabled,
      });
      if (typeof ack === "function") ack(res);
    },
  );

  socket.on(
    "music:playback_update",
    async (
      payload: {
        roomId?: string;
        action?: "PLAY" | "PAUSE" | "SEEK" | "SELECT_TRACK" | "NEXT" | "PREV" | "ENDED";
        positionSec?: number;
        trackId?: string;
        finishedTrackId?: string;
      },
      ack?: (res: any) => void,
    ) => {
      const roomId = String(payload?.roomId || "").trim();
      const room = roomId ? (db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any) : null;
      if (room && canUserAccessRoom(room, username)) {
        joinSocketIntoMusicRoom(roomId, room);
      }
      const res = await executeMusicPlaybackUpdate({
        io,
        roomId,
        username,
        action: payload?.action as any,
        positionSec: payload?.positionSec,
        trackId: payload?.trackId,
        finishedTrackId: payload?.finishedTrackId,
      });
      if (typeof ack === "function") ack(res);
    },
  );

  socket.on(
    "music:queue_mutate",
    async (
      payload: {
        roomId?: string;
        op?: "ADD" | "PLAY_NOW" | "PLAY_NEXT" | "REMOVE" | "CLEAR" | "RESHUFFLE_NEXT" | "LOAD_PLAYLIST";
        track?: Partial<MusicTrackPayload>;
        tracks?: Array<Partial<MusicTrackPayload>>;
        trackId?: string;
        playImmediately?: boolean;
      },
      ack?: (res: any) => void,
    ) => {
      const roomId = String(payload?.roomId || "").trim();
      const room = roomId ? (db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any) : null;
      if (room && canUserAccessRoom(room, username)) {
        joinSocketIntoMusicRoom(roomId, room);
      }
      const res = await executeMusicQueueMutation({
        io,
        roomId,
        username,
        op: payload?.op as any,
        track: payload?.track,
        tracks: payload?.tracks,
        trackId: payload?.trackId,
        playImmediately: payload?.playImmediately,
      });
      if (typeof ack === "function") ack(res);
    },
  );
}

export interface MusicMutationResult {
  ok: boolean;
  error?: string;
  status?: number;
  roomState?: HydratedMusicRoomState | null;
}

export function executeMusicAutoplayToggle(params: {
  io?: SocketIOServer;
  roomId: string;
  username: string;
  enabled?: boolean;
}): MusicMutationResult {
  const targetIo = params.io || ((global as any).io as SocketIOServer | undefined);
  const roomId = String(params.roomId || "").trim();
  const username = String(params.username || "").trim();
  if (!roomId) {
    return { ok: false, status: 400, error: "Room ID required" };
  }

  const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any;
  if (!room || !canUserAccessRoom(room, username)) {
    return { ok: false, status: 403, error: "Not authorized for this room" };
  }
  ensureRestHostForSystemRoom(room, username);
  if (!isUserRoomHost(room, username)) {
    const hostName = resolveEffectiveHostUsername(room);
    return {
      ok: false,
      status: 403,
      error: `Only the room host (${hostName}) can change autoplay settings`,
      roomState: buildHydratedRoomState(roomId),
    };
  }

  const curEnabled =
    room.autoplay_enabled === undefined ? true : Number(room.autoplay_enabled) !== 0;
  const nextEnabled =
    typeof params.enabled === "boolean" ? params.enabled : !curEnabled;

  db.prepare(
    `UPDATE music_rooms
     SET autoplay_enabled = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
  ).run(nextEnabled ? 1 : 0, roomId);

  const updatedState = buildHydratedRoomState(roomId);
  if (updatedState && targetIo) {
    targetIo.to(`music:${roomId}`).emit("music:room_state", updatedState);
  }
  broadcastMusicRoomsChanged(targetIo);
  return { ok: true, roomState: updatedState };
}

export async function executeMusicPlaybackUpdate(params: {
  io?: SocketIOServer;
  roomId: string;
  username: string;
  action: "PLAY" | "PAUSE" | "SEEK" | "SELECT_TRACK" | "NEXT" | "PREV" | "ENDED";
  positionSec?: number;
  trackId?: string;
  finishedTrackId?: string;
}): Promise<MusicMutationResult> {
  const targetIo = params.io || ((global as any).io as SocketIOServer | undefined);
  const roomId = String(params.roomId || "").trim();
  const username = String(params.username || "").trim();
  const action = params.action;
  if (!roomId || !action) {
    return { ok: false, status: 400, error: "Invalid playback update" };
  }

  const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any;
  if (!room || !canUserAccessRoom(room, username)) {
    return { ok: false, status: 403, error: "Not authorized for this room" };
  }

  try {
    db.prepare("INSERT OR IGNORE INTO music_room_members (room_id, username) VALUES (?, ?)").run(
      roomId,
      username,
    );
  } catch {}
  ensureRestHostForSystemRoom(room, username);

  const isHost = isUserRoomHost(room, username);
  const queueRows = db
    .prepare(
      "SELECT * FROM music_room_tracks WHERE room_id = ? ORDER BY sort_order ASC, created_at ASC",
    )
    .all(roomId) as any[];
  const queue = queueRows.map(rowToTrack);
  let currentTrack = parseTrackJson(room.current_track_json);
  let nextIsPlaying = Number(room.is_playing || 0) === 1;
  let nextPosSec = computeLivePositionSec(room, currentTrack);
  const autoplayEnabled =
    room.autoplay_enabled === undefined ? true : Number(room.autoplay_enabled) !== 0;
  const nowMs = Date.now();

  if (action !== "ENDED" && !isHost) {
    const hostName = resolveEffectiveHostUsername(room);
    return {
      ok: false,
      status: 403,
      error: `Only the room host (${hostName}) can control playback`,
      roomState: buildHydratedRoomState(roomId),
    };
  }

  if (action === "ENDED") {
    if (!isHost) {
      const hostOnline = isHostCurrentlyConnected(room);
      const trackDur = currentTrack?.durationSec || 0;
      const actuallyFinished = trackDur > 0 && nextPosSec >= Math.max(0, trackDur - 3);
      if (hostOnline || !actuallyFinished) {
        return { ok: true, roomState: buildHydratedRoomState(roomId) };
      }
    }
    if (params.finishedTrackId && currentTrack) {
      const curKey = currentTrack.id || currentTrack.externalId;
      if (
        params.finishedTrackId !== currentTrack.id &&
        params.finishedTrackId !== currentTrack.externalId &&
        params.finishedTrackId !== curKey
      ) {
        return { ok: true, roomState: buildHydratedRoomState(roomId) };
      }
    }
  }

  if (action === "PLAY") {
    if (!currentTrack && queue.length > 0) {
      currentTrack = queue[0];
      nextPosSec = 0;
    } else if (typeof params.positionSec === "number" && Number.isFinite(params.positionSec)) {
      nextPosSec = Math.max(0, params.positionSec);
    }
    if (currentTrack) {
      nextIsPlaying = true;
      recordPlayedExternalId(roomId, currentTrack.externalId);
    }
  } else if (action === "PAUSE") {
    if (typeof params.positionSec === "number" && Number.isFinite(params.positionSec)) {
      nextPosSec = Math.max(0, params.positionSec);
    }
    nextIsPlaying = false;
  } else if (action === "SEEK") {
    const targetPos = Number(params.positionSec ?? 0);
    nextPosSec = Number.isFinite(targetPos) ? Math.max(0, targetPos) : nextPosSec;
    if (currentTrack && currentTrack.durationSec > 0) {
      nextPosSec = Math.min(nextPosSec, currentTrack.durationSec);
    }
  } else if (action === "SELECT_TRACK") {
    const chosen = queue.find((t) => t.id === params.trackId);
    if (chosen) {
      currentTrack = chosen;
      nextPosSec = 0;
      nextIsPlaying = true;
      recordPlayedExternalId(roomId, chosen.externalId);
    }
  } else if (action === "PREV") {
    if (queue.length > 0) {
      const curIdx = currentTrack ? queue.findIndex((t) => t.id === currentTrack!.id) : -1;
      const targetIdx = curIdx >= 0 ? (curIdx - 1 + queue.length) % queue.length : 0;
      currentTrack = queue[targetIdx];
      nextPosSec = 0;
      nextIsPlaying = true;
      recordPlayedExternalId(roomId, currentTrack.externalId);
    } else {
      nextIsPlaying = false;
      nextPosSec = 0;
    }
  } else if (action === "NEXT" || action === "ENDED") {
    const curIdx = currentTrack ? queue.findIndex((t) => t.id === currentTrack!.id) : -1;
    const hasMoreInQueue =
      queue.length > 0 && (curIdx === -1 || curIdx + 1 < queue.length);

    if (hasMoreInQueue) {
      const nextIdx = curIdx === -1 ? 0 : curIdx + 1;
      currentTrack = queue[nextIdx];
      nextPosSec = 0;
      nextIsPlaying = true;
      recordPlayedExternalId(roomId, currentTrack.externalId);
    } else if (autoplayEnabled) {
      if (roomAutoplayInFlight.get(roomId)) {
        return { ok: true, roomState: buildHydratedRoomState(roomId) };
      }

      roomAutoplayInFlight.set(roomId, true);
      try {
        if (currentTrack?.externalId) {
          recordPlayedExternalId(roomId, currentTrack.externalId);
        }
        const excludeIds = new Set<string>(roomRecentExternalIds.get(roomId) || []);
        for (const qItem of queue) {
          if (qItem.externalId) excludeIds.add(qItem.externalId);
        }

        const resolution = await resolveNextAutoplayTrack(currentTrack, excludeIds);
        const resolved = resolution.track;

        const maxOrderRow = db
          .prepare(
            "SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM music_room_tracks WHERE room_id = ?",
          )
          .get(roomId) as { max_order: number };
        const sortOrder = Number(maxOrderRow?.max_order || 0) + 1;
        const autoTrackId = `MTRK-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
        const genreLabel = inferGenreLabel(
          resolved.title,
          resolved.artist,
          resolved.album,
          resolved.genre,
        );

        db.prepare(
          `INSERT INTO music_room_tracks (
             id, room_id, track_source, external_id, title, artist, album, genre, artwork_url, stream_url, duration_sec, added_by, sort_order
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          autoTrackId,
          roomId,
          resolved.trackSource,
          String(resolved.externalId),
          String(resolved.title).slice(0, 220),
          String(resolved.artist || "Unknown Artist").slice(0, 180),
          resolved.album ? String(resolved.album).slice(0, 180) : null,
          genreLabel.slice(0, 80),
          resolved.artworkUrl ? String(resolved.artworkUrl).slice(0, 500) : null,
          resolved.streamUrl ? String(resolved.streamUrl).slice(0, 1000) : null,
          Number(resolved.durationSec || 0),
          resolution.addedByLabel,
          sortOrder,
        );

        const insertedRow = db
          .prepare("SELECT * FROM music_room_tracks WHERE id = ?")
          .get(autoTrackId);
        currentTrack = rowToTrack(insertedRow);
        nextPosSec = 0;
        nextIsPlaying = true;
        recordPlayedExternalId(roomId, currentTrack.externalId);
      } finally {
        roomAutoplayInFlight.delete(roomId);
      }
    } else {
      if (action === "ENDED") {
        nextIsPlaying = false;
        nextPosSec = 0;
      } else if (queue.length > 0) {
        currentTrack = queue[0];
        nextPosSec = 0;
        nextIsPlaying = true;
      } else {
        nextIsPlaying = false;
        nextPosSec = 0;
      }
    }
  }

  db.prepare(
    `UPDATE music_rooms
     SET current_track_json = ?,
         is_playing = ?,
         playback_position_sec = ?,
         playback_updated_at = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
  ).run(
    currentTrack ? JSON.stringify(currentTrack) : null,
    nextIsPlaying ? 1 : 0,
    nextPosSec,
    Math.max(nowMs, Date.now()),
    roomId,
  );

  const updatedState = buildHydratedRoomState(roomId);
  if (updatedState && targetIo) {
    targetIo.to(`music:${roomId}`).emit("music:room_state", updatedState);
  }
  broadcastMusicRoomsChanged(targetIo);
  return { ok: true, roomState: updatedState };
}

export async function executeMusicQueueMutation(params: {
  io?: SocketIOServer;
  roomId: string;
  username: string;
  op: "ADD" | "PLAY_NOW" | "PLAY_NEXT" | "REMOVE" | "CLEAR" | "RESHUFFLE_NEXT" | "LOAD_PLAYLIST";
  track?: Partial<MusicTrackPayload>;
  tracks?: Array<Partial<MusicTrackPayload>>;
  trackId?: string;
  playImmediately?: boolean;
}): Promise<MusicMutationResult> {
  const targetIo = params.io || ((global as any).io as SocketIOServer | undefined);
  const roomId = String(params.roomId || "").trim();
  const username = String(params.username || "").trim();
  const op = params.op;
  if (!roomId || !op) {
    return { ok: false, status: 400, error: "Invalid queue mutation" };
  }

  const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any;
  if (!room || !canUserAccessRoom(room, username)) {
    return { ok: false, status: 403, error: "Not authorized for this room" };
  }

  try {
    db.prepare("INSERT OR IGNORE INTO music_room_members (room_id, username) VALUES (?, ?)").run(
      roomId,
      username,
    );
  } catch {}
  ensureRestHostForSystemRoom(room, username);

  const isHost = isUserRoomHost(room, username);
  const hostName = resolveEffectiveHostUsername(room);
  const nowMs = Date.now();

  if (!isHost) {
    return {
      ok: false,
      status: 403,
      error: `Only the room host (${hostName}) can modify the queue`,
      roomState: buildHydratedRoomState(roomId),
    };
  }

  if (op === "PLAY_NEXT" && params.track?.title && params.track?.externalId) {
    const trackSource: MusicTrackSource =
      params.track.trackSource === "DIRECT_AUDIO" ? "DIRECT_AUDIO" : "YOUTUBE";
    const currentTrack = parseTrackJson(room.current_track_json);
    const existingQueue = db
      .prepare("SELECT * FROM music_room_tracks WHERE room_id = ? ORDER BY sort_order ASC, created_at ASC")
      .all(roomId) as any[];

    if (!currentTrack || existingQueue.length === 0) {
      const trackId = `MTRK-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      const genreLabel = inferGenreLabel(
        params.track.title,
        params.track.artist,
        params.track.album,
        params.track.genre,
      );
      db.prepare(
        `INSERT INTO music_room_tracks (
           id, room_id, track_source, external_id, title, artist, album, genre, artwork_url, stream_url, duration_sec, added_by, sort_order
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        trackId,
        roomId,
        trackSource,
        String(params.track.externalId),
        String(params.track.title).slice(0, 220),
        String(params.track.artist || "Unknown Artist").slice(0, 180),
        params.track.album ? String(params.track.album).slice(0, 180) : null,
        genreLabel.slice(0, 80),
        params.track.artworkUrl ? String(params.track.artworkUrl).slice(0, 500) : null,
        params.track.streamUrl ? String(params.track.streamUrl).slice(0, 1000) : null,
        Number(params.track.durationSec || 0),
        username,
        1,
      );
      const freshRow = db.prepare("SELECT * FROM music_room_tracks WHERE id = ?").get(trackId);
      const insertedTrack = rowToTrack(freshRow);
      recordPlayedExternalId(roomId, insertedTrack.externalId);
      db.prepare(
        `UPDATE music_rooms
         SET current_track_json = ?,
             is_playing = 1,
             playback_position_sec = 0,
             playback_updated_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).run(JSON.stringify(insertedTrack), nowMs, roomId);
    } else {
      const curIdx = existingQueue.findIndex((t) => t.id === currentTrack.id);
      const curSort = curIdx >= 0 ? Number(existingQueue[curIdx].sort_order || 0) : 0;
      const targetSort = curSort + 1;

      db.prepare(
        `UPDATE music_room_tracks
         SET sort_order = sort_order + 10
         WHERE room_id = ? AND sort_order >= ?`,
      ).run(roomId, targetSort);

      const trackId = `MTRK-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      const genreLabel = inferGenreLabel(
        params.track.title,
        params.track.artist,
        params.track.album,
        params.track.genre,
      );
      db.prepare(
        `INSERT INTO music_room_tracks (
           id, room_id, track_source, external_id, title, artist, album, genre, artwork_url, stream_url, duration_sec, added_by, sort_order
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        trackId,
        roomId,
        trackSource,
        String(params.track.externalId),
        String(params.track.title).slice(0, 220),
        String(params.track.artist || "Unknown Artist").slice(0, 180),
        params.track.album ? String(params.track.album).slice(0, 180) : null,
        genreLabel.slice(0, 80),
        params.track.artworkUrl ? String(params.track.artworkUrl).slice(0, 500) : null,
        params.track.streamUrl ? String(params.track.streamUrl).slice(0, 1000) : null,
        Number(params.track.durationSec || 0),
        username,
        targetSort,
      );
    }
  } else if (op === "LOAD_PLAYLIST" && Array.isArray(params.tracks) && params.tracks.length > 0) {
    const playImmediately = Boolean(params.playImmediately);
    if (playImmediately) {
      db.prepare("DELETE FROM music_room_tracks WHERE room_id = ?").run(roomId);
    }

    const maxOrderRow = db
      .prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM music_room_tracks WHERE room_id = ?")
      .get(roomId) as { max_order: number };
    let baseOrder = Number(maxOrderRow?.max_order || 0);

    let firstInsertedTrack: MusicTrackPayload | null = null;
    for (const t of params.tracks) {
      if (!t.title || !t.externalId) continue;
      baseOrder += 10;
      const trackId = `MTRK-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      const trackSource: MusicTrackSource = t.trackSource === "DIRECT_AUDIO" ? "DIRECT_AUDIO" : "YOUTUBE";
      const genreLabel = inferGenreLabel(t.title, t.artist, t.album, t.genre);

      db.prepare(
        `INSERT INTO music_room_tracks (
           id, room_id, track_source, external_id, title, artist, album, genre, artwork_url, stream_url, duration_sec, added_by, sort_order
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        trackId,
        roomId,
        trackSource,
        String(t.externalId),
        String(t.title).slice(0, 220),
        String(t.artist || "Unknown Artist").slice(0, 180),
        t.album ? String(t.album).slice(0, 180) : null,
        genreLabel.slice(0, 80),
        t.artworkUrl ? String(t.artworkUrl).slice(0, 500) : null,
        t.streamUrl ? String(t.streamUrl).slice(0, 1000) : null,
        Number(t.durationSec || 0),
        username,
        baseOrder,
      );

      if (!firstInsertedTrack) {
        const freshRow = db.prepare("SELECT * FROM music_room_tracks WHERE id = ?").get(trackId);
        firstInsertedTrack = rowToTrack(freshRow);
      }
    }

    if (playImmediately && firstInsertedTrack) {
      recordPlayedExternalId(roomId, firstInsertedTrack.externalId);
      db.prepare(
        `UPDATE music_rooms
         SET current_track_json = ?,
             is_playing = 1,
             playback_position_sec = 0,
             playback_updated_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).run(JSON.stringify(firstInsertedTrack), nowMs, roomId);
    }
  } else if ((op === "ADD" || op === "PLAY_NOW") && params.track?.title && params.track?.externalId) {
    const trackSource: MusicTrackSource =
      params.track.trackSource === "DIRECT_AUDIO" ? "DIRECT_AUDIO" : "YOUTUBE";

    const existingQueue = db
      .prepare("SELECT * FROM music_room_tracks WHERE room_id = ? ORDER BY sort_order ASC, created_at ASC")
      .all(roomId) as any[];

    let insertedTrack: MusicTrackPayload | null = null;
    const already = existingQueue.find(
      (t) =>
        t.track_source === trackSource &&
        String(t.external_id) === String(params.track!.externalId),
    );

    if (already && op === "PLAY_NOW") {
      insertedTrack = rowToTrack(already);
    } else {
      const maxOrderRow = db
        .prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM music_room_tracks WHERE room_id = ?")
        .get(roomId) as { max_order: number };
      const sortOrder = Number(maxOrderRow?.max_order || 0) + 1;
      const trackId = `MTRK-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
      const genreLabel = inferGenreLabel(
        params.track.title,
        params.track.artist,
        params.track.album,
        params.track.genre,
      );

      db.prepare(
        `INSERT INTO music_room_tracks (
           id, room_id, track_source, external_id, title, artist, album, genre, artwork_url, stream_url, duration_sec, added_by, sort_order
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        trackId,
        roomId,
        trackSource,
        String(params.track.externalId),
        String(params.track.title).slice(0, 220),
        String(params.track.artist || "Unknown Artist").slice(0, 180),
        params.track.album ? String(params.track.album).slice(0, 180) : null,
        genreLabel.slice(0, 80),
        params.track.artworkUrl ? String(params.track.artworkUrl).slice(0, 500) : null,
        params.track.streamUrl ? String(params.track.streamUrl).slice(0, 1000) : null,
        Number(params.track.durationSec || 0),
        username,
        sortOrder,
      );

      const freshRow = db
        .prepare("SELECT * FROM music_room_tracks WHERE id = ?")
        .get(trackId);
      insertedTrack = rowToTrack(freshRow);
    }

    const currentTrack = parseTrackJson(room.current_track_json);
    if (op === "PLAY_NOW" || !currentTrack) {
      recordPlayedExternalId(roomId, insertedTrack.externalId);
      db.prepare(
        `UPDATE music_rooms
         SET current_track_json = ?,
             is_playing = ?,
             playback_position_sec = 0,
             playback_updated_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).run(
        JSON.stringify(insertedTrack),
        op === "PLAY_NOW" ? 1 : 0,
        nowMs,
        roomId,
      );
    }
  } else if (op === "REMOVE" && params.trackId) {
    const targetRow = db
      .prepare("SELECT * FROM music_room_tracks WHERE room_id = ? AND id = ?")
      .get(roomId, params.trackId) as any;
    if (!targetRow) {
      return { ok: true, roomState: buildHydratedRoomState(roomId) };
    }
    const currentTrack = parseTrackJson(room.current_track_json);
    const isCurrentTrack = Boolean(currentTrack && currentTrack.id === params.trackId);

    const remaining = db
      .prepare(
        "SELECT * FROM music_room_tracks WHERE room_id = ? AND id != ? ORDER BY sort_order ASC, created_at ASC",
      )
      .all(roomId, params.trackId) as any[];
    db.prepare("DELETE FROM music_room_tracks WHERE room_id = ? AND id = ?").run(
      roomId,
      params.trackId,
    );

    if (isCurrentTrack) {
      const fallbackTrack = remaining.length > 0 ? rowToTrack(remaining[0]) : null;
      db.prepare(
        `UPDATE music_rooms
         SET current_track_json = ?,
             is_playing = ?,
             playback_position_sec = 0,
             playback_updated_at = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).run(
        fallbackTrack ? JSON.stringify(fallbackTrack) : null,
        fallbackTrack && Number(room.is_playing || 0) === 1 ? 1 : 0,
        nowMs,
        roomId,
      );
    }
  } else if (op === "CLEAR") {
    db.prepare("DELETE FROM music_room_tracks WHERE room_id = ?").run(roomId);
    db.prepare(
      `UPDATE music_rooms
       SET current_track_json = NULL,
           is_playing = 0,
           playback_position_sec = 0,
           playback_updated_at = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).run(nowMs, roomId);
  } else if (op === "RESHUFFLE_NEXT") {
    if (roomReshuffleInFlight.get(roomId)) {
      return { ok: true, roomState: buildHydratedRoomState(roomId) };
    }
    roomReshuffleInFlight.set(roomId, true);
    try {
      const queueRows = db
        .prepare(
          "SELECT * FROM music_room_tracks WHERE room_id = ? ORDER BY sort_order ASC, created_at ASC",
        )
        .all(roomId) as any[];
      const currentTrack = parseTrackJson(room.current_track_json);
      const curIdx = currentTrack
        ? queueRows.findIndex((r) => String(r.id) === String(currentTrack.id))
        : -1;
      const nextIdx = curIdx === -1 ? 0 : curIdx + 1;

      if (queueRows.length - nextIdx >= 2 && nextIdx >= 0) {
        const candidates = queueRows.slice(nextIdx + 1);
        const chosen = candidates[Math.floor(Math.random() * candidates.length)];
        const chosenIdx = queueRows.findIndex((r) => String(r.id) === String(chosen.id));

        db.transaction(() => {
          const updateSortStmt = db.prepare(
            "UPDATE music_room_tracks SET sort_order = ? WHERE room_id = ? AND id = ?",
          );
          const reordered = [...queueRows];
          const temp = reordered[nextIdx];
          reordered[nextIdx] = reordered[chosenIdx];
          reordered[chosenIdx] = temp;
          for (let i = 0; i < reordered.length; i++) {
            updateSortStmt.run((i + 1) * 10, roomId, reordered[i].id);
          }
        })();
      } else {
        const excludeIds = new Set<string>(roomRecentExternalIds.get(roomId) || []);
        if (currentTrack?.externalId) excludeIds.add(currentTrack.externalId);
        for (const qRow of queueRows) {
          if (qRow.external_id) excludeIds.add(String(qRow.external_id));
        }

        const resolution = await resolveNextAutoplayTrack(currentTrack, excludeIds);
        const resolved = resolution.track;
        const genreLabel = inferGenreLabel(
          resolved.title,
          resolved.artist,
          resolved.album,
          resolved.genre,
        );
        const newTrackId = `MTRK-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
        const existingNextRow = nextIdx < queueRows.length ? queueRows[nextIdx] : null;
        const maxOrderRow = db
          .prepare(
            "SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM music_room_tracks WHERE room_id = ?",
          )
          .get(roomId) as { max_order: number };
        const targetSortOrder = existingNextRow
          ? Number(existingNextRow.sort_order || (nextIdx + 1) * 10)
          : Number(maxOrderRow?.max_order || 0) + 10;

        db.transaction(() => {
          if (existingNextRow) {
            db.prepare("DELETE FROM music_room_tracks WHERE room_id = ? AND id = ?").run(
              roomId,
              existingNextRow.id,
            );
          }
          db.prepare(
            `INSERT INTO music_room_tracks (
               id, room_id, track_source, external_id, title, artist, album, genre, artwork_url, stream_url, duration_sec, added_by, sort_order
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            newTrackId,
            roomId,
            resolved.trackSource,
            String(resolved.externalId),
            String(resolved.title).slice(0, 220),
            String(resolved.artist || "Unknown Artist").slice(0, 180),
            resolved.album ? String(resolved.album).slice(0, 180) : null,
            genreLabel.slice(0, 80),
            resolved.artworkUrl ? String(resolved.artworkUrl).slice(0, 500) : null,
            resolved.streamUrl ? String(resolved.streamUrl).slice(0, 1000) : null,
            Number(resolved.durationSec || 0),
            resolution.addedByLabel,
            targetSortOrder,
          );
        })();
      }
    } finally {
      roomReshuffleInFlight.delete(roomId);
    }
  }

  const updatedState = buildHydratedRoomState(roomId);
  if (updatedState && targetIo) {
    targetIo.to(`music:${roomId}`).emit("music:room_state", updatedState);
  }
  broadcastMusicRoomsChanged(targetIo);
  return { ok: true, roomState: updatedState };
}
