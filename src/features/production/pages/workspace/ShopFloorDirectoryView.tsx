import React, { useMemo, useState } from "react";
import {
  Calendar as CalendarIcon,
  CheckCircle2,
  ClipboardList,
  Factory,
  FileText,
  Kanban,
  Lock,
  Pin,
  Printer,
  Search,
  ShieldAlert,
  Table2,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Input,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/index";
import { cn } from "@/utils/format";
import { ShopFloorCalendarView } from "./ShopFloorCalendarView";
import type { DirectoryViewMode, ProjectWorkflowBucket, UnifiedProject } from "./types";

interface ShopFloorDirectoryViewProps {
  viewMode: DirectoryViewMode;
  onChangeViewMode: (mode: DirectoryViewMode) => void;
  projects: UnifiedProject[];
  isLoading: boolean;
  pinnedProjectIds: string[];
  onTogglePin: (projectId: string) => void;
  onOpenDocument: (projectId: string) => void;
  onOpenFgr: (project: UnifiedProject) => void;
  isOpeningFgrId: string | null;
}

const KANBAN_COLUMNS: {
  id: ProjectWorkflowBucket;
  label: string;
  accentClass: string;
  dotClass: string;
}[] = [
  {
    id: "QUEUED",
    label: "Queued / Ready",
    accentClass: "border-t-stone-400",
    dotClass: "bg-stone-400",
  },
  {
    id: "RUNNING",
    label: "Running on Floor",
    accentClass: "border-t-stone-800",
    dotClass: "bg-stone-800",
  },
  {
    id: "BLOCKED_NDP",
    label: "Blocked / NDP",
    accentClass: "border-t-rose-500",
    dotClass: "bg-rose-500",
  },
  {
    id: "COMPLETED_FGR",
    label: "Completed & FGR",
    accentClass: "border-t-emerald-600",
    dotClass: "bg-emerald-600",
  },
];

function formatDateLabel(raw?: string | null): string {
  if (!raw || String(raw).slice(0, 10) === "2099-12-31") return "—";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return String(raw);
  return parsed.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function ShopFloorDirectoryView({
  viewMode,
  onChangeViewMode,
  projects,
  isLoading,
  pinnedProjectIds,
  onTogglePin,
  onOpenDocument,
  onOpenFgr,
  isOpeningFgrId,
}: ShopFloorDirectoryViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [urgencyFilter, setUrgencyFilter] = useState("ALL");
  const [includeFinished, setIncludeFinished] = useState(
    () => viewMode === "BOARD" || viewMode === "CALENDAR",
  );

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      if (!includeFinished && p.bucket === "COMPLETED_FGR") return false;
      if (urgencyFilter !== "ALL" && p.urgency !== urgencyFilter) return false;
      if (!q) return true;
      return (
        p.id.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.spk_number.toLowerCase().includes(q) ||
        p.customer_name.toLowerCase().includes(q)
      );
    });
  }, [projects, includeFinished, urgencyFilter, searchQuery]);

  return (
    <div className="space-y-4">
      {/* Multi-View Switcher + Filter Toolbar */}
      <div className="bg-white border border-stone-200 rounded-xl p-3.5 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* View Mode Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 bg-stone-100 border border-stone-200 rounded-lg">
            <button
              type="button"
              onClick={() => onChangeViewMode("BOARD")}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer",
                viewMode === "BOARD"
                  ? "bg-white text-stone-900 shadow-2xs border border-stone-200/80"
                  : "text-stone-600 hover:text-stone-900",
              )}
            >
              <Kanban className="w-3.5 h-3.5 text-stone-600" />
              <span>Board</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeViewMode("GRID")}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer",
                viewMode === "GRID"
                  ? "bg-white text-stone-900 shadow-2xs border border-stone-200/80"
                  : "text-stone-600 hover:text-stone-900",
              )}
            >
              <Table2 className="w-3.5 h-3.5 text-stone-600" />
              <span>Grid</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeViewMode("CALENDAR")}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer",
                viewMode === "CALENDAR"
                  ? "bg-white text-stone-900 shadow-2xs border border-stone-200/80"
                  : "text-stone-600 hover:text-stone-900",
              )}
            >
              <CalendarIcon className="w-3.5 h-3.5 text-stone-600" />
              <span>Calendar</span>
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-stone-200 bg-stone-50 text-xs font-medium text-stone-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeFinished}
              onChange={(e) => setIncludeFinished(e.target.checked)}
              className="rounded border-stone-300 text-stone-900 focus:ring-stone-500"
            />
            <span>Include Finished</span>
          </label>
        </div>

        {/* Search & Urgency Filters */}
        <div className="flex flex-wrap items-center gap-2 flex-1 lg:justify-end">
          <div className="w-full sm:w-64">
            <Input
              type="text"
              placeholder="Search WO/SPK, project, customer..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              leftIcon={<Search className="w-3.5 h-3.5" />}
            />
          </div>
          <div className="w-full sm:w-40">
            <Select
              value={urgencyFilter}
              onChange={(e) => setUrgencyFilter(e.target.value)}
              options={[
                { value: "ALL", label: "All Urgency" },
                { value: "HIGH", label: "High Urgency" },
                { value: "NORMAL", label: "Normal" },
                { value: "LOW", label: "Low" },
              ]}
            />
          </div>
          {(searchQuery || urgencyFilter !== "ALL") && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchQuery("");
                setUrgencyFilter("ALL");
              }}
              leftIcon={<X className="w-3.5 h-3.5" />}
            >
              Reset
            </Button>
          )}
        </div>
      </div>

      {/* VIEW 1: KANBAN BOARD */}
      {viewMode === "BOARD" && (
        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4 gap-4 items-start">
          {KANBAN_COLUMNS.filter(
            (col) => includeFinished || col.id !== "COMPLETED_FGR",
          ).map((col) => {
            const colProjects = filteredProjects.filter((p) => p.bucket === col.id);
            return (
              <div
                key={col.id}
                className={cn(
                  "bg-stone-50/90 border border-stone-200 border-t-2 rounded-xl p-3 space-y-2.5 min-h-[260px]",
                  col.accentClass,
                )}
              >
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <span className={cn("w-2 h-2 rounded-full", col.dotClass)} />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-stone-800">
                      {col.label}
                    </h3>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-white border border-stone-200 text-[10.5px] font-mono font-bold text-stone-700">
                    {colProjects.length}
                  </span>
                </div>

                {isLoading && filteredProjects.length === 0 ? (
                  <div className="space-y-2.5">
                    <Skeleton rounded="xl" className="h-32 w-full" />
                    <Skeleton rounded="xl" className="h-28 w-full" />
                  </div>
                ) : colProjects.length === 0 ? (
                  <div className="py-10 text-center text-xs text-stone-400 border border-dashed border-stone-200 rounded-xl bg-white/50">
                    No orders in {col.label}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {colProjects.map((proj) => {
                      const isPinned = pinnedProjectIds.includes(proj.id);
                      const isCompleted = proj.bucket === "COMPLETED_FGR";
                      return (
                        <div
                          key={proj.id}
                          onClick={() => onOpenDocument(proj.id)}
                          className="bg-white border border-stone-200 hover:border-stone-400 rounded-xl p-3.5 shadow-2xs hover:shadow-sm transition-all cursor-pointer space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-mono text-[10.5px] font-bold px-2 py-0.5 rounded bg-stone-100 text-stone-800 border border-stone-200">
                              {proj.spk_number || proj.id}
                            </span>
                            <div className="flex items-center gap-1">
                              {(proj.urgency === "HIGH" || proj.urgency === "CRITICAL") && (
                                <Badge variant="danger" size="sm">
                                  {proj.urgency}
                                </Badge>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onTogglePin(proj.id);
                                }}
                                className="p-1 rounded text-stone-400 hover:text-amber-600 cursor-pointer"
                                title={isPinned ? "Unpin" : "Pin"}
                              >
                                <Pin
                                  className={cn(
                                    "w-3.5 h-3.5",
                                    isPinned && "fill-amber-500 text-amber-500",
                                  )}
                                />
                              </button>
                            </div>
                          </div>

                          <div>
                            <h4 className="text-sm font-bold text-stone-900 line-clamp-1">
                              {proj.name}
                            </h4>
                            <p className="text-[11px] text-stone-500 line-clamp-1">
                              {proj.customer_name}
                            </p>
                          </div>

                          {/* Mini Metrics */}
                          <div className="flex items-center justify-between text-[11px] font-mono text-stone-600 bg-stone-50 px-2.5 py-1.5 rounded-lg border border-stone-200/60">
                            <span>
                              {proj.qty.toLocaleString()} {proj.uom}
                            </span>
                            <span>
                              WOT: {proj.completed_wot_count}/{proj.wot_count}
                            </span>
                          </div>

                          {/* Progress bar */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[10.5px]">
                              <span className="text-stone-500">
                                BOP {proj.completed_bop_count}/{proj.bop_count}
                              </span>
                              <span className="font-mono font-bold text-stone-900">
                                {proj.overall_progress}%
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-stone-100 rounded-full overflow-hidden">
                              <div
                                className={cn(
                                  "h-full rounded-full transition-all",
                                  proj.bucket === "BLOCKED_NDP"
                                    ? "bg-rose-500"
                                    : "bg-emerald-600",
                                )}
                                style={{ width: `${proj.overall_progress}%` }}
                              />
                            </div>
                          </div>

                          {/* Footer Badges + Actions */}
                          <div
                            className="pt-2 border-t border-stone-100 flex items-center justify-between gap-2"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center gap-1.5 text-[10px] font-mono">
                              {proj.today_record_count > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                                  {proj.today_record_count} rec
                                </span>
                              )}
                              {proj.open_issue_count > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                                  {proj.open_issue_count} iss
                                </span>
                              )}
                              {proj.today_record_count === 0 && proj.open_issue_count === 0 && (
                                <span className="text-stone-400">
                                  Due {formatDateLabel(proj.due_date)}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1">
                              {isCompleted ? (
                                <Button
                                  type="button"
                                  variant="primary"
                                  size="xs"
                                  disabled={isOpeningFgrId === proj.id}
                                  onClick={() => onOpenFgr(proj)}
                                  leftIcon={<Printer className="w-3 h-3" />}
                                >
                                  FGR
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="xs"
                                  onClick={() => onOpenDocument(proj.id)}
                                  leftIcon={<FileText className="w-3 h-3" />}
                                >
                                  Record
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* VIEW 2: GRID TABLE */}
      {viewMode === "GRID" && (
        <div className="bg-white border border-stone-200 rounded-xl shadow-2xs overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow hoverable={false}>
                <TableHead>WO / SPK &amp; Project</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Stage &amp; Risk</TableHead>
                <TableHead>Completion</TableHead>
                <TableHead>Today &amp; Issues</TableHead>
                <TableHead>Due Date</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && filteredProjects.length === 0 ? (
                <TableRow hoverable={false}>
                  <TableCell colSpan={7}>
                    <div className="py-6 space-y-2">
                      <Skeleton className="h-6 w-full" />
                      <Skeleton className="h-6 w-full" />
                      <Skeleton className="h-6 w-full" />
                    </div>
                  </TableCell>
                </TableRow>
              ) : filteredProjects.length === 0 ? (
                <TableEmpty
                  colSpan={7}
                  icon={<Factory />}
                  message="No committed work orders match the active filter."
                />
              ) : (
                filteredProjects.map((proj) => {
                  const isPinned = pinnedProjectIds.includes(proj.id);
                  const isCompleted = proj.bucket === "COMPLETED_FGR";
                  return (
                    <TableRow
                      key={proj.id}
                      className="cursor-pointer"
                      onClick={() => onOpenDocument(proj.id)}
                    >
                      <TableCell>
                        <div className="flex items-start gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onTogglePin(proj.id);
                            }}
                            className="p-0.5 mt-0.5 text-stone-400 hover:text-amber-600 cursor-pointer"
                          >
                            <Pin
                              className={cn(
                                "w-3.5 h-3.5",
                                isPinned && "fill-amber-500 text-amber-500",
                              )}
                            />
                          </button>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-stone-100 text-stone-800 border border-stone-200">
                                {proj.spk_number || proj.id}
                              </span>
                              <Badge variant="success" size="sm">
                                <Lock className="w-2.5 h-2.5 mr-1" /> Committed
                              </Badge>
                            </div>
                            <p className="font-bold text-xs text-stone-900 mt-1">
                              {proj.name}
                            </p>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className="text-xs text-stone-700">
                        <div>{proj.customer_name}</div>
                        <div className="font-mono text-[10.5px] text-stone-500">
                          Qty: {proj.qty.toLocaleString()} {proj.uom} · Lot {proj.lot_size}
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          {proj.bucket === "COMPLETED_FGR" ? (
                            <Badge variant="success" size="sm" icon={<CheckCircle2 />}>
                              Completed
                            </Badge>
                          ) : proj.bucket === "BLOCKED_NDP" ? (
                            <Badge variant="danger" size="sm" icon={<ShieldAlert />}>
                              Blocked NDP
                            </Badge>
                          ) : proj.bucket === "RUNNING" ? (
                            <Badge variant="info" size="sm" dot>
                              Running
                            </Badge>
                          ) : (
                            <Badge variant="neutral" size="sm" dot>
                              Queued
                            </Badge>
                          )}
                          {(proj.urgency === "HIGH" || proj.urgency === "CRITICAL") && (
                            <Badge variant="danger" size="sm">
                              {proj.urgency}
                            </Badge>
                          )}
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="w-36 space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="text-stone-500">
                              WOT {proj.completed_wot_count}/{proj.wot_count}
                            </span>
                            <span className="font-bold text-stone-900">
                              {proj.overall_progress}%
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-stone-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-emerald-600 rounded-full"
                              style={{ width: `${proj.overall_progress}%` }}
                            />
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-stone-100 text-stone-700">
                            <ClipboardList className="w-3 h-3" />
                            {proj.today_record_count} today
                          </span>
                          {proj.open_issue_count > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                              {proj.open_issue_count} open
                            </span>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="font-mono text-xs text-stone-600 whitespace-nowrap">
                        {formatDateLabel(proj.due_date)}
                      </TableCell>

                      <TableCell
                        className="text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="xs"
                            leftIcon={<FileText className="w-3 h-3" />}
                            onClick={() => onOpenDocument(proj.id)}
                          >
                            Record
                          </Button>
                          {isCompleted && (
                            <Button
                              type="button"
                              variant="primary"
                              size="xs"
                              disabled={isOpeningFgrId === proj.id}
                              leftIcon={<Printer className="w-3 h-3" />}
                              onClick={() => onOpenFgr(proj)}
                            >
                              FGR
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* VIEW 3: CALENDAR / SCHEDULE */}
      {viewMode === "CALENDAR" && (
        <ShopFloorCalendarView
          projects={filteredProjects}
          pinnedProjectIds={pinnedProjectIds}
          onTogglePin={onTogglePin}
          onOpenDocument={onOpenDocument}
        />
      )}
    </div>
  );
}
