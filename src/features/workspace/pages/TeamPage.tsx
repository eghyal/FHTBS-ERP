import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import {
  Users,
  MessageSquare,
  Video,
  Calendar,
  FileText,
  ListChecks,
  PhoneOff,
  ArrowRight,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { PageHeader } from "@/shared/components/PageHeader";
import { Button } from "@/shared/ui/Button";
import { SegmentedTabs, type TabItem } from "@/shared/ui/Tabs";
import { cn } from "@/utils/format";
import Forum from "./ForumPage";
import type { Thread } from "./forumTypes";
import { useMeetingSession } from "@/shared/contexts/MeetingSessionContext";
import { LiveMeetingStudio } from "@/features/workspace/components/team/LiveMeetingStudio";
import { TeamScheduleView } from "@/features/workspace/components/team/TeamScheduleView";
import { TeamRecordingsView } from "@/features/workspace/components/team/TeamRecordingsView";
import { TeamTasksView } from "@/features/workspace/components/team/TeamTasksView";
import type {
  TeamTab,
  TeamMeeting,
  TeamActionTask,
  TeamUserDirectory,
  PresenceStatus,
} from "@/features/workspace/components/team/teamTypes";

const VALID_TABS: TeamTab[] = ["MESSAGES", "STUDIO", "SCHEDULE", "RECORDINGS", "TASKS"];
const EXEC_ROLES = new Set(["FC", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE", "DIRECTOR", "BOD"]);

export default function Team() {
  const { roomCode: urlRoomCode } = useParams<{ roomCode?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { showToast } = useToast();

  const initialTab = useMemo<TeamTab>(() => {
    if (urlRoomCode) return "STUDIO";
    const param = String(searchParams.get("tab") || "").toUpperCase() as TeamTab;
    return VALID_TABS.includes(param) ? param : "MESSAGES";
  }, [urlRoomCode, searchParams]);

  const [activeTab, setActiveTab] = useState<TeamTab>(initialTab);
  const [myPresence, setMyPresenceState] = useState<PresenceStatus>("ONLINE");

  const [directory, setDirectory] = useState<TeamUserDirectory[]>([]);
  const [meetings, setMeetings] = useState<TeamMeeting[]>([]);
  const [tasks, setTasks] = useState<TeamActionTask[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [endingMeetingId, setEndingMeetingId] = useState<string | null>(null);

  const [targetRoomCode, setTargetRoomCode] = useState<string | null>(urlRoomCode || null);
  const [openScheduleModal, setOpenScheduleModal] = useState(false);
  const [scheduleThreadId, setScheduleThreadId] = useState<string | undefined>(undefined);
  const [targetRecordingMeetingId, setTargetRecordingMeetingId] = useState<string | null>(
    () => searchParams.get("meeting") || null,
  );

  const loadDirectory = useCallback(async () => {
    try {
      const res = await apiFetch("/api/users/directory", {}, user?.username);
      const data = res.data;
      if (Array.isArray(data)) {
        setDirectory(data);
      } else if (Array.isArray(data?.users)) {
        setDirectory(data.users);
      }
    } catch {}
  }, [user?.username]);

  const loadMeetings = useCallback(async () => {
    try {
      const res = await apiFetch("/api/team/meetings");
      const data = res.data;
      if (res.ok && data?.success && Array.isArray(data.meetings)) {
        setMeetings(data.meetings);
      }
    } catch {}
  }, []);

  const loadTasks = useCallback(async () => {
    setLoadingTasks(true);
    try {
      const res = await apiFetch("/api/team/tasks");
      const data = res.data;
      if (res.ok && data?.success && Array.isArray(data.tasks)) {
        setTasks(data.tasks);
      }
    } catch {
    } finally {
      setLoadingTasks(false);
    }
  }, []);

  const { socket, isConnected, setMyPresence, meetingsVersion, notifyMeetingsChanged } =
    useMeetingSession();

  useEffect(() => {
    loadDirectory();
    loadMeetings();
    loadTasks();
  }, [loadDirectory, loadMeetings, loadTasks]);

  useEffect(() => {
    if (meetingsVersion === 0) return;
    loadMeetings();
    loadTasks();
  }, [meetingsVersion, loadMeetings, loadTasks]);

  useEffect(() => {
    if (urlRoomCode) {
      setTargetRoomCode(urlRoomCode);
      setActiveTab("STUDIO");
    }
  }, [urlRoomCode]);

  useEffect(() => {
    const meetingParam = searchParams.get("meeting");
    if (meetingParam) {
      setTargetRecordingMeetingId(meetingParam);
      setActiveTab("RECORDINGS");
    }
  }, [searchParams]);

  const switchTab = useCallback(
    (tab: TeamTab) => {
      setActiveTab(tab);
      const next = new URLSearchParams(searchParams);
      next.set("tab", tab.toLowerCase());
      if (tab !== "RECORDINGS") {
        next.delete("meeting");
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const canTerminateMeeting = useCallback(
    (meeting: TeamMeeting) => {
      if (!user) return false;
      const role = String(user.role || "").toUpperCase();
      if (EXEC_ROLES.has(role)) return true;
      const selfKey = String(user.username || "").trim().toLowerCase();
      if (String(meeting.host_username || "").trim().toLowerCase() === selfKey) return true;
      return meeting.participants.some(
        (p) =>
          String(p.username || "").trim().toLowerCase() === selfKey &&
          (p.role === "HOST" || p.role === "CO_HOST"),
      );
    },
    [user],
  );

  const handleEndMeeting = useCallback(
    async (meeting: TeamMeeting) => {
      setEndingMeetingId(meeting.id);
      try {
        socket?.emit("team:mod:action", {
          roomCode: meeting.room_code,
          action: "END_ALL",
        });
        const res = await apiFetch(`/api/team/meetings/${encodeURIComponent(meeting.id)}/end`, {
          method: "POST",
        });
        if (!res.ok || !res.data?.success) {
          throw new Error(res.error || res.data?.error || "Unable to end meeting.");
        }
        showToast("Meeting ended.", "success");
        notifyMeetingsChanged();
        await loadMeetings();
      } catch (err: any) {
        showToast(err?.message || "Failed to terminate meeting.", "error");
      } finally {
        setEndingMeetingId(null);
      }
    },
    [socket, showToast, loadMeetings, notifyMeetingsChanged],
  );

  const handleInstantMeetFromThread = async (thread: Thread) => {
    try {
      const now = new Date();
      const end = new Date(now.getTime() + 60 * 60 * 1000);
      const selfKey = String(user?.username || "").trim().toLowerCase();
      const participants = (thread.participants || []).filter(
        (p) => String(p || "").trim().toLowerCase() !== selfKey,
      );
      const res = await apiFetch("/api/team/meetings", {
        method: "POST",
        body: {
          title: thread.name || `Team Sync (${participants.slice(0, 2).join(", ") || "Direct"})`,
          department: user?.role || "GENERAL",
          threadId: thread.id,
          startTime: now.toISOString(),
          endTime: end.toISOString(),
          meetingType: "INSTANT",
          participants,
          postToThread: true,
        },
      });
      const data = res.data;
      if (res.ok && data?.success && data.meeting) {
        await loadMeetings();
        setTargetRoomCode(data.meeting.room_code);
        switchTab("STUDIO");
        showToast(`Room ${data.meeting.room_code} started.`, "success");
      } else {
        showToast(res.error || data?.error || "Could not start meeting.", "error");
      }
    } catch {
      showToast("Failed to launch instant meeting.", "error");
    }
  };

  const handleScheduleForThread = (thread: Thread) => {
    setScheduleThreadId(thread.id);
    setOpenScheduleModal(true);
    switchTab("SCHEDULE");
  };

  const handleJoinMeeting = (meeting: TeamMeeting) => {
    setTargetRoomCode(meeting.room_code);
    switchTab("STUDIO");
  };

  const handleOpenMeetingArchive = (meetingId: string) => {
    setTargetRecordingMeetingId(meetingId);
    switchTab("RECORDINGS");
  };

  const liveMeetings = useMemo(
    () =>
      meetings.filter(
        (m) =>
          m.status === "LIVE" &&
          m.call_mode !== "DIRECT_CALL" &&
          m.call_mode !== "DIRECT_VIDEO",
      ),
    [meetings],
  );

  const pendingRsvpCount = useMemo(() => {
    if (!user?.username) return 0;
    const selfKey = String(user.username || "").trim().toLowerCase();
    return meetings.filter(
      (m) =>
        m.status === "SCHEDULED" &&
        m.participants.some(
          (p) =>
            String(p.username || "").trim().toLowerCase() === selfKey &&
            p.rsvp_status === "INVITED",
        ),
    ).length;
  }, [meetings, user?.username]);

  const openTasksCount = useMemo(
    () => tasks.filter((t) => t.status !== "COMPLETED").length,
    [tasks],
  );

  const tabItems = useMemo<TabItem<TeamTab>[]>(
    () => [
      {
        id: "MESSAGES",
        label: "Messages",
        icon: <MessageSquare />,
      },
      {
        id: "STUDIO",
        label: "Meetings",
        icon: <Video />,
        count: liveMeetings.length > 0 ? liveMeetings.length : undefined,
      },
      {
        id: "SCHEDULE",
        label: "Schedule",
        icon: <Calendar />,
        count: pendingRsvpCount > 0 ? pendingRsvpCount : undefined,
      },
      {
        id: "RECORDINGS",
        label: "Minutes",
        icon: <FileText />,
      },
      {
        id: "TASKS",
        label: "Tasks",
        icon: <ListChecks />,
        count: openTasksCount > 0 ? openTasksCount : undefined,
      },
    ],
    [liveMeetings.length, pendingRsvpCount, openTasksCount],
  );

  const presenceItems = useMemo<TabItem<"ONLINE" | "BUSY" | "AWAY">[]>(
    () => [
      {
        id: "ONLINE",
        label: "Online",
        icon: (
          <span
            className={cn(
              "inline-block w-2 h-2 rounded-full",
              isConnected ? "bg-emerald-600" : "bg-stone-300",
            )}
          />
        ),
      },
      {
        id: "BUSY",
        label: "Busy",
        icon: <span className="inline-block w-2 h-2 rounded-full bg-rose-600" />,
      },
      {
        id: "AWAY",
        label: "Away",
        icon: <span className="inline-block w-2 h-2 rounded-full bg-amber-500" />,
      },
    ],
    [isConnected],
  );

  const activePresenceTab: "ONLINE" | "BUSY" | "AWAY" =
    myPresence === "BUSY" ? "BUSY" : myPresence === "AWAY" ? "AWAY" : "ONLINE";

  return (
    <div className="space-y-4 pb-8">
      <PageHeader
        title="Team"
        subtitle="Messaging, meetings, schedule & action tasks"
        icon={<Users />}
        actions={
          <>
            <SegmentedTabs
              size="sm"
              items={presenceItems}
              activeId={activePresenceTab}
              onChange={(next) => {
                setMyPresenceState(next);
                setMyPresence(next);
              }}
              mobileColumns={3}
            />

            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<Calendar className="w-3.5 h-3.5" />}
              onClick={() => {
                setScheduleThreadId(undefined);
                setOpenScheduleModal(true);
                switchTab("SCHEDULE");
              }}
            >
              Schedule
            </Button>

            <Button
              type="button"
              variant="primary"
              size="sm"
              leftIcon={<Video className="w-3.5 h-3.5" />}
              onClick={() => {
                setTargetRoomCode(null);
                switchTab("STUDIO");
              }}
            >
              Meetings
            </Button>
          </>
        }
      />

      {/* Quiet Live Session Bar */}
      {liveMeetings.length > 0 && activeTab !== "STUDIO" && (
        <div className="bg-white border border-stone-200/80 rounded-xl px-4 py-2.5 shadow-2xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 text-xs">
            <span className="font-semibold text-emerald-700 whitespace-nowrap">Live</span>
            <span className="text-stone-300" aria-hidden="true">
              ·
            </span>
            <span className="font-semibold text-stone-900 truncate">{liveMeetings[0].title}</span>
            <span className="text-stone-300" aria-hidden="true">
              ·
            </span>
            <span className="font-mono text-[11px] text-stone-500 shrink-0">
              {liveMeetings[0].room_code}
            </span>
            {liveMeetings.length > 1 && (
              <span className="text-[11px] text-stone-500 whitespace-nowrap">
                +{liveMeetings.length - 1} more
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="primary"
              size="xs"
              rightIcon={<ArrowRight className="w-3 h-3" />}
              onClick={() => handleJoinMeeting(liveMeetings[0])}
            >
              Join
            </Button>
            {canTerminateMeeting(liveMeetings[0]) && (
              <Button
                type="button"
                variant="danger_soft"
                size="xs"
                isLoading={endingMeetingId === liveMeetings[0].id}
                leftIcon={<PhoneOff className="w-3 h-3" />}
                onClick={() => handleEndMeeting(liveMeetings[0])}
              >
                End
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Standard ERP Segmented Navigation */}
      <div className="flex items-center justify-between gap-3 overflow-x-auto scrollbar-hide">
        <SegmentedTabs
          items={tabItems}
          activeId={activeTab}
          onChange={switchTab}
          mobileColumns={3}
        />
      </div>

      {/* Active Workspace View */}
      <div>
        {activeTab === "MESSAGES" && (
          <Forum
            embeddedInTeam
            onInstantMeet={handleInstantMeetFromThread}
            onScheduleForThread={handleScheduleForThread}
          />
        )}

        {activeTab === "STUDIO" && (
          <LiveMeetingStudio
            meetings={meetings}
            directory={directory}
            targetRoomCode={targetRoomCode}
            onClearTargetRoom={() => setTargetRoomCode(null)}
            onMeetingCreatedOrUpdated={() => {
              notifyMeetingsChanged();
              loadMeetings();
              loadTasks();
            }}
            onEndMeeting={handleEndMeeting}
          />
        )}

        {activeTab === "SCHEDULE" && (
          <TeamScheduleView
            meetings={meetings}
            directory={directory}
            onRefresh={loadMeetings}
            onJoinMeeting={handleJoinMeeting}
            onEndMeeting={handleEndMeeting}
            initialScheduleOpen={openScheduleModal}
            onClearInitialSchedule={() => {
              setOpenScheduleModal(false);
              setScheduleThreadId(undefined);
            }}
            initialThreadId={scheduleThreadId}
          />
        )}

        {activeTab === "RECORDINGS" && (
          <TeamRecordingsView
            directory={directory}
            initialMeetingId={targetRecordingMeetingId}
            onTasksPublished={loadTasks}
            onJumpToTasks={() => switchTab("TASKS")}
          />
        )}

        {activeTab === "TASKS" && (
          <TeamTasksView
            tasks={tasks}
            isLoading={loadingTasks}
            onRefresh={loadTasks}
            onOpenMeetingArchive={handleOpenMeetingArchive}
          />
        )}
      </div>
    </div>
  );
}
