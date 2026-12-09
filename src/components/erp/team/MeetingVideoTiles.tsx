import React, { memo, useEffect, useRef } from "react";
import {
  Activity,
  Hand,
  MicOff,
  MonitorUp,
  VideoOff,
  Volume2,
} from "lucide-react";
import { cn } from "@/utils/format";
import { UserAvatar } from "@/components/shared/UserAvatar";
import {
  COCO_UPPER_BODY_CONNECTIONS,
  type PoseKeypoint2D,
  type PostureStatusCode,
} from "./virtualBackgroundEngine";
import {
  type CallMode,
  type ConnectionQualityLevel,
  type DirectCallPeerProfile,
  type LivePeerState,
  type PeerQualityStats,
  type RoomCheckPreview,
  type TeamMeeting,
} from "./teamTypes";

export interface ActiveMeetingSession {
  meeting: TeamMeeting;
  preview: RoomCheckPreview;
  callMode?: CallMode;
  autoJoin?: boolean;
  peerProfile?: DirectCallPeerProfile;
}

export interface InCallChatMsg {
  id: string;
  senderUsername: string;
  senderName: string;
  senderAvatarUrl?: string | null;
  department: string;
  content: string;
  createdAt: string;
}

export type StudioDrawerTab = "CHAT" | "TRANSCRIPT" | "PEOPLE" | "DOCS" | "AGENDA" | null;

export const EXEC_ROLES = new Set(["FC", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE", "DIRECTOR", "BOD"]);

export const SignalBars = memo<{
  level: ConnectionQualityLevel;
  rttMs?: number | null;
  packetLossPct?: number | null;
  fps?: number | null;
  compact?: boolean;
  dark?: boolean;
}>(({ level, rttMs, packetLossPct, fps, compact, dark }) => {
  const activeBars = level === "GOOD" ? 3 : level === "FAIR" ? 2 : level === "POOR" ? 1 : 0;
  const barColor =
    level === "GOOD"
      ? "bg-emerald-500"
      : level === "FAIR"
        ? "bg-amber-500"
        : level === "POOR"
          ? "bg-rose-500"
          : dark
            ? "bg-stone-600"
            : "bg-stone-300";
  const inactiveColor = dark ? "bg-stone-700" : "bg-stone-200";
  const label =
    level === "GOOD" ? "Good" : level === "FAIR" ? "Fair" : level === "POOR" ? "Poor" : "Ready";
  const hasRtt = rttMs !== null && rttMs !== undefined;
  const hasFps = typeof fps === "number" && fps > 0;
  const tooltipParts = [`Signal: ${label}`];
  if (hasRtt) tooltipParts.push(`${Math.round(rttMs!)} ms`);
  if (hasFps) tooltipParts.push(`${Math.round(fps!)} fps`);
  if (packetLossPct !== null && packetLossPct !== undefined) {
    tooltipParts.push(`${packetLossPct.toFixed(1)}% loss`);
  }

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 select-none",
        dark ? "text-stone-300" : "text-stone-600",
      )}
      title={tooltipParts.join(" · ")}
    >
      <span className="inline-flex items-end gap-[2px] h-3" aria-hidden="true">
        {[1, 2, 3].map((idx) => (
          <span
            key={idx}
            className={cn(
              "w-[3px] rounded-xs",
              idx === 1 ? "h-1.5" : idx === 2 ? "h-2.5" : "h-3",
              idx <= activeBars ? barColor : inactiveColor,
            )}
          />
        ))}
      </span>
      {!compact && (
        <span className="text-[11px] font-mono tabular-nums">
          {hasRtt ? `${Math.round(rttMs!)}ms` : label}
          {hasFps ? ` · ${Math.round(fps!)}fps` : ""}
        </span>
      )}
    </span>
  );
});

