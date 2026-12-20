import React from "react";
import { Link } from "react-router-dom";
import { motion, AnimatePresence } from "motion/react";
import {
  LogOut,
  MessageSquare,
  KeyRound,
  Moon,
  Sun,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/utils/format";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useLanguage } from "@/shared/contexts/LanguageContext";
import { useTheme } from "@/shared/contexts/ThemeContext";
import { ActivityNotificationsList } from "./ActivityNotificationsList";
import type { NotificationItem } from "@/shared/contexts/NotificationContext";

export interface UserMenuPopoverProps {
  user: any;
  logout: () => void;
  unreadCount: number;
  historyCount: number;
  notifications: NotificationItem[];
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  clearAll: () => void;
  showUserMenu: boolean;
  setShowUserMenu: React.Dispatch<React.SetStateAction<boolean>>;
  userMenuRef: React.RefObject<HTMLDivElement | null>;
}

export const UserMenuPopover = React.memo(function UserMenuPopover({
  user,
  logout,
  unreadCount,
  historyCount,
  notifications,
  markAsRead,
  markAllAsRead,
  clearAll,
  showUserMenu,
  setShowUserMenu,
  userMenuRef,
}: UserMenuPopoverProps) {
  const { t } = useLanguage();
  const { isDark, toggleTheme } = useTheme();
  const { openProfileModal } = useAuth();

  if (!user) return null;

  const initials = String(user?.username || "US")
    .substring(0, 2)
    .toUpperCase();
  const hasDailyPin = Boolean(user?.has_daily_pin);

  return (
    <div className="relative" ref={userMenuRef}>
      <button
        type="button"
        onClick={() => setShowUserMenu((prev) => !prev)}
        className={cn(
          "flex items-center gap-2 sm:gap-2.5 px-1.5 py-1 transition-all rounded-full group relative cursor-pointer",
          showUserMenu
            ? "bg-stone-100 ring-2 ring-stone-100"
            : "hover:bg-stone-50",
        )}
      >
        <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white dark:bg-stone-800 border border-stone-200/60 dark:border-stone-700 flex items-center justify-center shadow-2xs relative z-10">
          <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center relative">
            <div className="absolute inset-0 bg-stone-800 opacity-0 group-hover:opacity-5 transition-opacity" />
            {user?.avatar_url ? (
              <img
                src={user.avatar_url}
                alt={user?.name || user?.username || "Avatar"}
                className="w-full h-full object-cover relative z-20"
              />
            ) : (
              <span className="text-[11px] font-semibold text-stone-800 dark:text-stone-100 tracking-tight relative z-20">
                {initials}
              </span>
            )}
          </div>
          {unreadCount > 0 ? (
            <span
              title={`${unreadCount} unread message${unreadCount === 1 ? "" : "s"}`}
              className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 bg-rose-600 text-white border-2 border-white dark:border-stone-900 rounded-full flex items-center justify-center text-[10px] font-bold leading-none shadow-xs z-30 tabular-nums"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          ) : historyCount > 0 ? (
            <span className="absolute top-0 right-0 w-2.5 h-2.5 bg-stone-800 dark:bg-stone-100 border-2 border-white dark:border-stone-900 rounded-full z-30" />
          ) : null}
        </div>
        <div className="hidden md:flex items-center gap-1.5 pr-3">
          <span className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 uppercase tracking-[0.08em]">
            {String(user?.username || "User")}
          </span>
        </div>
      </button>

      <AnimatePresence>
        {showUserMenu && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="absolute right-0 mt-2.5 w-80 bg-white/95 backdrop-blur-xl rounded-2xl border border-stone-200/80 shadow-[0_20px_50px_-12px_rgba(28,25,23,0.16)] z-[100] overflow-hidden"
          >
            {/* Profile Header (Clickable to open Profile Photo Editor) */}
            <button
              type="button"
              onClick={() => {
                setShowUserMenu(false);
                openProfileModal("profile");
              }}
              className="w-full px-4 py-3.5 border-b border-stone-100 flex items-center gap-3 text-left hover:bg-stone-50/70 transition-colors cursor-pointer group"
            >
              <div className="w-9 h-9 rounded-full bg-stone-100 text-stone-800 border border-stone-200/70 flex items-center justify-center text-xs font-semibold shrink-0 overflow-hidden">
                {user?.avatar_url ? (
                  <img
                    src={user.avatar_url}
                    alt={user?.name || user?.username || "Avatar"}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  initials
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-stone-900 truncate">
                  {user?.name || user?.username}
                </p>
                <p className="text-[11px] font-normal text-stone-400 truncate mt-0.5">
                  {user?.role} · {user?.level || "Staff"}
                </p>
              </div>
              <ChevronRight className="w-3.5 h-3.5 text-stone-300 group-hover:text-stone-500 transition-colors shrink-0" />
            </button>

            {/* Flat Quick Message Link */}
            <Link
              to="/forum"
              onClick={() => setShowUserMenu(false)}
              className="px-4 py-2.5 border-b border-stone-100 flex items-center justify-between gap-2 text-xs hover:bg-stone-50/80 transition-colors"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <MessageSquare
                  className={cn(
                    "w-4 h-4 shrink-0",
                    unreadCount > 0 ? "text-rose-600" : "text-stone-400",
                  )}
                />
                <span
                  className={cn(
                    "truncate",
                    unreadCount > 0
                      ? "font-semibold text-stone-900"
                      : "font-medium text-stone-700",
                  )}
                >
                  {unreadCount > 0
                    ? `${unreadCount} Unread Message${unreadCount === 1 ? "" : "s"}`
                    : "Messages"}
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {unreadCount > 0 && (
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
                )}
                <ChevronRight className="w-3.5 h-3.5 text-stone-300" />
              </span>
            </Link>

            {/* Unified Activity & Notifications Feed */}
            <ActivityNotificationsList
              notifications={notifications}
              unreadCount={historyCount}
              markAsRead={markAsRead}
              markAllAsRead={markAllAsRead}
              clearAll={clearAll}
              onClose={() => setShowUserMenu(false)}
              title={t("Activity & Notifications")}
              markAllLabel={t("Mark read")}
              clearLabel={t("Clear")}
              emptyLabel={t("No recent activity")}
            />

            {/* Profile & Daily Auth PIN Link */}
            <button
              type="button"
              onClick={() => {
                setShowUserMenu(false);
                openProfileModal("pin");
              }}
              className="w-full px-4 py-2.5 border-t border-stone-100 flex items-center justify-between gap-3 text-left hover:bg-stone-50/80 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <KeyRound className="w-4 h-4 text-stone-400 shrink-0 stroke-[1.7]" />
                <span className="text-xs font-medium text-stone-700 truncate">
                  Profile &amp; Auth PIN
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className={cn(
                    "w-1.5 h-1.5 rounded-full",
                    hasDailyPin ? "bg-emerald-500" : "bg-amber-500",
                  )}
                />
                <span
                  className={cn(
                    "text-[11px] font-medium",
                    hasDailyPin ? "text-stone-500" : "text-amber-600",
                  )}
                >
                  {hasDailyPin ? "PIN Active" : "Not Set"}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-stone-300" />
              </div>
            </button>

            {/* Appearance Toggle */}
            <div className="px-4 py-2.5 border-t border-stone-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {isDark ? (
                  <Moon className="w-4 h-4 text-stone-500 shrink-0 stroke-[1.7]" />
                ) : (
                  <Sun className="w-4 h-4 text-stone-500 shrink-0 stroke-[1.7]" />
                )}
                <span className="text-xs font-medium text-stone-700 tracking-tight truncate">
                  {isDark ? "Dark Mode" : "Light Mode"}
                </span>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={isDark}
                aria-label={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
                onClick={(e) => toggleTheme(e)}
                className="theme-toggle-switch"
              >
                <span className="theme-toggle-thumb">
                  {isDark ? (
                    <Moon
                      key="moon"
                      className="w-3.5 h-3.5 stroke-[2] theme-toggle-icon-anim"
                    />
                  ) : (
                    <Sun
                      key="sun"
                      className="w-3.5 h-3.5 stroke-[2] theme-toggle-icon-anim"
                    />
                  )}
                </span>
              </button>
            </div>

            {/* Sign Out Footer */}
            <div className="p-2 border-t border-stone-100">
              <button
                type="button"
                onClick={logout}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 hover:bg-rose-50/70 text-stone-600 hover:text-rose-600 transition-colors rounded-xl text-xs font-medium cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>Sign Out</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
