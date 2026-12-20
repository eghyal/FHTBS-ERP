export type TeamTab = "MESSAGES" | "STUDIO" | "SCHEDULE" | "RECORDINGS" | "TASKS";

export type PresenceStatus = "ONLINE" | "IN_MEETING" | "BUSY" | "AWAY";

export type MeetilyTemplateType =
  | "EXECUTIVE_STANDARD"
  | "DAILY_STANDUP"
  | "PROJECT_ENGINEERING"
  | "PROCUREMENT_QC"
  | "SALES_FINANCE";

export interface TeamUserDirectory {
  username: string;
  name?: string;
  role?: string;
  level?: string;
  avatar_url?: string | null;
}

export interface MeetingParticipant {
  id: string;
  meeting_id: string;
  username: string;
  display_name?: string;
  full_name?: string;
  department?: string;
  user_dept?: string;
  user_level?: string;
  avatar_url?: string | null;
  role: "HOST" | "CO_HOST" | "PARTICIPANT";
  rsvp_status: "INVITED" | "ACCEPTED" | "TENTATIVE" | "DECLINED";
  rsvp_note?: string | null;
  joined_at?: string | null;
  left_at?: string | null;
}

export interface MeetingEntityLink {
  id?: string;
  entity_type: string;
  entity_id: string;
  entity_label: string;
  entity_status?: string;
}

export interface MeetingRecording {
  id: string;
  meeting_id: string;
  file_name: string;
  original_name?: string;
  mime_type: string;
  duration_seconds: number;
  file_size_bytes: number;
  recorded_by: string;
  processing_status: "UPLOADED" | "TRANSCRIBING" | "SUMMARIZING" | "READY" | "FAILED";
  processing_engine?: string;
  processing_error?: string | null;
  created_at: string;
}

export interface TranscriptSegment {
  id: string;
  startSec: number;
  endSec: number;
  speakerUsername: string;
  speakerName: string;
  department: string;
  text: string;
  rawText?: string;
  language?: "id" | "en";
  source: "LIVE_CAPTION" | "LOCAL_WHISPER" | "MANUAL";
}

export interface DraftActionTask {
  draftId: string;
  title: string;
  description: string;
  assigneeUsername: string;
  department: string;
  priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  dueDate: string;
  linkedEntityType?: string;
  linkedEntityId?: string;
  linkedEntityLabel?: string;
  sourceTimestampSec?: number;
  confidence?: "HIGH" | "MEDIUM";
}

export interface MeetingSummary {
  id: string;
  meeting_id: string;
  recording_id?: string | null;
  template_type: MeetilyTemplateType;
  engine_used: string;
  summary_markdown: string;
  decisions: string[];
  risks: string[];
  draft_tasks: DraftActionTask[];
  is_published: number | boolean;
  published_by?: string | null;
  published_at?: string | null;
  created_at: string;
}

export type CallMode = "ROOM_MEETING" | "DIRECT_VIDEO" | "DIRECT_CALL";
export type DirectCallMode = "DIRECT_CALL" | "DIRECT_VIDEO";
export type DirectCallOutcome = "RINGING" | "CONNECTED" | "COMPLETED" | "MISSED" | "DECLINED" | "CANCELLED";

export interface DirectCallPeerProfile {
  username: string;
  name: string;
  department: string;
  avatarUrl?: string | null;
}

export interface IncomingDirectCall {
  callId: string;
  meetingId: string;
  roomCode: string;
  threadId: string;
  mode: DirectCallMode;
  caller: DirectCallPeerProfile;
  callee: DirectCallPeerProfile;
  startedAt: string;
  expiresAtMs: number;
}

export interface OutgoingDirectCall {
  callId: string;
  meetingId: string;
  roomCode: string;
  threadId: string;
  mode: DirectCallMode;
  caller: DirectCallPeerProfile;
  callee: DirectCallPeerProfile;
  startedAt: string;
  expiresAtMs: number;
}

export interface DirectCallEndedEvent {
  callId: string;
  meetingId: string;
  roomCode: string;
  threadId: string;
  mode: DirectCallMode;
  outcome: DirectCallOutcome;
  durationSeconds?: number;
  actorUsername?: string;
  actorName?: string;
  reason?: string;
}

