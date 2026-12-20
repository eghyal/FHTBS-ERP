import React from "react";
import { AlignCenter, Plus } from "lucide-react";
import { cn } from "@/utils/format";
import {
  DocBlock,
  DocCommentThread,
  DocFootnote,
  DocMarkupDisplayMode,
  DocPageSetup,
  DocTrackedChange,
} from "@/types/workspace";
import type { AutoTocEntry } from "@/services/documentExportService";
import type { DragGuideState, DragState, LibraryItem, ResizeState } from "@/features/workspace/components/workspace/studio/studioConfig";
import {
  InlineHeaderFooterEditor,
  MarginCommentBalloons,
  PageFootnotesArea,
  DocumentEndnotesSection,
} from "@/features/workspace/components/workspace/studio/DocumentCanvasWidgets";
import { StudioBlockCard } from "./StudioBlockCard";

export interface StudioSheetRendererProps {
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  isContinuous?: boolean;
  sheetRef?: React.RefObject<HTMLDivElement | null>;
  blocksContainerRef?: React.RefObject<HTMLDivElement | null>;
  bodyBlocks: DocBlock[];
  footerBlocks: DocBlock[];
  balloonPageBlocks: DocBlock[];
  pageFootnotes: DocFootnote[];
  endnotes: DocFootnote[];
  displayBlocks: DocBlock[];
  firstFooterIdx: number;
  widthPx: number;
  heightPx: number;
  sheetPaddingStyle: React.CSSProperties;
  activeSetup: DocPageSetup;
  docTitle: string;
  effectiveDocCode: string;
  department: string;
  serverVersion: number;
  isEditable: boolean;
  isFocus: boolean;
  showGrid: boolean;
  showMarginBalloons: boolean;
  showFormattingMarks: boolean;
  markupDisplayMode: DocMarkupDisplayMode;
  editingHeaderFooter: "HEADER" | "FOOTER" | null;
  watermarkLabel: string;
  isMultiColumn: boolean;
  alignGuides: DragGuideState | null;
  selectedBlockId: string | null;
  dragging: DragState | null;
  resizing: ResizeState | null;
  liveDimensions: { width: number; height: number } | null;
  dragBlockId: string | null;
  dropIndicator: { id: string; pos: "before" | "after" } | null;
  comments: DocCommentThread[];
  trackedChanges: DocTrackedChange[];
  footnotes: DocFootnote[];
  findOpen: boolean;
  findMatches: Array<{ blockId: string }>;
  activeFindMatchBlockId?: string | null;
  tocEntries: AutoTocEntry[];
  equationNumberMap: Map<string, number>;
  approvedByName?: string;
  createdByName?: string;
  isApproved?: boolean;
  documentId: string | null;
  docType: string;
  isId: boolean;
  isMergePreview: boolean;
  blocksRef: React.MutableRefObject<DocBlock[]>;
  onSelectPage?: (pageNumber: number) => void;
  onSetEditingHeaderFooter: (zone: "HEADER" | "FOOTER" | null) => void;
  onUpdatePageSetup: (patch: Partial<DocPageSetup>) => void;
  onRegisterBlockHeight: (blockId: string, heightPx: number) => void;
  onSelectBlock: (id: string) => void;
  onSetQuickInsertIndex: (idx: number) => void;
  onSetLeftReviewTab: (tab: "PAGES" | "OUTLINE" | "REFS" | "COMMENTS" | "CHANGES" | "PREFLIGHT") => void;
  onSetDragBlockId: (id: string | null) => void;
  onSetDropIndicator: (val: { id: string; pos: "before" | "after" } | null) => void;
  onInsertBlock: (item: LibraryItem, atIndex?: number | null) => void;
  onReorderBlock: (dragId: string, targetId: string, pos: "before" | "after") => void;
  onStartDrag: (e: React.MouseEvent, blockId: string) => void;
  onStartResize: (e: React.MouseEvent, blockId: string, handle: "se" | "e" | "s") => void;
  onDeleteBlock: (id: string) => void;
  onUpdateBlock: (id: string, updates: Partial<DocBlock>) => void;
  onResetBlockPosition: (id: string) => void;
  onMoveBlock: (id: string, direction: "UP" | "DOWN") => void;
  onDuplicateBlock: (id: string) => void;
  onTableColResizeStart: (e: React.MouseEvent, blockId: string, colIndex: number, currentWidth: number) => void;
  onTableRowResizeStart: (e: React.MouseEvent, blockId: string, rowIndex: number, currentHeight: number) => void;
  onJumpToBlock: (blockId: string) => void;
  onRefreshToc: () => void;
  onAcceptTrackedChange: (changeId: string) => void;
  onRejectTrackedChange: (changeId: string) => void;
  onUpdateFootnote: (id: string, text: string) => void;
  onDeleteFootnote: (id: string) => void;
  onUpdateEndnote: (id: string, text: string) => void;
  onDeleteEndnote: (id: string) => void;
  onReplyComment: (commentId: string, content: string) => void;
  onToggleResolveComment: (commentId: string) => void;
  onDeleteComment: (commentId: string) => void;
}

