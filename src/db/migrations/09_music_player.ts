/**
 * Collaborative ERP Music Player Schema Migration
 * Supports PUBLIC, PUBLIC_PASSWORD (bcrypt-protected), and PRIVATE focus rooms,
 * shared collaborative queues, real-time synced playback state, and membership persistence.
 */

export function runMusicPlayerMigrations(db: any) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS music_rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      privacy_mode TEXT CHECK(privacy_mode IN ('PUBLIC', 'PUBLIC_PASSWORD', 'PRIVATE')) NOT NULL DEFAULT 'PUBLIC',
      password_hash TEXT,
      owner_username TEXT NOT NULL,
      current_track_json TEXT,
      is_playing INTEGER NOT NULL DEFAULT 0,
      playback_position_sec REAL NOT NULL DEFAULT 0,
      playback_updated_at INTEGER NOT NULL DEFAULT 0,
      autoplay_enabled INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS music_room_tracks (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      track_source TEXT CHECK(track_source IN ('YOUTUBE', 'DIRECT_AUDIO')) NOT NULL,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT,
      genre TEXT,
      artwork_url TEXT,
      stream_url TEXT,
      duration_sec REAL NOT NULL DEFAULT 0,
      added_by TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES music_rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS music_room_members (
      room_id TEXT NOT NULL,
      username TEXT NOT NULL,
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (room_id, username),
      FOREIGN KEY (room_id) REFERENCES music_rooms(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_music_rooms_privacy ON music_rooms(privacy_mode, owner_username);
    CREATE INDEX IF NOT EXISTS idx_music_tracks_room_sort ON music_room_tracks(room_id, sort_order, created_at);
    CREATE INDEX IF NOT EXISTS idx_music_members_user ON music_room_members(username);

    CREATE TABLE IF NOT EXISTS music_playlists (
      id TEXT PRIMARY KEY,
      owner_username TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      cover_artwork_url TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS music_playlist_tracks (
      id TEXT PRIMARY KEY,
      playlist_id TEXT NOT NULL,
      track_source TEXT CHECK(track_source IN ('YOUTUBE', 'DIRECT_AUDIO')) NOT NULL,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT,
      genre TEXT,
      artwork_url TEXT,
      stream_url TEXT,
      duration_sec REAL NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (playlist_id) REFERENCES music_playlists(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS music_liked_tracks (
      username TEXT NOT NULL,
      track_source TEXT CHECK(track_source IN ('YOUTUBE', 'DIRECT_AUDIO')) NOT NULL,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT,
      genre TEXT,
      artwork_url TEXT,
      stream_url TEXT,
      duration_sec REAL NOT NULL DEFAULT 0,
      liked_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (username, external_id)
    );

    CREATE INDEX IF NOT EXISTS idx_music_playlists_user ON music_playlists(owner_username, created_at);
    CREATE INDEX IF NOT EXISTS idx_music_playlist_tracks_sort ON music_playlist_tracks(playlist_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_music_liked_tracks_user ON music_liked_tracks(username, liked_at);
  `);

  // Safe idempotent column additions for existing databases
  for (const sql of [
    "ALTER TABLE music_rooms ADD COLUMN autoplay_enabled INTEGER NOT NULL DEFAULT 1;",
    "ALTER TABLE music_room_tracks ADD COLUMN genre TEXT;",
  ]) {
    try {
      db.exec(sql);
    } catch {
      // Ignore if column already exists
    }
  }

  // Seed default shared public lounge room if not yet present
  db.prepare(`
    INSERT OR IGNORE INTO music_rooms (
      id, name, privacy_mode, owner_username, is_playing, playback_position_sec, playback_updated_at, autoplay_enabled
    ) VALUES (?, ?, 'PUBLIC', 'system', 0, 0, ?, 1)
  `).run("MROOM-LOUNGE", "Team Lounge", Date.now());
}