/** Crisp lightweight SVG overlay displaying MMPose COCO-17 upper-body alignment guide */
export const PostureSkeletonOverlay = memo<{
  keypoints?: PoseKeypoint2D[];
  status?: PostureStatusCode;
}>(({ keypoints, status }) => {
  if (!keypoints || keypoints.length < 7) return null;
  const isOk = status === "BALANCED";
  const strokeColor = isOk ? "rgba(52, 211, 153, 0.85)" : "rgba(251, 191, 36, 0.9)";
  const dotColor = isOk ? "#34d399" : "#fbbf24";

  return (
    <svg
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full pointer-events-none scale-x-[-1]"
      aria-hidden="true"
    >
      {COCO_UPPER_BODY_CONNECTIONS.map(([aIdx, bIdx]) => {
        const a = keypoints[aIdx];
        const b = keypoints[bIdx];
        if (!a || !b || a.score < 0.28 || b.score < 0.28) return null;
        return (
          <line
            key={`${aIdx}-${bIdx}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={strokeColor}
            strokeWidth={0.006}
            strokeLinecap="round"
          />
        );
      })}
      {keypoints.slice(0, 13).map((kp, idx) =>
        kp && kp.score >= 0.3 ? (
          <circle
            key={idx}
            cx={kp.x}
            cy={kp.y}
            r={idx === 5 || idx === 6 ? 0.011 : 0.008}
            fill={dotColor}
          />
        ) : null,
      )}
    </svg>
  );
});

export const RemoteAudioPlayer = memo<{ stream: MediaStream | null; muted?: boolean }>(({
  stream,
  muted = false,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (stream) {
      el.srcObject = stream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [stream]);
  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);
  return <audio ref={audioRef} autoPlay playsInline className="hidden" />;
});

export const VideoTile = memo<{
  stream: MediaStream | null;
  muted?: boolean;
  displayName: string;
  username?: string;
  avatarUrl?: string | null;
  department: string;
  role: string;
  audioEnabled: boolean;
  videoEnabled: boolean;
  handRaised: boolean;
  isSpeaking: boolean;
  isSpotlight: boolean;
  isLocal?: boolean;
  quality?: PeerQualityStats;
  postureKeypoints?: PoseKeypoint2D[];
  postureStatus?: PostureStatusCode;
  showPostureSkeleton?: boolean;
  onClick?: () => void;
}>(({
  stream,
  muted,
  displayName,
  username,
  avatarUrl,
  department,
  role,
  audioEnabled,
  videoEnabled,
  handRaised,
  isSpeaking,
  isSpotlight,
  isLocal,
  quality,
  postureKeypoints,
  postureStatus,
  showPostureSkeleton,
  onClick,
}) => {
  const videoElRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoElRef.current;
    if (!el) return;
    if (stream) {
      el.srcObject = stream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [stream]);

  const hasLiveVideo =
    videoEnabled &&
    stream &&
    stream.getVideoTracks().some((t) => t.readyState === "live" && t.enabled);

  return (
    <div
      onClick={onClick}
      className={cn(
        "meeting-video-tile relative rounded-xl overflow-hidden border transition-colors cursor-pointer flex items-center justify-center min-h-[160px] h-full",
        isSpeaking
          ? "border-emerald-500 ring-1 ring-emerald-500/40"
          : isSpotlight
            ? "border-stone-400"
            : "border-stone-800 hover:border-stone-600",
      )}
    >
      <video
        ref={videoElRef}
        autoPlay
        playsInline
        muted={muted}
        className={cn(
          "w-full h-full object-cover",
          !hasLiveVideo && "hidden",
          isLocal && "scale-x-[-1]",
        )}
      />

      {hasLiveVideo && showPostureSkeleton && (
        <PostureSkeletonOverlay keypoints={postureKeypoints} status={postureStatus} />
      )}

      {!hasLiveVideo && (
        <div className="flex flex-col items-center justify-center p-4 pb-10 select-none">
          <UserAvatar
            src={avatarUrl}
            name={displayName}
            username={username}
            size="xl"
            rounded="2xl"
            className="w-14 h-14 shadow-sm"
            fallbackClassName="meeting-video-avatar-box border-0 text-base tracking-wide"
          />
          <span className="meeting-video-avatar-name mt-2.5 text-[13px] font-semibold leading-tight text-center">
            {displayName}
          </span>
          {department && (
            <span className="meeting-video-avatar-dept text-[11px] font-medium mt-0.5 uppercase tracking-wide">
              {department}
            </span>
          )}
        </div>
      )}

      {hasLiveVideo && (
        <div
          className="meeting-video-scrim absolute inset-x-0 bottom-0 h-16 pointer-events-none"
          aria-hidden="true"
        />
      )}

      <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between pointer-events-none">
        <div className="flex items-center gap-1.5">
          {handRaised && (
            <span className="meeting-raised-badge inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold">
              <Hand className="w-3 h-3" />
              Raised
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {quality && !isLocal && (
            <span className="meeting-name-tag px-1.5 py-1 rounded-md">
              <SignalBars
                level={quality.level}
                rttMs={quality.rttMs}
                packetLossPct={quality.packetLossPct}
                compact
                dark
              />
            </span>
          )}
          {!audioEnabled && (
            <span
              className="p-1.5 rounded-lg bg-rose-600 text-white shadow-md border border-rose-400/40"
              title="Microphone muted"
            >
              <MicOff className="w-3 h-3" />
            </span>
          )}
        </div>
      </div>

      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between pointer-events-none">
        <div
          className={cn(
            "meeting-name-tag px-2.5 py-1 rounded-lg text-xs font-semibold tracking-tight max-w-[92%] inline-flex items-center gap-1.5",
            isSpeaking && "meeting-name-tag-speaking",
          )}
        >
          {!audioEnabled ? (
            <MicOff className="w-3 h-3 text-rose-400 shrink-0" />
          ) : isSpeaking ? (
            <Volume2 className="w-3 h-3 text-emerald-400 shrink-0" />
          ) : null}
          <span className="meeting-name-tag-name truncate">{displayName}</span>
          {isLocal && (
            <span className="meeting-name-tag-role text-[11px] font-medium shrink-0">(You)</span>
          )}
          {role === "HOST" && (
            <>
              <span className="meeting-name-tag-sep shrink-0" aria-hidden="true">·</span>
              <span className="meeting-name-tag-host text-[11px] font-semibold shrink-0">Host</span>
            </>
          )}
          {role === "CO_HOST" && (
            <>
              <span className="meeting-name-tag-sep shrink-0" aria-hidden="true">·</span>
              <span className="meeting-name-tag-host text-[11px] font-semibold shrink-0">
                Co-Host
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
});
