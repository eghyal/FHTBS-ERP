/**
 * Team Hub & Online Meetings Database Schema Migration
 * Covers: Jitsi-grade WebRTC Rooms, Cal-style Availability & Recurring Scheduling,
 * Meetily Local Recordings/Transcripts/Summaries, and Cross-Department Deadlined Action Tasks.
 */

export function runTeamMeetingsMigrations(db: any) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS team_meetings (
      id TEXT PRIMARY KEY,
      room_code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT,
      description TEXT,
      banner_url TEXT,
      host_username TEXT NOT NULL,
      department TEXT DEFAULT 'GENERAL',
      thread_id TEXT,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      timezone TEXT DEFAULT 'Asia/Jakarta',
      status TEXT CHECK(status IN ('SCHEDULED', 'LIVE', 'ENDED', 'CANCELLED')) DEFAULT 'SCHEDULED',
      meeting_type TEXT DEFAULT 'STANDARD',
      summary_template TEXT DEFAULT 'EXECUTIVE_STANDARD',
      recurrence_rule TEXT,
      series_id TEXT,
      lobby_enabled INTEGER DEFAULT 0,
      is_locked INTEGER DEFAULT 0,
      agenda_json TEXT DEFAULT '[]',
      started_at DATETIME,
      ended_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS meeting_participants (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      username TEXT NOT NULL,
      display_name TEXT,
      department TEXT,
      role TEXT CHECK(role IN ('HOST', 'CO_HOST', 'PARTICIPANT')) DEFAULT 'PARTICIPANT',
      rsvp_status TEXT CHECK(rsvp_status IN ('INVITED', 'ACCEPTED', 'TENTATIVE', 'DECLINED')) DEFAULT 'INVITED',
      rsvp_note TEXT,
      rsvp_updated_at DATETIME,
      joined_at DATETIME,
      left_at DATETIME,
      reminded_15m INTEGER DEFAULT 0,
      UNIQUE(meeting_id, username),
      FOREIGN KEY (meeting_id) REFERENCES team_meetings(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS meeting_entity_links (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      entity_label TEXT NOT NULL,
      entity_status TEXT,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (meeting_id) REFERENCES team_meetings(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS meeting_recordings (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      original_name TEXT,
      mime_type TEXT DEFAULT 'video/webm',
      duration_seconds REAL DEFAULT 0,
      file_size_bytes INTEGER DEFAULT 0,
      recorded_by TEXT NOT NULL,
      processing_status TEXT CHECK(processing_status IN ('UPLOADED', 'TRANSCRIBING', 'SUMMARIZING', 'READY', 'FAILED')) DEFAULT 'UPLOADED',
      processing_engine TEXT DEFAULT 'MEETILY_LOCAL',
      processing_error TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (meeting_id) REFERENCES team_meetings(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS meeting_speaker_events (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      username TEXT NOT NULL,
      display_name TEXT,
      department TEXT,
      offset_seconds REAL NOT NULL,
      duration_seconds REAL DEFAULT 2,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (meeting_id) REFERENCES team_meetings(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS meeting_transcripts (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      recording_id TEXT,
      source TEXT DEFAULT 'LIVE_AND_WHISPER',
      language TEXT DEFAULT 'en',
      full_text TEXT DEFAULT '',
      segments_json TEXT DEFAULT '[]',
      is_edited INTEGER DEFAULT 0,
      updated_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (meeting_id) REFERENCES team_meetings(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS meeting_summaries (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      recording_id TEXT,
      template_type TEXT DEFAULT 'EXECUTIVE_STANDARD',
      engine_used TEXT DEFAULT 'MEETILY_LOCAL_NLP',
      summary_markdown TEXT NOT NULL,
      decisions_json TEXT DEFAULT '[]',
      risks_json TEXT DEFAULT '[]',
      draft_tasks_json TEXT DEFAULT '[]',
      is_published INTEGER DEFAULT 0,
      published_by TEXT,
      published_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (meeting_id) REFERENCES team_meetings(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS meeting_action_tasks (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      summary_id TEXT,
      title TEXT NOT NULL,
      description TEXT,
      assignee_username TEXT NOT NULL,
      department TEXT NOT NULL,
      created_by TEXT NOT NULL,
      priority TEXT CHECK(priority IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')) DEFAULT 'MEDIUM',
      due_date TEXT NOT NULL,
      status TEXT CHECK(status IN ('OPEN', 'IN_PROGRESS', 'IN_REVIEW', 'COMPLETED', 'BLOCKED')) DEFAULT 'OPEN',
      progress INTEGER DEFAULT 0,
      linked_entity_type TEXT,
      linked_entity_id TEXT,
      linked_entity_label TEXT,
      source_timestamp_sec REAL,
      completion_notes TEXT,
      completed_at DATETIME,
      blocker_note TEXT,
      extension_requested_due TEXT,
      extension_reason TEXT,
      extension_status TEXT CHECK(extension_status IN ('NONE', 'PENDING', 'APPROVED', 'REJECTED')) DEFAULT 'NONE',
      extension_reviewed_by TEXT,
      warned_24h INTEGER DEFAULT 0,
      escalated_overdue INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (meeting_id) REFERENCES team_meetings(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_availability_rules (
      username TEXT PRIMARY KEY,
      timezone TEXT DEFAULT 'Asia/Jakarta',
      working_hours_json TEXT NOT NULL,
      buffer_before_min INTEGER DEFAULT 10,
      buffer_after_min INTEGER DEFAULT 10,
      max_daily_meetings INTEGER DEFAULT 8,
      focus_blocks_json TEXT DEFAULT '[]',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_team_meetings_time ON team_meetings(start_time, end_time, status);
    CREATE INDEX IF NOT EXISTS idx_team_meetings_host ON team_meetings(host_username, status);
    CREATE INDEX IF NOT EXISTS idx_team_meetings_series ON team_meetings(series_id);
    CREATE INDEX IF NOT EXISTS idx_meeting_participants_user ON meeting_participants(username, rsvp_status);
    CREATE INDEX IF NOT EXISTS idx_meeting_participants_meeting ON meeting_participants(meeting_id);
    CREATE INDEX IF NOT EXISTS idx_meeting_entity_links_meeting ON meeting_entity_links(meeting_id);
    CREATE INDEX IF NOT EXISTS idx_meeting_recordings_meeting ON meeting_recordings(meeting_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_meeting_transcripts_meeting ON meeting_transcripts(meeting_id);
    CREATE INDEX IF NOT EXISTS idx_meeting_summaries_meeting ON meeting_summaries(meeting_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_meeting_tasks_assignee ON meeting_action_tasks(assignee_username, status, due_date);
    CREATE INDEX IF NOT EXISTS idx_meeting_tasks_dept ON meeting_action_tasks(department, status, due_date);
    CREATE INDEX IF NOT EXISTS idx_meeting_tasks_meeting ON meeting_action_tasks(meeting_id);

    CREATE TABLE IF NOT EXISTS kbbi_entries (
      lemma TEXT PRIMARY KEY,
      root_word TEXT DEFAULT '',
      pos_tags TEXT DEFAULT '',
      non_standard_forms TEXT DEFAULT '',
      variants TEXT DEFAULT '',
      derived_words TEXT DEFAULT '',
      compounds TEXT DEFAULT '',
      definition_short TEXT DEFAULT '',
      freq_score INTEGER DEFAULT 10
    );

    CREATE TABLE IF NOT EXISTS kbbi_nonstandard_map (
      nonstandard TEXT PRIMARY KEY,
      canonical TEXT NOT NULL,
      source TEXT DEFAULT 'KBBI_V'
    );

    CREATE TABLE IF NOT EXISTS kbbi_sync_meta (
      id TEXT PRIMARY KEY,
      source_repo TEXT NOT NULL,
      entry_count INTEGER DEFAULT 0,
      nonstandard_count INTEGER DEFAULT 0,
      status TEXT DEFAULT 'PENDING',
      last_error TEXT,
      last_synced_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_kbbi_entries_root ON kbbi_entries(root_word);
    CREATE INDEX IF NOT EXISTS idx_kbbi_entries_freq ON kbbi_entries(freq_score DESC);
  `);

  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS kbbi_fts USING fts5(
        lemma,
        root_word,
        non_standard_forms,
        definition_short
      );
    `);
  } catch (err) {
    console.warn("[KBBI Migration] FTS5 initialization skipped:", (err as Error)?.message);
  }

  // Idempotent column upgrades for existing team_meetings tables
  try {
    const cols = db.prepare("PRAGMA table_info(team_meetings)").all() as Array<{ name: string }>;
    const existing = new Set(cols.map((c) => c.name));
    if (!existing.has("subtitle")) {
      db.exec("ALTER TABLE team_meetings ADD COLUMN subtitle TEXT");
    }
    if (!existing.has("banner_url")) {
      db.exec("ALTER TABLE team_meetings ADD COLUMN banner_url TEXT");
    }
    if (!existing.has("call_mode")) {
      db.exec("ALTER TABLE team_meetings ADD COLUMN call_mode TEXT DEFAULT 'ROOM_MEETING'");
    }
    if (!existing.has("target_username")) {
      db.exec("ALTER TABLE team_meetings ADD COLUMN target_username TEXT");
    }
    if (!existing.has("call_outcome")) {
      db.exec("ALTER TABLE team_meetings ADD COLUMN call_outcome TEXT");
    }
    if (!existing.has("duration_seconds")) {
      db.exec("ALTER TABLE team_meetings ADD COLUMN duration_seconds INTEGER DEFAULT 0");
    }
  } catch (err) {
    console.warn("[Team Meetings Migration] Column upgrade notice:", (err as Error)?.message);
  }
}
