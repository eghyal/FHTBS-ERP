import React from "react";
import {
  ChevronDown,
  CheckCircle2,
  ZoomIn,
  ZoomOut,
  ShieldCheck,
  Grid3X3,
  Search,
  GitCompare,
  Database,
  Ruler,
  ShieldAlert,
  BookOpen,
  MessageSquare,
  GitPullRequest,
  Bookmark,
  Pilcrow,
  ListChecks,
  RefreshCw,
  FileType,
  Focus,
  Link2,
  BookmarkPlus,
  StickyNote,
} from "lucide-react";
import { cn } from "@/utils/format";
import {
  DocBookmark,
  DocMarkupDisplayMode,
  MailMergeSourceRecord,
  TargetDepartment,
  WorkspaceLayoutMode,
} from "@/types/workspace";
import { ERP_DEPARTMENT_OPTIONS } from "@/constants/rbac";
import { DEPARTMENT_ROUTING_CONFIG, SignatureApprovalTier } from "@/features/workspace/components/workspace/studio/studioConfig";
import type { OpenToolbarMenu } from "./RibbonHomeInsertTabs";

interface RibbonReferencesTabProps {
  isEditable: boolean;
  openMenu: OpenToolbarMenu;
  bookmarks: DocBookmark[];
  totalRefsCount: number;
  leftReviewTab: string | null;
  isMergePreview: boolean;
  activeMergeRecord: MailMergeSourceRecord | null;
  isHrFallbackRoute: boolean;
  targetAuthDept: TargetDepartment;
  currentRoleTier: SignatureApprovalTier;
  activeDeptConfig: (typeof DEPARTMENT_ROUTING_CONFIG)[TargetDepartment];
  onSetOpenMenu: React.Dispatch<React.SetStateAction<OpenToolbarMenu>>;
  onQuickInsertByKey: (key: string) => void;
  onRefreshTocBlocks: () => void;
  onAddFootnote: () => void;
  onAddEndnote: () => void;
  onAddBookmark: () => void;
  onInsertCrossReference: (bm: DocBookmark) => void;
  onOpenRefsPanel: () => void;
  onOpenMailMerge: () => void;
  onChangeTargetDepartment: (dept: TargetDepartment) => void;
  onChangeTargetRole: (tier: SignatureApprovalTier) => void;
}

