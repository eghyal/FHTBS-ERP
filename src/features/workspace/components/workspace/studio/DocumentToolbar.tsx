import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  FileText,
  Files,
  Stamp,
  AlignLeft,
  Copy,
  ChevronUp,
  ChevronDown,
  CheckCircle2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Save,
  Send,
  X,
  Eye,
  AlertTriangle,
  Grid3X3,
  Undo2,
  Redo2,
  Printer,
  Keyboard,
  PanelLeft,
  Lock,
  Check,
  Download,
  ShieldAlert,
  FileCode,
  FileSpreadsheet,
  BookOpen,
  PanelRight,
  MessageSquare,
  GitPullRequest,
  Bookmark,
  Ruler,
  Pilcrow,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { cn } from "@/utils/format";
import { DocRibbonTab, LayoutPreset } from "@/types/workspace";
import {
  LIBRARY_ITEMS,
  buildBlock,
  readAndCompressImageFile,
  PAPER_FORMAT_OPTIONS,
  extractTierFromRole,
} from "./studioConfig";
import type { CanvaStudioState } from "./useStudioState";
import type { StudioExportHandlers } from "./DocumentExportEngine";
import { FloatingTextToolbar } from "@/features/workspace/components/workspace/studio/toolbar/FloatingTextToolbar";
import {
  RibbonHomeTab,
  RibbonInsertTab,
  OpenToolbarMenu,
} from "@/features/workspace/components/workspace/studio/toolbar/RibbonHomeInsertTabs";
import {
  RibbonDesignTab,
  RibbonLayoutTab,
} from "@/features/workspace/components/workspace/studio/toolbar/RibbonDesignLayoutTabs";
import {
  RibbonReferencesTab,
  RibbonReviewTab,
  RibbonViewTab,
} from "@/features/workspace/components/workspace/studio/toolbar/RibbonReviewRefsViewTabs";

