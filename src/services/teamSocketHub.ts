/**
 * Team Real-Time Socket.io Signaling & Presence Hub
 * Implements Jitsi-grade WebRTC Mesh Signaling, Lobby/Waiting Room, Moderator Controls,
 * Active-Speaker Diarization Logging, Live Speech Captions Sync, and Real-Time Presence.
 */

import type { Server as SocketIOServer, Socket } from "socket.io";
import crypto from "crypto";
import db from "../db/database.ts";
import { repairIndonesianSentenceWithKbbi } from "./kbbiDictionaryService.ts";
import { refineUtteranceLocally } from "./localNlpService.ts";
import { attachMusicSocketHandlers, leaveAllMusicRooms } from "./musicSocketHub.ts";
import { queueMeetingsChanged, queuePresenceUpdate } from "./socketBatcher.ts";

export interface LivePeerState {
  socketId: string;
  username: string;
  displayName: string;
  department: string;
  avatarUrl?: string | null;
  role: "HOST" | "CO_HOST" | "PARTICIPANT";
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  handRaised: boolean;
  joinedAt: string;
}

export interface WaitingPeerState {
  socketId: string;
  username: string;
  displayName: string;
  department: string;
  avatarUrl?: string | null;
  requestedAt: string;
  audioEnabled?: boolean;
  videoEnabled?: boolean;
}

export interface LiveRoomRuntime {
  meetingId: string;
  roomCode: string;
  hostUsername: string;
  lobbyEnabled: boolean;
  isLocked: boolean;
  spotlightUsername: string | null;
  recording: {
    active: boolean;
    startedBy?: string;
    startedAt?: string;
  };
  startedAtMs: number;
  peers: Map<string, LivePeerState>; // keyed by socketId
  waitingRoom: Map<string, WaitingPeerState>; // keyed by socketId
  kickedUsernames: Set<string>;
}

export type PresenceStatus = "ONLINE" | "IN_MEETING" | "BUSY" | "AWAY";
export type DirectCallMode = "DIRECT_CALL" | "DIRECT_VIDEO";
export type DirectCallOutcome = "RINGING" | "CONNECTED" | "COMPLETED" | "MISSED" | "DECLINED" | "CANCELLED";

export interface DirectCallPeerProfile {
  username: string;
  name: string;
  department: string;
  avatarUrl?: string | null;
}

export interface DirectCallRuntime {
  callId: string;
  meetingId: string;
  roomCode: string;
  threadId: string;
  mode: DirectCallMode;
  caller: DirectCallPeerProfile;
  callee: DirectCallPeerProfile;
  status: "RINGING" | "CONNECTED" | "ENDED";
  startedAtIso: string;
  startedAtMs: number;
  connectedAtMs: number | null;
  expiresAtMs: number;
  ringTimer: ReturnType<typeof setTimeout> | null;
  finalized: boolean;
}

const activeRooms = new Map<string, LiveRoomRuntime>(); // keyed by roomCode (UPPERCASE)
const activeDirectCalls = new Map<string, DirectCallRuntime>(); // keyed by callId (=== meetingId)
const userActiveDirectCall = new Map<string, string>(); // username -> callId
const userSockets = new Map<string, Set<string>>(); // username -> Set<socketId>
const userPresence = new Map<string, { status: PresenceStatus; roomCode?: string; updatedAt: string }>();
const roomCaptionHistory = new Map<string, Array<{ speakerName: string; text: string }>>();

function sameUser(a?: string | null, b?: string | null): boolean {
  const ka = String(a || "").trim().toLowerCase();
  const kb = String(b || "").trim().toLowerCase();
  return Boolean(ka) && ka === kb;
}

export function isUserBusyInCallOrRoom(username: string): boolean {
  const clean = String(username || "").trim().toLowerCase();
  if (!clean) return false;
  for (const activeUser of userActiveDirectCall.keys()) {
    if (String(activeUser).trim().toLowerCase() === clean) return true;
  }
  for (const room of activeRooms.values()) {
    for (const peer of room.peers.values()) {
      if (sameUser(peer.username, clean)) return true;
    }
  }
  return false;
}

export function getActiveDirectCallForUser(username: string): DirectCallRuntime | null {
  const clean = String(username || "").trim().toLowerCase();
  if (!clean) return null;
  for (const [activeUser, callId] of userActiveDirectCall.entries()) {
    if (String(activeUser).trim().toLowerCase() === clean) {
      return activeDirectCalls.get(callId) || null;
    }
  }
  return null;
}

