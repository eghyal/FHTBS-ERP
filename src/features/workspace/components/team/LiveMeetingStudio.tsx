import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  Video,
  Users,
  Check,
  Shield,
  ShieldCheck,
  Search,
  Copy,
  Crown,
  Image as ImageIcon,
  Upload,
  KeyRound,
  ArrowRight,
  Lock,
  Sparkles,
  PhoneOff,
  Maximize2,
  AppWindow,
  AlertCircle,
  X,
  UserPlus,
  DoorOpen,
  Share2,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { useMeetingSession } from "@/shared/contexts/MeetingSessionContext";
import { useShare } from "@/shared/contexts/ShareContext";
import { Button } from "@/shared/ui/Button";
import { Modal } from "@/shared/ui/Modal";
import { cn } from "@/utils/format";
import { UserAvatar } from "@/shared/components/UserAvatar";
import {
  ERP_DEPARTMENT_OPTIONS,
  normalizeDepartmentToRole,
} from "@/constants/rbac";
import {
  resolveMeetingBannerUrl,
  resolveMeetingBannerSources,
} from "./meetingBanners";
import {
  type TeamMeeting,
  type TeamUserDirectory,
  type MeetilyTemplateType,
  type RoomCheckPreview,
} from "./teamTypes";

interface LiveMeetingStudioProps {
  meetings: TeamMeeting[];
  directory: TeamUserDirectory[];
  targetRoomCode?: string | null;
  onClearTargetRoom?: () => void;
  onMeetingCreatedOrUpdated: () => void;
  onEndMeeting?: (meeting: TeamMeeting) => Promise<void> | void;
}

const EXEC_ROLES = new Set([
  "FC",
  "ADMIN",
  "SUPERADMIN",
  "SUPER_ADMIN",
  "GOD_MODE",
  "DIRECTOR",
  "BOD",
]);

