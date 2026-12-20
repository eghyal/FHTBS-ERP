import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import type { Socket } from "socket.io-client";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  Copy,
  Check,
  Shield,
  Lock,
  UserCheck,
  UserX,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Expand,
  Shrink,
  WifiOff,
  RefreshCw,
  PictureInPicture2,
  Share2,
  Users,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { useShare } from "@/shared/contexts/ShareContext";
import { Button } from "@/shared/ui/Button";
import { SegmentedTabs } from "@/shared/ui/Tabs";
import { cn } from "@/utils/format";
import { UserAvatar } from "@/shared/components/UserAvatar";
import { resolveMeetingBannerUrl } from "./meetingBanners";
import {
  DEFAULT_POSTURE_METRICS,
  VirtualBackgroundProcessor,
  type VideoQualityPreset,
  type VirtualBackgroundMode,
  type VirtualBackgroundStatus,
} from "./virtualBackgroundEngine";
import {
  type TeamMeeting,
  type LiveRoomState,
  type LivePeerState,
  type TranscriptSegment,
  type MeetingWindowMode,
  type ConnectionQualityLevel,
  type PeerQualityStats,
  type CallMode,
} from "./teamTypes";
import {
  EXEC_ROLES,
  SignalBars,
  VideoTile,
  type ActiveMeetingSession,
  type InCallChatMsg,
  type StudioDrawerTab,
} from "./MeetingVideoTiles";
import {
  CallDurationClock,
  MicLevelEmitter,
  RecordingTimerBadge,
} from "@/features/workspace/components/team/meeting/MeetingCallTimers";
import { MediaPermissionModal } from "@/features/workspace/components/team/meeting/MediaPermissionModal";
import { DirectVoiceCallView } from "@/features/workspace/components/team/meeting/DirectVoiceCallView";
import { MeetingLobbyStage } from "@/features/workspace/components/team/meeting/MeetingLobbyStage";
import { MeetingSideDrawer } from "@/features/workspace/components/team/meeting/MeetingSideDrawer";
import { MeetingControlRibbon } from "@/features/workspace/components/team/meeting/MeetingControlRibbon";

export type { ActiveMeetingSession };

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