function logDirectCallCardToThread(
  io: SocketIOServer | undefined,
  runtime: DirectCallRuntime,
  outcome: DirectCallOutcome,
  durationSeconds: number,
  actorUsername?: string,
) {
  if (!runtime.threadId) return;
  try {
    const msgId = `CMSG-${crypto.randomBytes(6).toString("hex")}`;
    const cardPayload = JSON.stringify({
      callId: runtime.callId,
      meetingId: runtime.meetingId,
      roomCode: runtime.roomCode,
      mode: runtime.mode,
      outcome,
      durationSeconds,
      callerUsername: runtime.caller.username,
      callerName: runtime.caller.name,
      calleeUsername: runtime.callee.username,
      calleeName: runtime.callee.name,
      actorUsername: actorUsername || runtime.caller.username,
      timestamp: new Date().toISOString(),
    });
    const label = runtime.mode === "DIRECT_CALL" ? "Voice Call" : "Direct Video Meeting";
    const summaryText =
      outcome === "COMPLETED"
        ? `${label} ended (${Math.max(0, durationSeconds)}s)`
        : outcome === "MISSED"
          ? `Missed ${label}`
          : outcome === "DECLINED"
            ? `${label} declined`
            : `${label} cancelled`;

    const content = `[TEAM_CALL_CARD]${cardPayload}[/TEAM_CALL_CARD]\n${summaryText}`;
    db.prepare(
      `INSERT INTO chat_messages (id, thread_id, sender_username, content, read_by)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      msgId,
      runtime.threadId,
      runtime.caller.username,
      content,
      JSON.stringify([runtime.caller.username, runtime.callee.username]),
    );
    db.prepare("UPDATE chat_threads SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(runtime.threadId);
    if (io) {
      const refreshPayload = { threadId: runtime.threadId, callId: runtime.callId, outcome };
      io.to(`user:${runtime.caller.username}`).emit("team:chat:refresh", refreshPayload);
      io.to(`user:${runtime.callee.username}`).emit("team:chat:refresh", refreshPayload);
    }
  } catch (err) {
    console.warn("[DirectCall] Failed to log call card to DM thread:", (err as Error)?.message);
  }
}

export function startDirectCallSession(
  io: SocketIOServer | undefined,
  params: {
    callId: string;
    meetingId: string;
    roomCode: string;
    threadId: string;
    mode: DirectCallMode;
    caller: DirectCallPeerProfile;
    callee: DirectCallPeerProfile;
    timeoutMs?: number;
  },
): DirectCallRuntime {
  const timeoutMs = params.timeoutMs ?? 45000;
  const nowMs = Date.now();
  const startedAtIso = new Date(nowMs).toISOString();
  const expiresAtMs = nowMs + timeoutMs;

  const runtime: DirectCallRuntime = {
    callId: params.callId,
    meetingId: params.meetingId,
    roomCode: params.roomCode.trim().toUpperCase(),
    threadId: params.threadId,
    mode: params.mode,
    caller: params.caller,
    callee: params.callee,
    status: "RINGING",
    startedAtIso,
    startedAtMs: nowMs,
    connectedAtMs: null,
    expiresAtMs,
    ringTimer: null,
    finalized: false,
  };

  runtime.ringTimer = setTimeout(() => {
    finalizeDirectCallSession(io, runtime.callId, "MISSED", runtime.caller.username, "No answer");
  }, timeoutMs);

  activeDirectCalls.set(runtime.callId, runtime);
  userActiveDirectCall.set(runtime.caller.username, runtime.callId);
  userActiveDirectCall.set(runtime.callee.username, runtime.callId);

  if (io) {
    io.to(`user:${runtime.callee.username}`).emit("team:call:incoming", {
      callId: runtime.callId,
      meetingId: runtime.meetingId,
      roomCode: runtime.roomCode,
      threadId: runtime.threadId,
      mode: runtime.mode,
      caller: runtime.caller,
      callee: runtime.callee,
      startedAt: runtime.startedAtIso,
      expiresAtMs: runtime.expiresAtMs,
    });
  }

  return runtime;
}

export function acceptDirectCallSession(
  io: SocketIOServer | undefined,
  callId: string,
  actorUsername: string,
): { ok: boolean; error?: string; runtime?: DirectCallRuntime } {
  const runtime = activeDirectCalls.get(String(callId || "").trim());
  if (!runtime) {
    return { ok: false, error: "Call has ended or expired." };
  }
  if (!sameUser(runtime.callee.username, actorUsername)) {
    return { ok: false, error: "Only the recipient can accept this call." };
  }
  if (runtime.finalized || runtime.status === "ENDED") {
    return { ok: false, error: "Call already ended." };
  }

  if (runtime.ringTimer) {
    clearTimeout(runtime.ringTimer);
    runtime.ringTimer = null;
  }

  if (runtime.status === "RINGING") {
    runtime.status = "CONNECTED";
    runtime.connectedAtMs = Date.now();
    try {
      db.prepare(
        `UPDATE team_meetings
         SET status = 'LIVE', call_outcome = 'CONNECTED', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      ).run(runtime.meetingId);
      db.prepare(
        `UPDATE meeting_participants SET rsvp_status = 'ACCEPTED', rsvp_updated_at = CURRENT_TIMESTAMP
         WHERE meeting_id = ? AND username = ?`,
      ).run(runtime.meetingId, runtime.callee.username);
    } catch {}
  }

  const acceptPayload = {
    callId: runtime.callId,
    meetingId: runtime.meetingId,
    roomCode: runtime.roomCode,
    threadId: runtime.threadId,
    mode: runtime.mode,
    caller: runtime.caller,
    callee: runtime.callee,
    acceptedBy: runtime.callee.username,
    acceptedAt: new Date().toISOString(),
  };

  if (io) {
    io.to(`user:${runtime.caller.username}`).emit("team:call:accepted", acceptPayload);
    io.to(`user:${runtime.callee.username}`).emit("team:call:accepted", acceptPayload);
  }

  return { ok: true, runtime };
}