function normalizeRoomCodeInput(raw: string): string {
  let cleaned = String(raw || "").trim();
  if (cleaned.includes("/")) {
    const parts = cleaned.split("/").filter(Boolean);
    cleaned = parts[parts.length - 1] || cleaned;
  }
  return cleaned.replace(/[`\s]/g, "").toUpperCase();
}

export const LiveMeetingStudio: React.FC<LiveMeetingStudioProps> = ({
  meetings,
  directory,
  targetRoomCode,
  onClearTargetRoom,
  onMeetingCreatedOrUpdated,
  onEndMeeting,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const { activeSession, windowMode, setWindowMode, openLobby } = useMeetingSession();
  const { openShareModal } = useShare();

  // ---- Create Room form state (open-ended: no start time / duration, no default banner) ----
  const [newTitle, setNewTitle] = useState("");
  const [newSubtitle, setNewSubtitle] = useState("");
  const [newTemplate, setNewTemplate] = useState<MeetilyTemplateType>("EXECUTIVE_STANDARD");
  const [newLobbyEnabled, setNewLobbyEnabled] = useState<boolean>(false);
  const [newBannerValue, setNewBannerValue] = useState<string>("");
  const [uploadingBanner, setUploadingBanner] = useState(false);

  // ---- Co-Host Picker Modal (matching Start New Conversation schema & mechanics) ----
  const [showCoHostModal, setShowCoHostModal] = useState(false);
  const [coHostSearchQuery, setCoHostSearchQuery] = useState("");
  const [coHostDeptFilter, setCoHostDeptFilter] = useState<string>("ALL");
  const [selectedCoHosts, setSelectedCoHosts] = useState<string[]>([]);

  const [creatingRoom, setCreatingRoom] = useState(false);
  const [createdRoomResult, setCreatedRoomResult] = useState<TeamMeeting | null>(null);
  const bannerUploadInputRef = useRef<HTMLInputElement | null>(null);

  // ---- Join Room (Gate 1: Room Code Verification — NO Device Check here) ----
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [checkingRoom, setCheckingRoom] = useState(false);
  const [checkedRoom, setCheckedRoom] = useState<RoomCheckPreview | null>(null);
  const [checkedMeeting, setCheckedMeeting] = useState<TeamMeeting | null>(null);
  const [checkRoomError, setCheckRoomError] = useState<string | null>(null);
  const [endingRoomId, setEndingRoomId] = useState<string | null>(null);

  const canTerminateMeeting = useCallback(
    (m: TeamMeeting) => {
      if (!user) return false;
      const role = String(user.role || "").toUpperCase();
      if (EXEC_ROLES.has(role)) return true;
      if (m.host_username === user.username) return true;
      return m.participants.some(
        (p) => p.username === user.username && (p.role === "HOST" || p.role === "CO_HOST"),
      );
    },
    [user],
  );

  // ---- Gate 1: Room Code verification ----
  const handleCheckRoom = useCallback(
    async (explicitCode?: string) => {
      const code = normalizeRoomCodeInput(explicitCode ?? roomCodeInput);
      if (!code) {
        setCheckRoomError("Enter a room code to verify.");
        setCheckedRoom(null);
        setCheckedMeeting(null);
        return;
      }
      setRoomCodeInput(code);
      setCheckingRoom(true);
      setCheckRoomError(null);
      try {
        const res = await apiFetch(`/api/team/meetings/check/${encodeURIComponent(code)}`);
        const data = res.data;
        const preview = (data?.room || data?.preview) as RoomCheckPreview | undefined;
        if (!res.ok || !data?.success || !preview || !data?.meeting) {
          setCheckedRoom(null);
          setCheckedMeeting(null);
          setCheckRoomError(res.error || data?.error || "Room code not found.");
          return;
        }
        setCheckedRoom(preview);
        setCheckedMeeting(data.meeting as TeamMeeting);
      } catch (err: any) {
        setCheckedRoom(null);
        setCheckedMeeting(null);
        setCheckRoomError(err?.message || "Failed to verify room code.");
      } finally {
        setCheckingRoom(false);
      }
    },
    [roomCodeInput],
  );

  useEffect(() => {
    if (!targetRoomCode) return;
    handleCheckRoom(targetRoomCode);
    onClearTargetRoom?.();
  }, [targetRoomCode, handleCheckRoom, onClearTargetRoom]);

  // ---- Optional Banner Upload ----
  const handleUploadBannerFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast("Please select a valid image file (PNG, JPG, WebP).", "error");
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      showToast("Banner image must be 6 MB or smaller.", "error");
      return;
    }
    setUploadingBanner(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await apiFetch("/api/upload", {
        method: "POST",
        body: formData,
      });
      const url = res.data?.url;
      if (res.ok && url) {
        setNewBannerValue(url);
        showToast("Room banner uploaded.", "success");
      } else {
        showToast(res.error || res.data?.error || "Failed to upload banner.", "error");
      }
    } catch {
      showToast("Failed to upload banner image.", "error");
    } finally {
      setUploadingBanner(false);
      e.target.value = "";
    }
  };

  // ---- Create Room (Open-ended until Host ends it; forces Host through same Room Code Gate) ----
  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = newTitle.trim();
    if (!cleanTitle) {
      showToast("Enter a meeting title before creating the room.", "error");
      return;
    }
    setCreatingRoom(true);
    try {
      const res = await apiFetch("/api/team/meetings", {
        method: "POST",
        body: {
          title: cleanTitle,
          subtitle: newSubtitle.trim() || null,
          bannerUrl: newBannerValue || null,
          department: user?.role || "GENERAL",
          meetingType: "INSTANT",
          summaryTemplate: newTemplate,
          lobbyEnabled: newLobbyEnabled,
          participants: selectedCoHosts,
          coHosts: selectedCoHosts,
        },
      });
      const data = res.data;
      if (!res.ok || !data?.success || !data.meeting) {
        showToast(res.error || data?.error || "Could not create meeting room.", "error");
        return;
      }
      const created: TeamMeeting = data.meeting;
      setCreatedRoomResult(created);
      onMeetingCreatedOrUpdated();
      showToast(
        `Room ${created.room_code} created. Enter the Room Code in Join Room to open the Lobby.`,
        "success",
      );
      setNewTitle("");
      setNewSubtitle("");
      setNewBannerValue("");
      setSelectedCoHosts([]);
    } catch {
      showToast("Failed to create meeting room.", "error");
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleCopyRoomCode = (code: string) => {
    navigator.clipboard?.writeText(code);
    showToast(`Room code ${code} copied.`, "success");
  };

  const handleOpenVerifiedLobby = () => {
    if (!checkedRoom || !checkedMeeting) return;
    if (!checkedRoom.can_join) {
      showToast(checkedRoom.cannot_join_reason || "Cannot enter this room.", "error");
      return;
    }
    openLobby(checkedMeeting, checkedRoom);
  };

  // Department filter list & filtered directory matching Start New Conversation
  const availableDepts = useMemo(
    () => ["ALL", ...ERP_DEPARTMENT_OPTIONS.map((d) => d.value)],
    [],
  );

  const filteredCoHostDirectory = useMemo(() => {
    return directory
      .filter((u) => {
        if (!u.username || u.username === user?.username) return false;
        if (
          coHostDeptFilter !== "ALL" &&
          normalizeDepartmentToRole(u.role) !== coHostDeptFilter
        ) {
          return false;
        }
        if (coHostSearchQuery.trim()) {
          const q = coHostSearchQuery.toLowerCase();
          return (
            (u.name || "").toLowerCase().includes(q) ||
            u.username.toLowerCase().includes(q) ||
            (u.role || "").toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => (a.name || a.username).localeCompare(b.name || b.username));
  }, [directory, user?.username, coHostDeptFilter, coHostSearchQuery]);

  const selectedCoHostProfiles = useMemo(
    () =>
      selectedCoHosts.map((uname) => {
        const found = directory.find((d) => d.username === uname);
        return {
          username: uname,
          name: found?.name || uname,
          role: found?.role || "",
          avatar_url: found?.avatar_url || null,
        };
      }),
    [selectedCoHosts, directory],
  );

  const openRooms = useMemo(
    () =>
      meetings
        .filter(
          (m) =>
            m.call_mode !== "DIRECT_CALL" &&
            m.call_mode !== "DIRECT_VIDEO" &&
            (m.status === "LIVE" || m.status === "SCHEDULED"),
        )
        .sort((a, b) => {
          if (a.status === "LIVE" && b.status !== "LIVE") return -1;
          if (b.status === "LIVE" && a.status !== "LIVE") return 1;
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        }),
    [meetings],
  );

  const previewBannerSources = resolveMeetingBannerSources(newBannerValue);
  const previewBannerSrc = previewBannerSources?.src || null;
  const checkedBannerSources = resolveMeetingBannerSources(checkedRoom?.banner_url);
  const checkedBannerSrc = checkedBannerSources?.src || null;

  const roleBadgeLabel = (role: RoomCheckPreview["verified_role"]) => {
    if (role === "HOST") return "Host";
    if (role === "CO_HOST") return "Co-Host";
    return "Participant";
  };

  return (
    <div className="space-y-4">
      {/* Quiet Active Floating Window Bar */}
      {activeSession && (
        <div className="bg-white border border-stone-200/80 rounded-xl px-4 py-2.5 shadow-2xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 whitespace-nowrap">
              <AppWindow className="w-3.5 h-3.5" />
              Active Window
            </span>
            <span className="text-stone-300" aria-hidden="true">
              ·
            </span>
            <span className="font-semibold text-stone-900 truncate">
              {activeSession.meeting.title}
            </span>
            <span className="text-stone-300" aria-hidden="true">
              ·
            </span>
            <span className="font-mono text-[11px] text-stone-500 shrink-0">
              {activeSession.meeting.room_code}
            </span>
            <span className="text-[11px] text-stone-500 hidden sm:inline">
              ({windowMode === "MINIMIZED" ? "Minimized dock" : windowMode === "FULLSCREEN" ? "Fullscreen" : "Floating"})
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              leftIcon={<AppWindow className="w-3 h-3" />}
              onClick={() => setWindowMode("FLOATING")}
            >
              Show Window
            </Button>
            <Button
              type="button"
              variant="primary"
              size="xs"
              leftIcon={<Maximize2 className="w-3 h-3" />}
              onClick={() => setWindowMode("FULLSCREEN")}
            >
              Fullscreen
            </Button>
          </div>
        </div>
      )}

      {/* Side-by-Side Split: Create Room (Left) & Join Room Gate (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* ================= SECTION 1: CREATE ROOM ================= */}
        <section className="lg:col-span-7 bg-white border border-stone-200/80 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-stone-900">Create Room</h2>
              <p className="text-xs text-stone-500 mt-0.5">
                Open-ended room — remains accessible via Room Code until ended by Host.
              </p>
            </div>
            <span className="text-[11px] text-stone-500 whitespace-nowrap shrink-0">
              Host: <strong className="font-semibold text-stone-800">{user?.name || user?.username}</strong>
            </span>
          </div>

          <form onSubmit={handleCreateRoom} className="divide-y divide-stone-100">
            {/* Group 1: Room Identity */}
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-medium text-stone-600 mb-1.5">
                    Title <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g. Weekly Production & PPIC Sync"
                    className="w-full h-9 px-3 rounded-lg border border-stone-200 bg-white text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-stone-400 transition-colors"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-stone-600 mb-1.5">
                    Subtitle
                  </label>
                  <input
                    type="text"
                    value={newSubtitle}
                    onChange={(e) => setNewSubtitle(e.target.value)}
                    placeholder="e.g. Line 2 material readiness & review"
                    className="w-full h-9 px-3 rounded-lg border border-stone-200 bg-white text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-stone-400 transition-colors"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end">
                <div>
                  <label className="block text-[11px] font-medium text-stone-600 mb-1.5">
                    Minutes Template
                  </label>
                  <select
                    value={newTemplate}
                    onChange={(e) => setNewTemplate(e.target.value as MeetilyTemplateType)}
                    className="w-full h-9 px-2.5 rounded-lg border border-stone-200 bg-white text-xs text-stone-800 focus:outline-none focus:border-stone-400 transition-colors"
                  >
                    <option value="EXECUTIVE_STANDARD">Executive Standard</option>
                    <option value="DAILY_STANDUP">Daily Standup</option>
                    <option value="PROJECT_ENGINEERING">Engineering Review</option>
                    <option value="PROCUREMENT_QC">Procurement &amp; QC</option>
                    <option value="SALES_FINANCE">Sales &amp; Finance</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-stone-600 mb-1.5">
                    Room Banner <span className="text-stone-400 font-normal">(Optional)</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      ref={bannerUploadInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleUploadBannerFile}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      isLoading={uploadingBanner}
                      leftIcon={<Upload className="w-3.5 h-3.5" />}
                      onClick={() => bannerUploadInputRef.current?.click()}
                      className="flex-1 justify-center"
                    >
                      {previewBannerSrc ? "Replace Banner" : "Upload Image"}
                    </Button>
                    {previewBannerSrc && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setNewBannerValue("")}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {previewBannerSources && (
                <div className="relative rounded-xl overflow-hidden border border-stone-200/80 bg-stone-50">
                  <picture>
                    {previewBannerSources.srcSetWebp && (
                      <source
                        type="image/webp"
                        srcSet={previewBannerSources.srcSetWebp}
                        sizes="(max-width: 640px) 100vw, 560px"
                      />
                    )}
                    <img
                      src={previewBannerSources.fallbackSrc}
                      alt="Uploaded room banner"
                      width={1280}
                      height={714}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-28 object-cover"
                    />
                  </picture>
                  <div className="px-3 py-1.5 bg-white border-t border-stone-100 flex items-center justify-between text-[11px] text-stone-500">
                    <span className="inline-flex items-center gap-1.5 font-medium text-stone-700">
                      <ImageIcon className="w-3.5 h-3.5 text-stone-400" />
                      Custom room banner attached
                    </span>
                    <button
                      type="button"
                      onClick={() => setNewBannerValue("")}
                      className="text-stone-500 hover:text-stone-900 cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Group 2: Co-Host Selection */}
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-stone-900 flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-stone-500" />
                    Co-Host
                  </div>
                  <p className="text-[11px] text-stone-500 mt-0.5">
                    Co-Hosts can bypass Waiting Lobby, admit guests, and moderate the call.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                  onClick={() => setShowCoHostModal(true)}
                  className="whitespace-nowrap shrink-0"
                >
                  Select Co-Host{selectedCoHosts.length > 0 ? ` (${selectedCoHosts.length})` : ""}
                </Button>
              </div>

              {selectedCoHostProfiles.length === 0 ? (
                <p className="text-xs text-stone-400">
                  No Co-Host assigned. Anyone with the Room Code can enter once verified.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {selectedCoHostProfiles.map((member) => (
                    <span
                      key={member.username}
                      className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-lg bg-stone-50 border border-stone-200/80 text-xs text-stone-800"
                    >
                      <UserAvatar
                        src={member.avatar_url}
                        name={member.name}
                        username={member.username}
                        size="xs"
                        rounded="full"
                      />
                      <span className="font-medium truncate max-w-[160px]">{member.name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedCoHosts((prev) => prev.filter((u) => u !== member.username))
                        }
                        className="text-stone-400 hover:text-stone-900 cursor-pointer"
                        title={`Remove ${member.name}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Group 3: Gate 2 Waiting Lobby Toggle & Submit */}
            <div className="px-5 py-4 bg-stone-50/60 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-start gap-2.5 cursor-pointer select-none max-w-md">
                <input
                  type="checkbox"
                  checked={newLobbyEnabled}
                  onChange={(e) => setNewLobbyEnabled(e.target.checked)}
                  className="mt-0.5 rounded border-stone-300 text-stone-900 focus:ring-stone-400"
                />
                <span className="text-xs leading-snug">
                  <span className="font-medium text-stone-800 block">
                    Enable Waiting Lobby (Gate 2 Verification)
                  </span>
                  <span className="text-[11px] text-stone-500">
                    Guests with the Room Code must be admitted by Host or Co-Host.
                  </span>
                </span>
              </label>

              <Button
                type="submit"
                variant="primary"
                size="sm"
                isLoading={creatingRoom}
                leftIcon={<Sparkles className="w-3.5 h-3.5" />}
                className="whitespace-nowrap shrink-0"
              >
                Create Room
              </Button>
            </div>
          </form>

          {/* Created Room Output Strip — routes Host through the same Gate 1 Room Code verification */}
          {createdRoomResult && (
            <div className="mx-5 my-4 p-3.5 rounded-xl bg-stone-50 border border-stone-200 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-emerald-700">
                  Room Ready — Enter via Join Room Gate
                </p>
                <div className="flex items-center gap-2 mt-1">
                  <span className="font-mono text-sm font-bold tracking-wider text-stone-900">
                    {createdRoomResult.room_code}
                  </span>
                  <span className="text-stone-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs text-stone-600 truncate">{createdRoomResult.title}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  leftIcon={<Share2 className="w-3 h-3" />}
                  onClick={() =>
                    openShareModal({
                      type: "MEETING",
                      id: createdRoomResult.room_code,
                      title: createdRoomResult.title,
                      roomCode: createdRoomResult.room_code,
                      meetingId: createdRoomResult.id,
                      hostName: createdRoomResult.host_username,
                      department: createdRoomResult.department,
                      meetingStatus: createdRoomResult.status,
                      participantCount: createdRoomResult.participants?.length || 1,
                      linkedDocCount: createdRoomResult.entity_links?.length || 0,
                    })
                  }
                >
                  Share
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  leftIcon={<Copy className="w-3 h-3" />}
                  onClick={() => handleCopyRoomCode(createdRoomResult.room_code)}
                >
                  Copy Code
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="xs"
                  rightIcon={<ArrowRight className="w-3 h-3" />}
                  onClick={() => handleCheckRoom(createdRoomResult.room_code)}
                >
                  Check in Join Gate
                </Button>
              </div>
            </div>
          )}
        </section>

        {/* ================= SECTION 2: JOIN ROOM (GATE 1 VERIFICATION — NO DEVICE CHECK) ================= */}
        <section className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-stone-200/80 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-100">
              <h2 className="text-sm font-semibold text-stone-900">Join Room</h2>
              <p className="text-xs text-stone-500 mt-0.5">
                Gate 1: Verify Room Code to preview details &amp; role. Device Check opens in the floating Lobby Window.
              </p>
            </div>

            <div className="p-5 space-y-4">
              {/* Room Code Input + Check Room */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleCheckRoom();
                }}
                className="flex items-center gap-2"
              >
                <div className="relative flex-1">
                  <KeyRound className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={roomCodeInput}
                    onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                    placeholder="Room Code (e.g. ERP-4K9M2)"
                    className="w-full h-9 pl-9 pr-3 rounded-lg border border-stone-200 bg-white font-mono text-xs tracking-wider text-stone-900 placeholder:font-sans placeholder:tracking-normal placeholder:text-stone-400 focus:outline-none focus:border-stone-500"
                  />
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  isLoading={checkingRoom}
                  leftIcon={<Search className="w-3.5 h-3.5" />}
                  className="whitespace-nowrap shrink-0"
                >
                  Check Room
                </Button>
              </form>

              {checkRoomError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{checkRoomError}</span>
                </div>
              )}

              {/* Verified Room Preview Card */}
              {checkedRoom && checkedMeeting ? (
                <div className="rounded-xl border border-stone-200 overflow-hidden bg-white">
                  {checkedBannerSources ? (
                    <div className="relative aspect-[16/7] w-full bg-stone-100 overflow-hidden">
                      <picture>
                        {checkedBannerSources.srcSetWebp && (
                          <source
                            type="image/webp"
                            srcSet={checkedBannerSources.srcSetWebp}
                            sizes="(max-width: 640px) 100vw, 560px"
                          />
                        )}
                        <img
                          src={checkedBannerSources.fallbackSrc}
                          alt={checkedRoom.title}
                          width={1280}
                          height={714}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </picture>
                    </div>
                  ) : (
                    <div className="h-1 bg-stone-900" />
                  )}

                  <div className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-stone-900 leading-snug">
                          {checkedRoom.title}
                        </h3>
                        {checkedRoom.subtitle && (
                          <p className="text-xs text-stone-500 mt-0.5">{checkedRoom.subtitle}</p>
                        )}
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-stone-700 shrink-0">
                        {checkedRoom.room_code}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] text-stone-600 pt-2.5 border-t border-stone-100">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {checkedRoom.host_avatar_url ? (
                          <UserAvatar
                            src={checkedRoom.host_avatar_url}
                            name={checkedRoom.host_name}
                            username={checkedRoom.host_username}
                            size="xs"
                            rounded="full"
                          />
                        ) : (
                          <Crown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                        )}
                        <span className="truncate">Host: {checkedRoom.host_name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Shield className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                        <span className="truncate">
                          Role:{" "}
                          <strong className="text-stone-900">
                            {roleBadgeLabel(checkedRoom.verified_role)}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Users className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                        <span className="tabular-nums truncate">
                          {checkedRoom.status === "LIVE" ? "Live · Open" : checkedRoom.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <DoorOpen className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                        <span
                          className={cn(
                            "truncate font-medium",
                            checkedRoom.lobby_enabled ? "text-amber-700" : "text-emerald-700",
                          )}
                        >
                          {checkedRoom.lobby_enabled ? "Gate 2: Approval" : "Direct Entry"}
                        </span>
                      </div>
                    </div>

                    {checkedRoom.co_hosts.length > 0 && (
                      <p className="text-[11px] text-stone-500">
                        Co-Hosts:{" "}
                        <span className="text-stone-700 font-medium">
                          {checkedRoom.co_hosts.map((c) => c.display_name).join(", ")}
                        </span>
                      </p>
                    )}

                    {checkedRoom.lobby_enabled && checkedRoom.verified_role === "PARTICIPANT" && (
                      <p className="text-[11px] text-amber-800 bg-amber-50/70 border border-amber-200/80 rounded-lg px-2.5 py-2">
                        Gate 2 active — Host or Co-Host must approve your entry after the Lobby check.
                      </p>
                    )}

                    {checkedRoom.is_locked && (
                      <p className="text-[11px] text-amber-700 flex items-center gap-1.5">
                        <Lock className="w-3 h-3" /> Room is currently locked by Host.
                      </p>
                    )}

                    {!checkedRoom.can_join ? (
                      <div className="p-2.5 rounded-lg bg-stone-100 text-xs text-stone-600">
                        {checkedRoom.cannot_join_reason || "This meeting cannot be joined."}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          className="flex-1"
                          leftIcon={<AppWindow className="w-3.5 h-3.5" />}
                          onClick={handleOpenVerifiedLobby}
                        >
                          Open Lobby Window as {roleBadgeLabel(checkedRoom.verified_role)}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          leftIcon={<Share2 className="w-3.5 h-3.5" />}
                          onClick={() =>
                            openShareModal({
                              type: "MEETING",
                              id: checkedRoom.room_code,
                              title: checkedRoom.title,
                              roomCode: checkedRoom.room_code,
                              meetingId: checkedRoom.id,
                              hostName: checkedRoom.host_name || checkedRoom.host_username,
                              meetingStatus: checkedRoom.status,
                              participantCount: checkedRoom.participant_count,
                            })
                          }
                        >
                          Share
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-stone-200 p-5 text-center space-y-1.5">
                  <Video className="w-5 h-5 text-stone-400 mx-auto" />
                  <p className="text-xs font-medium text-stone-700">
                    Verify a Room Code to inspect the room
                  </p>
                  <p className="text-[11px] text-stone-500">
                    Anyone with a valid Room Code can verify room details here. If Gate 2 Waiting Lobby is enabled, Host or Co-Host approves entry.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Open & Active Rooms Directory */}
          <div className="bg-white border border-stone-200/80 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-stone-100 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-stone-800">Open Rooms</h3>
              <span className="text-[11px] text-stone-500 font-mono tabular-nums">
                {openRooms.length}
              </span>
            </div>
            {openRooms.length === 0 ? (
              <p className="p-4 text-xs text-stone-400 text-center">
                No active rooms right now.
              </p>
            ) : (
              <div className="divide-y divide-stone-100 max-h-64 overflow-y-auto">
                {openRooms.map((m) => (
                  <div
                    key={m.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-2.5 hover:bg-stone-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <span
                          className={cn(
                            "font-semibold shrink-0",
                            m.status === "LIVE" ? "text-emerald-700" : "text-stone-600",
                          )}
                        >
                          {m.status === "LIVE" ? "Live" : "Open"}
                        </span>
                        <span className="text-stone-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-stone-500 shrink-0">{m.room_code}</span>
                        {m.lobby_enabled && (
                          <>
                            <span className="text-stone-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-amber-700 font-medium shrink-0">Lobby</span>
                          </>
                        )}
                      </div>
                      <p className="text-xs font-medium text-stone-900 truncate mt-0.5">
                        {m.title}
                      </p>
                      <p className="text-[10.5px] text-stone-400 truncate">
                        Host @{m.host_username}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        leftIcon={<Share2 className="w-3 h-3" />}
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
                            participantCount: m.participants?.length || 0,
                            linkedDocCount: m.entity_links?.length || 0,
                          })
                        }
                      >
                        Share
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={() => handleCheckRoom(m.room_code)}
                      >
                        Check
                      </Button>
                      {onEndMeeting && canTerminateMeeting(m) && (
                        <Button
                          type="button"
                          variant="danger_soft"
                          size="xs"
                          isLoading={endingRoomId === m.id}
                          leftIcon={<PhoneOff className="w-3 h-3" />}
                          onClick={async () => {
                            setEndingRoomId(m.id);
                            try {
                              await onEndMeeting(m);
                            } finally {
                              setEndingRoomId(null);
                            }
                          }}
                        >
                          End
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* ASSIGN CO-HOST MODAL — CLEAN, BALANCED DIRECTORY MATCHING "Start New Conversation" */}
      <Modal
        isOpen={showCoHostModal}
        onClose={() => setShowCoHostModal(false)}
        title="Assign Co-Host"
        description="Select teammates to grant Co-Host moderation & Gate 2 Waiting Lobby admission privileges"
        maxWidth="2xl"
        contentClassName="p-0 flex flex-col min-h-0"
        footer={
          <div className="flex items-center justify-between gap-3 w-full">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={selectedCoHosts.length === 0}
              onClick={() => setSelectedCoHosts([])}
            >
              Clear
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setShowCoHostModal(false)}
              className="px-5 shrink-0"
            >
              {selectedCoHosts.length > 0
                ? `Confirm (${selectedCoHosts.length})`
                : "Done"}
            </Button>
          </div>
        }
      >
        <div className="p-4 border-b border-stone-100 space-y-3 shrink-0 bg-white">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
            <input
              type="text"
              value={coHostSearchQuery}
              onChange={(e) => setCoHostSearchQuery(e.target.value)}
              placeholder="Search user name, @username, or department..."
              className="w-full h-9 pl-9 pr-4 bg-stone-50 border border-stone-200 rounded-xl text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-stone-400 transition-colors"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {availableDepts.map((dept) => (
              <button
                key={dept}
                type="button"
                onClick={() => setCoHostDeptFilter(dept)}
                className={cn(
                  "px-2.5 py-1 rounded-lg text-[10.5px] font-semibold whitespace-nowrap border transition-colors cursor-pointer",
                  coHostDeptFilter === dept
                    ? "bg-stone-900 text-white border-stone-900"
                    : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50 hover:text-stone-900",
                )}
              >
                {dept === "ALL" ? "All Depts" : dept}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between text-[11px] text-stone-500 pt-0.5 tabular-nums">
            <span>
              Showing {filteredCoHostDirectory.length} teammate
              {filteredCoHostDirectory.length === 1 ? "" : "s"}
            </span>
            <span className="font-medium text-stone-700">
              {selectedCoHosts.length} selected as Co-Host
            </span>
          </div>
        </div>

        <div className="h-[340px] max-h-[52vh] overflow-y-auto p-2 divide-y divide-stone-100/80 custom-scrollbar">
          {filteredCoHostDirectory.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-4 text-xs text-stone-400">
              <Users className="w-5 h-5 text-stone-300 mb-1.5" />
              <p className="font-medium text-stone-600">No matching teammates</p>
              <p className="text-[11px] text-stone-400 mt-0.5">
                Try clearing the search query or switching department filter.
              </p>
            </div>
          ) : (
            filteredCoHostDirectory.map((u) => {
              const isSelected = selectedCoHosts.includes(u.username);
              const isMgr =
                String(u.level || "").toUpperCase() === "MANAGER" ||
                ["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN"].includes(
                  String(u.role || "").toUpperCase(),
                );

              return (
                <div
                  key={u.username}
                  onClick={() => {
                    if (isSelected) {
                      setSelectedCoHosts((prev) => prev.filter((p) => p !== u.username));
                    } else {
                      setSelectedCoHosts((prev) => [...prev, u.username]);
                    }
                  }}
                  className={cn(
                    "flex items-center justify-between px-3.5 py-2.5 cursor-pointer rounded-xl transition-colors",
                    isSelected ? "bg-stone-50" : "hover:bg-stone-50/80",
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0">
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

                    <UserAvatar
                      src={u.avatar_url}
                      name={u.name}
                      username={u.username}
                      size="md"
                      rounded="full"
                    />

                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-stone-900 truncate">
                        {u.name || u.username}
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-stone-500">
                        <span className="font-mono text-stone-400">@{u.username}</span>
                        {u.role && (
                          <>
                            <span className="text-stone-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-medium text-stone-600">{u.role}</span>
                          </>
                        )}
                        {isMgr && (
                          <>
                            <span className="text-stone-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="inline-flex items-center gap-0.5 font-medium text-stone-700">
                              <ShieldCheck className="w-3 h-3 text-stone-500" />
                              Manager
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {isSelected && (
                    <span className="text-[11px] font-semibold text-stone-800 shrink-0 pl-2">
                      Co-Host
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>
      </Modal>
    </div>
  );
};
