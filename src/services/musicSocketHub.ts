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
// In-memory anti-repeat externalId window (last 25 played per room)
const roomRecentExternalIds = new Map<string, string[]>();
// Per-room lock preventing duplicate autoplay appends from concurrent listeners
const roomAutoplayInFlight = new Map<string, boolean>();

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
  const listeners = getRoomListeners(roomId);
  io.to(`music:${roomId}`).emit("music:listeners_update", {
    roomId,
    listeners,
    listenerCount: listeners.length,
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

    // Leave any previously joined music rooms on this socket so listener counts stay exact
    const previouslyJoined = socketMusicRooms.get(socket.id);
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

    // Record membership for PUBLIC & PRIVATE rooms cleanly
    try {
      db.prepare("INSERT OR IGNORE INTO music_room_members (room_id, username) VALUES (?, ?)").run(
        roomId,
        username,
      );
    } catch {}

    const state = buildHydratedRoomState(roomId);
    if (state) {
      io.to(`music:${roomId}`).emit("music:listeners_update", {
        roomId,
        listeners: state.listeners,
        listenerCount: state.listenerCount,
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
      if (!roomId) {
        if (typeof ack === "function") ack({ ok: false, error: "Room ID required" });
        return;
      }

      const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any;
      if (!room || !canUserAccessRoom(room, username)) {
        if (typeof ack === "function") ack({ ok: false, error: "Not authorized for this room" });
        return;
      }

      const curEnabled =
        room.autoplay_enabled === undefined ? true : Number(room.autoplay_enabled) !== 0;
      const nextEnabled =
        typeof payload?.enabled === "boolean" ? payload.enabled : !curEnabled;

      db.prepare(
        `UPDATE music_rooms
         SET autoplay_enabled = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).run(nextEnabled ? 1 : 0, roomId);

      const updatedState = buildHydratedRoomState(roomId);
      if (updatedState) {
        io.to(`music:${roomId}`).emit("music:room_state", updatedState);
      }
      broadcastMusicRoomsChanged(io);
      if (typeof ack === "function") ack({ ok: true, roomState: updatedState });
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
      const action = payload?.action;
      if (!roomId || !action) {
        if (typeof ack === "function") ack({ ok: false, error: "Invalid playback update" });
        return;
      }

      const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any;
      if (!room || !canUserAccessRoom(room, username)) {
        if (typeof ack === "function") ack({ ok: false, error: "Not authorized for this room" });
        return;
      }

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

      // Deduplicate concurrent ENDED reports across multiple room listeners
      if (action === "ENDED" && payload.finishedTrackId && currentTrack) {
        const curKey = currentTrack.id || currentTrack.externalId;
        if (
          payload.finishedTrackId !== currentTrack.id &&
          payload.finishedTrackId !== currentTrack.externalId &&
          payload.finishedTrackId !== curKey
        ) {
          const currentState = buildHydratedRoomState(roomId);
          if (typeof ack === "function") ack({ ok: true, roomState: currentState });
          return;
        }
      }

      if (action === "PLAY") {
        if (!currentTrack && queue.length > 0) {
          currentTrack = queue[0];
          nextPosSec = 0;
        } else if (typeof payload.positionSec === "number" && Number.isFinite(payload.positionSec)) {
          nextPosSec = Math.max(0, payload.positionSec);
        }
        if (currentTrack) {
          nextIsPlaying = true;
          recordPlayedExternalId(roomId, currentTrack.externalId);
        }
      } else if (action === "PAUSE") {
        if (typeof payload.positionSec === "number" && Number.isFinite(payload.positionSec)) {
          nextPosSec = Math.max(0, payload.positionSec);
        }
        nextIsPlaying = false;
      } else if (action === "SEEK") {
        const targetPos = Number(payload.positionSec ?? 0);
        nextPosSec = Number.isFinite(targetPos) ? Math.max(0, targetPos) : nextPosSec;
        if (currentTrack && currentTrack.durationSec > 0) {
          nextPosSec = Math.min(nextPosSec, currentTrack.durationSec);
        }
      } else if (action === "SELECT_TRACK") {
        const chosen = queue.find((t) => t.id === payload.trackId);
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
          // Queue reached the end -> Two-Tier Autoplay Engine:
          // (a) Popular trending & same genre -> (b) Popular on trending (ID + Global)
          if (roomAutoplayInFlight.get(roomId)) {
            const currentState = buildHydratedRoomState(roomId);
            if (typeof ack === "function") ack({ ok: true, roomState: currentState });
            return;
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
          // Autoplay is OFF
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
        Date.now(),
        roomId,
      );

      const updatedState = buildHydratedRoomState(roomId);
      if (updatedState) {
        io.to(`music:${roomId}`).emit("music:room_state", updatedState);
      }
      broadcastMusicRoomsChanged(io);
      if (typeof ack === "function") ack({ ok: true, roomState: updatedState });
    },
  );

  socket.on(
    "music:queue_mutate",
    (
      payload: {
        roomId?: string;
        op?: "ADD" | "PLAY_NOW" | "REMOVE" | "CLEAR";
        track?: Partial<MusicTrackPayload>;
        trackId?: string;
      },
      ack?: (res: any) => void,
    ) => {
      const roomId = String(payload?.roomId || "").trim();
      const op = payload?.op;
      if (!roomId || !op) {
        if (typeof ack === "function") ack({ ok: false, error: "Invalid queue mutation" });
        return;
      }

      const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any;
      if (!room || !canUserAccessRoom(room, username)) {
        if (typeof ack === "function") ack({ ok: false, error: "Not authorized for this room" });
        return;
      }

      const nowMs = Date.now();

      if ((op === "ADD" || op === "PLAY_NOW") && payload.track?.title && payload.track?.externalId) {
        const trackSource: MusicTrackSource =
          payload.track.trackSource === "DIRECT_AUDIO" ? "DIRECT_AUDIO" : "YOUTUBE";

        // Reuse existing queued entry for the same externalId if PLAY_NOW
        const existingQueue = db
          .prepare("SELECT * FROM music_room_tracks WHERE room_id = ? ORDER BY sort_order ASC, created_at ASC")
          .all(roomId) as any[];

        let insertedTrack: MusicTrackPayload | null = null;
        const already = existingQueue.find(
          (t) =>
            t.track_source === trackSource &&
            String(t.external_id) === String(payload.track!.externalId),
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
            payload.track.title,
            payload.track.artist,
            payload.track.album,
            payload.track.genre,
          );

          db.prepare(
            `INSERT INTO music_room_tracks (
               id, room_id, track_source, external_id, title, artist, album, genre, artwork_url, stream_url, duration_sec, added_by, sort_order
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            trackId,
            roomId,
            trackSource,
            String(payload.track.externalId),
            String(payload.track.title).slice(0, 220),
            String(payload.track.artist || "Unknown Artist").slice(0, 180),
            payload.track.album ? String(payload.track.album).slice(0, 180) : null,
            genreLabel.slice(0, 80),
            payload.track.artworkUrl ? String(payload.track.artworkUrl).slice(0, 500) : null,
            payload.track.streamUrl ? String(payload.track.streamUrl).slice(0, 1000) : null,
            Number(payload.track.durationSec || 0),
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
      } else if (op === "REMOVE" && payload.trackId) {
        const remaining = db
          .prepare(
            "SELECT * FROM music_room_tracks WHERE room_id = ? AND id != ? ORDER BY sort_order ASC, created_at ASC",
          )
          .all(roomId, payload.trackId) as any[];
        db.prepare("DELETE FROM music_room_tracks WHERE room_id = ? AND id = ?").run(
          roomId,
          payload.trackId,
        );

        const currentTrack = parseTrackJson(room.current_track_json);
        if (currentTrack && currentTrack.id === payload.trackId) {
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
      }

      const updatedState = buildHydratedRoomState(roomId);
      if (updatedState) {
        io.to(`music:${roomId}`).emit("music:room_state", updatedState);
      }
      broadcastMusicRoomsChanged(io);
      if (typeof ack === "function") ack({ ok: true, roomState: updatedState });
    },
  );
}
