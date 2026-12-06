import React, { useState, useEffect, useRef, useCallback } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { useNotifications } from "@/contexts/NotificationContext";
import {
  Users,
  Briefcase,
  Award,
  Repeat,
  LogOut,
  Clock,
  User,
  Home,
  CheckCircle2,
  CalendarDays,
  DollarSign,
  UserCheck,
  PieChart,
  Pencil,
  ArrowUp,
  ArrowDown,
  Settings,
  LayoutGrid,
  X,
  Moon,
  Sun,
  Receipt,
  ChevronRight,
  KeyRound,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useTheme } from "@/contexts/ThemeContext";
import { ScopedLenisProvider } from "@/contexts/SmoothScrollContext";
import { ActivityNotificationsList } from "@/components/layouts/header/ActivityNotificationsList";

export default function HrLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { user, logout, openProfileModal } = useAuth();
  const { isDark, toggleTheme, appLogo } = useTheme();
  const {
    notifications,
    unreadCount: historyCount,
    markAsRead,
    markAllAsRead,
    clearAll,
  } = useNotifications();

  const [time, setTime] = useState("");
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [isGridOpen, setIsGridOpen] = useState(false);
  const [isEditDrawerOpen, setIsEditDrawerOpen] = useState(false);

  const userMenuRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const mainContentRef = useRef<HTMLDivElement>(null);

  // Live WIB clock (ERP HeaderClock standard)
  const updateTime = useCallback(() => {
    const now = new Date();
    const options: Intl.DateTimeFormatOptions = {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    };
    setTime(new Intl.DateTimeFormat("en-GB", options).format(now));
  }, []);

  useEffect(() => {
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, [updateTime]);

  // Click outside to close user dropdown & dock pop-up
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(event.target as Node)
      ) {
        setShowUserMenu(false);
      }
      if (
        dockRef.current &&
        !dockRef.current.contains(event.target as Node)
      ) {
        setIsGridOpen(false);
        setIsEditDrawerOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSignOut = () => {
    logout();
    window.location.href = "/hr-login";
  };

  const params = new URLSearchParams(location.search);
  const currentTab = params.get("tab") || "dashboard";

  const menuItems = [
    {
      id: "dashboard",
      name: "Overview",
      hint: "Pulse & KPI",
      icon: <PieChart className="w-6 h-6" />,
      accentBg: "bg-[#FFF2EE]",
      accentText: "text-[#F25730]",
      activeGrad: "from-[#F25730] to-[#FF7852]",
      glow: "shadow-[#F25730]/25",
    },
    {
      id: "directory",
      name: "Directory",
      hint: "Team & Salary",
      icon: <Users className="w-6 h-6" />,
      accentBg: "bg-emerald-50",
      accentText: "text-emerald-600",
      activeGrad: "from-emerald-600 to-emerald-700",
      glow: "shadow-emerald-500/25",
    },
    {
      id: "attendance",
      name: "Attendance",
      hint: "Shifts & GPS",
      icon: <Clock className="w-6 h-6" />,
      accentBg: "bg-stone-100",
      accentText: "text-stone-700",
      activeGrad: "from-stone-800 to-stone-900",
      glow: "shadow-stone-900/20",
    },
    {
      id: "leave",
      name: "Time Off",
      hint: "Annual Leave",
      icon: <CalendarDays className="w-6 h-6" />,
      accentBg: "bg-amber-50",
      accentText: "text-amber-600",
      activeGrad: "from-amber-500 to-orange-500",
      glow: "shadow-amber-500/25",
    },
    {
      id: "payroll",
      name: "Payroll",
      hint: "PRq & Slips",
      icon: <DollarSign className="w-6 h-6" />,
      accentBg: "bg-emerald-50",
      accentText: "text-emerald-600",
      activeGrad: "from-[#059669] to-[#0D9488]",
      glow: "shadow-emerald-600/30",
    },
    {
      id: "vacancies",
      name: "Vacancies",
      hint: "Open Roles",
      icon: <Briefcase className="w-6 h-6" />,
      accentBg: "bg-rose-50",
      accentText: "text-rose-600",
      activeGrad: "from-rose-500 to-pink-600",
      glow: "shadow-rose-500/25",
    },
    {
      id: "candidates",
      name: "Candidates",
      hint: "Hiring Funnel",
      icon: <UserCheck className="w-6 h-6" />,
      accentBg: "bg-emerald-50",
      accentText: "text-emerald-700",
      activeGrad: "from-emerald-600 to-emerald-700",
      glow: "shadow-emerald-600/20",
    },
    {
      id: "kpi",
      name: "Appraisals",
      hint: "360° Review",
      icon: <Award className="w-6 h-6" />,
      accentBg: "bg-orange-50",
      accentText: "text-orange-600",
      activeGrad: "from-orange-500 to-[#F25730]",
      glow: "shadow-orange-500/25",
    },
    {
      id: "handover",
      name: "Offboarding",
      hint: "Clearance",
      icon: <Repeat className="w-6 h-6" />,
      accentBg: "bg-amber-50",
      accentText: "text-amber-700",
      activeGrad: "from-amber-600 to-orange-600",
      glow: "shadow-amber-600/25",
    },
    {
      id: "settings",
      name: "Portal CMS",
      hint: "Brand & Privacy",
      icon: <Settings className="w-6 h-6" />,
      accentBg: "bg-stone-100",
      accentText: "text-stone-700",
      activeGrad: "from-[#0284C7] to-[#2563EB]",
      glow: "shadow-stone-900/20",
    },
  ];

  const [menuOrder, setMenuOrder] = useState<string[]>(() => {
    const saved = localStorage.getItem("hr_menu_order");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const updated = parsed.filter((id: string) => id !== "event");
          if (!updated.includes("settings")) updated.push("settings");
          return updated;
        }
      } catch {}
    }
    return menuItems.map((m) => m.id);
  });

  useEffect(() => {
    localStorage.setItem("hr_menu_order", JSON.stringify(menuOrder));
  }, [menuOrder]);

  const tabsToDisplay = menuOrder
    .map((id) => menuItems.find((i) => i.id === id)!)
    .filter(Boolean);

  // Primary 3 modules shown in the 3-column main dock bar:
  // Always shows the first 2 pinned modules + either the 3rd pinned module OR the active module if it's outside the top 3
  const primaryThreeTabs = React.useMemo(() => {
    const topThree = tabsToDisplay.slice(0, 3);
    if (topThree.some((t) => t.id === currentTab)) {
      return topThree;
    }
    const activeItem =
      tabsToDisplay.find((t) => t.id === currentTab) || topThree[2];
    return [topThree[0], topThree[1], activeItem].filter(Boolean);
  }, [tabsToDisplay, currentTab]);

  const moveCustomItem = (index: number, direction: "up" | "down") => {
    const newOrder = [...menuOrder];
    if (direction === "up" && index > 0) {
      [newOrder[index - 1], newOrder[index]] = [
        newOrder[index],
        newOrder[index - 1],
      ];
    } else if (direction === "down" && index < newOrder.length - 1) {
      [newOrder[index + 1], newOrder[index]] = [
        newOrder[index],
        newOrder[index + 1],
      ];
    }
    setMenuOrder(newOrder);
  };

  return (
    <ScopedLenisProvider
      wrapperRef={mainRef}
      contentRef={mainContentRef}
      refreshKey={`${location.pathname}${location.search}`}
    >
    <div className="hris-theme h-screen bg-[#F5F5F8] dark:bg-[#0c0e13] text-[#121318] dark:text-[#eaedf5] font-sans selection:bg-[#FFE3DA] selection:text-[#F25730] flex overflow-hidden relative">
      {/* Lightweight single-layer radial aurora backlight (zero animated blur-[140px] GPU textures) */}
      <div
        className="fixed inset-0 pointer-events-none z-0 opacity-90 dark:opacity-100"
        style={{
          backgroundImage:
            "radial-gradient(620px 620px at 8% 4%, rgba(255, 120, 82, 0.14), transparent 72%), radial-gradient(560px 560px at 94% 28%, rgba(16, 185, 129, 0.11), transparent 72%), radial-gradient(640px 640px at 42% 96%, rgba(251, 191, 36, 0.10), transparent 72%)",
        }}
        aria-hidden="true"
      />

      {/* Main Scrollable Content Area */}
      <main
        ref={mainRef}
        className="flex-1 flex flex-col min-w-0 overflow-y-auto custom-scrollbar relative z-10 w-full"
      >
        <div ref={mainContentRef} className="min-h-full flex flex-col w-full">
        {/* Minimal Airy Top Bar (NO Redundant Navigation Bar) */}
        <header className="sticky top-0 z-30 bg-white/85 backdrop-blur-md border-b border-white/80 shadow-[0_4px_24px_rgba(18,19,24,0.03)] w-full px-4 py-3 sm:px-6 md:px-10">
          <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-4">
            {/* Brand Identity — FHTBS "People & Culture" */}
            <Link to="/hr" className="flex items-center gap-3.5 group">
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-white border border-white shadow-[0_8px_20px_rgba(18,19,24,0.06)] flex items-center justify-center group-hover:scale-105 transition-transform">
                <img
                  src={appLogo}
                  alt="Logo"
                  onError={(e) => {
                    e.currentTarget.src = "/logo.png";
                  }}
                  className="w-6 h-6 object-contain"
                />
              </div>
              <div className="flex flex-col">
                <div className="flex items-baseline gap-2">
                  <span className="text-lg sm:text-xl font-extrabold tracking-[-0.03em] text-[#121318]">
                    FHTBS
                  </span>
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-white/95 border border-white text-[10px] font-bold tracking-wider uppercase text-[#F25730] shadow-2xs">
                    People &amp; Culture
                  </span>
                </div>
              </div>
            </Link>

              {/* Right Minimal Clock (ERP Standard) & Profile Button */}
            <div
              className="flex items-center gap-3 relative shrink-0"
              ref={userMenuRef}
            >
              <Link
                to="/operational"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/90 hover:bg-white border border-stone-200/80 text-[11px] font-bold text-stone-700 hover:text-stone-950 shadow-2xs transition-all"
                title="Open Operational OPEX Hub (/operational)"
              >
                <Receipt className="w-3.5 h-3.5 text-[#F25730]" />
                <span className="hidden sm:inline">Operational</span>
              </Link>

              <Link
                to="/erp"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/90 hover:bg-white border border-stone-200/80 text-[11px] font-bold text-stone-700 hover:text-stone-950 shadow-2xs transition-all"
                title="Switch to ERP Workspace (Dashboard, Message, General, ESS)"
              >
                <Home className="w-3.5 h-3.5 text-[#F25730]" />
                <span className="hidden sm:inline">ERP Workspace</span>
              </Link>

              <div className="flex items-center gap-2 text-[11px] text-stone-500 font-medium">
                <div className="flex items-center gap-1.5 bg-stone-50 px-3 py-1.5 rounded-full border border-stone-100 shadow-inner">
                  <div className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.5)]" />
                  <span className="font-mono text-stone-600">
                    {time || "--:--:--"}
                  </span>
                </div>
              </div>

              <button
                onClick={() => setShowUserMenu(!showUserMenu)}
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-gradient-to-br from-[#1E2028] to-[#121318] text-white flex items-center justify-center text-xs sm:text-sm font-extrabold shadow-[0_8px_20px_rgba(18,19,24,0.16)] hover:scale-105 transition-all relative cursor-pointer border border-white/20"
              >
                <div className="w-full h-full rounded-2xl overflow-hidden flex items-center justify-center">
                  {user?.avatar_url ? (
                    <img
                      src={user.avatar_url}
                      alt={user?.name || user?.username || "Avatar"}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    String(user?.username || "US")
                      .substring(0, 2)
                      .toUpperCase()
                  )}
                </div>
                {historyCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-[#F25730] border-2 border-white rounded-full z-20" />
                )}
              </button>

              {/* Unified Minimalist User Menu Dropdown */}
              <AnimatePresence>
                {showUserMenu && user && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.97 }}
                    transition={{ duration: 0.18, ease: "easeOut" }}
                    className="absolute top-[calc(100%+10px)] right-0 w-80 bg-white/95 backdrop-blur-xl rounded-2xl border border-stone-200/80 shadow-[0_20px_50px_-12px_rgba(28,25,23,0.16)] z-[100] overflow-hidden"
                  >
                    {/* Profile Header */}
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
                          String(user?.username || "US")
                            .substring(0, 2)
                            .toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-stone-900 truncate">
                          {String(user?.name || user?.username || "User")}
                        </p>
                        <p className="text-[11px] font-normal text-stone-400 truncate mt-0.5">
                          People &amp; Culture
                        </p>
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 text-stone-300 group-hover:text-stone-500 transition-colors shrink-0" />
                    </button>

                    {/* Flat Quick Navigation Rows */}
                    <div className="divide-y divide-stone-100 border-b border-stone-100">
                      <Link
                        to="/operational"
                        onClick={() => setShowUserMenu(false)}
                        className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-stone-50/80 transition-colors"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Receipt className="w-4 h-4 text-stone-400 shrink-0" />
                          <span className="font-medium text-stone-700 truncate">
                            Operational OPEX
                          </span>
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-stone-300 shrink-0" />
                      </Link>
                      <Link
                        to="/erp"
                        onClick={() => setShowUserMenu(false)}
                        className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-stone-50/80 transition-colors"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Home className="w-4 h-4 text-stone-400 shrink-0" />
                          <span className="font-medium text-stone-700 truncate">
                            ERP Workspace
                          </span>
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-stone-300 shrink-0" />
                      </Link>
                    </div>

                    {/* Unified Activity & Notifications Feed */}
                    <ActivityNotificationsList
                      notifications={notifications}
                      unreadCount={historyCount}
                      markAsRead={markAsRead}
                      markAllAsRead={markAllAsRead}
                      clearAll={clearAll}
                      onClose={() => setShowUserMenu(false)}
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
                            user?.has_daily_pin ? "bg-emerald-500" : "bg-amber-500",
                          )}
                        />
                        <span
                          className={cn(
                            "text-[11px] font-medium",
                            user?.has_daily_pin ? "text-stone-500" : "text-amber-600",
                          )}
                        >
                          {user?.has_daily_pin ? "PIN Active" : "Not Set"}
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
                        aria-label={
                          isDark ? "Switch to Light Mode" : "Switch to Dark Mode"
                        }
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
                        onClick={handleSignOut}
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
          </div>
        </header>

        {/* Main Workspace Container */}
        <div className="flex-1 relative z-10 pt-5 pb-36 px-4 sm:px-6 md:pt-8 md:pb-40 md:px-10">
          <div className="max-w-[1440px] mx-auto w-full">{children}</div>
        </div>
        </div>
      </main>

      {/* =====================================================================
          ENLARGED, ELEGANT 3-COLUMN FLOATING GLASS DOCK (WITH 3-COL POP-UP)
          ===================================================================== */}
      <div
        ref={dockRef}
        className="fixed left-1/2 -translate-x-1/2 bottom-5 sm:bottom-6 z-50 w-full max-w-[680px] px-3 sm:px-4"
      >
        {/* 3-Column Pop-up All Modules Launcher (Layered Above the Dock) */}
        <AnimatePresence>
          {isGridOpen && (
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.96 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className="mb-3 bg-white/82 backdrop-blur-3xl rounded-[32px] border border-white p-4 sm:p-5 shadow-[0_30px_80px_-15px_rgba(18,19,24,0.22),inset_0_1px_1px_rgba(255,255,255,1)]"
            >
              {/* Pop-up Header */}
              <div className="flex items-center justify-between pb-3.5 mb-3.5 border-b border-stone-200/60 px-1">
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold tracking-tight text-[#121318]">
                    {isEditDrawerOpen
                      ? "Customize Dock Order"
                      : "All People Modules"}
                  </h3>
                  <p className="text-xs font-normal text-[#8E929F]">
                    {isEditDrawerOpen
                      ? "Top 3 modules appear directly on your main dock"
                      : "Select any workspace module below"}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditDrawerOpen(!isEditDrawerOpen)}
                    className={cn(
                      "px-3.5 py-2 rounded-2xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer",
                      isEditDrawerOpen
                        ? "bg-[#121318] text-white shadow-sm"
                        : "bg-white/90 hover:bg-white text-[#32353E] border border-stone-200/80 shadow-2xs",
                    )}
                  >
                    {isEditDrawerOpen ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Done</span>
                      </>
                    ) : (
                      <>
                        <Pencil className="w-3.5 h-3.5 text-[#F25730]" />
                        <span>Reorder</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsGridOpen(false);
                      setIsEditDrawerOpen(false);
                    }}
                    className="w-9 h-9 rounded-2xl bg-white/90 hover:bg-white text-[#646876] hover:text-[#121318] border border-stone-200/80 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {isEditDrawerOpen ? (
                /* Reorder Mode */
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[320px] overflow-y-auto custom-scrollbar pr-1">
                  {tabsToDisplay.map((item, index) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-3 p-3 bg-white/80 rounded-2xl border border-white shadow-2xs"
                    >
                      <div
                        className={cn(
                          "w-10 h-10 rounded-xl flex items-center justify-center shrink-0 [&_svg]:w-5 [&_svg]:h-5",
                          item.accentBg,
                          item.accentText,
                        )}
                      >
                        {item.icon}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-extrabold text-[#121318] truncate">
                          {item.name}
                        </div>
                        <div className="text-[10px] font-medium text-[#8E929F]">
                          {index < 3 ? `Primary Dock Slot #${index + 1}` : "Pop-up Grid"}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveCustomItem(index, "up")}
                          disabled={index === 0}
                          className="p-1.5 bg-stone-100 hover:bg-stone-200 rounded-xl text-[#32353E] disabled:opacity-30 transition-colors cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveCustomItem(index, "down")}
                          disabled={index === tabsToDisplay.length - 1}
                          className="p-1.5 bg-stone-100 hover:bg-stone-200 rounded-xl text-[#32353E] disabled:opacity-30 transition-colors cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                /* 3-Column Pop-up Grid (Strictly 3 Columns) */
                <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                  {tabsToDisplay.map((item) => {
                    const isActive = currentTab === item.id;
                    return (
                      <Link
                        key={item.id}
                        to={`/hr?tab=${item.id}`}
                        onClick={() => setIsGridOpen(false)}
                        className={cn(
                          "group relative flex flex-col sm:flex-row items-center sm:items-center gap-2.5 sm:gap-3.5 p-3 sm:p-3.5 rounded-2xl transition-all duration-200",
                          isActive
                            ? `bg-gradient-to-br ${item.activeGrad} text-white shadow-lg ${item.glow} scale-[1.01]`
                            : "bg-white/75 hover:bg-white text-[#121318] border border-white/90 shadow-[0_4px_14px_rgba(18,19,24,0.03)] hover:shadow-[0_10px_24px_rgba(18,19,24,0.07)] hover:-translate-y-0.5",
                        )}
                      >
                        <div
                          className={cn(
                            "w-11 h-11 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105",
                            isActive
                              ? "bg-white/20 text-white backdrop-blur-md"
                              : cn(item.accentBg, item.accentText),
                          )}
                        >
                          {item.icon}
                        </div>
                        <div className="text-center sm:text-left min-w-0">
                          <div
                            className={cn(
                              "text-xs sm:text-sm font-extrabold tracking-tight truncate",
                              isActive ? "text-white" : "text-[#121318]",
                            )}
                          >
                            {item.name}
                          </div>
                          <div
                            className={cn(
                              "text-[10px] sm:text-[11px] font-medium truncate hidden sm:block mt-0.5",
                              isActive ? "text-white/80" : "text-[#8E929F]",
                            )}
                          >
                            {item.hint}
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Soft Ambient Aurora Backlight Aura for Floating Dock */}
        <div className="absolute inset-x-8 -top-2 -bottom-2 bg-gradient-to-r from-[#FF7852]/15 via-amber-400/15 to-emerald-400/15 dark:from-[#FF7852]/25 dark:via-amber-400/20 dark:to-emerald-400/25 rounded-full blur-2xl pointer-events-none -z-10" />

        {/* Main Enlarged Floating Dock Bar: 3 Primary Menus (3 Columns) + All Modules Trigger */}
        <nav className="bg-white/82 backdrop-blur-3xl p-2 sm:p-2.5 rounded-[30px] border border-white shadow-[0_24px_60px_-10px_rgba(18,19,24,0.16),0_4px_16px_rgba(18,19,24,0.06),inset_0_1px_1px_rgba(255,255,255,1)] flex items-center gap-2 sm:gap-2.5">
          {/* 3-Column Primary Menu Grid */}
          <div className="grid grid-cols-3 gap-2 sm:gap-2.5 flex-1">
            {primaryThreeTabs.map((item) => {
              const isActive = currentTab === item.id;
              return (
                <Link
                  key={item.id}
                  to={`/hr?tab=${item.id}`}
                  onClick={() => setIsGridOpen(false)}
                  className={cn(
                    "group relative flex items-center justify-center sm:justify-start gap-3 px-3 sm:px-4 h-[60px] sm:h-[64px] rounded-[22px] transition-all duration-300",
                    isActive
                      ? `bg-gradient-to-r ${item.activeGrad} text-white shadow-lg ${item.glow}`
                      : "bg-white/60 hover:bg-white text-[#32353E] hover:text-[#121318] border border-white/80",
                  )}
                >
                  <div
                    className={cn(
                      "w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-105",
                      isActive
                        ? "bg-white/20 text-white backdrop-blur-md"
                        : cn(item.accentBg, item.accentText),
                    )}
                  >
                    {item.icon}
                  </div>
                  <div className="min-w-0 hidden sm:block">
                    <div
                      className={cn(
                        "text-sm font-extrabold tracking-tight truncate leading-tight",
                        isActive ? "text-white" : "text-[#121318]",
                      )}
                    >
                      {item.name}
                    </div>
                    <div
                      className={cn(
                        "text-[11px] font-medium truncate leading-tight mt-0.5",
                        isActive ? "text-white/80" : "text-[#8E929F]",
                      )}
                    >
                      {item.hint}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>

          {/* Divider */}
          <div className="w-px h-10 bg-stone-200/80 shrink-0" />

          {/* Enlarged 3-Column Pop-up Trigger Button */}
          <button
            type="button"
            onClick={() => setIsGridOpen((prev) => !prev)}
            className={cn(
              "h-[60px] sm:h-[64px] px-4 sm:px-5 rounded-[22px] flex items-center gap-2.5 font-extrabold text-sm transition-all duration-300 shrink-0 cursor-pointer",
              isGridOpen
                ? "bg-[#121318] text-white shadow-lg shadow-stone-900/20"
                : "bg-white/80 hover:bg-white text-[#121318] border border-white shadow-xs",
            )}
            title="Open 3-Column Modules Menu"
          >
            <div
              className={cn(
                "w-10 h-10 rounded-2xl flex items-center justify-center transition-transform duration-300",
                isGridOpen
                  ? "bg-white/15 text-white rotate-90"
                  : "bg-[#FFF2EE] text-[#F25730]",
              )}
            >
              <LayoutGrid className="w-5 h-5" />
            </div>
            <span className="hidden md:inline tracking-tight">Modules</span>
          </button>
        </nav>
      </div>
    </div>
    </ScopedLenisProvider>
  );
}
