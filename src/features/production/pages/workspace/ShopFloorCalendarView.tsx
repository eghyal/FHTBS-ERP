import React, { useMemo, useState } from "react";
import {
  ArrowRight,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Pin,
} from "lucide-react";
import { Badge, Button } from "@/shared/ui/index";
import { cn } from "@/utils/format";
import type { UnifiedProject } from "./types";

interface ShopFloorCalendarViewProps {
  projects: UnifiedProject[];
  pinnedProjectIds: string[];
  onTogglePin: (projectId: string) => void;
  onOpenDocument: (projectId: string) => void;
}

interface CalendarDayEvent {
  project: UnifiedProject;
  kind: "DUE" | "START";
}

function normalizeIsoDay(raw?: string | null): string | null {
  if (!raw) return null;
  const s = String(raw).slice(0, 10);
  if (s === "2099-12-31" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return s;
}

function toIsoDay(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function ShopFloorCalendarView({
  projects,
  pinnedProjectIds,
  onTogglePin,
  onOpenDocument,
}: ShopFloorCalendarViewProps) {
  const todayIso = useMemo(() => toIsoDay(new Date()), []);
  const [cursorMonth, setCursorMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDayIso, setSelectedDayIso] = useState<string>(todayIso);

  const year = cursorMonth.getFullYear();
  const month = cursorMonth.getMonth();
  const monthLabel = cursorMonth.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  // Map projects by YYYY-MM-DD for quick calendar lookup
  const { eventsByDay, unscheduledProjects } = useMemo(() => {
    const map: Record<string, CalendarDayEvent[]> = {};
    const unscheduled: UnifiedProject[] = [];

    for (const p of projects) {
      const due = normalizeIsoDay(p.due_date);
      const start = normalizeIsoDay(p.start_date);
      if (!due && !start) {
        unscheduled.push(p);
        continue;
      }
      if (due) {
        if (!map[due]) map[due] = [];
        map[due].push({ project: p, kind: "DUE" });
      }
      if (start && start !== due) {
        if (!map[start]) map[start] = [];
        map[start].push({ project: p, kind: "START" });
      }
    }
    return { eventsByDay: map, unscheduledProjects: unscheduled };
  }, [projects]);

  // Build 35/42 cell grid starting Monday
  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(year, month, 1);
    const startOffset = (firstOfMonth.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    const cells: { iso: string; dayNum: number; inMonth: boolean }[] = [];
    for (let i = 0; i < totalCells; i++) {
      const d = new Date(year, month, 1 - startOffset + i);
      cells.push({
        iso: toIsoDay(d),
        dayNum: d.getDate(),
        inMonth: d.getMonth() === month,
      });
    }
    return cells;
  }, [year, month]);

  const selectedDayEvents = eventsByDay[selectedDayIso] || [];

  const getEventPillClass = (ev: CalendarDayEvent) => {
    const { project, kind } = ev;
    if (project.bucket === "COMPLETED_FGR") {
      return "bg-emerald-50 text-emerald-800 border-emerald-200";
    }
    if (project.bucket === "BLOCKED_NDP" || project.risk_level === "CRITICAL_DELAY") {
      return "bg-rose-50 text-rose-800 border-rose-200";
    }
    if (project.risk_level === "AT_RISK" || project.urgency === "HIGH" || project.urgency === "CRITICAL") {
      return "bg-amber-50 text-amber-800 border-amber-200";
    }
    if (kind === "START") {
      return "bg-stone-50 text-stone-700 border-stone-300 border-dashed";
    }
    return "bg-stone-100 text-stone-800 border-stone-200";
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
      {/* Main Calendar Grid */}
      <div className="xl:col-span-8 bg-white border border-stone-200 rounded-xl shadow-2xs overflow-hidden">
        <div className="px-4 py-3 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-stone-600" />
            <h3 className="text-sm font-bold text-stone-900">{monthLabel}</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => setCursorMonth(new Date(year, month - 1, 1))}
              aria-label="Previous month"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => {
                const now = new Date();
                setCursorMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                setSelectedDayIso(todayIso);
              }}
            >
              Today
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => setCursorMonth(new Date(year, month + 1, 1))}
              aria-label="Next month"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        {/* Weekday Header */}
        <div className="grid grid-cols-7 border-b border-stone-200 bg-stone-50 text-[10px] font-bold uppercase tracking-wider text-stone-500">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <div key={d} className="px-2 py-2 text-center">
              {d}
            </div>
          ))}
        </div>

        {/* Calendar Day Cells */}
        <div className="grid grid-cols-7 divide-x divide-y divide-stone-100">
          {calendarCells.map((cell) => {
            const events = eventsByDay[cell.iso] || [];
            const isToday = cell.iso === todayIso;
            const isSelected = cell.iso === selectedDayIso;

            return (
              <div
                key={cell.iso}
                onClick={() => setSelectedDayIso(cell.iso)}
                className={cn(
                  "min-h-[92px] p-1.5 transition-colors cursor-pointer flex flex-col gap-1",
                  !cell.inMonth && "bg-stone-50/70 text-stone-400",
                  isSelected && "bg-stone-100/80 ring-1 ring-inset ring-stone-400",
                  cell.inMonth && !isSelected && "hover:bg-stone-50",
                )}
              >
                <div className="flex items-center justify-between px-1">
                  <span
                    className={cn(
                      "w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-mono font-bold",
                      isToday
                        ? "bg-stone-900 text-white"
                        : cell.inMonth
                          ? "text-stone-700"
                          : "text-stone-400",
                    )}
                  >
                    {cell.dayNum}
                  </span>
                  {events.length > 0 && (
                    <span className="text-[9.5px] font-mono font-bold text-stone-400">
                      {events.length}
                    </span>
                  )}
                </div>

                <div className="space-y-0.5 overflow-hidden">
                  {events.slice(0, 3).map((ev, idx) => (
                    <button
                      key={`${ev.project.id}-${ev.kind}-${idx}`}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedDayIso(cell.iso);
                        onOpenDocument(ev.project.id);
                      }}
                      className={cn(
                        "w-full text-left px-1.5 py-0.5 rounded border text-[10px] font-medium truncate transition-opacity hover:opacity-85 cursor-pointer",
                        getEventPillClass(ev),
                      )}
                      title={`${ev.kind === "START" ? "Start" : "Due"}: ${ev.project.name}`}
                    >
                      {ev.kind === "START" ? "▶ " : ""}
                      {ev.project.spk_number || ev.project.name}
                    </button>
                  ))}
                  {events.length > 3 && (
                    <div className="px-1 text-[9.5px] font-mono font-semibold text-stone-500">
                      +{events.length - 3} more
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right Agenda & Unscheduled Queue */}
      <div className="xl:col-span-4 space-y-4">
        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-stone-100 pb-2.5">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                Schedule Agenda
              </p>
              <h4 className="text-sm font-bold font-mono text-stone-900">
                {selectedDayIso}
              </h4>
            </div>
            <Badge variant="neutral" size="sm" className="font-mono">
              {selectedDayEvents.length} {selectedDayEvents.length === 1 ? "item" : "items"}
            </Badge>
          </div>

          {selectedDayEvents.length === 0 ? (
            <div className="py-6 text-center text-xs text-stone-400 space-y-1">
              <Clock className="w-6 h-6 mx-auto text-stone-300" />
              <p>No scheduled start or due dates on this day.</p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-0.5">
              {selectedDayEvents.map((ev, idx) => {
                const isPinned = pinnedProjectIds.includes(ev.project.id);
                return (
                  <div
                    key={`${ev.project.id}-${ev.kind}-${idx}`}
                    className="p-3 rounded-xl border border-stone-200 bg-stone-50/50 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Badge
                            variant={ev.kind === "DUE" ? "warning" : "info"}
                            size="sm"
                          >
                            {ev.kind === "DUE" ? "Due Date" : "Start Date"}
                          </Badge>
                          <span className="font-mono text-[10.5px] font-bold text-stone-700">
                            {ev.project.spk_number || ev.project.id}
                          </span>
                        </div>
                        <p className="text-xs font-bold text-stone-900 mt-1 line-clamp-1">
                          {ev.project.name}
                        </p>
                        <p className="text-[11px] text-stone-500">
                          {ev.project.customer_name} · {ev.project.overall_progress}%
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onTogglePin(ev.project.id)}
                        className="p-1 rounded text-stone-400 hover:text-amber-600 cursor-pointer"
                        title={isPinned ? "Unpin" : "Pin"}
                      >
                        <Pin className={cn("w-3.5 h-3.5", isPinned && "fill-amber-500 text-amber-500")} />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        leftIcon={<FileText className="w-3 h-3" />}
                        onClick={() => onOpenDocument(ev.project.id)}
                      >
                        Open Record
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Unscheduled Backlog */}
        {unscheduledProjects.length > 0 && (
          <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-2xs space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500">
                Unscheduled Orders ({unscheduledProjects.length})
              </h4>
            </div>
            <div className="space-y-1.5 max-h-[220px] overflow-y-auto">
              {unscheduledProjects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onOpenDocument(p.id)}
                  className="w-full text-left p-2.5 rounded-xl border border-stone-200/80 hover:border-stone-300 hover:bg-stone-50 transition-colors cursor-pointer flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-stone-900 truncate">{p.name}</p>
                    <p className="text-[10.5px] font-mono text-stone-500">
                      {p.spk_number || p.id} · {p.overall_progress}%
                    </p>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
