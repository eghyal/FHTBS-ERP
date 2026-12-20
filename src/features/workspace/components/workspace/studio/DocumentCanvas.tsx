import React, { useMemo, useEffect, useCallback } from "react";
import { cn } from "@/utils/format";
import { DocBlock } from "@/types/workspace";
import {
  LIB_DRAG_MIME,
  LIBRARY_ITEMS,
  getPaperDimensions,
} from "./studioConfig";
import {
  mmToPx,
  DEFAULT_PAGE_SETUP,
} from "@/services/documentExportService";
import { getWordcraftTheme } from "@/services/documentThemes";
import type { CanvaStudioState } from "./useStudioState";
import {
  InteractiveHorizontalRuler,
  InteractiveVerticalRuler,
} from "./DocumentRulers";
import { StudioSheetRenderer } from "@/features/workspace/components/workspace/studio/canvas/StudioSheetRenderer";

const isFooterBlock = (b: DocBlock) =>
  b.type === "FOOTER" || b.type === "FOOTER_BLOCK";

export const StudioCanvas = React.memo(function StudioCanvas({
  state,
}: {
  state: CanvaStudioState;
}) {
  const {
    isId,
    documentId,
    documentCode,
    docTitle,
    docType,
    isApproved,
    department,
    layoutPreset,
    zoomLevel,
    showGrid,
    isEditable,
    scrollRef,
    sheetRef,
    blocksContainerRef,
    alignGuides,
    blocksRef,
    selectedBlockId,
    selectedBlock,
    setSelectedBlockId,
    setQuickInsertIndex,
    insertBlock,
    dragging,
    resizing,
    liveDimensions,
    dragBlockId,
    setDragBlockId,
    dropIndicator,
    setDropIndicator,
    reorderBlock,
    handleStartDrag,
    handleStartResize,
    deleteBlock,
    updateBlock,
    resetBlockPosition,
    moveBlock,
    duplicateBlock,
    handleTableColResizeStart,
    handleTableRowResizeStart,
    displayBlocks,
    paginatedPages,
    pageSetup,
    updatePageSetup,
    layoutMode,
    setLayoutMode,
    showRuler,
    comments,
    replyToComment,
    toggleResolveComment,
    deleteCommentThread,
    trackedChanges,
    acceptTrackedChange,
    rejectTrackedChange,
    findOpen,
    findMatches,
    activeMatchIndex,
    setLeftReviewTab,
    registerBlockHeight,
    setActivePageNumber,
    lastPageJumpAtRef,
    isMergePreview,
    activeMergeRecord,
    setIsMergePreview,
    showFormattingMarks,
    markupDisplayMode,
    showMarginBalloons,
    editingHeaderFooter,
    setEditingHeaderFooter,
    footnotes,
    updateFootnote,
    deleteFootnote,
    endnotes,
    updateEndnote,
    deleteEndnote,
    tocEntries,
    jumpToBlock,
    refreshTocBlocks,
    serverVersion,
  } = state;

  const activeSetup = pageSetup || DEFAULT_PAGE_SETUP;
  const activeTheme = useMemo(
    () => getWordcraftTheme(activeSetup.themeId),
    [activeSetup.themeId]
  );

  const equationNumberMap = useMemo(() => {
    const map = new Map<string, number>();
    let seq = 0;
    for (const b of displayBlocks) {
      if (b.type === "EQUATION" && b.equationNumbered !== false) {
        seq += 1;
        map.set(b.id, seq);
      }
    }
    return map;
  }, [displayBlocks]);

  const effectiveDocCode = useMemo(() => {
    const headerBlock = displayBlocks.find(
      (b) => b.type === "HEADER" || b.type === "heading"
    );
    const headerRef = headerBlock?.content
      ? headerBlock.content.replace(/^(NO\.?|REF\.?|NOMOR)\s*[:.]?\s*/i, "").trim()
      : "";
    return (
      documentCode ||
      headerRef ||
      documentId ||
      `DOC/ERP/${new Date().getFullYear()}`
    );
  }, [displayBlocks, documentCode, documentId]);

  const firstFooterIdx = useMemo(
    () => displayBlocks.findIndex(isFooterBlock),
    [displayBlocks]
  );

  const customWidthMm = (state as { customWidthMm?: number }).customWidthMm;
  const customHeightMm = (state as { customHeightMm?: number }).customHeightMm;
  const paperDims = useMemo(
    () => getPaperDimensions(layoutPreset, customWidthMm, customHeightMm),
    [layoutPreset, customWidthMm, customHeightMm]
  );

  const activeFindMatch =
    findOpen && findMatches.length > 0 ? findMatches[activeMatchIndex] : null;
  const watermarkLabel = !isApproved ? "DRAFT" : activeSetup.watermarkText || "";
  const isFocus = layoutMode === "FOCUS";
  const showRulersNow = showRuler && !isFocus;
  const isMultiColumn = (activeSetup.columnsCount || 1) > 1;

  const sheetPaddingStyle = useMemo<React.CSSProperties>(
    () => ({
      paddingTop: `${mmToPx(activeSetup.marginTopMm)}px`,
      paddingRight: `${mmToPx(activeSetup.marginRightMm)}px`,
      paddingBottom: `${mmToPx(activeSetup.marginBottomMm)}px`,
      paddingLeft: `${mmToPx(activeSetup.marginLeftMm)}px`,
      fontFamily: activeTheme.bodyFont,
      color: activeTheme.inkColor,
    }),
    [
      activeSetup.marginTopMm,
      activeSetup.marginRightMm,
      activeSetup.marginBottomMm,
      activeSetup.marginLeftMm,
      activeTheme.bodyFont,
      activeTheme.inkColor,
    ]
  );

  const handleRulerChangeMargins = useCallback(
    (patch: Partial<typeof activeSetup>) => {
      if (isEditable) updatePageSetup(patch);
    },
    [isEditable, updatePageSetup]
  );

  const handleRulerChangeBlockIndent = useMemo(
    () =>
      isEditable && selectedBlock
        ? (patch: Partial<DocBlock>) => updateBlock(selectedBlock.id, patch)
        : undefined,
    [isEditable, selectedBlock, updateBlock]
  );

  const handleRulerChangeTabStops = useMemo(
    () =>
      isEditable
        ? (stopsMm: number[]) => updatePageSetup({ tabStopsMm: stopsMm })
        : undefined,
    [isEditable, updatePageSetup]
  );

  const continuousBodyBlocks = useMemo(
    () => displayBlocks.filter((b) => !isFooterBlock(b)),
    [displayBlocks]
  );
  const continuousFooterBlocks = useMemo(
    () => displayBlocks.filter(isFooterBlock),
    [displayBlocks]
  );

  // Sync activePageNumber smoothly as the user scrolls paginated sheets
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || layoutMode !== "PAGINATED" || paginatedPages.length <= 1) return;

    let rafId = 0;
    const syncVisiblePage = () => {
      if (Date.now() - (lastPageJumpAtRef?.current || 0) < 650) return;
      const containerRect = scroller.getBoundingClientRect();
      const targetLineY = containerRect.top + Math.min(220, containerRect.height * 0.35);
      const sheetEls = scroller.querySelectorAll<HTMLElement>("[data-studio-page]");
      let bestPage = 1;
      let bestDist = Infinity;
      sheetEls.forEach((el) => {
        const pageNum = Number(el.getAttribute("data-studio-page"));
        if (!pageNum) return;
        const rect = el.getBoundingClientRect();
        const dist =
          targetLineY >= rect.top && targetLineY <= rect.bottom
            ? 0
            : Math.min(Math.abs(rect.top - targetLineY), Math.abs(rect.bottom - targetLineY));
        if (dist < bestDist) {
          bestDist = dist;
          bestPage = pageNum;
        }
      });
      setActivePageNumber((prev) => (prev === bestPage ? prev : bestPage));
    };

    const onScroll = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(syncVisiblePage);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [scrollRef, layoutMode, paginatedPages.length, setActivePageNumber, lastPageJumpAtRef]);

  const approvedByName =
    (state as { approvedByName?: string; approvedBy?: string }).approvedByName ||
    (state as { approvedBy?: string }).approvedBy;
  const createdByName =
    (state as { createdByName?: string; createdBy?: string }).createdByName ||
    (state as { createdBy?: string }).createdBy;

  return (
    <main
      ref={scrollRef}
      onClick={() => {
        setSelectedBlockId(null);
        setQuickInsertIndex(null);
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(LIB_DRAG_MIME)) e.preventDefault();
      }}
      onDrop={(e) => {
        const key = e.dataTransfer.getData(LIB_DRAG_MIME);
        if (key) {
          e.preventDefault();
          const item = LIBRARY_ITEMS.find((i) => i.key === key);
          if (item) insertBlock(item, null);
        }
      }}
      className={cn(
        "studio-canvas-scroll flex-1 overflow-auto p-4 sm:p-8 flex flex-col items-center custom-scrollbar",
        isFocus
          ? "bg-stone-100"
          : "bg-stone-200/70 bg-[radial-gradient(#d6d3d1_1px,transparent_1px)] [background-size:16px_16px]"
      )}
    >
      {/* Floating Focus Mode Exit Bar */}
      {isFocus && (
        <div
          onClick={(e) => e.stopPropagation()}
          data-export-ignore="true"
          className="mb-4 px-3.5 py-1.5 rounded-full bg-stone-900/95 text-white text-xs flex items-center gap-3 shadow-lg print:hidden"
        >
          <span className="font-semibold text-stone-200 truncate max-w-[240px]">
            Focus Mode · {docTitle}
          </span>
          <button
            type="button"
            onClick={() => setLayoutMode("PAGINATED")}
            className="px-2.5 py-0.5 rounded-full bg-white text-stone-900 hover:bg-stone-200 text-[11px] font-bold cursor-pointer whitespace-nowrap"
          >
            Exit Focus
          </button>
        </div>
      )}

      {/* Live Mail Merge Preview Banner */}
      {isMergePreview && activeMergeRecord && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mb-4 px-3.5 py-2 rounded-xl bg-emerald-900 text-white text-xs flex items-center gap-3 shadow-md print:hidden"
        >
          <span className="font-bold">
            Live Merge Preview: {activeMergeRecord.label}
          </span>
          <button
            type="button"
            onClick={() => setIsMergePreview(false)}
            className="px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 text-[11px] font-bold cursor-pointer"
          >
            Exit Preview
          </button>
        </div>
      )}

      <div
        style={{
          transform: `scale(${zoomLevel / 100})`,
          transformOrigin: "top center",
          transition: "transform 0.15s ease-out",
        }}
        className="flex flex-col items-center shrink-0"
      >
        {showRulersNow && (
          <div className="flex items-center mb-1.5 pl-6 self-start print:hidden">
            <InteractiveHorizontalRuler
              widthPx={paperDims.widthPx}
              widthMm={paperDims.widthMm}
              pageSetup={activeSetup}
              activeBlockIndentLeftMm={selectedBlock?.indentLeftMm || 0}
              activeBlockFirstLineIndentMm={selectedBlock?.firstLineIndentMm || 0}
              hasActiveBlock={Boolean(isEditable && selectedBlock && !selectedBlock.isLocked)}
              onChangeMargins={handleRulerChangeMargins}
              onChangeBlockIndent={handleRulerChangeBlockIndent}
              onChangeTabStops={handleRulerChangeTabStops}
            />
          </div>
        )}

        <div className="flex items-start gap-1.5">
          {showRulersNow && (
            <div className="print:hidden">
              <InteractiveVerticalRuler
                heightPx={paperDims.heightPx}
                heightMm={paperDims.heightMm}
                pageSetup={activeSetup}
                onChangeMargins={handleRulerChangeMargins}
              />
            </div>
          )}

          {layoutMode === "PAGINATED" ? (
            <div ref={sheetRef} className="flex flex-col gap-6 items-start">
              {paginatedPages.map((page, pIdx) => {
                const isLastPage = pIdx === paginatedPages.length - 1;
                const pageBodyBlocks = page.blocks.filter((b) => !isFooterBlock(b));
                const pageFooterBlocks = page.blocks.filter(isFooterBlock);
                const pageBlockIds = new Set(page.blocks.map((b) => b.id));
                const pageFootnotes = footnotes.filter((fn) =>
                  pageBlockIds.has(fn.referenceBlockId)
                );
                return (
                  <StudioSheetRenderer
                    key={page.pageNumber}
                    pageNumber={page.pageNumber}
                    totalPages={paginatedPages.length}
                    isFirstPage={pIdx === 0}
                    isLastPage={isLastPage}
                    blocksContainerRef={blocksContainerRef}
                    bodyBlocks={pageBodyBlocks}
                    footerBlocks={pageFooterBlocks}
                    balloonPageBlocks={page.blocks}
                    pageFootnotes={pageFootnotes}
                    endnotes={endnotes}
                    displayBlocks={displayBlocks}
                    firstFooterIdx={firstFooterIdx}
                    widthPx={paperDims.widthPx}
                    heightPx={paperDims.heightPx}
                    sheetPaddingStyle={sheetPaddingStyle}
                    activeSetup={activeSetup}
                    docTitle={docTitle}
                    effectiveDocCode={effectiveDocCode}
                    department={department}
                    serverVersion={serverVersion}
                    isEditable={isEditable}
                    isFocus={isFocus}
                    showGrid={showGrid}
                    showMarginBalloons={showMarginBalloons}
                    showFormattingMarks={showFormattingMarks}
                    markupDisplayMode={markupDisplayMode}
                    editingHeaderFooter={editingHeaderFooter}
                    watermarkLabel={watermarkLabel}
                    isMultiColumn={isMultiColumn}
                    alignGuides={alignGuides}
                    selectedBlockId={selectedBlockId}
                    dragging={dragging}
                    resizing={resizing}
                    liveDimensions={liveDimensions}
                    dragBlockId={dragBlockId}
                    dropIndicator={dropIndicator}
                    comments={comments}
                    trackedChanges={trackedChanges}
                    footnotes={footnotes}
                    findOpen={findOpen}
                    findMatches={findMatches}
                    activeFindMatchBlockId={activeFindMatch?.blockId}
                    tocEntries={tocEntries}
                    equationNumberMap={equationNumberMap}
                    approvedByName={approvedByName}
                    createdByName={createdByName}
                    isApproved={isApproved}
                    documentId={documentId}
                    docType={docType}
                    isId={isId}
                    isMergePreview={isMergePreview}
                    blocksRef={blocksRef}
                    onSelectPage={setActivePageNumber}
                    onSetEditingHeaderFooter={setEditingHeaderFooter}
                    onUpdatePageSetup={updatePageSetup}
                    onRegisterBlockHeight={registerBlockHeight}
                    onSelectBlock={setSelectedBlockId}
                    onSetQuickInsertIndex={setQuickInsertIndex}
                    onSetLeftReviewTab={setLeftReviewTab}
                    onSetDragBlockId={setDragBlockId}
                    onSetDropIndicator={setDropIndicator}
                    onInsertBlock={insertBlock}
                    onReorderBlock={reorderBlock}
                    onStartDrag={handleStartDrag}
                    onStartResize={handleStartResize}
                    onDeleteBlock={deleteBlock}
                    onUpdateBlock={updateBlock}
                    onResetBlockPosition={resetBlockPosition}
                    onMoveBlock={moveBlock}
                    onDuplicateBlock={duplicateBlock}
                    onTableColResizeStart={handleTableColResizeStart}
                    onTableRowResizeStart={handleTableRowResizeStart}
                    onJumpToBlock={jumpToBlock}
                    onRefreshToc={refreshTocBlocks}
                    onAcceptTrackedChange={acceptTrackedChange}
                    onRejectTrackedChange={rejectTrackedChange}
                    onUpdateFootnote={updateFootnote}
                    onDeleteFootnote={deleteFootnote}
                    onUpdateEndnote={updateEndnote}
                    onDeleteEndnote={deleteEndnote}
                    onReplyComment={replyToComment}
                    onToggleResolveComment={toggleResolveComment}
                    onDeleteComment={deleteCommentThread}
                  />
                );
              })}
            </div>
          ) : (
            <StudioSheetRenderer
              pageNumber={1}
              totalPages={paginatedPages.length}
              isFirstPage={true}
              isLastPage={true}
              isContinuous={true}
              sheetRef={sheetRef}
              blocksContainerRef={blocksContainerRef}
              bodyBlocks={continuousBodyBlocks}
              footerBlocks={continuousFooterBlocks}
              balloonPageBlocks={displayBlocks}
              pageFootnotes={footnotes}
              endnotes={endnotes}
              displayBlocks={displayBlocks}
              firstFooterIdx={firstFooterIdx}
              widthPx={paperDims.widthPx}
              heightPx={paperDims.heightPx}
              sheetPaddingStyle={sheetPaddingStyle}
              activeSetup={activeSetup}
              docTitle={docTitle}
              effectiveDocCode={effectiveDocCode}
              department={department}
              serverVersion={serverVersion}
              isEditable={isEditable}
              isFocus={isFocus}
              showGrid={showGrid}
              showMarginBalloons={showMarginBalloons}
              showFormattingMarks={showFormattingMarks}
              markupDisplayMode={markupDisplayMode}
              editingHeaderFooter={editingHeaderFooter}
              watermarkLabel={watermarkLabel}
              isMultiColumn={isMultiColumn}
              alignGuides={alignGuides}
              selectedBlockId={selectedBlockId}
              dragging={dragging}
              resizing={resizing}
              liveDimensions={liveDimensions}
              dragBlockId={dragBlockId}
              dropIndicator={dropIndicator}
              comments={comments}
              trackedChanges={trackedChanges}
              footnotes={footnotes}
              findOpen={findOpen}
              findMatches={findMatches}
              activeFindMatchBlockId={activeFindMatch?.blockId}
              tocEntries={tocEntries}
              equationNumberMap={equationNumberMap}
              approvedByName={approvedByName}
              createdByName={createdByName}
              isApproved={isApproved}
              documentId={documentId}
              docType={docType}
              isId={isId}
              isMergePreview={isMergePreview}
              blocksRef={blocksRef}
              onSetEditingHeaderFooter={setEditingHeaderFooter}
              onUpdatePageSetup={updatePageSetup}
              onRegisterBlockHeight={registerBlockHeight}
              onSelectBlock={setSelectedBlockId}
              onSetQuickInsertIndex={setQuickInsertIndex}
              onSetLeftReviewTab={setLeftReviewTab}
              onSetDragBlockId={setDragBlockId}
              onSetDropIndicator={setDropIndicator}
              onInsertBlock={insertBlock}
              onReorderBlock={reorderBlock}
              onStartDrag={handleStartDrag}
              onStartResize={handleStartResize}
              onDeleteBlock={deleteBlock}
              onUpdateBlock={updateBlock}
              onResetBlockPosition={resetBlockPosition}
              onMoveBlock={moveBlock}
              onDuplicateBlock={duplicateBlock}
              onTableColResizeStart={handleTableColResizeStart}
              onTableRowResizeStart={handleTableRowResizeStart}
              onJumpToBlock={jumpToBlock}
              onRefreshToc={refreshTocBlocks}
              onAcceptTrackedChange={acceptTrackedChange}
              onRejectTrackedChange={rejectTrackedChange}
              onUpdateFootnote={updateFootnote}
              onDeleteFootnote={deleteFootnote}
              onUpdateEndnote={updateEndnote}
              onDeleteEndnote={deleteEndnote}
              onReplyComment={replyToComment}
              onToggleResolveComment={toggleResolveComment}
              onDeleteComment={deleteCommentThread}
            />
          )}
        </div>
      </div>
    </main>
  );
});
