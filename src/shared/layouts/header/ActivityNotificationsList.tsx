import React from "react";
import { useNavigate } from "react-router-dom";
import { Bell } from "lucide-react";
import { cn } from "@/utils/format";
import type { NotificationItem } from "@/shared/contexts/NotificationContext";

export interface ActivityNotificationsListProps {
  notifications: NotificationItem[];
  unreadCount: number;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  clearAll: () => void;
  onClose?: () => void;
  title?: string;
  markAllLabel?: string;
  clearLabel?: string;
  emptyLabel?: string;
  maxHeightClassName?: string;
}

function formatSharedMessage(rawMessage: string, fallbackTitle: string): string {
  const msg = rawMessage.trim();
  if (!msg) return fallbackTitle.trim() || "Notification";

  try {
    const sharedMatch = msg.match(
      /🔗 \*Shared Resource: (.*?)\* \((NTP|PROJECT|PR|PO|QUOTATION|INVOICE|GRN|WO|REQ)\) #([^\n\r|]+)/s,
    );
    if (sharedMatch) {
      const [fullMatch, resourceTitle, resourceType] = sharedMatch;
      const prefix = msg.replace(fullMatch, "").trim();
      const attachedSummary = `${resourceType} · ${resourceTitle}`;
      return prefix ? `${prefix} — ${attachedSummary}` : attachedSummary;
    }
  } catch {
    // Fallback to raw message
  }

  return msg;
}

function formatCompactTime(timestamp: Date | string | number): string {
  try {
    const d = timestamp instanceof Date ? timestamp : new Date(timestamp);
    if (isNaN(d.getTime())) return "--:--";
    return d.toLocaleTimeString("en-GB", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "--:--";
  }
}

export const ActivityNotificationsList = React.memo(
  function ActivityNotificationsList({
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    clearAll,
    onClose,
    title = "Activity & Notifications",
    markAllLabel = "Mark read",
    clearLabel = "Clear",
    emptyLabel = "No recent activity",
    maxHeightClassName = "max-h-[260px]",
  }: ActivityNotificationsListProps) {
    const navigate = useNavigate();
    const hasNotifications = Boolean(notifications && notifications.length > 0);

    return (
      <div className="flex flex-col">
        {/* Single-line minimalist section header */}
        <div className="px-4 py-2.5 flex items-center justify-between gap-3 border-b border-stone-100">
          <span className="text-[11px] font-semibold text-stone-500 tracking-wide whitespace-nowrap">
            {title}
          </span>
          {hasNotifications && (
            <div className="flex items-center gap-3 shrink-0 whitespace-nowrap">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllAsRead}
                  className="text-[11px] font-medium text-stone-600 hover:text-stone-950 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {markAllLabel}
                </button>
              )}
              <button
                type="button"
                onClick={clearAll}
                className="text-[11px] font-medium text-stone-400 hover:text-rose-600 transition-colors cursor-pointer whitespace-nowrap"
              >
                {clearLabel}
              </button>
            </div>
          )}
        </div>

        {/* Flat borderless list with hairline dividers */}
        <div
          data-lenis-prevent=""
          className={cn(
            maxHeightClassName,
            "overflow-y-auto custom-scrollbar divide-y divide-stone-100",
          )}
        >
          {!hasNotifications ? (
            <div className="py-9 px-4 flex flex-col items-center justify-center text-center gap-2">
              <Bell className="w-5 h-5 text-stone-300 stroke-[1.5]" />
              <p className="text-xs font-normal text-stone-400">{emptyLabel}</p>
            </div>
          ) : (
            notifications.map((notif, index) => {
              if (!notif) return null;
              const safeId = notif.id || `notif-${index}`;
              const safeTitle =
                typeof notif.title === "string"
                  ? notif.title
                  : String(notif.title || "Notification");
              const safeMsg =
                typeof notif.message === "string"
                  ? notif.message
                  : String(notif.message || "");
              const displayCopy = formatSharedMessage(safeMsg, safeTitle);
              const compactTime = formatCompactTime(notif.timestamp);

              const dotColor = notif.isRead
                ? "bg-stone-300"
                : notif.type === "SUCCESS"
                  ? "bg-emerald-500"
                  : notif.type === "ERROR"
                    ? "bg-rose-500"
                    : notif.type === "CHAT"
                      ? "bg-amber-500"
                      : "bg-stone-700";

              return (
                <button
                  key={safeId}
                  type="button"
                  onClick={() => {
                    if (notif.id) markAsRead(notif.id);
                    if (notif.link) {
                      onClose?.();
                      navigate(String(notif.link));
                    }
                  }}
                  title={displayCopy}
                  className={cn(
                    "w-full text-left px-4 py-2.5 flex items-start gap-2.5 transition-colors cursor-pointer hover:bg-stone-50/80",
                    notif.isRead && "opacity-60",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-1.5 w-1.5 h-1.5 rounded-full shrink-0",
                      dotColor,
                    )}
                  />
                  <p
                    className={cn(
                      "flex-1 min-w-0 text-xs leading-relaxed line-clamp-2",
                      notif.isRead
                        ? "font-normal text-stone-500"
                        : "font-medium text-stone-800",
                    )}
                  >
                    {displayCopy}
                  </p>
                  <span className="text-[11px] font-normal text-stone-400 tabular-nums whitespace-nowrap shrink-0 pt-0.5">
                    {compactTime}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    );
  },
);
