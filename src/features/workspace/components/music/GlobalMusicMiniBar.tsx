import React, { useState, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import {
  Play,
  Pause,
  SkipForward,
  Volume2,
  VolumeX,
  X,
  Globe,
  Lock,
  Shield,
  Music2,
  Heart,
} from "lucide-react";
import { cn } from "@/utils/format";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useMeetingSession } from "@/shared/contexts/MeetingSessionContext";
import { useMusicPlayer, useMusicProgressControl } from "@/shared/contexts/MusicPlayerContext";
import {
  formatTrackTime,
  getPrivacyShortLabel,
} from "./musicTypes";

const PUBLIC_OR_HIDDEN_PATHS = new Set([
  "/",
  "/login",
  "/register",
  "/shop",
  "/about",
  "/contact",
  "/portfolio",
  "/track",
  "/privacy",
  "/terms",
]);

export const GlobalMusicMiniBar: React.FC = React.memo(() => {
  const { user } = useAuth();
  const { activeSession } = useMeetingSession();
  const { pathname } = useLocation();
  const { subscribeProgress, getProgressSnapshot } = useMusicProgressControl();

  const {
    activeRoom,
    isHost,
    muted,
    volume,
    autoplayBlocked,
    duckedForCall,
    miniBarDismissed,
    togglePlayPause,
    nextTrack,
    toggleMute,
    resumeBlockedAudio,
    stopAndCloseMiniBar,
    toggleLikeTrack,
    likedKeySet,
  } = useMusicPlayer();

  const track = activeRoom?.currentTrack || null;
  const [artworkError, setArtworkError] = useState(false);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    setArtworkError(false);
  }, [track?.artworkUrl]);

  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  const isVisible = Boolean(
    user?.username &&
      !activeSession &&
      !miniBarDismissed &&
      normalizedPath !== "/overview" &&
      !PUBLIC_OR_HIDDEN_PATHS.has(normalizedPath) &&
      !normalizedPath.startsWith("/track") &&
      track,
  );

  useEffect(() => {
    if (!isVisible || !track) return;
    let rafId = 0;
    let active = true;

    const syncDom = () => {
      const snap = getProgressSnapshot();
      const totalDur = snap.detectedDurationSec > 0 ? snap.detectedDurationSec : track.durationSec || 0;
      const ratio =
        totalDur > 0
          ? Math.max(0, Math.min(1, snap.currentPositionSec / totalDur))
          : 0;
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${ratio})`;
      }
      if (timeRef.current) {
        timeRef.current.textContent = `${formatTrackTime(snap.currentPositionSec)}${totalDur > 0 ? ` / ${formatTrackTime(totalDur)}` : ""}`;
      }
    };

    const scheduleLoop = () => {
      if (!active) return;
      syncDom();
      const snap = getProgressSnapshot();
      if (snap.isActivelyTicking && typeof document !== "undefined" && !document.hidden) {
        rafId = window.requestAnimationFrame(scheduleLoop);
      } else {
        rafId = 0;
      }
    };

    const kick = () => {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
      scheduleLoop();
    };

    kick();
    const unsub = subscribeProgress(kick);
    const onVisibility = () => {
      if (!document.hidden) kick();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      unsub();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isVisible, track, subscribeProgress, getProgressSnapshot]);

  // Hide on unauthenticated views, public storefront routes, Overview (where Music Hub lives), active meetings, or after explicit Stop & Close
  if (!isVisible || !track) return null;

  return (
    <div
      role="region"
      aria-label="Global music mini-bar"
      className="fixed bottom-4 right-4 z-[65] w-[calc(100vw-2rem)] sm:w-[356px] bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border border-stone-200/90 dark:border-stone-800 rounded-xl shadow-lg overflow-hidden"
    >
      {/* Top 2px hairline progress track */}
      <div className="h-1 w-full bg-stone-200/80 dark:bg-stone-800 overflow-hidden">
        <div
          ref={fillRef}
          className="h-full w-full bg-[#1c1917] dark:bg-[#f5f5f4] origin-left will-change-transform"
          style={{ transform: "scaleX(0)" }}
        />
      </div>

      <div className="px-3 py-2 flex items-center gap-2.5">
        {track.artworkUrl && !artworkError ? (
          <img
            src={track.artworkUrl}
            alt={track.title}
            referrerPolicy="no-referrer"
            onError={() => setArtworkError(true)}
            className="w-9 h-9 rounded-lg object-cover border border-stone-200/80 dark:border-stone-700 shrink-0 bg-stone-100"
          />
        ) : (
          <div className="w-9 h-9 rounded-lg bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700 flex items-center justify-center text-stone-400 shrink-0">
            <Music2 className="w-4 h-4" />
          </div>
        )}

        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
            {track.title}
          </p>
          <p className="text-[10.5px] text-stone-500 dark:text-stone-400 truncate flex items-center gap-1">
            <span className="truncate">{track.artist}</span>
            {activeRoom && (
              <>
                <span className="text-stone-300 dark:text-stone-600">·</span>
                {activeRoom.privacyMode === "PUBLIC" ? (
                  <Globe className="w-2.5 h-2.5 shrink-0" />
                ) : activeRoom.privacyMode === "PUBLIC_PASSWORD" ? (
                  <Lock className="w-2.5 h-2.5 shrink-0" />
                ) : (
                  <Shield className="w-2.5 h-2.5 shrink-0" />
                )}
                <span className="truncate max-w-[76px]">
                  {getPrivacyShortLabel(activeRoom.privacyMode)}
                </span>
              </>
            )}
            <span className="text-stone-300 dark:text-stone-600">·</span>
            <span ref={timeRef} className="font-mono tabular-nums shrink-0">
              0:00{track.durationSec > 0 ? ` / ${formatTrackTime(track.durationSec)}` : ""}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {autoplayBlocked && activeRoom?.isPlaying && (
            <button
              type="button"
              onClick={resumeBlockedAudio}
              className="h-7 px-2 rounded-md border border-stone-200 dark:border-stone-700 bg-stone-100 dark:bg-stone-800 text-[10.5px] font-semibold text-stone-800 dark:text-stone-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              Sync
            </button>
          )}

          <button
            type="button"
            disabled={!isHost}
            onClick={togglePlayPause}
            title={
              !isHost
                ? `Only room host (${activeRoom?.hostUsername || activeRoom?.ownerUsername}) can control playback`
                : activeRoom?.isPlaying
                  ? "Pause music"
                  : "Play music"
            }
            className="w-7 h-7 rounded-lg bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 inline-flex items-center justify-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0"
            aria-label={activeRoom?.isPlaying ? "Pause music" : "Play music"}
          >
            {activeRoom?.isPlaying && !duckedForCall ? (
              <Pause className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            disabled={!isHost}
            onClick={nextTrack}
            title={
              !isHost
                ? `Only room host (${activeRoom?.hostUsername || activeRoom?.ownerUsername}) can skip tracks`
                : "Next track"
            }
            className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:hover:text-stone-100 dark:hover:bg-stone-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
            aria-label="Next track"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => track && toggleLikeTrack(track)}
            className={cn(
              "w-7 h-7 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
              track && likedKeySet.has(`${track.trackSource}:${track.externalId}`)
                ? "text-rose-500 hover:text-rose-600"
                : "text-stone-400 hover:text-stone-900 dark:hover:text-stone-100",
            )}
            title={
              track && likedKeySet.has(`${track.trackSource}:${track.externalId}`)
                ? "Unlike song"
                : "Like song"
            }
            aria-label={
              track && likedKeySet.has(`${track.trackSource}:${track.externalId}`)
                ? "Unlike song"
                : "Like song"
            }
          >
            <Heart
              className={cn(
                "w-3.5 h-3.5",
                track &&
                  likedKeySet.has(`${track.trackSource}:${track.externalId}`) &&
                  "fill-current",
              )}
            />
          </button>

          <button
            type="button"
            onClick={toggleMute}
            className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-100 dark:hover:text-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer shrink-0"
            aria-label={muted ? "Unmute" : "Mute"}
          >
            {muted || volume === 0 ? (
              <VolumeX className="w-3.5 h-3.5" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={stopAndCloseMiniBar}
            className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-stone-400 hover:text-red-600 hover:bg-stone-100 dark:hover:text-red-400 dark:hover:bg-stone-800 transition-colors cursor-pointer shrink-0"
            title="Stop music and close mini-bar"
            aria-label="Stop music and close mini-bar"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
});