export const RibbonReferencesTab = React.memo(function RibbonReferencesTab({
  isEditable,
  openMenu,
  bookmarks,
  totalRefsCount,
  leftReviewTab,
  isMergePreview,
  activeMergeRecord,
  isHrFallbackRoute,
  targetAuthDept,
  currentRoleTier,
  activeDeptConfig,
  onSetOpenMenu,
  onQuickInsertByKey,
  onRefreshTocBlocks,
  onAddFootnote,
  onAddEndnote,
  onAddBookmark,
  onInsertCrossReference,
  onOpenRefsPanel,
  onOpenMailMerge,
  onChangeTargetDepartment,
  onChangeTargetRole,
}: RibbonReferencesTabProps) {
  return (
    <div className="flex items-center justify-between gap-2 w-full flex-wrap">
      <div className="flex items-center gap-1.5 flex-wrap">
        {isEditable && (
          <>
            <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
              <button
                type="button"
                onClick={() => onQuickInsertByKey("TOC")}
                className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-800 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                title="Insert Auto Table of Contents"
              >
                <ListChecks className="w-3.5 h-3.5" />
                <span>Insert TOC</span>
              </button>
              <button
                type="button"
                onClick={onRefreshTocBlocks}
                className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-700 hover:bg-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                title="Refresh TOC Page Numbers"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Refresh</span>
              </button>
            </div>

            <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
              <button
                type="button"
                onClick={onAddFootnote}
                className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-800 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                title="Attach Footnote to Selected Block"
              >
                <StickyNote className="w-3.5 h-3.5" />
                <span>Footnote</span>
              </button>
              <button
                type="button"
                onClick={onAddEndnote}
                className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-800 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                title="Attach Endnote Citation"
              >
                <FileType className="w-3.5 h-3.5" />
                <span>Endnote</span>
              </button>
            </div>

            <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
              <button
                type="button"
                onClick={onAddBookmark}
                className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-800 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                title="Bookmark Selected Block"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>Bookmark</span>
              </button>

              <div className="relative" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => onSetOpenMenu((m) => (m === "crossref" ? null : "crossref"))}
                  className={cn(
                    "px-2 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                    openMenu === "crossref"
                      ? "bg-stone-900 text-white"
                      : "text-stone-700 hover:bg-white"
                  )}
                  title="Insert Bookmark Cross-Reference"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Cross-Ref</span>
                  <ChevronDown className="w-3 h-3" />
                </button>
                {openMenu === "crossref" && (
                  <div className="absolute left-0 top-full mt-1.5 w-64 bg-white border border-stone-200 rounded-xl shadow-xl p-1.5 z-50 space-y-1">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-stone-400">
                      Insert Cross-Reference ({bookmarks.length})
                    </div>
                    {bookmarks.length === 0 ? (
                      <div className="px-2 py-2 text-[11px] text-stone-500">
                        No bookmarks yet. Select a block and click Bookmark first.
                      </div>
                    ) : (
                      bookmarks.map((bm) => (
                        <button
                          key={bm.id}
                          type="button"
                          onClick={() => {
                            onInsertCrossReference(bm);
                            onSetOpenMenu(null);
                          }}
                          className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-stone-100 text-xs font-semibold text-stone-800 flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate">{bm.label}</span>
                          <span className="text-[10px] font-mono text-stone-400 shrink-0">#{bm.name}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        <button
          type="button"
          onClick={onOpenRefsPanel}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
            leftReviewTab === "REFS"
              ? "bg-stone-900 text-white border-stone-900"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
          )}
        >
          <Bookmark className="w-3.5 h-3.5" />
          <span>Manage Refs</span>
          <span className="font-mono tabular-nums text-[10px] opacity-80">({totalRefsCount})</span>
        </button>

        <button
          type="button"
          onClick={onOpenMailMerge}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
            isMergePreview && activeMergeRecord
              ? "bg-emerald-700 text-white border-emerald-700"
              : "bg-white text-stone-800 border-stone-200 hover:bg-stone-100"
          )}
        >
          <Database className="w-3.5 h-3.5" />
          <span>
            {isMergePreview && activeMergeRecord
              ? `Merge: ${activeMergeRecord.label}`
              : "ERP Mail Merge"}
          </span>
        </button>
      </div>

      <div
        className={cn(
          "flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] ml-auto shrink-0",
          isHrFallbackRoute
            ? "bg-amber-50 border-amber-200 text-amber-900"
            : "bg-stone-100 border-stone-200 text-stone-900"
        )}
      >
        <ShieldCheck
          className={cn(
            "w-3.5 h-3.5 shrink-0",
            isHrFallbackRoute ? "text-amber-600" : "text-stone-700"
          )}
        />
        {isHrFallbackRoute ? (
          <span className="font-bold text-amber-900 whitespace-nowrap">
            Auto-Route: HR (No Signature)
          </span>
        ) : isEditable ? (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="text-stone-500 font-semibold">Route:</span>
            <select
              value={targetAuthDept}
              onChange={(e) => onChangeTargetDepartment(e.target.value as TargetDepartment)}
              className="font-bold text-stone-900 bg-transparent outline-none cursor-pointer"
            >
              {ERP_DEPARTMENT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {targetAuthDept !== "FC" && (
              <>
                <span className="text-stone-400">·</span>
                <select
                  value={currentRoleTier}
                  onChange={(e) => onChangeTargetRole(e.target.value as SignatureApprovalTier)}
                  className="font-bold text-stone-700 bg-transparent outline-none cursor-pointer text-[10.5px]"
                >
                  <option value="SUPERVISOR">Supervisor</option>
                  <option value="MANAGER">Manager</option>
                  <option value="FC">FC</option>
                </select>
              </>
            )}
          </div>
        ) : (
          <span className="font-bold text-stone-900 whitespace-nowrap">
            {activeDeptConfig.deptNameEn} ({currentRoleTier})
          </span>
        )}
      </div>
    </div>
  );
});

interface RibbonReviewTabProps {
  isEditable: boolean;
  isTrackChangesEnabled: boolean;
  pendingTrackCount: number;
  markupDisplayMode: DocMarkupDisplayMode;
  leftReviewTab: string | null;
  openCommentsCount: number;
  showMarginBalloons: boolean;
  findOpen: boolean;
  versionsCount: number;
  preflightErrorCount: number;
  preflightWarningCount: number;
  onToggleTrackChanges: () => void;
  onChangeMarkupDisplayMode: (mode: DocMarkupDisplayMode) => void;
  onAcceptAllTrackedChanges: () => void;
  onRejectAllTrackedChanges: () => void;
  onOpenComments: () => void;
  onToggleMarginBalloons: () => void;
  onToggleFind: () => void;
  onOpenCompareModal: () => void;
  onOpenPreflight: () => void;
}

export const RibbonReviewTab = React.memo(function RibbonReviewTab({
  isEditable,
  isTrackChangesEnabled,
  pendingTrackCount,
  markupDisplayMode,
  leftReviewTab,
  openCommentsCount,
  showMarginBalloons,
  findOpen,
  versionsCount,
  preflightErrorCount,
  preflightWarningCount,
  onToggleTrackChanges,
  onChangeMarkupDisplayMode,
  onAcceptAllTrackedChanges,
  onRejectAllTrackedChanges,
  onOpenComments,
  onToggleMarginBalloons,
  onToggleFind,
  onOpenCompareModal,
  onOpenPreflight,
}: RibbonReviewTabProps) {
  return (
    <div className="flex items-center justify-between gap-2 w-full flex-wrap">
      <div className="flex items-center gap-1.5 flex-wrap">
        {isEditable && (
          <div className="flex items-center gap-1 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
            <button
              type="button"
              onClick={onToggleTrackChanges}
              className={cn(
                "px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                isTrackChangesEnabled ? "bg-amber-600 text-white" : "text-stone-700 hover:bg-white"
              )}
            >
              <GitPullRequest className="w-3.5 h-3.5" />
              <span>Track: {isTrackChangesEnabled ? "ON" : "OFF"}</span>
              {pendingTrackCount > 0 && (
                <span className="font-mono tabular-nums text-[10px] px-1 rounded bg-black/15">
                  {pendingTrackCount}
                </span>
              )}
            </button>

            <select
              value={markupDisplayMode}
              onChange={(e) => onChangeMarkupDisplayMode(e.target.value as DocMarkupDisplayMode)}
              className="px-1.5 py-1 text-[10.5px] font-bold bg-white border border-stone-200 rounded-md text-stone-800 outline-none cursor-pointer"
              title="Inline Redline Markup Display Mode"
            >
              <option value="ALL">All Markup</option>
              <option value="SIMPLE">Simple Markup</option>
              <option value="NONE">No Markup</option>
            </select>

            {pendingTrackCount > 0 && (
              <>
                <button
                  type="button"
                  onClick={onAcceptAllTrackedChanges}
                  className="px-2 py-1 rounded-md text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  Accept All
                </button>
                <button
                  type="button"
                  onClick={onRejectAllTrackedChanges}
                  className="px-2 py-1 rounded-md text-[11px] font-bold text-rose-700 hover:bg-rose-100 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  Reject All
                </button>
              </>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onOpenComments}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
            leftReviewTab === "COMMENTS"
              ? "bg-stone-900 text-white border-stone-900"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
          )}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Comments</span>
          <span className="font-mono tabular-nums text-[10px] opacity-80">
            ({openCommentsCount})
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleMarginBalloons}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
            showMarginBalloons
              ? "bg-stone-900 text-white border-stone-900"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
          )}
          title="Toggle Right-Margin Comment Balloons beside pages"
        >
          <MessageSquare className="w-3 h-3" />
          <span>Balloons</span>
        </button>

        <button
          type="button"
          onClick={onToggleFind}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
            findOpen
              ? "bg-stone-900 text-white border-stone-900"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
          )}
        >
          <Search className="w-3.5 h-3.5" />
          <span>Find</span>
        </button>

        <button
          type="button"
          onClick={onOpenCompareModal}
          disabled={versionsCount === 0}
          className="px-2.5 py-1 rounded-lg border border-stone-200 bg-white text-stone-700 hover:bg-stone-100 disabled:opacity-40 text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title={
            versionsCount === 0
              ? "Save at least one version to compare changes"
              : "Compare Saved Versions"
          }
        >
          <GitCompare className="w-3.5 h-3.5" />
          <span>Diff</span>
          {versionsCount > 0 && (
            <span className="font-mono tabular-nums text-[10px] text-stone-500">
              ({versionsCount})
            </span>
          )}
        </button>
      </div>

      <button
        type="button"
        onClick={onOpenPreflight}
        className={cn(
          "px-2.5 py-1 rounded-lg border text-[11px] font-bold font-mono tabular-nums flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ml-auto",
          preflightErrorCount > 0
            ? "bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100"
            : preflightWarningCount > 0
            ? "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
            : "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100"
        )}
      >
        {preflightErrorCount > 0 ? (
          <ShieldAlert className="w-3.5 h-3.5" />
        ) : (
          <CheckCircle2 className="w-3.5 h-3.5" />
        )}
        <span>
          {preflightErrorCount > 0
            ? `Preflight: ${preflightErrorCount} ERR`
            : preflightWarningCount > 0
            ? `Preflight: ${preflightWarningCount} WARN`
            : "Preflight OK"}
        </span>
      </button>
    </div>
  );
});

