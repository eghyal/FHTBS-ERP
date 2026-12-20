export type MusicPrivacyMode = "PUBLIC" | "PUBLIC_PASSWORD" | "PRIVATE";
export type MusicTrackSource = "YOUTUBE" | "DIRECT_AUDIO";

export interface MusicTrack {
  id?: string;
  trackSource: MusicTrackSource;
  externalId: string;
  title: string;
  artist: string;
  album?: string | null;
  genre?: string | null;
  artworkUrl?: string | null;
  streamUrl?: string | null;
  durationSec: number;
  addedBy?: string;
  sortOrder?: number;
}

export interface MusicListener {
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
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  playbackPositionSec: number;
  playbackUpdatedAtMs: number;
  queue: MusicTrack[];
  listeners: MusicListener[];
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
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  listenerCount: number;
  queueCount: number;
}

export interface LyricLine {
  timeSec: number;
  text: string;
}

export interface MusicLyricsData {
  synced: LyricLine[];
  plain: string | null;
}

export interface MusicPlaylist {
  id: string;
  ownerUsername: string;
  name: string;
  description?: string | null;
  coverArtworkUrl?: string | null;
  trackCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MusicPlaylistDetail extends MusicPlaylist {
  tracks: MusicTrack[];
}

export interface MusicLikedTrack extends MusicTrack {
  likedAt?: string;
}

export function formatTrackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function getPrivacyShortLabel(mode: MusicPrivacyMode): string {
  if (mode === "PUBLIC") return "Public";
  if (mode === "PUBLIC_PASSWORD") return "Protected";
  return "Private";
}

const PUBLIC_MUSIC_EXCLUDED_ROUTES = [
  "/",
  "/careers",
  "/shop",
  "/login",
  "/hr-login",
  "/register",
  "/about",
  "/contact",
  "/portfolio",
  "/track",
  "/privacy",
  "/terms",
] as const;

export function isPublicMusicExcludedPath(pathname: string): boolean {
  const normalized = (pathname || "/").replace(/\/+$/, "") || "/";
  return PUBLIC_MUSIC_EXCLUDED_ROUTES.some((route) =>
    route === "/" ? normalized === "/" : normalized === route || normalized.startsWith(`${route}/`),
  );
}

export function isErpOrHrisMusicScope(
  pathname: string,
  username?: string | null,
  isAuthChecking?: boolean,
): boolean {
  return Boolean(username && !isAuthChecking && !isPublicMusicExcludedPath(pathname));
}
