import { useEffect, useRef, useState, useCallback } from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "@/shared/contexts/AuthContext";
import {
  clearPendingRealtimePresence,
  enqueueRealtimePresenceUpdate,
  useRealtimeStore,
} from "@/stores/realtimeStore";
import type { PresenceStatus, TeamNotificationEvent } from "./teamTypes";

export function useTeamSocket(
  onNotification?: (evt: TeamNotificationEvent) => void,
  onMeetingsChanged?: () => void,
) {
  const { token, user } = useAuth();
  const socketRef = useRef<Socket | null>(null);
  const [socketState, setSocketState] = useState<Socket | null>(null);
  const onNotifRef = useRef(onNotification);
  onNotifRef.current = onNotification;
  const onMeetingsChangedRef = useRef(onMeetingsChanged);
  onMeetingsChangedRef.current = onMeetingsChanged;

  const [isConnected, setIsConnected] = useState(false);
  const [signalingPingMs, setSignalingPingMs] = useState<number | null>(null);
  const [presenceMap, setPresenceMap] = useState<
    Record<string, { status: PresenceStatus; roomCode?: string }>
  >({});

  useEffect(() => {
    if (!user?.username) return;
    const authToken = token || localStorage.getItem("erp_token") || "";
    const socket = io(window.location.origin, {
      auth: { token: authToken },
      withCredentials: true,
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 3000,
      timeout: 10000,
    });

    socketRef.current = socket;
    setSocketState(socket);

    const measurePing = () => {
      if (!socket.connected) return;
      if (typeof document !== "undefined" && document.hidden) return;
      const sentAt = performance.now();
      socket.timeout(2500).emit("team:ping", sentAt, (err: any) => {
        if (!err) {
          const rtt = Math.max(1, Math.round(performance.now() - sentAt));
          setSignalingPingMs(rtt);
        }
      });
    };

    let pingInterval: number | null = null;
    let presenceBatchTimer: number | null = null;
    let pendingPresence: Record<string, { status: PresenceStatus; roomCode?: string }> = {};

    const flushPresenceBatch = () => {
      presenceBatchTimer = null;
      const batch = pendingPresence;
      pendingPresence = {};
      if (Object.keys(batch).length === 0) return;
      setPresenceMap((prev) => ({ ...prev, ...batch }));
    };

    const handleConnect = () => {
      setIsConnected(true);
      measurePing();
      if (pingInterval !== null) window.clearInterval(pingInterval);
      pingInterval = window.setInterval(measurePing, 3000);
    };

    const handleDisconnect = () => {
      setIsConnected(false);
      setSignalingPingMs(null);
      if (pingInterval !== null) {
        window.clearInterval(pingInterval);
        pingInterval = null;
      }
    };

    const handlePresenceSnapshot = (
      snap: Record<string, { status: PresenceStatus; roomCode?: string }>,
    ) => {
      if (snap && typeof snap === "object") {
        pendingPresence = {};
        if (presenceBatchTimer !== null) {
          window.clearTimeout(presenceBatchTimer);
          presenceBatchTimer = null;
        }
        setPresenceMap(snap);
        useRealtimeStore.getState().setPresenceSnapshot(snap);
      }
    };

    const handlePresenceUpdate = (payload: {
      username: string;
      status: PresenceStatus;
      roomCode?: string;
    }) => {
      if (!payload?.username) return;
      const entry = { status: payload.status, roomCode: payload.roomCode };
      pendingPresence[payload.username] = entry;
      enqueueRealtimePresenceUpdate(payload.username, entry);
      if (presenceBatchTimer === null) {
        presenceBatchTimer = window.setTimeout(flushPresenceBatch, 60);
      }
    };

    const handleNotification = (evt: TeamNotificationEvent) => {
      onNotifRef.current?.(evt);
    };

    const handleMeetingsChanged = () => {
      onMeetingsChangedRef.current?.();
    };

    socket.off("connect", handleConnect).on("connect", handleConnect);
    socket.off("disconnect", handleDisconnect).on("disconnect", handleDisconnect);
    socket.off("team:presence:snapshot", handlePresenceSnapshot).on("team:presence:snapshot", handlePresenceSnapshot);
    socket.off("team:presence:update", handlePresenceUpdate).on("team:presence:update", handlePresenceUpdate);
    socket.off("team:notification", handleNotification).on("team:notification", handleNotification);
    socket.off("team:meetings:changed", handleMeetingsChanged).on("team:meetings:changed", handleMeetingsChanged);

    return () => {
      if (pingInterval !== null) window.clearInterval(pingInterval);
      if (presenceBatchTimer !== null) window.clearTimeout(presenceBatchTimer);
      clearPendingRealtimePresence();
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("team:presence:snapshot", handlePresenceSnapshot);
      socket.off("team:presence:update", handlePresenceUpdate);
      socket.off("team:notification", handleNotification);
      socket.off("team:meetings:changed", handleMeetingsChanged);
      socket.disconnect();
      socketRef.current = null;
      setSocketState(null);
      setIsConnected(false);
      setSignalingPingMs(null);
    };
  }, [token, user?.username]);

  const setMyPresence = useCallback((status: PresenceStatus) => {
    socketRef.current?.emit("team:presence:set", { status });
  }, []);

  return {
    socket: socketState,
    socketRef,
    isConnected,
    signalingPingMs,
    presenceMap,
    setMyPresence,
  };
}
