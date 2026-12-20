import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  lazy,
  Suspense,
} from "react";
import { useNavigate } from "react-router-dom";
import type { Socket } from "socket.io-client";
import { apiFetch } from "@/utils/api";
import { useAuth } from "./AuthContext";
import { useToast } from "./ToastContext";
import { useTeamSocket } from "@/features/workspace/components/team/useTeamSocket";
import { FloatingDirectCallAlert } from "@/features/workspace/components/team/FloatingDirectCallAlert";
import type { ActiveMeetingSession } from "@/features/workspace/components/team/FloatingMeetingWindow";
import type {
  TeamMeeting,
  RoomCheckPreview,
  PresenceStatus,
  TeamNotificationEvent,
  MeetingWindowMode,
  DirectCallMode,
  DirectCallPeerProfile,
  IncomingDirectCall,
  OutgoingDirectCall,
  DirectCallEndedEvent,
} from "@/features/workspace/components/team/teamTypes";

const LazyFloatingMeetingWindow = lazy(() =>
  import("@/features/workspace/components/team/FloatingMeetingWindow").then((m) => ({
    default: m.FloatingMeetingWindow,
  })),
);

interface MeetingSessionContextValue {
  socket: Socket | null;
  isConnected: boolean;
  signalingPingMs: number | null;
  presenceMap: Record<string, { status: PresenceStatus; roomCode?: string }>;
  setMyPresence: (status: PresenceStatus) => void;
  iceServers: RTCIceServer[];
  meetingsVersion: number;
  notifyMeetingsChanged: () => void;
  activeSession: ActiveMeetingSession | null;
  incomingCall: IncomingDirectCall | null;
  outgoingCall: OutgoingDirectCall | null;
  respondingCall: boolean;
  windowMode: MeetingWindowMode;
  setWindowMode: (mode: MeetingWindowMode) => void;
  openLobby: (meeting: TeamMeeting, preview: RoomCheckPreview) => void;
  joinMeetingByCode: (roomCode: string) => Promise<boolean>;
  startDirectCall: (
    threadId: string,
    targetUsername: string,
    mode: DirectCallMode,
  ) => Promise<boolean>;
  acceptIncomingCall: () => Promise<void>;
  declineIncomingCall: () => Promise<void>;
  cancelOutgoingCall: () => Promise<void>;
  closeSession: () => void;
  handleOpenMinutes: (meetingId: string) => void;
}

const MeetingSessionContext = createContext<MeetingSessionContextValue | null>(null);

