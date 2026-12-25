import React, { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/utils/format";
import type {
  ChecklistSummary,
  ShopFloorMode,
  TerminalWot,
  UnifiedProject,
  WorkspaceSurface,
} from "./types";

interface ShopFloorDockProps {
  workspaceMode: ShopFloorMode;
  activeSurface: WorkspaceSurface;
  onSelectSurface: (surface: WorkspaceSurface) => void;
  projects: UnifiedProject[];
  activeProjectsCount: number;
  finishedProjectsCount: number;
  pinnedProjectIds: string[];
  onTogglePin: (projectId: string) => void;
  selectedProjectId: string;
  selectedWotId: string;
  wotsByProjectId: Record<string, TerminalWot[]>;
  loadingWotsProjectId: string | null;
  onExpandProject: (projectId: string) => void;
  onOpenProjectDocument: (projectId: string, wotId?: string) => void;
  ndpBadgeCount: number;
  openRequestsCount: number;
  checklistSummary: ChecklistSummary | null;
  fleetBrokenCount: number;
  fleetTotalCount: number;
}

function getWotDotClass(status?: string | null): string {
  const s = String(status || "").toUpperCase();
  if (s === "COMPLETED" || s === "FINISHED") return "bg-emerald-600";
  if (s === "BLOCKED_NDP") return "bg-rose-600";
  if (s === "RUNNING" || s === "IN_PROGRESS") return "bg-stone-800";
  return "bg-stone-400";
}

export function ShopFloorDock({
  workspaceMode,
  activeSurface,
  onSelectSurface,
  projects,
  activeProjectsCount,
  finishedProjectsCount,
  pinnedProjectIds,
  onTogglePin,
  selectedProjectId,
  selectedWotId,
  wotsByProjectId,
  loadingWotsProjectId,
  onExpandProject,
  onOpenProjectDocument,
  ndpBadgeCount,
  openRequestsCount,
  checklistSummary,
  fleetBrokenCount,
  fleetTotalCount,
}: ShopFloorDockProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [treeSearch, setTreeSearch] = useState("");
  const [expandedProjectIds, setExpandedProjectIds] = useState<Record<string, boolean>>(() =>
    selectedProjectId ? { [selectedProjectId]: true } : {},
  );
  const dockRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selectedProjectId) {
      setExpandedProjectIds((prev) =>
        prev[selectedProjectId] ? prev : { ...prev, [selectedProjectId]: true },
      );
    }
  }, [selectedProjectId]);

  useEffect(() => {
    if (!drawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [drawerOpen]);

  const toggleExpandProject = (projectId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !(expandedProjectIds[projectId] || selectedProjectId === projectId);
    setExpandedProjectIds((prev) => ({ ...prev, [projectId]: next }));
    if (next && !wotsByProjectId[projectId]) {
      onExpandProject(projectId);
    }
  };

  const filteredTreeProjects = useMemo(() => {
    const q = treeSearch.trim().toLowerCase();
    const list = projects.filter((p) => p.bucket !== "COMPLETED_FGR");
    if (!q) return list;
    return list.filter((p) => {
      const matchesProject =
        p.name.toLowerCase().includes(q) ||
        p.spk_number.toLowerCase().includes(q) ||
        p.customer_name.toLowerCase().includes(q);
      if (matchesProject) return true;
      const wots = wotsByProjectId[p.id] || [];
      return wots.some(
        (w) =>
          String(w.display_wot_number || "").toLowerCase().includes(q) ||
          String(w.wo_number || "").toLowerCase().includes(q),
      );
    });
  }, [projects, treeSearch, wotsByProjectId]);

  const pinnedProjects = useMemo(
    () => projects.filter((p) => pinnedProjectIds.includes(p.id)),
    [projects, pinnedProjectIds],
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || null,
    [projects, selectedProjectId],
  );

  const dockNavItems = useMemo(() => {
    const directoryItem = {
      id: "DIRECTORY" as WorkspaceSurface,
      label: "Directory",
      badge: activeProjectsCount > 0 ? activeProjectsCount : undefined,
      badgeTone: "stone" as const,
    };

    const issuesItem = {
      id: "ISSUES_NDP" as WorkspaceSurface,
      label: "Issues & NDP",
      badge: ndpBadgeCount > 0 ? ndpBadgeCount : undefined,
      badgeTone: ndpBadgeCount > 0 ? ("rose" as const) : ("stone" as const),
    };

    const floorRequestsItem = {
      id: "FLOOR_REQUESTS" as WorkspaceSurface,
      label: "Floor Requests",
      badge: openRequestsCount > 0 ? openRequestsCount : undefined,
      badgeTone: openRequestsCount > 0 ? ("amber" as const) : ("stone" as const),
    };

    const fleetItem = {
      id: "FLEET" as WorkspaceSurface,
      label: "Machine Fleet",
      badge: fleetBrokenCount > 0 ? `${fleetBrokenCount} Halt` : fleetTotalCount,
      badgeTone: fleetBrokenCount > 0 ? ("rose" as const) : ("stone" as const),
    };

    const planVsActualItem = {
      id: "PLAN_VS_ACTUAL" as WorkspaceSurface,
      label: "Plan vs Actual",
      badge: undefined,
      badgeTone: "stone" as const,
    };

    const wipLedgerItem = {
      id: "WIP_LEDGER" as WorkspaceSurface,
      label: "WIP Ledger",
      badge: undefined,
      badgeTone: "stone" as const,
    };

    const spvChecklistsItem = {
      id: "SPV_CHECKLISTS" as WorkspaceSurface,
      label: "SPV Checklists",
      badge:
        checklistSummary && checklistSummary.missed > 0
          ? `${checklistSummary.missed} Missed`
          : checklistSummary?.open
            ? checklistSummary.open
            : undefined,
      badgeTone:
        checklistSummary && checklistSummary.missed > 0
          ? ("rose" as const)
          : ("stone" as const),
    };

    const finishedFgrItem = {
      id: "FINISHED_FGR" as WorkspaceSurface,
      label: "Finished & FGR",
      badge: finishedProjectsCount > 0 ? finishedProjectsCount : undefined,
      badgeTone: "emerald" as const,
    };

    if (workspaceMode === "SUPERVISOR") {
      return [
        directoryItem,
        planVsActualItem,
        wipLedgerItem,
        spvChecklistsItem,
        issuesItem,
        floorRequestsItem,
        fleetItem,
        finishedFgrItem,
      ];
    }

    return [
      directoryItem,
      issuesItem,
      floorRequestsItem,
      fleetItem,
      planVsActualItem,
      wipLedgerItem,
      spvChecklistsItem,
      finishedFgrItem,
    ];
  }, [
    workspaceMode,
    activeProjectsCount,
    ndpBadgeCount,
    openRequestsCount,
    fleetBrokenCount,
    fleetTotalCount,
    checklistSummary,
    finishedProjectsCount,
  ]);

  const badgeToneClass = (tone?: "rose" | "amber" | "stone" | "emerald", isActive?: boolean) => {
    if (isActive) {
      return "bg-white/20 text-white border-white/20";
    }
    switch (tone) {
      case "rose":
        return "bg-rose-50 text-rose-700 border-rose-200";
      case "amber":
        return "bg-amber-50 text-amber-800 border-amber-200";
      case "emerald":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      default:
        return "bg-stone-100 text-stone-600 border-stone-200";
    }
  };

  return (
    <div ref={dockRef} className="relative">
      {/* Horizontal Iconless Top Sub-Header Dock Strip */}
      <nav
        aria-label="Shop Floor Dock Navigation"
        className="bg-white border border-stone-200 rounded-xl px-2.5 py-2 shadow-2xs flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {/* Expandable Projects & WOTs Drawer Trigger */}
          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            aria-expanded={drawerOpen}
            className={cn(
              "inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer shrink-0",
              drawerOpen || activeSurface === "DOCUMENT"
                ? "bg-stone-900 text-white border-stone-900 shadow-2xs"
                : "bg-stone-50 text-stone-800 border-stone-200 hover:bg-stone-100 hover:border-stone-300",
            )}
          >
            <span>
              {activeSurface === "DOCUMENT" && selectedProject
                ? `Project: ${selectedProject.spk_number || selectedProject.name}`
                : "Projects & WOTs"}
            </span>
            <span
              className={cn(
                "px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums font-bold",
                drawerOpen || activeSurface === "DOCUMENT"
                  ? "bg-white/20 text-white"
                  : "bg-white text-stone-600 border border-stone-200",
              )}
            >
              {activeProjectsCount}
            </span>
            <span className="text-[10px] opacity-75">{drawerOpen ? "Close" : "Browse"}</span>
          </button>

          <span className="hidden sm:inline-block h-5 w-px bg-stone-200 mx-0.5" aria-hidden="true" />

          {/* Role-Adaptive Iconless Workspace Surface Tabs */}
          {dockNavItems.map((item) => {
            const isActive = activeSurface === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSurface(item.id);
                  setDrawerOpen(false);
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer shrink-0 border",
                  isActive
                    ? "bg-stone-900 text-white border-stone-900 font-semibold shadow-2xs"
                    : "bg-transparent text-stone-600 border-transparent hover:bg-stone-100/80 hover:text-stone-900",
                )}
              >
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    className={cn(
                      "px-1.5 py-0.5 rounded border text-[10px] font-mono tabular-nums font-bold",
                      badgeToneClass(item.badgeTone, isActive),
                    )}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Pinned Order Quick-Access Strip (Iconless) */}
        {pinnedProjects.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pl-2 border-l border-stone-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
              Pinned
            </span>
            {pinnedProjects.slice(0, 4).map((proj) => {
              const isPinnedActive =
                activeSurface === "DOCUMENT" && selectedProjectId === proj.id;
              return (
                <div
                  key={`dock-pin-${proj.id}`}
                  className={cn(
                    "inline-flex items-center rounded-lg border text-[11px] font-medium transition-colors",
                    isPinnedActive
                      ? "bg-stone-100 border-stone-400 text-stone-950 font-semibold"
                      : "bg-stone-50 border-stone-200 text-stone-700 hover:bg-stone-100",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onOpenProjectDocument(proj.id, "");
                      setDrawerOpen(false);
                    }}
                    className="px-2 py-1 truncate max-w-[140px] cursor-pointer"
                    title={proj.name}
                  >
                    {proj.spk_number || proj.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => onTogglePin(proj.id)}
                    aria-label={`Unpin ${proj.name}`}
                    className="pr-1.5 pl-0.5 py-1 text-stone-400 hover:text-stone-800 cursor-pointer text-[10px]"
                    title="Unpin"
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </nav>

      {/* Expandable Dock Drawer Backdrop */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-30 bg-stone-900/10"
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      {/* Expandable Projects & WOTs Dock Drawer (100% Iconless) */}
      {drawerOpen && (
        <div
          role="dialog"
          aria-label="Projects and Work Order Tickets Drawer"
          className="absolute left-0 right-0 mt-2 z-40 bg-white border border-stone-200 rounded-xl shadow-lg overflow-hidden"
        >
          {/* Drawer Header & Text Search */}
          <div className="px-4 py-3 bg-stone-50/80 border-b border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-stone-800">
                Projects &amp; Work Order Tickets
              </h2>
              <span className="px-2 py-0.5 rounded bg-white border border-stone-200 text-[10.5px] font-mono tabular-nums font-semibold text-stone-600">
                {filteredTreeProjects.length} Active
              </span>
            </div>

            <div className="flex items-center gap-2 flex-1 sm:max-w-md justify-end">
              <input
                type="text"
                value={treeSearch}
                onChange={(e) => setTreeSearch(e.target.value)}
                placeholder="Filter by WO/SPK, project, customer, or WOT..."
                autoFocus
                className="w-full h-8 px-3 text-xs rounded-lg bg-white border border-stone-200 text-stone-800 placeholder:text-stone-400 focus:outline-none focus:border-stone-400"
              />
              {treeSearch && (
                <button
                  type="button"
                  onClick={() => setTreeSearch("")}
                  className="px-2 h-8 text-xs font-medium text-stone-500 hover:text-stone-900 border border-stone-200 rounded-lg bg-white cursor-pointer shrink-0"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="px-2.5 h-8 text-xs font-semibold text-stone-600 hover:text-stone-900 border border-stone-200 rounded-lg bg-white hover:bg-stone-50 cursor-pointer shrink-0"
              >
                Close
              </button>
            </div>
          </div>

          {/* Drawer Content */}
          <div className="max-h-[420px] overflow-y-auto p-3 space-y-3 scrollbar-thin">
            {/* Pinned Section Inside Drawer */}
            {pinnedProjects.length > 0 && !treeSearch.trim() && (
              <div className="pb-2.5 border-b border-stone-100 space-y-1.5">
                <p className="px-1 text-[10px] font-bold uppercase tracking-wider text-stone-400">
                  Pinned Work Orders
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {pinnedProjects.map((proj) => (
                    <button
                      key={`drawer-pin-${proj.id}`}
                      type="button"
                      onClick={() => {
                        onOpenProjectDocument(proj.id, "");
                        setDrawerOpen(false);
                      }}
                      className={cn(
                        "px-2.5 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer text-left",
                        selectedProjectId === proj.id && activeSurface === "DOCUMENT"
                          ? "bg-stone-900 text-white border-stone-900"
                          : "bg-stone-50 text-stone-800 border-stone-200 hover:bg-stone-100",
                      )}
                    >
                      <span className="font-mono font-bold mr-1.5">
                        {proj.spk_number || proj.id}
                      </span>
                      <span className="text-[11px] opacity-85">{proj.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Hierarchical Project -> WOT Tree */}
            {filteredTreeProjects.length === 0 ? (
              <div className="py-8 text-center text-xs text-stone-500">
                No active manufacturing orders match "{treeSearch}".
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {filteredTreeProjects.map((proj) => {
                  const isExpanded = Boolean(
                    expandedProjectIds[proj.id] || selectedProjectId === proj.id,
                  );
                  const wots = wotsByProjectId[proj.id] || [];
                  const isLoadingThis = loadingWotsProjectId === proj.id;
                  const isPinned = pinnedProjectIds.includes(proj.id);
                  const isProjectDocSelected =
                    activeSurface === "DOCUMENT" &&
                    selectedProjectId === proj.id &&
                    !selectedWotId;

                  return (
                    <div
                      key={proj.id}
                      className={cn(
                        "rounded-xl border p-2.5 space-y-1.5 transition-colors",
                        isProjectDocSelected
                          ? "border-stone-900 bg-stone-50"
                          : "border-stone-200 bg-white hover:border-stone-300",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={(e) => toggleExpandProject(proj.id, e)}
                            aria-label={isExpanded ? "Collapse WOTs" : "Expand WOTs"}
                            className="w-6 h-6 rounded border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 font-mono text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer mt-0.5"
                          >
                            {isExpanded ? "-" : "+"}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              onOpenProjectDocument(proj.id, "");
                              setDrawerOpen(false);
                            }}
                            className="text-left min-w-0 flex-1 cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {proj.bucket === "BLOCKED_NDP" && (
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-rose-600 shrink-0"
                                  title="Blocked NDP"
                                />
                              )}
                              <span className="font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-stone-100 text-stone-800 border border-stone-200">
                                {proj.spk_number || proj.id}
                              </span>
                              <span className="font-mono text-[10.5px] font-semibold text-stone-600">
                                {proj.overall_progress}%
                              </span>
                              {proj.open_issue_count > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-mono text-[10px] font-bold">
                                  {proj.open_issue_count} issue
                                </span>
                              )}
                            </div>
                            <p className="text-xs font-bold text-stone-900 truncate mt-1">
                              {proj.name}
                            </p>
                            <p className="text-[11px] text-stone-500 truncate">
                              {proj.customer_name} · WOT {proj.completed_wot_count}/{proj.wot_count}
                            </p>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onTogglePin(proj.id);
                          }}
                          className={cn(
                            "px-2 py-1 rounded-md border text-[10.5px] font-semibold cursor-pointer shrink-0 transition-colors",
                            isPinned
                              ? "bg-stone-900 text-white border-stone-900"
                              : "bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100 hover:text-stone-900",
                          )}
                        >
                          {isPinned ? "Pinned" : "Pin"}
                        </button>
                      </div>

                      {/* Nested WOT Nodes */}
                      {isExpanded && (
                        <div className="ml-3 pl-3 border-l border-stone-200 space-y-1 pt-1">
                          {isLoadingThis && wots.length === 0 ? (
                            <div className="py-1 text-[11px] text-stone-400">
                              Loading WOT lots...
                            </div>
                          ) : wots.length === 0 ? (
                            <div className="py-1 text-[11px] text-stone-400">
                              No WOT sub-lots generated yet.
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {wots.map((wot) => {
                                const isWotSelected =
                                  activeSurface === "DOCUMENT" &&
                                  selectedProjectId === proj.id &&
                                  selectedWotId === wot.id;
                                return (
                                  <button
                                    key={wot.id}
                                    type="button"
                                    onClick={() => {
                                      onOpenProjectDocument(proj.id, wot.id);
                                      setDrawerOpen(false);
                                    }}
                                    className={cn(
                                      "inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-mono tabular-nums transition-colors cursor-pointer",
                                      isWotSelected
                                        ? "bg-stone-900 text-white border-stone-900 font-semibold"
                                        : "bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100 hover:text-stone-950",
                                    )}
                                  >
                                    <span
                                      className={cn(
                                        "w-1.5 h-1.5 rounded-full shrink-0",
                                        getWotDotClass(wot.status),
                                      )}
                                    />
                                    <span>{wot.display_wot_number}</span>
                                    {wot.open_issue_count > 0 && (
                                      <span className="px-1 rounded bg-amber-100 text-amber-900 text-[9.5px] font-bold">
                                        {wot.open_issue_count}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
