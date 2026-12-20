import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Plus,
  Video,
  Check,
  X,
  Repeat,
  Search,
  PhoneOff,
  Shield,
  Calendar,
  Share2,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { useShare } from "@/shared/contexts/ShareContext";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Modal } from "@/shared/ui/Modal";
import { ERP_DEPARTMENT_OPTIONS } from "@/constants/rbac";
import { cn } from "@/utils/format";
import { UserAvatar } from "@/shared/components/UserAvatar";
import {
  type TeamMeeting,
  type TeamUserDirectory,
  type MeetingEntityLink,
  type MeetilyTemplateType,
} from "./teamTypes";

interface TeamScheduleViewProps {
  meetings: TeamMeeting[];
  directory: TeamUserDirectory[];
  onRefresh: () => void;
  onJoinMeeting: (meeting: TeamMeeting) => void;
  onEndMeeting?: (meeting: TeamMeeting) => Promise<void>;
  initialScheduleOpen?: boolean;
  onClearInitialSchedule?: () => void;
  initialThreadId?: string;
}

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const EXEC_ROLES = new Set(["FC", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE", "DIRECTOR", "BOD"]);

function formatPlanDate(iso: string): string {
  if (!iso) return "-";
  const datePart = iso.slice(0, 10);
  const d = new Date(`${datePart}T00:00:00`);
  if (Number.isNaN(d.getTime())) return datePart;
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function TeamScheduleView({
  meetings,
  directory,
  onRefresh,
  onJoinMeeting,
  onEndMeeting,
  initialScheduleOpen,
  onClearInitialSchedule,
  initialThreadId,
}: TeamScheduleViewProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const { openShareModal } = useShare();

  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [showScheduleModal, setShowScheduleModal] = useState(Boolean(initialScheduleOpen));

  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [department, setDepartment] = useState(String(user?.role || "GENERAL").toUpperCase());
  const [meetingDate, setMeetingDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [invitees, setInviteeUsernames] = useState<string[]>([]);
  const [coHosts, setCoHosts] = useState<string[]>([]);
  const [inviteeSearch, setInviteeSearch] = useState("");
  const [recurrenceFreq, setRecurrenceFreq] = useState<"NONE" | "DAILY" | "WEEKLY" | "BIWEEKLY" | "MONTHLY">("NONE");
  const [recurrenceCount, setRecurrenceCount] = useState(4);
  const [lobbyEnabled, setLobbyEnabled] = useState(false);
  const [summaryTemplate, setSummaryTemplate] = useState<MeetilyTemplateType>("EXECUTIVE_STANDARD");
  const [agendaInput, setAgendaInput] = useState("");
  const [agendaItems, setAgendaItems] = useState<Array<{ title: string; completed?: boolean }>>([]);
  const [entityQuery, setEntityQuery] = useState("");
  const [entityOptions, setEntityOptions] = useState<MeetingEntityLink[]>([]);
  const [linkedEntities, setLinkedEntities] = useState<MeetingEntityLink[]>([]);

  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (initialScheduleOpen) {
      setShowScheduleModal(true);
      onClearInitialSchedule?.();
    }
  }, [initialScheduleOpen, onClearInitialSchedule]);

  const canTerminate = useCallback(
    (m: TeamMeeting) => {
      if (!user) return false;
      if (EXEC_ROLES.has(String(user.role || "").toUpperCase())) return true;
      if (m.host_username === user.username) return true;
      return m.participants.some(
        (p) => p.username === user.username && (p.role === "HOST" || p.role === "CO_HOST"),
      );
    },
    [user],
  );

  useEffect(() => {
    if (!showScheduleModal) return;
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch(
          `/api/team/erp-entities?q=${encodeURIComponent(entityQuery)}`,
          {},
          user?.username,
        );
        if (res.ok && Array.isArray(res.data?.entities)) {
          setEntityOptions(res.data.entities);
        }
      } catch {}
    }, 220);
    return () => clearTimeout(t);
  }, [showScheduleModal, entityQuery, user?.username]);

  const handleCreateMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !meetingDate) {
      showToast("Enter a meeting title and target date.", "warning");
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await apiFetch(
        "/api/team/meetings",
        {
          method: "POST",
          body: JSON.stringify({
            title: title.trim(),
            subtitle: subtitle.trim() || null,
            department,
            threadId: initialThreadId || undefined,
            scheduledDate: meetingDate,
            meetingType: "SCHEDULED",
            summaryTemplate,
            lobbyEnabled,
            participants: invitees,
            coHosts,
            agenda: agendaItems,
            entityLinks: linkedEntities,
            recurrence:
              recurrenceFreq !== "NONE"
                ? { frequency: recurrenceFreq, count: recurrenceCount }
                : undefined,
          }),
        },
        user?.username,
      );
      if (!res.ok || !res.data?.success) {
        throw new Error(res.error || res.data?.error || "Failed to plan meeting");
      }
      showToast(
        res.data.createdCount > 1
          ? `Planned ${res.data.createdCount} sessions.`
          : "Meeting planned. Room stays open until Host ends it.",
        "success",
      );
      setShowScheduleModal(false);
      setTitle("");
      setSubtitle("");
      setInviteeUsernames([]);
      setCoHosts([]);
      setAgendaItems([]);
      setLinkedEntities([]);
      setRecurrenceFreq("NONE");
      setSelectedDate(meetingDate);
      onRefresh();
    } catch (err: any) {
      showToast(err?.message || "Scheduling failed.", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRsvp = async (meetingId: string, status: "ACCEPTED" | "TENTATIVE" | "DECLINED") => {
    try {
      const res = await apiFetch(
        `/api/team/meetings/${meetingId}/rsvp`,
        {
          method: "PATCH",
          body: JSON.stringify({ status }),
        },
        user?.username,
      );
      if (!res.ok) throw new Error(res.data?.error || "RSVP update failed");
      showToast(`RSVP set to ${status.toLowerCase()}.`, "success");
      onRefresh();
    } catch (err: any) {
      showToast(err?.message || "Failed to update RSVP.", "error");
    }
  };

  const weekDays = useMemo(() => {
    const base = new Date(`${selectedDate}T00:00:00`);
    const day = base.getDay();
    const mondayOffset = day === 0 ? -6 : 1 - day;
    const monday = new Date(base);
    monday.setDate(base.getDate() + mondayOffset);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      return {
        iso: d.toISOString().slice(0, 10),
        label: WEEKDAY_LABELS[d.getDay()],
        dayNum: d.getDate(),
      };
    });
  }, [selectedDate]);

  const meetingsForSelectedDay = useMemo(() => {
    return meetings
      .filter((m) => m.status !== "CANCELLED" && m.start_time.slice(0, 10) === selectedDate)
      .sort((a, b) => {
        if (a.status === "LIVE" && b.status !== "LIVE") return -1;
        if (b.status === "LIVE" && a.status !== "LIVE") return 1;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
  }, [meetings, selectedDate]);

  // Open-ended rooms: no end_time expiry — stays pending/accessible until Host ends it
  const pendingInvites = useMemo(() => {
    return meetings.filter((m) => {
      if (m.status !== "SCHEDULED" && m.status !== "LIVE") return false;
      const myPart = m.participants.find((p) => p.username === user?.username);
      return myPart && myPart.rsvp_status === "INVITED";
    });
  }, [meetings, user?.username]);

  const openScheduledMeetings = useMemo(() => {
    return meetings
      .filter((m) => m.status === "SCHEDULED" || m.status === "LIVE")
      .sort((a, b) => {
        if (a.status === "LIVE" && b.status !== "LIVE") return -1;
        if (b.status === "LIVE" && a.status !== "LIVE") return 1;
        return a.start_time.slice(0, 10).localeCompare(b.start_time.slice(0, 10));
      })
      .slice(0, 12);
  }, [meetings]);

  const filteredDirectory = useMemo(() => {
    const q = inviteeSearch.trim().toLowerCase();
    return directory
      .filter((u) => u.username !== user?.username)
      .filter(
        (u) =>
          !q ||
          u.username.toLowerCase().includes(q) ||
          String(u.name || "").toLowerCase().includes(q) ||
          String(u.role || "").toLowerCase().includes(q),
      )
      .slice(0, 30);
  }, [directory, inviteeSearch, user?.username]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left 8 Cols: Date-Only Weekly Strip & Day Plan */}
      <div className="xl:col-span-8">
        <div className="bg-white border border-stone-200/80 rounded-xl p-4 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-stone-100">
            <div className="flex items-center gap-2.5">
              <h3 className="text-sm font-bold text-stone-900">Schedule</h3>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="h-8 px-2.5 rounded-xl border border-stone-200/90 text-xs font-mono tabular-nums text-stone-700 focus:outline-none focus:border-stone-400"
              />
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setMeetingDate(selectedDate);
                setShowScheduleModal(true);
              }}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
            >
              Plan Meeting
            </Button>
          </div>

          {/* 7-Day Date Selector */}
          <div className="grid grid-cols-7 gap-1.5">
            {weekDays.map((d) => {
              const count = meetings.filter(
                (m) => m.status !== "CANCELLED" && m.start_time.slice(0, 10) === d.iso,
              ).length;
              const active = d.iso === selectedDate;
              return (
                <button
                  key={d.iso}
                  type="button"
                  onClick={() => setSelectedDate(d.iso)}
                  className={cn(
                    "py-2 px-1 rounded-xl border text-center transition-colors cursor-pointer",
                    active
                      ? "bg-stone-900 text-white border-stone-900"
                      : "bg-stone-50/70 text-stone-700 border-stone-200/80 hover:bg-stone-100",
                  )}
                >
                  <div
                    className={`text-[10px] font-semibold ${active ? "text-stone-300" : "text-stone-500"}`}
                  >
                    {d.label}
                  </div>
                  <div className="text-sm font-bold font-mono tabular-nums mt-0.5">{d.dayNum}</div>
                  <div
                    className={`text-[10px] font-mono tabular-nums ${active ? "text-stone-300" : "text-stone-400"}`}
                  >
                    {count > 0 ? count : "—"}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Date Planned Sessions */}
          <div className="space-y-1">
            <div className="text-xs font-semibold text-stone-500 pb-1 flex items-center justify-between">
              <span className="tabular-nums">
                {formatPlanDate(selectedDate)} · {meetingsForSelectedDay.length} room
                {meetingsForSelectedDay.length === 1 ? "" : "s"}
              </span>
              <span className="text-[11px] font-normal text-stone-400">
                Accessible anytime until ended by Host
              </span>
            </div>
            {meetingsForSelectedDay.length === 0 ? (
              <div className="py-10 text-center text-xs text-stone-400">
                No meetings planned for this date.
              </div>
            ) : (
              <div className="divide-y divide-stone-100 border-t border-stone-100">
                {meetingsForSelectedDay.map((m) => {
                  const myPart = m.participants.find((p) => p.username === user?.username);
                  const acceptedCount = m.participants.filter(
                    (p) => p.rsvp_status === "ACCEPTED",
                  ).length;
                  return (
                    <div
                      key={m.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          {m.status === "LIVE" ? (
                            <span className="text-[11px] font-semibold text-emerald-700 shrink-0">
                              Live
                            </span>
                          ) : m.status === "SCHEDULED" ? (
                            <span className="text-[11px] font-semibold text-stone-600 shrink-0">
                              Open
                            </span>
                          ) : null}
                          <span className="text-xs font-semibold text-stone-900 truncate">
                            {m.title}
                          </span>
                          {m.series_id && <Repeat className="w-3 h-3 text-stone-400 shrink-0" />}
                        </div>
                        {m.subtitle && (
                          <p className="text-[11px] text-stone-500 truncate">{m.subtitle}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                          <span>{m.department}</span>
                          <span className="text-stone-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono tabular-nums">
                            {acceptedCount}/{m.participants.length} accepted
                          </span>
                          <span className="text-stone-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono text-stone-400">{m.room_code}</span>
                          {m.lobby_enabled && (
                            <>
                              <span className="text-stone-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-amber-700 font-medium">Gate 2 Lobby</span>
                            </>
                          )}
                          {m.entity_links.length > 0 && (
                            <>
                              <span className="text-stone-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-mono text-stone-600 truncate">
                                {m.entity_links
                                  .map((el) => `${el.entity_type} ${el.entity_label}`)
                                  .join(", ")}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {myPart && m.host_username !== user?.username && m.status !== "ENDED" && (
                          <div className="inline-flex rounded-lg border border-stone-200 overflow-hidden">
                            {(["ACCEPTED", "TENTATIVE", "DECLINED"] as const).map((st) => (
                              <button
                                key={st}
                                type="button"
                                onClick={() => handleRsvp(m.id, st)}
                                className={cn(
                                  "px-2 py-1 text-[10.5px] font-semibold cursor-pointer transition-colors",
                                  myPart.rsvp_status === st
                                    ? "bg-stone-900 text-white"
                                    : "bg-white text-stone-600 hover:bg-stone-50",
                                )}
                              >
                                {st === "ACCEPTED"
                                  ? "Accept"
                                  : st === "TENTATIVE"
                                    ? "Maybe"
                                    : "Decline"}
                              </button>
                            ))}
                          </div>
                        )}
                        {m.status !== "ENDED" ? (
                          <>
                            <Button
                              type="button"
                              variant="secondary"
                              size="xs"
                              onClick={() =>
                                openShareModal({
                                  type: "MEETING",
                                  id: m.room_code,
                                  title: m.title,
                                  roomCode: m.room_code,
                                  meetingId: m.id,
                                  hostName: m.host_username,
                                  department: m.department,
                                  meetingStatus: m.status,
                                  scheduledDate: m.start_time,
                                  participantCount: m.participants?.length || 0,
                                  linkedDocCount: m.entity_links?.length || 0,
                                })
                              }
                              leftIcon={<Share2 className="w-3 h-3" />}
                            >
                              Share
                            </Button>
                            <Button
                              type="button"
                              variant={m.status === "LIVE" ? "primary" : "secondary"}
                              size="xs"
                              onClick={() => onJoinMeeting(m)}
                              leftIcon={<Video className="w-3 h-3" />}
                            >
                              Join
                            </Button>
                            {onEndMeeting && canTerminate(m) && (
                              <Button
                                type="button"
                                variant="danger_soft"
                                size="xs"
                                onClick={() => onEndMeeting(m)}
                                leftIcon={<PhoneOff className="w-3 h-3" />}
                              >
                                End
                              </Button>
                            )}
                          </>
                        ) : (
                          <span className="text-[11px] font-mono text-stone-400">Ended</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right 4 Cols: Invites & Open Planned Rooms */}
      <div className="xl:col-span-4 space-y-4">
        {pendingInvites.length > 0 && (
          <div className="bg-white border border-stone-200/80 rounded-xl p-4 shadow-2xs space-y-3">
            <h4 className="text-xs font-bold text-stone-900 tabular-nums">
              Pending Invites ({pendingInvites.length})
            </h4>
            <div className="divide-y divide-stone-100">
              {pendingInvites.map((m) => {
                const hostPart = m.participants?.find((p) => p.username === m.host_username);
                const hostDir = directory.find((d) => d.username === m.host_username);
                const hostAvatar = hostPart?.avatar_url || hostDir?.avatar_url;
                const hostDisplay = hostPart?.display_name || hostPart?.full_name || hostDir?.name || `@${m.host_username}`;
                return (
                <div key={m.id} className="py-2.5 first:pt-0 last:pb-0 space-y-2 text-xs">
                  <div className="font-semibold text-stone-900 truncate">{m.title}</div>
                  <div className="text-[11px] font-mono tabular-nums text-stone-500 flex items-center gap-1.5">
                    <UserAvatar
                      src={hostAvatar}
                      name={hostDisplay}
                      username={m.host_username}
                      size="xs"
                      rounded="full"
                    />
                    <span className="truncate">{formatPlanDate(m.start_time)} · {hostDisplay}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="primary"
                      size="xs"
                      onClick={() => handleRsvp(m.id, "ACCEPTED")}
                      leftIcon={<Check className="w-3 h-3" />}
                    >
                      Accept
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() => handleRsvp(m.id, "TENTATIVE")}
                    >
                      Maybe
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => handleRsvp(m.id, "DECLINED")}
                    >
                      Decline
                    </Button>
                  </div>
                </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="bg-white border border-stone-200/80 rounded-xl p-4 shadow-2xs space-y-3">
          <h4 className="text-xs font-bold text-stone-900 tabular-nums">
            Open &amp; Planned Rooms ({openScheduledMeetings.length})
          </h4>
          {openScheduledMeetings.length === 0 ? (
            <p className="text-xs text-stone-400 py-3">No active or planned rooms.</p>
          ) : (
            <div className="divide-y divide-stone-100">
              {openScheduledMeetings.map((m) => (
                <div
                  key={m.id}
                  className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-stone-900 truncate">{m.title}</div>
                    <div className="text-[11px] font-mono tabular-nums text-stone-500">
                      {formatPlanDate(m.start_time)} · {m.room_code}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      variant={m.status === "LIVE" ? "primary" : "secondary"}
                      size="xs"
                      onClick={() => onJoinMeeting(m)}
                    >
                      Join
                    </Button>
                    {onEndMeeting && canTerminate(m) && (
                      <Button
                        type="button"
                        variant="danger_soft"
                        size="icon-xs"
                        onClick={() => onEndMeeting(m)}
                        title="End meeting"
                      >
                        <PhoneOff className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Date-Only Plan Meeting Modal (No Start Time / Duration / Availability Slots) */}
      <Modal
        isOpen={showScheduleModal}
        onClose={() => setShowScheduleModal(false)}
        maxWidth="3xl"
        title="Plan Meeting (Date-Only)"
        description="Rooms remain open and accessible via Room Code until ended by Host"
        footer={
          <div className="w-full flex items-center justify-between gap-3">
            <span className="text-xs text-stone-500 font-mono tabular-nums inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-stone-400" />
              {formatPlanDate(meetingDate)} · Open-ended
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setShowScheduleModal(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleCreateMeeting}
                isLoading={isSubmitting}
              >
                Save Plan
              </Button>
            </div>
          </div>
        }
      >
        <form onSubmit={handleCreateMeeting} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                Title <span className="text-rose-500">*</span>
              </label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Meeting title"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                Subtitle
              </label>
              <Input
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder="Optional topic or context"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                Target Date
              </label>
              <input
                type="date"
                value={meetingDate}
                onChange={(e) => setMeetingDate(e.target.value)}
                className="w-full h-9 px-2.5 rounded-xl border border-stone-200 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                Department
              </label>
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full h-9 px-2.5 rounded-xl border border-stone-200 bg-white text-xs"
              >
                <option value="GENERAL">General</option>
                {ERP_DEPARTMENT_OPTIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">Repeat</label>
              <select
                value={recurrenceFreq}
                onChange={(e) => setRecurrenceFreq(e.target.value as any)}
                className="w-full h-9 px-2.5 rounded-xl border border-stone-200 bg-white text-xs"
              >
                <option value="NONE">One-Time</option>
                <option value="DAILY">Daily</option>
                <option value="WEEKLY">Weekly</option>
                <option value="BIWEEKLY">Bi-Weekly</option>
                <option value="MONTHLY">Monthly</option>
              </select>
            </div>
            {recurrenceFreq !== "NONE" ? (
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Occurrences
                </label>
                <input
                  type="number"
                  min={2}
                  max={12}
                  value={recurrenceCount}
                  onChange={(e) => setRecurrenceCount(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded-xl border border-stone-200 font-mono text-xs"
                />
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Template
                </label>
                <select
                  value={summaryTemplate}
                  onChange={(e) => setSummaryTemplate(e.target.value as MeetilyTemplateType)}
                  className="w-full h-9 px-2.5 rounded-xl border border-stone-200 bg-white text-xs"
                >
                  <option value="EXECUTIVE_STANDARD">Executive</option>
                  <option value="DAILY_STANDUP">Standup</option>
                  <option value="PROJECT_ENGINEERING">Engineering</option>
                  <option value="PROCUREMENT_QC">Procurement &amp; QC</option>
                  <option value="SALES_FINANCE">Sales &amp; Finance</option>
                </select>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-semibold text-stone-600 tabular-nums">
                Invitees ({invitees.length}) · Co-Hosts ({coHosts.length})
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-stone-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lobbyEnabled}
                  onChange={(e) => setLobbyEnabled(e.target.checked)}
                />
                Waiting Lobby (Gate 2)
              </label>
            </div>
            <Input
              value={inviteeSearch}
              onChange={(e) => setInviteeSearch(e.target.value)}
              placeholder="Search teammates by name, @username, or department..."
              leftIcon={<Search className="w-3.5 h-3.5 text-stone-400" />}
            />
            <div className="max-h-36 overflow-y-auto border border-stone-200 rounded-xl divide-y divide-stone-100">
              {filteredDirectory.map((emp) => {
                const checked = invitees.includes(emp.username);
                const isCoHost = coHosts.includes(emp.username);
                return (
                  <div
                    key={emp.username}
                    className="px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-stone-50"
                  >
                    <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          if (checked) {
                            setInviteeUsernames((prev) => prev.filter((u) => u !== emp.username));
                            setCoHosts((prev) => prev.filter((u) => u !== emp.username));
                          } else {
                            setInviteeUsernames((prev) => [...prev, emp.username]);
                          }
                        }}
                      />
                      <UserAvatar
                        src={emp.avatar_url}
                        name={emp.name}
                        username={emp.username}
                        size="xs"
                        rounded="full"
                      />
                      <span className="font-medium text-stone-900 truncate">
                        {emp.name || emp.username}
                      </span>
                      <span className="text-[11px] font-mono text-stone-400 truncate">
                        @{emp.username}
                      </span>
                    </label>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10.5px] font-mono text-stone-500">
                        {emp.role || "STAFF"}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (isCoHost) {
                            setCoHosts((prev) => prev.filter((u) => u !== emp.username));
                          } else {
                            setCoHosts((prev) => [...prev, emp.username]);
                            setInviteeUsernames((prev) =>
                              prev.includes(emp.username) ? prev : [...prev, emp.username],
                            );
                          }
                        }}
                        className={cn(
                          "px-2 py-0.5 rounded-md border text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors",
                          isCoHost
                            ? "bg-stone-900 text-white border-stone-900"
                            : "bg-white text-stone-600 border-stone-200 hover:border-stone-400",
                        )}
                      >
                        <Shield className="w-2.5 h-2.5" />
                        {isCoHost ? "Co-Host" : "Set Co-Host"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-2">
              <label className="block text-[11px] font-semibold text-stone-600">
                Linked ERP Records
              </label>
              <Input
                value={entityQuery}
                onChange={(e) => setEntityQuery(e.target.value)}
                placeholder="Search project, PR, PO, invoice..."
              />
              {entityOptions.length > 0 && (
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 bg-stone-50/70 border border-stone-200 rounded-xl">
                  {entityOptions.slice(0, 10).map((opt) => {
                    const added = linkedEntities.some(
                      (e) => e.entity_type === opt.entity_type && e.entity_id === opt.entity_id,
                    );
                    return (
                      <button
                        key={`${opt.entity_type}-${opt.entity_id}`}
                        type="button"
                        onClick={() =>
                          setLinkedEntities((prev) =>
                            added
                              ? prev.filter(
                                  (e) =>
                                    !(
                                      e.entity_type === opt.entity_type &&
                                      e.entity_id === opt.entity_id
                                    ),
                                )
                              : [...prev, opt],
                          )
                        }
                        className={cn(
                          "px-2 py-1 rounded-lg text-[11px] font-mono border cursor-pointer",
                          added
                            ? "bg-stone-900 text-white border-stone-900"
                            : "bg-white text-stone-700 border-stone-200 hover:border-stone-400",
                        )}
                      >
                        {opt.entity_type}: {opt.entity_label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold text-stone-600">Agenda</label>
              <div className="flex gap-2">
                <Input
                  value={agendaInput}
                  onChange={(e) => setAgendaInput(e.target.value)}
                  placeholder="Add agenda item..."
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    if (!agendaInput.trim()) return;
                    setAgendaItems((prev) => [
                      ...prev,
                      { title: agendaInput.trim(), completed: false },
                    ]);
                    setAgendaInput("");
                  }}
                >
                  Add
                </Button>
              </div>
              {agendaItems.length > 0 && (
                <div className="space-y-1 pt-1 max-h-24 overflow-y-auto">
                  {agendaItems.map((ag, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between px-2.5 py-1 bg-stone-50 border border-stone-200 rounded-lg text-xs"
                    >
                      <span className="truncate">
                        {idx + 1}. {ag.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => setAgendaItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-stone-400 hover:text-rose-600 cursor-pointer shrink-0 ml-2"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
