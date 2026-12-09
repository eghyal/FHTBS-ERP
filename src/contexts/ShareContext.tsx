import { apiFetch } from "@/utils/api";
import React, { createContext, useContext, useState, ReactNode, useMemo } from "react";
import {
  MessageSquare,
  Users,
  Globe,
  Share2,
  Send,
  Briefcase,
  ClipboardList,
  ShoppingCart,
  FileText,
  Receipt,
  ShieldCheck,
  Building2,
  Search,
  Check,
  FileCheck,
  Video,
  FileAudio,
  ListChecks,
  Link2,
  PhoneCall,
  Loader2,
} from "lucide-react";
import { useAuth } from "./AuthContext";
import { useToast } from "./ToastContext";
import { useMeetingSession } from "./MeetingSessionContext";
import { Modal } from "@/components/ui/Modal";
import { formatIDR, cn } from "@/utils/format";
import { canViewDocFinancials, ConfidentialBadge } from "@/utils/rbacFinancials";
import {
  ERP_DEPARTMENT_OPTIONS,
  normalizeDepartmentToRole,
} from "@/constants/rbac";
import type { TeamMeeting } from "@/components/erp/team/teamTypes";

export type ShareDocType =
  | "PROJECT"
  | "NTP"
  | "PR"
  | "PO"
  | "QUOTATION"
  | "INVOICE"
  | "GRN"
  | "WO"
  | "REQ"
  | "MEETING"
  | "MINUTES";

export interface ShareMeta {
  status?: string;
  amount?: number;
  partnerName?: string;
  urgency?: "NORMAL" | "URGENT" | "CRITICAL" | string;
  requiresAuth?: boolean;
  url?: string;
  // Meeting & Minutes ecosystem metadata
  roomCode?: string;
  meetingId?: string;
  hostName?: string;
  department?: string;
  meetingStatus?: string;
  scheduledDate?: string;
  participantCount?: number;
  linkedDocCount?: number;
  decisionCount?: number;
  taskCount?: number;
  summaryExcerpt?: string;
}

export interface ShareData extends ShareMeta {
  type: ShareDocType | string;
  id: string;
  title: string;
  content: string;
}

interface ShareContextType {
  shareToForum: (
    type: ShareDocType | string,
    id: string,
    title: string,
    content: string,
    meta?: ShareMeta,
  ) => void;
  openShareModal: (data: {
    type: ShareDocType | string;
    id: string;
    title: string;
    content?: string;
    status?: string;
    amount?: number;
    partnerName?: string;
    urgency?: string;
    requiresAuth?: boolean;
    url?: string;
    roomCode?: string;
    meetingId?: string;
    hostName?: string;
    department?: string;
    meetingStatus?: string;
    scheduledDate?: string;
    participantCount?: number;
    linkedDocCount?: number;
    decisionCount?: number;
    taskCount?: number;
    summaryExcerpt?: string;
  }) => void;
  closeShareModal: () => void;
}

type RecipientTab = "MANAGERS" | "DEPARTMENTS" | "THREADS" | "MEETINGS";

const ShareContext = createContext<ShareContextType | undefined>(undefined);

