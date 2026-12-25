import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  FolderKanban,
  Lock,
  Pin,
  Printer,
  ShieldAlert,
} from "lucide-react";
import { Badge, Button, Card, EmptyState, Select } from "@/shared/ui/index";
import { apiFetch } from "@/utils/api";
import { cn } from "@/utils/format";
import type { PlanVsActualComparisonResult } from "@/services/planVsActualService";
import { ShopFloorProjectAnalytics } from "./ShopFloorProjectAnalytics";
import type { DailyRecordEntry, TerminalWot, UnifiedProject } from "./types";

interface ShopFloorBlockDocumentProps {
  allProjects: UnifiedProject[];
  project: UnifiedProject | null;
  isPinned: boolean;
  onTogglePin: (projectId: string) => void;
  onBackToDirectory: () => void;
  onJumpToPlanVsActual: () => void;
  onOpenFgr: (project: UnifiedProject) => void;
  isOpeningFgrId: string | null;
  onSelectProject: (projectId: string) => void;
  wots: TerminalWot[];
  scopeRollup: any | null;
  records: DailyRecordEntry[];
  pendingOfflineRecords: DailyRecordEntry[];
}

function formatDueDate(raw?: string | null): string {
  if (!raw || String(raw).slice(0, 10) === "2099-12-31") return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function ShopFloorBlockDocument({
  allProjects,
  project,
  isPinned,
  onTogglePin,
  onBackToDirectory,
  onJumpToPlanVsActual,
  onOpenFgr,
  isOpeningFgrId,
  onSelectProject,
  wots,
  scopeRollup,
  records,
  pendingOfflineRecords,
}: ShopFloorBlockDocumentProps) {
  const [comparison, setComparison] = useState<PlanVsActualComparisonResult | null>(null);
  const [isLoadingComparison, setIsLoadingComparison] = useState(false);

  useEffect(() => {
    let active = true;
    if (!project?.id) {
      setComparison(null);
      return;
    }
    setIsLoadingComparison(true);
    apiFetch(`/api/production/plan-vs-actual/${encodeURIComponent(project.id)}`, {
      silent: true,
    })
      .then((res: any) => {
        if (!active) return;
        if (res?.ok && res.data) {
          setComparison(res.data as PlanVsActualComparisonResult);
        }
      })
      .catch(() => {
        // Keep partial visualization state even if plan-vs-actual fails
      })
      .finally(() => {
        if (active) setIsLoadingComparison(false);
      });
    return () => {
      active = false;
    };
  }, [project?.id, records.length]);

  const projectOptions = useMemo(
    () => [
      { value: "", label: "Select a project to inspect..." },
      ...allProjects.map((p) => ({
        value: p.id,
        label: p.spk_number ? `[${p.spk_number}] ${p.name}` : p.name,
        description: p.customer_name,
        badge: `${p.overall_progress}%`,
      })),
    ],
    [allProjects],
  );

  const mergedRecords = useMemo(
    () => [...pendingOfflineRecords, ...records],
    [pendingOfflineRecords, records],
  );

  if (!project) {
    return (
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-3">
          <div>
            <h2 className="text-base font-bold text-stone-900">
              Project Progress &amp; Analytics
            </h2>
            <p className="text-xs text-stone-500">
              Select a manufacturing project to inspect completion percentages, schedule calendar, and Planned vs Actual trajectory.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<ArrowLeft />}
            onClick={onBackToDirectory}
          >
            Back to Directory
          </Button>
        </div>

        <div className="max-w-md">
          <Select
            label="Manufacturing Project"
            searchable
            searchPlaceholder="Search project name or SPK..."
            value=""
            onValueChange={(val) => {
              if (val) onSelectProject(val);
            }}
            options={projectOptions}
          />
        </div>

        <EmptyState
          icon={<FolderKanban />}
          title="No Project Selected"
          description="Pick a project above or from the top Projects & WOTs dock to view its progress visualizations."
        />
      </Card>
    );
  }

  const isCompleted = project.bucket === "COMPLETED_FGR";

  return (
    <div className="space-y-4">
      {/* Page Header & Property Pills */}
      <div className="bg-white border border-stone-200 rounded-xl p-5 shadow-2xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                onClick={onBackToDirectory}
              >
                Directory
              </Button>
              <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-stone-100 text-stone-800 border border-stone-200">
                {project.spk_number || project.id}
              </span>
              <Badge variant="success" size="sm">
                <Lock className="w-3 h-3 mr-1" /> PPIC Committed
              </Badge>
              {project.bucket === "BLOCKED_NDP" && (
                <Badge variant="danger" size="sm" icon={<ShieldAlert />}>
                  Blocked / NDP Active
                </Badge>
              )}
              {(project.urgency === "HIGH" || project.urgency === "CRITICAL") && (
                <Badge variant="danger" size="sm">
                  {project.urgency}
                </Badge>
              )}
            </div>

            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-stone-900 tracking-tight truncate">
                {project.name}
              </h1>
              <button
                type="button"
                onClick={() => onTogglePin(project.id)}
                className="p-1.5 rounded-lg text-stone-400 hover:text-amber-600 hover:bg-stone-100 transition-colors cursor-pointer shrink-0"
                title={isPinned ? "Unpin project" : "Pin project to dock"}
              >
                <Pin className={cn("w-4 h-4", isPinned && "fill-amber-500 text-amber-500")} />
              </button>
            </div>

            <p className="text-xs text-stone-500">
              Customer: <strong className="text-stone-800">{project.customer_name}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
              onClick={onJumpToPlanVsActual}
            >
              Open Plan vs Actual &amp; Log
            </Button>
            {isCompleted && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={isOpeningFgrId === project.id}
                leftIcon={<Printer className="w-4 h-4" />}
                onClick={() => onOpenFgr(project)}
              >
                Export FGR
              </Button>
            )}
          </div>
        </div>

        {/* Property Pills Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-3 border-t border-stone-100">
          <div className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-200/70">
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
              Order Qty
            </span>
            <span className="font-mono text-xs font-bold text-stone-900">
              {project.qty.toLocaleString()} {project.uom}
            </span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-200/70">
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
              Lot Size
            </span>
            <span className="font-mono text-xs font-bold text-stone-900">
              {project.lot_size} {project.uom}
            </span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-200/70">
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
              WOT Lots
            </span>
            <span className="font-mono text-xs font-bold text-emerald-700">
              {project.completed_wot_count} / {project.wot_count} Done
            </span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-200/70">
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
              BOP Completion
            </span>
            <span className="font-mono text-xs font-bold text-stone-900">
              {project.overall_progress}% ({project.completed_bop_count}/{project.bop_count})
            </span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-200/70">
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
              Records Today
            </span>
            <span className="font-mono text-xs font-bold text-stone-900">
              {project.today_record_count} logs ({project.total_record_count} total)
            </span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-200/70">
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
              Due Date
            </span>
            <span className="font-mono text-xs font-bold text-stone-900 inline-flex items-center gap-1">
              <Calendar className="w-3 h-3 text-stone-400" />
              {formatDueDate(project.due_date)}
            </span>
          </div>
        </div>
      </div>

      {/* Visual Analytics Hub: Percentage Rings, Planned vs Actual Dot-Line Chart, Schedule Calendar */}
      <ShopFloorProjectAnalytics
        project={project}
        comparison={comparison}
        isLoadingComparison={isLoadingComparison}
        wots={wots}
        records={mergedRecords}
        scopeRollup={scopeRollup}
        onJumpToPlanVsActual={onJumpToPlanVsActual}
      />
    </div>
  );
}
