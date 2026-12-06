import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import type { Socket } from "socket.io-client";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  MonitorOff,
  Circle,
  Square,
  Subtitles,
  Hand,
  Users,
  MessageSquare,
  FileText,
  Link2,
  ListChecks,
  PhoneOff,
  Copy,
  Check,
  Shield,
  ShieldCheck,
  ShieldOff,
  Lock,
  Unlock,
  UserCheck,
  UserX,
  UserMinus,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Expand,
  Shrink,
  Plus,
  Send,
  VolumeX,
  Volume2,
  LogOut,
  X,
  Clock,
  AudioWaveform,
  Wifi,
  WifiOff,
  RefreshCw,
  GripHorizontal,
  PictureInPicture2,
  Sparkles,
  Image as ImageIcon,
  Upload,
  Ban,
  Loader2,
  Share2,
  ExternalLink,
  Activity,
  Phone,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { useShare } from "@/contexts/ShareContext";
import { Button } from "@/components/ui/Button";
import { SegmentedTabs } from "@/components/ui/Tabs";
import { cn } from "@/lib/utils";
import { UserAvatar } from "@/components/shared/UserAvatar";
import { resolveMeetingBannerUrl } from "./meetingBanners";
import {
  COCO_UPPER_BODY_CONNECTIONS,
  DEFAULT_POSTURE_METRICS,
  VirtualBackgroundProcessor,
  type PoseKeypoint2D,
  type PostureStatusCode,
  type VideoQualityPreset,
  type VirtualBackgroundMode,
  type VirtualBackgroundStatus,
} from "./virtualBackgroundEngine";
import {
  type TeamMeeting,
  type RoomCheckPreview,
  type LiveRoomState,
  type LivePeerState,
  type TranscriptSegment,
  type MeetingWindowMode,
  type ConnectionQualityLevel,
  type PeerQualityStats,
  type CallMode,
  type DirectCallPeerProfile,
  formatClockDuration,
  formatShortDateTime,
} from "./teamTypes";

export interface ActiveMeetingSession {
  meeting: TeamMeeting;
  preview: RoomCheckPreview;
  callMode?: CallMode;
  autoJoin?: boolean;
  peerProfile?: DirectCallPeerProfile;
}

interface FloatingMeetingWindowProps {
  session: ActiveMeetingSession;
  socket: Socket | null;
  isSocketConnected: boolean;
  signalingPingMs?: number | null;
  iceServers: RTCIceServer[];
  windowMode: MeetingWindowMode;
  onChangeWindowMode: (mode: MeetingWindowMode) => void;
  onCloseSession: () => void;
  onMeetingsUpdated: () => void;
  onOpenMinutesForMeeting: (meetingId: string) => void;
}

interface InCallChatMsg {
  id: string;
  senderUsername: string;
  senderName: string;
  senderAvatarUrl?: string | null;
  department: string;
  content: string;
  createdAt?: string;
}

type StudioDrawerTab = "CHAT" | "TRANSCRIPT" | "PEOPLE" | "DOCS" | "AGENDA" | null;

