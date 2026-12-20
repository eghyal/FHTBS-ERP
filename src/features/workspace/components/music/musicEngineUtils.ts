import type { HydratedMusicRoomState } from "./musicTypes";

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export const MUSIC_LAST_ROOM_STORAGE_KEY = "erp_music_last_room_id";
export const MUSIC_VOLUME_STORAGE_KEY = "erp_music_volume";

let ytApiPromise: Promise<any> | null = null;

export function loadYouTubeIframeApi(): Promise<any> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevCallback === "function") {
        try {
          prevCallback();
        } catch {
          // ignore callback errors from previous handlers
        }
      }
      resolve(window.YT);
    };

    const existingScript = document.querySelector(
      'script[src*="youtube.com/iframe_api"]',
    );
    if (!existingScript) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      document.head.appendChild(script);
    }

    const checkTimer = window.setInterval(() => {
      if (window.YT && window.YT.Player) {
        window.clearInterval(checkTimer);
        resolve(window.YT);
      }
    }, 200);
    window.setTimeout(() => window.clearInterval(checkTimer), 12000);
  });

  return ytApiPromise;
}

export function computeExpectedPlaybackPosition(
  room: HydratedMusicRoomState | null,
): number {
  if (!room || !room.currentTrack) return 0;
  if (!room.isPlaying) return Math.max(0, room.playbackPositionSec || 0);
  const delta = Math.max(0, (Date.now() - room.playbackUpdatedAtMs) / 1000);
  const live = Math.max(0, (room.playbackPositionSec || 0) + delta);
  const maxDur =
    room.currentTrack.durationSec > 0 ? room.currentTrack.durationSec : 0;
  return maxDur > 0 ? Math.min(live, maxDur) : live;
}
