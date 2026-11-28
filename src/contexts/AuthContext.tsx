import React, { createContext, useContext, useState, useEffect, useMemo } from "react";
import { apiFetch, setApiAuthSession } from "../utils/api";
import { invalidateSmartCache } from "../utils/smartCache";
import { getDailyAuthKey, setClientDailyAuthKeyCache } from "../utils/auth";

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

  const [dailyKeyVersion, setDailyKeyVersion] = useState(0);

  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(() => {
    try {
      return Boolean(localStorage.getItem("erp_user"));
    } catch {
      return false;
    }
  });

  useEffect(() => {
    setApiAuthSession(user, token);
  }, [user, token]);

  // Verify restored localStorage session against backend on mount before mounting ERP views
  useEffect(() => {
    if (!isAuthChecking) return;

    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<{ success?: boolean; user?: User; dailyAuthKey?: string }>(
          "/api/auth/me",
          { skipCache: true },
        );
        if (cancelled) return;

        if (res.ok && res.data?.user) {
          if (res.data.dailyAuthKey) {
            setClientDailyAuthKeyCache(res.data.user.username, res.data.dailyAuthKey);
            setDailyKeyVersion((v) => v + 1);
          }
          setUser((prev) => {
            const merged = prev ? { ...prev, ...res.data!.user } : res.data!.user!;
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

  const login = (userData: User, authToken?: string, serverDailyAuthKey?: string) => {
    setIsAuthChecking(false);
    if (serverDailyAuthKey) {
      setClientDailyAuthKeyCache(userData.username, serverDailyAuthKey);
      setDailyKeyVersion((v) => v + 1);
    }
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
    setApiAuthSession(userData, authToken ?? token);
  };

  const logout = () => {
    setIsAuthChecking(false);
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
  };

  // Listen for global 401 unauthorized events
  useEffect(() => {
    const handleUnauthorized = () => {
      setIsAuthChecking(false);
      setUser(null);
      setToken(null);
      try {
        localStorage.removeItem("erp_user");
        localStorage.removeItem("erp_token");
      } catch {}
      setApiAuthSession(null, null);
      invalidateSmartCache();
    };

    window.addEventListener("api:unauthorized", handleUnauthorized);
    return () => {
      window.removeEventListener("api:unauthorized", handleUnauthorized);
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

  // Sync server-issued Daily Auth Key whenever user logs in so auto-generated local secrets stay aligned
  useEffect(() => {
    if (!user?.username || isAuthChecking) return;
    let cancelled = false;
    apiFetch<{ success?: boolean; key?: string }>("/api/auth/daily-key", { skipCache: true })
      .then((res) => {
        if (!cancelled && res.ok && res.data?.key) {
          setClientDailyAuthKeyCache(user.username, res.data.key);
          setDailyKeyVersion((v) => v + 1);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user?.username, isAuthChecking]);

  const dailyAuthKey = useMemo(
    () => getDailyAuthKey(user?.username),
    [user?.username, dailyKeyVersion],
  );

  const hasPermission = (
    menuKey: string,
    requiredLevel: "READ" | "WRITE" = "READ",
  ): boolean => {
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
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthChecking,
        dailyAuthKey,
        login,
        logout,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
};