export const MeetingSessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [iceServers, setIceServers] = useState<RTCIceServer[]>([
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ]);
  const [meetingsVersion, setMeetingsVersion] = useState(0);
  const [activeSession, setActiveSession] = useState<ActiveMeetingSession | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingDirectCall | null>(null);
  const [outgoingCall, setOutgoingCall] = useState<OutgoingDirectCall | null>(null);
  const [respondingCall, setRespondingCall] = useState(false);
  const [windowMode, setWindowMode] = useState<MeetingWindowMode>("FLOATING");

  const incomingCallRef = useRef<IncomingDirectCall | null>(null);
  incomingCallRef.current = incomingCall;
  const outgoingCallRef = useRef<OutgoingDirectCall | null>(null);
  outgoingCallRef.current = outgoingCall;
  const activeSessionRef = useRef<ActiveMeetingSession | null>(null);
  activeSessionRef.current = activeSession;

  const notifyMeetingsChanged = useCallback(() => {
    setMeetingsVersion((v) => v + 1);
  }, []);

  const handleNotification = useCallback(
    (evt: TeamNotificationEvent) => {
      if (!evt?.title) return;
      const isUrgent =
        evt.type === "INSTANT_MEETING_CALL" ||
        evt.type === "TASK_OVERDUE" ||
        evt.type === "MEETING_REMINDER_15M";
      showToast(`${evt.title} — ${evt.message}`, isUrgent ? "info" : "success");
      if (
        evt.type === "INSTANT_MEETING_CALL" ||
        evt.type === "MEETING_INVITE" ||
        evt.type === "RSVP_UPDATE" ||
        evt.type === "TASK_ASSIGNED" ||
        evt.type === "TASK_OVERDUE" ||
        evt.type === "TASK_DEADLINE_SOON" ||
        evt.type === "TASK_EXTENSION_REQUEST" ||
        evt.type === "TASK_EXTENSION_DECISION"
      ) {
        setMeetingsVersion((v) => v + 1);
      }
    },
    [showToast],
  );

  const { socket, isConnected, signalingPingMs, presenceMap, setMyPresence } = useTeamSocket(
    handleNotification,
    notifyMeetingsChanged,
  );

  useEffect(() => {
    if (!user?.username) {
      setActiveSession(null);
      setIncomingCall(null);
      setOutgoingCall(null);
      return;
    }
    apiFetch("/api/team/overview")
      .then((res) => {
        if (
          res.ok &&
          res.data?.success &&
          Array.isArray(res.data.iceServers) &&
          res.data.iceServers.length > 0
        ) {
          setIceServers(res.data.iceServers);
        }
      })
      .catch(() => {});
  }, [user?.username]);

  const openDirectActiveSession = useCallback(
    async (payload: {
      callId: string;
      meetingId: string;
      roomCode: string;
      threadId: string;
      mode: DirectCallMode;
      caller: DirectCallPeerProfile;
      callee: DirectCallPeerProfile;
    }) => {
      const isCaller =
        String(user?.username || "")
          .trim()
          .toLowerCase() ===
        String(payload.caller.username || "")
          .trim()
          .toLowerCase();
      const peerProfile = isCaller ? payload.callee : payload.caller;

      try {
        const res = await apiFetch(
          `/api/team/meetings/check/${encodeURIComponent(payload.roomCode)}`,
        );
        if (res.ok && res.data?.success && res.data?.room && res.data?.meeting) {
          setActiveSession({
            meeting: res.data.meeting as TeamMeeting,
            preview: res.data.room as RoomCheckPreview,
            callMode: payload.mode,
            autoJoin: true,
            peerProfile,
          });
          setWindowMode("FLOATING");
          return;
        }
      } catch {}

      const nowIso = new Date().toISOString();
      const fallbackMeeting: TeamMeeting = {
        id: payload.meetingId,
        room_code: payload.roomCode,
        title:
          payload.mode === "DIRECT_CALL"
            ? `Voice Call · ${peerProfile.name}`
            : `Direct Meeting · ${peerProfile.name}`,
        host_username: payload.caller.username,
        department: payload.caller.department,
        thread_id: payload.threadId,
        call_mode: payload.mode,
        target_username: payload.callee.username,
        start_time: nowIso,
        end_time: nowIso,
        timezone: "Asia/Jakarta",
        status: "LIVE",
        meeting_type: payload.mode,
        summary_template: "EXECUTIVE_STANDARD",
        lobby_enabled: false,
        is_locked: false,
        agenda: [],
        participants: [],
        entity_links: [],
        recordings: [],
        created_at: nowIso,
      };
      const fallbackPreview: RoomCheckPreview = {
        id: payload.meetingId,
        room_code: payload.roomCode,
        title: fallbackMeeting.title,
        start_time: nowIso,
        end_time: nowIso,
        timezone: "Asia/Jakarta",
        status: "LIVE",
        host_username: payload.caller.username,
        host_name: payload.caller.name,
        lobby_enabled: false,
        is_locked: false,
        participant_count: 2,
        co_hosts: [],
        verified_role:
          String(user?.username || "")
            .trim()
            .toLowerCase() ===
          String(payload.caller.username || "")
            .trim()
            .toLowerCase()
            ? "HOST"
            : "PARTICIPANT",
        is_invited: true,
        can_join: true,
      };
      setActiveSession({
        meeting: fallbackMeeting,
        preview: fallbackPreview,
        callMode: payload.mode,
        autoJoin: true,
        peerProfile,
      });
      setWindowMode("FLOATING");
    },
    [user?.username],
  );

  // Listen to Direct 1-on-1 Call & DM Refresh Socket Events globally
  useEffect(() => {
    if (!socket || !user?.username) return;

    const handleIncoming = (payload: IncomingDirectCall) => {
      if (!payload?.callId) return;
      if (activeSessionRef.current) return;
      setIncomingCall(payload);
    };

    const handleAccepted = (payload: {
      callId: string;
      meetingId: string;
      roomCode: string;
      threadId: string;
      mode: DirectCallMode;
      caller: DirectCallPeerProfile;
      callee: DirectCallPeerProfile;
    }) => {
      if (!payload?.callId) return;
      setIncomingCall((prev) => (prev?.callId === payload.callId ? null : prev));
      setOutgoingCall((prev) => (prev?.callId === payload.callId ? null : prev));
      setRespondingCall(false);
      openDirectActiveSession(payload);
    };

    const handleCallEnded = (payload: DirectCallEndedEvent) => {
      if (!payload?.callId) return;
      const hadOutgoing = outgoingCallRef.current?.callId === payload.callId;
      const hadIncoming = incomingCallRef.current?.callId === payload.callId;
      const hadActive = activeSessionRef.current?.meeting?.id === payload.meetingId;

      if (hadIncoming) setIncomingCall(null);
      if (hadOutgoing) setOutgoingCall(null);
      setRespondingCall(false);

      if (hadOutgoing) {
        if (payload.outcome === "DECLINED") {
          showToast(`${payload.actorName || "Recipient"} declined the call.`, "info");
        } else if (payload.outcome === "MISSED") {
          showToast("No answer — missed call logged to chat.", "info");
        }
      } else if (hadIncoming && payload.outcome === "CANCELLED") {
        showToast("Caller cancelled the call.", "info");
      } else if (hadIncoming && payload.outcome === "MISSED") {
        showToast("Missed call logged to DM chat.", "info");
      } else if (hadActive) {
        setActiveSession(null);
        setWindowMode("FLOATING");
      }

      notifyMeetingsChanged();
      window.dispatchEvent(new CustomEvent("team:chat_refresh", { detail: payload }));
    };

    const handleChatRefresh = (payload: any) => {
      window.dispatchEvent(new CustomEvent("team:chat_refresh", { detail: payload }));
    };

    socket.on("team:call:incoming", handleIncoming);
    socket.on("team:call:accepted", handleAccepted);
    socket.on("team:call:ended", handleCallEnded);
    socket.on("team:chat:refresh", handleChatRefresh);

    return () => {
      socket.off("team:call:incoming", handleIncoming);
      socket.off("team:call:accepted", handleAccepted);
      socket.off("team:call:ended", handleCallEnded);
      socket.off("team:chat:refresh", handleChatRefresh);
    };
  }, [socket, user?.username, openDirectActiveSession, showToast, notifyMeetingsChanged]);

  const openLobby = useCallback((meeting: TeamMeeting, preview: RoomCheckPreview) => {
    setActiveSession({ meeting, preview, callMode: "ROOM_MEETING", autoJoin: false });
    setWindowMode("FLOATING");
  }, []);

  const joinMeetingByCode = useCallback(
    async (roomCode: string): Promise<boolean> => {
      const cleanCode = String(roomCode || "")
        .trim()
        .toUpperCase();
      if (!cleanCode) {
        showToast("Invalid meeting room code.", "warning");
        return false;
      }
      try {
        const res = await apiFetch(`/api/team/meetings/check/${encodeURIComponent(cleanCode)}`);
        if (!res.ok || !res.data?.success || !res.data?.room || !res.data?.meeting) {
          showToast(res.data?.error || res.error || "Meeting room not found.", "error");
          return false;
        }
        const preview: RoomCheckPreview = res.data.room;
        const meeting: TeamMeeting = res.data.meeting;
        if (!preview.can_join) {
          showToast(preview.cannot_join_reason || "This meeting cannot be joined.", "warning");
          return false;
        }
        openLobby(meeting, preview);
        return true;
      } catch {
        showToast("Unable to verify meeting room right now.", "error");
        return false;
      }
    },
    [openLobby, showToast],
  );

  const startDirectCall = useCallback(
    async (threadId: string, targetUsername: string, mode: DirectCallMode): Promise<boolean> => {
      if (activeSessionRef.current || outgoingCallRef.current || incomingCallRef.current) {
        showToast("Finish your current call or meeting first.", "warning");
        return false;
      }
      try {
        const res = await apiFetch("/api/team/calls/direct", {
          method: "POST",
          body: { threadId, targetUsername, mode },
        });
        const data = res.data;
        if (!res.ok || !data?.success || !data?.call) {
          showToast(
            data?.error || res.error || "Unable to place call.",
            res.status === 409 ? "warning" : "error",
          );
          return false;
        }
        setOutgoingCall(data.call as OutgoingDirectCall);
        return true;
      } catch {
        showToast("Failed to initiate direct call.", "error");
        return false;
      }
    },
    [showToast],
  );

  const acceptIncomingCall = useCallback(async () => {
    const call = incomingCallRef.current;
    if (!call || respondingCall) return;
    setRespondingCall(true);
    try {
      const res = await apiFetch(`/api/team/calls/${encodeURIComponent(call.callId)}/respond`, {
        method: "POST",
        body: { action: "accept" },
      });
      if (!res.ok || !res.data?.success) {
        showToast(res.data?.error || res.error || "Call is no longer available.", "warning");
        setIncomingCall(null);
        return;
      }
      setIncomingCall(null);
      await openDirectActiveSession(call);
    } catch {
      showToast("Failed to connect call.", "error");
    } finally {
      setRespondingCall(false);
    }
  }, [respondingCall, showToast, openDirectActiveSession]);

  const declineIncomingCall = useCallback(async () => {
    const call = incomingCallRef.current;
    if (!call || respondingCall) return;
    setRespondingCall(true);
    try {
      socket?.emit("team:call:decline", { callId: call.callId });
      await apiFetch(`/api/team/calls/${encodeURIComponent(call.callId)}/respond`, {
        method: "POST",
        body: { action: "decline" },
      });
    } catch {}
    setIncomingCall(null);
    setRespondingCall(false);
  }, [respondingCall, socket]);

  const cancelOutgoingCall = useCallback(async () => {
    const call = outgoingCallRef.current;
    if (!call || respondingCall) return;
    setRespondingCall(true);
    try {
      socket?.emit("team:call:cancel", { callId: call.callId });
      await apiFetch(`/api/team/calls/${encodeURIComponent(call.callId)}/respond`, {
        method: "POST",
        body: { action: "cancel" },
      });
    } catch {}
    setOutgoingCall(null);
    setRespondingCall(false);
  }, [respondingCall, socket]);

  const closeSession = useCallback(() => {
    setActiveSession(null);
    setWindowMode("FLOATING");
  }, []);

  const handleOpenMinutes = useCallback(
    (meetingId: string) => {
      navigate(`/team?tab=recordings&meeting=${encodeURIComponent(meetingId)}`);
    },
    [navigate],
  );

  const contextValue = useMemo<MeetingSessionContextValue>(
    () => ({
      socket,
      isConnected,
      signalingPingMs,
      presenceMap,
      setMyPresence,
      iceServers,
      meetingsVersion,
      notifyMeetingsChanged,
      activeSession,
      incomingCall,
      outgoingCall,
      respondingCall,
      windowMode,
      setWindowMode,
      openLobby,
      joinMeetingByCode,
      startDirectCall,
      acceptIncomingCall,
      declineIncomingCall,
      cancelOutgoingCall,
      closeSession,
      handleOpenMinutes,
    }),
    [
      socket,
      isConnected,
      signalingPingMs,
      presenceMap,
      setMyPresence,
      iceServers,
      meetingsVersion,
      notifyMeetingsChanged,
      activeSession,
      incomingCall,
      outgoingCall,
      respondingCall,
      windowMode,
      openLobby,
      joinMeetingByCode,
      startDirectCall,
      acceptIncomingCall,
      declineIncomingCall,
      cancelOutgoingCall,
      closeSession,
      handleOpenMinutes,
    ],
  );

  return (
    <MeetingSessionContext.Provider value={contextValue}>{children}</MeetingSessionContext.Provider>
  );
};

