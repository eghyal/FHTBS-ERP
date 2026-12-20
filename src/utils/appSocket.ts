import { io, type Socket } from "socket.io-client";

let sharedSocket: Socket | null = null;
let refCount = 0;
let idleDisconnectTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Acquires a shared, ref-counted Socket.IO connection for non-meeting ERP pages
 * (production detail, live dashboards) to avoid opening duplicate connections.
 */
export function acquireAppSocket(): Socket {
  if (idleDisconnectTimer !== null) {
    clearTimeout(idleDisconnectTimer);
    idleDisconnectTimer = null;
  }

  if (!sharedSocket) {
    const token =
      typeof window !== "undefined" ? localStorage.getItem("erp_token") || undefined : undefined;
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    sharedSocket = io(origin, {
      path: "/socket.io",
      transports: ["websocket", "polling"],
      auth: token ? { token } : undefined,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
    });
  }

  refCount += 1;
  return sharedSocket;
}

export function releaseAppSocket(): void {
  refCount = Math.max(0, refCount - 1);
  if (refCount === 0 && sharedSocket) {
    if (idleDisconnectTimer !== null) {
      clearTimeout(idleDisconnectTimer);
    }
    idleDisconnectTimer = setTimeout(() => {
      if (refCount === 0 && sharedSocket) {
        sharedSocket.disconnect();
        sharedSocket = null;
      }
      idleDisconnectTimer = null;
    }, 3000);
  }
}
