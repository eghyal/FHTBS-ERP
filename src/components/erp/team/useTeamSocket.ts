import { useEffect, useRef, useState, useCallback } from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "@/contexts/AuthContext";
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
      const sentAt = performance.now();
      socket.timeout(2500).emit("team:ping", sentAt, (err: any) => {
        if (!err) {
          const rtt = Math.max(1, Math.round(performance.now() - sentAt));
          setSignalingPingMs(rtt);
        }
      });
    };

    let pingInterval: number | null = null;
    socket.on("connect", () => {
      setIsConnected(true);
      measurePing();
      if (pingInterval !== null) window.clearInterval(pingInterval);
      pingInterval = window.setInterval(measurePing, 3000);
    });
    socket.on("disconnect", () => {
      setIsConnected(false);
      setSignalingPingMs(null);
      if (pingInterval !== null) {
        window.clearInterval(pingInterval);
        pingInterval = null;
      }
    });

    socket.on(
      "team:presence:snapshot",
      (snap: Record<string, { status: PresenceStatus; roomCode?: string }>) => {
        if (snap && typeof snap === "object") {
          setPresenceMap(snap);
        }
      },
    );

    socket.on(
      "team:presence:update",
      (payload: { username: string; status: PresenceStatus; roomCode?: string }) => {
        if (!payload?.username) return;
        setPresenceMap((prev) => ({
          ...prev,
          [payload.username]: { status: payload.status, roomCode: payload.roomCode },
        }));
      },
    );

    socket.on("team:notification", (evt: TeamNotificationEvent) => {
      onNotifRef.current?.(evt);
    });

    socket.on("team:meetings:changed", () => {
      onMeetingsChangedRef.current?.();
    });

    return () => {
      if (pingInterval !== null) window.clearInterval(pingInterval);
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