interface RibbonViewTabProps {
  layoutMode: WorkspaceLayoutMode;
  showRuler: boolean;
  showFormattingMarks: boolean;
  showGrid: boolean;
  leftReviewTab: string | null;
  zoomLevel: number;
  onSetLayoutMode: (mode: WorkspaceLayoutMode) => void;
  onToggleRuler: () => void;
  onToggleFormattingMarks: () => void;
  onToggleGrid: () => void;
  onOpenOutline: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onZoomIn: () => void;
  onFitZoom: () => void;
}

export const RibbonViewTab = React.memo(function RibbonViewTab({
  layoutMode,
  showRuler,
  showFormattingMarks,
  showGrid,
  leftReviewTab,
  zoomLevel,
  onSetLayoutMode,
  onToggleRuler,
  onToggleFormattingMarks,
  onToggleGrid,
  onOpenOutline,
  onZoomOut,
  onResetZoom,
  onZoomIn,
  onFitZoom,
}: RibbonViewTabProps) {
  return (
    <div className="flex items-center justify-between gap-2 w-full flex-wrap">
      <div className="flex items-center gap-1.5 flex-wrap">
        <div className="flex items-center bg-stone-50 p-0.5 rounded-lg border border-stone-200">
          {(
            [
              { id: "PAGINATED", label: "Print Layout" },
              { id: "CONTINUOUS", label: "Web Continuous" },
              { id: "FOCUS", label: "Focus Mode" },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onSetLayoutMode(m.id)}
              className={cn(
                "px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                layoutMode === m.id ? "bg-stone-900 text-white" : "text-stone-700 hover:bg-white"
              )}
            >
              {m.id === "FOCUS" && <Focus className="w-3 h-3" />}
              <span>{m.label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onToggleRuler}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
            showRuler
              ? "bg-stone-900 text-white border-stone-900"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
          )}
        >
          <Ruler className="w-3.5 h-3.5" />
          <span>Interactive Rulers</span>
        </button>

        <button
          type="button"
          onClick={onToggleFormattingMarks}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
            showFormattingMarks
              ? "bg-stone-900 text-white border-stone-900"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
          )}
          title="Show non-printing paragraph marks (¶), indent badges & break markers"
        >
          <Pilcrow className="w-3.5 h-3.5" />
          <span>Formatting Marks (¶)</span>
        </button>

        <button
          type="button"
          onClick={onToggleGrid}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
            showGrid
              ? "bg-stone-900 text-white border-stone-900"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
          )}
        >
          <Grid3X3 className="w-3.5 h-3.5" />
          <span>Gridlines</span>
        </button>

        <button
          type="button"
          onClick={onOpenOutline}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
            leftReviewTab === "OUTLINE"
              ? "bg-stone-900 text-white border-stone-900"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
          )}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Navigation Pane</span>
        </button>
      </div>

      <div className="flex items-center gap-1 bg-stone-50 p-0.5 rounded-lg border border-stone-200 ml-auto">
        <button
          type="button"
          onClick={onZoomOut}
          className="p-1 hover:bg-white rounded text-stone-600 hover:text-stone-900 cursor-pointer"
          title="Zoom Out"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onResetZoom}
          className="px-2 font-mono tabular-nums text-[11px] font-bold text-stone-800 cursor-pointer"
        >
          {zoomLevel}%
        </button>
        <button
          type="button"
          onClick={onZoomIn}
          className="p-1 hover:bg-white rounded text-stone-600 hover:text-stone-900 cursor-pointer"
          title="Zoom In"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onFitZoom}
          className="px-2 py-0.5 rounded text-[10.5px] font-bold text-stone-700 hover:bg-white cursor-pointer"
        >
          Fit
        </button>
      </div>
    </div>
  );
});