export const StudioToolbar = React.memo(function StudioToolbar({
  state,
  exportHandlers,
}: {
  state: CanvaStudioState;
  exportHandlers: StudioExportHandlers;
}) {
  const {
    isId,
    requestClose,
    dirty,
    docTitle,
    setDocTitle,
    setDirty,
    docType,
    setDocType,
    layoutPreset,
    setLayoutPreset,
    customWidthMm,
    setCustomWidthMm,
    customHeightMm,
    setCustomHeightMm,
    viewMode,
    setViewMode,
    layoutMode,
    setLayoutMode,
    showRuler,
    setShowRuler,
    showGrid,
    setShowGrid,
    zoomLevel,
    setZoomLevel,
    handleFitZoom,
    pageSetup,
    updatePageSetup,
    setSelectedBlockId,
    setQuickInsertIndex,
    isEditable,
    targetAuthDept,
    targetAuthRole,
    isHrFallbackRoute,
    handleChangeTargetDepartment,
    handleChangeTargetRole,
    activeDeptConfig,
    undo,
    past,
    redo,
    future,
    docxInputRef,
    isApproved,
    isExportingPdf,
    onClone,
    handleSave,
    isSaving,
    insertBlock,
    blocks,
    blocksRef,
    applyBlocks,
    department,
    setDepartment,
    selectedBlock,
    updateBlock,
    notify,
    versions,
    isTrackChangesEnabled,
    setIsTrackChangesEnabled,
    trackedChanges,
    acceptAllTrackedChanges,
    rejectAllTrackedChanges,
    comments,
    preflightReport,
    findOpen,
    setFindOpen,
    setMailMergeOpen,
    activeMergeRecord,
    isMergePreview,
    setPageSetupModalOpen,
    setCompareModalOpen,
    requestSubmitWithPreflight,
    activeRibbonTab,
    setActiveRibbonTab,
    ribbonCollapsed,
    setRibbonCollapsed,
    leftReviewTab,
    showLeftReviewDrawer,
    openLeftReviewPanel,
    toggleLeftReviewRail,
    rightInspectorOpen,
    setRightInspectorOpen,
    showRightPanel,
    toggleRightInspector,
    footnotes,
    endnotes,
    bookmarks,
    showFormattingMarks,
    setShowFormattingMarks,
    markupDisplayMode,
    setMarkupDisplayMode,
    showMarginBalloons,
    setShowMarginBalloons,
    showStyleInspector,
    setShowStyleInspector,
    editingHeaderFooter,
    setEditingHeaderFooter,
    applyStylePreset,
    applyDocumentTheme,
    addFootnote,
    addEndnote,
    addBookmark,
    insertCrossReference,
    refreshTocBlocks,
    serverVersion,
    autosaveState,
    autosaveError,
    lockInfo,
    performAutosave,
    reloadLatestFromServer,
    forceTakeEditLock,
    onOpenStampTransfer,
  } = state;

  const {
    handleImportDocx,
    handleExportDocx,
    handleExportPdf,
    handlePrint,
    handleExportHtml,
    handleExportMarkdown,
    handleExportTxt,
  } = exportHandlers;

  const [openMenu, setOpenMenu] = useState<OpenToolbarMenu>(null);
  const ribbonPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const pendingTrackCount = trackedChanges.filter((c) => c.status === "PENDING").length;
  const openCommentsCount = comments.filter((c) => !c.resolved).length;
  const totalRefsCount = footnotes.length + endnotes.length + bookmarks.length;
  const reviewAttentionCount =
    pendingTrackCount + openCommentsCount + preflightReport.errorCount + preflightReport.warningCount;
  const currentPaperLabel =
    PAPER_FORMAT_OPTIONS.find((p) => p.value === layoutPreset)?.label || layoutPreset;

  useEffect(() => {
    if (!openMenu) return;
    const close = () => setOpenMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [openMenu]);

  const handleQuickInsertByKey = useCallback(
    (itemKey: string) => {
      const item = LIBRARY_ITEMS.find((i) => i.key === itemKey);
      if (item) {
        insertBlock(item, null);
      }
      setOpenMenu(null);
    },
    [insertBlock]
  );

  const handleRibbonPhotoUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const { dataUrl, width } = await readAndCompressImageFile(file);
        const cleanName = file.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();

        if (selectedBlock && selectedBlock.type === "IMAGE") {
          updateBlock(selectedBlock.id, {
            width,
            mediaData: {
              ...(selectedBlock.mediaData || { mediaType: "IMAGE" }),
              mediaType: "IMAGE",
              imageUrl: dataUrl,
              widthPx: width,
              caption:
                selectedBlock.mediaData?.caption ||
                cleanName ||
                "Visual Documentation",
            },
          });
          notify(`Photo "${file.name}" updated.`, "success");
          return;
        }

        const newPhotoBlock = buildBlock("IMAGE", isId, department, targetAuthDept, "IMAGE");
        newPhotoBlock.width = width;
        newPhotoBlock.alignment = "CENTER";
        newPhotoBlock.mediaData = {
          mediaType: "IMAGE",
          imageUrl: dataUrl,
          widthPx: width,
          caption: cleanName
            ? `Documentation: ${cleanName}`
            : "Photo Caption / Field Documentation",
        };

        const current = blocksRef.current;
        const maxInsertIdx = current.length;
        const selIdx = selectedBlock ? current.findIndex((b) => b.id === selectedBlock.id) : -1;
        const insertIdx = selIdx >= 0 ? Math.min(selIdx + 1, maxInsertIdx) : maxInsertIdx;

        const next = [...current.slice(0, insertIdx), newPhotoBlock, ...current.slice(insertIdx)];
        applyBlocks(next);
        setSelectedBlockId(newPhotoBlock.id);
        notify(`Photo "${file.name}" added to document.`, "success");
      } catch {
        notify("Failed to load image file.", "error");
      }
    },
    [
      selectedBlock,
      updateBlock,
      notify,
      isId,
      department,
      targetAuthDept,
      blocksRef,
      applyBlocks,
      setSelectedBlockId,
    ]
  );

  const handleToggleStyleInspector = useCallback(() => {
    setShowStyleInspector((prev) => {
      const next = !prev;
      if (next) setRightInspectorOpen(true);
      return next;
    });
  }, [setShowStyleInspector, setRightInspectorOpen]);

  const handleSwitchToEdit = useCallback(() => setViewMode("edit"), [setViewMode]);
  const handleChangeDocType = useCallback(
    (v: string) => {
      setDocType(v);
      setDirty(true);
    },
    [setDocType, setDirty]
  );
  const handleChangeDepartment = useCallback(
    (v: string) => {
      setDepartment(v);
      setDirty(true);
    },
    [setDepartment, setDirty]
  );
  const handleChangeLayoutPreset = useCallback(
    (preset: LayoutPreset) => {
      setLayoutPreset(preset);
      setDirty(true);
    },
    [setLayoutPreset, setDirty]
  );
  const handleChangeCustomWidthMm = useCallback(
    (w: number) => {
      setCustomWidthMm(w);
      setDirty(true);
    },
    [setCustomWidthMm, setDirty]
  );
  const handleChangeCustomHeightMm = useCallback(
    (h: number) => {
      setCustomHeightMm(h);
      setDirty(true);
    },
    [setCustomHeightMm, setDirty]
  );
  const handleOpenPageSetupModal = useCallback(
    () => setPageSetupModalOpen(true),
    [setPageSetupModalOpen]
  );
  const handleAddFootnoteQuick = useCallback(() => addFootnote(), [addFootnote]);
  const handleAddEndnoteQuick = useCallback(() => addEndnote(), [addEndnote]);
  const handleAddBookmarkQuick = useCallback(() => addBookmark(), [addBookmark]);
  const handleOpenRefsPanel = useCallback(
    () => openLeftReviewPanel("REFS"),
    [openLeftReviewPanel]
  );
  const handleOpenMailMerge = useCallback(() => setMailMergeOpen(true), [setMailMergeOpen]);
  const handleToggleTrackChanges = useCallback(
    () => setIsTrackChangesEnabled((v) => !v),
    [setIsTrackChangesEnabled]
  );
  const handleOpenComments = useCallback(
    () => openLeftReviewPanel("COMMENTS"),
    [openLeftReviewPanel]
  );
  const handleToggleMarginBalloons = useCallback(
    () => setShowMarginBalloons((v) => !v),
    [setShowMarginBalloons]
  );
  const handleToggleFind = useCallback(
    () => setFindOpen(!findOpen),
    [setFindOpen, findOpen]
  );
  const handleOpenCompareModal = useCallback(
    () => setCompareModalOpen(true),
    [setCompareModalOpen]
  );
  const handleOpenPreflight = useCallback(
    () => openLeftReviewPanel("PREFLIGHT"),
    [openLeftReviewPanel]
  );
  const handleToggleRuler = useCallback(() => setShowRuler((r) => !r), [setShowRuler]);
  const handleToggleFormattingMarks = useCallback(
    () => setShowFormattingMarks((v) => !v),
    [setShowFormattingMarks]
  );
  const handleToggleGrid = useCallback(() => setShowGrid((g) => !g), [setShowGrid]);
  const handleOpenOutline = useCallback(
    () => openLeftReviewPanel("OUTLINE"),
    [openLeftReviewPanel]
  );
  const handleZoomOut = useCallback(
    () => setZoomLevel((z) => Math.max(40, z - 10)),
    [setZoomLevel]
  );
  const handleResetZoom = useCallback(() => setZoomLevel(100), [setZoomLevel]);
  const handleZoomIn = useCallback(
    () => setZoomLevel((z) => Math.min(150, z + 10)),
    [setZoomLevel]
  );

  const currentRoleTier = extractTierFromRole(targetAuthRole, targetAuthDept);
  const isLeftRailVisible = Boolean(leftReviewTab && layoutMode !== "FOCUS") || showLeftReviewDrawer;
  const isRightRailVisible = (rightInspectorOpen && layoutMode !== "FOCUS") || showRightPanel;

  return (
    <div className="shrink-0 z-20 bg-white border-b border-stone-200 print:hidden">
      {/* Row 1: Slim Editorial Title & Primary Actions Header (48px) */}
      <header className="h-12 px-3 sm:px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0 flex-1 max-w-xl">
          <button
            type="button"
            onClick={requestClose}
            className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-100 transition-colors cursor-pointer relative shrink-0"
            title="Close Studio"
          >
            <X className="w-4 h-4" />
            {dirty && <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-600" />}
          </button>

          <button
            type="button"
            onClick={toggleLeftReviewRail}
            className={cn(
              "p-1.5 rounded-lg border text-xs transition-colors cursor-pointer shrink-0 flex items-center gap-1",
              isLeftRailVisible
                ? "bg-stone-900 text-white border-stone-900"
                : "bg-white text-stone-600 border-stone-200 hover:bg-stone-100 hover:text-stone-900"
            )}
            title="Toggle Pages & Review Rail"
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>

          <div className="h-4 w-px bg-stone-200 hidden sm:block shrink-0" />

          <div className="flex items-center gap-2 min-w-0 flex-1">
            <input
              type="text"
              value={docTitle}
              onChange={(e) => {
                setDocTitle(e.target.value);
                setDirty(true);
              }}
              placeholder="Document Title…"
              className="text-xs sm:text-sm font-bold text-stone-900 bg-transparent hover:bg-stone-100/80 focus:bg-white border border-transparent hover:border-stone-200 focus:border-stone-900 rounded-lg px-2 py-1 outline-none transition-all truncate w-full"
            />
            <span
              className={cn(
                "hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border shrink-0 whitespace-nowrap font-mono tabular-nums",
                autosaveState === "conflict" || lockInfo.isLockedByOther
                  ? "bg-rose-50 text-rose-800 border-rose-200"
                  : autosaveState === "error"
                  ? "bg-amber-50 text-amber-800 border-amber-300"
                  : autosaveState === "saving"
                  ? "bg-stone-100 text-stone-700 border-stone-200"
                  : dirty
                  ? "bg-amber-50 text-amber-800 border-amber-200"
                  : "bg-stone-50 text-stone-600 border-stone-200"
              )}
              title={autosaveError || `Document Revision v${serverVersion}`}
            >
              {autosaveState === "conflict" ? (
                <>
                  <AlertTriangle className="w-3 h-3 text-rose-600" />
                  <span>v{serverVersion} Conflict</span>
                </>
              ) : lockInfo.isLockedByOther ? (
                <>
                  <Lock className="w-3 h-3 text-rose-600" />
                  <span>Locked ({lockInfo.lockedBy})</span>
                </>
              ) : autosaveState === "saving" ? (
                <>
                  <RefreshCw className="w-3 h-3 animate-spin text-stone-600" />
                  <span>Saving…</span>
                </>
              ) : autosaveState === "error" ? (
                <>
                  <AlertTriangle className="w-3 h-3 text-amber-600" />
                  <span>Sync Error</span>
                </>
              ) : dirty ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                  <span>v{serverVersion} · Unsaved</span>
                </>
              ) : (
                <>
                  <Check className="w-3 h-3 text-emerald-600" />
                  <span>v{serverVersion} · Saved</span>
                </>
              )}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden sm:flex items-center bg-stone-100 p-0.5 rounded-lg border border-stone-200">
            <button
              type="button"
              onClick={undo}
              disabled={past.length === 0}
              className="p-1 rounded-md text-stone-600 hover:bg-white hover:text-stone-900 disabled:opacity-30 cursor-pointer transition-colors"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={future.length === 0}
              className="p-1 rounded-md text-stone-600 hover:bg-white hover:text-stone-900 disabled:opacity-30 cursor-pointer transition-colors"
              title="Redo (Ctrl+Shift+Z)"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="hidden md:flex items-center bg-stone-100 p-0.5 rounded-lg border border-stone-200">
            <button
              type="button"
              onClick={() => setViewMode("edit")}
              className={cn(
                "px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0",
                viewMode === "edit" ? "bg-white text-stone-900 shadow-2xs" : "text-stone-500 hover:text-stone-900"
              )}
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode("preview");
                setSelectedBlockId(null);
                setQuickInsertIndex(null);
              }}
              className={cn(
                "px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap shrink-0",
                viewMode === "preview" ? "bg-stone-900 text-white shadow-2xs" : "text-stone-500 hover:text-stone-900"
              )}
            >
              <Eye className="w-3 h-3" />
              <span>Preview</span>
            </button>
          </div>

          <input
            ref={docxInputRef}
            type="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="hidden"
            onChange={handleImportDocx}
          />
          <div className="hidden sm:flex items-center bg-stone-100 p-0.5 rounded-lg border border-stone-200">
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === "export" ? null : "export"))}
                className={cn(
                  "px-2 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                  openMenu === "export"
                    ? "bg-stone-900 text-white"
                    : "text-stone-700 hover:bg-white hover:text-stone-900"
                )}
              >
                <Download className="w-3 h-3" />
                <span>Export</span>
                <ChevronDown className="w-3 h-3" />
              </button>
              {openMenu === "export" && (
                <div className="absolute right-0 top-full mt-1.5 w-52 bg-white border border-stone-200 rounded-xl shadow-xl p-1.5 z-50 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      handleExportDocx();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-stone-100 text-xs font-semibold text-stone-800 flex items-center gap-2 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-stone-500" />
                    <span>Word Package (.DOCX)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      handleExportHtml();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-stone-100 text-xs font-semibold text-stone-800 flex items-center gap-2 cursor-pointer"
                  >
                    <FileCode className="w-3.5 h-3.5 text-stone-500" />
                    <span>Printable Web (.HTML)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      handleExportMarkdown();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-stone-100 text-xs font-semibold text-stone-800 flex items-center gap-2 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-stone-500" />
                    <span>Markdown (.MD)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      handlePrint();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-stone-100 text-xs font-semibold text-stone-800 flex items-center gap-2 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-stone-500" />
                    <span>Print / Selectable PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      handleExportTxt();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-stone-100 text-xs font-semibold text-stone-800 flex items-center gap-2 cursor-pointer"
                  >
                    <AlignLeft className="w-3.5 h-3.5 text-stone-500" />
                    <span>Plain Text (.TXT)</span>
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-900 bg-white shadow-3xs hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50"
              title="Export Precision PDF"
            >
              <Printer className="w-3 h-3" />
              <span>{isExportingPdf ? "PDF…" : "PDF"}</span>
            </button>
          </div>

          {onOpenStampTransfer && (
            <button
              type="button"
              onClick={() => {
                onOpenStampTransfer({
                  title: docTitle,
                  content: blocksRef.current,
                  layout_preset: layoutPreset,
                });
              }}
              className="px-2.5 py-1 rounded-md text-[11px] font-bold text-amber-950 bg-amber-50 border border-amber-300 hover:bg-amber-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors shadow-2xs"
              title="Shift to Stamp it! Studio"
            >
              <Stamp className="w-3.5 h-3.5 text-amber-700" />
              <span className="hidden sm:inline">Stamp it!</span>
            </button>
          )}

          <div className="h-4 w-px bg-stone-200 hidden sm:block" />

          {isApproved ? (
            <div className="flex items-center gap-1.5">
              <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold whitespace-nowrap shrink-0">
                <Lock className="w-3 h-3 text-emerald-600" />
                <span>APPROVED</span>
              </span>
              {onClone && (
                <Button
                  onClick={onClone}
                  variant="primary"
                  size="sm"
                  className="rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Clone Revision</span>
                </Button>
              )}
            </div>
          ) : (
            <>
              <Button
                onClick={() => handleSave(false, false)}
                disabled={isSaving}
                variant="outline"
                size="sm"
                className="rounded-lg border-stone-300 bg-white hover:bg-stone-50 text-stone-800 text-xs font-bold gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5 text-stone-700" />
                <span className="hidden sm:inline">Save Draft</span>
              </Button>

              <Button
                onClick={() => requestSubmitWithPreflight(true)}
                disabled={isSaving}
                variant="primary"
                size="sm"
                className="rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Submit ({targetAuthDept})</span>
              </Button>
            </>
          )}

          <button
            type="button"
            onClick={toggleRightInspector}
            className={cn(
              "p-1.5 rounded-lg border transition-colors cursor-pointer shrink-0",
              isRightRailVisible
                ? "bg-stone-900 text-white border-stone-900"
                : "bg-white text-stone-600 border-stone-200 hover:bg-stone-100 hover:text-stone-900"
            )}
            title="Toggle Document & Block Inspector"
          >
            <PanelRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {(autosaveState === "conflict" || autosaveState === "error" || lockInfo.isLockedByOther) && (
        <div className="px-3 sm:px-4 py-1.5 bg-rose-50 border-t border-rose-200 text-rose-900 flex items-center justify-between gap-3 text-[11px]">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span className="font-semibold truncate">
              {lockInfo.isLockedByOther
                ? `Edit lock held by ${lockInfo.lockedBy || "another user"}. Take lock or reload before saving.`
                : autosaveState === "conflict"
                ? autosaveError || "A newer revision was saved on the server (Version Conflict)."
                : autosaveError || "Autosave could not sync with the server."}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => reloadLatestFromServer()}
              className="px-2 py-0.5 rounded bg-white border border-rose-300 text-rose-900 hover:bg-rose-100 font-bold whitespace-nowrap cursor-pointer"
            >
              Reload Latest
            </button>
            {lockInfo.isLockedByOther && (
              <button
                type="button"
                onClick={() => forceTakeEditLock()}
                className="px-2 py-0.5 rounded bg-rose-700 text-white hover:bg-rose-800 font-bold whitespace-nowrap cursor-pointer"
              >
                Force Take Lock
              </button>
            )}
            {autosaveState === "error" && (
              <button
                type="button"
                onClick={() => performAutosave()}
                className="px-2 py-0.5 rounded bg-stone-900 text-white hover:bg-stone-800 font-bold whitespace-nowrap cursor-pointer"
              >
                Retry Sync
              </button>
            )}
          </div>
        </div>
      )}

      {/* Row 2A: Full 7-Tab WordCraft Ribbon Bar */}
      <div className="h-9 px-3 sm:px-4 bg-stone-50/90 border-t border-stone-200/80 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1">
          {(
            [
              { id: "HOME", label: "Home", count: 0 },
              { id: "INSERT", label: "Insert", count: 0 },
              { id: "DESIGN", label: "Design", count: 0 },
              { id: "LAYOUT", label: "Layout", count: 0 },
              { id: "REFERENCES", label: "References", count: totalRefsCount },
              { id: "REVIEW", label: "Review", count: reviewAttentionCount },
              { id: "VIEW", label: "View", count: 0 },
            ] as ReadonlyArray<{ id: DocRibbonTab; label: string; count: number }>
          ).map((tab) => {
            const active = activeRibbonTab === tab.id && !ribbonCollapsed;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveRibbonTab(tab.id);
                  if (ribbonCollapsed) setRibbonCollapsed(false);
                }}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                  active
                    ? "bg-white text-stone-900 border border-stone-200 shadow-2xs"
                    : activeRibbonTab === tab.id && ribbonCollapsed
                    ? "text-stone-900 bg-stone-200/60"
                    : "text-stone-600 hover:text-stone-900 hover:bg-stone-200/50"
                )}
              >
                <span>{tab.label}</span>
                {tab.id === "REVIEW" && tab.count > 0 && (
                  <span className="font-mono tabular-nums text-[9.5px] px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-200">
                    {tab.count}
                  </span>
                )}
                {tab.id === "REFERENCES" && tab.count > 0 && (
                  <span className="font-mono tabular-nums text-[9.5px] px-1.5 py-0.2 rounded bg-stone-200 text-stone-800">
                    {tab.count}
                  </span>
                )}
                {tab.id === "REFERENCES" && isMergePreview && activeMergeRecord && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" title="Live Merge Active" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden xl:inline-flex items-center gap-1.5 font-mono tabular-nums text-[10px] text-stone-500 whitespace-nowrap">
            <span>{currentPaperLabel}</span>
            <span>·</span>
            <span>{pageSetup.columnsCount || 1} col</span>
            <span>·</span>
            <span>{pageSetup.marginTopMm}mm</span>
            <span>·</span>
            <span>
              Route: {isHrFallbackRoute ? "HR (Auto)" : `${targetAuthDept} (${currentRoleTier})`}
            </span>
          </span>

          <button
            type="button"
            onClick={() => setRibbonCollapsed((c) => !c)}
            className="p-1 rounded-md text-stone-500 hover:text-stone-900 hover:bg-stone-200/70 cursor-pointer"
            title={ribbonCollapsed ? "Expand Ribbon" : "Collapse Ribbon"}
          >
            {ribbonCollapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Row 2B: Active WordCraft Ribbon Panel */}
      {!ribbonCollapsed && (
        <div className="bg-white border-t border-stone-200/70 px-3 sm:px-4 py-1.5 flex items-center justify-between gap-2 overflow-visible flex-wrap">
          <input
            ref={ribbonPhotoInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleRibbonPhotoUpload}
          />

          {activeRibbonTab === "HOME" && (
            <RibbonHomeTab
              isEditable={isEditable}
              selectedBlock={selectedBlock}
              showStyleInspector={showStyleInspector}
              onUpdateBlock={updateBlock}
              onApplyStylePreset={applyStylePreset}
              onToggleStyleInspector={handleToggleStyleInspector}
            />
          )}

          {activeRibbonTab === "INSERT" && (
            <RibbonInsertTab
              isEditable={isEditable}
              isApproved={isApproved}
              blocksLength={blocks.length}
              openMenu={openMenu}
              ribbonPhotoInputRef={ribbonPhotoInputRef}
              docxInputRef={docxInputRef}
              onSetOpenMenu={setOpenMenu}
              onQuickInsertByKey={handleQuickInsertByKey}
              onSetQuickInsertIndex={setQuickInsertIndex}
              onSwitchToEdit={handleSwitchToEdit}
            />
          )}

          {activeRibbonTab === "DESIGN" && (
            <RibbonDesignTab
              isEditable={isEditable}
              pageSetup={pageSetup}
              docType={docType}
              department={department}
              onApplyDocumentTheme={applyDocumentTheme}
              onUpdatePageSetup={updatePageSetup}
              onChangeDocType={handleChangeDocType}
              onChangeDepartment={handleChangeDepartment}
            />
          )}

          {activeRibbonTab === "LAYOUT" && (
            <RibbonLayoutTab
              isEditable={isEditable}
              layoutPreset={layoutPreset}
              customWidthMm={customWidthMm}
              customHeightMm={customHeightMm}
              pageSetup={pageSetup}
              editingHeaderFooter={editingHeaderFooter}
              onChangeLayoutPreset={handleChangeLayoutPreset}
              onChangeCustomWidthMm={handleChangeCustomWidthMm}
              onChangeCustomHeightMm={handleChangeCustomHeightMm}
              onUpdatePageSetup={updatePageSetup}
              onSetEditingHeaderFooter={setEditingHeaderFooter}
              onOpenPageSetupModal={handleOpenPageSetupModal}
            />
          )}

          {activeRibbonTab === "REFERENCES" && (
            <RibbonReferencesTab
              isEditable={isEditable}
              openMenu={openMenu}
              bookmarks={bookmarks}
              totalRefsCount={totalRefsCount}
              leftReviewTab={leftReviewTab}
              isMergePreview={isMergePreview}
              activeMergeRecord={activeMergeRecord}
              isHrFallbackRoute={isHrFallbackRoute}
              targetAuthDept={targetAuthDept}
              currentRoleTier={currentRoleTier}
              activeDeptConfig={activeDeptConfig}
              onSetOpenMenu={setOpenMenu}
              onQuickInsertByKey={handleQuickInsertByKey}
              onRefreshTocBlocks={refreshTocBlocks}
              onAddFootnote={handleAddFootnoteQuick}
              onAddEndnote={handleAddEndnoteQuick}
              onAddBookmark={handleAddBookmarkQuick}
              onInsertCrossReference={insertCrossReference}
              onOpenRefsPanel={handleOpenRefsPanel}
              onOpenMailMerge={handleOpenMailMerge}
              onChangeTargetDepartment={handleChangeTargetDepartment}
              onChangeTargetRole={handleChangeTargetRole}
            />
          )}

          {activeRibbonTab === "REVIEW" && (
            <RibbonReviewTab
              isEditable={isEditable}
              isTrackChangesEnabled={isTrackChangesEnabled}
              pendingTrackCount={pendingTrackCount}
              markupDisplayMode={markupDisplayMode}
              leftReviewTab={leftReviewTab}
              openCommentsCount={openCommentsCount}
              showMarginBalloons={showMarginBalloons}
              findOpen={findOpen}
              versionsCount={versions.length}
              preflightErrorCount={preflightReport.errorCount}
              preflightWarningCount={preflightReport.warningCount}
              onToggleTrackChanges={handleToggleTrackChanges}
              onChangeMarkupDisplayMode={setMarkupDisplayMode}
              onAcceptAllTrackedChanges={acceptAllTrackedChanges}
              onRejectAllTrackedChanges={rejectAllTrackedChanges}
              onOpenComments={handleOpenComments}
              onToggleMarginBalloons={handleToggleMarginBalloons}
              onToggleFind={handleToggleFind}
              onOpenCompareModal={handleOpenCompareModal}
              onOpenPreflight={handleOpenPreflight}
            />
          )}

          {activeRibbonTab === "VIEW" && (
            <RibbonViewTab
              layoutMode={layoutMode}
              showRuler={showRuler}
              showFormattingMarks={showFormattingMarks}
              showGrid={showGrid}
              leftReviewTab={leftReviewTab}
              zoomLevel={zoomLevel}
              onSetLayoutMode={setLayoutMode}
              onToggleRuler={handleToggleRuler}
              onToggleFormattingMarks={handleToggleFormattingMarks}
              onToggleGrid={handleToggleGrid}
              onOpenOutline={handleOpenOutline}
              onZoomOut={handleZoomOut}
              onResetZoom={handleResetZoom}
              onZoomIn={handleZoomIn}
              onFitZoom={handleFitZoom}
            />
          )}
        </div>
      )}
    </div>
  );
});