export function finalizeDirectCallSession(
  io: SocketIOServer | undefined,
  callId: string,
  outcome: Exclude<DirectCallOutcome, "RINGING" | "CONNECTED">,
  actorUsername?: string,
  reason?: string,
): { ok: boolean; durationSeconds: number; outcome: DirectCallOutcome } | null {
  const cleanId = String(callId || "").trim();
  const runtime = activeDirectCalls.get(cleanId);
  if (!runtime || runtime.finalized) {
    return null;
  }

  runtime.finalized = true;
  runtime.status = "ENDED";
  if (runtime.ringTimer) {
    clearTimeout(runtime.ringTimer);
    runtime.ringTimer = null;
  }

  activeDirectCalls.delete(cleanId);
  if (userActiveDirectCall.get(runtime.caller.username) === cleanId) {
    userActiveDirectCall.delete(runtime.caller.username);
  }
  if (userActiveDirectCall.get(runtime.callee.username) === cleanId) {
    userActiveDirectCall.delete(runtime.callee.username);
  }

  const durationSeconds =
    outcome === "COMPLETED" && runtime.connectedAtMs
      ? Math.max(1, Math.round((Date.now() - runtime.connectedAtMs) / 1000))
      : 0;

  try {
    db.prepare(
      `UPDATE team_meetings
       SET status = 'ENDED',
           call_outcome = ?,
           duration_seconds = ?,
           ended_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).run(outcome, durationSeconds, runtime.meetingId);
  } catch {}

  logDirectCallCardToThread(io, runtime, outcome, durationSeconds, actorUsername);

  const actorProfile =
    sameUser(actorUsername, runtime.callee.username) ? runtime.callee : runtime.caller;

  const endPayload = {
    callId: runtime.callId,
    meetingId: runtime.meetingId,
    roomCode: runtime.roomCode,
    threadId: runtime.threadId,
    mode: runtime.mode,
    outcome,
    durationSeconds,
    actorUsername: actorProfile.username,
    actorName: actorProfile.name,
    reason,
  };

  if (io) {
    io.to(`user:${runtime.caller.username}`).emit("team:call:ended", endPayload);
    io.to(`user:${runtime.callee.username}`).emit("team:call:ended", endPayload);
  }

  terminateMeetingRoom(io, runtime.meetingId, actorUsername || runtime.caller.username);
  return { ok: true, durationSeconds, outcome };
}

export function getPresenceSnapshot(): Record<string, { status: PresenceStatus; roomCode?: string }> {
  const out: Record<string, { status: PresenceStatus; roomCode?: string }> = {};
  for (const [username, info] of userPresence.entries()) {
    out[username] = { status: info.status, roomCode: info.roomCode };
  }
  return out;
}

export function getActiveRoomsSummary(): Array<{
  meetingId: string;
  roomCode: string;
  peerCount: number;
  recordingActive: boolean;
  peers: Array<{ username: string; displayName: string; department: string; avatarUrl?: string | null }>;
}> {
  const list = [];
  for (const room of activeRooms.values()) {
    if (room.peers.size === 0) continue;
    list.push({
      meetingId: room.meetingId,
      roomCode: room.roomCode,
      peerCount: room.peers.size,
      recordingActive: room.recording.active,
      peers: Array.from(room.peers.values()).map((p) => ({
        username: p.username,
        displayName: p.displayName,
        department: p.department,
        avatarUrl: p.avatarUrl || null,
      })),
    });
  }
  return list;
}

function getOrLoadRoom(roomCode: string): LiveRoomRuntime | null {
  const normalized = String(roomCode || "").trim().toUpperCase();
  if (!normalized) return null;
  const existing = activeRooms.get(normalized);
  if (existing) return existing;

  const meeting = db
    .prepare("SELECT * FROM team_meetings WHERE UPPER(room_code) = ? AND status NOT IN ('CANCELLED', 'ENDED')")
    .get(normalized) as any;
  if (!meeting) return null;

  const runtime: LiveRoomRuntime = {
    meetingId: meeting.id,
    roomCode: meeting.room_code,
    hostUsername: meeting.host_username,
    lobbyEnabled: Boolean(meeting.lobby_enabled),
    isLocked: Boolean(meeting.is_locked),
    spotlightUsername: null,
    recording: { active: false },
    startedAtMs: meeting.started_at ? new Date(meeting.started_at).getTime() : Date.now(),
    peers: new Map(),
    waitingRoom: new Map(),
    kickedUsernames: new Set(),
  };
  activeRooms.set(normalized, runtime);
  return runtime;
}

function serializeRoomState(room: LiveRoomRuntime) {
  return {
    meetingId: room.meetingId,
    roomCode: room.roomCode,
    hostUsername: room.hostUsername,
    lobbyEnabled: room.lobbyEnabled,
    isLocked: room.isLocked,
    spotlightUsername: room.spotlightUsername,
    recording: room.recording,
    startedAtMs: room.startedAtMs,
    peers: Array.from(room.peers.values()),
    waitingRoom: Array.from(room.waitingRoom.values()),
  };
}

function isRoomHostOrCoHost(room: LiveRoomRuntime, username: string): boolean {
  if (sameUser(room.hostUsername, username)) return true;
  const part = db
    .prepare("SELECT role FROM meeting_participants WHERE meeting_id = ? AND LOWER(TRIM(username)) = LOWER(TRIM(?))")
    .get(room.meetingId, username) as any;
  return part?.role === "HOST" || part?.role === "CO_HOST";
}

function isRoomModerator(room: LiveRoomRuntime, username: string, userRole?: string): boolean {
  if (isRoomHostOrCoHost(room, username)) return true;
  if (["FC", "ADMIN", "SUPERADMIN", "GOD_MODE", "DIRECTOR", "BOD"].includes(String(userRole || "").toUpperCase())) {
    return true;
  }
  return false;
}

export function terminateMeetingRoom(
  io: SocketIOServer | undefined,
  meetingIdOrRoomCode: string,
  endedBy: string,
): { meetingId: string; roomCode: string } | null {
  const key = String(meetingIdOrRoomCode || "").trim();
  if (!key) return null;

  const row = db
    .prepare("SELECT id, room_code FROM team_meetings WHERE UPPER(TRIM(id)) = UPPER(?) OR UPPER(TRIM(room_code)) = UPPER(?)")
    .get(key, key) as { id: string; room_code: string } | undefined;

  const roomCode = String(row?.room_code || key).trim().toUpperCase();
  const meetingId = row?.id || activeRooms.get(roomCode)?.meetingId;

  if (meetingId) {
    const pendingDirect = activeDirectCalls.get(meetingId);
    if (pendingDirect && !pendingDirect.finalized) {
      const outcome = pendingDirect.status === "RINGING" ? "CANCELLED" : "COMPLETED";
      finalizeDirectCallSession(io, pendingDirect.callId, outcome, endedBy);
      return { meetingId, roomCode };
    }
  }

  if (meetingId) {
    try {
      db.prepare(
        "UPDATE team_meetings SET status = 'ENDED', ended_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).run(meetingId);
      db.prepare(
        "UPDATE meeting_participants SET left_at = COALESCE(left_at, CURRENT_TIMESTAMP) WHERE meeting_id = ? AND joined_at IS NOT NULL AND left_at IS NULL",
      ).run(meetingId);
    } catch {}
  }

  const room = activeRooms.get(roomCode);
  if (room) {
    if (io) {
      io.to(`meet:${roomCode}`).emit("team:room:ended", {
        roomCode,
        meetingId: room.meetingId,
        endedBy,
        by: endedBy,
      });
      io.in(`meet:${roomCode}`).socketsLeave(`meet:${roomCode}`);
    }
    for (const wp of room.waitingRoom.values()) {
      if (io) {
        io.to(wp.socketId).emit("team:room:rejected", {
          roomCode,
          reason: "Meeting has ended.",
        });
      }
    }
    for (const p of room.peers.values()) {
      userPresence.set(p.username, { status: "ONLINE", updatedAt: new Date().toISOString() });
      queuePresenceUpdate(io, { username: p.username, status: "ONLINE" });
    }
    activeRooms.delete(roomCode);
  } else if (io && row?.room_code) {
    io.to(`meet:${row.room_code}`).emit("team:room:ended", {
      roomCode: row.room_code,
      meetingId: row.id,
      endedBy,
      by: endedBy,
    });
    io.in(`meet:${row.room_code}`).socketsLeave(`meet:${row.room_code}`);
  }

  queueMeetingsChanged(io, { meetingId: meetingId || key, roomCode, status: "ENDED" });
  return meetingId ? { meetingId, roomCode } : null;
}

function leaveAllMeetingRooms(io: SocketIOServer, socket: Socket, username: string) {
  for (const [roomCode, room] of activeRooms.entries()) {
    let changed = false;
    if (room.waitingRoom.has(socket.id)) {
      room.waitingRoom.delete(socket.id);
      changed = true;
    }
    if (room.peers.has(socket.id)) {
      const peer = room.peers.get(socket.id)!;
      room.peers.delete(socket.id);
      socket.leave(`meet:${roomCode}`);
      changed = true;

      try {
        db.prepare(
          "UPDATE meeting_participants SET left_at = CURRENT_TIMESTAMP WHERE meeting_id = ? AND username = ?",
        ).run(room.meetingId, username);
      } catch {}

      io.to(`meet:${roomCode}`).emit("team:peer:left", {
        socketId: socket.id,
        username: peer.username,
        roomCode,
      });

      if (room.spotlightUsername === peer.username) {
        room.spotlightUsername = null;
      }
      if (room.peers.size === 0) {
        room.recording.active = false;
      }
    }

    if (changed) {
      io.to(`meet:${roomCode}`).emit("team:room:state", serializeRoomState(room));
      // If this room belongs to a live 1-on-1 direct call/meeting, leaving ends the 1-on-1 call cleanly
      const activeDirect = activeDirectCalls.get(room.meetingId);
      if (activeDirect && !activeDirect.finalized && activeDirect.status === "CONNECTED") {
        finalizeDirectCallSession(io, activeDirect.callId, "COMPLETED", username);
        continue;
      }
      // Keep open-ended rooms LIVE in the database even if all peers momentarily disconnect
      // (e.g., transient network hiccup or solo Host reconnect). Only prune idle in-memory state;
      // rooms transition to ENDED strictly via explicit Host/Co-Host termination.
      if (room.peers.size === 0 && room.waitingRoom.size === 0) {
        activeRooms.delete(roomCode);
      }
    }
  }

  // Restore presence from IN_MEETING -> ONLINE if still connected
  const sockets = userSockets.get(username);
  if (sockets && sockets.size > 0) {
    userPresence.set(username, { status: "ONLINE", updatedAt: new Date().toISOString() });
    queuePresenceUpdate(io, { username, status: "ONLINE" });
  }
}

export function attachTeamSocketHandlers(io: SocketIOServer) {
  io.on("connection", (socket: Socket) => {
    const authUser = (socket as any).user || {};
    const username: string = String(authUser.username || "").trim();
    if (!username) return;

    // Fetch clean display name, department & avatar from DB
    const dbUser = db
      .prepare("SELECT username, name, role, avatar_url FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))")
      .get(username) as { username: string; name?: string; role?: string; avatar_url?: string | null } | undefined;

    const canonicalUsername = dbUser?.username || username;
    const displayName = dbUser?.name || authUser.name || canonicalUsername;
    const department = String(dbUser?.role || authUser.role || "GENERAL").toUpperCase();
    const avatarUrl = dbUser?.avatar_url || null;

    // Register personal notification & direct message channel (both canonical and raw if different)
    socket.join(`user:${canonicalUsername}`);
    if (username !== canonicalUsername) {
      socket.join(`user:${username}`);
    }
    if (!userSockets.has(canonicalUsername)) {
      userSockets.set(canonicalUsername, new Set());
    }
    userSockets.get(canonicalUsername)!.add(socket.id);

    if (!userPresence.has(canonicalUsername) || userPresence.get(canonicalUsername)?.status === "AWAY") {
      userPresence.set(canonicalUsername, { status: "ONLINE", updatedAt: new Date().toISOString() });
    }
    queuePresenceUpdate(io, {
      username: canonicalUsername,
      status: userPresence.get(canonicalUsername)?.status || "ONLINE",
      roomCode: userPresence.get(canonicalUsername)?.roomCode,
    });

    // Send initial presence snapshot to connecting client
    socket.emit("team:presence:snapshot", getPresenceSnapshot());

    // If this user currently has an unanswered incoming direct call ringing, re-deliver immediately
    const pendingCall = getActiveDirectCallForUser(canonicalUsername);
    if (
      pendingCall &&
      pendingCall.status === "RINGING" &&
      sameUser(pendingCall.callee.username, canonicalUsername) &&
      pendingCall.expiresAtMs > Date.now()
    ) {
      socket.emit("team:call:incoming", {
        callId: pendingCall.callId,
        meetingId: pendingCall.meetingId,
        roomCode: pendingCall.roomCode,
        threadId: pendingCall.threadId,
        mode: pendingCall.mode,
        caller: pendingCall.caller,
        callee: pendingCall.callee,
        startedAt: pendingCall.startedAtIso,
        expiresAtMs: pendingCall.expiresAtMs,
      });
    }

    // Direct 1-on-1 Call Signaling Actions (Accept / Decline / Cancel / End)
    socket.on("team:call:accept", (payload: { callId?: string }, ack?: (res: any) => void) => {
      if (!payload?.callId) return;
      const result = acceptDirectCallSession(io, payload.callId, canonicalUsername);
      if (typeof ack === "function") ack(result);
    });

    socket.on("team:call:decline", (payload: { callId?: string }, ack?: (res: any) => void) => {
      if (!payload?.callId) return;
      const runtime = activeDirectCalls.get(String(payload.callId).trim());
      if (!runtime || !sameUser(runtime.callee.username, canonicalUsername)) {
        if (typeof ack === "function") ack({ ok: false });
        return;
      }
      const res = finalizeDirectCallSession(io, runtime.callId, "DECLINED", canonicalUsername, "Declined by recipient");
      if (typeof ack === "function") ack(res || { ok: true });
    });

    socket.on("team:call:cancel", (payload: { callId?: string }, ack?: (res: any) => void) => {
      if (!payload?.callId) return;
      const runtime = activeDirectCalls.get(String(payload.callId).trim());
      if (!runtime || !sameUser(runtime.caller.username, canonicalUsername)) {
        if (typeof ack === "function") ack({ ok: false });
        return;
      }
      const res = finalizeDirectCallSession(io, runtime.callId, "CANCELLED", canonicalUsername, "Cancelled by caller");
      if (typeof ack === "function") ack(res || { ok: true });
    });

    socket.on("team:call:end", (payload: { callId?: string }, ack?: (res: any) => void) => {
      if (!payload?.callId) return;
      const runtime = activeDirectCalls.get(String(payload.callId).trim());
      if (
        !runtime ||
        (!sameUser(runtime.caller.username, canonicalUsername) &&
          !sameUser(runtime.callee.username, canonicalUsername))
      ) {
        if (typeof ack === "function") ack({ ok: false });
        return;
      }
      const outcome = runtime.status === "RINGING" ? "CANCELLED" : "COMPLETED";
      const res = finalizeDirectCallSession(io, runtime.callId, outcome, canonicalUsername);
      if (typeof ack === "function") ack(res || { ok: true });
    });

    // Attach Collaborative ERP Music Player socket handlers
    attachMusicSocketHandlers(io, socket, canonicalUsername, displayName, department);

    // Lightweight RTT ping probe for genuine signaling latency readout
    socket.on("team:ping", (clientSentAt: number, ack?: (serverTs: number, sentAt: number) => void) => {
      if (typeof ack === "function") {
        ack(Date.now(), clientSentAt);
      }
    });

    // Manual presence status toggle (Available / Busy / Away)
    socket.on("team:presence:set", (payload: { status?: PresenceStatus }) => {
      const next = payload?.status;
      if (!next || !["ONLINE", "BUSY", "AWAY"].includes(next)) return;
      userPresence.set(canonicalUsername, { status: next, updatedAt: new Date().toISOString() });
      queuePresenceUpdate(io, { username: canonicalUsername, status: next });
    });

    // Real-time chat typing indicators
    socket.on("team:chat:typing", (payload: { threadId?: string; isTyping?: boolean }) => {
      if (!payload?.threadId) return;
      try {
        const members = db
          .prepare("SELECT username FROM chat_participants WHERE thread_id = ?")
          .all(payload.threadId) as Array<{ username: string }>;
        for (const m of members) {
          if (!sameUser(m.username, canonicalUsername)) {
            io.to(`user:${m.username}`).emit("team:chat:typing", {
              threadId: payload.threadId,
              username: canonicalUsername,
              displayName,
              isTyping: Boolean(payload.isTyping),
            });
          }
        }
      } catch {}
    });

    // =========================================================================
    // JITSI-GRADE WEBRTC ROOM JOIN, LOBBY & MODERATION
    // =========================================================================
    socket.on(
      "team:room:join",
      (payload: {
        roomCode?: string;
        audioEnabled?: boolean;
        videoEnabled?: boolean;
      }) => {
        const roomCode = String(payload?.roomCode || "").trim().toUpperCase();
        if (!roomCode) return;

        const room = getOrLoadRoom(roomCode);
        if (!room) {
          socket.emit("team:room:error", { message: "Meeting room not found, ended, or cancelled." });
          return;
        }

        const existingParticipant = db
          .prepare("SELECT role FROM meeting_participants WHERE meeting_id = ? AND username = ?")
          .get(room.meetingId, username) as { role?: string } | undefined;

        const verifiedRole: "HOST" | "CO_HOST" | "PARTICIPANT" =
          room.hostUsername === username || existingParticipant?.role === "HOST"
            ? "HOST"
            : existingParticipant?.role === "CO_HOST"
              ? "CO_HOST"
              : "PARTICIPANT";

        const canBypassLobby = isRoomHostOrCoHost(room, username);

        if (room.kickedUsernames.has(username) && !canBypassLobby) {
          socket.emit("team:room:error", {
            message: "You were removed from this meeting room by a moderator.",
          });
          return;
        }

        if (room.isLocked && !canBypassLobby && !existingParticipant) {
          socket.emit("team:room:error", { message: "This meeting room is currently locked by the host." });
          return;
        }

        // Gate 2: Waiting Lobby — ONLY Host and assigned Co-Hosts bypass approval
        if (room.lobbyEnabled && !canBypassLobby) {
          const waitingEntry: WaitingPeerState = {
            socketId: socket.id,
            username,
            displayName,
            department,
            avatarUrl,
            requestedAt: new Date().toISOString(),
            audioEnabled: payload?.audioEnabled !== false,
            videoEnabled: payload?.videoEnabled !== false,
          };
          room.waitingRoom.set(socket.id, waitingEntry);
          socket.emit("team:room:waiting", { roomCode: room.roomCode, meetingId: room.meetingId });
          io.to(`meet:${room.roomCode}`).emit("team:room:state", serializeRoomState(room));
          return;
        }

        admitSocketToRoom(io, socket, room, {
          username,
          displayName,
          department,
          avatarUrl,
          role: verifiedRole,
          audioEnabled: payload?.audioEnabled !== false,
          videoEnabled: payload?.videoEnabled !== false,
        });
      },
    );

    // Host or Co-Host admits waiting participant(s) at Gate 2
    socket.on("team:room:admit", (payload: { roomCode?: string; targetSocketId?: string; admitAll?: boolean }) => {
      const normalizedCode = String(payload?.roomCode || "").trim().toUpperCase();
      const room = normalizedCode ? activeRooms.get(normalizedCode) : undefined;
      if (!room || !isRoomHostOrCoHost(room, username)) return;

      const targets = payload.admitAll
        ? Array.from(room.waitingRoom.values())
        : payload.targetSocketId && room.waitingRoom.has(payload.targetSocketId)
          ? [room.waitingRoom.get(payload.targetSocketId)!]
          : [];

      for (const wp of targets) {
        room.waitingRoom.delete(wp.socketId);
        const targetSocket = io.sockets.sockets.get(wp.socketId);
        if (targetSocket) {
          admitSocketToRoom(io, targetSocket, room, {
            username: wp.username,
            displayName: wp.displayName,
            department: wp.department,
            avatarUrl: wp.avatarUrl || null,
            role: "PARTICIPANT",
            audioEnabled: wp.audioEnabled !== false,
            videoEnabled: wp.videoEnabled !== false,
          });
        }
      }
      io.to(`meet:${room.roomCode}`).emit("team:room:state", serializeRoomState(room));
    });

    // Host or Co-Host rejects waiting participant at Gate 2
    socket.on("team:room:reject", (payload: { roomCode?: string; targetSocketId?: string }) => {
      const normalizedCode = String(payload?.roomCode || "").trim().toUpperCase();
      const room = normalizedCode ? activeRooms.get(normalizedCode) : undefined;
      if (!room || !isRoomHostOrCoHost(room, username) || !payload?.targetSocketId) return;

      const wp = room.waitingRoom.get(payload.targetSocketId);
      if (wp) {
        room.waitingRoom.delete(payload.targetSocketId);
        io.to(wp.socketId).emit("team:room:rejected", {
          roomCode: room.roomCode,
          reason: "Host or Co-Host declined your entry request.",
        });
        io.to(`meet:${room.roomCode}`).emit("team:room:state", serializeRoomState(room));
      }
    });

    // Leave meeting cleanly
    socket.on("team:room:leave", () => {
      leaveAllMeetingRooms(io, socket, username);
    });

    // WebRTC Mesh Signaling Relay (SDP Offer / Answer / ICE Candidate)
    socket.on("team:webrtc:offer", (payload: { targetSocketId: string; roomCode: string; sdp: any }) => {
      if (!payload?.targetSocketId || !payload?.sdp) return;
      io.to(payload.targetSocketId).emit("team:webrtc:offer", {
        fromSocketId: socket.id,
        fromUsername: username,
        roomCode: payload.roomCode,
        sdp: payload.sdp,
      });
    });

    socket.on("team:webrtc:answer", (payload: { targetSocketId: string; roomCode: string; sdp: any }) => {
      if (!payload?.targetSocketId || !payload?.sdp) return;
      io.to(payload.targetSocketId).emit("team:webrtc:answer", {
        fromSocketId: socket.id,
        fromUsername: username,
        roomCode: payload.roomCode,
        sdp: payload.sdp,
      });
    });

    socket.on("team:webrtc:ice", (payload: { targetSocketId: string; roomCode: string; candidate: any }) => {
      if (!payload?.targetSocketId || !payload?.candidate) return;
      io.to(payload.targetSocketId).emit("team:webrtc:ice", {
        fromSocketId: socket.id,
        roomCode: payload.roomCode,
        candidate: payload.candidate,
      });
    });

    // Peer Media State Sync (Mic / Cam / Screen Share / Raise Hand)
    socket.on(
      "team:media:state",
      (payload: {
        roomCode?: string;
        audioEnabled?: boolean;
        videoEnabled?: boolean;
        screenSharing?: boolean;
        handRaised?: boolean;
      }) => {
        const normalizedCode = String(payload?.roomCode || "").trim().toUpperCase();
        const room = normalizedCode ? activeRooms.get(normalizedCode) : undefined;
        if (!room) return;
        const peer = room.peers.get(socket.id);
        if (!peer) return;

        if (typeof payload.audioEnabled === "boolean") peer.audioEnabled = payload.audioEnabled;
        if (typeof payload.videoEnabled === "boolean") peer.videoEnabled = payload.videoEnabled;
        if (typeof payload.screenSharing === "boolean") peer.screenSharing = payload.screenSharing;
        if (typeof payload.handRaised === "boolean") peer.handRaised = payload.handRaised;

        io.to(`meet:${room.roomCode}`).emit("team:room:state", serializeRoomState(room));
      },
    );

    // Moderator Actions: Mute User, Mute All, Lock, Lobby, Spotlight, Promote/Demote Co-Host, Kick Peer, End for All
    socket.on(
      "team:mod:action",
      (payload: {
        roomCode?: string;
        action?:
          | "MUTE_USER"
          | "MUTE_ALL"
          | "TOGGLE_LOCK"
          | "TOGGLE_LOBBY"
          | "SPOTLIGHT"
          | "LOWER_HANDS"
          | "PROMOTE_COHOST"
          | "DEMOTE_COHOST"
          | "KICK_PEER"
          | "END_ALL";
        targetSocketId?: string;
        targetUsername?: string | null;
      }) => {
        const normalizedCode = String(payload?.roomCode || "").trim().toUpperCase();
        const room = normalizedCode ? activeRooms.get(normalizedCode) : undefined;
        if (!room || !isRoomModerator(room, username, department)) return;

        const isExecRole = ["FC", "ADMIN", "SUPERADMIN", "GOD_MODE", "DIRECTOR", "BOD"].includes(
          String(department || "").toUpperCase(),
        );
        const isPrimaryHost = room.hostUsername === username || isExecRole;

        switch (payload.action) {
          case "MUTE_USER":
            if (payload.targetSocketId) {
              const targetPeer = room.peers.get(payload.targetSocketId);
              if (targetPeer) targetPeer.audioEnabled = false;
              io.to(payload.targetSocketId).emit("team:mod:force-mute", { by: username });
            }
            break;
          case "MUTE_ALL":
            for (const [sid, p] of room.peers.entries()) {
              if (sid !== socket.id) {
                p.audioEnabled = false;
                io.to(sid).emit("team:mod:force-mute", { by: username });
              }
            }
            break;
          case "LOWER_HANDS":
            for (const p of room.peers.values()) p.handRaised = false;
            break;
          case "TOGGLE_LOCK":
            room.isLocked = !room.isLocked;
            db.prepare("UPDATE team_meetings SET is_locked = ? WHERE id = ?").run(
              room.isLocked ? 1 : 0,
              room.meetingId,
            );
            break;
          case "TOGGLE_LOBBY":
            room.lobbyEnabled = !room.lobbyEnabled;
            db.prepare("UPDATE team_meetings SET lobby_enabled = ? WHERE id = ?").run(
              room.lobbyEnabled ? 1 : 0,
              room.meetingId,
            );
            break;
          case "SPOTLIGHT":
            room.spotlightUsername = payload.targetUsername || null;
            break;
          case "PROMOTE_COHOST": {
            if (!isPrimaryHost || !payload.targetSocketId) return;
            const targetPeer = room.peers.get(payload.targetSocketId);
            if (!targetPeer || targetPeer.username === room.hostUsername) return;
            targetPeer.role = "CO_HOST";
            try {
              db.prepare(
                `INSERT INTO meeting_participants (id, meeting_id, username, display_name, department, role, rsvp_status, joined_at)
                 VALUES (?, ?, ?, ?, ?, 'CO_HOST', 'ACCEPTED', CURRENT_TIMESTAMP)
                 ON CONFLICT(meeting_id, username) DO UPDATE SET role = 'CO_HOST'`,
              ).run(
                `MP-${crypto.randomBytes(5).toString("hex")}`,
                room.meetingId,
                targetPeer.username,
                targetPeer.displayName,
                targetPeer.department,
              );
            } catch {}
            io.to(targetPeer.socketId).emit("team:mod:role-updated", {
              roomCode: room.roomCode,
              role: "CO_HOST",
              by: displayName,
            });
            break;
          }
          case "DEMOTE_COHOST": {
            if (!isPrimaryHost || !payload.targetSocketId) return;
            const targetPeer = room.peers.get(payload.targetSocketId);
            if (!targetPeer || targetPeer.username === room.hostUsername) return;
            targetPeer.role = "PARTICIPANT";
            try {
              db.prepare(
                "UPDATE meeting_participants SET role = 'PARTICIPANT' WHERE meeting_id = ? AND username = ?",
              ).run(room.meetingId, targetPeer.username);
            } catch {}
            io.to(targetPeer.socketId).emit("team:mod:role-updated", {
              roomCode: room.roomCode,
              role: "PARTICIPANT",
              by: displayName,
            });
            break;
          }
          case "KICK_PEER": {
            if (!payload.targetSocketId) return;
            const targetPeer = room.peers.get(payload.targetSocketId);
            if (!targetPeer) return;
            // Cannot remove the room Host, and Co-Hosts cannot remove other Co-Hosts
            if (targetPeer.username === room.hostUsername) return;
            if (targetPeer.role === "CO_HOST" && !isPrimaryHost) return;

            room.peers.delete(payload.targetSocketId);
            room.kickedUsernames.add(targetPeer.username);
            if (room.spotlightUsername === targetPeer.username) {
              room.spotlightUsername = null;
            }
            const targetSocket = io.sockets.sockets.get(payload.targetSocketId);
            if (targetSocket) {
              targetSocket.leave(`meet:${room.roomCode}`);
            }
            try {
              db.prepare(
                "UPDATE meeting_participants SET left_at = CURRENT_TIMESTAMP WHERE meeting_id = ? AND username = ?",
              ).run(room.meetingId, targetPeer.username);
            } catch {}

            userPresence.set(targetPeer.username, {
              status: "ONLINE",
              updatedAt: new Date().toISOString(),
            });
            queuePresenceUpdate(io, { username: targetPeer.username, status: "ONLINE" });
            io.to(payload.targetSocketId).emit("team:room:kicked", {
              roomCode: room.roomCode,
              by: displayName,
              reason: `Removed from room by ${displayName}.`,
            });
            io.to(`meet:${room.roomCode}`).emit("team:peer:left", {
              socketId: payload.targetSocketId,
              username: targetPeer.username,
              roomCode: room.roomCode,
            });
            break;
          }
          case "END_ALL":
            terminateMeetingRoom(io, room.roomCode, username);
            return;
        }

        io.to(`meet:${room.roomCode}`).emit("team:room:state", serializeRoomState(room));
      },
    );

    // Synced Recording Banner State (Consent Transparency)
    socket.on("team:rec:state", (payload: { roomCode?: string; active?: boolean }) => {
      const normalizedCode = String(payload?.roomCode || "").trim().toUpperCase();
      const room = normalizedCode ? activeRooms.get(normalizedCode) : undefined;
      if (!room || !isRoomModerator(room, username, department)) return;
      room.recording = {
        active: Boolean(payload.active),
        startedBy: payload.active ? username : undefined,
        startedAt: payload.active ? new Date().toISOString() : undefined,
      };
      io.to(`meet:${room.roomCode}`).emit("team:room:state", serializeRoomState(room));
    });

    // Active-Speaker Activity Event (Feeds Meetily Whisper Diarization)
    socket.on("team:speaker:activity", (payload: { roomCode?: string; offsetSec?: number }) => {
      const normalizedCode = String(payload?.roomCode || "").trim().toUpperCase();
      const room = normalizedCode ? activeRooms.get(normalizedCode) : undefined;
      if (!room || !room.peers.has(socket.id)) return;
      const offset = Math.max(0, Number(payload.offsetSec) || (Date.now() - room.startedAtMs) / 1000);
      try {
        db.prepare(
          `INSERT INTO meeting_speaker_events (id, meeting_id, username, display_name, department, offset_seconds, duration_seconds)
           VALUES (?, ?, ?, ?, ?, ?, 2.5)`,
        ).run(
          `SPK-${crypto.randomBytes(5).toString("hex")}`,
          room.meetingId,
          username,
          displayName,
          department,
          Math.round(offset * 10) / 10,
        );
      } catch {}
      socket.to(`meet:${room.roomCode}`).emit("team:speaker:active", {
        socketId: socket.id,
        username,
      });
    });

    // Meetily Live Speech Caption Segment Sync (KBBI-V + Sastrawi + Viterbi N-Gram Local Repair)
    socket.on(
      "team:caption:final",
      async (payload: {
        roomCode?: string;
        text?: string;
        startSec?: number;
        endSec?: number;
        language?: "id" | "en";
      }) => {
        const normalizedCode = String(payload?.roomCode || "").trim().toUpperCase();
        const room = normalizedCode ? activeRooms.get(normalizedCode) : undefined;
        const cleanText = String(payload?.text || "").trim();
        if (!room || !room.peers.has(socket.id) || cleanText.length < 2) return;

        const nowOffset = Math.max(0, Math.round(((Date.now() - room.startedAtMs) / 1000) * 10) / 10);
        const startSec = typeof payload.startSec === "number" ? Math.max(0, payload.startSec) : nowOffset;
        const endSec = typeof payload.endSec === "number" ? Math.max(startSec, payload.endSec) : startSec + 3;

        const rosterNames = Array.from(room.peers.values()).map((p) => p.displayName);
        const history = roomCaptionHistory.get(room.roomCode) || [];
        let meetingTitle = "Team Meeting";
        let linkedLabels: string[] = [];
        try {
          const mtgRow = db
            .prepare("SELECT title FROM team_meetings WHERE id = ?")
            .get(room.meetingId) as { title?: string } | undefined;
          if (mtgRow?.title) meetingTitle = mtgRow.title;
          const links = db
            .prepare("SELECT entity_label FROM meeting_entity_links WHERE meeting_id = ?")
            .all(room.meetingId) as Array<{ entity_label: string }>;
          linkedLabels = links.map((l) => l.entity_label);
        } catch {}

        // Local ML + KBBI-V + Viterbi Sequence Repair (<10ms, zero external AI)
        const kbbiBase = repairIndonesianSentenceWithKbbi(cleanText, {
          preferredLanguage: payload.language,
          contextWords: [meetingTitle, ...linkedLabels, ...history.map((h) => h.text)],
          protectedNames: rosterNames,
        });
        const localMl = await refineUtteranceLocally({
          rawText: cleanText,
          preferredLanguage: payload.language || kbbiBase.language,
          previousUtterances: history.slice(-3),
          meetingTitle,
          rosterNames,
          linkedEntityLabels: linkedLabels,
        }).catch(() => null);

        const repairedText = localMl?.finalText || kbbiBase.repairedText;
        const detectedLang = localMl?.kbbi.language || kbbiBase.language;

        const segment = {
          id: `SEG-L-${crypto.randomBytes(4).toString("hex")}`,
          startSec,
          endSec,
          speakerUsername: username,
          speakerName: displayName,
          department,
          text: repairedText,
          rawText: cleanText,
          language: detectedLang,
          source: "LIVE_CAPTION" as const,
        };

        // Update sliding window caption history
        const nextHistory = [...history, { speakerName: displayName, text: segment.text }].slice(-4);
        roomCaptionHistory.set(room.roomCode, nextHistory);

        // Append persistently into meeting_transcripts
        try {
          const existing = db
            .prepare("SELECT id, segments_json FROM meeting_transcripts WHERE meeting_id = ? ORDER BY created_at DESC LIMIT 1")
            .get(room.meetingId) as { id: string; segments_json: string } | undefined;

          if (existing) {
            let segs: any[] = [];
            try {
              segs = JSON.parse(existing.segments_json || "[]");
            } catch {}
            segs.push(segment);
            const fullText = segs.map((s) => `[${Math.floor(s.startSec)}s] ${s.speakerName}: ${s.text}`).join("\n");
            db.prepare(
              "UPDATE meeting_transcripts SET segments_json = ?, full_text = ?, language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            ).run(JSON.stringify(segs), fullText, detectedLang, existing.id);
          } else {
            const trId = `TR-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
            db.prepare(
              `INSERT INTO meeting_transcripts (id, meeting_id, source, language, full_text, segments_json)
               VALUES (?, ?, 'LIVE_CAPTION', ?, ?, ?)`,
            ).run(
              trId,
              room.meetingId,
              detectedLang,
              `[${Math.floor(segment.startSec)}s] ${segment.speakerName}: ${segment.text}`,
              JSON.stringify([segment]),
            );
          }
        } catch (err) {
          console.warn("[TeamSocket] Live caption persistence notice:", (err as Error)?.message);
        }

        io.to(`meet:${room.roomCode}`).emit("team:caption:broadcast", segment);
      },
    );

    // In-Call Chat (synced both to live room AND linked Team chat thread)
    socket.on("team:call:chat", (payload: { roomCode?: string; content?: string }) => {
      const normalizedCode = String(payload?.roomCode || "").trim().toUpperCase();
      const room = normalizedCode ? activeRooms.get(normalizedCode) : undefined;
      const content = String(payload?.content || "").trim().slice(0, 2000);
      if (!room || !room.peers.has(socket.id) || !content) return;

      const msgPayload = {
        id: `CMSG-${crypto.randomBytes(5).toString("hex")}`,
        roomCode: room.roomCode,
        senderUsername: username,
        senderName: displayName,
        senderAvatarUrl: avatarUrl,
        department,
        content,
        createdAt: new Date().toISOString(),
      };

      // Also persist to linked Team chat thread if present
      try {
        const meeting = db.prepare("SELECT thread_id FROM team_meetings WHERE id = ?").get(room.meetingId) as any;
        if (meeting?.thread_id) {
          db.prepare(
            `INSERT INTO chat_messages (id, thread_id, sender_username, content, read_by)
             VALUES (?, ?, ?, ?, ?)`,
          ).run(msgPayload.id, meeting.thread_id, username, content, JSON.stringify([username]));
          db.prepare("UPDATE chat_threads SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(meeting.thread_id);
        }
      } catch {}

      io.to(`meet:${room.roomCode}`).emit("team:call:chat", msgPayload);
    });

    socket.on("disconnect", () => {
      leaveAllMeetingRooms(io, socket, canonicalUsername);
      leaveAllMusicRooms(io, socket);
      const set = userSockets.get(canonicalUsername);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          userSockets.delete(canonicalUsername);
          userPresence.delete(canonicalUsername);
          queuePresenceUpdate(io, { username: canonicalUsername, status: "AWAY" });
          // If caller dropped all sockets while a direct call was still ringing, cancel it cleanly
          const pending = getActiveDirectCallForUser(canonicalUsername);
          if (pending && pending.status === "RINGING" && sameUser(pending.caller.username, canonicalUsername)) {
            finalizeDirectCallSession(io, pending.callId, "CANCELLED", canonicalUsername, "Caller disconnected");
          }
        }
      }
    });
  });
}

