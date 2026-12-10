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
  ensureRestHostForSystemRoom,
  executeMusicAutoplayToggle,
  executeMusicPlaybackUpdate,
  executeMusicQueueMutation,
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

    ensureRestHostForSystemRoom(room, actor.username);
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

    ensureRestHostForSystemRoom(room, actor.username);
    const roomState = buildHydratedRoomState(room.id);
    broadcastMusicRoomsChanged();
    res.json({ success: true, roomState });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to join music room" });
  }
});

// 4b. REST Playback control fallback (works seamlessly even when Socket.IO is connecting/disconnected)
musicRouter.post("/api/music/rooms/:id/playback", async (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const result = await executeMusicPlaybackUpdate({
      roomId: req.params.id,
      username: actor.username,
      action: req.body?.action,
      positionSec: req.body?.positionSec,
      trackId: req.body?.trackId,
      finishedTrackId: req.body?.finishedTrackId,
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({
        success: false,
        error: result.error || "Playback update failed",
        roomState: result.roomState || null,
      });
    }
    res.json({ success: true, roomState: result.roomState });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to update playback" });
  }
});

// 4c. REST Queue mutation fallback
musicRouter.post("/api/music/rooms/:id/queue", async (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const result = await executeMusicQueueMutation({
      roomId: req.params.id,
      username: actor.username,
      op: req.body?.op,
      track: req.body?.track,
      tracks: req.body?.tracks,
      trackId: req.body?.trackId,
      playImmediately: req.body?.playImmediately,
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({
        success: false,
        error: result.error || "Queue mutation failed",
        roomState: result.roomState || null,
      });
    }
    res.json({ success: true, roomState: result.roomState });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to update queue" });
  }
});

// 4d. REST Autoplay toggle fallback
musicRouter.post("/api/music/rooms/:id/autoplay", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const result = executeMusicAutoplayToggle({
      roomId: req.params.id,
      username: actor.username,
      enabled: req.body?.enabled,
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({
        success: false,
        error: result.error || "Failed to toggle autoplay",
        roomState: result.roomState || null,
      });
    }
    res.json({ success: true, roomState: result.roomState });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to update autoplay" });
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

// 8. User Custom Playlists
musicRouter.get("/api/music/playlists", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const rows = db
      .prepare(
        `SELECT p.*,
           (SELECT COUNT(*) FROM music_playlist_tracks pt WHERE pt.playlist_id = p.id) AS track_count,
           (SELECT pt2.artwork_url FROM music_playlist_tracks pt2 WHERE pt2.playlist_id = p.id ORDER BY pt2.sort_order ASC, pt2.created_at ASC LIMIT 1) AS first_artwork
         FROM music_playlists p
         WHERE TRIM(p.owner_username) = TRIM(?) COLLATE NOCASE
         ORDER BY p.updated_at DESC, p.created_at DESC`,
      )
      .all(actor.username) as any[];

    const playlists = rows.map((r) => ({
      id: String(r.id),
      ownerUsername: String(r.owner_username),
      name: String(r.name),
      description: r.description || null,
      coverArtworkUrl: r.cover_artwork_url || r.first_artwork || null,
      trackCount: Number(r.track_count || 0),
      createdAt: String(r.created_at || ""),
      updatedAt: String(r.updated_at || ""),
    }));

    res.json({ success: true, playlists });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load playlists" });
  }
});