export const StudioStatusBar = React.memo(function StudioStatusBar({
  state,
}: {
  state: CanvaStudioState;
}) {
  const {
    isId,
    blocks,
    zoomLevel,
    setZoomLevel,
    handleFitZoom,
    showGrid,
    setShowGrid,
    setShowShortcuts,
    selectionToolbar,
    setSelectionToolbar,
    isEditable,
    selectedBlockId,
    updateBlock,
    handleWrapSelection,
    handleTransformCase,
    leftReviewTab,
    openLeftReviewPanel,
    layoutMode,
    setLayoutMode,
    showRuler,
    setShowRuler,
    paginatedPages,
    activePageNumber,
    docStats,
    preflightReport,
    isMergePreview,
    activeMergeRecord,
    comments,
    trackedChanges,
    footnotes,
    endnotes,
    bookmarks,
    showFormattingMarks,
    setShowFormattingMarks,
  } = state;

  const openCommentsCount = comments.filter((c) => !c.resolved).length;
  const pendingTrackCount = trackedChanges.filter((c) => c.status === "PENDING").length;
  const totalRefsCount = footnotes.length + endnotes.length + bookmarks.length;

  const handleApplySelectionStyle = useCallback(
    (patch: Parameters<typeof updateBlock>[1]) => {
      const targetId = selectionToolbar.blockId || selectedBlockId;
      if (targetId) {
        updateBlock(targetId, patch);
      }
    },
    [selectionToolbar.blockId, selectedBlockId, updateBlock]
  );

  const handleCloseSelectionToolbar = useCallback(() => {
    setSelectionToolbar((prev) => ({ ...prev, visible: false }));
  }, [setSelectionToolbar]);

  return (
    <>
      <footer className="h-8 sm:h-9 bg-white border-t border-stone-200 px-3 hidden sm:flex items-center justify-between gap-3 text-[11px] text-stone-500 font-medium shrink-0 z-10 overflow-x-auto no-scrollbar print:hidden">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-0.5 bg-stone-100 p-0.5 rounded-lg border border-stone-200">
            <button
              type="button"
              onClick={() => openLeftReviewPanel("PAGES")}
              className={cn(
                "px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                leftReviewTab === "PAGES" && layoutMode !== "FOCUS"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900"
              )}
              title="Pages Menu"
            >
              <Files className="w-3 h-3" />
              <span>Pages</span>
            </button>
            <button
              type="button"
              onClick={() => openLeftReviewPanel("OUTLINE")}
              className={cn(
                "px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                leftReviewTab === "OUTLINE" && layoutMode !== "FOCUS"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900"
              )}
              title="Outline"
            >
              <BookOpen className="w-3 h-3" />
              <span>Outline</span>
            </button>
            <button
              type="button"
              onClick={() => openLeftReviewPanel("REFS")}
              className={cn(
                "px-2 py-0.5 rounded-md text-[10px] font-bold font-mono tabular-nums flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                leftReviewTab === "REFS" && layoutMode !== "FOCUS"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900"
              )}
              title="Footnotes, Endnotes & Bookmarks"
            >
              <Bookmark className="w-3 h-3" />
              <span>{totalRefsCount}</span>
            </button>
            <button
              type="button"
              onClick={() => openLeftReviewPanel("COMMENTS")}
              className={cn(
                "px-2 py-0.5 rounded-md text-[10px] font-bold font-mono tabular-nums flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                leftReviewTab === "COMMENTS" && layoutMode !== "FOCUS"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900"
              )}
              title="Margin Comments"
            >
              <MessageSquare className="w-3 h-3" />
              <span>{openCommentsCount}</span>
            </button>
            <button
              type="button"
              onClick={() => openLeftReviewPanel("CHANGES")}
              className={cn(
                "px-2 py-0.5 rounded-md text-[10px] font-bold font-mono tabular-nums flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                leftReviewTab === "CHANGES" && layoutMode !== "FOCUS"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900"
              )}
              title="Track Changes"
            >
              <GitPullRequest className="w-3 h-3" />
              <span>{pendingTrackCount}</span>
            </button>
          </div>

          <span className="flex items-center gap-1 font-mono tabular-nums text-[10.5px] font-semibold text-stone-700 whitespace-nowrap">
            P{activePageNumber}/{paginatedPages.length} · {docStats.words}w · {docStats.characters}c ·{" "}
            {blocks.length} blk
          </span>

          <button
            type="button"
            onClick={() => openLeftReviewPanel("PREFLIGHT")}
            className={cn(
              "px-2 py-0.5 rounded-md border text-[10px] font-bold font-mono tabular-nums flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
              preflightReport.errorCount > 0
                ? "bg-rose-50 text-rose-800 border-rose-200"
                : preflightReport.warningCount > 0
                ? "bg-amber-50 text-amber-800 border-amber-200"
                : "bg-emerald-50 text-emerald-800 border-emerald-200"
            )}
            title="Inspect Deterministic Document Preflight"
          >
            {preflightReport.errorCount > 0 ? (
              <ShieldAlert className="w-3 h-3" />
            ) : (
              <CheckCircle2 className="w-3 h-3" />
            )}
            <span>
              {preflightReport.errorCount > 0
                ? `${preflightReport.errorCount} ERR`
                : preflightReport.warningCount > 0
                ? `${preflightReport.warningCount} WARN`
                : "Preflight OK"}
            </span>
          </button>

          {isMergePreview && activeMergeRecord && (
            <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold truncate max-w-44">
              Merge: {activeMergeRecord.label}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center bg-stone-100 p-0.5 rounded-lg border border-stone-200">
            {(["PAGINATED", "CONTINUOUS", "FOCUS"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setLayoutMode(m)}
                className={cn(
                  "px-2 py-0.5 rounded-md text-[10px] font-bold capitalize whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                  layoutMode === m
                    ? "bg-white text-stone-900 shadow-2xs"
                    : "text-stone-500 hover:text-stone-900"
                )}
              >
                {m.toLowerCase()}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5 bg-stone-100 p-0.5 rounded-lg border border-stone-200">
            <button
              type="button"
              onClick={() => setZoomLevel((z) => Math.max(40, z - 10))}
              className="p-1 hover:bg-white rounded text-stone-600 hover:text-stone-900 cursor-pointer"
              title="Zoom Out (Ctrl+-)"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setZoomLevel(100)}
              className="px-1.5 font-mono tabular-nums text-[10px] font-bold text-stone-700 hover:text-stone-900 cursor-pointer"
              title="Reset 100%"
            >
              {zoomLevel}%
            </button>
            <button
              type="button"
              onClick={() => setZoomLevel((z) => Math.min(150, z + 10))}
              className="p-1 hover:bg-white rounded text-stone-600 hover:text-stone-900 cursor-pointer"
              title="Zoom In (Ctrl++)"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleFitZoom}
              className="p-1 hover:bg-white rounded text-stone-600 hover:text-stone-900 cursor-pointer"
              title="Fit to Width"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowRuler((r) => !r)}
            className={cn(
              "flex px-2 py-1 rounded-lg border text-[10px] font-bold items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
              showRuler
                ? "bg-stone-900 text-white border-stone-900"
                : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"
            )}
          >
            <Ruler className="w-3 h-3" />
            <span>Ruler</span>
          </button>

          <button
            type="button"
            onClick={() => setShowFormattingMarks((v) => !v)}
            className={cn(
              "flex px-2 py-1 rounded-lg border text-[10px] font-bold items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
              showFormattingMarks
                ? "bg-stone-900 text-white border-stone-900"
                : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"
            )}
            title="Toggle Formatting Marks (¶)"
          >
            <Pilcrow className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            className={cn(
              "flex px-2 py-1 rounded-lg border text-[10px] font-bold items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
              showGrid
                ? "bg-stone-900 text-white border-stone-900"
                : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"
            )}
          >
            <Grid3X3 className="w-3 h-3" />
            <span>Grid</span>
          </button>

          <button
            type="button"
            onClick={() => setShowShortcuts(true)}
            className="p-1.5 rounded-lg border border-stone-200 bg-white text-stone-600 hover:bg-stone-50 cursor-pointer shrink-0"
            title="Keyboard Shortcuts"
          >
            <Keyboard className="w-3 h-3" />
          </button>
        </div>
      </footer>

      {selectionToolbar.visible && isEditable && (
        <FloatingTextToolbar
          isId={isId}
          x={selectionToolbar.x}
          y={selectionToolbar.y}
          selectedText={selectionToolbar.selectedText}
          selectedBlock={
            blocks.find((b) => b.id === (selectionToolbar.blockId || selectedBlockId)) || null
          }
          targetInput={selectionToolbar.targetInput}
          onApplyStyle={handleApplySelectionStyle}
          onWrapText={handleWrapSelection}
          onTransformCase={handleTransformCase}
          onClose={handleCloseSelectionToolbar}
        />
      )}
    </>
  );
});