const LAYOUT_MODE_TABS = [
  { id: "GRID", label: "Grid", icon: <LayoutGrid /> },
  { id: "SPOTLIGHT", label: "Spotlight", icon: <Maximize2 /> },
] as const;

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
  const roomStateRef = useRef<LiveRoomState | null>(null);
  roomStateRef.current = roomState;
  const callStartedFallbackRef = useRef<number>(Date.now());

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
  const micEmitter = useMemo(() => new MicLevelEmitter(), []);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [testingSpeaker, setTestingSpeaker] = useState(false);
  const [showMediaPromptModal, setShowMediaPromptModal] = useState(false);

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

  const [copiedCode, setCopiedCode] = useState(false);
  const [endingSession, setEndingSession] = useState(false);

  // Recording
  const [isRecording, setIsRecording] = useState(false);
  const [recordingStartedAtMs, setRecordingStartedAtMs] = useState(0);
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

  useEffect(() => {
    if (stage === "IN_CALL") {
      callStartedFallbackRef.current = Date.now();
    }
  }, [stage]);

  const getElapsedSec = useCallback(() => {
    const baseMs = roomStateRef.current?.startedAtMs || callStartedFallbackRef.current;
    return Math.max(0, Math.floor((Date.now() - baseMs) / 1000));
  }, []);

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
  const handleTitlebarPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (windowMode !== "FLOATING") return;
      if ((e.target as HTMLElement).closest("button")) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragOffsetRef.current = {
        dx: e.clientX - position.x,
        dy: e.clientY - position.y,
      };
    },
    [windowMode, position.x, position.y],
  );

  const handleTitlebarPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragOffsetRef.current || windowMode !== "FLOATING") return;
      const winW = isWideFloat ? 1160 : 980;
      const maxX = Math.max(12, window.innerWidth - Math.min(winW, window.innerWidth - 24) - 12);
      const maxY = Math.max(12, window.innerHeight - 160);
      const nextX = Math.min(maxX, Math.max(12, e.clientX - dragOffsetRef.current.dx));
      const nextY = Math.min(maxY, Math.max(12, e.clientY - dragOffsetRef.current.dy));
      setPosition({ x: nextX, y: nextY });
    },
    [windowMode, isWideFloat],
  );

  const handleTitlebarPointerUp = useCallback(() => {
    dragOffsetRef.current = null;
  }, []);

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
        const highPass = ctx.createBiquadFilter();
        highPass.type = "highpass";
        highPass.frequency.value = 85;
        highPass.Q.value = 0.7;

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

  // Unified MediaPipe + MMPose pipeline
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

      if (!videoEnabled) {
        vbProcessorRef.current?.setPaused(true);
        if (processedVideoTrackRef.current) {
          processedVideoTrackRef.current.enabled = false;
        }
        return;
      }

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
    isDirectVoiceCall,
    localStream,
    videoEnabled,
    effectiveBgMode,
    effectiveBgImageUrl,
    preserveHeldItems,
    enablePostureDetection,
    qualityPreset,
    syncOutboundVideoTrackOnly,
  ]);

  const handleCustomBgFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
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
    },
    [isHostBannerEnforced, showToast],
  );

  const handleClearCustomBg = useCallback(() => {
    if (isHostBannerEnforced) return;
    if (customBgUrlRef.current) {
      URL.revokeObjectURL(customBgUrlRef.current);
      customBgUrlRef.current = null;
    }
    setCustomBgUrl(null);
    setUserBgMode("NONE");
  }, [isHostBannerEnforced]);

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

  // Check authorization before requesting media
  useEffect(() => {
    const isAuthorized = localStorage.getItem("meeting_media_authorized");
    if (isAuthorized === "true") {
      acquireLocalMedia();
    } else {
      setShowMediaPromptModal(true);
    }
  }, [acquireLocalMedia]);

  const handleGrantMediaPermission = useCallback(() => {
    localStorage.setItem("meeting_media_authorized", "true");
    setShowMediaPromptModal(false);
    acquireLocalMedia();
  }, [acquireLocalMedia]);

  const handleListenOnlyMode = useCallback(() => {
    setShowMediaPromptModal(false);
    setAudioEnabled(false);
    setVideoEnabled(false);
    setMediaInitialized(true);
    setMediaNotice("Mode mendengar saja (Izin mikrofon & kamera dilewati).");
  }, []);

  // Auto-join WebRTC room directly for Direct Calls / Direct Video Meetings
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

  const lobbyDisplayStream = useMemo(
    () => processedPreviewStream || localStream,
    [processedPreviewStream, localStream],
  );

  useEffect(() => {
    if (stage === "LOBBY" && lobbyVideoRef.current && lobbyDisplayStream) {
      lobbyVideoRef.current.srcObject = lobbyDisplayStream;
      lobbyVideoRef.current.play().catch(() => {});
    }
  }, [stage, lobbyDisplayStream, windowMode]);

  // Live microphone input level meter (isolated via MicLevelEmitter) + throttled active speaker detector
  useEffect(() => {
    if (!localStream || !audioEnabled) {
      micEmitter.emit(0);
      return;
    }
    const audioTracks = localStream.getAudioTracks();
    if (audioTracks.length === 0) return;

    let ctx: AudioContext | null = null;
    let raf = 0;
    let lastSpeakerEmit = 0;
    let lastLocalSpeakingUpdate = 0;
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
        micEmitter.emit(pct);

        if (stageRef.current === "IN_CALL" && pct > 18 && user?.username) {
          const now = Date.now();
          if (now - lastLocalSpeakingUpdate > 750) {
            lastLocalSpeakingUpdate = now;
            setSpeakingUsers((prev) => ({ ...prev, [user.username]: now }));
          }
          if (now - lastSpeakerEmit > 2500 && socket && activeMeeting.room_code) {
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
      micEmitter.emit(0);
      ctx?.close().catch(() => {});
    };
  }, [localStream, audioEnabled, socket, activeMeeting.room_code, user?.username, micEmitter]);

  // Test Speaker pleasant soft chime inside Lobby Device Check
  const handleTestSpeaker = useCallback(() => {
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
  }, [testingSpeaker]);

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
    setRecordingStartedAtMs(0);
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
          s.id === payload.id
            ? { ...s, text: payload.text, language: payload.language || s.language }
            : s,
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
    isDirectSession,
    isDirectVoiceCall,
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
  const handleEnterMeetingFromLobby = useCallback(() => {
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
  }, [socket, showToast, audioEnabled, videoEnabled, activeMeeting.room_code]);

  const toggleMic = useCallback(() => {
    if (!localStreamRef.current || localStreamRef.current.getAudioTracks().length === 0) {
      localStorage.setItem("meeting_media_authorized", "true");
      acquireLocalMedia().then(() => {
        setAudioEnabled(true);
      });
      return;
    }
    const next = !audioEnabledRef.current;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    if (processedAudioTrackRef.current) {
      processedAudioTrackRef.current.enabled = next;
    }
    setAudioEnabled(next);
    if (socket && stageRef.current === "IN_CALL") {
      socket.emit("team:media:state", { roomCode: activeMeeting.room_code, audioEnabled: next });
    }
  }, [acquireLocalMedia, socket, activeMeeting.room_code]);

  const toggleCam = useCallback(() => {
    if (!localStreamRef.current || localStreamRef.current.getVideoTracks().length === 0) {
      localStorage.setItem("meeting_media_authorized", "true");
      acquireLocalMedia().then(() => {
        setVideoEnabled(true);
      });
      return;
    }
    const next = !videoEnabledRef.current;
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    if (processedVideoTrackRef.current) {
      processedVideoTrackRef.current.enabled = next;
    }
    setVideoEnabled(next);
    if (socket && stageRef.current === "IN_CALL") {
      socket.emit("team:media:state", { roomCode: activeMeeting.room_code, videoEnabled: next });
    }
  }, [acquireLocalMedia, socket, activeMeeting.room_code]);

  const toggleNoiseSuppression = useCallback(async () => {
    const next = !noiseSuppressionRef.current;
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
  }, [buildOutboundAudioTrack, syncOutboundTracksToPeers, showToast]);

  const toggleHand = useCallback(() => {
    setHandRaised((prev) => {
      const next = !prev;
      if (socket && stageRef.current === "IN_CALL") {
        socket.emit("team:media:state", { roomCode: activeMeeting.room_code, handRaised: next });
      }
      return next;
    });
  }, [socket, activeMeeting.room_code]);

  const toggleScreenShare = useCallback(async () => {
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
  }, [
    screenSharing,
    getActiveOutboundVideoTrack,
    tunePeerVideoSender,
    socket,
    activeMeeting.room_code,
    showToast,
  ]);

  const startRecording = useCallback(async () => {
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

      const startedMs = Date.now();
      recorder.start(2000);
      mediaRecorderRef.current = recorder;
      recStartedAtRef.current = startedMs;
      setRecordingStartedAtMs(startedMs);
      setIsRecording(true);
      socket?.emit("team:rec:state", { roomCode: activeMeeting.room_code, active: true });
      showToast("Recording started.", "success");
    } catch {
      showToast("Recording unavailable in this browser.", "error");
    }
  }, [isRecording, getActiveOutboundVideoTrack, activeMeeting, socket, showToast, onMeetingsUpdated]);

  const stopRecording = useCallback(() => {
    if (!isRecording) return;
    try {
      mediaRecorderRef.current?.stop();
    } catch {}
    setIsRecording(false);
    setRecordingStartedAtMs(0);
    socket?.emit("team:rec:state", { roomCode: activeMeeting.room_code, active: false });
  }, [isRecording, socket, activeMeeting.room_code]);

  const startSpeechRecognition = useCallback(
    (langCode: "id" | "en") => {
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
                startSec: getElapsedSec(),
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
    },
    [socket, activeMeeting.room_code, getElapsedSec, showToast],
  );

  const toggleLiveCaptions = useCallback(() => {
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
  }, [captionsEnabled, captionLanguage, startSpeechRecognition]);

  const handleSwitchCaptionLanguage = useCallback(
    (nextLang: "id" | "en") => {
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
    },
    [captionLanguage, captionsEnabled, startSpeechRecognition],
  );

  const handleLeaveOrClose = useCallback(() => {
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
    if (
      socket &&
      (stageRef.current === "IN_CALL" ||
        stageRef.current === "WAITING" ||
        stageRef.current === "CONNECTING")
    ) {
      socket.emit("team:room:leave", { roomCode: activeMeeting.room_code });
    }
    releaseAllHardware();
    onMeetingsUpdated();
    onCloseSession();
  }, [
    isDirectSession,
    stopLocalSessionCaptures,
    socket,
    activeMeeting.id,
    activeMeeting.room_code,
    releaseAllHardware,
    onMeetingsUpdated,
    onCloseSession,
  ]);

  const handleEndMeetingForAll = useCallback(
    async (openMinutesAfter = false) => {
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
    },
    [
      endingSession,
      activeMeeting,
      stopLocalSessionCaptures,
      socket,
      releaseAllHardware,
      onMeetingsUpdated,
      showToast,
      onCloseSession,
      onOpenMinutesForMeeting,
    ],
  );

  const handleModerate = useCallback(
    (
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
    },
    [socket, activeMeeting.room_code],
  );

  const handleLobbyDecision = useCallback(
    (targetSocketId: string, admit: boolean) => {
      if (!socket) return;
      socket.emit(admit ? "team:room:admit" : "team:room:reject", {
        roomCode: activeMeeting.room_code,
        targetSocketId,
      });
    },
    [socket, activeMeeting.room_code],
  );

  const handleAdmitAllWaiting = useCallback(() => {
    if (!socket) return;
    socket.emit("team:room:admit", {
      roomCode: activeMeeting.room_code,
      admitAll: true,
    });
  }, [socket, activeMeeting.room_code]);

  const handleSendInCallChat = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!chatInput.trim() || !socket) return;
      socket.emit("team:call:chat", {
        roomCode: activeMeeting.room_code,
        content: chatInput.trim(),
      });
      setChatInput("");
    },
    [chatInput, socket, activeMeeting.room_code],
  );

  const handleAddManualTranscriptNote = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!manualNoteInput.trim() || !socket) return;
      socket.emit("team:caption:final", {
        roomCode: activeMeeting.room_code,
        text: manualNoteInput.trim(),
        startSec: getElapsedSec(),
      });
      setManualNoteInput("");
    },
    [manualNoteInput, socket, activeMeeting.room_code, getElapsedSec],
  );

  const handleToggleAgendaItem = useCallback(
    async (idx: number) => {
      const nextAgenda = (activeMeeting.agenda || []).map((a, i) =>
        i === idx ? { ...a, completed: !a.completed } : a,
      );
      setActiveMeeting((prev) => ({ ...prev, agenda: nextAgenda }));
      try {
        await apiFetch(`/api/team/meetings/${encodeURIComponent(activeMeeting.id)}`, {
          method: "PATCH",
          body: { agenda: nextAgenda },
        });
      } catch {}
    },
    [activeMeeting.agenda, activeMeeting.id],
  );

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
    return myLiveRole === "HOST" || EXEC_ROLES.has(String(user.role || "").toUpperCase());
  }, [myLiveRole, user]);

  const isHostOrCoHost = useMemo(
    () => isPrimaryHost || myLiveRole === "CO_HOST",
    [isPrimaryHost, myLiveRole],
  );

  const canAdmitWaiting = myLiveRole === "HOST" || myLiveRole === "CO_HOST";

  const handleCopyCode = useCallback(() => {
    navigator.clipboard?.writeText(activeMeeting.room_code).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  }, [activeMeeting.room_code]);

  const handleToggleSpeakerMuted = useCallback(() => {
    setSpeakerMuted((m) => !m);
  }, []);

  const handleSelectAudioDevice = useCallback(
    (deviceId: string) => {
      setSelectedAudioId(deviceId);
      acquireLocalMedia(deviceId, selectedVideoId || undefined);
    },
    [acquireLocalMedia, selectedVideoId],
  );

  const handleSelectAudioDeviceForVoice = useCallback(
    (deviceId: string) => {
      setSelectedAudioId(deviceId);
      acquireLocalMedia(deviceId, undefined, noiseSuppressionRef.current);
    },
    [acquireLocalMedia],
  );

  const handleSelectVideoDevice = useCallback(
    (deviceId: string) => {
      setSelectedVideoId(deviceId);
      acquireLocalMedia(selectedAudioId || undefined, deviceId);
    },
    [acquireLocalMedia, selectedAudioId],
  );

  const handleTriggerBgUpload = useCallback(() => {
    bgFileInputRef.current?.click();
  }, []);

  const handleToggleBgMenu = useCallback(() => setShowBgMenu((v) => !v), []);
  const handleCloseBgMenu = useCallback(() => setShowBgMenu(false), []);
  const handleToggleModMenu = useCallback(() => setShowModMenu((v) => !v), []);
  const handleCloseModMenu = useCallback(() => setShowModMenu(false), []);
  const handleToggleDrawerTab = useCallback((tab: Exclude<StudioDrawerTab, null>) => {
    setDrawerTab((d) => (d === tab ? null : tab));
  }, []);

  const handleOpenErpRoute = useCallback(
    (route: string) => {
      if (windowMode === "FULLSCREEN") {
        exitFullscreenToMode("FLOATING");
      }
      navigate(route);
    },
    [windowMode, exitFullscreenToMode, navigate],
  );

  const audioInputs = useMemo(
    () => devices.filter((d) => d.kind === "audioinput"),
    [devices],
  );
  const videoInputs = useMemo(
    () => devices.filter((d) => d.kind === "videoinput"),
    [devices],
  );
  const remotePeers = useMemo(
    () => (roomState?.peers || []).filter((p) => p.socketId !== socket?.id),
    [roomState?.peers, socket?.id],
  );

  const effectiveRecordingStartedAtMs = useMemo(() => {
    if (recordingStartedAtMs > 0) return recordingStartedAtMs;
    const parsed = roomState?.recording?.startedAt
      ? Date.parse(roomState.recording.startedAt)
      : NaN;
    return Number.isFinite(parsed) ? parsed : Date.now();
  }, [recordingStartedAtMs, roomState?.recording?.startedAt]);

  const totalParticipants = 1 + remotePeers.length;
  const handleOpenShare = useCallback(() => {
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
    });
  }, [openShareModal, activeMeeting, stage, totalParticipants]);

  // =========================================================================
  // VOICE-ONLY 1-ON-1 CALLING FLOATING CARD (STRICTLY AUDIO ONLY)
  // =========================================================================
  if (isDirectVoiceCall) {
    return (
      <>
        <DirectVoiceCallView
          windowRootRef={windowRootRef}
          windowMode={windowMode}
          stage={stage}
          position={position}
          meetingTitle={activeMeeting.title}
          peerProfile={session.peerProfile}
          remotePeers={remotePeers}
          remoteStreams={remoteStreams}
          speakerMuted={speakerMuted}
          onToggleSpeakerMuted={handleToggleSpeakerMuted}
          audioEnabled={audioEnabled}
          onToggleMic={toggleMic}
          speakingUsers={speakingUsers}
          overallQuality={overallQuality}
          reconnecting={reconnecting}
          isSocketConnected={isSocketConnected}
          mediaNotice={mediaNotice}
          micEmitter={micEmitter}
          audioInputs={audioInputs}
          selectedAudioId={selectedAudioId}
          onSelectAudioDevice={handleSelectAudioDeviceForVoice}
          isRecording={isRecording}
          remoteRecordingActive={Boolean(roomState?.recording?.active)}
          recordingStartedAtMs={effectiveRecordingStartedAtMs}
          uploadingRecording={uploadingRecording}
          onStartRecording={startRecording}
          onStopRecording={stopRecording}
          drawerTab={drawerTab}
          onChangeDrawerTab={setDrawerTab}
          captionsEnabled={captionsEnabled}
          onToggleLiveCaptions={toggleLiveCaptions}
          liveTranscript={liveTranscript}
          manualNoteInput={manualNoteInput}
          onManualNoteInputChange={setManualNoteInput}
          onAddManualTranscriptNote={handleAddManualTranscriptNote}
          roomStartedAtMs={roomState?.startedAtMs || callStartedFallbackRef.current}
          onChangeWindowMode={onChangeWindowMode}
          onHangup={handleLeaveOrClose}
          onTitlebarPointerDown={handleTitlebarPointerDown}
          onTitlebarPointerMove={handleTitlebarPointerMove}
          onTitlebarPointerUp={handleTitlebarPointerUp}
        />
        <MediaPermissionModal
          isOpen={showMediaPromptModal}
          onGrant={handleGrantMediaPermission}
          onListenOnly={handleListenOnlyMode}
        />
      </>
    );
  }

  // =========================================================================
  // MINIMIZED FLOATING DOCK (PERSISTS ACROSS ALL ERP PAGES)
  // =========================================================================
  if (windowMode === "MINIMIZED") {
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
                  <CallDurationClock
                    active={stage === "IN_CALL"}
                    startedAtMs={roomState?.startedAtMs || callStartedFallbackRef.current}
                  />
                  <span>·</span>
                  <span>{totalParticipants} online</span>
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
  const effectiveSpotlight = roomState?.spotlightUsername || localSpotlight;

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
      {/* GLOBAL WINDOW TITLEBAR */}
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
          {!isFullscreen && <LayoutGrid className="w-4 h-4 text-stone-400 shrink-0" />}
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
                onClick={handleOpenShare}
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
              <RecordingTimerBadge
                active={isRecording || Boolean(roomState?.recording?.active)}
                startedAtMs={effectiveRecordingStartedAtMs}
              />
              {uploadingRecording && <span className="text-stone-500">Saving...</span>}
              <SignalBars
                level={overallQuality.level}
                rttMs={overallQuality.rttMs}
                packetLossPct={overallQuality.packetLossPct}
                fps={overallQuality.fps}
              />
              <span className="text-stone-300">|</span>
              <CallDurationClock
                active={stage === "IN_CALL"}
                startedAtMs={roomState?.startedAtMs || callStartedFallbackRef.current}
              />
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

      {/* DIRECT VIDEO AUTO-CONNECTING VIEW */}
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

      {/* STAGE 1: PRE-JOIN LOBBY */}
      {stage === "LOBBY" && (
        <MeetingLobbyStage
          lobbyVideoRef={lobbyVideoRef}
          lobbyDisplayStream={lobbyDisplayStream}
          userAvatarUrl={user?.avatar_url}
          userName={user?.name}
          userUsername={user?.username}
          audioEnabled={audioEnabled}
          videoEnabled={videoEnabled}
          noiseSuppression={noiseSuppression}
          mediaNotice={mediaNotice}
          onToggleMic={toggleMic}
          onToggleCam={toggleCam}
          onToggleNoiseSuppression={toggleNoiseSuppression}
          isSocketConnected={isSocketConnected}
          testingSpeaker={testingSpeaker}
          onTestSpeaker={handleTestSpeaker}
          micEmitter={micEmitter}
          audioInputs={audioInputs}
          videoInputs={videoInputs}
          selectedAudioId={selectedAudioId}
          selectedVideoId={selectedVideoId}
          onSelectAudioDevice={handleSelectAudioDevice}
          onSelectVideoDevice={handleSelectVideoDevice}
          vbStatus={vbStatus}
          isHostBannerEnforced={isHostBannerEnforced}
          bannerSrc={bannerSrc}
          effectiveBgMode={effectiveBgMode}
          userBgMode={userBgMode}
          onChangeUserBgMode={setUserBgMode}
          customBgUrl={customBgUrl}
          onTriggerBgUpload={handleTriggerBgUpload}
          onClearCustomBg={handleClearCustomBg}
          preserveHeldItems={preserveHeldItems}
          onChangePreserveHeldItems={setPreserveHeldItems}
          enablePostureDetection={enablePostureDetection}
          onChangeEnablePostureDetection={setEnablePostureDetection}
          showSkeletonGuide={showSkeletonGuide}
          onChangeShowSkeletonGuide={setShowSkeletonGuide}
          qualityPreset={qualityPreset}
          onChangeQualityPreset={setQualityPreset}
          activeMeeting={activeMeeting}
          preview={session.preview}
          myLiveRole={myLiveRole}
          onEnterMeeting={handleEnterMeetingFromLobby}
          onCancelLobby={handleLeaveOrClose}
        />
      )}

      {/* STAGE 2: WAITING ROOM LOBBY */}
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

      {/* STAGE 3: ACTIVE LIVE MEETING STUDIO */}
      {stage === "IN_CALL" && (
        <>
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
              items={LAYOUT_MODE_TABS as any}
            />
          </div>

          <div className="flex-1 flex min-h-0 overflow-hidden select-text">
            <div className="meeting-video-stage flex-1 p-3 flex flex-col min-w-0 relative">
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

            <MeetingSideDrawer
              drawerTab={drawerTab}
              onChangeDrawerTab={setDrawerTab}
              inCallMessages={inCallMessages}
              chatInput={chatInput}
              onChatInputChange={setChatInput}
              onSendInCallChat={handleSendInCallChat}
              liveTranscript={liveTranscript}
              manualNoteInput={manualNoteInput}
              onManualNoteInputChange={setManualNoteInput}
              onAddManualTranscriptNote={handleAddManualTranscriptNote}
              roomState={roomState}
              mySocketId={socket?.id}
              myUsername={user?.username}
              myAvatarUrl={user?.avatar_url}
              isPrimaryHost={isPrimaryHost}
              isHostOrCoHost={isHostOrCoHost}
              peerQualityMap={peerQualityMap}
              onModerate={handleModerate}
              activeMeeting={activeMeeting}
              onToggleAgendaItem={handleToggleAgendaItem}
              onOpenErpRoute={handleOpenErpRoute}
            />
          </div>

          <MeetingControlRibbon
            audioEnabled={audioEnabled}
            onToggleMic={toggleMic}
            videoEnabled={videoEnabled}
            onToggleCam={toggleCam}
            noiseSuppression={noiseSuppression}
            onToggleNoiseSuppression={toggleNoiseSuppression}
            showBgMenu={showBgMenu}
            onToggleBgMenu={handleToggleBgMenu}
            onCloseBgMenu={handleCloseBgMenu}
            effectiveBgMode={effectiveBgMode}
            isHostBannerEnforced={isHostBannerEnforced}
            bannerSrc={bannerSrc}
            vbStatus={vbStatus}
            userBgMode={userBgMode}
            onChangeUserBgMode={setUserBgMode}
            customBgUrl={customBgUrl}
            onTriggerBgUpload={handleTriggerBgUpload}
            onClearCustomBg={handleClearCustomBg}
            preserveHeldItems={preserveHeldItems}
            onChangePreserveHeldItems={setPreserveHeldItems}
            enablePostureDetection={enablePostureDetection}
            onChangeEnablePostureDetection={setEnablePostureDetection}
            showSkeletonGuide={showSkeletonGuide}
            onChangeShowSkeletonGuide={setShowSkeletonGuide}
            qualityPreset={qualityPreset}
            onChangeQualityPreset={setQualityPreset}
            screenSharing={screenSharing}
            onToggleScreenShare={toggleScreenShare}
            handRaised={handRaised}
            onToggleHand={toggleHand}
            isRecording={isRecording}
            onStartRecording={startRecording}
            onStopRecording={stopRecording}
            captionsEnabled={captionsEnabled}
            onToggleLiveCaptions={toggleLiveCaptions}
            captionLanguage={captionLanguage}
            onSwitchCaptionLanguage={handleSwitchCaptionLanguage}
            drawerTab={drawerTab}
            onToggleDrawerTab={handleToggleDrawerTab}
            isDirectSession={isDirectSession}
            isHostOrCoHost={isHostOrCoHost}
            showModMenu={showModMenu}
            onToggleModMenu={handleToggleModMenu}
            onCloseModMenu={handleCloseModMenu}
            roomState={roomState}
            onModerate={handleModerate}
            endingSession={endingSession}
            onEndMeetingForAll={handleEndMeetingForAll}
            onLeaveOrClose={handleLeaveOrClose}
          />
        </>
      )}

      <MediaPermissionModal
        isOpen={showMediaPromptModal}
        onGrant={handleGrantMediaPermission}
        onListenOnly={handleListenOnlyMode}
      />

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
