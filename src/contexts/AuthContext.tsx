import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { apiFetch, setApiAuthSession } from "../utils/api";
import { invalidateSmartCache } from "../utils/clientCache";
import { clearAllLocalErpCaches } from "../services/localOfflineDbService";

export type Role =
  | "FC"
  | "ADMIN"
  | "SUPERADMIN"
  | "BOD"
  | "DIRECTOR"
  | "ENGINEERING"
  | "PPIC"
  | "PURCHASING"
  | "WAREHOUSE"
  | "QA_QC"
  | "PRODUCTION"
  | "SALES"
  | "FINANCE"
  | "HR"
  | string;

export type Level = "STAFF" | "SUPERVISOR" | "MANAGER" | "SUPER_ADMIN" | string;

export interface User {
  id: string | number;
  username: string;
  name: string;
  role: Role;
  level?: Level;
  department?: string;
  email?: string;
  status?: string;
  avatar_url?: string | null;
  has_daily_pin?: boolean;
  menu_permissions?: Record<string, string>;
  custom_permissions?: Record<string, string>;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthChecking: boolean;
  dailyAuthKey: string;
  login: (userData: User, authToken?: string, dailyAuthKey?: string) => void;
  logout: () => void;
  hasPermission: (menuKey: string, requiredLevel?: "READ" | "WRITE") => boolean;
  updateUserProfileLocal: (patch: Partial<User>) => void;
  refreshUser: () => Promise<void>;
  isProfileModalOpen: boolean;
  profileModalInitialTab: "profile" | "pin";
  openProfileModal: (initialTab?: "profile" | "pin") => void;
  closeProfileModal: () => void;
  missingPinWarning: { isOpen: boolean; contextLabel?: string };
  openMissingPinWarning: (contextLabel?: string) => void;
  closeMissingPinWarning: () => void;
  requireDailyPin: (contextLabel?: string) => boolean;
}

