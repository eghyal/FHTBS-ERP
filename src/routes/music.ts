/**
 * Collaborative Music Player REST Router
 * - Room directory & creation (PUBLIC, PUBLIC_PASSWORD w/ bcrypt, PRIVATE)
 * - Password-verified room join
 * - Live online music search (YouTube Music Innertube + Audius/iTunes + Direct URL/Audio stream resolver)
 * - Synced lyrics lookup via LRCLIB
 */

import { Router } from "express";
import bcrypt from "bcrypt";
import crypto from "crypto";
import { z } from "zod";
import db from "../db/database.ts";
import {
  buildHydratedRoomState,
  broadcastMusicRoomsChanged,
  listVisibleRoomsForUser,
} from "../services/musicSocketHub.ts";
import {
  getTrendingTracks,
  searchOnlineMusicTracks,
} from "../services/musicDiscoveryService.ts";

export const musicRouter = Router();

function getAuthActor(req: any): { username: string; role: string; name: string } | null {
  const username = req.username || req.user?.username || (req.headers?.["x-user-email"] as string);
  if (!username) return null;
  const row = db
    .prepare("SELECT username, role, name FROM users WHERE TRIM(username) = TRIM(?) COLLATE NOCASE")
    .get(username) as { username?: string; role?: string; name?: string } | undefined;
  return {
    username: row?.username || String(username).trim(),
    role: String(row?.role || req.userRole || "GENERAL").toUpperCase(),
    name: row?.name || String(username).trim(),
  };
}



function parseSyncedLrc(rawLrc?: string | null): Array<{ timeSec: number; text: string }> {
  if (!rawLrc) return [];
  const lines = String(rawLrc).split(/\r?\n/);
  const parsed: Array<{ timeSec: number; text: string }> = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const line of lines) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracStr = match[3] || "0";
      const frac = Number(fracStr) / Math.pow(10, fracStr.length);
      timestamps.push(mins * 60 + secs + frac);
    }
    const cleanText = line.replace(regex, "").trim();
    if (!cleanText) continue;
    for (const t of timestamps) {
      parsed.push({ timeSec: t, text: cleanText });
    }
  }

  return parsed.sort((a, b) => a.timeSec - b.timeSec);
}

// 1. List all visible rooms (default lounge, public, password-protected, and own private room)
musicRouter.get("/api/music/rooms", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const rooms = listVisibleRoomsForUser(actor.username, actor.name);
    res.json({ success: true, rooms });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load music rooms" });
  }
});

// 2. Get hydrated room state (when already verified/accessible)
musicRouter.get("/api/music/rooms/:id", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(req.params.id) as any;
    if (!room) return res.status(404).json({ error: "Music room not found" });

    const isOwner =
      String(room.owner_username || "").trim().toLowerCase() === actor.username.toLowerCase();
    if (room.privacy_mode === "PRIVATE" && !isOwner) {
      return res.status(403).json({ error: "Access denied to private music room" });
    }
    if (room.privacy_mode === "PUBLIC_PASSWORD" && !isOwner) {
      const member = db
        .prepare(
          "SELECT 1 FROM music_room_members WHERE room_id = ? AND TRIM(username) = TRIM(?) COLLATE NOCASE",
        )
        .get(room.id, actor.username);
      if (!member) {
        return res.status(403).json({
          requiresPassword: true,
          error: "Password required to access this room",
        });
      }
    }

    const state = buildHydratedRoomState(room.id);
    res.json({ success: true, roomState: state });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load music room" });
  }
});

// 3. Create a new Music Room (PUBLIC | PUBLIC_PASSWORD | PRIVATE)
const createRoomSchema = z.object({
  name: z.string().trim().min(2, "Room name must be at least 2 characters").max(60),
  privacyMode: z.enum(["PUBLIC", "PUBLIC_PASSWORD", "PRIVATE"]),
  password: z.string().optional(),
});