musicRouter.post("/api/music/playlists", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const name = String(req.body?.name || "").trim();
    if (!name || name.length < 1) {
      return res.status(400).json({ error: "Playlist name cannot be empty" });
    }
    const description = req.body?.description ? String(req.body.description).trim().slice(0, 300) : null;
    const playlistId = `PLIST-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;

    db.prepare(
      `INSERT INTO music_playlists (id, owner_username, name, description)
       VALUES (?, ?, ?, ?)`,
    ).run(playlistId, actor.username, name.slice(0, 100), description);

    res.status(201).json({
      success: true,
      playlist: {
        id: playlistId,
        ownerUsername: actor.username,
        name,
        description,
        coverArtworkUrl: null,
        trackCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to create playlist" });
  }
});

musicRouter.get("/api/music/playlists/:id", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const playlist = db
      .prepare(
        `SELECT * FROM music_playlists
         WHERE id = ? AND TRIM(owner_username) = TRIM(?) COLLATE NOCASE`,
      )
      .get(req.params.id, actor.username) as any;

    if (!playlist) return res.status(404).json({ error: "Playlist not found" });

    const trackRows = db
      .prepare(
        `SELECT * FROM music_playlist_tracks
         WHERE playlist_id = ?
         ORDER BY sort_order ASC, created_at ASC`,
      )
      .all(req.params.id) as any[];

    const tracks = trackRows.map((t) => ({
      id: String(t.id),
      trackSource: t.track_source === "DIRECT_AUDIO" ? "DIRECT_AUDIO" : "YOUTUBE",
      externalId: String(t.external_id),
      title: String(t.title),
      artist: String(t.artist),
      album: t.album || null,
      genre: t.genre || null,
      artworkUrl: t.artwork_url || null,
      streamUrl: t.stream_url || null,
      durationSec: Number(t.duration_sec || 0),
      sortOrder: Number(t.sort_order || 0),
    }));

    res.json({
      success: true,
      playlist: {
        id: String(playlist.id),
        ownerUsername: String(playlist.owner_username),
        name: String(playlist.name),
        description: playlist.description || null,
        coverArtworkUrl: playlist.cover_artwork_url || tracks[0]?.artworkUrl || null,
        trackCount: tracks.length,
        tracks,
        createdAt: String(playlist.created_at || ""),
        updatedAt: String(playlist.updated_at || ""),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load playlist detail" });
  }
});

musicRouter.put("/api/music/playlists/:id", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "Playlist name cannot be empty" });
    const description = req.body?.description !== undefined ? String(req.body.description).trim().slice(0, 300) : null;

    const result = db
      .prepare(
        `UPDATE music_playlists
         SET name = ?, description = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND TRIM(owner_username) = TRIM(?) COLLATE NOCASE`,
      )
      .run(name.slice(0, 100), description, req.params.id, actor.username);

    if (result.changes === 0) {
      return res.status(404).json({ error: "Playlist not found or unauthorized" });
    }

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to update playlist" });
  }
});

musicRouter.delete("/api/music/playlists/:id", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    db.prepare("DELETE FROM music_playlist_tracks WHERE playlist_id = ?").run(req.params.id);
    const result = db
      .prepare(
        `DELETE FROM music_playlists
         WHERE id = ? AND TRIM(owner_username) = TRIM(?) COLLATE NOCASE`,
      )
      .run(req.params.id, actor.username);

    if (result.changes === 0) {
      return res.status(404).json({ error: "Playlist not found or unauthorized" });
    }

    res.json({ success: true, deletedPlaylistId: req.params.id });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to delete playlist" });
  }
});

// Add track to playlist
musicRouter.post("/api/music/playlists/:id/tracks", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const playlist = db
      .prepare(
        `SELECT id FROM music_playlists
         WHERE id = ? AND TRIM(owner_username) = TRIM(?) COLLATE NOCASE`,
      )
      .get(req.params.id, actor.username) as { id: string } | undefined;

    if (!playlist) return res.status(404).json({ error: "Playlist not found" });

    const track = req.body?.track;
    if (!track?.title || !track?.externalId) {
      return res.status(400).json({ error: "Invalid track data" });
    }

    const trackSource = track.trackSource === "DIRECT_AUDIO" ? "DIRECT_AUDIO" : "YOUTUBE";
    const maxOrderRow = db
      .prepare(
        "SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM music_playlist_tracks WHERE playlist_id = ?",
      )
      .get(playlist.id) as { max_order: number };
    const sortOrder = Number(maxOrderRow?.max_order || 0) + 1;
    const trackId = `PLTRK-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;

    db.prepare(
      `INSERT INTO music_playlist_tracks (
         id, playlist_id, track_source, external_id, title, artist, album, genre, artwork_url, stream_url, duration_sec, sort_order
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      trackId,
      playlist.id,
      trackSource,
      String(track.externalId),
      String(track.title).slice(0, 220),
      String(track.artist || "Unknown Artist").slice(0, 180),
      track.album ? String(track.album).slice(0, 180) : null,
      track.genre ? String(track.genre).slice(0, 80) : null,
      track.artworkUrl ? String(track.artworkUrl).slice(0, 500) : null,
      track.streamUrl ? String(track.streamUrl).slice(0, 1000) : null,
      Number(track.durationSec || 0),
      sortOrder,
    );

    db.prepare("UPDATE music_playlists SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(playlist.id);

    res.status(201).json({
      success: true,
      trackId,
      track: {
        id: trackId,
        trackSource,
        externalId: String(track.externalId),
        title: track.title,
        artist: track.artist || "Unknown Artist",
        album: track.album || null,
        genre: track.genre || null,
        artworkUrl: track.artworkUrl || null,
        streamUrl: track.streamUrl || null,
        durationSec: Number(track.durationSec || 0),
        sortOrder,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to add track to playlist" });
  }
});

// Remove track from playlist
musicRouter.delete("/api/music/playlists/:id/tracks/:trackId", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const playlist = db
      .prepare(
        `SELECT id FROM music_playlists
         WHERE id = ? AND TRIM(owner_username) = TRIM(?) COLLATE NOCASE`,
      )
      .get(req.params.id, actor.username) as { id: string } | undefined;

    if (!playlist) return res.status(404).json({ error: "Playlist not found" });

    db.prepare("DELETE FROM music_playlist_tracks WHERE playlist_id = ? AND id = ?").run(
      playlist.id,
      req.params.trackId,
    );
    db.prepare("UPDATE music_playlists SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(playlist.id);

    res.json({ success: true, removedTrackId: req.params.trackId });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to remove track from playlist" });
  }
});

// 9. User Liked Songs (Favorites)
musicRouter.get("/api/music/likes", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const rows = db
      .prepare(
        `SELECT * FROM music_liked_tracks
         WHERE TRIM(username) = TRIM(?) COLLATE NOCASE
         ORDER BY liked_at DESC`,
      )
      .all(actor.username) as any[];

    const tracks = rows.map((r) => ({
      id: `LIKED-${r.external_id}`,
      trackSource: r.track_source === "DIRECT_AUDIO" ? "DIRECT_AUDIO" : "YOUTUBE",
      externalId: String(r.external_id),
      title: String(r.title),
      artist: String(r.artist),
      album: r.album || null,
      genre: r.genre || null,
      artworkUrl: r.artwork_url || null,
      streamUrl: r.stream_url || null,
      durationSec: Number(r.duration_sec || 0),
      likedAt: String(r.liked_at || ""),
    }));

    res.json({ success: true, tracks });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load liked tracks" });
  }
});

musicRouter.post("/api/music/likes/toggle", (req, res) => {
  try {
    const actor = getAuthActor(req);
    if (!actor) return res.status(401).json({ error: "Unauthorized" });

    const track = req.body?.track;
    if (!track?.title || !track?.externalId) {
      return res.status(400).json({ error: "Invalid track data" });
    }

    const externalId = String(track.externalId);
    const existing = db
      .prepare(
        `SELECT external_id FROM music_liked_tracks
         WHERE TRIM(username) = TRIM(?) COLLATE NOCASE AND external_id = ?`,
      )
      .get(actor.username, externalId) as any;

    if (existing) {
      db.prepare(
        `DELETE FROM music_liked_tracks
         WHERE TRIM(username) = TRIM(?) COLLATE NOCASE AND external_id = ?`,
      ).run(actor.username, externalId);
      return res.json({ success: true, liked: false, externalId });
    } else {
      const trackSource = track.trackSource === "DIRECT_AUDIO" ? "DIRECT_AUDIO" : "YOUTUBE";
      db.prepare(
        `INSERT INTO music_liked_tracks (
           username, track_source, external_id, title, artist, album, genre, artwork_url, stream_url, duration_sec
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        actor.username,
        trackSource,
        externalId,
        String(track.title).slice(0, 220),
        String(track.artist || "Unknown Artist").slice(0, 180),
        track.album ? String(track.album).slice(0, 180) : null,
        track.genre ? String(track.genre).slice(0, 80) : null,
        track.artworkUrl ? String(track.artworkUrl).slice(0, 500) : null,
        track.streamUrl ? String(track.streamUrl).slice(0, 1000) : null,
        Number(track.durationSec || 0),
      );
      return res.json({ success: true, liked: true, externalId });
    }
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to toggle like on track" });
  }
});

