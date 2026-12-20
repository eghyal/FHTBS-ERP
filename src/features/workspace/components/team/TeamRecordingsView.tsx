import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import ReactMarkdown from "react-markdown";
import {
  FileAudio,
  Search,
  Upload,
  Download,
  Play,
  CheckSquare,
  Square,
  Plus,
  Trash2,
  Send,
  RefreshCw,
  Edit3,
  Save,
  Sparkles,
  Share2,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { useShare } from "@/shared/contexts/ShareContext";
import { Button } from "@/shared/ui/Button";
import { Modal } from "@/shared/ui/Modal";
import { SegmentedTabs } from "@/shared/ui/Tabs";
import { cn } from "@/utils/format";
import { UserAvatar } from "@/shared/components/UserAvatar";
import {
  type TeamMeeting,
  type TeamUserDirectory,
  type MeetingRecording,
  type MeetingSummary,
  type TranscriptSegment,
  type DraftActionTask,
  type TeamActionTask,
  type MeetilyTemplateType,
  formatClockDuration,
  formatShortDateTime,
  formatFileSize,
} from "./teamTypes";

interface TeamRecordingsViewProps {
  directory: TeamUserDirectory[];
  initialMeetingId?: string | null;
  onTasksPublished: () => void;
  onJumpToTasks: () => void;
}

const TEMPLATE_OPTIONS: Array<{ id: MeetilyTemplateType; label: string }> = [
  { id: "EXECUTIVE_STANDARD", label: "Executive" },
  { id: "DAILY_STANDUP", label: "Daily Standup" },
  { id: "PROJECT_ENGINEERING", label: "Engineering" },
  { id: "PROCUREMENT_QC", label: "Procurement & QC" },
  { id: "SALES_FINANCE", label: "Sales & Finance" },
];

const DEPARTMENTS = [
  "SALES",
  "ENGINEERING",
  "PPIC",
  "PRODUCTION",
  "PURCHASING",
  "WAREHOUSE",
  "QA_QC",
  "FINANCE",
  "HR",
  "GENERAL",
];

interface EditableDraftRow extends DraftActionTask {
  selected: boolean;
}

export const TeamRecordingsView: React.FC<TeamRecordingsViewProps> = ({
  directory,
  initialMeetingId,
  onTasksPublished,
  onJumpToTasks,
}) => {
  const { user, token } = useAuth();
  const { showToast } = useToast();
  const { openShareModal } = useShare();

  const [archive, setArchive] = useState<TeamMeeting[]>([]);
  const [loadingArchive, setLoadingArchive] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(
    initialMeetingId || null,
  );

  const [detailMeeting, setDetailMeeting] = useState<TeamMeeting | null>(null);
  const [recordings, setRecordings] = useState<MeetingRecording[]>([]);
  const [selectedRecordingId, setSelectedRecordingId] = useState<string | null>(null);
  const [transcriptSegments, setTranscriptSegments] = useState<TranscriptSegment[]>([]);
  const [summaries, setSummaries] = useState<MeetingSummary[]>([]);
  const [publishedTasks, setPublishedTasks] = useState<TeamActionTask[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const [mediaBlobUrl, setMediaBlobUrl] = useState<string | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [activeSubTab, setActiveSubTab] = useState<"SUMMARY" | "TRANSCRIPT" | "PUBLISH">("SUMMARY");

  const [selectedTemplate, setSelectedTemplate] =
    useState<MeetilyTemplateType>("EXECUTIVE_STANDARD");
  const [processingRec, setProcessingRec] = useState(false);
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);

  const [editingTranscript, setEditingTranscript] = useState(false);
  const [rawTranscriptDraft, setRawTranscriptDraft] = useState("");
  const [savingTranscript, setSavingTranscript] = useState(false);
  const [showRawTranscript, setShowRawTranscript] = useState(false);
  const [speechLang, setSpeechLang] = useState<"id" | "en">("id");

  const [draftRows, setDraftRows] = useState<EditableDraftRow[]>([]);
  const [postToThread, setPostToThread] = useState(true);
  const [publishingTasks, setPublishingTasks] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [removingMinutes, setRemovingMinutes] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchArchive = useCallback(
    async (q = "") => {
      setLoadingArchive(true);
      try {
        const url = q.trim()
          ? `/api/team/archive?q=${encodeURIComponent(q.trim())}`
          : "/api/team/archive";
        const res = await apiFetch(url);
        const data = res.data;
        if (res.ok && data?.success) {
          const list: TeamMeeting[] = data.archive || [];
          setArchive(list);
          setSelectedMeetingId((prev) => {
            if (prev && list.some((m) => m.id === prev)) return prev;
            if (initialMeetingId && list.some((m) => m.id === initialMeetingId))
              return initialMeetingId;
            return list[0]?.id || null;
          });
        }
      } catch {
        showToast("Failed to load archive.", "error");
      } finally {
        setLoadingArchive(false);
      }
    },
    [initialMeetingId, showToast],
  );

  useEffect(() => {
    fetchArchive("");
  }, [fetchArchive]);

  useEffect(() => {
    if (initialMeetingId) {
      setSelectedMeetingId(initialMeetingId);
    }
  }, [initialMeetingId]);

  const loadMeetingDetail = useCallback(
    async (meetingId: string) => {
      setLoadingDetail(true);
      try {
        const res = await apiFetch(`/api/team/meetings/${encodeURIComponent(meetingId)}`);
        const data = res.data;
        if (res.ok && data?.success && data.meeting) {
          const m: TeamMeeting = data.meeting;
          setDetailMeeting(m);
          setSelectedTemplate(m.summary_template || "EXECUTIVE_STANDARD");
          const recs: MeetingRecording[] = m.recordings || [];
          setRecordings(recs);
          setSelectedRecordingId(recs[0]?.id || null);

          const segs: TranscriptSegment[] = data.transcript?.segments || [];
          setTranscriptSegments(segs);
          setRawTranscriptDraft(
            segs.map((s) => `${s.speakerName}: ${s.text}`).join("\n") ||
              data.transcript?.full_text ||
              "",
          );

          const sums: MeetingSummary[] = data.summaries || [];
          setSummaries(sums);
          const latest = sums[0];
          if (latest && Array.isArray(latest.draft_tasks)) {
            setDraftRows(
              latest.draft_tasks.map((dt) => ({
                ...dt,
                dueDate: dt.dueDate ? dt.dueDate.slice(0, 16) : defaultDueInput(3),
                selected: true,
              })),
            );
          } else {
            setDraftRows([]);
          }

          setPublishedTasks(data.tasks || []);
        }
      } catch {
        showToast("Failed to load meeting details.", "error");
      } finally {
        setLoadingDetail(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    if (selectedMeetingId) {
      loadMeetingDetail(selectedMeetingId);
    } else {
      setDetailMeeting(null);
      setRecordings([]);
      setSelectedRecordingId(null);
      setTranscriptSegments([]);
      setSummaries([]);
      setPublishedTasks([]);
      setDraftRows([]);
    }
  }, [selectedMeetingId, loadMeetingDetail]);

  const activeRecording = useMemo(
    () => recordings.find((r) => r.id === selectedRecordingId) || recordings[0] || null,
    [recordings, selectedRecordingId],
  );

  useEffect(() => {
    let revoked = false;
    let objectUrl: string | null = null;
    setMediaBlobUrl(null);

    if (!activeRecording?.id) return;

    const loadMedia = async () => {
      try {
        const authToken = token || localStorage.getItem("erp_token") || "";
        const res = await fetch(
          `/api/team/recordings/${encodeURIComponent(activeRecording.id)}/stream`,
          {
            credentials: "same-origin",
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
          },
        );
        if (!res.ok) return;
        const blob = await res.blob();
        if (revoked) return;
        objectUrl = URL.createObjectURL(blob);
        setMediaBlobUrl(objectUrl);
      } catch {}
    };
    loadMedia();

    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activeRecording?.id, token]);

  useEffect(() => {
    if (mediaRef.current) {
      mediaRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, mediaBlobUrl]);

  const latestSummary = summaries[0] || null;

  const canModerate = useMemo(() => {
    if (!detailMeeting || !user) return false;
    const role = String(user.role || "").toUpperCase();
    if (
      ["ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE", "DIRECTOR", "BOD", "FC"].includes(role)
    ) {
      return true;
    }
    if (detailMeeting.host_username === user.username) return true;
    return detailMeeting.participants.some(
      (p) => p.username === user.username && (p.role === "HOST" || p.role === "CO_HOST"),
    );
  }, [detailMeeting, user]);

  const canRemoveMinutes = useMemo(() => {
    if (!detailMeeting || !user) return false;
    const role = String(user.role || "").toUpperCase();
    const isAdmin = [
      "ADMIN",
      "SUPERADMIN",
      "SUPER_ADMIN",
      "GOD_MODE",
      "DIRECTOR",
      "BOD",
      "FC",
    ].includes(role);
    const isHost =
      String(detailMeeting.host_username || "").trim().toLowerCase() ===
      user.username.trim().toLowerCase();
    return isHost || isAdmin;
  }, [detailMeeting, user]);

  const hasRemovableMinutes =
    recordings.length > 0 ||
    transcriptSegments.length > 0 ||
    summaries.length > 0 ||
    Boolean(rawTranscriptDraft.trim());

  const handleSeekTo = (sec: number) => {
    if (mediaRef.current) {
      mediaRef.current.currentTime = Math.max(0, sec);
      mediaRef.current.play().catch(() => {});
    }
  };

  const handleUploadRecording = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !detailMeeting) return;

    setUploadingMedia(true);
    try {
      const fd = new FormData();
      fd.append("recording", file);
      fd.append("durationSeconds", "0");
      const res = await apiFetch(
        `/api/team/meetings/${encodeURIComponent(detailMeeting.id)}/recordings`,
        {
          method: "POST",
          body: fd,
        },
      );
      const data = res.data;
      if (res.ok && data?.success && data.recording) {
        showToast("Recording uploaded.", "success");
        await loadMeetingDetail(detailMeeting.id);
        setSelectedRecordingId(data.recording.id);
      } else {
        showToast(res.error || data?.error || "Upload failed.", "error");
      }
    } catch {
      showToast("Recording upload error.", "error");
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleRunTranscribe = async () => {
    if (!activeRecording || !detailMeeting) return;
    setProcessingRec(true);
    try {
      const authToken = token || localStorage.getItem("erp_token") || "";
      const rawRes = await fetch(
        `/api/team/recordings/${encodeURIComponent(activeRecording.id)}/process`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({
            templateType: selectedTemplate,
            language: speechLang,
          }),
        },
      );
      const data = await rawRes.json().catch(() => ({}));
      if (rawRes.ok && data?.success) {
        showToast("Transcription and minutes ready.", "success");
        await loadMeetingDetail(detailMeeting.id);
        setActiveSubTab("SUMMARY");
      } else {
        showToast(data?.error || "Processing failed.", "error");
      }
    } catch {
      showToast("Transcription failed.", "error");
    } finally {
      setProcessingRec(false);
    }
  };

  const handleRegenerateSummary = async () => {
    if (!detailMeeting) return;
    setGeneratingSummary(true);
    try {
      const res = await apiFetch(
        `/api/team/meetings/${encodeURIComponent(detailMeeting.id)}/summarize`,
        {
          method: "POST",
          body: {
            templateType: selectedTemplate,
            rawNotes: rawTranscriptDraft.trim() || undefined,
          },
        },
      );
      const data = res.data;
      if (res.ok && data?.success) {
        showToast("Minutes updated.", "success");
        await loadMeetingDetail(detailMeeting.id);
      } else {
        showToast(res.error || data?.error || "Summary generation failed.", "error");
      }
    } catch {
      showToast("Failed to generate minutes.", "error");
    } finally {
      setGeneratingSummary(false);
    }
  };

  const handleSaveTranscript = async (normalizeKbbi = false) => {
    if (!detailMeeting) return;
    setSavingTranscript(true);
    try {
      const res = await apiFetch(
        `/api/team/meetings/${encodeURIComponent(detailMeeting.id)}/transcript`,
        {
          method: "PUT",
          body: { rawText: rawTranscriptDraft, normalizeKbbi },
        },
      );
      const data = res.data;
      if (res.ok && data?.success) {
        showToast(normalizeKbbi ? "Transcript refined with KBBI-V & saved." : "Transcript saved.", "success");
        setEditingTranscript(false);
        await loadMeetingDetail(detailMeeting.id);
      } else {
        showToast(res.error || data?.error || "Failed to save transcript.", "error");
      }
    } catch {
      showToast("Error saving transcript.", "error");
    } finally {
      setSavingTranscript(false);
    }
  };

  const handleDownloadMarkdown = async () => {
    if (!detailMeeting) return;
    try {
      const authToken = token || localStorage.getItem("erp_token") || "";
      const res = await fetch(
        `/api/team/meetings/${encodeURIComponent(detailMeeting.id)}/minutes.md`,
        {
          credentials: "same-origin",
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        },
      );
      if (!res.ok) {
        showToast("Export failed.", "error");
        return;
      }
      const text = await res.text();
      const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${detailMeeting.room_code || detailMeeting.id}-minutes.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      showToast("Export failed.", "error");
    }
  };

  const handleConfirmRemoveMinutes = async () => {
    if (!detailMeeting || removingMinutes) return;
    setRemovingMinutes(true);
    try {
      const res = await apiFetch(
        `/api/team/meetings/${encodeURIComponent(detailMeeting.id)}/minutes`,
        { method: "DELETE" },
      );
      const data = res.data;
      if (res.ok && data?.success) {
        setMediaBlobUrl(null);
        setRecordings([]);
        setSelectedRecordingId(null);
        setTranscriptSegments([]);
        setRawTranscriptDraft("");
        setSummaries([]);
        setDraftRows([]);
        setEditingTranscript(false);
        setConfirmRemoveOpen(false);
        showToast("Meeting minutes and recordings cleared.", "success");
        await Promise.all([loadMeetingDetail(detailMeeting.id), fetchArchive(searchQuery)]);
      } else {
        showToast(res.error || data?.error || "Failed to remove meeting minutes.", "error");
      }
    } catch {
      showToast("Error removing meeting minutes.", "error");
    } finally {
      setRemovingMinutes(false);
    }
  };

  const handleAddCustomDraftRow = () => {
    const defaultEntity = detailMeeting?.entity_links?.[0];
    setDraftRows((prev) => [
      ...prev,
      {
        draftId: `DRF-MANUAL-${Date.now()}`,
        title: "",
        description: "",
        assigneeUsername: detailMeeting?.host_username || user?.username || "",
        department: detailMeeting?.department || String(user?.role || "GENERAL").toUpperCase(),
        priority: "MEDIUM",
        dueDate: defaultDueInput(3),
        linkedEntityType: defaultEntity?.entity_type,
        linkedEntityId: defaultEntity?.entity_id,
        linkedEntityLabel: defaultEntity?.entity_label,
        selected: true,
      },
    ]);
  };

  const handleUpdateDraftRow = (idx: number, patch: Partial<EditableDraftRow>) => {
    setDraftRows((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const handleRemoveDraftRow = (idx: number) => {
    setDraftRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const handlePublishSelectedTasks = async () => {
    if (!detailMeeting) return;
    const chosen = draftRows.filter(
      (r) => r.selected && r.title.trim().length >= 2 && r.assigneeUsername,
    );
    if (chosen.length === 0) {
      showToast("Select at least one task with title and assignee.", "error");
      return;
    }

    setPublishingTasks(true);
    try {
      const res = await apiFetch(
        `/api/team/meetings/${encodeURIComponent(detailMeeting.id)}/publish-tasks`,
        {
          method: "POST",
          body: {
            summaryId: latestSummary?.id,
            postSummaryToThread: postToThread,
            tasks: chosen.map((c) => ({
              title: c.title.trim(),
              description: c.description || "",
              assigneeUsername: c.assigneeUsername,
              department: c.department || "GENERAL",
              priority: c.priority,
              dueDate: new Date(c.dueDate).toISOString(),
              linkedEntityType: c.linkedEntityType || undefined,
              linkedEntityId: c.linkedEntityId || undefined,
              linkedEntityLabel: c.linkedEntityLabel || undefined,
              sourceTimestampSec: c.sourceTimestampSec,
            })),
          },
        },
      );
      const data = res.data;
      if (res.ok && data?.success) {
        showToast(`Published ${data.createdCount} task(s).`, "success");
        await loadMeetingDetail(detailMeeting.id);
        onTasksPublished();
      } else {
        showToast(res.error || data?.error || "Failed to publish tasks.", "error");
      }
    } catch {
      showToast("Error publishing tasks.", "error");
    } finally {
      setPublishingTasks(false);
    }
  };

  const isVideoRecording = activeRecording?.mime_type?.startsWith("video/");

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[620px]">
      {/* Left Column: Archive List */}
      <div className="lg:col-span-4 bg-white border border-stone-200/80 rounded-xl shadow-2xs flex flex-col overflow-hidden">
        <div className="p-3.5 border-b border-stone-100 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-stone-900">Minutes Archive</h3>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={() => fetchArchive(searchQuery)}
              title="Refresh"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", loadingArchive && "animate-spin")} />
            </Button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              fetchArchive(searchQuery);
            }}
            className="flex items-center gap-1.5"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search meetings..."
                className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-stone-200 rounded-xl focus:outline-none focus:border-stone-400"
              />
            </div>
            <Button type="submit" variant="secondary" size="sm">
              Search
            </Button>
          </form>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-stone-100">
          {loadingArchive ? (
            <div className="p-6 text-center text-xs text-stone-400">Loading...</div>
          ) : archive.length === 0 ? (
            <div className="p-10 text-center space-y-1.5">
              <FileAudio className="w-6 h-6 text-stone-300 mx-auto" />
              <p className="text-xs font-medium text-stone-500">No recorded meetings yet.</p>
            </div>
          ) : (
            archive.map((item) => {
              const active = item.id === selectedMeetingId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedMeetingId(item.id)}
                  className={cn(
                    "w-full text-left px-3.5 py-3 transition-colors cursor-pointer",
                    active ? "bg-stone-100/90" : "hover:bg-stone-50/70",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-stone-900 truncate">
                      {item.title}
                    </span>
                    <span className="font-mono text-[10.5px] text-stone-400 shrink-0">
                      {item.room_code}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 mt-1 text-[11px] text-stone-500">
                    <span className="font-mono tabular-nums">
                      {formatShortDateTime(item.start_time)}
                    </span>
                    <span className="text-stone-300" aria-hidden="true">
                      ·
                    </span>
                    <span>{item.department}</span>
                    {item.task_counts && item.task_counts.total > 0 && (
                      <>
                        <span className="text-stone-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-emerald-700">
                          {item.task_counts.completed}/{item.task_counts.total} tasks
                        </span>
                      </>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Column: Detail Workspace */}
      <div className="lg:col-span-8 bg-white border border-stone-200/80 rounded-xl shadow-2xs flex flex-col overflow-hidden">
        {!detailMeeting ? (
          <div className="flex-1 flex flex-col items-center justify-center p-10 text-center">
            <p className="text-xs font-medium text-stone-400">Select a meeting from the archive.</p>
          </div>
        ) : (
          <>
            {/* Meeting Header */}
            <div className="p-4 border-b border-stone-100 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-stone-900 truncate">
                    {detailMeeting.title}
                  </h2>
                  <div className="text-[11px] text-stone-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono">{detailMeeting.room_code}</span>
                    <span className="text-stone-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatShortDateTime(detailMeeting.start_time)}
                    </span>
                    <span className="text-stone-300" aria-hidden="true">
                      ·
                    </span>
                    <span>@{detailMeeting.host_username}</span>
                    <span className="text-stone-300" aria-hidden="true">
                      ·
                    </span>
                    <span>{detailMeeting.participants.length} participants</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,video/*,.webm,.mp4,.mp3,.wav,.m4a,.ogg"
                    onChange={handleUploadRecording}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    isLoading={uploadingMedia}
                    onClick={() => fileInputRef.current?.click()}
                    leftIcon={<Upload className="w-3 h-3" />}
                  >
                    Upload Media
                  </Button>

                  {activeRecording && (
                    <>
                      <select
                        value={speechLang}
                        onChange={(e) => setSpeechLang(e.target.value as "id" | "en")}
                        className="h-7 px-2 text-[11px] bg-white border border-stone-200 rounded-lg font-medium text-stone-700"
                        title="Meeting spoken language"
                      >
                        <option value="id">ID</option>
                        <option value="en">EN</option>
                      </select>
                      <Button
                        type="button"
                        variant="primary"
                        size="xs"
                        isLoading={processingRec}
                        onClick={handleRunTranscribe}
                        leftIcon={<Sparkles className="w-3 h-3" />}
                      >
                        Transcribe
                      </Button>
                    </>
                  )}

                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      const latestSum = summaries[0];
                      const cleanExcerpt = latestSum?.summary_markdown
                        ? latestSum.summary_markdown
                            .replace(/[#*_`>-]/g, " ")
                            .replace(/\s+/g, " ")
                            .trim()
                            .slice(0, 220)
                        : detailMeeting.description || "";
                      openShareModal({
                        type: "MINUTES",
                        id: detailMeeting.id,
                        meetingId: detailMeeting.id,
                        title: detailMeeting.title,
                        hostName: detailMeeting.host_username,
                        department: detailMeeting.department,
                        decisionCount: latestSum?.decisions?.length ?? 0,
                        taskCount:
                          publishedTasks.length || latestSum?.draft_tasks?.length || 0,
                        summaryExcerpt: cleanExcerpt,
                      });
                    }}
                    leftIcon={<Share2 className="w-3 h-3" />}
                  >
                    Share Minutes
                  </Button>

                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={handleDownloadMarkdown}
                    leftIcon={<Download className="w-3 h-3" />}
                  >
                    Export .md
                  </Button>

                  {canRemoveMinutes && hasRemovableMinutes && (
                    <Button
                      type="button"
                      variant="danger_soft"
                      size="xs"
                      onClick={() => setConfirmRemoveOpen(true)}
                      leftIcon={<Trash2 className="w-3 h-3" />}
                      title="Clear recordings, transcript, and minutes summary"
                    >
                      Remove
                    </Button>
                  )}
                </div>
              </div>

              {/* Media Player */}
              {activeRecording && (
                <div className="meeting-video-stage rounded-xl p-3 text-white space-y-2 border border-stone-800">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 min-w-0 text-stone-200">
                      {recordings.length > 1 ? (
                        <select
                          value={activeRecording.id}
                          onChange={(e) => setSelectedRecordingId(e.target.value)}
                          className="bg-stone-900 border border-stone-700 rounded-lg px-2 py-0.5 text-xs text-white"
                        >
                          {recordings.map((r, i) => (
                            <option key={r.id} value={r.id}>
                              Take #{i + 1} · {formatFileSize(r.file_size_bytes)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="font-mono truncate">
                          {activeRecording.original_name || activeRecording.file_name} ·{" "}
                          {formatFileSize(activeRecording.file_size_bytes)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {[1, 1.25, 1.5, 2].map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => setPlaybackRate(rate)}
                          className={cn(
                            "px-1.5 py-0.5 rounded text-[10.5px] font-mono tabular-nums cursor-pointer",
                            playbackRate === rate
                              ? "bg-white text-stone-900 font-bold"
                              : "bg-stone-800 text-stone-300 hover:bg-stone-700",
                          )}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>
                  </div>

                  {mediaBlobUrl ? (
                    isVideoRecording ? (
                      <video
                        ref={(el) => {
                          mediaRef.current = el;
                        }}
                        src={mediaBlobUrl}
                        controls
                        className="w-full max-h-56 rounded-lg bg-black"
                      />
                    ) : (
                      <audio
                        ref={(el) => {
                          mediaRef.current = el;
                        }}
                        src={mediaBlobUrl}
                        controls
                        className="w-full"
                      />
                    )
                  ) : (
                    <div className="py-3 text-center text-xs text-stone-400">Loading media...</div>
                  )}
                </div>
              )}

              {/* Sub-Navigation */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <SegmentedTabs
                  size="sm"
                  activeId={activeSubTab}
                  onChange={(val) => setActiveSubTab(val)}
                  items={[
                    { id: "SUMMARY", label: "Summary" },
                    {
                      id: "TRANSCRIPT",
                      label: "Transcript",
                      count: transcriptSegments.length || undefined,
                    },
                    {
                      id: "PUBLISH",
                      label: "Action Tasks",
                      count: draftRows.length || undefined,
                    },
                  ]}
                />

                {publishedTasks.length > 0 && (
                  <button
                    type="button"
                    onClick={onJumpToTasks}
                    className="text-[11px] font-semibold text-stone-600 hover:text-stone-900 hover:underline whitespace-nowrap cursor-pointer"
                  >
                    {publishedTasks.length} published →
                  </button>
                )}
              </div>
            </div>

            {/* Sub-Tab Body */}
            <div className="flex-1 overflow-y-auto p-4">
              {loadingDetail ? (
                <div className="py-12 text-center text-xs text-stone-400">Loading...</div>
              ) : activeSubTab === "SUMMARY" ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <select
                      value={selectedTemplate}
                      onChange={(e) => setSelectedTemplate(e.target.value as MeetilyTemplateType)}
                      className="h-8 px-2.5 text-xs bg-white border border-stone-200 rounded-xl font-medium text-stone-800"
                    >
                      {TEMPLATE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          Template: {opt.label}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="primary"
                      size="xs"
                      isLoading={generatingSummary}
                      onClick={handleRegenerateSummary}
                      leftIcon={<RefreshCw className="w-3 h-3" />}
                    >
                      {latestSummary ? "Regenerate" : "Generate Summary"}
                    </Button>
                  </div>

                  {!latestSummary ? (
                    <div className="border border-dashed border-stone-200 rounded-xl py-10 text-center">
                      <p className="text-xs text-stone-500">No summary generated yet.</p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {(latestSummary.decisions.length > 0 || latestSummary.risks.length > 0) && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="p-3.5 rounded-xl border border-stone-200/80 bg-stone-50/60">
                            <div className="text-xs font-semibold text-stone-900 mb-2">
                              Decisions ({latestSummary.decisions.length})
                            </div>
                            {latestSummary.decisions.length === 0 ? (
                              <p className="text-xs text-stone-400">None.</p>
                            ) : (
                              <ul className="space-y-1 text-xs text-stone-700 list-disc pl-4">
                                {latestSummary.decisions.map((d, i) => (
                                  <li key={i}>{d}</li>
                                ))}
                              </ul>
                            )}
                          </div>

                          <div className="p-3.5 rounded-xl border border-stone-200/80 bg-stone-50/60">
                            <div className="text-xs font-semibold text-stone-900 mb-2">
                              Risks ({latestSummary.risks.length})
                            </div>
                            {latestSummary.risks.length === 0 ? (
                              <p className="text-xs text-stone-400">None.</p>
                            ) : (
                              <ul className="space-y-1 text-xs text-stone-700 list-disc pl-4">
                                {latestSummary.risks.map((r, i) => (
                                  <li key={i}>{r}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="p-4 rounded-xl border border-stone-200/80 bg-white prose prose-sm prose-stone max-w-none">
                        <ReactMarkdown>{latestSummary.summary_markdown}</ReactMarkdown>
                      </div>

                      <div className="text-[11px] text-stone-400 font-mono tabular-nums">
                        Updated {formatShortDateTime(latestSummary.created_at)}
                        {latestSummary.is_published ? " · Tasks published" : ""}
                      </div>
                    </div>
                  )}
                </div>
              ) : activeSubTab === "TRANSCRIPT" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-stone-500">
                      <span className="tabular-nums">{transcriptSegments.length} segments</span>
                      {!editingTranscript &&
                        transcriptSegments.some((s) => s.rawText && s.rawText !== s.text) && (
                          <>
                            <span className="text-stone-300" aria-hidden="true">
                              ·
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowRawTranscript((v) => !v)}
                              className="text-stone-600 hover:text-stone-900 underline cursor-pointer"
                            >
                              {showRawTranscript ? "Show KBBI refined" : "Show original"}
                            </button>
                          </>
                        )}
                    </div>
                    {!editingTranscript ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={() => setEditingTranscript(true)}
                        leftIcon={<Edit3 className="w-3 h-3" />}
                      >
                        Edit Notes
                      </Button>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          onClick={() => setEditingTranscript(false)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          isLoading={savingTranscript}
                          onClick={() => handleSaveTranscript(true)}
                          leftIcon={<Sparkles className="w-3 h-3" />}
                        >
                          Refine KBBI
                        </Button>
                        <Button
                          type="button"
                          variant="primary"
                          size="xs"
                          isLoading={savingTranscript}
                          onClick={() => handleSaveTranscript(false)}
                          leftIcon={<Save className="w-3 h-3" />}
                        >
                          Save
                        </Button>
                      </div>
                    )}
                  </div>

                  {editingTranscript ? (
                    <textarea
                      value={rawTranscriptDraft}
                      onChange={(e) => setRawTranscriptDraft(e.target.value)}
                      rows={14}
                      placeholder="Enter or paste meeting notes..."
                      className="w-full p-3 text-xs font-mono border border-stone-200 rounded-xl focus:outline-none focus:border-stone-400"
                    />
                  ) : transcriptSegments.length === 0 ? (
                    <div className="border border-dashed border-stone-200 rounded-xl py-10 text-center">
                      <p className="text-xs text-stone-500">No transcript available.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-stone-100 border border-stone-200/80 rounded-xl overflow-hidden">
                      {transcriptSegments.map((seg) => {
                        const speakerDir = directory.find((u) => u.username === seg.speakerUsername);
                        return (
                        <div
                          key={seg.id}
                          className="p-3 hover:bg-stone-50/70 flex items-start gap-3 transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => handleSeekTo(seg.startSec)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-stone-100 hover:bg-stone-900 hover:text-white text-stone-700 font-mono tabular-nums text-[10.5px] font-semibold shrink-0 cursor-pointer"
                            title="Seek"
                          >
                            <Play className="w-2.5 h-2.5" />
                            {formatClockDuration(seg.startSec)}
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-[11px]">
                              <UserAvatar
                                src={speakerDir?.avatar_url}
                                name={seg.speakerName}
                                username={seg.speakerUsername}
                                size="xs"
                                rounded="full"
                              />
                              <span className="font-semibold text-stone-900">
                                {seg.speakerName}
                              </span>
                              <span className="text-stone-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-stone-400">{seg.department}</span>
                            </div>
                            <p className="text-xs text-stone-700 mt-0.5 leading-relaxed">
                              {showRawTranscript && seg.rawText ? seg.rawText : seg.text}
                            </p>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-stone-700">
                      Draft Action Tasks ({draftRows.length})
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={handleAddCustomDraftRow}
                      leftIcon={<Plus className="w-3 h-3" />}
                    >
                      Add Task
                    </Button>
                  </div>

                  {draftRows.length === 0 ? (
                    <div className="border border-dashed border-stone-200 rounded-xl py-10 text-center">
                      <p className="text-xs text-stone-500">No draft tasks queued.</p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {draftRows.map((row, idx) => (
                        <div
                          key={row.draftId || idx}
                          className={cn(
                            "p-3 rounded-xl border transition-colors",
                            row.selected
                              ? "border-stone-200 bg-white"
                              : "border-stone-200/70 bg-stone-50/50 opacity-60",
                          )}
                        >
                          <div className="flex items-start gap-2.5">
                            <button
                              type="button"
                              onClick={() => handleUpdateDraftRow(idx, { selected: !row.selected })}
                              className="mt-1 text-stone-700 cursor-pointer shrink-0"
                            >
                              {row.selected ? (
                                <CheckSquare className="w-4 h-4 text-stone-900" />
                              ) : (
                                <Square className="w-4 h-4 text-stone-400" />
                              )}
                            </button>

                            <div className="flex-1 grid grid-cols-1 md:grid-cols-12 gap-2">
                              <input
                                type="text"
                                value={row.title}
                                onChange={(e) =>
                                  handleUpdateDraftRow(idx, { title: e.target.value })
                                }
                                placeholder="Task title..."
                                className="md:col-span-6 h-8 px-2.5 text-xs font-medium border border-stone-200 rounded-lg focus:outline-none focus:border-stone-400"
                              />
                              <select
                                value={row.assigneeUsername}
                                onChange={(e) => {
                                  const uname = e.target.value;
                                  const found = directory.find((u) => u.username === uname);
                                  handleUpdateDraftRow(idx, {
                                    assigneeUsername: uname,
                                    department: found?.role
                                      ? String(found.role).toUpperCase()
                                      : row.department,
                                  });
                                }}
                                className="md:col-span-3 h-8 px-2 text-xs border border-stone-200 rounded-lg bg-white"
                              >
                                <option value="">Assignee</option>
                                {directory.map((u) => (
                                  <option key={u.username} value={u.username}>
                                    {u.name || u.username}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={row.priority}
                                onChange={(e) =>
                                  handleUpdateDraftRow(idx, {
                                    priority: e.target.value as DraftActionTask["priority"],
                                  })
                                }
                                className="md:col-span-3 h-8 px-2 text-xs border border-stone-200 rounded-lg bg-white font-medium"
                              >
                                <option value="CRITICAL">Critical</option>
                                <option value="HIGH">High</option>
                                <option value="MEDIUM">Medium</option>
                                <option value="LOW">Low</option>
                              </select>

                              <input
                                type="datetime-local"
                                value={row.dueDate}
                                onChange={(e) =>
                                  handleUpdateDraftRow(idx, { dueDate: e.target.value })
                                }
                                className="md:col-span-4 h-8 px-2 text-xs font-mono border border-stone-200 rounded-lg"
                              />

                              <select
                                value={row.department}
                                onChange={(e) =>
                                  handleUpdateDraftRow(idx, { department: e.target.value })
                                }
                                className="md:col-span-3 h-8 px-2 text-xs border border-stone-200 rounded-lg bg-white"
                              >
                                {DEPARTMENTS.map((dept) => (
                                  <option key={dept} value={dept}>
                                    {dept}
                                  </option>
                                ))}
                              </select>

                              <input
                                type="text"
                                value={row.description}
                                onChange={(e) =>
                                  handleUpdateDraftRow(idx, { description: e.target.value })
                                }
                                placeholder="Notes..."
                                className="md:col-span-5 h-8 px-2.5 text-xs border border-stone-200 rounded-lg focus:outline-none focus:border-stone-400"
                              />
                            </div>

                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => handleRemoveDraftRow(idx)}
                              title="Remove"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-stone-400 hover:text-rose-600" />
                            </Button>
                          </div>
                        </div>
                      ))}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-stone-100">
                        <label className="inline-flex items-center gap-2 text-xs text-stone-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={postToThread}
                            onChange={(e) => setPostToThread(e.target.checked)}
                            className="rounded border-stone-300"
                          />
                          Post summary to linked channel
                        </label>

                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={!canModerate}
                          isLoading={publishingTasks}
                          onClick={handlePublishSelectedTasks}
                          leftIcon={<Send className="w-3.5 h-3.5" />}
                        >
                          Publish ({draftRows.filter((r) => r.selected).length})
                        </Button>
                      </div>
                    </div>
                  )}

                  {publishedTasks.length > 0 && (
                    <div className="pt-4 border-t border-stone-100 space-y-2">
                      <div className="text-xs font-semibold text-stone-600">
                        Published ({publishedTasks.length})
                      </div>
                      <div className="divide-y divide-stone-100 border border-stone-200/80 rounded-xl overflow-hidden">
                        {publishedTasks.map((pt) => (
                          <div
                            key={pt.id}
                            className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-stone-900 truncate">{pt.title}</div>
                              <div className="text-[11px] text-stone-500">
                                @{pt.assignee_username} · {pt.department} ·{" "}
                                <span className="font-mono tabular-nums">
                                  {formatShortDateTime(pt.due_date)}
                                </span>
                              </div>
                            </div>
                            <span className="font-mono tabular-nums text-[11px] text-stone-500 shrink-0">
                              {pt.status} · {pt.progress}%
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <Modal
        isOpen={confirmRemoveOpen}
        onClose={() => !removingMinutes && setConfirmRemoveOpen(false)}
        title="Remove Meeting Minutes"
        description={detailMeeting?.title}
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={removingMinutes}
              onClick={() => setConfirmRemoveOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              isLoading={removingMinutes}
              onClick={handleConfirmRemoveMinutes}
              leftIcon={<Trash2 className="w-3.5 h-3.5" />}
            >
              Remove Minutes
            </Button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-stone-600">
          This will permanently clear the stored recordings, transcript segments, and generated
          minutes summaries for this meeting. Any published ERP action tasks will remain intact in
          the task tracker.
        </p>
      </Modal>
    </div>
  );
};

function defaultDueInput(daysFromNow: number): string {
  const d = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000);
  d.setHours(17, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
