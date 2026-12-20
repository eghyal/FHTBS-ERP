import React, { useState, useEffect, useMemo, useCallback } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Check,
  CheckSquare,
  FileText,
  Trash2,
  CalendarDays,
  Loader2,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useToast } from "@/shared/contexts/ToastContext";
import { cn } from "@/utils/format";

export interface CalendarNoteItem {
  id: string;
  noteDate: string;
  entryTime: string | null;
  content: string;
  isCheckable: boolean;
  isCompleted: boolean;
  createdAt: string;
  updatedAt: string;
}

interface OverviewCalendarNotesProps {
  stage: "COMPACT" | "EXPANDED";
}

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toMonthYm(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function parseYmdLocal(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function sortDayNotes(list: CalendarNoteItem[]): CalendarNoteItem[] {
  return [...list].sort((a, b) => {
    const aHas = Boolean(a.entryTime);
    const bHas = Boolean(b.entryTime);
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (a.entryTime && b.entryTime && a.entryTime !== b.entryTime) {
      return a.entryTime.localeCompare(b.entryTime);
    }
    return a.createdAt.localeCompare(b.createdAt);
  });
}

const WEEKDAY_LABELS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

const TOPHUB_MORPH_SPRING = {
  type: "spring" as const,
  stiffness: 290,
  damping: 30,
  mass: 0.9,
};

export const OverviewCalendarNotes: React.FC<OverviewCalendarNotesProps> = ({
  stage,
}) => {
  const { showToast } = useToast();
  const prefersReducedMotion = useReducedMotion();
  const expanded = stage === "EXPANDED";
  const todayYmd = useMemo(() => toYmd(new Date()), []);
  const todayMonthYm = useMemo(() => todayYmd.slice(0, 7), [todayYmd]);

  const [visibleMonth, setVisibleMonth] = useState<string>(todayMonthYm);
  const [selectedDate, setSelectedDate] = useState<string>(todayYmd);
  const [notesByDate, setNotesByDate] = useState<
    Record<string, CalendarNoteItem[]>
  >({});
  const [loadedMonths, setLoadedMonths] = useState<Record<string, boolean>>({});
  const [loadingMonth, setLoadingMonth] = useState(false);

  // Quick-add composer state
  const [draftContent, setDraftContent] = useState("");
  const [draftTime, setDraftTime] = useState("");
  const [draftCheckable, setDraftCheckable] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");

  const fetchMonthNotes = useCallback(
    async (monthYm: string) => {
      setLoadingMonth(true);
      try {
        const res = await apiFetch(
          `/api/calendar/notes?month=${encodeURIComponent(monthYm)}`,
        );
        if (res.ok && res.data?.success && Array.isArray(res.data.notes)) {
          const grouped: Record<string, CalendarNoteItem[]> = {};
          for (const note of res.data.notes as CalendarNoteItem[]) {
            if (!grouped[note.noteDate]) grouped[note.noteDate] = [];
            grouped[note.noteDate].push(note);
          }

          setNotesByDate((prev) => {
            const next: Record<string, CalendarNoteItem[]> = {};
            for (const [k, v] of Object.entries(prev)) {
              if (!k.startsWith(`${monthYm}-`)) {
                next[k] = v;
              }
            }
            for (const [k, v] of Object.entries(grouped)) {
              next[k] = sortDayNotes(v);
            }
            return next;
          });
          setLoadedMonths((prev) => ({ ...prev, [monthYm]: true }));
        } else if (!res.ok) {
          showToast(
            res.error || res.data?.error || "Failed to load calendar notes",
            "error",
          );
        }
      } catch {
        showToast("Unable to reach calendar notes service", "error");
      } finally {
        setLoadingMonth(false);
      }
    },
    [showToast],
  );

  // Always ensure Today's month is loaded, plus active visibleMonth
  useEffect(() => {
    if (!loadedMonths[todayMonthYm]) {
      fetchMonthNotes(todayMonthYm);
    }
  }, [todayMonthYm, loadedMonths, fetchMonthNotes]);

  useEffect(() => {
    if (!loadedMonths[visibleMonth]) {
      fetchMonthNotes(visibleMonth);
    }
  }, [visibleMonth, loadedMonths, fetchMonthNotes]);

  const todayNotes = useMemo(
    () => notesByDate[todayYmd] || [],
    [notesByDate, todayYmd],
  );
  const selectedDayNotes = useMemo(
    () => notesByDate[selectedDate] || [],
    [notesByDate, selectedDate],
  );

  const todayStats = useMemo(() => {
    const checkable = todayNotes.filter((n) => n.isCheckable);
    const doneCount = checkable.filter((n) => n.isCompleted).length;
    const openCount = checkable.length - doneCount;
    const plainCount = todayNotes.length - checkable.length;
    const pct =
      checkable.length > 0
        ? Math.round((doneCount / checkable.length) * 100)
        : todayNotes.length > 0
          ? 100
          : 0;
    return {
      total: todayNotes.length,
      openCount,
      doneCount,
      plainCount,
      pct,
    };
  }, [todayNotes]);

  const compactPreviewNote = useMemo(() => {
    if (todayNotes.length === 0) return null;
    const firstPending = todayNotes.find(
      (n) => n.isCheckable && !n.isCompleted,
    );
    return firstPending || todayNotes[0];
  }, [todayNotes]);

  const monthStats = useMemo(() => {
    let total = 0;
    let open = 0;
    for (const [dateKey, list] of Object.entries(notesByDate)) {
      if (!dateKey.startsWith(`${visibleMonth}-`)) continue;
      total += list.length;
      open += list.filter((n) => n.isCheckable && !n.isCompleted).length;
    }
    return { total, open };
  }, [notesByDate, visibleMonth]);

  const selectedDayStats = useMemo(() => {
    const checkable = selectedDayNotes.filter((n) => n.isCheckable);
    const done = checkable.filter((n) => n.isCompleted).length;
    const open = checkable.length - done;
    return { total: selectedDayNotes.length, open, done };
  }, [selectedDayNotes]);

  const calendarCells = useMemo(() => {
    const [yStr, mStr] = visibleMonth.split("-");
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const firstOfMonth = new Date(year, monthIdx, 1);
    const jsDay = firstOfMonth.getDay(); // 0=Sun..6=Sat
    const mondayOffset = (jsDay + 6) % 7; // 0=Mon..6=Sun
    const startDate = new Date(year, monthIdx, 1 - mondayOffset);

    const cells: Array<{
      ymd: string;
      dayNum: number;
      inMonth: boolean;
    }> = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(
        startDate.getFullYear(),
        startDate.getMonth(),
        startDate.getDate() + i,
      );
      cells.push({
        ymd: toYmd(d),
        dayNum: d.getDate(),
        inMonth: d.getMonth() === monthIdx,
      });
    }
    // Trim trailing row if all 7 days belong to next month (keep compact 5-row grid when possible)
    if (cells.slice(35).every((c) => !c.inMonth)) {
      return cells.slice(0, 35);
    }
    return cells;
  }, [visibleMonth]);

  const visibleMonthLabel = useMemo(() => {
    const [yStr, mStr] = visibleMonth.split("-");
    const d = new Date(Number(yStr), Number(mStr) - 1, 1);
    return d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }, [visibleMonth]);

  const todayFormatted = useMemo(() => {
    const d = parseYmdLocal(todayYmd);
    return {
      monthShort: d.toLocaleDateString("en-US", { month: "short" }),
      dayNum: String(d.getDate()),
      fullShort: d.toLocaleDateString("en-US", {
        weekday: "short",
        day: "numeric",
        month: "short",
      }),
    };
  }, [todayYmd]);

  const headerDateFormatted = useMemo(() => {
    const targetYmd = expanded ? selectedDate : todayYmd;
    const d = parseYmdLocal(targetYmd);
    return {
      monthShort: d.toLocaleDateString("en-US", { month: "short" }),
      dayNum: String(d.getDate()),
      isToday: targetYmd === todayYmd,
    };
  }, [expanded, selectedDate, todayYmd]);

  const selectedDateLabel = useMemo(() => {
    const d = parseYmdLocal(selectedDate);
    const short = d.toLocaleDateString("en-US", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    return selectedDate === todayYmd ? `Today · ${short}` : short;
  }, [selectedDate, todayYmd]);

  const shiftMonth = (delta: number) => {
    const [yStr, mStr] = visibleMonth.split("-");
    const next = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
    setVisibleMonth(toMonthYm(next));
  };

  const jumpToToday = () => {
    setVisibleMonth(todayMonthYm);
    setSelectedDate(todayYmd);
  };

  const handleSelectCell = (cell: { ymd: string; inMonth: boolean }) => {
    setSelectedDate(cell.ymd);
    if (!cell.inMonth) {
      setVisibleMonth(cell.ymd.slice(0, 7));
    }
    setEditingId(null);
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = draftContent.trim();
    if (!content || submitting) return;

    setSubmitting(true);
    try {
      const res = await apiFetch("/api/calendar/notes", {
        method: "POST",
        body: JSON.stringify({
          noteDate: selectedDate,
          entryTime: draftTime.trim() || null,
          content,
          isCheckable: draftCheckable,
        }),
      });
      if (res.ok && res.data?.success && res.data.note) {
        const created = res.data.note as CalendarNoteItem;
        setNotesByDate((prev) => ({
          ...prev,
          [created.noteDate]: sortDayNotes([
            ...(prev[created.noteDate] || []),
            created,
          ]),
        }));
        setDraftContent("");
        setDraftTime("");
      } else {
        showToast(
          res.error || res.data?.error || "Failed to add calendar note",
          "error",
        );
      }
    } catch {
      showToast("Network error saving calendar note", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleCompleted = async (note: CalendarNoteItem) => {
    if (!note.isCheckable) return;
    const nextVal = !note.isCompleted;

    // Optimistic update
    setNotesByDate((prev) => ({
      ...prev,
      [note.noteDate]: (prev[note.noteDate] || []).map((item) =>
        item.id === note.id ? { ...item, isCompleted: nextVal } : item,
      ),
    }));

    try {
      const res = await apiFetch(`/api/calendar/notes/${encodeURIComponent(note.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ isCompleted: nextVal }),
      });
      if (!res.ok || !res.data?.success) {
        throw new Error(res.error || res.data?.error || "Update failed");
      }
    } catch {
      // Rollback
      setNotesByDate((prev) => ({
        ...prev,
        [note.noteDate]: (prev[note.noteDate] || []).map((item) =>
          item.id === note.id ? { ...item, isCompleted: !nextVal } : item,
        ),
      }));
      showToast("Failed to update item status", "error");
    }
  };

  const handleSaveInlineEdit = async (note: CalendarNoteItem) => {
    const trimmed = editingText.trim();
    setEditingId(null);
    if (!trimmed || trimmed === note.content) return;

    const prevContent = note.content;
    setNotesByDate((prev) => ({
      ...prev,
      [note.noteDate]: (prev[note.noteDate] || []).map((item) =>
        item.id === note.id ? { ...item, content: trimmed } : item,
      ),
    }));

    try {
      const res = await apiFetch(`/api/calendar/notes/${encodeURIComponent(note.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ content: trimmed }),
      });
      if (!res.ok || !res.data?.success) {
        throw new Error(res.error || res.data?.error || "Edit failed");
      }
    } catch {
      setNotesByDate((prev) => ({
        ...prev,
        [note.noteDate]: (prev[note.noteDate] || []).map((item) =>
          item.id === note.id ? { ...item, content: prevContent } : item,
        ),
      }));
      showToast("Failed to save note edit", "error");
    }
  };

  const handleDeleteNote = async (note: CalendarNoteItem) => {
    const prevList = notesByDate[note.noteDate] || [];
    setNotesByDate((prev) => ({
      ...prev,
      [note.noteDate]: prevList.filter((item) => item.id !== note.id),
    }));

    try {
      const res = await apiFetch(`/api/calendar/notes/${encodeURIComponent(note.id)}`, {
        method: "DELETE",
      });
      if (!res.ok || !res.data?.success) {
        throw new Error(res.error || res.data?.error || "Delete failed");
      }
    } catch {
      setNotesByDate((prev) => ({
        ...prev,
        [note.noteDate]: prevList,
      }));
      showToast("Failed to delete note", "error");
    }
  };

  const compactSubtitle = useMemo(() => {
    if (todayStats.total === 0) {
      return todayFormatted.fullShort;
    }
    const parts: string[] = [todayFormatted.fullShort];
    if (todayStats.openCount > 0) parts.push(`${todayStats.openCount} open`);
    if (todayStats.doneCount > 0) parts.push(`${todayStats.doneCount} done`);
    if (todayStats.plainCount > 0 && todayStats.openCount === 0 && todayStats.doneCount === 0) {
      parts.push(
        `${todayStats.plainCount} ${todayStats.plainCount === 1 ? "note" : "notes"}`,
      );
    }
    return parts.join(" · ");
  }, [todayFormatted.fullShort, todayStats]);

  return (
    <motion.section
      aria-label="Personal Daily Notes Calendar"
      initial={false}
      animate={{ height: expanded ? 360 : 72 }}
      transition={
        prefersReducedMotion ? { duration: 0.14 } : TOPHUB_MORPH_SPRING
      }
      className="w-full bg-white dark:bg-stone-900 border border-stone-200/85 dark:border-stone-800 rounded-2xl overflow-hidden shadow-xs flex flex-col"
    >
      {/* ==================== PERSISTENT TOP HEADER (72px LOCKED HEIGHT) ==================== */}
      <div className="relative h-[72px] px-3.5 flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={() => {
            if (expanded && !headerDateFormatted.isToday) {
              jumpToToday();
            }
          }}
          title={
            expanded && !headerDateFormatted.isToday
              ? "Jump back to today"
              : todayFormatted.fullShort
          }
          className={cn(
            "w-11 h-11 rounded-xl bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700 flex flex-col items-center justify-center shrink-0 select-none transition-colors",
            expanded && !headerDateFormatted.isToday
              ? "hover:border-stone-400 dark:hover:border-stone-500 cursor-pointer"
              : "cursor-default",
          )}
        >
          <span className="text-[9.5px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400 leading-none">
            {headerDateFormatted.monthShort}
          </span>
          <span className="font-mono text-[15px] font-bold tabular-nums text-stone-900 dark:text-stone-100 leading-tight mt-0.5">
            {headerDateFormatted.dayNum}
          </span>
        </button>

        {/* Simultaneous overlaid text crossfade (no blank wait frame) */}
        <div className="relative min-w-0 flex-1 h-[40px]">
          <motion.div
            initial={false}
            animate={
              prefersReducedMotion
                ? { opacity: expanded ? 0 : 1 }
                : { opacity: expanded ? 0 : 1, y: expanded ? -4 : 0 }
            }
            transition={{ duration: 0.16, ease: "easeOut" }}
            className={cn(
              "absolute inset-0 flex flex-col justify-center min-w-0",
              expanded && "pointer-events-none",
            )}
            aria-hidden={expanded}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {compactPreviewNote?.entryTime && (
                <span className="font-mono text-[11px] tabular-nums text-stone-400 shrink-0">
                  {compactPreviewNote.entryTime}
                </span>
              )}
              <p
                className={cn(
                  "text-[13px] font-semibold truncate",
                  compactPreviewNote?.isCompleted
                    ? "line-through text-stone-400 dark:text-stone-500"
                    : "text-stone-900 dark:text-stone-100",
                )}
              >
                {compactPreviewNote
                  ? compactPreviewNote.content
                  : "No daily notes today"}
              </p>
            </div>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate mt-0.5 font-mono tabular-nums">
              {compactSubtitle}
            </p>
          </motion.div>

          <motion.div
            initial={false}
            animate={
              prefersReducedMotion
                ? { opacity: expanded ? 1 : 0 }
                : { opacity: expanded ? 1 : 0, y: expanded ? 0 : 4 }
            }
            transition={{ duration: 0.18, ease: "easeOut" }}
            className={cn(
              "absolute inset-0 flex flex-col justify-center min-w-0",
              !expanded && "pointer-events-none",
            )}
            aria-hidden={!expanded}
          >
            <h3 className="text-[13.5px] font-bold text-stone-900 dark:text-stone-100 truncate leading-tight">
              {visibleMonthLabel}
            </h3>
            <p className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-stone-400 truncate mt-0.5">
              {monthStats.total} {monthStats.total === 1 ? "note" : "notes"}
              {" · "}
              {monthStats.open} open
            </p>
          </motion.div>
        </div>

        {/* Simultaneous overlaid right controls crossfade (no blank wait frame) */}
        <div className="relative w-[104px] h-8 shrink-0">
          <motion.div
            initial={false}
            animate={{ opacity: expanded ? 0 : 1 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className={cn(
              "absolute inset-0 flex items-center justify-end",
              expanded && "pointer-events-none",
            )}
            aria-hidden={expanded}
          >
            {compactPreviewNote?.isCheckable ? (
              <button
                type="button"
                tabIndex={expanded ? -1 : 0}
                onClick={() => handleToggleCompleted(compactPreviewNote)}
                className={cn(
                  "w-8 h-8 rounded-full border inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                  compactPreviewNote.isCompleted
                    ? "bg-emerald-600 border-emerald-600 text-white"
                    : "border-stone-300 dark:border-stone-600 text-stone-400 hover:border-stone-900 hover:text-stone-900 dark:hover:border-stone-200 dark:hover:text-stone-100",
                )}
                title={
                  compactPreviewNote.isCompleted
                    ? "Mark as pending"
                    : "Mark as done"
                }
                aria-label={
                  compactPreviewNote.isCompleted
                    ? "Mark today item pending"
                    : "Complete today item"
                }
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            ) : (
              <div className="w-8 h-8 rounded-full bg-stone-50 dark:bg-stone-800/70 border border-stone-200/80 dark:border-stone-700 inline-flex items-center justify-center text-stone-400 shrink-0">
                <CalendarDays className="w-3.5 h-3.5" />
              </div>
            )}
          </motion.div>

          <motion.div
            initial={false}
            animate={{ opacity: expanded ? 1 : 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className={cn(
              "absolute inset-0 flex items-center justify-end gap-1",
              !expanded && "pointer-events-none",
            )}
            aria-hidden={!expanded}
          >
            <button
              type="button"
              tabIndex={expanded ? 0 : -1}
              onClick={() => shiftMonth(-1)}
              className="w-6 h-6 rounded-md border border-stone-200/80 dark:border-stone-700 inline-flex items-center justify-center text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
              aria-label="Previous month"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              tabIndex={expanded ? 0 : -1}
              onClick={jumpToToday}
              className="h-6 px-2 rounded-md border border-stone-200/80 dark:border-stone-700 text-[10.5px] font-semibold text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              Today
            </button>
            <button
              type="button"
              tabIndex={expanded ? 0 : -1}
              onClick={() => shiftMonth(1)}
              className="w-6 h-6 rounded-md border border-stone-200/80 dark:border-stone-700 inline-flex items-center justify-center text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
              aria-label="Next month"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        </div>

        {/* Hairline bottom completion progress in compact mode (dissolves cleanly when expanded) */}
        <div
          className={cn(
            "absolute inset-x-0 bottom-0 h-1 bg-stone-200/80 dark:bg-stone-800 transition-opacity duration-150 pointer-events-none",
            expanded ? "opacity-0" : "opacity-100",
          )}
        >
          <div
            className="tophub-progress-fill w-full h-full origin-left bg-[#1c1917] dark:bg-[#f5f5f4] transition-transform duration-200"
            style={{ transform: `scaleX(${Math.max(0, Math.min(1, todayStats.pct / 100))})` }}
          />
        </div>
      </div>

      {/* ==================== FIXED 288px CALENDAR & AGENDA DRAWER (ZERO PER-FRAME FLEX REFLOW) ==================== */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="calendar-expanded-drawer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="h-[288px] shrink-0 border-t border-stone-200/80 dark:border-stone-800 flex flex-col"
          >
            {/* 7-Column Compact Calendar Grid */}
            <div className="px-3.5 pt-1.5 pb-1.5 space-y-0.5 shrink-0 bg-white dark:bg-stone-900">
              <div className="grid grid-cols-7 gap-0.5 text-center">
                {WEEKDAY_LABELS.map((wd) => (
                  <div
                    key={wd}
                    className="text-[9.5px] font-medium text-stone-400 dark:text-stone-500 py-0 select-none"
                  >
                    {wd}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-0.5">
                {calendarCells.map((cell) => {
                  const isSelected = cell.ymd === selectedDate;
                  const isToday = cell.ymd === todayYmd;
                  const dayItems = notesByDate[cell.ymd] || [];
                  const hasOpen = dayItems.some(
                    (n) => n.isCheckable && !n.isCompleted,
                  );
                  const hasAny = dayItems.length > 0;

                  return (
                    <button
                      key={cell.ymd}
                      type="button"
                      onClick={() => handleSelectCell(cell)}
                      className={cn(
                        "h-[19px] rounded-md flex flex-col items-center justify-center relative font-mono text-[10.5px] tabular-nums transition-colors cursor-pointer select-none",
                        isSelected
                          ? "bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 font-semibold"
                          : isToday
                            ? "ring-1 ring-inset ring-stone-400 dark:ring-stone-500 text-stone-900 dark:text-stone-100 font-semibold hover:bg-stone-100 dark:hover:bg-stone-800"
                            : cell.inMonth
                              ? "text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                              : "text-stone-400/55 dark:text-stone-600 hover:bg-stone-50 dark:hover:bg-stone-800/40",
                      )}
                    >
                      <span className="leading-none">{cell.dayNum}</span>
                      <span
                        className={cn(
                          "w-1 h-1 rounded-full mt-[1px]",
                          !hasAny
                            ? "opacity-0"
                            : isSelected
                              ? hasOpen
                                ? "bg-emerald-400 dark:bg-emerald-600"
                                : "bg-white/70 dark:bg-stone-900/70"
                              : hasOpen
                                ? "bg-emerald-600 dark:bg-emerald-400"
                                : "bg-stone-400 dark:bg-stone-500",
                        )}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bottom Daily Notes & Tasks Drawer */}
            <div className="border-t border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-950/40 p-2.5 space-y-1.5 flex-1 min-h-0 flex flex-col">
            <div className="flex items-center justify-between gap-2 text-[10.5px] shrink-0">
              <span className="font-semibold text-stone-700 dark:text-stone-200 truncate">
                {selectedDateLabel}
              </span>
              <span className="font-mono tabular-nums text-stone-500 dark:text-stone-400 whitespace-nowrap shrink-0">
                {selectedDayStats.total === 0
                  ? "No entries"
                  : `${selectedDayStats.open} open · ${selectedDayStats.done} done`}
              </span>
            </div>

            {/* Quick-Add Composer */}
            <form
              onSubmit={handleAddNote}
              className="flex items-center gap-1.5 shrink-0"
            >
              <input
                type="text"
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                placeholder="Write a note or daily task..."
                maxLength={500}
                className="flex-1 min-w-0 h-7 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-stone-400"
              />
              <input
                type="time"
                value={draftTime}
                onChange={(e) => setDraftTime(e.target.value)}
                aria-label="Optional entry time"
                title="Optional time"
                className="h-7 px-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 font-mono text-[10.5px] tabular-nums text-stone-700 dark:text-stone-200 focus:outline-none focus:border-stone-400 w-[80px] shrink-0"
              />
              <button
                type="button"
                onClick={() => setDraftCheckable((v) => !v)}
                className={cn(
                  "h-7 w-7 rounded-lg border inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                  draftCheckable
                    ? "bg-white dark:bg-stone-900 border-stone-300 dark:border-stone-600 text-stone-800 dark:text-stone-200"
                    : "bg-stone-100 dark:bg-stone-800 border-stone-200 dark:border-stone-700 text-stone-500 dark:text-stone-400",
                )}
                title={
                  draftCheckable
                    ? "Mode: Checkable task (click to switch to plain note)"
                    : "Mode: Plain note (click to switch to checkable task)"
                }
                aria-label="Toggle note or checkable task mode"
              >
                {draftCheckable ? (
                  <CheckSquare className="w-3.5 h-3.5" />
                ) : (
                  <FileText className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="submit"
                disabled={submitting || !draftContent.trim()}
                className="h-7 px-2.5 rounded-lg bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-900 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
              >
                {submitting ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Plus className="w-3 h-3" />
                )}
                <span>Add</span>
              </button>
            </form>

            {/* Chronological Daily Agenda List */}
            <div
              data-hub-scrollable="true"
              className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-lg flex-1 min-h-0 overflow-y-auto divide-y divide-stone-200/70 dark:divide-stone-800"
            >
              {loadingMonth && !loadedMonths[visibleMonth] ? (
                <div className="h-full flex items-center justify-center gap-2 text-xs text-stone-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading notes...</span>
                </div>
              ) : selectedDayNotes.length === 0 ? (
                <div className="h-full px-4 flex flex-col items-center justify-center text-center gap-1">
                  <p className="text-[11.5px] font-medium text-stone-500 dark:text-stone-400">
                    No notes for {selectedDate === todayYmd ? "today" : selectedDate}
                  </p>
                  <p className="text-[10.5px] text-stone-400 dark:text-stone-500">
                    Add a timestamped note or checkable reminder above.
                  </p>
                </div>
              ) : (
                selectedDayNotes.map((note) => {
                  const isEditing = editingId === note.id;
                  return (
                    <div
                      key={note.id}
                      className="group px-2.5 py-2 flex items-start gap-2 hover:bg-stone-50 dark:hover:bg-stone-800/50 transition-colors"
                    >
                      {note.isCheckable ? (
                        <button
                          type="button"
                          onClick={() => handleToggleCompleted(note)}
                          className={cn(
                            "mt-0.5 w-4 h-4 rounded border inline-flex items-center justify-center transition-colors cursor-pointer shrink-0",
                            note.isCompleted
                              ? "bg-emerald-600 border-emerald-600 text-white"
                              : "border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-900 hover:border-stone-500",
                          )}
                          aria-label={
                            note.isCompleted ? "Mark pending" : "Mark completed"
                          }
                        >
                          {note.isCompleted && <Check className="w-2.5 h-2.5" />}
                        </button>
                      ) : (
                        <FileText className="mt-0.5 w-3.5 h-3.5 text-stone-400 shrink-0" />
                      )}

                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editingText}
                            autoFocus
                            onChange={(e) => setEditingText(e.target.value)}
                            onBlur={() => handleSaveInlineEdit(note)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleSaveInlineEdit(note);
                              } else if (e.key === "Escape") {
                                setEditingId(null);
                              }
                            }}
                            maxLength={500}
                            className="w-full h-6 px-1.5 rounded border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-800 text-[11.5px] text-stone-900 dark:text-stone-100 focus:outline-none"
                          />
                        ) : (
                          <div
                            onClick={() => {
                              setEditingId(note.id);
                              setEditingText(note.content);
                            }}
                            className="flex items-baseline gap-1.5 cursor-text"
                            title="Click to edit"
                          >
                            {note.entryTime && (
                              <span className="font-mono text-[10.5px] tabular-nums text-stone-400 shrink-0">
                                {note.entryTime}
                              </span>
                            )}
                            <span
                              className={cn(
                                "text-[11.5px] leading-snug break-words",
                                note.isCompleted
                                  ? "line-through text-stone-400 dark:text-stone-500"
                                  : "text-stone-800 dark:text-stone-200",
                              )}
                            >
                              {note.content}
                            </span>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDeleteNote(note)}
                        className="w-6 h-6 rounded inline-flex items-center justify-center text-stone-400 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 hover:text-red-600 hover:bg-stone-100 dark:hover:bg-stone-800 transition-opacity cursor-pointer shrink-0"
                        title="Delete note"
                        aria-label="Delete note"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
};