const EXEC_ROLES = new Set(["FC", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE", "DIRECTOR", "BOD"]);

/** Crisp 3-bar signal quality indicator (no pulsing dots, explicit text/title for a11y) */
const SignalBars: React.FC<{
  level: ConnectionQualityLevel;
  rttMs?: number | null;
  packetLossPct?: number | null;
  fps?: number | null;
  compact?: boolean;
  dark?: boolean;
}> = ({ level, rttMs, packetLossPct, fps, compact, dark }) => {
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
};

/** Crisp lightweight SVG overlay displaying MMPose COCO-17 upper-body alignment guide */
const PostureSkeletonOverlay: React.FC<{
  keypoints?: PoseKeypoint2D[];
  status?: PostureStatusCode;
}> = ({ keypoints, status }) => {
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
};

const RemoteAudioPlayer: React.FC<{ stream: MediaStream | null; muted?: boolean }> = ({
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
};

const VideoTile: React.FC<{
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
}> = ({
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
};

export const FloatingMeetingWindow: React.FC<FloatingMeetingWindowProps> = ({
  session,
  socket,
  isSocketConnected,
  signalingPingMs = null,
  iceServers,
  windowMode,
  onChangeWindowMode,
  onCloseSession,
  onMeetingsUpdated,
  onOpenMinutesForMeeting,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const { openShareModal } = useShare();
  const navigate = useNavigate();

  const callMode: CallMode = session.callMode || session.meeting.call_mode || "ROOM_MEETING";
  const isDirectVoiceCall = callMode === "DIRECT_CALL";
  const isDirectVideoCall = callMode === "DIRECT_VIDEO";
  const isDirectSession = isDirectVoiceCall || isDirectVideoCall;

  const windowRootRef = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState<"LOBBY" | "WAITING" | "CONNECTING" | "IN_CALL">(() =>
    session.autoJoin ? "CONNECTING" : "LOBBY",
  );
  const stageRef = useRef<"LOBBY" | "WAITING" | "CONNECTING" | "IN_CALL">(
    session.autoJoin ? "CONNECTING" : "LOBBY",
  );
  stageRef.current = stage;

  const [activeMeeting, setActiveMeeting] = useState<TeamMeeting>(session.meeting);
  const [roomState, setRoomState] = useState<LiveRoomState | null>(null);

  // Floating window geometry & dragging
  const [isWideFloat, setIsWideFloat] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number }>(() => {
    const w = typeof window !== "undefined" ? window.innerWidth : 1280;
    const h = typeof window !== "undefined" ? window.innerHeight : 800;
    if ((session.callMode || session.meeting.call_mode) === "DIRECT_CALL") {
      return {
        x: Math.max(16, w - 388),
        y: Math.max(16, h - 380),
      };
    }
    const winW = Math.min(980, w - 32);
    const winH = Math.min(640, h - 40);
    return {
      x: Math.max(16, Math.round((w - winW) / 2)),
      y: Math.max(16, Math.round((h - winH) / 2)),
    };
  });
  const dragOffsetRef = useRef<{ dx: number; dy: number } | null>(null);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);

  // Media, Device Check & Audio Noise Suppression
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const processedAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const nsAudioCtxRef = useRef<AudioContext | null>(null);
  const lobbyVideoRef = useRef<HTMLVideoElement | null>(null);
  const [mediaInitialized, setMediaInitialized] = useState(false);
  const autoJoinedRef = useRef(false);

  const [audioEnabled, setAudioEnabled] = useState(true);
  const audioEnabledRef = useRef(true);
  audioEnabledRef.current = audioEnabled;
  const [videoEnabled, setVideoEnabled] = useState(() => !isDirectVoiceCall);
  const videoEnabledRef = useRef(!isDirectVoiceCall);
  videoEnabledRef.current = videoEnabled;
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [noiseSuppression, setNoiseSuppression] = useState(true);
  const noiseSuppressionRef = useRef(true);
  noiseSuppressionRef.current = noiseSuppression;

  const [screenSharing, setScreenSharing] = useState(false);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const [handRaised, setHandRaised] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState("");
  const [selectedVideoId, setSelectedVideoId] = useState("");
  const [micLevel, setMicLevel] = useState(0);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [testingSpeaker, setTestingSpeaker] = useState(false);

  // WebRTC mesh, auto-reconnect & live quality telemetry
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const prevStatsRef = useRef<Map<string, { lost: number; received: number }>>(new Map());
  const iceRestartTimersRef = useRef<Map<string, number>>(new Map());
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const remoteStreamsRef = useRef<Record<string, MediaStream>>({});
  const [peerQualityMap, setPeerQualityMap] = useState<Record<string, PeerQualityStats>>({});
  const [reconnecting, setReconnecting] = useState(false);

  const [speakingUsers, setSpeakingUsers] = useState<Record<string, number>>({});
  const [layoutMode, setLayoutMode] = useState<"GRID" | "SPOTLIGHT">("GRID");
  const [localSpotlight, setLocalSpotlight] = useState<string | null>(null);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);
  const [endingSession, setEndingSession] = useState(false);

  // Recording
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [uploadingRecording, setUploadingRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recAudioCtxRef = useRef<AudioContext | null>(null);
  const recStartedAtRef = useRef<number>(0);

  // Live Captions (KBBI-V + Local Classical ML)
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [captionLanguage, setCaptionLanguage] = useState<"id" | "en">("id");
  const captionLanguageRef = useRef<"id" | "en">("id");
  captionLanguageRef.current = captionLanguage;
  const [interimCaption, setInterimCaption] = useState("");
  const [liveTranscript, setLiveTranscript] = useState<TranscriptSegment[]>([]);
  const recognitionRef = useRef<any>(null);
  const [manualNoteInput, setManualNoteInput] = useState("");

  // Drawer, Mod Menu & Unified Vision Engine (MediaPipe Primary + MMPose Secondary)
  const [drawerTab, setDrawerTab] = useState<StudioDrawerTab>(null);
  const [inCallMessages, setInCallMessages] = useState<InCallChatMsg[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [showModMenu, setShowModMenu] = useState(false);

  const bannerSrc = useMemo(
    () => resolveMeetingBannerUrl(session.preview.banner_url || activeMeeting.banner_url),
    [session.preview.banner_url, activeMeeting.banner_url],
  );
  const isHostBannerEnforced = Boolean(bannerSrc);

  const [userBgMode, setUserBgMode] = useState<"NONE" | "BLUR" | "IMAGE">("NONE");
  const [customBgUrl, setCustomBgUrl] = useState<string | null>(null);
  const customBgUrlRef = useRef<string | null>(null);
  const [preserveHeldItems, setPreserveHeldItems] = useState(true);
  const [enablePostureDetection, setEnablePostureDetection] = useState(true);
  const [showSkeletonGuide, setShowSkeletonGuide] = useState(false);
  const [qualityPreset, setQualityPreset] = useState<VideoQualityPreset>("AUTO");
  const [showBgMenu, setShowBgMenu] = useState(false);
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveBgMode: VirtualBackgroundMode = isHostBannerEnforced
    ? "HOST_BANNER"
    : userBgMode;
  const effectiveBgModeRef = useRef<VirtualBackgroundMode>(effectiveBgMode);
  effectiveBgModeRef.current = effectiveBgMode;

  const effectiveBgImageUrl: string | null = isHostBannerEnforced
    ? bannerSrc
    : userBgMode === "IMAGE"
      ? customBgUrl
      : null;

  const vbProcessorRef = useRef<VirtualBackgroundProcessor | null>(null);
  const processedVideoTrackRef = useRef<MediaStreamTrack | null>(null);
  const [processedPreviewStream, setProcessedPreviewStream] = useState<MediaStream | null>(null);
  const [vbStatus, setVbStatus] = useState<VirtualBackgroundStatus>({
    ready: false,
    loading: false,
    engine: "IDLE",
    compositor: "STANDBY",
    fps: 0,
    posture: DEFAULT_POSTURE_METRICS,
    error: null,
  });

  // Sync activeMeeting if session prop changes
  useEffect(() => {
    setActiveMeeting(session.meeting);
  }, [session.meeting]);

  // =========================================================================
  // 1-MONITOR FULLSCREEN API SYNC (WITH VIEWPORT FALLBACK)
  // =========================================================================
  useEffect(() => {
    const handleFsChange = () => {
      const fsEl = document.fullscreenElement;
      const isOurs = Boolean(fsEl && fsEl === windowRootRef.current);
      setIsNativeFullscreen(isOurs);
      if (!fsEl && windowMode === "FULLSCREEN" && isNativeFullscreen) {
        onChangeWindowMode("FLOATING");
      }
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, [windowMode, isNativeFullscreen, onChangeWindowMode]);

  const enterFullscreenMode = useCallback(async () => {
    onChangeWindowMode("FULLSCREEN");
    const el = windowRootRef.current;
    if (el && el.requestFullscreen && document.fullscreenElement !== el) {
      try {
        await el.requestFullscreen();
        setIsNativeFullscreen(true);
      } catch {
        // Fallback: CSS fixed inset-0 full-viewport fullscreen remains active cleanly
        setIsNativeFullscreen(false);
      }
    }
  }, [onChangeWindowMode]);

  const exitFullscreenToMode = useCallback(
    async (nextMode: "FLOATING" | "MINIMIZED") => {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {}
      }
      setIsNativeFullscreen(false);
      onChangeWindowMode(nextMode);
    },
    [onChangeWindowMode],
  );

  // =========================================================================
  // FLOATING WINDOW POINTER DRAG
  // =========================================================================
  const handleTitlebarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (windowMode !== "FLOATING") return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragOffsetRef.current = {
      dx: e.clientX - position.x,
      dy: e.clientY - position.y,
    };
  };

  const handleTitlebarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragOffsetRef.current || windowMode !== "FLOATING") return;
    const winW = isWideFloat ? 1160 : 980;
    const maxX = Math.max(12, window.innerWidth - Math.min(winW, window.innerWidth - 24) - 12);
    const maxY = Math.max(12, window.innerHeight - 160);
    const nextX = Math.min(maxX, Math.max(12, e.clientX - dragOffsetRef.current.dx));
    const nextY = Math.min(maxY, Math.max(12, e.clientY - dragOffsetRef.current.dy));
    setPosition({ x: nextX, y: nextY });
  };

  const handleTitlebarPointerUp = () => {
    dragOffsetRef.current = null;
  };

  // =========================================================================
  // AUDIO NOISE SUPPRESSION PIPELINE (DSP + WEB AUDIO VOICE FILTER)
  // =========================================================================
  const buildOutboundAudioTrack = useCallback(
    (rawStream: MediaStream | null, enableNs: boolean): MediaStreamTrack | null => {
      if (nsAudioCtxRef.current) {
        nsAudioCtxRef.current.close().catch(() => {});
        nsAudioCtxRef.current = null;
      }
      if (processedAudioTrackRef.current) {
        processedAudioTrackRef.current.stop();
        processedAudioTrackRef.current = null;
      }

      const rawTrack = rawStream?.getAudioTracks()[0] || null;
      if (!rawTrack) return null;

      if (!enableNs) {
        rawTrack.enabled = audioEnabledRef.current;
        return rawTrack;
      }

      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        const ctx = new AudioCtx();
        nsAudioCtxRef.current = ctx;

        const source = ctx.createMediaStreamSource(new MediaStream([rawTrack]));
        // 85Hz high-pass eliminates HVAC rumble, fan hum & desk thumps
        const highPass = ctx.createBiquadFilter();
        highPass.type = "highpass";
        highPass.frequency.value = 85;
        highPass.Q.value = 0.7;

        // Gentle speech presence smoothing & peak limiting
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -32;
        compressor.knee.value = 24;
        compressor.ratio.value = 6;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.15;

        const dest = ctx.createMediaStreamDestination();
        source.connect(highPass);
        highPass.connect(compressor);
        compressor.connect(dest);

        const filteredTrack = dest.stream.getAudioTracks()[0] || rawTrack;
        filteredTrack.enabled = audioEnabledRef.current;
        processedAudioTrackRef.current = filteredTrack !== rawTrack ? filteredTrack : null;
        return filteredTrack;
      } catch {
        rawTrack.enabled = audioEnabledRef.current;
        return rawTrack;
      }
    },
    [],
  );

  const getActiveOutboundVideoTrack = useCallback(
    (streamOverride?: MediaStream | null): MediaStreamTrack | null => {
      if (screenStreamRef.current?.getVideoTracks()[0]) {
        return screenStreamRef.current.getVideoTracks()[0];
      }
      if (
        effectiveBgModeRef.current !== "NONE" &&
        processedVideoTrackRef.current &&
        processedVideoTrackRef.current.readyState === "live"
      ) {
        return processedVideoTrackRef.current;
      }
      const baseStream = streamOverride !== undefined ? streamOverride : localStreamRef.current;
      return baseStream?.getVideoTracks()[0] || null;
    },
    [],
  );

  const applyLowLatencyCodecPreference = useCallback((pc: RTCPeerConnection) => {
    try {
      const caps = RTCRtpSender.getCapabilities?.("video");
      if (!caps || !Array.isArray(caps.codecs) || caps.codecs.length === 0) return;

      const isFastLowLatencyCodec = (mime: string) => {
        const lower = mime.toLowerCase();
        return lower === "video/vp8" || lower === "video/h264";
      };
      const preferred = caps.codecs.filter((c) => isFastLowLatencyCodec(c.mimeType));
      const others = caps.codecs.filter((c) => !isFastLowLatencyCodec(c.mimeType));
      const ordered = [...preferred, ...others];

      pc.getTransceivers().forEach((transceiver) => {
        if (
          transceiver.sender?.track?.kind === "video" ||
          transceiver.receiver?.track?.kind === "video"
        ) {
          transceiver.setCodecPreferences?.(ordered);
        }
      });
    } catch {}
  }, []);

  const tunePeerVideoSender = useCallback((pc: RTCPeerConnection) => {
    try {
      const videoSender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (!videoSender) return;
      const params = videoSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      (params as any).degradationPreference = "maintain-framerate";
      params.encodings[0] = {
        ...params.encodings[0],
        maxFramerate: 30,
        maxBitrate: 1_600_000,
      };
      videoSender.setParameters(params).catch(() => {});
    } catch {}
  }, []);

  const syncOutboundTracksToPeers = useCallback(
    (stream: MediaStream | null, audioTrack: MediaStreamTrack | null) => {
      const videoTrack = getActiveOutboundVideoTrack(stream);
      pcsRef.current.forEach((pc) => {
        const senders = pc.getSenders();
        if (audioTrack) {
          const audioSender = senders.find((s) => s.track?.kind === "audio");
          if (audioSender) {
            audioSender.replaceTrack(audioTrack).catch(() => {});
          }
        }
        if (videoTrack) {
          const videoSender = senders.find((s) => s.track?.kind === "video");
          if (videoSender) {
            videoSender
              .replaceTrack(videoTrack)
              .then(() => tunePeerVideoSender(pc))
              .catch(() => {});
          }
        }
      });
    },
    [getActiveOutboundVideoTrack, tunePeerVideoSender],
  );

  const syncOutboundVideoTrackOnly = useCallback(() => {
    const videoTrack = getActiveOutboundVideoTrack();
    if (!videoTrack) return;
    pcsRef.current.forEach((pc) => {
      const sender = pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender) {
        sender
          .replaceTrack(videoTrack)
          .then(() => tunePeerVideoSender(pc))
          .catch(() => {});
      }
    });
  }, [getActiveOutboundVideoTrack, tunePeerVideoSender]);

  // Unified MediaPipe (Primary Masking/Detection) + MMPose (Secondary Pose/Posture) pipeline
  useEffect(() => {
    let cancelled = false;

    const runVisionPipeline = async () => {
      if (isDirectVoiceCall) {
        vbProcessorRef.current?.setPaused(true);
        processedVideoTrackRef.current = null;
        setProcessedPreviewStream(null);
        return;
      }
      const hasRawVideo = Boolean(localStream && localStream.getVideoTracks().length > 0);
      if (!hasRawVideo) {
        vbProcessorRef.current?.setPaused(true);
        processedVideoTrackRef.current = null;
        setProcessedPreviewStream(null);
        return;
      }

      // Camera OFF: pause inference to save CPU/GPU; tile shows user avatar
      if (!videoEnabled) {
        vbProcessorRef.current?.setPaused(true);
        if (processedVideoTrackRef.current) {
          processedVideoTrackRef.current.enabled = false;
        }
        return;
      }

      // Standby when both virtual background and posture detection are disabled
      if (effectiveBgMode === "NONE" && !enablePostureDetection) {
        if (vbProcessorRef.current) {
          await vbProcessorRef.current.updateConfig({
            mode: "NONE",
            imageUrl: null,
            preserveHeldItems,
            enablePostureDetection: false,
            qualityPreset,
            targetFps: 30,
          });
        }
        processedVideoTrackRef.current = null;
        setProcessedPreviewStream(null);
        syncOutboundVideoTrackOnly();
        return;
      }

      if (!vbProcessorRef.current) {
        vbProcessorRef.current = new VirtualBackgroundProcessor((status) => {
          setVbStatus(status);
        });
      }

      const processor = vbProcessorRef.current;
      await processor.setSourceStream(localStream);
      if (cancelled) return;

      processor.setPaused(false);
      const outTrack = await processor.updateConfig({
        mode: effectiveBgMode,
        imageUrl: effectiveBgImageUrl,
        blurPx: 12,
        preserveHeldItems,
        enablePostureDetection,
        qualityPreset,
        targetFps: 30,
      });

      if (cancelled) return;

      if (outTrack) {
        outTrack.enabled = videoEnabledRef.current;
        processedVideoTrackRef.current = outTrack;
        setProcessedPreviewStream(new MediaStream([outTrack]));
        syncOutboundVideoTrackOnly();
      } else {
        processedVideoTrackRef.current = null;
        setProcessedPreviewStream(null);
        syncOutboundVideoTrackOnly();
      }
    };

    runVisionPipeline().catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [
    localStream,
    videoEnabled,
    effectiveBgMode,
    effectiveBgImageUrl,
    preserveHeldItems,
    enablePostureDetection,
    qualityPreset,
    syncOutboundVideoTrackOnly,
  ]);

  const handleCustomBgFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || isHostBannerEnforced) return;
    if (!file.type.startsWith("image/")) {
      showToast("Please select a valid image file (PNG, JPG, WebP).", "error");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast("Background image must be smaller than 10 MB.", "error");
      return;
    }
    if (customBgUrlRef.current) {
      URL.revokeObjectURL(customBgUrlRef.current);
    }
    const nextUrl = URL.createObjectURL(file);
    customBgUrlRef.current = nextUrl;
    setCustomBgUrl(nextUrl);
    setUserBgMode("IMAGE");
    setShowBgMenu(false);
    showToast("Custom virtual background applied.", "success");
  };

  const handleClearCustomBg = () => {
    if (isHostBannerEnforced) return;
    if (customBgUrlRef.current) {
      URL.revokeObjectURL(customBgUrlRef.current);
      customBgUrlRef.current = null;
    }
    setCustomBgUrl(null);
    setUserBgMode("NONE");
  };

  const acquireLocalMedia = useCallback(
    async (audioDeviceId?: string, videoDeviceId?: string, nsOverride?: boolean) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMediaNotice("Listen-only mode.");
        setMediaInitialized(true);
        return null;
      }
      const useNs = nsOverride !== undefined ? nsOverride : noiseSuppressionRef.current;
      const audioConstraints: MediaTrackConstraints = {
        ...(audioDeviceId ? { deviceId: { exact: audioDeviceId } } : {}),
        noiseSuppression: useNs,
        echoCancellation: true,
        autoGainControl: useNs,
      };
      if (isDirectVoiceCall) {
        try {
          if (localStreamRef.current) {
            localStreamRef.current.getTracks().forEach((t) => t.stop());
          }
          const audioOnly = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraints,
            video: false,
          });
          audioOnly.getAudioTracks().forEach((t) => {
            t.enabled = audioEnabledRef.current;
          });
          localStreamRef.current = audioOnly;
          setLocalStream(audioOnly);
          setVideoEnabled(false);
          setMediaNotice(null);
          const outboundAudio = buildOutboundAudioTrack(audioOnly, useNs);
          syncOutboundTracksToPeers(audioOnly, outboundAudio);
          const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
          setDevices(list);
          return audioOnly;
        } catch {
          setAudioEnabled(false);
          setVideoEnabled(false);
          setMediaNotice("Listen-only mode (microphone unavailable).");
          return null;
        } finally {
          setMediaInitialized(true);
        }
      }
      try {
        if (localStreamRef.current) {
          localStreamRef.current.getTracks().forEach((t) => t.stop());
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: videoDeviceId
            ? {
                deviceId: { exact: videoDeviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30, max: 30 },
              }
            : {
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30, max: 30 },
              },
        });
        stream.getAudioTracks().forEach((t) => {
          t.enabled = audioEnabledRef.current;
        });
        stream.getVideoTracks().forEach((t) => {
          t.enabled = videoEnabledRef.current;
        });
        localStreamRef.current = stream;
        setLocalStream(stream);
        setMediaNotice(null);

        const outboundAudio = buildOutboundAudioTrack(stream, useNs);
        syncOutboundTracksToPeers(stream, outboundAudio);

        const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        setDevices(list);
        return stream;
      } catch {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraints,
            video: false,
          });
          audioOnly.getAudioTracks().forEach((t) => {
            t.enabled = audioEnabledRef.current;
          });
          localStreamRef.current = audioOnly;
          setLocalStream(audioOnly);
          setVideoEnabled(false);
          setMediaNotice("Audio-only mode (camera unavailable).");
          const outboundAudio = buildOutboundAudioTrack(audioOnly, useNs);
          syncOutboundTracksToPeers(audioOnly, outboundAudio);
          const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
          setDevices(list);
          return audioOnly;
        } catch {
          setAudioEnabled(false);
          setVideoEnabled(false);
          setMediaNotice("Listen-only mode (no mic/camera access).");
          return null;
        }
      } finally {
        setMediaInitialized(true);
      }
    },
    [buildOutboundAudioTrack, syncOutboundTracksToPeers, isDirectVoiceCall],
  );

  // Acquire media immediately upon opening
  useEffect(() => {
    acquireLocalMedia();
  }, [acquireLocalMedia]);

  // Auto-join WebRTC room directly for Direct Calls / Direct Video Meetings (no Gate 1 or Lobby pause)
  useEffect(() => {
    if (!session.autoJoin || autoJoinedRef.current) return;
    if (!mediaInitialized || !socket || !isSocketConnected) return;
    autoJoinedRef.current = true;
    setInCallMessages([]);
    setLiveTranscript([]);
    socket.emit("team:room:join", {
      roomCode: activeMeeting.room_code,
      audioEnabled: audioEnabledRef.current,
      videoEnabled: isDirectVoiceCall ? false : videoEnabledRef.current,
    });
  }, [
    session.autoJoin,
    mediaInitialized,
    socket,
    isSocketConnected,
    activeMeeting.room_code,
    isDirectVoiceCall,
  ]);

  // Attach active preview stream (virtual background or raw camera) to Lobby <video>
  const lobbyDisplayStream = processedPreviewStream || localStream;
  useEffect(() => {
    if (stage === "LOBBY" && lobbyVideoRef.current && lobbyDisplayStream) {
      lobbyVideoRef.current.srcObject = lobbyDisplayStream;
      lobbyVideoRef.current.play().catch(() => {});
    }
  }, [stage, lobbyDisplayStream, windowMode]);

  // Live microphone input level meter + active speaker detector
  useEffect(() => {
    if (!localStream || !audioEnabled) {
      setMicLevel(0);
      return;
    }
    const audioTracks = localStream.getAudioTracks();
    if (audioTracks.length === 0) return;

    let ctx: AudioContext | null = null;
    let raf = 0;
    let lastSpeakerEmit = 0;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(localStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length;
        const pct = Math.min(100, Math.round((avg / 90) * 100));
        setMicLevel(pct);

        if (stageRef.current === "IN_CALL" && pct > 18 && user?.username) {
          const now = Date.now();
          setSpeakingUsers((prev) => ({ ...prev, [user.username]: now }));
          if (now - lastSpeakerEmit > 2500 && socket && activeMeeting) {
            lastSpeakerEmit = now;
            socket.emit("team:speaker:activity", { roomCode: activeMeeting.room_code });
          }
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    } catch {}

    return () => {
      cancelAnimationFrame(raf);
      ctx?.close().catch(() => {});
    };
  }, [localStream, audioEnabled, socket, activeMeeting, user?.username]);

  // Test Speaker pleasant soft chime inside Lobby Device Check
  const handleTestSpeaker = () => {
    if (testingSpeaker) return;
    setTestingSpeaker(true);
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = [523.25, 659.25];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, now + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.16 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 0.28);
      });
      setTimeout(() => {
        ctx.close().catch(() => {});
        setTestingSpeaker(false);
      }, 650);
    } catch {
      setTestingSpeaker(false);
    }
  };

  // Clear stale speaking indicators
  useEffect(() => {
    if (stage !== "IN_CALL") return;
    const t = setInterval(() => {
      const cutoff = Date.now() - 2800;
      setSpeakingUsers((prev) => {
        const next: Record<string, number> = {};
        let changed = false;
        for (const [k, ts] of Object.entries(prev)) {
          if (ts > cutoff) next[k] = ts;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [stage]);

  // Call duration & recording timers
  useEffect(() => {
    if (stage !== "IN_CALL") {
      setElapsedSec(0);
      return;
    }
    const startMs = roomState?.startedAtMs || Date.now();
    const timer = setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
      if (isRecording && recStartedAtRef.current) {
        setRecordingSec(Math.max(0, Math.floor((Date.now() - recStartedAtRef.current) / 1000)));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [stage, roomState?.startedAtMs, isRecording]);

  // =========================================================================
  // REAL-TIME WEBRTC CONNECTION QUALITY & FPS STATS POLLER (1.5s)
  // =========================================================================
  useEffect(() => {
    if (stage !== "IN_CALL") {
      setPeerQualityMap({});
      prevStatsRef.current.clear();
      return;
    }

    const pollStats = async () => {
      const nextMap: Record<string, PeerQualityStats> = {};
      const entries = Array.from(pcsRef.current.entries());
      for (const [sid, pc] of entries) {
        try {
          const stats = await pc.getStats();
          let rttMs: number | null = null;
          let inboundFps: number | null = null;
          let outboundFps: number | null = null;
          let totalLost = 0;
          let totalReceived = 0;

          stats.forEach((report: any) => {
            if (
              report.type === "candidate-pair" &&
              report.state === "succeeded" &&
              typeof report.currentRoundTripTime === "number"
            ) {
              rttMs = report.currentRoundTripTime * 1000;
            }
            if (report.type === "inbound-rtp" && (report.kind === "audio" || report.kind === "video")) {
              totalLost += Number(report.packetsLost || 0);
              totalReceived += Number(report.packetsReceived || 0);
              if (report.kind === "video" && typeof report.framesPerSecond === "number") {
                inboundFps = Math.round(report.framesPerSecond);
              }
            }
            if (
              report.type === "outbound-rtp" &&
              report.kind === "video" &&
              typeof report.framesPerSecond === "number"
            ) {
              outboundFps = Math.round(report.framesPerSecond);
            }
          });

          const prev = prevStatsRef.current.get(sid);
          let lossPct: number | null = null;
          if (prev) {
            const dLost = Math.max(0, totalLost - prev.lost);
            const dRecv = Math.max(0, totalReceived - prev.received);
            if (dLost + dRecv > 0) {
              lossPct = (dLost / (dLost + dRecv)) * 100;
            }
          }
          prevStatsRef.current.set(sid, { lost: totalLost, received: totalReceived });

          let level: ConnectionQualityLevel = "GOOD";
          if (pc.iceConnectionState === "failed" || pc.iceConnectionState === "disconnected") {
            level = "POOR";
          } else if (
            (rttMs !== null && rttMs >= 320) ||
            (lossPct !== null && lossPct >= 6)
          ) {
            level = "POOR";
          } else if (
            (rttMs !== null && rttMs >= 150) ||
            (lossPct !== null && lossPct >= 2)
          ) {
            level = "FAIR";
          } else if (rttMs === null && lossPct === null) {
            level = pc.connectionState === "connected" ? "GOOD" : "UNKNOWN";
          }

          nextMap[sid] = {
            level,
            rttMs,
            packetLossPct: lossPct,
            fps: outboundFps ?? inboundFps,
          };
        } catch {}
      }
      setPeerQualityMap(nextMap);
    };

    const interval = window.setInterval(pollStats, 1500);
    pollStats();
    return () => window.clearInterval(interval);
  }, [stage]);

  // Aggregate overall call signal quality & live FPS
  const overallQuality = useMemo<PeerQualityStats>(() => {
    if (!isSocketConnected || reconnecting) {
      return { level: "POOR", rttMs: signalingPingMs, packetLossPct: null, fps: null };
    }
    const vals = Object.values(peerQualityMap);
    const visionFps =
      (effectiveBgMode !== "NONE" || enablePostureDetection) && vbStatus.fps && vbStatus.fps > 0
        ? vbStatus.fps
        : null;
    if (vals.length === 0) {
      return {
        level:
          signalingPingMs !== null && signalingPingMs >= 260
            ? "POOR"
            : signalingPingMs !== null && signalingPingMs >= 130
              ? "FAIR"
              : "GOOD",
        rttMs: signalingPingMs,
        packetLossPct: null,
        fps: visionFps,
      };
    }
    const rtts = vals.map((v) => v.rttMs).filter((n): n is number => n !== null);
    const losses = vals.map((v) => v.packetLossPct).filter((n): n is number => n !== null);
    const fpsVals = vals.map((v) => v.fps).filter((n): n is number => typeof n === "number" && n > 0);
    const avgRtt =
      rtts.length > 0 ? rtts.reduce((a, b) => a + b, 0) / rtts.length : signalingPingMs;
    const maxLoss = losses.length > 0 ? Math.max(...losses) : null;
    const avgFps =
      visionFps ??
      (fpsVals.length > 0 ? Math.round(fpsVals.reduce((a, b) => a + b, 0) / fpsVals.length) : null);
    const worstLevel: ConnectionQualityLevel = vals.some((v) => v.level === "POOR")
      ? "POOR"
      : vals.some((v) => v.level === "FAIR")
        ? "FAIR"
        : "GOOD";
    return { level: worstLevel, rttMs: avgRtt, packetLossPct: maxLoss, fps: avgFps };
  }, [
    isSocketConnected,
    reconnecting,
    peerQualityMap,
    signalingPingMs,
    effectiveBgMode,
    enablePostureDetection,
    vbStatus.fps,
  ]);

  // =========================================================================
  // PEER CONNECTIONS, ICE RESTART & HARDWARE CLEANUP
  // =========================================================================
  const closeAllPeers = useCallback(() => {
    iceRestartTimersRef.current.forEach((timerId) => clearTimeout(timerId));
    iceRestartTimersRef.current.clear();
    pendingIceCandidatesRef.current.clear();
    pcsRef.current.forEach((pc) => {
      try {
        pc.close();
      } catch {}
    });
    pcsRef.current.clear();
    prevStatsRef.current.clear();
    remoteStreamsRef.current = {};
    setRemoteStreams({});
    setPeerQualityMap({});
  }, []);

  const stopLocalSessionCaptures = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
    setIsRecording(false);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }
    setCaptionsEnabled(false);
    setInterimCaption("");
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setScreenSharing(false);
    }
  }, []);

  const releaseAllHardware = useCallback(() => {
    stopLocalSessionCaptures();
    closeAllPeers();
    if (vbProcessorRef.current) {
      vbProcessorRef.current.dispose();
      vbProcessorRef.current = null;
    }
    processedVideoTrackRef.current = null;
    setProcessedPreviewStream(null);
    if (customBgUrlRef.current) {
      URL.revokeObjectURL(customBgUrlRef.current);
      customBgUrlRef.current = null;
    }
    if (processedAudioTrackRef.current) {
      processedAudioTrackRef.current.stop();
      processedAudioTrackRef.current = null;
    }
    if (nsAudioCtxRef.current) {
      nsAudioCtxRef.current.close().catch(() => {});
      nsAudioCtxRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      setLocalStream(null);
    }
    if (document.fullscreenElement === windowRootRef.current) {
      document.exitFullscreen().catch(() => {});
    }
  }, [stopLocalSessionCaptures, closeAllPeers]);

  // Guarantee hardware cleanup on unmount
  useEffect(() => {
    return () => {
      releaseAllHardware();
    };
  }, [releaseAllHardware]);

  const getOrCreatePeerConnection = useCallback(
    (remoteSocketId: string, roomCode: string) => {
      const existing = pcsRef.current.get(remoteSocketId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({
        iceServers:
          iceServers.length > 0
            ? iceServers
            : [
                { urls: "stun:stun.l.google.com:19302" },
                { urls: "stun:stun1.l.google.com:19302" },
                { urls: "stun:stun.cloudflare.com:3478" },
              ],
        bundlePolicy: "max-bundle",
        rtcpMuxPolicy: "require",
        iceCandidatePoolSize: 4,
      });

      const stream = localStreamRef.current;
      const outboundAudio = processedAudioTrackRef.current || stream?.getAudioTracks()[0] || null;
      const outboundVideo = getActiveOutboundVideoTrack(stream);

      if (stream) {
        if (outboundAudio) pc.addTrack(outboundAudio, stream);
        if (outboundVideo) pc.addTrack(outboundVideo, stream);
      }

      applyLowLatencyCodecPreference(pc);
      tunePeerVideoSender(pc);

      pc.onicecandidate = (event) => {
        if (event.candidate && socket) {
          socket.emit("team:webrtc:ice", {
            targetSocketId: remoteSocketId,
            candidate: event.candidate,
            roomCode,
          });
        }
      };

      pc.ontrack = (event) => {
        const [incoming] = event.streams;
        if (incoming) {
          remoteStreamsRef.current = { ...remoteStreamsRef.current, [remoteSocketId]: incoming };
          setRemoteStreams({ ...remoteStreamsRef.current });
        }
      };

      const triggerIceRestart = async () => {
        if (!socket || pc.signalingState === "closed") return;
        try {
          pc.restartIce?.();
          const offer = await pc.createOffer({ iceRestart: true });
          await pc.setLocalDescription(offer);
          socket.emit("team:webrtc:offer", {
            targetSocketId: remoteSocketId,
            sdp: offer,
            roomCode,
          });
        } catch {}
      };

      pc.oniceconnectionstatechange = () => {
        const prevTimer = iceRestartTimersRef.current.get(remoteSocketId);
        if (prevTimer) {
          clearTimeout(prevTimer);
          iceRestartTimersRef.current.delete(remoteSocketId);
        }
        if (pc.iceConnectionState === "failed") {
          triggerIceRestart();
        } else if (pc.iceConnectionState === "disconnected") {
          const t = window.setTimeout(() => {
            if (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") {
              triggerIceRestart();
            }
          }, 2200);
          iceRestartTimersRef.current.set(remoteSocketId, t);
        }
      };

      pcsRef.current.set(remoteSocketId, pc);
      return pc;
    },
    [
      iceServers,
      socket,
      getActiveOutboundVideoTrack,
      applyLowLatencyCodecPreference,
      tunePeerVideoSender,
    ],
  );

  // =========================================================================
  // SOCKET SIGNALING, AUTO-RECONNECT & MODERATION LISTENERS
  // =========================================================================
  useEffect(() => {
    if (!socket) return;

    const handleDisconnect = () => {
      if (stageRef.current === "IN_CALL" || stageRef.current === "WAITING") {
        setReconnecting(true);
      }
    };

    const handleReconnect = () => {
      if (
        stageRef.current === "IN_CALL" ||
        stageRef.current === "WAITING" ||
        stageRef.current === "CONNECTING"
      ) {
        setReconnecting(false);
        closeAllPeers();
        socket.emit("team:room:join", {
          roomCode: activeMeeting.room_code,
          audioEnabled: audioEnabledRef.current,
          videoEnabled: isDirectVoiceCall ? false : videoEnabledRef.current,
        });
        if (stageRef.current === "IN_CALL") {
          showToast("Reconnected to session.", "success");
        }
      }
    };

    const handleWaiting = () => {
      setReconnecting(false);
      setStage("WAITING");
    };

    const handleLobbyRejected = (payload: { roomCode?: string; reason?: string }) => {
      if (
        payload?.roomCode &&
        payload.roomCode.trim().toUpperCase() !== activeMeeting.room_code.trim().toUpperCase()
      ) {
        return;
      }
      showToast(payload?.reason || "Entry request declined.", "error");
      setStage("LOBBY");
    };

    const handleJoinError = (payload: { message?: string; error?: string }) => {
      const msg = payload?.message || payload?.error || "Unable to join meeting.";
      // Avoid abruptly booting an active IN_CALL session on transient reconnect hiccups unless explicitly ended
      if (stageRef.current === "IN_CALL" && !/ended|cancelled/i.test(msg)) {
        setReconnecting(true);
        showToast(msg, "info");
        return;
      }
      showToast(msg, "error");
      if (isDirectSession) {
        releaseAllHardware();
        onCloseSession();
        return;
      }
      setStage("LOBBY");
    };

    const flushPendingIce = async (fromSocketId: string, pc: RTCPeerConnection) => {
      const queued = pendingIceCandidatesRef.current.get(fromSocketId);
      if (!queued || queued.length === 0) return;
      pendingIceCandidatesRef.current.delete(fromSocketId);
      for (const cand of queued) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {}
      }
    };

    const handleJoined = async (payload: {
      room: LiveRoomState;
      existingPeers: LivePeerState[];
    }) => {
      setReconnecting(false);
      setRoomState(payload.room);
      setStage("IN_CALL");
      onMeetingsUpdated();

      for (const peer of payload.existingPeers || []) {
        try {
          const pc = getOrCreatePeerConnection(peer.socketId, payload.room.roomCode);
          const offer = await pc.createOffer({
            offerToReceiveAudio: true,
            offerToReceiveVideo: !isDirectVoiceCall,
          });
          await pc.setLocalDescription(offer);
          socket.emit("team:webrtc:offer", {
            targetSocketId: peer.socketId,
            sdp: offer,
            roomCode: payload.room.roomCode,
          });
        } catch (err) {
          console.warn("[WebRTC] Offer failed:", err);
        }
      }
    };

    const handleRoomState = (room: LiveRoomState) => {
      setRoomState(room);
      const activeIds = new Set(room.peers.map((p) => p.socketId));
      pcsRef.current.forEach((pc, sid) => {
        if (!activeIds.has(sid)) {
          pc.close();
          pcsRef.current.delete(sid);
          pendingIceCandidatesRef.current.delete(sid);
          delete remoteStreamsRef.current[sid];
          setRemoteStreams({ ...remoteStreamsRef.current });
        }
      });
    };

    const handleOffer = async (payload: {
      fromSocketId: string;
      sdp: RTCSessionDescriptionInit;
      roomCode: string;
    }) => {
      try {
        const pc = getOrCreatePeerConnection(payload.fromSocketId, payload.roomCode);
        const polite = (socket.id || "") < payload.fromSocketId;
        if (pc.signalingState !== "stable") {
          if (!polite) return;
          await pc.setLocalDescription({ type: "rollback" }).catch(() => {});
        }
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushPendingIce(payload.fromSocketId, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("team:webrtc:answer", {
          targetSocketId: payload.fromSocketId,
          sdp: answer,
          roomCode: payload.roomCode,
        });
      } catch (err) {
        console.warn("[WebRTC] Answer failed:", err);
      }
    };

    const handleAnswer = async (payload: {
      fromSocketId: string;
      sdp: RTCSessionDescriptionInit;
    }) => {
      try {
        const pc = pcsRef.current.get(payload.fromSocketId);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          await flushPendingIce(payload.fromSocketId, pc);
        }
      } catch {}
    };

    const handleIce = async (payload: {
      fromSocketId: string;
      candidate: RTCIceCandidateInit;
    }) => {
      try {
        if (!payload.candidate) return;
        const pc = pcsRef.current.get(payload.fromSocketId);
        if (!pc || !pc.remoteDescription) {
          const prev = pendingIceCandidatesRef.current.get(payload.fromSocketId) || [];
          prev.push(payload.candidate);
          pendingIceCandidatesRef.current.set(payload.fromSocketId, prev);
          return;
        }
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {}
    };

    const handleForceMute = (payload: { by?: string }) => {
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      if (processedAudioTrackRef.current) processedAudioTrackRef.current.enabled = false;
      setAudioEnabled(false);
      showToast(`Muted by ${payload?.by || "host"}.`, "info");
    };

    const handleRoleUpdated = (payload: { role?: string; by?: string }) => {
      const label = payload?.role === "CO_HOST" ? "Co-Host" : "Participant";
      showToast(`Your role is now ${label} (updated by ${payload?.by || "Host"}).`, "info");
      onMeetingsUpdated();
    };

    const handleKicked = (payload: { reason?: string }) => {
      showToast(payload?.reason || "You were removed from the meeting.", "error");
      releaseAllHardware();
      onMeetingsUpdated();
      onCloseSession();
    };

    const handleRoomEnded = (payload: { roomCode?: string; endedBy?: string; by?: string }) => {
      if (
        payload?.roomCode &&
        payload.roomCode.trim().toUpperCase() !== activeMeeting.room_code.trim().toUpperCase()
      ) {
        return;
      }
      const actor = payload?.endedBy || payload?.by || "host";
      showToast(`Meeting ended by ${actor}.`, "info");
      releaseAllHardware();
      onMeetingsUpdated();
      onCloseSession();
    };

    const handleSpeakerActive = (payload: { username?: string }) => {
      if (!payload?.username) return;
      setSpeakingUsers((prev) => ({ ...prev, [payload.username!]: Date.now() }));
    };

    const handleChatMessage = (msg: InCallChatMsg) => {
      setInCallMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    };

    const handleCaption = (seg: TranscriptSegment) => {
      setLiveTranscript((prev) =>
        prev.some((s) => s.id === seg.id) ? prev : [...prev.slice(-150), seg],
      );
    };

    const handleCaptionRefined = (payload: { id: string; text: string; language?: "id" | "en" }) => {
      if (!payload?.id || !payload?.text) return;
      setLiveTranscript((prev) =>
        prev.map((s) =>
          s.id === payload.id ? { ...s, text: payload.text, language: payload.language || s.language } : s,
        ),
      );
    };

    const handleDocsUpdated = (payload: {
      meetingId?: string;
      roomCode?: string;
      entityLinks?: TeamMeeting["entity_links"];
      addedBy?: string;
      label?: string;
    }) => {
      if (!payload) return;
      const matchesRoom =
        payload.meetingId === activeMeeting.id ||
        String(payload.roomCode || "").toUpperCase() ===
          String(activeMeeting.room_code || "").toUpperCase();
      if (!matchesRoom || !Array.isArray(payload.entityLinks)) return;
      setActiveMeeting((prev) => ({ ...prev, entity_links: payload.entityLinks! }));
      if (payload.label) {
        showToast(
          `Document linked${payload.addedBy ? ` by ${payload.addedBy}` : ""}: ${payload.label}`,
          "info",
        );
      }
    };

    const handleAgendaUpdated = (payload: {
      meetingId?: string;
      roomCode?: string;
      agenda?: TeamMeeting["agenda"];
      addedBy?: string;
    }) => {
      if (!payload) return;
      const matchesRoom =
        payload.meetingId === activeMeeting.id ||
        String(payload.roomCode || "").toUpperCase() ===
          String(activeMeeting.room_code || "").toUpperCase();
      if (!matchesRoom || !Array.isArray(payload.agenda)) return;
      setActiveMeeting((prev) => ({ ...prev, agenda: payload.agenda! }));
      if (payload.addedBy) {
        showToast(`Meeting agenda updated by ${payload.addedBy}`, "info");
      }
    };

    socket.on("disconnect", handleDisconnect);
    socket.on("connect", handleReconnect);
    socket.on("team:room:waiting", handleWaiting);
    socket.on("team:room:rejected", handleLobbyRejected);
    socket.on("team:room:error", handleJoinError);
    socket.on("team:room:joined", handleJoined);
    socket.on("team:room:state", handleRoomState);
    socket.on("team:webrtc:offer", handleOffer);
    socket.on("team:webrtc:answer", handleAnswer);
    socket.on("team:webrtc:ice", handleIce);
    socket.on("team:mod:force-mute", handleForceMute);
    socket.on("team:mod:role-updated", handleRoleUpdated);
    socket.on("team:room:kicked", handleKicked);
    socket.on("team:room:ended", handleRoomEnded);
    socket.on("team:speaker:active", handleSpeakerActive);
    socket.on("team:call:chat", handleChatMessage);
    socket.on("team:caption:broadcast", handleCaption);
    socket.on("team:caption:refined", handleCaptionRefined);
    socket.on("team:meeting:docs-updated", handleDocsUpdated);
    socket.on("team:meeting:agenda-updated", handleAgendaUpdated);

    return () => {
      socket.off("disconnect", handleDisconnect);
      socket.off("connect", handleReconnect);
      socket.off("team:room:waiting", handleWaiting);
      socket.off("team:room:rejected", handleLobbyRejected);
      socket.off("team:room:error", handleJoinError);
      socket.off("team:room:joined", handleJoined);
      socket.off("team:room:state", handleRoomState);
      socket.off("team:webrtc:offer", handleOffer);
      socket.off("team:webrtc:answer", handleAnswer);
      socket.off("team:webrtc:ice", handleIce);
      socket.off("team:mod:force-mute", handleForceMute);
      socket.off("team:mod:role-updated", handleRoleUpdated);
      socket.off("team:room:kicked", handleKicked);
      socket.off("team:room:ended", handleRoomEnded);
      socket.off("team:speaker:active", handleSpeakerActive);
      socket.off("team:call:chat", handleChatMessage);
      socket.off("team:caption:broadcast", handleCaption);
      socket.off("team:caption:refined", handleCaptionRefined);
      socket.off("team:meeting:docs-updated", handleDocsUpdated);
      socket.off("team:meeting:agenda-updated", handleAgendaUpdated);
    };
  }, [
    socket,
    activeMeeting.id,
    activeMeeting.room_code,
    getOrCreatePeerConnection,
    closeAllPeers,
    releaseAllHardware,
    showToast,
    onMeetingsUpdated,
    onCloseSession,
  ]);

  // =========================================================================
  // MEDIA, NOISE SUPPRESSION, RECORDING, CAPTIONS & MODERATION ACTIONS
  // =========================================================================
  const handleEnterMeetingFromLobby = () => {
    if (!socket) {
      showToast("Connecting to signaling server...", "info");
      return;
    }
    setInCallMessages([]);
    setLiveTranscript([]);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = audioEnabled;
    });
    if (processedAudioTrackRef.current) {
      processedAudioTrackRef.current.enabled = audioEnabled;
    }
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = videoEnabled;
    });
    socket.emit("team:room:join", {
      roomCode: activeMeeting.room_code,
      audioEnabled,
      videoEnabled,
    });
  };

  const toggleMic = () => {
    const next = !audioEnabled;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    if (processedAudioTrackRef.current) {
      processedAudioTrackRef.current.enabled = next;
    }
    setAudioEnabled(next);
    if (socket && stage === "IN_CALL") {
      socket.emit("team:media:state", { roomCode: activeMeeting.room_code, audioEnabled: next });
    }
  };

  const toggleCam = () => {
    const next = !videoEnabled;
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    if (processedVideoTrackRef.current) {
      processedVideoTrackRef.current.enabled = next;
    }
    setVideoEnabled(next);
    if (socket && stage === "IN_CALL") {
      socket.emit("team:media:state", { roomCode: activeMeeting.room_code, videoEnabled: next });
    }
  };

  const toggleNoiseSuppression = async () => {
    const next = !noiseSuppression;
    setNoiseSuppression(next);
    noiseSuppressionRef.current = next;
    const rawAudio = localStreamRef.current?.getAudioTracks()[0];
    if (rawAudio?.applyConstraints) {
      try {
        await rawAudio.applyConstraints({
          noiseSuppression: next,
          echoCancellation: true,
          autoGainControl: next,
        });
      } catch {}
    }
    const outbound = buildOutboundAudioTrack(localStreamRef.current, next);
    syncOutboundTracksToPeers(localStreamRef.current, outbound);
    showToast(next ? "Noise suppression enabled." : "Noise suppression off.", "info");
  };

  const toggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    if (socket && stage === "IN_CALL") {
      socket.emit("team:media:state", { roomCode: activeMeeting.room_code, handRaised: next });
    }
  };

  const toggleScreenShare = async () => {
    if (screenSharing) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setScreenSharing(false);
      const camTrack = getActiveOutboundVideoTrack();
      if (camTrack) {
        pcsRef.current.forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === "video");
          sender
            ?.replaceTrack(camTrack)
            .then(() => tunePeerVideoSender(pc))
            .catch(() => {});
        });
      }
      socket?.emit("team:media:state", {
        roomCode: activeMeeting.room_code,
        screenSharing: false,
      });
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      screenStreamRef.current = displayStream;
      setScreenSharing(true);

      pcsRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        sender
          ?.replaceTrack(screenTrack)
          .then(() => tunePeerVideoSender(pc))
          .catch(() => {});
      });

      screenTrack.onended = () => {
        screenStreamRef.current = null;
        setScreenSharing(false);
        const camTrack = getActiveOutboundVideoTrack();
        if (camTrack) {
          pcsRef.current.forEach((pc) => {
            const sender = pc.getSenders().find((s) => s.track?.kind === "video");
            sender
              ?.replaceTrack(camTrack)
              .then(() => tunePeerVideoSender(pc))
              .catch(() => {});
          });
        }
        socket?.emit("team:media:state", {
          roomCode: activeMeeting.room_code,
          screenSharing: false,
        });
      };

      socket?.emit("team:media:state", {
        roomCode: activeMeeting.room_code,
        screenSharing: true,
      });
    } catch {
      showToast("Screen sharing cancelled.", "info");
    }
  };

  const startRecording = async () => {
    if (isRecording) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const audioCtx = new AudioCtx();
      recAudioCtxRef.current = audioCtx;
      const dest = audioCtx.createMediaStreamDestination();

      let hasAudioSource = false;
      if (localStreamRef.current && localStreamRef.current.getAudioTracks().length > 0) {
        audioCtx.createMediaStreamSource(localStreamRef.current).connect(dest);
        hasAudioSource = true;
      }
      Object.values(remoteStreamsRef.current).forEach((rs) => {
        if (rs.getAudioTracks().length > 0) {
          audioCtx.createMediaStreamSource(rs).connect(dest);
          hasAudioSource = true;
        }
      });

      const videoTrack = getActiveOutboundVideoTrack();

      const tracks: MediaStreamTrack[] = [];
      if (videoTrack) tracks.push(videoTrack);
      if (hasAudioSource) tracks.push(...dest.stream.getAudioTracks());

      if (tracks.length === 0) {
        showToast("No audio or video stream to record.", "error");
        audioCtx.close().catch(() => {});
        return;
      }

      const composite = new MediaStream(tracks);
      const candidates = videoTrack
        ? ["video/webm;codecs=vp8,opus", "video/webm"]
        : ["audio/webm;codecs=opus", "audio/webm"];
      const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";

      const recorder = mimeType
        ? new MediaRecorder(composite, { mimeType })
        : new MediaRecorder(composite);
      recChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      const capturedMeeting = activeMeeting;
      recorder.onstop = async () => {
        const durationSeconds = Math.max(
          1,
          Math.round((Date.now() - recStartedAtRef.current) / 1000),
        );
        const finalType = mimeType || (videoTrack ? "video/webm" : "audio/webm");
        const blob = new Blob(recChunksRef.current, { type: finalType });
        recAudioCtxRef.current?.close().catch(() => {});
        recAudioCtxRef.current = null;
        if (blob.size < 200) return;

        setUploadingRecording(true);
        try {
          const fd = new FormData();
          fd.append("recording", blob, `${capturedMeeting.room_code}-${Date.now()}.webm`);
          fd.append("durationSeconds", String(durationSeconds));
          const res = await apiFetch(
            `/api/team/meetings/${encodeURIComponent(capturedMeeting.id)}/recordings`,
            { method: "POST", body: fd },
          );
          const data = res.data;
          if (res.ok && data?.success && data.recording) {
            showToast("Recording saved. Processing transcript...", "success");
            onMeetingsUpdated();
            const authToken = localStorage.getItem("erp_token") || "";
            fetch(`/api/team/recordings/${encodeURIComponent(data.recording.id)}/process`, {
              method: "POST",
              credentials: "same-origin",
              headers: {
                "Content-Type": "application/json",
                ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
              },
              body: JSON.stringify({ templateType: capturedMeeting.summary_template }),
            })
              .then((r) => {
                if (r.ok) {
                  showToast("Minutes ready in Archive.", "success");
                  onMeetingsUpdated();
                }
              })
              .catch(() => {});
          } else {
            showToast(res.error || data?.error || "Recording upload failed.", "error");
          }
        } catch {
          showToast("Recording upload failed.", "error");
        } finally {
          setUploadingRecording(false);
        }
      };

      recorder.start(2000);
      mediaRecorderRef.current = recorder;
      recStartedAtRef.current = Date.now();
      setRecordingSec(0);
      setIsRecording(true);
      socket?.emit("team:rec:state", { roomCode: activeMeeting.room_code, active: true });
      showToast("Recording started.", "success");
    } catch {
      showToast("Recording unavailable in this browser.", "error");
    }
  };

  const stopRecording = () => {
    if (!isRecording) return;
    try {
      mediaRecorderRef.current?.stop();
    } catch {}
    setIsRecording(false);
    socket?.emit("team:rec:state", { roomCode: activeMeeting.room_code, active: false });
  };

  const startSpeechRecognition = (langCode: "id" | "en") => {
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast("Live captions unavailable in this browser.", "info");
      setDrawerTab("TRANSCRIPT");
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = langCode === "id" ? "id-ID" : "en-US";
      rec.onresult = (event: any) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const r = event.results[i];
          const text = String(r[0]?.transcript || "").trim();
          if (r.isFinal && text) {
            socket?.emit("team:caption:final", {
              roomCode: activeMeeting.room_code,
              text,
              startSec: elapsedSec,
              language: captionLanguageRef.current,
            });
          } else if (text) {
            interim += `${text} `;
          }
        }
        setInterimCaption(interim.trim());
      };
      rec.onerror = () => {};
      rec.onend = () => {
        if (recognitionRef.current === rec) {
          try {
            rec.start();
          } catch {}
        }
      };
      rec.start();
      recognitionRef.current = rec;
      setCaptionsEnabled(true);
    } catch {
      showToast("Could not start captions.", "error");
    }
  };

  const toggleLiveCaptions = () => {
    if (captionsEnabled) {
      try {
        recognitionRef.current?.stop();
      } catch {}
      recognitionRef.current = null;
      setCaptionsEnabled(false);
      setInterimCaption("");
      return;
    }
    startSpeechRecognition(captionLanguage);
  };

  const handleSwitchCaptionLanguage = (nextLang: "id" | "en") => {
    if (nextLang === captionLanguage) return;
    setCaptionLanguage(nextLang);
    captionLanguageRef.current = nextLang;
    if (captionsEnabled) {
      const prevRec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        prevRec?.stop();
      } catch {}
      setInterimCaption("");
      startSpeechRecognition(nextLang);
    }
  };

  const handleLeaveOrClose = () => {
    if (isDirectSession) {
      stopLocalSessionCaptures();
      socket?.emit("team:call:end", { callId: activeMeeting.id });
      apiFetch(`/api/team/calls/${encodeURIComponent(activeMeeting.id)}/respond`, {
        method: "POST",
        body: { action: "end" },
      }).catch(() => {});
      releaseAllHardware();
      onMeetingsUpdated();
      onCloseSession();
      return;
    }
    if (socket && (stage === "IN_CALL" || stage === "WAITING" || stage === "CONNECTING")) {
      socket.emit("team:room:leave", { roomCode: activeMeeting.room_code });
    }
    releaseAllHardware();
    onMeetingsUpdated();
    onCloseSession();
  };

  const handleEndMeetingForAll = async (openMinutesAfter = false) => {
    if (endingSession) return;
    const targetMeeting = activeMeeting;
    setEndingSession(true);
    setShowModMenu(false);
    try {
      stopLocalSessionCaptures();
      socket?.emit("team:mod:action", {
        roomCode: targetMeeting.room_code,
        action: "END_ALL",
      });
      const res = await apiFetch(
        `/api/team/meetings/${encodeURIComponent(targetMeeting.id)}/end`,
        { method: "POST" },
      );
      if (!res.ok || !res.data?.success) {
        throw new Error(res.error || res.data?.error || "Failed to end meeting.");
      }
      releaseAllHardware();
      onMeetingsUpdated();
      showToast("Meeting ended.", "success");
      onCloseSession();
      if (openMinutesAfter) {
        onOpenMinutesForMeeting(targetMeeting.id);
      }
    } catch (err: any) {
      showToast(err?.message || "Could not end meeting.", "error");
    } finally {
      setEndingSession(false);
    }
  };

  const handleModerate = (
    action:
      | "MUTE_USER"
      | "MUTE_ALL"
      | "TOGGLE_LOCK"
      | "TOGGLE_LOBBY"
      | "SPOTLIGHT"
      | "LOWER_HANDS"
      | "PROMOTE_COHOST"
      | "DEMOTE_COHOST"
      | "KICK_PEER",
    targetSocketId?: string,
    targetUsername?: string,
  ) => {
    if (!socket) return;
    socket.emit("team:mod:action", {
      roomCode: activeMeeting.room_code,
      action,
      targetSocketId,
      targetUsername,
    });
  };

  const handleLobbyDecision = (targetSocketId: string, admit: boolean) => {
    if (!socket) return;
    socket.emit(admit ? "team:room:admit" : "team:room:reject", {
      roomCode: activeMeeting.room_code,
      targetSocketId,
    });
  };

  const handleAdmitAllWaiting = () => {
    if (!socket) return;
    socket.emit("team:room:admit", {
      roomCode: activeMeeting.room_code,
      admitAll: true,
    });
  };

  const handleSendInCallChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || !socket) return;
    socket.emit("team:call:chat", {
      roomCode: activeMeeting.room_code,
      content: chatInput.trim(),
    });
    setChatInput("");
  };

  const handleAddManualTranscriptNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualNoteInput.trim() || !socket) return;
    socket.emit("team:caption:final", {
      roomCode: activeMeeting.room_code,
      text: manualNoteInput.trim(),
      startSec: elapsedSec,
    });
    setManualNoteInput("");
  };

  const handleToggleAgendaItem = async (idx: number) => {
    const nextAgenda = (activeMeeting.agenda || []).map((a, i) =>
      i === idx ? { ...a, completed: !a.completed } : a,
    );
    setActiveMeeting({ ...activeMeeting, agenda: nextAgenda });
    try {
      await apiFetch(`/api/team/meetings/${encodeURIComponent(activeMeeting.id)}`, {
        method: "PATCH",
        body: { agenda: nextAgenda },
      });
    } catch {}
  };

  const myLiveRole = useMemo<"HOST" | "CO_HOST" | "PARTICIPANT">(() => {
    if (!user) return "PARTICIPANT";
    if (roomState?.hostUsername === user.username || activeMeeting.host_username === user.username) {
      return "HOST";
    }
    const me = roomState?.peers.find((p) => p.username === user.username);
    if (me?.role === "HOST" || me?.role === "CO_HOST") return me.role;
    if (session.preview.verified_role === "HOST" || session.preview.verified_role === "CO_HOST") {
      return session.preview.verified_role;
    }
    return "PARTICIPANT";
  }, [roomState, activeMeeting.host_username, session.preview.verified_role, user]);

  const isPrimaryHost = useMemo(() => {
    if (!user) return false;
    return (
      myLiveRole === "HOST" ||
      EXEC_ROLES.has(String(user.role || "").toUpperCase())
    );
  }, [myLiveRole, user]);

  const isHostOrCoHost = useMemo(
    () => isPrimaryHost || myLiveRole === "CO_HOST",
    [isPrimaryHost, myLiveRole],
  );

  // Strict Gate 2 authority: ONLY room Host or assigned Co-Host can bypass / admit Waiting Lobby
  const canAdmitWaiting = myLiveRole === "HOST" || myLiveRole === "CO_HOST";

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(activeMeeting.room_code).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  // =========================================================================
  // VOICE-ONLY 1-ON-1 CALLING FLOATING CARD (STRICTLY AUDIO ONLY, NO CAMERA)
  // =========================================================================
  if (isDirectVoiceCall) {
    const remotePeers = (roomState?.peers || []).filter((p) => p.socketId !== socket?.id);
    const remotePeer = remotePeers[0];
    const peerName =
      remotePeer?.displayName ||
      session.peerProfile?.name ||
      activeMeeting.title.replace(/^Voice Call · /i, "");
    const peerDept = remotePeer?.department || session.peerProfile?.department || "";
    const peerUsername = remotePeer?.username || session.peerProfile?.username || "";
    const isPeerSpeaking = Boolean(peerUsername && speakingUsers[peerUsername]);
    const isLocalSpeaking = micLevel > 18 && audioEnabled;
    const isConnectedVoice = stage === "IN_CALL" && remotePeers.length > 0;
    const audioInputs = devices.filter((d) => d.kind === "audioinput");

    if (windowMode === "MINIMIZED") {
      return (
        <div
          ref={windowRootRef}
          className="fixed bottom-4 right-4 z-[95] w-[336px] bg-white border border-stone-200/90 rounded-2xl shadow-2xl overflow-hidden"
        >
          {Object.entries(remoteStreams).map(([sid, st]) => (
            <RemoteAudioPlayer key={sid} stream={st} muted={speakerMuted} />
          ))}
          <div className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 bg-white">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
                <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 shrink-0">
                  {stage === "CONNECTING" ? "Connecting" : isConnectedVoice ? "Voice Call" : "Waiting"}
                </span>
                <span className="text-stone-300" aria-hidden="true">·</span>
                <span className="text-xs font-bold text-stone-900 truncate">{peerName}</span>
              </div>
              <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-stone-500 mt-0.5">
                <span>{formatClockDuration(elapsedSec)}</span>
                <SignalBars
                  level={overallQuality.level}
                  rttMs={overallQuality.rttMs}
                  packetLossPct={overallQuality.packetLossPct}
                  compact
                />
                {overallQuality.rttMs !== null && overallQuality.rttMs !== undefined && (
                  <span>{Math.round(overallQuality.rttMs)}ms</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={toggleMic}
                className={cn(
                  "h-7 w-7 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors",
                  audioEnabled
                    ? "bg-stone-100 hover:bg-stone-200 text-stone-700"
                    : "bg-rose-600 hover:bg-rose-700 text-white",
                )}
                title={audioEnabled ? "Mute" : "Unmute"}
              >
                {audioEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setSpeakerMuted((m) => !m)}
                className={cn(
                  "h-7 w-7 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors",
                  speakerMuted
                    ? "bg-rose-600 hover:bg-rose-700 text-white"
                    : "bg-stone-100 hover:bg-stone-200 text-stone-700",
                )}
                title={speakerMuted ? "Unmute speaker" : "Mute speaker"}
              >
                {speakerMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => onChangeWindowMode("FLOATING")}
                className="h-7 w-7 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 inline-flex items-center justify-center cursor-pointer"
                title="Expand call card"
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleLeaveOrClose}
                className="h-7 w-7 rounded-lg bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center justify-center cursor-pointer transition-colors"
                title="End call"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      );
    }

    const showDrawer = Boolean(drawerTab === "TRANSCRIPT" || drawerTab === "CHAT");

    return (
      <div
        ref={windowRootRef}
        style={{
          left: `${position.x}px`,
          top: `${position.y}px`,
          width: showDrawer ? "min(680px, calc(100vw - 24px))" : "min(368px, calc(100vw - 24px))",
        }}
        className="fixed z-[95] bg-white border border-stone-200/95 rounded-2xl shadow-2xl overflow-hidden select-none flex flex-col"
      >
        {Object.entries(remoteStreams).map(([sid, st]) => (
          <RemoteAudioPlayer key={sid} stream={st} muted={speakerMuted} />
        ))}

        {/* Draggable Voice Card Titlebar */}
        <div
          onPointerDown={handleTitlebarPointerDown}
          onPointerMove={handleTitlebarPointerMove}
          onPointerUp={handleTitlebarPointerUp}
          className="px-3.5 py-2 bg-stone-50 border-b border-stone-200/90 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing shrink-0"
        >
          <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
            <GripHorizontal className="w-3.5 h-3.5 text-stone-400 shrink-0" />
            <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
            <span className="font-semibold uppercase tracking-wide text-stone-700 shrink-0">
              Voice Call
            </span>
            <span className="text-stone-300" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-stone-600 shrink-0">
              {stage === "CONNECTING" ? "Connecting" : formatClockDuration(elapsedSec)}
            </span>
            {(isRecording || roomState?.recording?.active) && (
              <>
                <span className="text-stone-300" aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-rose-600 font-semibold font-mono tabular-nums shrink-0">
                  <Circle className="w-2 h-2 fill-rose-600 text-rose-600" />
                  REC {formatClockDuration(recordingSec)}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <SignalBars
              level={overallQuality.level}
              rttMs={overallQuality.rttMs}
              packetLossPct={overallQuality.packetLossPct}
              compact
            />
            <button
              type="button"
              onClick={() => onChangeWindowMode("MINIMIZED")}
              className="h-6 w-6 rounded-md inline-flex items-center justify-center text-stone-600 hover:bg-stone-200/70 hover:text-stone-900 cursor-pointer transition-colors"
              title="Minimize"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {(reconnecting || !isSocketConnected) && (
          <div className="px-3.5 py-1.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-[11px] text-amber-900">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <RefreshCw className="w-3 h-3 animate-spin text-amber-700" />
              Reconnecting audio...
            </span>
          </div>
        )}

        <div className="flex flex-1 min-h-0">
          {/* Voice Call Main Card */}
          <div className="w-full sm:w-[366px] shrink-0 p-5 flex flex-col justify-between gap-4 bg-white">
            <div className="flex flex-col items-center text-center pt-1">
              <UserAvatar
                src={remotePeer?.avatarUrl || session.peerProfile?.avatarUrl}
                name={peerName}
                username={peerUsername}
                size="2xl"
                rounded="2xl"
                className={cn(
                  "w-16 h-16 shadow-sm transition-all",
                  isPeerSpeaking && "ring-2 ring-emerald-500 ring-offset-2",
                )}
                fallbackClassName="bg-stone-900 text-white border-stone-800"
              />
              <h3 className="mt-3 text-sm font-bold text-stone-900 truncate max-w-full">
                {peerName}
              </h3>
              <p className="text-[11.5px] text-stone-500 mt-0.5 truncate max-w-full">
                {peerUsername ? `@${peerUsername}` : ""}
                {peerUsername && peerDept ? " · " : ""}
                {peerDept}
              </p>
              <div className="mt-2 inline-flex items-center gap-2 text-[11px] font-medium text-stone-600">
                <span
                  className={cn(
                    "font-semibold",
                    isConnectedVoice ? "text-emerald-700" : "text-stone-600",
                  )}
                >
                  {stage === "CONNECTING"
                    ? "Joining audio channel..."
                    : isConnectedVoice
                      ? "Audio Connected"
                      : "Waiting for peer audio..."}
                </span>
                {remotePeer && !remotePeer.audioEnabled && (
                  <>
                    <span className="text-stone-300" aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-rose-600">
                      <MicOff className="w-3 h-3" /> Peer muted
                    </span>
                  </>
                )}
              </div>
              {mediaNotice && (
                <p className="mt-1.5 text-[10.5px] text-amber-700">{mediaNotice}</p>
              )}
            </div>

            {/* Subtle mic selector & live local voice activity bar */}
            <div className="space-y-2 pt-2 border-t border-stone-100">
              <div className="flex items-center justify-between gap-2 text-[10.5px] text-stone-500">
                <span className="inline-flex items-center gap-1.5">
                  <Mic className={cn("w-3 h-3", isLocalSpeaking ? "text-emerald-600" : "text-stone-400")} />
                  {audioEnabled ? "Your Mic Active" : "Your Mic Muted"}
                </span>
                <span className="font-mono tabular-nums">{micLevel}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-stone-100 overflow-hidden">
                <div
                  className={cn(
                    "h-full transition-all duration-75 rounded-full",
                    audioEnabled ? "bg-emerald-600" : "bg-stone-300",
                  )}
                  style={{ width: `${audioEnabled ? micLevel : 0}%` }}
                />
              </div>
              {audioInputs.length > 1 && (
                <select
                  value={selectedAudioId}
                  onChange={(e) => {
                    setSelectedAudioId(e.target.value);
                    acquireLocalMedia(e.target.value, undefined, noiseSuppression);
                  }}
                  className="w-full h-7 px-2 rounded-lg border border-stone-200 bg-stone-50 text-[11px] text-stone-700 focus:outline-none"
                >
                  {audioInputs.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `Microphone ${i + 1}`}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Voice Call Control Ribbon */}
            <div className="pt-2 border-t border-stone-100 flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={toggleMic}
                className={cn(
                  "h-9 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0",
                  audioEnabled
                    ? "bg-stone-100 hover:bg-stone-200 text-stone-800"
                    : "bg-rose-600 hover:bg-rose-700 text-white",
                )}
                title={audioEnabled ? "Mute mic" : "Unmute mic"}
              >
                {audioEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                <span>{audioEnabled ? "Mute" : "Muted"}</span>
              </button>

              <button
                type="button"
                onClick={() => setSpeakerMuted((m) => !m)}
                className={cn(
                  "h-9 w-9 rounded-xl inline-flex items-center justify-center cursor-pointer transition-colors shrink-0",
                  speakerMuted
                    ? "bg-rose-600 hover:bg-rose-700 text-white"
                    : "bg-stone-100 hover:bg-stone-200 text-stone-700",
                )}
                title={speakerMuted ? "Unmute speaker" : "Mute speaker"}
              >
                {speakerMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={isRecording ? stopRecording : startRecording}
                disabled={uploadingRecording}
                className={cn(
                  "h-9 w-9 rounded-xl inline-flex items-center justify-center cursor-pointer transition-colors shrink-0",
                  isRecording
                    ? "bg-rose-600 hover:bg-rose-700 text-white"
                    : "bg-stone-100 hover:bg-stone-200 text-stone-700",
                )}
                title={isRecording ? "Stop recording (Minutes)" : "Record audio for optional Minutes"}
              >
                {isRecording ? (
                  <Square className="w-3 h-3 fill-white" />
                ) : (
                  <Circle className="w-3 h-3 text-rose-600 fill-rose-600" />
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  setDrawerTab((d) => (d === "TRANSCRIPT" ? null : "TRANSCRIPT"))
                }
                className={cn(
                  "h-9 w-9 rounded-xl inline-flex items-center justify-center cursor-pointer transition-colors shrink-0",
                  drawerTab === "TRANSCRIPT"
                    ? "bg-stone-900 text-white"
                    : "bg-stone-100 hover:bg-stone-200 text-stone-700",
                )}
                title="Optional Notes & Minutes"
              >
                <FileText className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleLeaveOrClose}
                className="h-9 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 shadow-xs"
                title="End call"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span>End</span>
              </button>
            </div>
          </div>

          {/* Optional Minutes / Notes Drawer beside Voice Call Card */}
          {drawerTab === "TRANSCRIPT" && (
            <div className="hidden sm:flex flex-1 flex-col border-l border-stone-200 bg-stone-50/40 max-h-[340px]">
              <div className="px-3 py-2 bg-stone-50 border-b border-stone-200 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-stone-800">
                  Optional Call Notes (Minutes)
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={toggleLiveCaptions}
                    className={cn(
                      "px-2 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer",
                      captionsEnabled ? "bg-stone-900 text-white" : "bg-white border border-stone-200 text-stone-600",
                    )}
                  >
                    {captionsEnabled ? "Captions On" : "Captions"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerTab(null)}
                    className="p-0.5 rounded text-stone-400 hover:text-stone-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {liveTranscript.length === 0 ? (
                  <div className="py-8 text-center text-xs text-stone-400">
                    Add call notes or enable recording to save optional Minutes.
                  </div>
                ) : (
                  liveTranscript.map((seg) => (
                    <div key={seg.id} className="p-2 rounded-xl bg-white border border-stone-200/80">
                      <div className="flex items-center justify-between text-[10px] text-stone-400">
                        <span className="font-semibold text-stone-800">{seg.speakerName}</span>
                        <span className="font-mono tabular-nums">{formatClockDuration(seg.startSec)}</span>
                      </div>
                      <p className="text-xs text-stone-700 mt-0.5">{seg.text}</p>
                    </div>
                  ))
                )}
              </div>
              <form
                onSubmit={handleAddManualTranscriptNote}
                className="p-2.5 bg-white border-t border-stone-200 flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={manualNoteInput}
                  onChange={(e) => setManualNoteInput(e.target.value)}
                  placeholder="Add optional call note..."
                  className="flex-1 h-8 px-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-900 focus:outline-none"
                />
                <button
                  type="submit"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-xl bg-stone-900 hover:bg-stone-800 text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // MINIMIZED FLOATING DOCK (PERSISTS ACROSS ALL ERP PAGES)
  // =========================================================================
  if (windowMode === "MINIMIZED") {
    const remotePeers = (roomState?.peers || []).filter((p) => p.socketId !== socket?.id);
    const totalCount = 1 + remotePeers.length;
    return (
      <div
        ref={windowRootRef}
        className="fixed bottom-4 right-4 z-[95] w-[340px] sm:w-[390px] bg-white border border-stone-200/90 rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 bg-white">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={cn(
                  "text-[10px] font-semibold uppercase tracking-wide shrink-0",
                  stage === "IN_CALL"
                    ? reconnecting
                      ? "text-amber-700"
                      : "text-emerald-700"
                    : "text-stone-500",
                )}
              >
                {stage === "IN_CALL"
                  ? reconnecting
                    ? "Reconnecting"
                    : "Live"
                  : stage === "CONNECTING"
                    ? "Connecting"
                    : stage === "WAITING"
                      ? "Waiting"
                      : "Lobby"}
              </span>
              <span className="text-stone-300" aria-hidden="true">
                ·
              </span>
              <span className="text-xs font-bold text-stone-900 truncate">
                {activeMeeting.title}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-stone-500 mt-0.5">
              {!isDirectSession && <span>{activeMeeting.room_code}</span>}
              {stage === "IN_CALL" && (
                <>
                  {!isDirectSession && <span>·</span>}
                  <span>{formatClockDuration(elapsedSec)}</span>
                  <span>·</span>
                  <span>{totalCount} online</span>
                  <SignalBars
                    level={overallQuality.level}
                    rttMs={overallQuality.rttMs}
                    packetLossPct={overallQuality.packetLossPct}
                    fps={overallQuality.fps}
                    compact
                  />
                  {overallQuality.rttMs !== null && overallQuality.rttMs !== undefined && (
                    <span>{Math.round(overallQuality.rttMs)}ms</span>
                  )}
                </>
              )}
              {canAdmitWaiting && roomState && roomState.waitingRoom.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChangeWindowMode("FLOATING")}
                  className="text-amber-700 font-sans font-semibold hover:underline cursor-pointer"
                >
                  · {roomState.waitingRoom.length} waiting
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={toggleMic}
              className={cn(
                "h-7 w-7 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors",
                audioEnabled
                  ? "bg-stone-100 hover:bg-stone-200 text-stone-700"
                  : "bg-rose-600 hover:bg-rose-700 text-white",
              )}
              title={audioEnabled ? "Mute" : "Unmute"}
            >
              {audioEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={toggleCam}
              className={cn(
                "h-7 w-7 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors",
                videoEnabled
                  ? "bg-stone-100 hover:bg-stone-200 text-stone-700"
                  : "bg-rose-600 hover:bg-rose-700 text-white",
              )}
              title={videoEnabled ? "Turn camera off" : "Turn camera on"}
            >
              {videoEnabled ? <Video className="w-3.5 h-3.5" /> : <VideoOff className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => onChangeWindowMode("FLOATING")}
              className="h-7 w-7 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 inline-flex items-center justify-center cursor-pointer"
              title="Restore floating window"
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={enterFullscreenMode}
              className="h-7 w-7 rounded-lg bg-stone-900 hover:bg-stone-800 text-white inline-flex items-center justify-center cursor-pointer"
              title="Fullscreen (1 monitor)"
            >
              <Expand className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleLeaveOrClose}
              className="h-7 w-7 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white inline-flex items-center justify-center cursor-pointer transition-colors"
              title={isDirectSession ? "End call" : "Leave & close"}
            >
              <PhoneOff className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // FLOATING / FULLSCREEN WINDOW CONTAINER GEOMETRY
  // =========================================================================
  const isFullscreen = windowMode === "FULLSCREEN";
  const audioInputs = devices.filter((d) => d.kind === "audioinput");
  const videoInputs = devices.filter((d) => d.kind === "videoinput");
  const remotePeers = (roomState?.peers || []).filter((p) => p.socketId !== socket?.id);
  const effectiveSpotlight = roomState?.spotlightUsername || localSpotlight;
  const totalParticipants = 1 + remotePeers.length;

  const gridColsClass =
    totalParticipants <= 1
      ? "grid-cols-1"
      : totalParticipants === 2
        ? "grid-cols-1 md:grid-cols-2"
        : totalParticipants <= 4
          ? "grid-cols-2"
          : "grid-cols-2 lg:grid-cols-3";

  const latestCaption = liveTranscript[liveTranscript.length - 1];

  return (
    <div
      ref={windowRootRef}
      style={
        isFullscreen
          ? undefined
          : {
              left: `${position.x}px`,
              top: `${position.y}px`,
              width: isWideFloat ? "min(1160px, calc(100vw - 24px))" : "min(980px, calc(100vw - 24px))",
              height: isWideFloat ? "min(740px, calc(100vh - 28px))" : "min(640px, calc(100vh - 28px))",
            }
      }
      className={cn(
        "fixed flex flex-col bg-white overflow-hidden select-none",
        isFullscreen
          ? "inset-0 z-[100] w-screen h-screen rounded-none border-0"
          : "z-[95] rounded-2xl border border-stone-300/90 shadow-2xl",
      )}
    >
      {/* GLOBAL WINDOW TITLEBAR (DRAGGABLE IN FLOATING MODE + FULLSCREEN / MINIMIZE CONTROLS) */}
      <div
        onPointerDown={handleTitlebarPointerDown}
        onPointerMove={handleTitlebarPointerMove}
        onPointerUp={handleTitlebarPointerUp}
        className={cn(
          "px-3.5 py-2 bg-stone-50 border-b border-stone-200/90 flex items-center justify-between gap-2 shrink-0",
          !isFullscreen && "cursor-grab active:cursor-grabbing",
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          {!isFullscreen && <GripHorizontal className="w-4 h-4 text-stone-400 shrink-0" />}
          <span className="text-[11px] font-semibold uppercase tracking-wide text-stone-500 shrink-0">
            {isDirectVideoCall
              ? "Direct Meeting"
              : stage === "LOBBY"
                ? "Lobby Room"
                : stage === "WAITING"
                  ? "Waiting Room"
                  : stage === "CONNECTING"
                    ? "Connecting"
                    : "Live Meeting"}
          </span>
          <span className="text-stone-300" aria-hidden="true">
            ·
          </span>
          <span className="text-xs font-bold text-stone-900 truncate">
            {isDirectVideoCall && session.peerProfile?.name
              ? session.peerProfile.name
              : activeMeeting.title}
          </span>
          {!isDirectSession && (
            <>
              <button
                type="button"
                onClick={handleCopyCode}
                className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-stone-200 text-[10.5px] font-mono font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer shrink-0"
                title="Copy room code"
              >
                {copiedCode ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-stone-400" />}
                {activeMeeting.room_code}
              </button>
              <button
                type="button"
                onClick={() =>
                  openShareModal({
                    type: "MEETING",
                    id: activeMeeting.room_code,
                    title: activeMeeting.title,
                    roomCode: activeMeeting.room_code,
                    meetingId: activeMeeting.id,
                    hostName: activeMeeting.host_username,
                    department: activeMeeting.department,
                    meetingStatus: stage === "IN_CALL" ? "LIVE" : activeMeeting.status,
                    participantCount: totalParticipants || activeMeeting.participants?.length || 1,
                    linkedDocCount: activeMeeting.entity_links?.length || 0,
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-stone-200 text-[10.5px] font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer shrink-0"
                title="Share meeting invite to Chat or Department"
              >
                <Share2 className="w-3 h-3 text-stone-500" />
                <span className="hidden sm:inline">Share</span>
              </button>
              <span className="hidden md:inline-flex text-[10.5px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-stone-200/80 text-stone-800 shrink-0">
                {myLiveRole === "CO_HOST" ? "Co-Host" : myLiveRole === "HOST" ? "Host" : "Participant"}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {stage === "IN_CALL" && (
            <div className="hidden sm:inline-flex items-center gap-2.5 h-7 px-2.5 rounded-lg bg-white border border-stone-200 text-[11px] font-mono tabular-nums text-stone-700">
              {(isRecording || roomState?.recording?.active) && (
                <span className="inline-flex items-center gap-1 text-rose-600 font-semibold">
                  <Circle className="w-2 h-2 fill-rose-600 text-rose-600" />
                  REC {formatClockDuration(recordingSec)}
                </span>
              )}
              {uploadingRecording && <span className="text-stone-500">Saving...</span>}
              <SignalBars
                level={overallQuality.level}
                rttMs={overallQuality.rttMs}
                packetLossPct={overallQuality.packetLossPct}
                fps={overallQuality.fps}
              />
              <span className="text-stone-300">|</span>
              <span>{formatClockDuration(elapsedSec)}</span>
              <span className="text-stone-300">|</span>
              <span className="inline-flex items-center gap-1">
                <Users className="w-3 h-3 text-stone-400" />
                {totalParticipants}
              </span>
            </div>
          )}

          {/* Window Mode Cluster */}
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-stone-200/70 border border-stone-200">
            <button
              type="button"
              onClick={() => exitFullscreenToMode("MINIMIZED")}
              className="h-6 w-6 rounded-md inline-flex items-center justify-center text-stone-600 hover:bg-white hover:text-stone-900 cursor-pointer transition-colors"
              title="Minimize to corner dock"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>

            {!isFullscreen && (
              <button
                type="button"
                onClick={() => setIsWideFloat((w) => !w)}
                className="hidden lg:inline-flex h-6 px-1.5 rounded-md items-center justify-center text-[10px] font-semibold text-stone-600 hover:bg-white hover:text-stone-900 cursor-pointer transition-colors"
                title={isWideFloat ? "Standard window size" : "Wide window size"}
              >
                {isWideFloat ? "Std" : "Wide"}
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                isFullscreen ? exitFullscreenToMode("FLOATING") : enterFullscreenMode()
              }
              className={cn(
                "h-6 px-2 rounded-md inline-flex items-center gap-1 text-[10.5px] font-semibold cursor-pointer transition-colors",
                isFullscreen
                  ? "bg-stone-900 text-white"
                  : "text-stone-700 hover:bg-white hover:text-stone-900",
              )}
              title={isFullscreen ? "Exit fullscreen" : "Fullscreen (Full 1 Monitor)"}
            >
              {isFullscreen ? <Shrink className="w-3 h-3" /> : <Expand className="w-3 h-3" />}
              <span className="hidden sm:inline">{isFullscreen ? "Float" : "Fullscreen"}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleLeaveOrClose}
            className="h-7 w-7 rounded-lg inline-flex items-center justify-center text-stone-500 hover:bg-rose-600 hover:text-white cursor-pointer transition-colors"
            title="Close meeting window"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* RECONNECTION STATUS STRIP */}
      {(reconnecting || !isSocketConnected) && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-xs text-amber-900 shrink-0">
          <span className="inline-flex items-center gap-2 font-medium">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-700" />
            Connection interrupted — attempting automatic reconnect...
          </span>
          <WifiOff className="w-3.5 h-3.5 text-amber-700" />
        </div>
      )}

      {/* =================================================================== */}
      {/* DIRECT CALL / DIRECT VIDEO AUTO-CONNECTING VIEW                     */}
      {/* =================================================================== */}
      {stage === "CONNECTING" && (
        <div className="flex-1 bg-white flex flex-col items-center justify-center p-8 text-center space-y-4">
          <UserAvatar
            src={session.peerProfile?.avatarUrl}
            name={session.peerProfile?.name || activeMeeting.title}
            username={session.peerProfile?.username}
            size="xl"
            rounded="2xl"
            className="w-14 h-14 shadow-sm"
            fallbackClassName="bg-stone-900 text-white border-stone-800"
          />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-stone-900">
              Connecting Direct Video with {session.peerProfile?.name || activeMeeting.title}
            </h3>
            <p className="text-xs text-stone-500">
              Setting up audio and camera stream directly...
            </p>
          </div>
          <Button
            type="button"
            variant="danger"
            size="sm"
            leftIcon={<PhoneOff className="w-3.5 h-3.5" />}
            onClick={handleLeaveOrClose}
          >
            Cancel
          </Button>
        </div>
      )}

      {/* =================================================================== */}
      {/* STAGE 1: FLOATING PRE-JOIN LOBBY WITH DEVICE CHECK & NOISE SUPPRESS */}
      {/* =================================================================== */}
      {stage === "LOBBY" && (
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-stone-50/40 select-text">
          <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: Camera Stage & Quick Hardware Controls */}
            <div className="lg:col-span-7 space-y-3">
              <div className="meeting-video-stage relative aspect-video rounded-2xl overflow-hidden border border-stone-800 flex items-center justify-center">
                <video
                  ref={lobbyVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={cn(
                    "w-full h-full object-cover scale-x-[-1]",
                    (!lobbyDisplayStream ||
                      !videoEnabled ||
                      lobbyDisplayStream.getVideoTracks().length === 0) &&
                      "hidden",
                  )}
                />
                {(!lobbyDisplayStream ||
                  !videoEnabled ||
                  lobbyDisplayStream.getVideoTracks().length === 0) && (
                  <div className="flex flex-col items-center justify-center text-center p-6 pb-14">
                    <UserAvatar
                      src={user?.avatar_url}
                      name={user?.name}
                      username={user?.username}
                      size="2xl"
                      rounded="2xl"
                      className="w-16 h-16 shadow-sm"
                      fallbackClassName="meeting-video-avatar-box border-0 text-xl tracking-wide"
                    />
                    <p className="meeting-video-avatar-name mt-2.5 text-[13px] font-semibold">
                      {user?.name || user?.username}
                    </p>
                    {mediaNotice && (
                      <p className="meeting-video-avatar-dept text-[11px] mt-0.5">{mediaNotice}</p>
                    )}
                  </div>
                )}

                {lobbyDisplayStream &&
                  videoEnabled &&
                  lobbyDisplayStream.getVideoTracks().length > 0 &&
                  showSkeletonGuide &&
                  enablePostureDetection && (
                    <PostureSkeletonOverlay
                      keypoints={vbStatus.posture.keypoints}
                      status={vbStatus.posture.status}
                    />
                  )}

                {lobbyDisplayStream &&
                  videoEnabled &&
                  lobbyDisplayStream.getVideoTracks().length > 0 && (
                    <div className="absolute top-3 right-3 pointer-events-none">
                      <span className="meeting-name-tag px-2.5 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5">
                        <span className="meeting-name-tag-name truncate max-w-[180px]">
                          {user?.name || user?.username}
                        </span>
                        <span className="meeting-name-tag-role text-[11px] font-medium">(You)</span>
                      </span>
                    </div>
                  )}

                {/* Unified Background & Posture Readout inside Lobby Preview */}
                {videoEnabled && (effectiveBgMode !== "NONE" || enablePostureDetection) && (
                  <div className="absolute top-3 left-3 pointer-events-none">
                    <span className="meeting-name-tag inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium">
                      {vbStatus.loading ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : isHostBannerEnforced ? (
                        <Lock className="w-3 h-3 text-amber-400" />
                      ) : effectiveBgMode !== "NONE" ? (
                        <Sparkles className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Activity
                          className={cn(
                            "w-3 h-3",
                            vbStatus.posture.status === "BALANCED"
                              ? "text-emerald-400"
                              : "text-amber-400",
                          )}
                        />
                      )}
                      {vbStatus.loading ? (
                        "Preparing MediaPipe + MMPose..."
                      ) : (
                        <>
                          {effectiveBgMode !== "NONE" && (
                            <span>
                              {isHostBannerEnforced
                                ? "Host Banner"
                                : effectiveBgMode === "BLUR"
                                  ? "Background Blur"
                                  : "Custom Background"}
                            </span>
                          )}
                          {effectiveBgMode !== "NONE" && enablePostureDetection && (
                            <span className="meeting-name-tag-sep" aria-hidden="true">·</span>
                          )}
                          {enablePostureDetection && (
                            <span
                              className={cn(
                                "tabular-nums",
                                vbStatus.posture.status === "BALANCED"
                                  ? "text-emerald-300"
                                  : vbStatus.posture.status === "TILTED" ||
                                      vbStatus.posture.status === "SLOUCHING" ||
                                      vbStatus.posture.status === "OFF_CENTER"
                                    ? "text-amber-300"
                                    : "text-slate-200",
                              )}
                            >
                              {vbStatus.posture.label}
                              {vbStatus.posture.shoulderTiltDeg >= 1 &&
                              vbStatus.posture.status !== "IDLE" &&
                              vbStatus.posture.status !== "UNAVAILABLE"
                                ? ` (${vbStatus.posture.shoulderTiltDeg}°)`
                                : ""}
                            </span>
                          )}
                        </>
                      )}
                    </span>
                  </div>
                )}

                <div className="meeting-stage-toolbar absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={toggleMic}
                    className={cn(
                      "h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
                      audioEnabled
                        ? "bg-stone-800 hover:bg-stone-700 text-white"
                        : "bg-rose-600 hover:bg-rose-700 text-white",
                    )}
                  >
                    {audioEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                    {audioEnabled ? "Mic On" : "Muted"}
                  </button>
                  <button
                    type="button"
                    onClick={toggleCam}
                    className={cn(
                      "h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
                      videoEnabled
                        ? "bg-stone-800 hover:bg-stone-700 text-white"
                        : "bg-rose-600 hover:bg-rose-700 text-white",
                    )}
                  >
                    {videoEnabled ? <Video className="w-3.5 h-3.5" /> : <VideoOff className="w-3.5 h-3.5" />}
                    {videoEnabled ? "Cam On" : "Cam Off"}
                  </button>
                  <button
                    type="button"
                    onClick={toggleNoiseSuppression}
                    className={cn(
                      "h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
                      noiseSuppression
                        ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                        : "bg-stone-800 hover:bg-stone-700 text-stone-200",
                    )}
                    title="Filter background fan, keyboard, and ambient noise"
                  >
                    <AudioWaveform className="w-3.5 h-3.5" />
                    {noiseSuppression ? "Noise Filter On" : "Noise Filter Off"}
                  </button>
                </div>
              </div>

              {/* Device Selectors, Virtual Background Controls, Mic Input Level & Speaker Test */}
              <div className="bg-white border border-stone-200/80 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-stone-900">Device &amp; Background Check</span>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-stone-500">
                      <Wifi className={cn("w-3.5 h-3.5", isSocketConnected ? "text-emerald-600" : "text-amber-600")} />
                      {isSocketConnected ? "Signaling Ready" : "Connecting..."}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      leftIcon={<Volume2 className="w-3 h-3" />}
                      onClick={handleTestSpeaker}
                      disabled={testingSpeaker}
                    >
                      {testingSpeaker ? "Playing..." : "Test Audio"}
                    </Button>
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] font-medium text-stone-500 w-14 shrink-0">Mic Level</span>
                  <div className="flex-1 h-1.5 bg-stone-100 rounded-full overflow-hidden">
                    <div
                      className={cn(
                        "h-full transition-all duration-75",
                        micLevel > 75 ? "bg-emerald-600" : "bg-stone-800",
                      )}
                      style={{ width: `${micLevel}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-stone-500 w-8 text-right">
                    {micLevel}%
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[10.5px] font-semibold text-stone-500">Microphone</label>
                    <select
                      value={selectedAudioId}
                      onChange={(e) => {
                        setSelectedAudioId(e.target.value);
                        acquireLocalMedia(e.target.value, selectedVideoId || undefined);
                      }}
                      className="w-full h-8 px-2.5 rounded-xl bg-white border border-stone-200 text-xs text-stone-700"
                    >
                      <option value="">Default Microphone</option>
                      {audioInputs.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || `Mic ${d.deviceId.slice(0, 6)}`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10.5px] font-semibold text-stone-500">Camera</label>
                    <select
                      value={selectedVideoId}
                      onChange={(e) => {
                        setSelectedVideoId(e.target.value);
                        acquireLocalMedia(selectedAudioId || undefined, e.target.value);
                      }}
                      className="w-full h-8 px-2.5 rounded-xl bg-white border border-stone-200 text-xs text-stone-700"
                    >
                      <option value="">Default Camera</option>
                      {videoInputs.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || `Cam ${d.deviceId.slice(0, 6)}`}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Unified Background & Posture Control Strip (MediaPipe Primary + MMPose Secondary) */}
                <div className="pt-2.5 border-t border-stone-100 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold text-stone-600 inline-flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3 text-stone-400" />
                      Background &amp; Posture Vision
                    </span>
                    {vbStatus.loading && (
                      <span className="text-[10.5px] text-stone-400 inline-flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Initializing MediaPipe + MMPose...
                      </span>
                    )}
                    {!vbStatus.loading && vbStatus.engine !== "IDLE" && (
                      <span className="text-[10.5px] font-mono tabular-nums text-emerald-700">
                        {vbStatus.compositor === "WebGL2" ? "WebGL2" : "Canvas2D"}
                        {vbStatus.resolutionLabel ? ` · ${vbStatus.resolutionLabel}` : ""}
                        {vbStatus.fps && vbStatus.fps > 0 ? ` · ${vbStatus.fps}fps` : ""}
                      </span>
                    )}
                  </div>

                  {isHostBannerEnforced ? (
                    <div className="flex items-center gap-2.5 p-2 rounded-xl bg-stone-50 border border-stone-200/80">
                      {bannerSrc && (
                        <img
                          src={bannerSrc}
                          alt="Host room banner"
                          className="w-14 h-9 rounded-lg object-cover border border-stone-200 shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-semibold text-stone-900 flex items-center gap-1">
                          <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                          Host Room Banner enforced as background
                        </div>
                        <p className="text-[10.5px] text-stone-500 mt-0.5">
                          Automatically applied when camera is on. Turn camera off anytime to show your avatar.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setUserBgMode("NONE")}
                        className={cn(
                          "h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border cursor-pointer transition-colors",
                          userBgMode === "NONE"
                            ? "bg-stone-900 text-white border-stone-900"
                            : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
                        )}
                      >
                        <Ban className="w-3 h-3" />
                        None
                      </button>
                      <button
                        type="button"
                        onClick={() => setUserBgMode("BLUR")}
                        className={cn(
                          "h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border cursor-pointer transition-colors",
                          userBgMode === "BLUR"
                            ? "bg-stone-900 text-white border-stone-900"
                            : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
                        )}
                      >
                        <Sparkles className="w-3 h-3" />
                        Blur
                      </button>
                      <button
                        type="button"
                        onClick={() => bgFileInputRef.current?.click()}
                        className={cn(
                          "h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border cursor-pointer transition-colors",
                          userBgMode === "IMAGE"
                            ? "bg-stone-900 text-white border-stone-900"
                            : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
                        )}
                      >
                        <Upload className="w-3 h-3" />
                        {customBgUrl ? "Change Image" : "Upload Image"}
                      </button>
                      {customBgUrl && (
                        <div className="inline-flex items-center gap-1.5 pl-1">
                          <img
                            src={customBgUrl}
                            alt="Custom background"
                            className="w-8 h-6 rounded object-cover border border-stone-200"
                          />
                          <button
                            type="button"
                            onClick={handleClearCustomBg}
                            className="text-[10.5px] font-medium text-stone-500 hover:text-rose-600 cursor-pointer"
                            title="Remove custom image"
                          >
                            Clear
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-1 space-y-1.5">
                    {effectiveBgMode !== "NONE" && (
                      <label className="flex items-center gap-2 text-[11px] text-stone-600 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={preserveHeldItems}
                          onChange={(e) => setPreserveHeldItems(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-stone-300 accent-stone-900 cursor-pointer"
                        />
                        <span>Keep held items visible (anchored by hand pose)</span>
                      </label>
                    )}

                    <label className="flex items-center gap-2 text-[11px] text-stone-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={enablePostureDetection}
                        onChange={(e) => setEnablePostureDetection(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-stone-300 accent-stone-900 cursor-pointer"
                      />
                      <span>Detect sitting posture (MMPose)</span>
                    </label>

                    {enablePostureDetection && (
                      <div className="pl-5 flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-1.5 text-[10.5px] text-stone-500 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={showSkeletonGuide}
                            onChange={(e) => setShowSkeletonGuide(e.target.checked)}
                            className="h-3 w-3 rounded border-stone-300 accent-stone-900 cursor-pointer"
                          />
                          <span>Show local alignment guide</span>
                        </label>
                        {vbStatus.posture.status !== "IDLE" && (
                          <span
                            className={cn(
                              "text-[10.5px] font-medium tabular-nums",
                              vbStatus.posture.status === "BALANCED"
                                ? "text-emerald-700"
                                : "text-amber-700",
                            )}
                            title={vbStatus.posture.hint}
                          >
                            {vbStatus.posture.label} · {vbStatus.posture.shoulderTiltDeg}°
                          </span>
                        )}
                      </div>
                    )}

                    <div className="pt-1 flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-medium text-stone-500">
                        Render Quality (Target 30 FPS)
                      </span>
                      <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-stone-100 border border-stone-200/80">
                        {(
                          [
                            { id: "AUTO", label: "Auto" },
                            { id: "PERFORMANCE_540P", label: "540p" },
                            { id: "HD_720P", label: "720p" },
                          ] as const
                        ).map((q) => (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => setQualityPreset(q.id)}
                            className={cn(
                              "h-5 px-2 rounded-md text-[10px] font-semibold cursor-pointer transition-colors",
                              qualityPreset === q.id
                                ? "bg-stone-900 text-white"
                                : "text-stone-600 hover:text-stone-900",
                            )}
                          >
                            {q.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Verified Room Summary & Enter Call CTA */}
            <div className="lg:col-span-5 bg-white border border-stone-200/80 rounded-2xl overflow-hidden shadow-2xs">
              {bannerSrc ? (
                <div className="meeting-video-stage relative h-36">
                  <img
                    src={bannerSrc}
                    alt={activeMeeting.title}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 p-3.5">
                    <h3 className="text-sm font-bold text-white leading-snug">
                      {activeMeeting.title}
                    </h3>
                    {activeMeeting.subtitle && (
                      <p className="text-xs text-stone-200 mt-0.5 line-clamp-2">
                        {activeMeeting.subtitle}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-stone-50 border-b border-stone-200/80">
                  <h3 className="text-sm font-bold text-stone-900">{activeMeeting.title}</h3>
                  {activeMeeting.subtitle && (
                    <p className="text-xs text-stone-500 mt-0.5">{activeMeeting.subtitle}</p>
                  )}
                </div>
              )}

              <div className="p-4 space-y-3.5">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-100">
                    <div className="text-[10.5px] text-stone-400">Verified Role</div>
                    <div className="font-bold text-stone-900 mt-0.5">
                      {myLiveRole === "CO_HOST"
                        ? "Co-Host"
                        : myLiveRole === "HOST"
                          ? "Host"
                          : "Participant"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-100">
                    <div className="text-[10.5px] text-stone-400">Entry Gate</div>
                    <div className="font-medium text-stone-800 mt-0.5">
                      {session.preview.lobby_enabled ? "Gate 2: Approval" : "Direct Entry"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-100">
                    <div className="text-[10.5px] text-stone-400">Host</div>
                    <div className="font-medium text-stone-800 truncate mt-0.5">
                      {session.preview.host_name}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-100">
                    <div className="text-[10.5px] text-stone-400">Audio Processing</div>
                    <div className="font-medium text-stone-800 mt-0.5">
                      {noiseSuppression ? "Noise Filter Active" : "Standard Mic"}
                    </div>
                  </div>
                </div>

                {session.preview.lobby_enabled && myLiveRole === "PARTICIPANT" && (
                  <p className="text-[11px] text-stone-500 bg-stone-50 border border-stone-200/70 rounded-xl px-3 py-2">
                    Host waiting lobby is enabled. You will be admitted once the Host or Co-Host approves.
                  </p>
                )}

                <div className="space-y-2 pt-1">
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    fullWidth
                    disabled={!isSocketConnected}
                    onClick={handleEnterMeetingFromLobby}
                  >
                    {myLiveRole === "HOST"
                      ? "Enter Meeting as Host"
                      : myLiveRole === "CO_HOST"
                        ? "Enter Meeting as Co-Host"
                        : session.preview.lobby_enabled
                          ? "Request to Enter Room"
                          : "Join Meeting Room"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    fullWidth
                    onClick={handleLeaveOrClose}
                  >
                    Cancel &amp; Close Lobby
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* STAGE 2: WAITING ROOM LOBBY                                         */}
      {/* =================================================================== */}
      {stage === "WAITING" && (
        <div className="flex-1 bg-white flex flex-col items-center justify-center p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-stone-100 border border-stone-200 flex items-center justify-center text-stone-700">
            <Shield className="w-5 h-5" />
          </div>
          <div className="space-y-1.5 max-w-sm">
            <h3 className="text-sm font-bold text-stone-900">
              Waiting for Host or Co-Host Approval
            </h3>
            <p className="text-xs text-stone-500">
              Gate 1 Verified · {activeMeeting.title} ·{" "}
              <span className="font-mono">{activeMeeting.room_code}</span>
            </p>
            <p className="text-[11px] text-stone-400">
              Gate 2 Waiting Lobby is enabled for this room. You will enter automatically once the Host or a Co-Host admits you.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setStage("LOBBY")}
            >
              Back to Device Check
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleLeaveOrClose}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* STAGE 3: ACTIVE LIVE MEETING STUDIO (PPIC-STYLE RIBBON)             */}
      {/* =================================================================== */}
      {stage === "IN_CALL" && (
        <>
          {/* Secondary Layout / Lobby Admission Strip */}
          <div className="px-4 py-2 bg-white border-b border-stone-200/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0 text-xs">
              {activeMeeting.subtitle && (
                <span className="text-stone-500 truncate max-w-[320px]">
                  {activeMeeting.subtitle}
                </span>
              )}
              {roomState?.isLocked && (
                <span className="text-[11px] text-amber-700 font-medium inline-flex items-center gap-1 shrink-0">
                  <Lock className="w-3 h-3" /> Room Locked
                </span>
              )}
              {roomState?.lobbyEnabled && (
                <span className="text-[11px] text-stone-600 font-medium inline-flex items-center gap-1 shrink-0">
                  <Shield className="w-3 h-3 text-amber-600" /> Gate 2 Lobby On
                </span>
              )}
            </div>

            <SegmentedTabs
              size="sm"
              activeId={layoutMode}
              onChange={(val: "GRID" | "SPOTLIGHT") => setLayoutMode(val)}
              items={[
                { id: "GRID", label: "Grid", icon: <LayoutGrid /> },
                { id: "SPOTLIGHT", label: "Spotlight", icon: <Maximize2 /> },
              ]}
            />
          </div>

          {/* Isolated Dark Video Stage + ERP Side Drawer */}
          <div className="flex-1 flex min-h-0 overflow-hidden select-text">
            <div className="meeting-video-stage flex-1 p-3 flex flex-col min-w-0 relative">
              {/* LIVE FLOATING WAITING-GUEST ADMISSION BANNER (HOST & CO-HOST ONLY) */}
              {canAdmitWaiting && roomState && roomState.waitingRoom.length > 0 && (
                <div className="meeting-waiting-card absolute top-3 left-1/2 -translate-x-1/2 z-30 w-[min(540px,calc(100%-24px))] bg-white/95 backdrop-blur-md text-stone-900 border border-stone-200 rounded-2xl shadow-2xl overflow-hidden">
                  <div className="meeting-waiting-card-header px-3.5 py-2 bg-stone-50 border-b border-stone-200/80 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-stone-900">
                      <Shield className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span className="tabular-nums">
                        Waiting Lobby ({roomState.waitingRoom.length})
                      </span>
                    </div>
                    {roomState.waitingRoom.length > 1 && (
                      <button
                        type="button"
                        onClick={handleAdmitAllWaiting}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer transition-colors"
                      >
                        Admit All
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-stone-100 max-h-40 overflow-y-auto">
                    {roomState.waitingRoom.map((w) => (
                      <div
                        key={w.socketId}
                        className="meeting-waiting-card-item px-3.5 py-2 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar
                            src={w.avatarUrl}
                            name={w.displayName}
                            username={w.username}
                            size="sm"
                            rounded="full"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-stone-900 truncate">
                              {w.displayName}
                            </p>
                            <p className="text-[10.5px] text-stone-500 truncate">
                              <span className="font-mono">@{w.username}</span> · {w.department}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleLobbyDecision(w.socketId, false)}
                            className="px-2.5 py-1 rounded-lg border border-stone-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-stone-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <UserX className="w-3 h-3" />
                            Decline
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLobbyDecision(w.socketId, true)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <UserCheck className="w-3 h-3" />
                            Admit
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div
                className={cn(
                  "flex-1 grid gap-2.5 min-h-[240px]",
                  layoutMode === "SPOTLIGHT" && effectiveSpotlight
                    ? "grid-cols-1 lg:grid-cols-4"
                    : gridColsClass,
                )}
              >
                <div
                  className={cn(
                    layoutMode === "SPOTLIGHT" &&
                      effectiveSpotlight === user?.username &&
                      "lg:col-span-3 lg:row-span-2",
                  )}
                >
                  <VideoTile
                    stream={
                      screenSharing && screenStreamRef.current
                        ? screenStreamRef.current
                        : processedPreviewStream || localStream
                    }
                    muted
                    isLocal={!screenSharing}
                    displayName={user?.name || user?.username || "You"}
                    username={user?.username}
                    avatarUrl={user?.avatar_url}
                    department={String(user?.role || "ERP")}
                    role={myLiveRole}
                    audioEnabled={audioEnabled}
                    videoEnabled={videoEnabled || screenSharing}
                    handRaised={handRaised}
                    isSpeaking={Boolean(user?.username && speakingUsers[user.username])}
                    isSpotlight={effectiveSpotlight === user?.username}
                    postureKeypoints={vbStatus.posture.keypoints}
                    postureStatus={vbStatus.posture.status}
                    showPostureSkeleton={!screenSharing && showSkeletonGuide && enablePostureDetection}
                    onClick={() => {
                      setLocalSpotlight((prev) =>
                        prev === user?.username ? null : user?.username || null,
                      );
                      setLayoutMode("SPOTLIGHT");
                    }}
                  />
                </div>

                {remotePeers.map((peer) => (
                  <div
                    key={peer.socketId}
                    className={cn(
                      layoutMode === "SPOTLIGHT" &&
                        effectiveSpotlight === peer.username &&
                        "lg:col-span-3 lg:row-span-2",
                    )}
                  >
                    <VideoTile
                      stream={remoteStreams[peer.socketId] || null}
                      displayName={peer.displayName}
                      username={peer.username}
                      avatarUrl={peer.avatarUrl}
                      department={peer.department}
                      role={peer.role}
                      audioEnabled={peer.audioEnabled}
                      videoEnabled={peer.videoEnabled || peer.screenSharing}
                      handRaised={peer.handRaised}
                      isSpeaking={Boolean(speakingUsers[peer.username])}
                      isSpotlight={effectiveSpotlight === peer.username}
                      quality={peerQualityMap[peer.socketId]}
                      onClick={() => {
                        setLocalSpotlight((prev) =>
                          prev === peer.username ? null : peer.username,
                        );
                        setLayoutMode("SPOTLIGHT");
                      }}
                    />
                  </div>
                ))}
              </div>

              {(captionsEnabled || interimCaption || latestCaption) && (
                <div className="meeting-stage-caption mt-2 px-4 py-2 rounded-lg text-center max-w-3xl mx-auto w-full">
                  {interimCaption ? (
                    <p className="meeting-stage-caption-speaker text-xs italic">{interimCaption}</p>
                  ) : latestCaption ? (
                    <p className="meeting-stage-caption-text text-xs leading-relaxed">
                      <span className="meeting-stage-caption-speaker font-semibold mr-1.5">
                        {latestCaption.speakerName}:
                      </span>
                      {latestCaption.text}
                    </p>
                  ) : (
                    <p className="meeting-stage-caption-speaker text-[11px]">Listening...</p>
                  )}
                </div>
              )}
            </div>

            {/* Side Drawer */}
            {drawerTab && (
              <div className="w-72 sm:w-80 lg:w-96 bg-white text-stone-900 border-l border-stone-200 flex flex-col shrink-0">
                <div className="p-2 bg-stone-50/80 border-b border-stone-200 flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1 overflow-x-auto">
                    {(
                      [
                        { id: "CHAT", label: "Chat" },
                        { id: "TRANSCRIPT", label: "Notes" },
                        { id: "PEOPLE", label: "People" },
                        { id: "DOCS", label: "Docs" },
                        { id: "AGENDA", label: "Agenda" },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setDrawerTab(t.id)}
                        className={cn(
                          "px-2 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors",
                          drawerTab === t.id
                            ? "bg-white text-stone-900 shadow-2xs border border-stone-200/80"
                            : "text-stone-500 hover:text-stone-900",
                        )}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDrawerTab(null)}
                    className="p-1 rounded-lg text-stone-400 hover:text-stone-700 cursor-pointer shrink-0"
                    title="Close panel"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {drawerTab === "CHAT" && (
                  <>
                    <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-stone-50/30">
                      {inCallMessages.length === 0 ? (
                        <div className="py-10 text-center text-xs text-stone-400">
                          No messages yet.
                        </div>
                      ) : (
                        inCallMessages.map((m) => {
                          const sharedMatch = (m.content || "").match(
                            /🔗 \*Shared Resource: (.*?)\* \((NTP|PROJECT|PR|PO|QUOTATION|INVOICE|GRN|WO|REQ)\) #([^\n\r|]+)(?:\s*\|META:(\{.*\}))?/s,
                          );
                          let cleanText = m.content || "";
                          let card: {
                            title: string;
                            type: string;
                            id: string;
                            status?: string;
                            partnerName?: string;
                            url?: string;
                          } | null = null;
                          if (sharedMatch) {
                            const [fullMatch, rawTitle, rawType, rawId, rawMeta] = sharedMatch;
                            cleanText = cleanText.replace(fullMatch, "").trim();
                            let meta: any = {};
                            if (rawMeta) {
                              try {
                                meta = JSON.parse(rawMeta);
                              } catch {}
                            }
                            const docId = rawId.trim();
                            const fallbackUrl =
                              rawType === "NTP" || rawType === "PROJECT"
                                ? `/quotations?tab=ntp&ntp_id=${encodeURIComponent(docId)}`
                                : rawType === "PR"
                                  ? `/engineering?tab=pr&highlight=${encodeURIComponent(docId)}`
                                  : rawType === "PO"
                                    ? `/procurement?tab=po&highlight=${encodeURIComponent(docId)}`
                                    : rawType === "QUOTATION"
                                      ? `/quotations?highlight=${encodeURIComponent(docId)}`
                                      : rawType === "INVOICE"
                                        ? `/invoices?highlight=${encodeURIComponent(docId)}`
                                        : "/erp";
                            card = {
                              title: rawTitle,
                              type: rawType,
                              id: docId,
                              status: meta.status,
                              partnerName: meta.partnerName,
                              url: meta.url || fallbackUrl,
                            };
                          }

                          return (
                            <div
                              key={m.id}
                              className="p-2.5 rounded-xl bg-white border border-stone-200/80 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-[10.5px] text-stone-400">
                                <span className="inline-flex items-center gap-1.5 min-w-0">
                                  <UserAvatar
                                    src={
                                      m.senderAvatarUrl ||
                                      (roomState?.peers || []).find((p) => p.username === m.senderUsername)?.avatarUrl ||
                                      (m.senderUsername === user?.username ? user?.avatar_url : null)
                                    }
                                    name={m.senderName}
                                    username={m.senderUsername}
                                    size="xs"
                                    rounded="full"
                                  />
                                  <span className="font-semibold text-stone-800 truncate">{m.senderName}</span>
                                </span>
                                <span className="shrink-0">{m.department}</span>
                              </div>
                              {cleanText && (
                                <p className="text-xs text-stone-700 whitespace-pre-wrap">
                                  {cleanText}
                                </p>
                              )}
                              {card && (
                                <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200/90 space-y-1.5">
                                  <div className="flex items-center justify-between gap-1.5 text-[10px] text-stone-500">
                                    <span className="font-mono font-semibold text-stone-700 truncate">
                                      {card.type} · #{card.id}
                                    </span>
                                    {card.status && (
                                      <span className="font-semibold uppercase text-stone-600 shrink-0">
                                        {card.status}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-xs font-semibold text-stone-900 leading-snug">
                                    {card.title}
                                  </div>
                                  {card.partnerName && (
                                    <div className="text-[10.5px] text-stone-500 truncate">
                                      {card.partnerName}
                                    </div>
                                  )}
                                  <div className="flex items-center gap-1.5 pt-1">
                                    <button
                                      type="button"
                                      onClick={() => setDrawerTab("DOCS")}
                                      className="h-6 px-2 rounded-md bg-white border border-stone-200 hover:bg-stone-100 text-[10.5px] font-semibold text-stone-700 inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <Link2 className="w-3 h-3" />
                                      View in Docs
                                    </button>
                                    {card.url && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (isFullscreen) exitFullscreenToMode("FLOATING");
                                          navigate(card.url!);
                                        }}
                                        className="h-6 px-2 rounded-md bg-stone-900 hover:bg-stone-800 text-[10.5px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <ExternalLink className="w-3 h-3" />
                                        Open Module
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                    <form
                      onSubmit={handleSendInCallChat}
                      className="p-2.5 bg-white border-t border-stone-200 flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        placeholder="Message..."
                        className="flex-1 h-8 px-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-900 focus:outline-none focus:bg-white focus:border-stone-400"
                      />
                      <button
                        type="submit"
                        className="h-8 w-8 inline-flex items-center justify-center rounded-xl bg-stone-900 hover:bg-stone-800 text-white cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  </>
                )}

                {drawerTab === "TRANSCRIPT" && (
                  <>
                    <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-stone-50/30">
                      {liveTranscript.length === 0 ? (
                        <div className="py-10 text-center text-xs text-stone-400">
                          No notes yet.
                        </div>
                      ) : (
                        liveTranscript.map((seg) => (
                          <div
                            key={seg.id}
                            className="p-2.5 rounded-xl bg-white border border-stone-200/80"
                          >
                            <div className="flex items-center justify-between text-[10.5px]">
                              <span className="font-semibold text-stone-800">
                                {seg.speakerName}
                              </span>
                              <span className="font-mono tabular-nums text-stone-400">
                                {formatClockDuration(seg.startSec)}
                              </span>
                            </div>
                            <p className="text-xs text-stone-700 mt-0.5">{seg.text}</p>
                          </div>
                        ))
                      )}
                    </div>
                    <form
                      onSubmit={handleAddManualTranscriptNote}
                      className="p-2.5 bg-white border-t border-stone-200 flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={manualNoteInput}
                        onChange={(e) => setManualNoteInput(e.target.value)}
                        placeholder="Add note..."
                        className="flex-1 h-8 px-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-900 focus:outline-none focus:bg-white focus:border-stone-400"
                      />
                      <button
                        type="submit"
                        className="h-8 w-8 inline-flex items-center justify-center rounded-xl bg-stone-900 hover:bg-stone-800 text-white cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  </>
                )}

                {drawerTab === "PEOPLE" && (
                  <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-stone-50/30">
                    {(roomState?.peers || []).map((peer) => {
                      const isSelf = peer.socketId === socket?.id;
                      const isTargetHost = peer.username === roomState?.hostUsername;
                      const canKickTarget =
                        isHostOrCoHost &&
                        !isSelf &&
                        !isTargetHost &&
                        (isPrimaryHost || peer.role !== "CO_HOST");
                      const canToggleCoHost = isPrimaryHost && !isSelf && !isTargetHost;
                      const q = peerQualityMap[peer.socketId];

                      return (
                        <div
                          key={peer.socketId}
                          className="p-2.5 rounded-xl bg-white border border-stone-200/80 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <UserAvatar
                                src={peer.avatarUrl || (isSelf ? user?.avatar_url : null)}
                                name={peer.displayName}
                                username={peer.username}
                                size="sm"
                                rounded="full"
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-stone-900 truncate">
                                  {peer.displayName} {isSelf ? "(You)" : ""}
                                </div>
                                <div className="text-[10.5px] text-stone-500">
                                  {peer.department} ·{" "}
                                  {peer.role === "CO_HOST"
                                    ? "Co-Host"
                                    : peer.role === "HOST"
                                      ? "Host"
                                      : "Participant"}
                                </div>
                              </div>
                            </div>
                            {!isSelf && q && (
                              <SignalBars
                                level={q.level}
                                rttMs={q.rttMs}
                                packetLossPct={q.packetLossPct}
                                compact
                              />
                            )}
                          </div>

                          {isHostOrCoHost && !isSelf && (
                            <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-stone-100">
                              <button
                                type="button"
                                onClick={() => handleModerate("MUTE_USER", peer.socketId)}
                                className="h-6 px-2 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                title="Mute participant"
                              >
                                <VolumeX className="w-3 h-3" />
                                Mute
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleModerate("SPOTLIGHT", undefined, peer.username)
                                }
                                className="h-6 px-2 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                title="Spotlight participant"
                              >
                                <Maximize2 className="w-3 h-3" />
                                Pin
                              </button>
                              {canToggleCoHost && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleModerate(
                                      peer.role === "CO_HOST" ? "DEMOTE_COHOST" : "PROMOTE_COHOST",
                                      peer.socketId,
                                    )
                                  }
                                  className={cn(
                                    "h-6 px-2 rounded-lg text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer",
                                    peer.role === "CO_HOST"
                                      ? "bg-amber-100 hover:bg-amber-200 text-amber-900"
                                      : "bg-stone-900 hover:bg-stone-800 text-white",
                                  )}
                                  title={
                                    peer.role === "CO_HOST"
                                      ? "Demote Co-Host"
                                      : "Promote to Co-Host"
                                  }
                                >
                                  {peer.role === "CO_HOST" ? (
                                    <>
                                      <ShieldOff className="w-3 h-3" />
                                      Demote
                                    </>
                                  ) : (
                                    <>
                                      <ShieldCheck className="w-3 h-3" />
                                      Co-Host
                                    </>
                                  )}
                                </button>
                              )}
                              {canKickTarget && (
                                <button
                                  type="button"
                                  onClick={() => handleModerate("KICK_PEER", peer.socketId)}
                                  className="h-6 px-2 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                                  title="Remove from room"
                                >
                                  <UserMinus className="w-3 h-3" />
                                  Remove
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {drawerTab === "DOCS" && (
                  <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-stone-50/30">
                    {!activeMeeting.entity_links?.length ? (
                      <div className="py-10 text-center text-xs text-stone-400">
                        No linked documents.
                      </div>
                    ) : (
                      activeMeeting.entity_links.map((link, idx) => {
                        const t = String(link.entity_type || "").toUpperCase();
                        const docId = String(link.entity_id || "");
                        const docRoute =
                          t === "NTP" || t === "PROJECT"
                            ? `/quotations?tab=ntp&ntp_id=${encodeURIComponent(docId)}`
                            : t === "PR"
                              ? `/engineering?tab=pr&highlight=${encodeURIComponent(docId)}`
                              : t === "PO"
                                ? `/procurement?tab=po&highlight=${encodeURIComponent(docId)}`
                                : t === "QUOTATION"
                                  ? `/quotations?highlight=${encodeURIComponent(docId)}`
                                  : t === "INVOICE"
                                    ? `/invoices?highlight=${encodeURIComponent(docId)}`
                                    : "/erp";
                        return (
                          <div
                            key={link.id || idx}
                            className="p-3 rounded-xl bg-white border border-stone-200/80 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-stone-500">
                              <span>
                                {link.entity_type} · #{link.entity_id}
                              </span>
                              {link.entity_status && (
                                <span className="font-sans font-semibold text-stone-600">
                                  {link.entity_status}
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-semibold text-stone-900">
                              {link.entity_label}
                            </div>
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => {
                                  if (isFullscreen) exitFullscreenToMode("FLOATING");
                                  navigate(docRoute);
                                }}
                                className="h-6 px-2 rounded-md bg-stone-100 hover:bg-stone-200 text-stone-800 text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <ExternalLink className="w-3 h-3" />
                                Open in ERP
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {drawerTab === "AGENDA" && (
                  <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-stone-50/30">
                    {!activeMeeting.agenda?.length ? (
                      <div className="py-10 text-center text-xs text-stone-400">
                        No agenda items.
                      </div>
                    ) : (
                      activeMeeting.agenda.map((item, idx) => (
                        <label
                          key={idx}
                          className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white border border-stone-200/80 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(item.completed)}
                            onChange={() => handleToggleAgendaItem(idx)}
                            className="mt-0.5 rounded border-stone-300"
                          />
                          <span
                            className={cn(
                              "text-xs",
                              item.completed ? "line-through text-stone-400" : "text-stone-800",
                            )}
                          >
                            {item.title}
                          </span>
                        </label>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom PPIC-Style Grouped ERP Control Ribbon */}
          <div className="px-3.5 py-2.5 bg-white border-t border-stone-200/90 flex flex-wrap items-center justify-between gap-2 shrink-0">
            {/* Left Clusters: Media + Capture/Captions */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-stone-100/90 border border-stone-200/80">
                <button
                  type="button"
                  onClick={toggleMic}
                  className={cn(
                    "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors",
                    audioEnabled
                      ? "bg-white text-stone-800 shadow-2xs hover:bg-stone-50"
                      : "bg-rose-600 text-white hover:bg-rose-700",
                  )}
                >
                  {audioEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                  {audioEnabled ? "Mic" : "Muted"}
                </button>

                <button
                  type="button"
                  onClick={toggleCam}
                  className={cn(
                    "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors",
                    videoEnabled
                      ? "bg-white text-stone-800 shadow-2xs hover:bg-stone-50"
                      : "bg-rose-600 text-white hover:bg-rose-700",
                  )}
                >
                  {videoEnabled ? <Video className="w-3.5 h-3.5" /> : <VideoOff className="w-3.5 h-3.5" />}
                  {videoEnabled ? "Cam" : "Off"}
                </button>

                <button
                  type="button"
                  onClick={toggleNoiseSuppression}
                  className={cn(
                    "h-7 px-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors",
                    noiseSuppression
                      ? "bg-emerald-600 text-white"
                      : "text-stone-600 hover:bg-white/80",
                  )}
                  title={noiseSuppression ? "Noise suppression active" : "Enable noise suppression"}
                >
                  <AudioWaveform className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">NS</span>
                </button>

                {/* Virtual Background / Host Banner Popover */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowBgMenu((v) => !v)}
                    className={cn(
                      "h-7 px-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors",
                      effectiveBgMode !== "NONE"
                        ? isHostBannerEnforced
                          ? "bg-stone-900 text-white"
                          : "bg-emerald-600 text-white"
                        : "text-stone-700 hover:bg-white/80",
                    )}
                    title={
                      isHostBannerEnforced
                        ? "Host Room Banner enforced as background"
                        : "Virtual background settings"
                    }
                  >
                    {vbStatus.loading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : isHostBannerEnforced ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span className="hidden xl:inline">BG</span>
                  </button>

                  {showBgMenu && (
                    <div className="absolute bottom-full left-0 mb-2 w-68 bg-white border border-stone-200 rounded-xl shadow-xl p-2.5 z-50 text-xs space-y-2">
                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-stone-100">
                        <div className="min-w-0">
                          <span className="font-bold text-stone-900 inline-flex items-center gap-1.5">
                            <ImageIcon className="w-3.5 h-3.5 text-stone-500" />
                            Vision &amp; Background
                          </span>
                          <div className="text-[10px] font-mono tabular-nums text-stone-500 mt-0.5">
                            {vbStatus.loading
                              ? "Initializing MediaPipe + MMPose..."
                              : vbStatus.engine !== "IDLE"
                                ? `${vbStatus.compositor === "WebGL2" ? "WebGL2" : "Canvas2D"}${vbStatus.resolutionLabel ? ` · ${vbStatus.resolutionLabel}` : ""}${vbStatus.fps && vbStatus.fps > 0 ? ` · ${vbStatus.fps}fps` : ""}`
                                : "MediaPipe + MMPose · Standby"}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowBgMenu(false)}
                          className="p-0.5 rounded text-stone-400 hover:text-stone-700 cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {isHostBannerEnforced ? (
                        <div className="space-y-2">
                          {bannerSrc && (
                            <img
                              src={bannerSrc}
                              alt="Enforced host banner"
                              className="w-full h-20 rounded-lg object-cover border border-stone-200"
                            />
                          )}
                          <div className="p-2 rounded-lg bg-stone-50 border border-stone-200/80 text-[11px] text-stone-600 space-y-0.5">
                            <div className="font-semibold text-stone-900 flex items-center gap-1">
                              <Lock className="w-3 h-3 text-amber-600" />
                              Host Room Banner Enforced
                            </div>
                            <p className="text-[10.5px] text-stone-500">
                              Applied automatically whenever your camera is on. Turn camera off to show your avatar.
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setUserBgMode("NONE");
                              setShowBgMenu(false);
                            }}
                            className={cn(
                              "w-full px-2.5 py-1.5 rounded-lg text-left font-medium flex items-center justify-between cursor-pointer transition-colors",
                              userBgMode === "NONE"
                                ? "bg-stone-900 text-white"
                                : "text-stone-700 hover:bg-stone-100",
                            )}
                          >
                            <span className="inline-flex items-center gap-2">
                              <Ban className="w-3.5 h-3.5" />
                              None (Original)
                            </span>
                            {userBgMode === "NONE" && <Check className="w-3.5 h-3.5" />}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setUserBgMode("BLUR");
                              setShowBgMenu(false);
                            }}
                            className={cn(
                              "w-full px-2.5 py-1.5 rounded-lg text-left font-medium flex items-center justify-between cursor-pointer transition-colors",
                              userBgMode === "BLUR"
                                ? "bg-stone-900 text-white"
                                : "text-stone-700 hover:bg-stone-100",
                            )}
                          >
                            <span className="inline-flex items-center gap-2">
                              <Sparkles className="w-3.5 h-3.5" />
                              Background Blur
                            </span>
                            {userBgMode === "BLUR" && <Check className="w-3.5 h-3.5" />}
                          </button>

                          <button
                            type="button"
                            onClick={() => bgFileInputRef.current?.click()}
                            className={cn(
                              "w-full px-2.5 py-1.5 rounded-lg text-left font-medium flex items-center justify-between cursor-pointer transition-colors",
                              userBgMode === "IMAGE"
                                ? "bg-stone-900 text-white"
                                : "text-stone-700 hover:bg-stone-100",
                            )}
                          >
                            <span className="inline-flex items-center gap-2">
                              <Upload className="w-3.5 h-3.5" />
                              {customBgUrl ? "Change Custom Image" : "Upload Custom Image"}
                            </span>
                            {userBgMode === "IMAGE" && <Check className="w-3.5 h-3.5" />}
                          </button>

                          {customBgUrl && (
                            <div className="pt-1.5 border-t border-stone-100 flex items-center justify-between gap-2">
                              <img
                                src={customBgUrl}
                                alt="Selected custom background"
                                className="w-12 h-8 rounded object-cover border border-stone-200"
                              />
                              <button
                                type="button"
                                onClick={handleClearCustomBg}
                                className="px-2 py-1 rounded-md text-[10.5px] font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                Remove Image
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="pt-2 border-t border-stone-100 space-y-1.5">
                        {effectiveBgMode !== "NONE" && (
                          <label className="flex items-start gap-2 text-[11px] text-stone-600 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={preserveHeldItems}
                              onChange={(e) => setPreserveHeldItems(e.target.checked)}
                              className="mt-0.5 h-3.5 w-3.5 rounded border-stone-300 accent-stone-900 cursor-pointer shrink-0"
                            />
                            <span className="leading-snug">
                              Keep held items visible (hand-anchored)
                            </span>
                          </label>
                        )}

                        <label className="flex items-start gap-2 text-[11px] text-stone-600 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={enablePostureDetection}
                            onChange={(e) => setEnablePostureDetection(e.target.checked)}
                            className="mt-0.5 h-3.5 w-3.5 rounded border-stone-300 accent-stone-900 cursor-pointer shrink-0"
                          />
                          <span className="leading-snug">
                            Detect sitting posture (MMPose)
                          </span>
                        </label>

                        {enablePostureDetection && (
                          <div className="pl-5 space-y-1">
                            <label className="flex items-center gap-2 text-[10.5px] text-stone-500 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={showSkeletonGuide}
                                onChange={(e) => setShowSkeletonGuide(e.target.checked)}
                                className="h-3 w-3 rounded border-stone-300 accent-stone-900 cursor-pointer shrink-0"
                              />
                              <span>Show local alignment guide</span>
                            </label>
                            {vbStatus.posture.status !== "IDLE" && (
                              <div
                                className={cn(
                                  "text-[10.5px] font-medium tabular-nums",
                                  vbStatus.posture.status === "BALANCED"
                                    ? "text-emerald-700"
                                    : "text-amber-700",
                                )}
                              >
                                {vbStatus.posture.label} · {vbStatus.posture.shoulderTiltDeg}°
                              </div>
                            )}
                          </div>
                        )}

                        <div className="pt-1 flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-medium text-stone-500">Quality</span>
                          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-stone-100 border border-stone-200/80">
                            {(
                              [
                                { id: "AUTO", label: "Auto" },
                                { id: "PERFORMANCE_540P", label: "540p" },
                                { id: "HD_720P", label: "720p" },
                              ] as const
                            ).map((q) => (
                              <button
                                key={q.id}
                                type="button"
                                onClick={() => setQualityPreset(q.id)}
                                className={cn(
                                  "h-5 px-2 rounded-md text-[10px] font-semibold cursor-pointer transition-colors",
                                  qualityPreset === q.id
                                    ? "bg-stone-900 text-white"
                                    : "text-stone-600 hover:text-stone-900",
                                )}
                              >
                                {q.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={toggleScreenShare}
                  className={cn(
                    "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors",
                    screenSharing
                      ? "bg-stone-900 text-white"
                      : "text-stone-700 hover:bg-white/80",
                  )}
                >
                  {screenSharing ? (
                    <MonitorOff className="w-3.5 h-3.5" />
                  ) : (
                    <MonitorUp className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">{screenSharing ? "Stop" : "Share"}</span>
                </button>

                <button
                  type="button"
                  onClick={toggleHand}
                  className={cn(
                    "h-7 px-2 rounded-lg text-xs font-semibold inline-flex items-center cursor-pointer transition-colors",
                    handRaised ? "bg-amber-500 text-white" : "text-stone-600 hover:bg-white/80",
                  )}
                  title="Raise hand"
                >
                  <Hand className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-stone-100/90 border border-stone-200/80">
                <button
                  type="button"
                  onClick={isRecording ? stopRecording : startRecording}
                  className={cn(
                    "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors",
                    isRecording
                      ? "bg-rose-600 text-white hover:bg-rose-700"
                      : "text-stone-700 hover:bg-white/80",
                  )}
                >
                  {isRecording ? (
                    <Square className="w-3 h-3 fill-white" />
                  ) : (
                    <Circle className="w-3 h-3 text-rose-600 fill-rose-600" />
                  )}
                  {isRecording ? "Stop" : "Record"}
                </button>

                <span className="h-4 w-px bg-stone-200" aria-hidden="true" />

                <button
                  type="button"
                  onClick={toggleLiveCaptions}
                  className={cn(
                    "h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors",
                    captionsEnabled
                      ? "bg-stone-900 text-white"
                      : "text-stone-700 hover:bg-white/80",
                  )}
                >
                  <Subtitles className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Captions</span>
                </button>

                <div className="inline-flex items-center gap-0.5 pl-0.5">
                  {(["id", "en"] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => handleSwitchCaptionLanguage(lang)}
                      className={cn(
                        "h-6 px-1.5 rounded-md text-[10.5px] font-mono font-semibold uppercase cursor-pointer transition-colors",
                        captionLanguage === lang
                          ? "bg-white text-stone-900 shadow-2xs"
                          : "text-stone-500 hover:text-stone-800",
                      )}
                      title={lang === "id" ? "Indonesian (KBBI-V)" : "English"}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Right Clusters: Workspace Drawers + Host/Exit */}
            <div className="flex flex-wrap items-center gap-1.5 relative">
              <div className="inline-flex items-center gap-0.5 p-1 rounded-xl bg-stone-100/90 border border-stone-200/80">
                {(
                  [
                    { id: "CHAT", icon: MessageSquare, label: "Chat" },
                    { id: "TRANSCRIPT", icon: FileText, label: "Notes" },
                    { id: "PEOPLE", icon: Users, label: "People" },
                    { id: "DOCS", icon: Link2, label: "Docs" },
                    { id: "AGENDA", icon: ListChecks, label: "Agenda" },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = drawerTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setDrawerTab((d) => (d === item.id ? null : item.id))}
                      className={cn(
                        "h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors",
                        active
                          ? "bg-white text-stone-900 shadow-2xs"
                          : "text-stone-600 hover:text-stone-900 hover:bg-white/60",
                      )}
                      title={item.label}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span className="hidden 2xl:inline">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="inline-flex items-center gap-1.5">
                {!isDirectSession && isHostOrCoHost && (
                  <div className="relative">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      leftIcon={<Shield className="w-3.5 h-3.5" />}
                      onClick={() => setShowModMenu((v) => !v)}
                    >
                      Host
                    </Button>
                    {showModMenu && (
                      <div className="absolute bottom-full right-0 mb-2 w-48 bg-white border border-stone-200 rounded-xl shadow-lg py-1 z-50 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setShowModMenu(false);
                            handleModerate("MUTE_ALL");
                          }}
                          className="w-full px-3 py-2 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                        >
                          <VolumeX className="w-3.5 h-3.5 text-stone-400" />
                          Mute All
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowModMenu(false);
                            handleModerate("LOWER_HANDS");
                          }}
                          className="w-full px-3 py-2 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Hand className="w-3.5 h-3.5 text-stone-400" />
                          Lower Hands
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowModMenu(false);
                            handleModerate("TOGGLE_LOCK");
                          }}
                          className="w-full px-3 py-2 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                        >
                          {roomState?.isLocked ? (
                            <Unlock className="w-3.5 h-3.5 text-stone-400" />
                          ) : (
                            <Lock className="w-3.5 h-3.5 text-stone-400" />
                          )}
                          {roomState?.isLocked ? "Unlock Room" : "Lock Room"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowModMenu(false);
                            handleModerate("TOGGLE_LOBBY");
                          }}
                          className="w-full px-3 py-2 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Shield className="w-3.5 h-3.5 text-stone-400" />
                          {roomState?.lobbyEnabled ? "Disable Lobby" : "Enable Lobby"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEndMeetingForAll(true)}
                          disabled={endingSession}
                          className="w-full px-3 py-2 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer border-t border-stone-100 mt-1 pt-2"
                        >
                          <FileText className="w-3.5 h-3.5 text-stone-400" />
                          End &amp; Open Minutes
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {isDirectSession ? (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    leftIcon={<PhoneOff className="w-3.5 h-3.5" />}
                    onClick={handleLeaveOrClose}
                  >
                    End Call
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      leftIcon={<LogOut className="w-3.5 h-3.5" />}
                      onClick={handleLeaveOrClose}
                    >
                      Leave
                    </Button>

                    {isHostOrCoHost && (
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        isLoading={endingSession}
                        leftIcon={<PhoneOff className="w-3.5 h-3.5" />}
                        onClick={() => handleEndMeetingForAll(false)}
                      >
                        End
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Hidden Custom Virtual Background Image Input */}
      <input
        ref={bgFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleCustomBgFileChange}
        className="hidden"
      />
    </div>
  );
};