export const StudioSheetRenderer = React.memo(function StudioSheetRenderer({
  pageNumber,
  totalPages,
  isFirstPage,
  isLastPage,
  isContinuous = false,
  sheetRef,
  blocksContainerRef,
  bodyBlocks,
  footerBlocks,
  balloonPageBlocks,
  pageFootnotes,
  endnotes,
  displayBlocks,
  firstFooterIdx,
  widthPx,
  heightPx,
  sheetPaddingStyle,
  activeSetup,
  docTitle,
  effectiveDocCode,
  department,
  serverVersion,
  isEditable,
  isFocus,
  showGrid,
  showMarginBalloons,
  showFormattingMarks,
  markupDisplayMode,
  editingHeaderFooter,
  watermarkLabel,
  isMultiColumn,
  alignGuides,
  selectedBlockId,
  dragging,
  resizing,
  liveDimensions,
  dragBlockId,
  dropIndicator,
  comments,
  trackedChanges,
  footnotes,
  findOpen,
  findMatches,
  activeFindMatchBlockId,
  tocEntries,
  equationNumberMap,
  approvedByName,
  createdByName,
  isApproved,
  documentId,
  docType,
  isId,
  isMergePreview,
  blocksRef,
  onSelectPage,
  onSetEditingHeaderFooter,
  onUpdatePageSetup,
  onRegisterBlockHeight,
  onSelectBlock,
  onSetQuickInsertIndex,
  onSetLeftReviewTab,
  onSetDragBlockId,
  onSetDropIndicator,
  onInsertBlock,
  onReorderBlock,
  onStartDrag,
  onStartResize,
  onDeleteBlock,
  onUpdateBlock,
  onResetBlockPosition,
  onMoveBlock,
  onDuplicateBlock,
  onTableColResizeStart,
  onTableRowResizeStart,
  onJumpToBlock,
  onRefreshToc,
  onAcceptTrackedChange,
  onRejectTrackedChange,
  onUpdateFootnote,
  onDeleteFootnote,
  onUpdateEndnote,
  onDeleteEndnote,
  onReplyComment,
  onToggleResolveComment,
  onDeleteComment,
}: StudioSheetRendererProps) {
  const anyDraggingOrResizing = Boolean(dragging || resizing);

  const renderBlockList = (list: DocBlock[], showGapBefore: boolean) =>
    list.map((block) => {
      const globalIdx = displayBlocks.findIndex((b) => b.id === block.id);
      const idx = globalIdx >= 0 ? globalIdx : 0;
      const openCommentsCount = comments.filter((c) => c.blockId === block.id && !c.resolved).length;
      const pendingTrackChangesForBlock = trackedChanges.filter(
        (c) => c.blockId === block.id && c.status === "PENDING"
      );
      const blockFootnotes = footnotes.filter((fn) => fn.referenceBlockId === block.id);
      const blockEndnotes = endnotes.filter((en) => en.referenceBlockId === block.id);
      const isActiveFindHit = activeFindMatchBlockId === block.id;
      const hasAnyFindHit = findOpen && findMatches.some((m) => m.blockId === block.id);

      return (
        <StudioBlockCard
          key={block.id}
          block={block}
          idx={idx}
          showGapBefore={showGapBefore}
          totalBlocksCount={displayBlocks.length}
          firstFooterIdx={firstFooterIdx}
          isId={isId}
          isEditable={isEditable}
          isSelected={selectedBlockId === block.id}
          isMultiColumn={isMultiColumn}
          showGrid={showGrid}
          showFormattingMarks={showFormattingMarks}
          markupDisplayMode={markupDisplayMode}
          isMergePreview={isMergePreview}
          isApproved={isApproved}
          documentId={documentId}
          effectiveDocCode={effectiveDocCode}
          docType={docType}
          department={department}
          equationNumber={equationNumberMap.get(block.id)}
          approvedByName={approvedByName}
          createdByName={createdByName}
          isDraggingThis={dragging?.blockId === block.id}
          isResizingThis={resizing?.blockId === block.id}
          anyDraggingOrResizing={anyDraggingOrResizing}
          liveDimensions={resizing?.blockId === block.id ? liveDimensions : null}
          dragBlockId={dragBlockId}
          dropPos={dropIndicator?.id === block.id ? dropIndicator.pos : null}
          openCommentsCount={openCommentsCount}
          pendingTrackChangesForBlock={pendingTrackChangesForBlock}
          blockFootnotes={blockFootnotes}
          blockEndnotes={blockEndnotes}
          isActiveFindHit={isActiveFindHit}
          hasAnyFindHit={hasAnyFindHit}
          tocEntries={tocEntries}
          blocksRef={blocksRef}
          onRegisterBlockHeight={onRegisterBlockHeight}
          onSelectBlock={onSelectBlock}
          onSetQuickInsertIndex={onSetQuickInsertIndex}
          onSetLeftReviewTab={onSetLeftReviewTab}
          onSetDragBlockId={onSetDragBlockId}
          onSetDropIndicator={onSetDropIndicator}
          onInsertBlock={onInsertBlock}
          onReorderBlock={onReorderBlock}
          onStartDrag={onStartDrag}
          onStartResize={onStartResize}
          onDeleteBlock={onDeleteBlock}
          onUpdateBlock={onUpdateBlock}
          onResetBlockPosition={onResetBlockPosition}
          onMoveBlock={onMoveBlock}
          onDuplicateBlock={onDuplicateBlock}
          onTableColResizeStart={onTableColResizeStart}
          onTableRowResizeStart={onTableRowResizeStart}
          onJumpToBlock={onJumpToBlock}
          onRefreshToc={onRefreshToc}
          onAcceptTrackedChange={onAcceptTrackedChange}
          onRejectTrackedChange={onRejectTrackedChange}
        />
      );
    });

  return (
    <div className="flex items-start gap-4">
      <div
        ref={sheetRef}
        data-studio-page={isContinuous ? undefined : pageNumber}
        onClick={onSelectPage ? () => onSelectPage(pageNumber) : undefined}
        style={{
          width: `${widthPx}px`,
          minHeight: `${heightPx}px`,
          ...sheetPaddingStyle,
        }}
        className={cn(
          "studio-sheet bg-white shadow-xl rounded-xl border border-stone-300 relative print:shadow-none print:border-none z-0 shrink-0 flex flex-col box-border",
          !isContinuous && "scroll-mt-6 print:rounded-none",
          activeSetup.pageBorder && "ring-2 ring-inset ring-stone-800/80"
        )}
      >
        {/* Sheet Overlays (Watermark + Snap Grid) */}
        {watermarkLabel && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-0 overflow-hidden rounded-xl print:rounded-none">
            <div className="text-[140px] font-black text-stone-900 opacity-[0.03] select-none rotate-[-45deg] tracking-widest uppercase">
              {watermarkLabel}
            </div>
          </div>
        )}
        {showGrid && isEditable && !isFocus && (
          <div className="absolute inset-0 pointer-events-none rounded-xl overflow-hidden z-0 opacity-40 print:hidden">
            <svg className="w-full h-full" width="100%" height="100%">
              <defs>
                <pattern id={`smallGrid-${pageNumber}`} width="10" height="10" patternUnits="userSpaceOnUse">
                  <path d="M 10 0 L 0 0 0 10" fill="none" stroke="#cbd5e1" strokeWidth="0.5" strokeDasharray="1,2" />
                </pattern>
                <pattern id={`grid-${pageNumber}`} width="50" height="50" patternUnits="userSpaceOnUse">
                  <rect width="50" height="50" fill={`url(#smallGrid-${pageNumber})`} />
                  <path d="M 50 0 L 0 0 0 50" fill="none" stroke="#94a3b8" strokeWidth="0.8" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill={`url(#grid-${pageNumber})`} />
            </svg>
          </div>
        )}

        {/* Inline 3-Column Running Header */}
        <div className="relative z-10 shrink-0">
          <InlineHeaderFooterEditor
            zone="HEADER"
            pageSetup={activeSetup}
            pageNumber={pageNumber}
            totalPages={totalPages}
            docTitle={docTitle}
            docCode={effectiveDocCode}
            department={department}
            version={serverVersion}
            isEditing={isEditable && editingHeaderFooter === "HEADER"}
            onStartEdit={() => isEditable && onSetEditingHeaderFooter("HEADER")}
            onCloseEdit={() => onSetEditingHeaderFooter(null)}
            onUpdatePageSetup={onUpdatePageSetup}
          />
        </div>

        {/* Body Blocks Container */}
        <div
          ref={isFirstPage ? blocksContainerRef : undefined}
          style={
            isMultiColumn
              ? {
                  columnCount: activeSetup.columnsCount || 1,
                  columnGap: `${activeSetup.columnGapMm ?? 8}mm`,
                }
              : undefined
          }
          className={cn(
            "flex-1 relative z-10 w-full",
            isMultiColumn ? "block space-y-4" : "flex flex-col gap-6"
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {isFirstPage && (
            <>
              {alignGuides?.vertical && (
                <div
                  className="absolute -top-12 -bottom-12 pointer-events-none z-50 transition-all duration-75"
                  style={{ left: `${alignGuides.vertical.x}px` }}
                >
                  <div className="w-[2px] h-full bg-stone-900 shadow-[0_0_10px_rgba(28,25,23,0.5)]" />
                  <div className="absolute top-3 -translate-x-1/2 bg-stone-900 text-white font-mono text-[10px] font-black px-2.5 py-1 rounded-md shadow-xl flex items-center gap-1.5 whitespace-nowrap z-50">
                    <AlignCenter className="w-3 h-3 text-amber-300" />
                    <span>{alignGuides.vertical.label}</span>
                  </div>
                </div>
              )}
              {alignGuides?.horizontal && (
                <div
                  className="absolute -left-12 -right-12 pointer-events-none z-50 transition-all duration-75"
                  style={{ top: `${alignGuides.horizontal.y}px` }}
                >
                  <div className="h-[2px] w-full bg-stone-900 shadow-[0_0_10px_rgba(28,25,23,0.5)]" />
                  <div className="absolute left-4 -translate-y-1/2 bg-stone-900 text-white font-mono text-[10px] font-black px-2.5 py-1 rounded-md shadow-xl flex items-center gap-1.5 whitespace-nowrap z-50">
                    <AlignCenter className="w-3 h-3 text-amber-300 rotate-90" />
                    <span>{alignGuides.horizontal.label}</span>
                  </div>
                </div>
              )}
            </>
          )}

          {renderBlockList(bodyBlocks, true)}

          {isLastPage && isEditable && displayBlocks.length > 0 && (
            <div className="absolute -bottom-5 inset-x-0 h-4 group/gap z-20 flex items-center justify-center print:hidden">
              <div className="absolute inset-x-8 top-1/2 h-px bg-stone-400 opacity-0 group-hover/gap:opacity-100 transition-opacity" />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSetQuickInsertIndex(firstFooterIdx >= 0 ? firstFooterIdx : displayBlocks.length);
                }}
                className="relative opacity-0 group-hover/gap:opacity-100 transition-opacity w-5 h-5 rounded-full bg-stone-900 text-white flex items-center justify-center shadow-md hover:scale-110 cursor-pointer"
                title={isId ? "Sisipkan blok di akhir" : "Insert block at end"}
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {/* Page-bottom Footnotes & Final-page Endnotes */}
        <div className="relative z-10 shrink-0">
          <PageFootnotesArea
            footnotes={pageFootnotes}
            onSelectBlock={onJumpToBlock}
            onUpdateFootnote={onUpdateFootnote}
            onDeleteFootnote={onDeleteFootnote}
          />
          {isLastPage && (
            <DocumentEndnotesSection
              endnotes={endnotes}
              onSelectBlock={onJumpToBlock}
              onUpdateEndnote={onUpdateEndnote}
              onDeleteEndnote={onDeleteEndnote}
            />
          )}
        </div>

        {/* Pinned Footer Blocks */}
        {footerBlocks.length > 0 && (
          <div
            className="mt-4 pt-3 flex flex-col gap-3 relative z-10 w-full shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {renderBlockList(footerBlocks, false)}
          </div>
        )}

        {/* Inline 3-Column Running Footer */}
        <div className="relative z-10 shrink-0 mt-auto">
          <InlineHeaderFooterEditor
            zone="FOOTER"
            pageSetup={activeSetup}
            pageNumber={pageNumber}
            totalPages={totalPages}
            docTitle={docTitle}
            docCode={effectiveDocCode}
            department={department}
            version={serverVersion}
            isEditing={isEditable && editingHeaderFooter === "FOOTER"}
            onStartEdit={() => isEditable && onSetEditingHeaderFooter("FOOTER")}
            onCloseEdit={() => onSetEditingHeaderFooter(null)}
            onUpdatePageSetup={onUpdatePageSetup}
          />
        </div>
      </div>

      {/* Anchored Right-Margin Comment Balloons */}
      {showMarginBalloons && !isFocus && (
        <MarginCommentBalloons
          pageBlocks={balloonPageBlocks}
          comments={comments}
          selectedBlockId={selectedBlockId}
          onSelectBlock={onJumpToBlock}
          onReplyComment={onReplyComment}
          onToggleResolveComment={onToggleResolveComment}
          onDeleteComment={onDeleteComment}
        />
      )}
    </div>
  );
});