export function ShareProvider({ children }: { children: ReactNode }) {
  const [shareData, setShareData] = useState<ShareData | null>(null);
  const [message, setMessage] = useState("");
  const [urgency, setUrgency] = useState<"NORMAL" | "URGENT" | "CRITICAL">("NORMAL");
  const [requestManagerAuth, setRequestManagerAuth] = useState(false);

  const [recipientTab, setRecipientTab] = useState<RecipientTab>("MANAGERS");
  const [selectedDept, setSelectedDept] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const [selectedUsernames, setSelectedUsernames] = useState<string[]>([]);
  const [selectedThreadIds, setSelectedThreadIds] = useState<string[]>([]);
  const [selectedMeetingIds, setSelectedMeetingIds] = useState<string[]>([]);
  const [meetingTargets, setMeetingTargets] = useState({
    docs: true,
    agenda: false,
    chat: true,
  });

  const [threads, setThreads] = React.useState<any[]>([]);
  const [users, setUsers] = React.useState<any[]>([]);
  const [meetings, setMeetings] = React.useState<TeamMeeting[]>([]);
  const [loadingMeetings, setLoadingMeetings] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isStartingInstantCall, setIsStartingInstantCall] = useState(false);

  const { user } = useAuth();
  const { showToast } = useToast();
  const { joinMeetingByCode, notifyMeetingsChanged } = useMeetingSession();

  const normalizeDocType = (rawType: string): ShareDocType => {
    const upper = String(rawType || "").toUpperCase();
    if (upper === "MEETING" || upper === "ROOM") return "MEETING";
    if (upper === "MINUTES" || upper === "SUMMARY" || upper === "RECORDING") return "MINUTES";
    if (upper === "NTP" || upper.includes("NOTICE TO PROCEED")) return "NTP";
    if (upper.includes("PURCHASE REQUEST") || upper.includes("REQUISITION") || upper === "PR") return "PR";
    if (upper.includes("PURCHASE ORDER") || upper === "PO") return "PO";
    if (upper.includes("QUOTATION") || upper === "QT") return "QUOTATION";
    if (upper.includes("INVOICE") || upper === "CI") return "INVOICE";
    if (upper.includes("PROJECT") || upper === "PRJ") return "PROJECT";
    if (upper.includes("GRN") || upper.includes("RECEIPT")) return "GRN";
    if (upper.includes("WORK ORDER") || upper === "WO") return "WO";
    return "REQ";
  };

  const shareToForum = (
    type: ShareDocType | string,
    id: string,
    title: string,
    content: string,
    meta?: ShareMeta,
  ) => {
    const normalizedType = normalizeDocType(type);
    const isMeetingArtifact = normalizedType === "MEETING" || normalizedType === "MINUTES";
    const statusUpper = String(meta?.status || "").toUpperCase();
    const inferredNeedsAuth = isMeetingArtifact
      ? false
      : meta?.requiresAuth !== undefined
        ? meta.requiresAuth
        : ["DRAFT", "DRAFTED", "PENDING", "REVISION", "WAITING_APPROVAL"].includes(statusUpper) ||
          /draft|pending|authorize|approval|otorisasi/i.test(content);

    setShareData({
      type: normalizedType,
      id,
      title,
      content,
      ...meta,
      requiresAuth: inferredNeedsAuth,
    });

    const defaultMsg =
      normalizedType === "MEETING"
        ? `Join Team Meeting: ${title}${meta?.roomCode ? ` (Room ${meta.roomCode})` : ""}`
        : normalizedType === "MINUTES"
          ? `Sharing Meeting Minutes & Decisions from "${title}".`
          : inferredNeedsAuth
            ? `Please review and provide Manager authorization for ${normalizedType} (${title}).`
            : `Sharing ${normalizedType} document (${title}) for team coordination.`;

    setMessage(content || defaultMsg);
    setRequestManagerAuth(inferredNeedsAuth);
    setUrgency(
      (String(meta?.urgency || "NORMAL").toUpperCase() as "NORMAL" | "URGENT" | "CRITICAL") ||
        "NORMAL",
    );
    setRecipientTab(
      isMeetingArtifact ? "THREADS" : inferredNeedsAuth ? "MANAGERS" : "DEPARTMENTS",
    );
    setSelectedDept("ALL");
    setSearchQuery("");
    setSelectedUsernames([]);
    setSelectedThreadIds([]);
    setSelectedMeetingIds([]);
    setMeetingTargets({ docs: true, agenda: false, chat: true });
  };

  const openShareModal = (data: {
    type: ShareDocType | string;
    id: string;
    title: string;
    content?: string;
    status?: string;
    amount?: number;
    partnerName?: string;
    urgency?: string;
    requiresAuth?: boolean;
    url?: string;
    roomCode?: string;
    meetingId?: string;
    hostName?: string;
    department?: string;
    meetingStatus?: string;
    scheduledDate?: string;
    participantCount?: number;
    linkedDocCount?: number;
    decisionCount?: number;
    taskCount?: number;
    summaryExcerpt?: string;
  }) => {
    shareToForum(data.type, data.id, data.title, data.content || "", {
      status: data.status,
      amount: data.amount,
      partnerName: data.partnerName,
      urgency: data.urgency,
      requiresAuth: data.requiresAuth,
      url: data.url,
      roomCode: data.roomCode,
      meetingId: data.meetingId,
      hostName: data.hostName,
      department: data.department,
      meetingStatus: data.meetingStatus,
      scheduledDate: data.scheduledDate,
      participantCount: data.participantCount,
      linkedDocCount: data.linkedDocCount,
      decisionCount: data.decisionCount,
      taskCount: data.taskCount,
      summaryExcerpt: data.summaryExcerpt,
    });
  };

  const closeShareModal = () => {
    setShareData(null);
    setMessage("");
    setSelectedUsernames([]);
    setSelectedThreadIds([]);
    setSelectedMeetingIds([]);
    setIsStartingInstantCall(false);
  };

  const isMeetingArtifact =
    shareData?.type === "MEETING" || shareData?.type === "MINUTES";

  const getThreadTitle = (t: any) => {
    if (t.id === "THREAD-GENERAL") return "General Discussion (Forum)";
    if (t.is_group) return t.name || "Group Chat";
    return (
      t.participants?.filter((p: string) => p !== user?.username).join(", ") ||
      "Direct Message"
    );
  };

  React.useEffect(() => {
    if (shareData && user?.username) {
      apiFetch("/api/users/directory")
        .then((response) => {
          if (response.ok && Array.isArray(response.data)) {
            setUsers(
              response.data.filter(
                (u: any) =>
                  u.username &&
                  u.username.toLowerCase() !== user.username.toLowerCase(),
              ),
            );
          }
        })
        .catch(console.error);

      apiFetch("/api/chat/threads", {}, user.username)
        .then((response) => {
          if (response.ok && Array.isArray(response.data)) {
            setThreads(response.data);
          }
        })
        .catch(console.error);

      if (shareData.type !== "MEETING" && shareData.type !== "MINUTES") {
        setLoadingMeetings(true);
        const roleUpper = String(user.role || "").toUpperCase();
        const levelUpper = String(user.level || "").toUpperCase();
        const canViewAllMeetings =
          ["FC", "ADMIN", "SUPERADMIN", "GOD_MODE", "DIRECTOR", "BOD"].includes(roleUpper) ||
          levelUpper === "MANAGER";
        const scopeQuery = canViewAllMeetings ? "ALL" : "DEPARTMENT";

        apiFetch(`/api/team/meetings?scope=${scopeQuery}`)
          .then((response) => {
            const list: TeamMeeting[] = Array.isArray(response.data?.meetings)
              ? response.data.meetings
              : Array.isArray(response.data)
                ? response.data
                : [];
            const activeRooms = list
              .filter((m) => m.status === "LIVE" || m.status === "SCHEDULED")
              .sort((a, b) => {
                if (a.status === "LIVE" && b.status !== "LIVE") return -1;
                if (b.status === "LIVE" && a.status !== "LIVE") return 1;
                return String(a.start_time || "").localeCompare(String(b.start_time || ""));
              });
            setMeetings(activeRooms);
          })
          .catch(() => setMeetings([]))
          .finally(() => setLoadingMeetings(false));
      } else {
        setMeetings([]);
      }
    }
  }, [shareData, user?.username]);

  const departments = useMemo(() => {
    return ["ALL", ...ERP_DEPARTMENT_OPTIONS.map((d) => d.value)];
  }, []);

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      const roleUpper = normalizeDepartmentToRole(u.role);
      const levelUpper = String(u.level || "").toUpperCase();
      const isManagerOrExec =
        levelUpper === "MANAGER" || roleUpper === "FC";

      if (recipientTab === "MANAGERS" && !isManagerOrExec) {
        return false;
      }
      if (selectedDept !== "ALL" && roleUpper !== selectedDept) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = String(u.name || "").toLowerCase().includes(q);
        const matchUser = String(u.username || "").toLowerCase().includes(q);
        const matchRole = roleUpper.toLowerCase().includes(q);
        if (!matchName && !matchUser && !matchRole) return false;
      }
      return true;
    });
  }, [users, recipientTab, selectedDept, searchQuery]);

  const filteredThreads = useMemo(() => {
    const baseThreads = [
      { id: "THREAD-GENERAL", name: "General Discussion (All Staff)", is_group: true, participants: [] },
      ...threads.filter((t) => t.id !== "THREAD-GENERAL"),
    ];
    return baseThreads.filter((t) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return getThreadTitle(t).toLowerCase().includes(q);
    });
  }, [threads, searchQuery, user?.username]);

  const filteredMeetings = useMemo(() => {
    return meetings.filter((m) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        String(m.title || "").toLowerCase().includes(q) ||
        String(m.room_code || "").toLowerCase().includes(q) ||
        String(m.department || "").toLowerCase().includes(q) ||
        String(m.host_username || "").toLowerCase().includes(q)
      );
    });
  }, [meetings, searchQuery]);

  const toggleUser = (username: string) => {
    setSelectedUsernames((prev) =>
      prev.includes(username) ? prev.filter((u) => u !== username) : [...prev, username],
    );
  };

  const toggleThread = (threadId: string) => {
    setSelectedThreadIds((prev) =>
      prev.includes(threadId) ? prev.filter((id) => id !== threadId) : [...prev, threadId],
    );
  };

  const toggleMeeting = (meetingId: string) => {
    setSelectedMeetingIds((prev) => {
      const exists = prev.includes(meetingId);
      const next = exists ? prev.filter((id) => id !== meetingId) : [...prev, meetingId];
      // Default In-Call Chat on when selecting a Live room first; off when selecting Scheduled-only first
      if (prev.length === 0 && next.length === 1) {
        const picked = meetings.find((m) => m.id === meetingId);
        if (picked) {
          setMeetingTargets((cur) => ({ ...cur, chat: picked.status === "LIVE" }));
        }
      }
      return next;
    });
  };

  const chatRecipientCount = selectedUsernames.length + selectedThreadIds.length;
  const meetingRecipientCount = isMeetingArtifact ? 0 : selectedMeetingIds.length;
  const totalSelected = chatRecipientCount + meetingRecipientCount;

  const hasValidMeetingTarget =
    meetingTargets.docs || meetingTargets.agenda || meetingTargets.chat;

  const handleShare = async () => {
    if (!shareData || !user) return;
    if (totalSelected === 0) {
      showToast(
        isMeetingArtifact
          ? "Select at least 1 recipient (Manager, Department, or Chat)."
          : "Select at least 1 recipient (Manager, Department, Chat, or Meeting Room).",
        "warning",
      );
      return;
    }
    if (meetingRecipientCount > 0 && !hasValidMeetingTarget) {
      showToast(
        "Select at least one Meeting delivery option (Linked Docs, Agenda, or In-Call Chat).",
        "warning",
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const tasks: Array<Promise<{ kind: "CHAT" | "MEETING"; ok: boolean; error?: string }>> = [];

      // 1. Dispatch to Messages / Forum Threads & Direct Messages
      if (chatRecipientCount > 0) {
        const metaPayload: Record<string, any> = {
          status:
            shareData.status ||
            (shareData.type === "MEETING"
              ? shareData.meetingStatus || "LIVE"
              : shareData.type === "MINUTES"
                ? "RECORDED"
                : requestManagerAuth
                  ? "DRAFTED"
                  : "ACTIVE"),
          amount: shareData.amount,
          partnerName: shareData.partnerName,
          urgency,
          requiresAuth: isMeetingArtifact ? false : requestManagerAuth,
          url: shareData.url,
          sharedByRole: user.role,
          roomCode: shareData.roomCode,
          meetingId: shareData.meetingId,
          hostName: shareData.hostName,
          department: shareData.department,
          meetingStatus: shareData.meetingStatus,
          scheduledDate: shareData.scheduledDate,
          participantCount: shareData.participantCount,
          linkedDocCount: shareData.linkedDocCount,
          decisionCount: shareData.decisionCount,
          taskCount: shareData.taskCount,
          summaryExcerpt: shareData.summaryExcerpt,
        };

        const resourceMarker = `🔗 *Shared Resource: ${shareData.title}* (${shareData.type}) #${shareData.id} |META:${JSON.stringify(metaPayload)}`;
        const finalMsg = message.trim()
          ? `${message.trim()}\n\n${resourceMarker}`
          : `Sharing ${shareData.type} (${shareData.title}):\n\n${resourceMarker}`;

        tasks.push(
          apiFetch(
            "/api/chat/forward",
            {
              method: "POST",
              body: JSON.stringify({
                target_usernames: selectedUsernames,
                target_thread_ids: selectedThreadIds,
                content: finalMsg,
                forwarded_from: null,
              }),
            },
            user.username,
          ).then((res) => ({
            kind: "CHAT" as const,
            ok: Boolean(res.ok),
            error: res.error,
          })),
        );
      }

      // 2. Dispatch to Selected Meeting Rooms (Docs, Agenda, and/or In-Call Chat)
      if (meetingRecipientCount > 0) {
        for (const meetingId of selectedMeetingIds) {
          tasks.push(
            apiFetch(`/api/team/meetings/${encodeURIComponent(meetingId)}/share-resource`, {
              method: "POST",
              body: JSON.stringify({
                entityType: String(shareData.type),
                entityId: String(shareData.id),
                title: shareData.title,
                status: shareData.status || (requestManagerAuth ? "DRAFTED" : "ACTIVE"),
                amount: shareData.amount ?? null,
                partnerName: shareData.partnerName ?? null,
                urgency,
                url: shareData.url,
                message: message.trim() || undefined,
                targets: meetingTargets,
              }),
            }).then((res) => ({
              kind: "MEETING" as const,
              ok: Boolean(res.ok && res.data?.success),
              error: res.data?.error || res.error,
            })),
          );
        }
      }

      const settledRaw = await Promise.allSettled(tasks);
      const settled = settledRaw.map((item) =>
        item.status === "fulfilled"
          ? item.value
          : { kind: "MEETING" as const, ok: false, error: "Network request failed." },
      );
      const chatOk = settled.filter((r) => r.kind === "CHAT" && r.ok).length;
      const meetingOk = settled.filter((r) => r.kind === "MEETING" && r.ok).length;
      const failed = settled.filter((r) => !r.ok);

      if (chatOk > 0) {
        window.dispatchEvent(new CustomEvent("chat:unread_update"));
      }
      if (meetingOk > 0) {
        notifyMeetingsChanged();
      }

      if (failed.length === 0) {
        const parts: string[] = [];
        if (chatRecipientCount > 0) {
          parts.push(`${chatRecipientCount} chat${chatRecipientCount === 1 ? "" : "s"}`);
        }
        if (meetingOk > 0) {
          const deliveryLabels = [
            meetingTargets.docs ? "Docs" : null,
            meetingTargets.agenda ? "Agenda" : null,
            meetingTargets.chat ? "In-Call Chat" : null,
          ]
            .filter(Boolean)
            .join(", ");
          parts.push(`${meetingOk} meeting${meetingOk === 1 ? "" : "s"} (${deliveryLabels})`);
        }
        showToast(`${shareData.type} shared to ${parts.join(" and ")}.`, "success");
        closeShareModal();
      } else if (chatOk > 0 || meetingOk > 0) {
        showToast(
          `Partially delivered (${failed[0]?.error || "some destinations could not be reached"}).`,
          "warning",
        );
        closeShareModal();
      } else {
        showToast(failed[0]?.error || "Failed to share resource.", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("An error occurred while sharing.", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartInstantMeeting = async () => {
    if (!shareData || !user || isMeetingArtifact) return;
    setIsStartingInstantCall(true);
    try {
      const meetingTitle = `${shareData.type} Review: ${shareData.title}`.slice(0, 150);
      const agendaTitle = `[${shareData.type}] ${shareData.title} — ${
        message.trim() ? message.trim().slice(0, 80) : "Live review & alignment"
      }`.slice(0, 200);

      const createRes = await apiFetch("/api/team/meetings", {
        method: "POST",
        body: JSON.stringify({
          title: meetingTitle,
          subtitle: shareData.partnerName
            ? `${shareData.partnerName} · #${shareData.id}`
            : `Ref #${shareData.id}`,
          description:
            message.trim() ||
            `Instant escalation call launched from ${shareData.type} #${shareData.id}.`,
          department: user.role || "GENERAL",
          meetingType: "INSTANT",
          participants: selectedUsernames,
          agenda: [{ title: agendaTitle, completed: false }],
          entityLinks: [
            {
              entity_type: String(shareData.type),
              entity_id: String(shareData.id),
              entity_label: shareData.title,
              entity_status: shareData.status || "ACTIVE",
            },
          ],
          postToThread: false,
        }),
      });

      if (!createRes.ok || !createRes.data?.success || !createRes.data?.meeting) {
        showToast(createRes.data?.error || createRes.error || "Unable to launch instant meeting.", "error");
        return;
      }

      const created: TeamMeeting = createRes.data.meeting;

      // Also broadcast an interactive Meeting Invite card to selected Chats / DMs if any
      if (chatRecipientCount > 0) {
        const inviteMeta = {
          roomCode: created.room_code,
          meetingId: created.id,
          hostName: user.name || user.username,
          department: created.department || user.role,
          meetingStatus: "LIVE",
          participantCount: created.participants?.length || selectedUsernames.length + 1,
          status: "LIVE",
          urgency,
        };
        const marker = `🔗 *Shared Resource: ${created.title}* (MEETING) #${created.room_code} |META:${JSON.stringify(inviteMeta)}`;
        const inviteContent = `${
          message.trim()
            ? `${message.trim()}\n\n`
            : `Started an instant review meeting for ${shareData.type} #${shareData.id}.\n\n`
        }${marker}`;

        await apiFetch(
          "/api/chat/forward",
          {
            method: "POST",
            body: JSON.stringify({
              target_usernames: selectedUsernames,
              target_thread_ids: selectedThreadIds,
              content: inviteContent,
              forwarded_from: null,
            }),
          },
          user.username,
        ).catch(() => {});
        window.dispatchEvent(new CustomEvent("chat:unread_update"));
      }

      notifyMeetingsChanged();
      closeShareModal();
      await joinMeetingByCode(created.room_code);
      showToast(`Instant meeting ${created.room_code} created with ${shareData.type} linked.`, "success");
    } catch (err) {
      console.error(err);
      showToast("Failed to launch instant meeting.", "error");
    } finally {
      setIsStartingInstantCall(false);
    }
  };

  const getIcon = (type: string) => {
    switch (type) {
      case "MEETING":
        return <Video className="w-5 h-5 text-emerald-600" />;
      case "MINUTES":
        return <FileAudio className="w-5 h-5 text-stone-700" />;
      case "PROJECT":
        return <Briefcase className="w-5 h-5 text-blue-600" />;
      case "NTP":
        return <FileCheck className="w-5 h-5 text-teal-600" />;
      case "PR":
        return <ClipboardList className="w-5 h-5 text-amber-600" />;
      case "PO":
        return <ShoppingCart className="w-5 h-5 text-emerald-600" />;
      case "QUOTATION":
        return <FileText className="w-5 h-5 text-indigo-600" />;
      case "INVOICE":
        return <Receipt className="w-5 h-5 text-purple-600" />;
      default:
        return <Share2 className="w-5 h-5 text-stone-600" />;
    }
  };

  const primaryCtaLabel = (() => {
    if (isSubmitting) return "Sending...";
    if (chatRecipientCount > 0 && meetingRecipientCount > 0) {
      return `Share to ${chatRecipientCount} Chat${chatRecipientCount === 1 ? "" : "s"} & ${meetingRecipientCount} Meeting${meetingRecipientCount === 1 ? "" : "s"}`;
    }
    if (meetingRecipientCount > 0) {
      return `Send to ${meetingRecipientCount} Meeting${meetingRecipientCount === 1 ? "" : "s"}`;
    }
    if (chatRecipientCount > 0) {
      return `Share to ${chatRecipientCount} Chat${chatRecipientCount === 1 ? "" : "s"}`;
    }
    return isMeetingArtifact ? "Share to Messages" : "Share";
  })();

  const modalHeading =
    shareData?.type === "MEETING"
      ? "Share Meeting Room Invite"
      : shareData?.type === "MINUTES"
        ? "Share Meeting Minutes & Decisions"
        : "Share ERP Document";

  const modalSubtitle =
    shareData?.type === "MEETING"
      ? "Send an interactive Join Room card to Managers, Departments, or Chats"
      : shareData?.type === "MINUTES"
        ? "Distribute meeting summary, decisions, and action tasks across Teams"
        : "Send to Messages, push into an Active Meeting, or launch an Instant Call";

  return (
    <ShareContext.Provider value={{ shareToForum, openShareModal, closeShareModal }}>
      {children}
      {shareData && (
        <Modal
          isOpen={!!shareData}
          onClose={closeShareModal}
          maxWidth="2xl"
          title={
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-stone-900 text-white flex items-center justify-center shadow-2xs shrink-0">
                <Share2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-stone-900 leading-tight">
                  {modalHeading}
                </h3>
                <p className="text-[11px] text-stone-500 mt-0.5 truncate">
                  {modalSubtitle}
                </p>
              </div>
            </div>
          }
          contentClassName="p-0 flex flex-col min-h-0"
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2.5 w-full">
              {!isMeetingArtifact ? (
                <button
                  type="button"
                  onClick={handleStartInstantMeeting}
                  disabled={isStartingInstantCall || isSubmitting}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-xs transition-colors disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                  title="Launch a live meeting room with this document pre-attached and invite selected teammates"
                >
                  {isStartingInstantCall ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <PhoneCall className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isStartingInstantCall
                      ? "Launching..."
                      : selectedUsernames.length > 0
                        ? `Start Instant Call (${selectedUsernames.length + 1})`
                        : "Start Instant Meeting"}
                  </span>
                </button>
              ) : (
                <span className="text-[11px] text-stone-500 font-medium">
                  {totalSelected > 0
                    ? `Ready to send to ${totalSelected} recipient${totalSelected === 1 ? "" : "s"}`
                    : "Select at least 1 recipient"}
                </span>
              )}

              <div className="flex flex-wrap items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={closeShareModal}
                  className="px-3.5 py-2 bg-white border border-stone-200 text-stone-600 rounded-xl font-semibold text-xs hover:bg-stone-50 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleShare}
                  disabled={
                    isSubmitting ||
                    isStartingInstantCall ||
                    totalSelected === 0 ||
                    (meetingRecipientCount > 0 && !hasValidMeetingTarget)
                  }
                  className="px-4 py-2 bg-stone-900 text-white rounded-xl font-semibold text-xs hover:bg-stone-800 transition-colors disabled:opacity-50 flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{primaryCtaLabel}</span>
                </button>
              </div>
            </div>
          }
        >
          <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
            {/* Shared Resource Preview Card */}
            <div className="bg-stone-50 border border-stone-200/80 rounded-2xl p-3.5 flex items-start gap-3.5">
              <div className="p-2.5 bg-white rounded-xl border border-stone-200/80 shadow-2xs shrink-0">
                {getIcon(shareData.type)}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500">
                  <span className="font-semibold uppercase tracking-wide text-stone-600">
                    {shareData.type === "MEETING"
                      ? "Team Meeting Room"
                      : shareData.type === "MINUTES"
                        ? "Meeting Minutes"
                        : `${shareData.type} Reference`}
                  </span>
                  {(shareData.status || shareData.meetingStatus) && (
                    <span
                      className={cn(
                        "font-semibold uppercase tracking-wide",
                        (shareData.meetingStatus || shareData.status) === "LIVE"
                          ? "text-emerald-700"
                          : "text-stone-600",
                      )}
                    >
                      {shareData.meetingStatus || shareData.status}
                    </span>
                  )}
                </div>
                <div className="text-sm font-bold text-stone-900 truncate mt-0.5">
                  {shareData.title}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] text-stone-500">
                  <span className="font-mono text-stone-700">
                    {shareData.type === "MEETING" && shareData.roomCode
                      ? shareData.roomCode
                      : `#${shareData.id}`}
                  </span>
                  {shareData.hostName && (
                    <>
                      <span className="text-stone-300" aria-hidden="true">·</span>
                      <span>Host {shareData.hostName}</span>
                    </>
                  )}
                  {shareData.department && (
                    <>
                      <span className="text-stone-300" aria-hidden="true">·</span>
                      <span>{shareData.department}</span>
                    </>
                  )}
                  {shareData.type === "MEETING" &&
                    typeof shareData.linkedDocCount === "number" &&
                    shareData.linkedDocCount > 0 && (
                      <>
                        <span className="text-stone-300" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {shareData.linkedDocCount} linked doc{shareData.linkedDocCount === 1 ? "" : "s"}
                        </span>
                      </>
                    )}
                  {shareData.type === "MINUTES" && (
                    <>
                      {typeof shareData.decisionCount === "number" && (
                        <>
                          <span className="text-stone-300" aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {shareData.decisionCount} decisions
                          </span>
                        </>
                      )}
                      {typeof shareData.taskCount === "number" && (
                        <>
                          <span className="text-stone-300" aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {shareData.taskCount} tasks
                          </span>
                        </>
                      )}
                    </>
                  )}
                  {shareData.partnerName && (
                    <>
                      <span className="text-stone-300" aria-hidden="true">·</span>
                      <span className="font-medium text-stone-700">{shareData.partnerName}</span>
                    </>
                  )}
                  {shareData.amount !== undefined && shareData.amount !== null && (
                    canViewDocFinancials(user, shareData.type) ? (
                      <>
                        <span className="text-stone-300" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums font-semibold text-emerald-700">
                          {formatIDR(shareData.amount)}
                        </span>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <span className="text-stone-300" aria-hidden="true">·</span>
                        <ConfidentialBadge size="xs" />
                      </span>
                    )
                  )}
                </div>
                {shareData.summaryExcerpt && (
                  <p className="text-[11px] text-stone-600 mt-1.5 line-clamp-2 leading-relaxed">
                    {shareData.summaryExcerpt}
                  </p>
                )}
              </div>
            </div>

            {/* Request Manager Authorization & Urgency Selector (for operational ERP docs) */}
            {!isMeetingArtifact && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setRequestManagerAuth(!requestManagerAuth)}
                  className={cn(
                    "p-3 rounded-xl border text-left transition-all flex items-center gap-3 cursor-pointer",
                    requestManagerAuth
                      ? "bg-emerald-50/70 border-emerald-300 ring-2 ring-emerald-500/10"
                      : "bg-white border-stone-200 hover:bg-stone-50",
                  )}
                >
                  <div
                    className={cn(
                      "w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border",
                      requestManagerAuth
                        ? "bg-emerald-600 text-white border-emerald-600"
                        : "bg-stone-100 text-stone-400 border-stone-200",
                    )}
                  >
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-stone-900">
                      Requires Manager Authorization
                    </div>
                    <p className="text-[10.5px] text-stone-500 truncate">
                      {requestManagerAuth
                        ? "Enable Direct Authorization card in chat"
                        : "Share as a discussion reference"}
                    </p>
                  </div>
                </button>

                <div className="p-2.5 rounded-xl border border-stone-200 bg-white flex flex-col justify-center">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-stone-400 mb-1.5 px-1">
                    Urgency Level
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {(["NORMAL", "URGENT", "CRITICAL"] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setUrgency(lvl)}
                        className={cn(
                          "py-1 px-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer",
                          urgency === lvl
                            ? lvl === "CRITICAL"
                              ? "bg-rose-600 text-white shadow-2xs"
                              : lvl === "URGENT"
                                ? "bg-amber-500 text-white shadow-2xs"
                                : "bg-stone-900 text-white shadow-2xs"
                            : "bg-stone-100 text-stone-500 hover:bg-stone-200/70",
                        )}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Recipient Selection: Managers, Departments, Groups & Chats, Active Meetings */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="block text-[10.5px] font-semibold text-stone-500 uppercase tracking-wider">
                  Destinations ({totalSelected} selected)
                </label>
                {totalSelected > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUsernames([]);
                      setSelectedThreadIds([]);
                      setSelectedMeetingIds([]);
                    }}
                    className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                  >
                    Clear Selection
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1 p-1 bg-stone-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setRecipientTab("MANAGERS")}
                  className={cn(
                    "flex-1 min-w-[100px] py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer",
                    recipientTab === "MANAGERS"
                      ? "bg-white text-stone-900 shadow-2xs"
                      : "text-stone-500 hover:text-stone-800",
                  )}
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="truncate">Managers</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRecipientTab("DEPARTMENTS")}
                  className={cn(
                    "flex-1 min-w-[100px] py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer",
                    recipientTab === "DEPARTMENTS"
                      ? "bg-white text-stone-900 shadow-2xs"
                      : "text-stone-500 hover:text-stone-800",
                  )}
                >
                  <Building2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span className="truncate">Departments</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRecipientTab("THREADS")}
                  className={cn(
                    "flex-1 min-w-[100px] py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer",
                    recipientTab === "THREADS"
                      ? "bg-white text-stone-900 shadow-2xs"
                      : "text-stone-500 hover:text-stone-800",
                  )}
                >
                  <Users className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="truncate">Chats</span>
                </button>
                {!isMeetingArtifact && (
                  <button
                    type="button"
                    onClick={() => setRecipientTab("MEETINGS")}
                    className={cn(
                      "flex-1 min-w-[110px] py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer",
                      recipientTab === "MEETINGS"
                        ? "bg-white text-stone-900 shadow-2xs"
                        : "text-stone-500 hover:text-stone-800",
                    )}
                  >
                    <Video className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">
                      Meetings{meetings.length > 0 ? ` (${meetings.length})` : ""}
                    </span>
                  </button>
                )}
              </div>

              {(recipientTab === "MANAGERS" || recipientTab === "DEPARTMENTS") && (
                <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
                  {departments.map((dept) => (
                    <button
                      key={dept}
                      type="button"
                      onClick={() => setSelectedDept(dept)}
                      className={cn(
                        "px-2.5 py-1 rounded-lg text-[10px] font-semibold uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer border",
                        selectedDept === dept
                          ? "bg-stone-900 text-white border-stone-900 shadow-2xs"
                          : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50 hover:text-stone-900",
                      )}
                    >
                      {dept === "ALL" ? "All Depts" : dept}
                    </button>
                  ))}
                </div>
              )}

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    recipientTab === "MEETINGS"
                      ? "Search live or scheduled meeting rooms by title or room code..."
                      : recipientTab === "THREADS"
                        ? "Search groups or conversations..."
                        : "Search user name, @username, or department..."
                  }
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-stone-50 border border-stone-200 rounded-xl focus:outline-none focus:border-stone-400"
                />
              </div>

              <div className="w-full border border-stone-200 rounded-xl overflow-hidden bg-white max-h-44 overflow-y-auto divide-y divide-stone-100 custom-scrollbar">
                {recipientTab === "MEETINGS" ? (
                  loadingMeetings ? (
                    <div className="p-6 text-center text-xs text-stone-400 flex items-center justify-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Loading active & scheduled meetings...
                    </div>
                  ) : filteredMeetings.length === 0 ? (
                    <div className="p-6 text-center space-y-1">
                      <p className="text-xs font-medium text-stone-600">
                        No live or scheduled meetings available.
                      </p>
                      <p className="text-[11px] text-stone-400">
                        Use "Start Instant Meeting" below to open a room with this document pre-attached.
                      </p>
                    </div>
                  ) : (
                    filteredMeetings.map((m) => {
                      const isSelected = selectedMeetingIds.includes(m.id);
                      const isLive = m.status === "LIVE";
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => toggleMeeting(m.id)}
                          className={cn(
                            "w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer",
                            isSelected ? "bg-emerald-50/50 text-stone-900" : "hover:bg-stone-50",
                          )}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-7 h-7 rounded-lg bg-stone-100 border border-stone-200 flex items-center justify-center shrink-0">
                              <Video
                                className={cn(
                                  "w-3.5 h-3.5",
                                  isLive ? "text-emerald-600" : "text-stone-600",
                                )}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-stone-900 truncate">
                                {m.title}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-stone-500 mt-0.5">
                                <span
                                  className={cn(
                                    "font-semibold",
                                    isLive ? "text-emerald-700" : "text-stone-600",
                                  )}
                                >
                                  {isLive ? "Live" : "Scheduled"}
                                </span>
                                <span className="text-stone-300" aria-hidden="true">·</span>
                                <span className="font-mono text-stone-600">{m.room_code}</span>
                                <span className="text-stone-300" aria-hidden="true">·</span>
                                <span>{m.department}</span>
                                <span className="text-stone-300" aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {m.participants?.length || 0} members
                                </span>
                              </div>
                            </div>
                          </div>
                          <div
                            className={cn(
                              "w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors",
                              isSelected
                                ? "bg-stone-900 border-stone-900 text-white"
                                : "border-stone-300 bg-white",
                            )}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5" />}
                          </div>
                        </button>
                      );
                    })
                  )
                ) : recipientTab === "THREADS" ? (
                  filteredThreads.map((t) => {
                    const isSelected = selectedThreadIds.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleThread(t.id)}
                        className={cn(
                          "w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer",
                          isSelected ? "bg-stone-100/80 text-stone-900" : "hover:bg-stone-50",
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {t.id === "THREAD-GENERAL" ? (
                            <Globe className="w-4 h-4 text-stone-700 shrink-0" />
                          ) : t.is_group ? (
                            <Users className="w-4 h-4 text-stone-700 shrink-0" />
                          ) : (
                            <MessageSquare className="w-4 h-4 text-stone-700 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-stone-900 truncate">
                              {getThreadTitle(t)}
                            </div>
                            <div className="text-[10.5px] text-stone-400">
                              {t.id === "THREAD-GENERAL"
                                ? "Public All-Staff Forum"
                                : t.is_group
                                  ? "Group Discussion"
                                  : "Direct Message"}
                            </div>
                          </div>
                        </div>
                        <div
                          className={cn(
                            "w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors",
                            isSelected
                              ? "bg-stone-900 border-stone-900 text-white"
                              : "border-stone-300 bg-white",
                          )}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5" />}
                        </div>
                      </button>
                    );
                  })
                ) : filteredUsers.length === 0 ? (
                  <div className="p-6 text-center text-xs text-stone-400">
                    No users found for this filter.
                  </div>
                ) : (
                  filteredUsers.map((u) => {
                    const isSelected = selectedUsernames.includes(u.username);
                    const isMgr =
                      String(u.level || "").toUpperCase() === "MANAGER" ||
                      ["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN"].includes(
                        String(u.role || "").toUpperCase(),
                      );
                    return (
                      <button
                        key={u.username}
                        type="button"
                        onClick={() => toggleUser(u.username)}
                        className={cn(
                          "w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer",
                          isSelected ? "bg-emerald-50/50 text-stone-900" : "hover:bg-stone-50",
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-7 h-7 rounded-full bg-stone-100 border border-stone-200 flex items-center justify-center text-[10px] font-bold text-stone-800 shrink-0">
                            {String(u.username || "US").slice(0, 2).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-stone-900 truncate">
                                {u.name || u.username}
                              </span>
                              <span className="text-[10.5px] text-stone-400 font-mono">
                                @{u.username}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5 text-[10.5px] text-stone-500">
                              <span className="font-medium uppercase">{u.role}</span>
                              {isMgr && (
                                <>
                                  <span className="text-stone-300" aria-hidden="true">·</span>
                                  <span className="text-emerald-700 font-medium">
                                    Manager / Approver
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                        <div
                          className={cn(
                            "w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors",
                            isSelected
                              ? "bg-stone-900 border-stone-900 text-white"
                              : "border-stone-300 bg-white",
                          )}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5" />}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Meeting Delivery Mode Selector (shown whenever 1+ meetings are selected) */}
              {meetingRecipientCount > 0 && (
                <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-stone-600">
                      Deliver into Selected Meeting{meetingRecipientCount === 1 ? "" : "s"} As
                    </span>
                    <span className="text-[10.5px] font-mono tabular-nums text-stone-500">
                      {meetingRecipientCount} room{meetingRecipientCount === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white border border-stone-200 cursor-pointer hover:border-stone-300 transition-colors">
                      <input
                        type="checkbox"
                        checked={meetingTargets.docs}
                        onChange={(e) =>
                          setMeetingTargets((prev) => ({ ...prev, docs: e.target.checked }))
                        }
                        className="rounded border-stone-300 accent-stone-900"
                      />
                      <Link2 className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                      <span className="text-[11px] font-medium text-stone-800">Linked Docs</span>
                    </label>
                    <label className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white border border-stone-200 cursor-pointer hover:border-stone-300 transition-colors">
                      <input
                        type="checkbox"
                        checked={meetingTargets.agenda}
                        onChange={(e) =>
                          setMeetingTargets((prev) => ({ ...prev, agenda: e.target.checked }))
                        }
                        className="rounded border-stone-300 accent-stone-900"
                      />
                      <ListChecks className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                      <span className="text-[11px] font-medium text-stone-800">Agenda Item</span>
                    </label>
                    <label className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white border border-stone-200 cursor-pointer hover:border-stone-300 transition-colors">
                      <input
                        type="checkbox"
                        checked={meetingTargets.chat}
                        onChange={(e) =>
                          setMeetingTargets((prev) => ({ ...prev, chat: e.target.checked }))
                        }
                        className="rounded border-stone-300 accent-stone-900"
                      />
                      <MessageSquare className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                      <span className="text-[11px] font-medium text-stone-800">In-Call Chat</span>
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[10.5px] font-semibold text-stone-500 uppercase tracking-wider mb-1.5">
                Accompanying Message / Context
              </label>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full border border-stone-200 rounded-xl px-3.5 py-2.5 text-xs outline-none focus:border-stone-400 h-20 resize-none"
                placeholder="Add collaboration notes, discussion points, or authorization instructions..."
              />
            </div>
          </div>
        </Modal>
      )}
    </ShareContext.Provider>
  );
}

export function useShare() {
  const context = useContext(ShareContext);
  if (context === undefined) {
    throw new Error("useShare must be used within a ShareProvider");
  }
  return context;
}