musicRouter.post("/api/music/rooms", async (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const parsed = createRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid payload" });
    }

    const { name, privacyMode, password } = parsed.data;
    let passwordHash: string | null = null;

    if (privacyMode === "PUBLIC_PASSWORD") {
      const trimmedPass = String(password || "").trim();
      if (trimmedPass.length < 3) {
        return res.status(400).json({ error: "Room password must be at least 3 characters" });
      }
      passwordHash = await bcrypt.hash(trimmedPass, 10);
    }

    const roomId = `MROOM-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
    db.prepare(
      `INSERT INTO music_rooms (
         id, name, privacy_mode, password_hash, owner_username, is_playing, playback_position_sec, playback_updated_at
       ) VALUES (?, ?, ?, ?, ?, 0, 0, ?)`,
    ).run(roomId, name, privacyMode, passwordHash, actor.username, Date.now());

    db.prepare("INSERT OR IGNORE INTO music_room_members (room_id, username) VALUES (?, ?)").run(
      roomId,
      actor.username,
    );

    const roomState = buildHydratedRoomState(roomId);
    broadcastMusicRoomsChanged();

    res.status(201).json({ success: true, roomState });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to create music room" });
  }
});

// 4. Join / Verify password for a Music Room
musicRouter.post("/api/music/rooms/:id/join", async (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(req.params.id) as any;
    if (!room) return res.status(404).json({ error: "Music room not found" });

    const isOwner =
      String(room.owner_username || "").trim().toLowerCase() === actor.username.toLowerCase();

    if (room.privacy_mode === "PRIVATE" && !isOwner) {
      return res.status(403).json({ error: "This private session belongs to another user" });
    }

    if (room.privacy_mode === "PUBLIC_PASSWORD" && !isOwner) {
      const existingMember = db
        .prepare(
          "SELECT 1 FROM music_room_members WHERE room_id = ? AND TRIM(username) = TRIM(?) COLLATE NOCASE",
        )
        .get(room.id, actor.username);

      if (!existingMember) {
        const candidatePassword = String(req.body?.password || "");
        if (!candidatePassword || !room.password_hash) {
          return res.status(403).json({
            requiresPassword: true,
            error: "Room password is required",
          });
        }
        const match = await bcrypt.compare(candidatePassword, String(room.password_hash));
        if (!match) {
          return res.status(403).json({
            requiresPassword: true,
            error: "Incorrect room password",
          });
        }
      }
    }

    db.prepare("INSERT OR IGNORE INTO music_room_members (room_id, username) VALUES (?, ?)").run(
      room.id,
      actor.username,
    );

    const roomState = buildHydratedRoomState(room.id);
    broadcastMusicRoomsChanged();
    res.json({ success: true, roomState });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to join music room" });
  }
});

// 5. Delete / Close a user-created Music Room
musicRouter.delete("/api/music/rooms/:id", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const roomId = String(req.params.id || "").trim();
    if (roomId === "MROOM-LOUNGE" || roomId.startsWith("MROOM-PRIV-")) {
      return res.status(400).json({ error: "Default anchor room cannot be deleted" });
    }

    const room = db.prepare("SELECT * FROM music_rooms WHERE id = ?").get(roomId) as any;
    if (!room) return res.status(404).json({ error: "Music room not found" });

    const isOwner =
      String(room.owner_username || "").trim().toLowerCase() === actor.username.toLowerCase();
    const isAdmin = ["FC", "ADMIN", "SUPERADMIN"].includes(actor.role);

    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: "Only the room creator or admin can delete this room" });
    }

    db.prepare("DELETE FROM music_room_tracks WHERE room_id = ?").run(roomId);
    db.prepare("DELETE FROM music_room_members WHERE room_id = ?").run(roomId);
    db.prepare("DELETE FROM music_rooms WHERE id = ?").run(roomId);

    const io = (global as any).io;
    if (io) {
      io.to(`music:${roomId}`).emit("music:room_closed", { roomId });
    }
    broadcastMusicRoomsChanged();

    res.json({ success: true, deletedRoomId: roomId });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to delete music room" });
  }
});

// 6. Live Online Search, Instant Typing Preview + Direct YouTube/Audio URL Resolver
musicRouter.get("/api/music/search", async (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const query = String(req.query.q || "").trim();
    if (!query) {
      return res.json({ success: true, tracks: [] });
    }

    const mode = String(req.query.mode || "").toLowerCase() === "preview" ? "preview" : "full";
    const parsedLimit = Number(req.query.limit || 0);
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(20, Math.round(parsedLimit))
        : mode === "preview"
          ? 7
          : 16;

    const tracks = await searchOnlineMusicTracks(query, { mode, limit });
    res.json({ success: true, tracks, mode });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to search online tracks" });
  }
});

// 6b. Indonesia & Global Trending Charts
musicRouter.get("/api/music/trending", async (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const regionParam = String(req.query.region || "MIX").toUpperCase();
    const region =
      regionParam === "ID" || regionParam === "GLOBAL" ? regionParam : "MIX";
    const tracks = await getTrendingTracks(region);
    res.json({ success: true, tracks: tracks.slice(0, 16) });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load trending tracks" });
  }
});

// 7. Synced Lyrics via LRCLIB
musicRouter.get("/api/music/lyrics", async (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const title = String(req.query.title || "").trim();
    const artist = String(req.query.artist || "").trim();
    const duration = Number(req.query.duration || 0);

    if (!title) {
      return res.json({ success: true, synced: [], plain: null });
    }

    // Clean common "(Official Video)" / "[Lyrics]" suffixes for higher hit rate
    const cleanTitle = title
      .replace(/\s*[\[(].*?(official|video|audio|lyric|mv|hd|4k).*?[\])]/gi, "")
      .trim();

    const params = new URLSearchParams({
      track_name: cleanTitle || title,
    });
    if (artist && artist !== "Online Track" && artist !== "YouTube") {
      params.set("artist_name", artist.replace(/\s*-\s*Topic$/i, "").trim());
    }
    if (duration > 0) {
      params.set("duration", String(Math.round(duration)));
    }

    let match: any = null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const getResp = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
        signal: controller.signal,
        headers: { "User-Agent": "ERP-Music-Player/1.0" },
      });
      clearTimeout(timer);
      if (getResp.ok) {
        match = await getResp.json();
      }
    } catch {}

    if (!match || (!match.syncedLyrics && !match.plainLyrics)) {
      try {
        const searchQ = artist && artist !== "Online Track" ? `${cleanTitle} ${artist}` : cleanTitle;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const searchResp = await fetch(
          `https://lrclib.net/api/search?q=${encodeURIComponent(searchQ)}`,
          {
            signal: controller.signal,
            headers: { "User-Agent": "ERP-Music-Player/1.0" },
          },
        );
        clearTimeout(timer);
        if (searchResp.ok) {
          const arr = await searchResp.json();
          if (Array.isArray(arr) && arr.length > 0) {
            match = arr.find((x) => x.syncedLyrics) || arr[0];
          }
        }
      } catch {}
    }

    const synced = parseSyncedLrc(match?.syncedLyrics);
    const plain = match?.plainLyrics ? String(match.plainLyrics) : null;

    res.json({ success: true, synced, plain });
  } catch (err: any) {
    res.json({ success: true, synced: [], plain: null });
  }
});