const AuthContext = createContext<AuthContextType | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<User | null>(() => {
    try {
      const saved = localStorage.getItem("erp_user");
      return saved ? JSON.parse(saved) : null;
    } catch (e) {
      console.error("Failed to parse user from localStorage:", e);
      localStorage.removeItem("erp_user");
      return null;
    }
  });

  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem("erp_token");
    } catch {
      return null;
    }
  });

  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(() => {
    try {
      return Boolean(localStorage.getItem("erp_user"));
    } catch {
      return false;
    }
  });

  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [profileModalInitialTab, setProfileModalInitialTab] = useState<
    "profile" | "pin"
  >("profile");
  const [missingPinWarning, setMissingPinWarning] = useState<{
    isOpen: boolean;
    contextLabel?: string;
  }>({ isOpen: false });

  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;

  useEffect(() => {
    setApiAuthSession(user, token);
  }, [user, token]);

  const updateUserProfileLocal = useCallback((patch: Partial<User>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const merged = { ...prev, ...patch };
      try {
        localStorage.setItem("erp_user", JSON.stringify(merged));
      } catch {}
      return merged;
    });
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const res = await apiFetch<{ success?: boolean; user?: User }>(
        "/api/auth/me",
        { skipCache: true },
      );
      if (res.ok && res.data?.user) {
        setUser((prev) => {
          const merged = prev
            ? { ...prev, ...res.data!.user }
            : res.data!.user!;
          try {
            localStorage.setItem("erp_user", JSON.stringify(merged));
          } catch {}
          return merged;
        });
      }
    } catch {}
  }, []);

  // Verify restored localStorage session against backend on mount before mounting ERP views
  useEffect(() => {
    if (!isAuthChecking) return;

    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<{ success?: boolean; user?: User }>(
          "/api/auth/me",
          { skipCache: true },
        );
        if (cancelled) return;

        if (res.ok && res.data?.user) {
          setUser((prev) => {
            const merged = prev
              ? { ...prev, ...res.data!.user }
              : res.data!.user!;
            try {
              localStorage.setItem("erp_user", JSON.stringify(merged));
            } catch {}
            return merged;
          });
        } else if (res.status === 401) {
          setUser(null);
          setToken(null);
          try {
            localStorage.removeItem("erp_user");
            localStorage.removeItem("erp_token");
          } catch {}
          setApiAuthSession(null, null);
          invalidateSmartCache();
        }
      } catch {
        // Keep restored session on transient network failure (e.g. offline mode)
      } finally {
        if (!cancelled) {
          setIsAuthChecking(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthChecking]);

  // Synchronize client IndexedDB / SmartCache with backend db_reset_epoch so wiped/reset records never linger
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        const serverEpoch = data?.dbResetEpoch;
        if (serverEpoch !== undefined && serverEpoch !== null) {
          const serverEpochStr = String(serverEpoch);
          const storedEpoch = localStorage.getItem("erp_db_reset_epoch");
          if (storedEpoch !== serverEpochStr) {
            await clearAllLocalErpCaches({
              clearDrafts: storedEpoch !== null,
              clearNotifications: storedEpoch !== null,
            });
            localStorage.setItem("erp_db_reset_epoch", serverEpochStr);
          }
        }
      } catch {
        // Ignore offline health check failures
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(
    (userData: User, authToken?: string, _serverDailyAuthKey?: string) => {
      setIsAuthChecking(false);
      setUser(userData);
      try {
        localStorage.setItem("erp_user", JSON.stringify(userData));
        if (authToken) {
          setToken(authToken);
          localStorage.setItem("erp_token", authToken);
        }
      } catch (e) {
        console.error("Failed to save session to localStorage:", e);
      }
      setApiAuthSession(userData, authToken ?? tokenRef.current);
    },
    [],
  );

  const logout = useCallback(() => {
    setIsAuthChecking(false);
    setIsProfileModalOpen(false);
    setMissingPinWarning({ isOpen: false });
    try {
      fetch("/api/users/logout", {
        method: "POST",
        credentials: "same-origin",
      }).catch(() => {});
    } catch {}
    setUser(null);
    setToken(null);
    try {
      localStorage.removeItem("erp_user");
      localStorage.removeItem("erp_token");
    } catch {}
    setApiAuthSession(null, null);
    invalidateSmartCache();
    void clearAllLocalErpCaches({ clearDrafts: false });
  }, []);

  const openProfileModal = useCallback(
    (initialTab: "profile" | "pin" = "profile") => {
      setMissingPinWarning({ isOpen: false });
      setProfileModalInitialTab(initialTab);
      setIsProfileModalOpen(true);
    },
    [],
  );

  const closeProfileModal = useCallback(() => {
    setIsProfileModalOpen(false);
  }, []);

  const openMissingPinWarning = useCallback((contextLabel?: string) => {
    setMissingPinWarning({ isOpen: true, contextLabel });
  }, []);

  const closeMissingPinWarning = useCallback(() => {
    setMissingPinWarning({ isOpen: false });
  }, []);

  const requireDailyPin = useCallback(
    (contextLabel?: string): boolean => {
      if (user?.has_daily_pin) {
        return true;
      }
      setMissingPinWarning({ isOpen: true, contextLabel });
      return false;
    },
    [user?.has_daily_pin],
  );

  // Listen for global 401 unauthorized events & missing PIN events
  useEffect(() => {
    const handleUnauthorized = () => {
      setIsAuthChecking(false);
      setIsProfileModalOpen(false);
      setMissingPinWarning({ isOpen: false });
      setUser(null);
      setToken(null);
      try {
        localStorage.removeItem("erp_user");
        localStorage.removeItem("erp_token");
      } catch {}
      setApiAuthSession(null, null);
      invalidateSmartCache();
    };

    const handleDailyPinRequired = (evt: Event) => {
      const detail = (evt as CustomEvent)?.detail;
      setMissingPinWarning({
        isOpen: true,
        contextLabel:
          typeof detail?.error === "string" ? undefined : undefined,
      });
    };

    window.addEventListener("api:unauthorized", handleUnauthorized);
    window.addEventListener("auth:daily-pin-required", handleDailyPinRequired);
    return () => {
      window.removeEventListener("api:unauthorized", handleUnauthorized);
      window.removeEventListener(
        "auth:daily-pin-required",
        handleDailyPinRequired,
      );
    };
  }, []);

  // Periodic presence heartbeat for active session
  useEffect(() => {
    if (!user?.username || isAuthChecking) return;

    const sendHeartbeat = () => {
      const isMobile =
        typeof window !== "undefined" && window.innerWidth < 768
          ? "Mobile"
          : "Desktop";
      fetch("/api/users/heartbeat", {
        method: "PUT",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ device_type: isMobile }),
      })
        .then((res) => {
          if (res.status === 401) {
            window.dispatchEvent(new CustomEvent("api:unauthorized"));
          }
        })
        .catch(() => {});
    };

    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 60000);
    return () => clearInterval(interval);
  }, [user?.username, token, isAuthChecking]);

  const hasPermission = useCallback(
    (menuKey: string, requiredLevel: "READ" | "WRITE" = "READ"): boolean => {
      if (!user) return false;
      if (
        user.role === "FC" ||
        user.role === "ADMIN" ||
        user.role === "SUPERADMIN" ||
        user.role === "BOD" ||
        user.role === "DIRECTOR"
      ) {
        return true;
      }

      const perms = user.menu_permissions || {};
      const userLevel = perms[menuKey] || "READ";

      if (userLevel === "NONE") return false;
      if (requiredLevel === "WRITE" && userLevel !== "WRITE") return false;
      return true;
    },
    [user],
  );

  const contextValue = useMemo<AuthContextType>(
    () => ({
      user,
      token,
      isAuthChecking,
      dailyAuthKey: "",
      login,
      logout,
      hasPermission,
      updateUserProfileLocal,
      refreshUser,
      isProfileModalOpen,
      profileModalInitialTab,
      openProfileModal,
      closeProfileModal,
      missingPinWarning,
      openMissingPinWarning,
      closeMissingPinWarning,
      requireDailyPin,
    }),
    [
      user,
      token,
      isAuthChecking,
      login,
      logout,
      hasPermission,
      updateUserProfileLocal,
      refreshUser,
      isProfileModalOpen,
      profileModalInitialTab,
      openProfileModal,
      closeProfileModal,
      missingPinWarning,
      openMissingPinWarning,
      closeMissingPinWarning,
      requireDailyPin,
    ],
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
};
