import type { Server as SocketIOServer } from "socket.io";

export interface PresenceUpdateEvent {
  username: string;
  status: string;
  roomCode?: string;
}

export interface MeetingsChangedEvent {
  meetingId: string;
  roomCode?: string;
  status?: string;
}

export interface ProductionUpdatedEvent {
  type: string;
  id?: string | number | null;
  project_id?: string | null;
  wot_id?: string | null;
  machine_id?: string | null;
  status?: string;
  actor?: string;
}

const FLUSH_WINDOW_MS = 50;

const pendingPresence = new Map<string, PresenceUpdateEvent>();
const pendingMeetings = new Map<string, MeetingsChangedEvent>();
const pendingProduction = new Map<string, ProductionUpdatedEvent>();

let activeIo: SocketIOServer | undefined;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flushBatchedEvents() {
  flushTimer = null;
  const io = activeIo;
  if (!io) {
    pendingPresence.clear();
    pendingMeetings.clear();
    pendingProduction.clear();
    return;
  }

  if (pendingPresence.size > 0) {
    const updates = Array.from(pendingPresence.values());
    pendingPresence.clear();
    for (const item of updates) {
      io.emit("team:presence:update", item);
    }
  }

  if (pendingMeetings.size > 0) {
    const meetings = Array.from(pendingMeetings.values());
    pendingMeetings.clear();
    for (const item of meetings) {
      io.emit("team:meetings:changed", item);
    }
  }

  if (pendingProduction.size > 0) {
    const prodUpdates = Array.from(pendingProduction.values());
    pendingProduction.clear();
    for (const item of prodUpdates) {
      io.emit("production:updated", item);
    }
  }
}

function scheduleFlush(io?: SocketIOServer) {
  if (!io) return;
  activeIo = io;
  if (flushTimer !== null) return;
  flushTimer = setTimeout(flushBatchedEvents, FLUSH_WINDOW_MS);
}

/**
 * Coalesces rapid bursts of per-user presence updates within a 50ms window
 * while keeping exact event wire compatibility.
 */
export function queuePresenceUpdate(
  io: SocketIOServer | undefined,
  event: PresenceUpdateEvent,
) {
  if (!io || !event.username) return;
  pendingPresence.set(event.username.toLowerCase(), event);
  scheduleFlush(io);
}

/**
 * Coalesces redundant meeting status change broadcasts within 50ms.
 */
export function queueMeetingsChanged(
  io: SocketIOServer | undefined,
  event: MeetingsChangedEvent,
) {
  if (!io || !event.meetingId) return;
  pendingMeetings.set(String(event.meetingId), event);
  scheduleFlush(io);
}

/**
 * Coalesces bursts of shop-floor/PPIC production:updated events within 50ms
 * keyed by project + event type so dashboards refresh smoothly once per burst.
 */
export function queueProductionUpdate(
  io: SocketIOServer | undefined,
  event: ProductionUpdatedEvent,
) {
  if (!io) return;
  const key = `${event.type}:${event.project_id ?? "GLOBAL"}:${event.wot_id ?? ""}`;
  pendingProduction.set(key, event);
  scheduleFlush(io);
}