export const FloatingMeetingHost: React.FC = () => {
  const { user } = useAuth();
  const {
    activeSession,
    incomingCall,
    outgoingCall,
    respondingCall,
    acceptIncomingCall,
    declineIncomingCall,
    cancelOutgoingCall,
    socket,
    isConnected,
    signalingPingMs,
    iceServers,
    windowMode,
    setWindowMode,
    closeSession,
    notifyMeetingsChanged,
    handleOpenMinutes,
  } = useMeetingSession();

  if (!user?.username) return null;

  return (
    <>
      <FloatingDirectCallAlert
        incomingCall={incomingCall}
        outgoingCall={outgoingCall}
        responding={respondingCall}
        onAccept={acceptIncomingCall}
        onDecline={declineIncomingCall}
        onCancelOutgoing={cancelOutgoingCall}
      />
      {activeSession && (
        <Suspense fallback={null}>
          <LazyFloatingMeetingWindow
            key={activeSession.meeting.id}
            session={activeSession}
            socket={socket}
            isSocketConnected={isConnected}
            signalingPingMs={signalingPingMs}
            iceServers={iceServers}
            windowMode={windowMode}
            onChangeWindowMode={setWindowMode}
            onCloseSession={closeSession}
            onMeetingsUpdated={notifyMeetingsChanged}
            onOpenMinutesForMeeting={handleOpenMinutes}
          />
        </Suspense>
      )}
    </>
  );
};

export function useMeetingSession(): MeetingSessionContextValue {
  const ctx = useContext(MeetingSessionContext);
  if (!ctx) {
    throw new Error("useMeetingSession must be used inside MeetingSessionProvider");
  }
  return ctx;
}