export interface TeamMeeting {
  id: string;
  room_code: string;
  title: string;
  subtitle?: string | null;
  description?: string;
  banner_url?: string | null;
  host_username: string;
  department: string;
  thread_id?: string | null;
  call_mode?: CallMode;
  target_username?: string | null;
  call_outcome?: DirectCallOutcome | null;
  duration_seconds?: number;
  start_time: string;
  end_time: string;
  timezone: string;
  status: "SCHEDULED" | "LIVE" | "ENDED" | "CANCELLED";
  meeting_type: string;
  summary_template: MeetilyTemplateType;
  recurrence?: { frequency: string; count?: number } | null;
  series_id?: string | null;
  lobby_enabled: boolean;
  is_locked: boolean;
  agenda: Array<{ title: string; completed?: boolean }>;
  participants: MeetingParticipant[];
  entity_links: MeetingEntityLink[];
  recordings: MeetingRecording[];
  has_summary?: boolean;
  summary_published?: boolean;
  task_counts?: { total: number; completed: number; overdue: number };
  transcript_preview?: string;
  latest_summary?: MeetingSummary | null;
  created_at: string;
}

export interface RoomCheckPreview {
  id: string;
  room_code: string;
  title: string;
  subtitle?: string | null;
  description?: string | null;
  banner_url?: string | null;
  start_time: string;
  end_time: string;
  timezone: string;
  status: "SCHEDULED" | "LIVE" | "ENDED" | "CANCELLED";
  host_username: string;
  host_name: string;
  host_avatar_url?: string | null;
  lobby_enabled: boolean;
  is_locked: boolean;
  participant_count: number;
  co_hosts: Array<{ username: string; display_name: string }>;
  verified_role: "HOST" | "CO_HOST" | "PARTICIPANT";
  is_invited: boolean;
  can_join: boolean;
  cannot_join_reason?: string | null;
}

export interface TeamActionTask {
  id: string;
  meeting_id: string;
  meeting_title?: string;
  meeting_room_code?: string;
  summary_id?: string | null;
  title: string;
  description?: string;
  assignee_username: string;
  assignee_name?: string;
  assignee_avatar_url?: string | null;
  department: string;
  created_by: string;
  priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  due_date: string;
  status: "OPEN" | "IN_PROGRESS" | "IN_REVIEW" | "COMPLETED" | "BLOCKED";
  progress: number;
  linked_entity_type?: string | null;
  linked_entity_id?: string | null;
  linked_entity_label?: string | null;
  source_timestamp_sec?: number | null;
  completion_notes?: string | null;
  completed_at?: string | null;
  blocker_note?: string | null;
  extension_requested_due?: string | null;
  extension_reason?: string | null;
  extension_status: "NONE" | "PENDING" | "APPROVED" | "REJECTED";
  extension_reviewed_by?: string | null;
  is_overdue?: boolean;
  is_due_soon?: boolean;
  hours_remaining?: number;
  created_at: string;
}

export interface WorkingDayRule {
  enabled: boolean;
  start: string;
  end: string;
}

export interface UserAvailabilityConfig {
  username: string;
  timezone: string;
  workingHours: Record<string, WorkingDayRule>;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  maxDailyMeetings: number;
  focusBlocks: Array<{ dayOfWeek: number; start: string; end: string; label?: string }>;
}

export interface AvailableSlotOption {
  startTime: string;
  endTime: string;
  status: "AVAILABLE" | "TIGHT_BUFFER" | "CONFLICT";
  conflicts: Array<{
    username: string;
    reason: string;
    detail: string;
    severity: "HARD" | "SOFT";
  }>;
}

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
}

export interface LiveRoomState {
  meetingId: string;
  roomCode: string;
  hostUsername: string;
  lobbyEnabled: boolean;
  isLocked: boolean;
  spotlightUsername: string | null;
  recording: { active: boolean; startedBy?: string; startedAt?: string };
  startedAtMs: number;
  peers: LivePeerState[];
  waitingRoom: WaitingPeerState[];
}

export interface TeamNotificationEvent {
  type: string;
  title: string;
  message: string;
  meetingId?: string;
  roomCode?: string;
  taskId?: string;
  timestamp: string;
}

export type MeetingWindowMode = "FLOATING" | "MINIMIZED" | "FULLSCREEN";

export type ConnectionQualityLevel = "GOOD" | "FAIR" | "POOR" | "UNKNOWN";

export interface PeerQualityStats {
  level: ConnectionQualityLevel;
  rttMs: number | null;
  packetLossPct: number | null;
  fps?: number | null;
}

export function formatClockDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatShortDateTime(iso: string): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