function admitSocketToRoom(
  io: SocketIOServer,
  socket: Socket,
  room: LiveRoomRuntime,
  peerInfo: {
    username: string;
    displayName: string;
    department: string;
    avatarUrl?: string | null;
    role: "HOST" | "CO_HOST" | "PARTICIPANT";
    audioEnabled: boolean;
    videoEnabled: boolean;
  },
) {
  // Remove any stale socket from the same user inside this room
  for (const [oldSid, p] of room.peers.entries()) {
    if (p.username === peerInfo.username && oldSid !== socket.id) {
      room.peers.delete(oldSid);
      io.to(`meet:${room.roomCode}`).emit("team:peer:left", {
        socketId: oldSid,
        username: p.username,
        roomCode: room.roomCode,
      });
    }
  }

  const peerState: LivePeerState = {
    socketId: socket.id,
    username: peerInfo.username,
    displayName: peerInfo.displayName,
    department: peerInfo.department,
    avatarUrl: peerInfo.avatarUrl || null,
    role: peerInfo.role,
    audioEnabled: peerInfo.audioEnabled,
    videoEnabled: peerInfo.videoEnabled,
    screenSharing: false,
    handRaised: false,
    joinedAt: new Date().toISOString(),
  };

  room.peers.set(socket.id, peerState);
  socket.join(`meet:${room.roomCode}`);

  // Transition meeting status to LIVE & log attendance
  try {
    db.prepare(
      `UPDATE team_meetings
       SET status = 'LIVE',
           started_at = COALESCE(started_at, CURRENT_TIMESTAMP),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'SCHEDULED'`,
    ).run(room.meetingId);

    db.prepare(
      `INSERT INTO meeting_participants (id, meeting_id, username, display_name, department, role, rsvp_status, joined_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ACCEPTED', CURRENT_TIMESTAMP)
       ON CONFLICT(meeting_id, username) DO UPDATE SET
         joined_at = CURRENT_TIMESTAMP,
         rsvp_status = 'ACCEPTED'`,
    ).run(
      `MP-${crypto.randomBytes(5).toString("hex")}`,
      room.meetingId,
      peerInfo.username,
      peerInfo.displayName,
      peerInfo.department,
      peerInfo.role,
    );
  } catch {}

  userPresence.set(peerInfo.username, {
    status: "IN_MEETING",
    roomCode: room.roomCode,
    updatedAt: new Date().toISOString(),
  });
  queuePresenceUpdate(io, {
    username: peerInfo.username,
    status: "IN_MEETING",
    roomCode: room.roomCode,
  });

  // Notify joiner of all existing peers so joiner initiates WebRTC offers cleanly
  const existingPeers = Array.from(room.peers.values()).filter((p) => p.socketId !== socket.id);
  socket.emit("team:room:joined", {
    room: serializeRoomState(room),
    existingPeers,
  });

  // Broadcast updated room state & newcomer arrival to existing room members
  socket.to(`meet:${room.roomCode}`).emit("team:peer:joined", peerState);
  io.to(`meet:${room.roomCode}`).emit("team:room:state", serializeRoomState(room));
}
