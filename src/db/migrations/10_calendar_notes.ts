/**
 * Personal Daily Notes Calendar Schema Migration
 * Stores private per-user timestamped notes and checkable daily items keyed by YYYY-MM-DD.
 */

export function runCalendarNotesMigrations(db: any) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_calendar_notes (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      note_date TEXT NOT NULL,
      entry_time TEXT,
      content TEXT NOT NULL,
      is_checkable INTEGER NOT NULL DEFAULT 1,
      is_completed INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_user_calendar_notes_user_date
      ON user_calendar_notes(username, note_date, entry_time, created_at);
  `);
}
