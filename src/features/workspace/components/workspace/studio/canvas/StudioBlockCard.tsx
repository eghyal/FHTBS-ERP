import React, { useCallback, useState } from "react";
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Plus,
  Trash2,
  Copy,
  ChevronUp,
  ChevronDown,
  GripVertical,
  Move,
  RotateCcw,
  Lock,
  MessageSquare,
} from "lucide-react";
import { cn } from "@/utils/format";
import {
  DocBlock,
  DocFootnote,
  DocMarkupDisplayMode,
  DocTrackedChange,
} from "@/types/workspace";
import { normalizeHorizontalAlign } from "@/services/docxExportService";
import {
  mmToPx,
  isMetaBlock,
  AutoTocEntry,
} from "@/services/documentExportService";
import {
  BLOCK_TYPE_LABELS,
  LIB_DRAG_MIME,
  LIBRARY_ITEMS,
  LibraryItem,
  DragState,
  ResizeState,
} from "@/features/workspace/components/workspace/studio/studioConfig";
import { InlineRedlineDiffBanner } from "@/features/workspace/components/workspace/studio/DocumentCanvasWidgets";
import { BlockHeightTracker } from "./InlineCanvasInputs";
import { BlockContent } from "./BlockContent";

const FULL_WIDTH_SPAN_TYPES = new Set([
  "OFFICIAL_LETTERHEAD",
  "letterhead",
  "TOC",
  "TABLE",
  "METADATA_GRID",
  "SIGNATURE_COLUMN",
  "DUAL_SIGNATURE",
  "FOOTER",
  "FOOTER_BLOCK",
]);

export interface StudioBlockCardProps {
  block: DocBlock;
  idx: number;
  showGapBefore: boolean;
  totalBlocksCount: number;
  firstFooterIdx: number;
  isId: boolean;
  isEditable: boolean;
  isSelected: boolean;
  isMultiColumn: boolean;
  showGrid: boolean;
  showFormattingMarks: boolean;
  markupDisplayMode: DocMarkupDisplayMode;
  isMergePreview: boolean;
  isApproved?: boolean;
  documentId: string | null;
  effectiveDocCode: string;
  docType: string;
  department: string;
  equationNumber?: number;
  approvedByName?: string;
  createdByName?: string;
  isDraggingThis: boolean;
  isResizingThis: boolean;
  anyDraggingOrResizing: boolean;
  liveDimensions: { width: number; height: number } | null;
  dragBlockId: string | null;
  dropPos: "before" | "after" | null;
  openCommentsCount: number;
  pendingTrackChangesForBlock: DocTrackedChange[];
  blockFootnotes: DocFootnote[];
  blockEndnotes: DocFootnote[];
  isActiveFindHit: boolean;
  hasAnyFindHit: boolean;
  tocEntries: AutoTocEntry[];
  blocksRef: React.MutableRefObject<DocBlock[]>;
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
}

export const StudioBlockCard = React.memo(function StudioBlockCard({
  block,
  idx,
  showGapBefore,
  totalBlocksCount,
  firstFooterIdx,
  isId,
  isEditable,
  isSelected,
  isMultiColumn,
  showGrid,
  showFormattingMarks,
  markupDisplayMode,
  isMergePreview,
  isApproved,
  documentId,
  effectiveDocCode,
  docType,
  department,
  equationNumber,
  approvedByName,
  createdByName,
  isDraggingThis,
  isResizingThis,
  anyDraggingOrResizing,
  liveDimensions,
  dragBlockId,
  dropPos,
  openCommentsCount,
  pendingTrackChangesForBlock,
  blockFootnotes,
  blockEndnotes,
  isActiveFindHit,
  hasAnyFindHit,
  tocEntries,
  blocksRef,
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
}: StudioBlockCardProps) {
  const [hoverRect, setHoverRect] = useState<{ width: number; height: number } | null>(null);

  const handleUpdate = useCallback(
    (updates: Partial<DocBlock>) => {
      onUpdateBlock(block.id, updates);
    },
    [onUpdateBlock, block.id]
  );

  const handleSelectSelf = useCallback(() => {
    onSelectBlock(block.id);
  }, [onSelectBlock, block.id]);

  if (isMetaBlock(block)) return null;

  const isKop =
    block.type === "OFFICIAL_LETTERHEAD" ||
    block.type === "letterhead" ||
    Boolean(block.isLocked);
  const isFooter = block.type === "FOOTER" || block.type === "FOOTER_BLOCK";
  const isPositionLocked = isKop || isFooter;
  const isImage =
    block.type === "IMAGE" ||
    block.type === "image" ||
    block.type === "IMAGE_STAMP";
  const isMoved = !isPositionLocked && Boolean(block.x || block.y);
  const blockAlign = normalizeHorizontalAlign(
    block.alignment || block.align,
    isImage
      ? "CENTER"
      : block.type === "HEADER" || block.type === "heading"
      ? "CENTER"
      : block.type === "SIGNATURE_COLUMN" || block.type === "SIGNATURE_STAMP"
      ? "RIGHT"
      : "LEFT"
  );
  const hasCustomWidth =
    !isPositionLocked &&
    Boolean(block.width || (isImage && block.mediaData?.widthPx));
  const selfAlignClass =
    hasCustomWidth && !isMoved
      ? blockAlign === "LEFT"
        ? "mr-auto"
        : blockAlign === "RIGHT"
        ? "ml-auto"
        : blockAlign === "CENTER"
        ? "mx-auto"
        : ""
      : "";

  const pendingTrackCount = pendingTrackChangesForBlock.length;
  const indentLeftPx = !isPositionLocked && block.indentLeftMm ? mmToPx(block.indentLeftMm) : 0;
  const firstLineIndentPx =
    !isPositionLocked && block.firstLineIndentMm ? mmToPx(block.firstLineIndentMm) : 0;

  return (
    <BlockHeightTracker
      blockId={block.id}
      enabled={true}
      onHeight={onRegisterBlockHeight}
    >
      <div
        id={`doc-container-${block.id}`}
        data-block-id={block.id}
        style={{
          width:
            isPositionLocked
              ? "100%"
              : block.width
              ? typeof block.width === "number"
                ? `${block.width}px`
                : block.width
              : isImage && block.mediaData?.widthPx
              ? `${block.mediaData.widthPx}px`
              : "100%",
          minHeight:
            !isFooter && block.height
              ? typeof block.height === "number"
                ? `${block.height}px`
                : block.height
              : undefined,
          maxWidth: "100%",
          paddingLeft: indentLeftPx > 0 ? `${indentLeftPx}px` : undefined,
          textIndent: firstLineIndentPx !== 0 ? `${firstLineIndentPx}px` : undefined,
          columnSpan: isMultiColumn && FULL_WIDTH_SPAN_TYPES.has(block.type) ? "all" : undefined,
          breakInside: isMultiColumn ? "avoid" : undefined,
          transform:
            !isPositionLocked && (block.x || block.y)
              ? `translate(${block.x || 0}px, ${block.y || 0}px)`
              : undefined,
        }}
        onMouseEnter={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setHoverRect({
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          });
        }}
        onMouseLeave={() => {
          setHoverRect(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (isEditable) onSelectBlock(block.id);
        }}
        onDragOver={(e) => {
          if (!isEditable || isFooter) return;
          if (dragBlockId || e.dataTransfer.types.includes(LIB_DRAG_MIME)) {
            e.preventDefault();
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const pos = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
            onSetDropIndicator({ id: block.id, pos });
          }
        }}
        onDragLeave={() => {
          if (dropPos) onSetDropIndicator(null);
        }}
        onDrop={(e) => {
          if (!isEditable || isFooter) return;
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const pos = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
          const libKey = e.dataTransfer.getData(LIB_DRAG_MIME);
          if (libKey) {
            const item = LIBRARY_ITEMS.find((i) => i.key === libKey);
            if (item) {
              const targetIdx = blocksRef.current.findIndex((b) => b.id === block.id);
              onInsertBlock(item, pos === "before" ? targetIdx : targetIdx + 1);
            }
          } else if (dragBlockId) {
            onReorderBlock(dragBlockId, block.id, pos);
          }
          onSetDropIndicator(null);
          onSetDragBlockId(null);
        }}
        className={cn(
          "relative group/block transition-shadow rounded-xl print:ring-0 print:bg-transparent",
          selfAlignClass,
          isKop ? "w-full px-0 py-1" : "p-2",
          isEditable && isSelected
            ? "ring-2 ring-stone-800 bg-stone-100/20"
            : isActiveFindHit
            ? "ring-2 ring-amber-500 bg-amber-50/30"
            : hasAnyFindHit
            ? "ring-1 ring-amber-300 bg-amber-50/10"
            : pendingTrackCount > 0 && isEditable
            ? "ring-1 ring-emerald-300 bg-emerald-50/10"
            : isEditable
            ? "hover:ring-1 hover:ring-stone-300"
            : "",
          isEditable && isKop && "hover:ring-amber-300",
          isDraggingThis && "opacity-90 shadow-2xl ring-2 ring-amber-500 cursor-grabbing z-30"
        )}
      >
        {/* Out-of-flow quick-insert zone */}
        {isEditable && showGapBefore && idx >= 1 && (
          <div className="absolute -top-5 inset-x-0 h-4 group/gap z-20 flex items-center justify-center print:hidden">
            <div className="absolute inset-x-8 top-1/2 h-px bg-stone-400 opacity-0 group-hover/gap:opacity-100 transition-opacity" />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSetQuickInsertIndex(idx);
              }}
              className="relative opacity-0 group-hover/gap:opacity-100 transition-opacity w-5 h-5 rounded-full bg-stone-900 text-white flex items-center justify-center shadow-md hover:scale-110 cursor-pointer"
              title={isId ? "Sisipkan blok di sini" : "Insert block here"}
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Non-intrusive review markers */}
        {(openCommentsCount > 0 || pendingTrackCount > 0) && (
          <div className="absolute top-1 right-1 flex items-center gap-1 z-20 print:hidden">
            {pendingTrackCount > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSetLeftReviewTab("CHANGES");
                }}
                className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[9px] font-mono font-bold cursor-pointer"
                title="View pending tracked changes"
              >
                Δ{pendingTrackCount}
              </button>
            )}
            {openCommentsCount > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectBlock(block.id);
                  onSetLeftReviewTab("COMMENTS");
                }}
                className="px-1.5 py-0.5 rounded bg-stone-900 text-white text-[9px] font-mono font-bold flex items-center gap-0.5 cursor-pointer"
                title="View margin comments on this block"
              >
                <MessageSquare className="w-2.5 h-2.5" />
                <span>{openCommentsCount}</span>
              </button>
            )}
          </div>
        )}

        {/* Hover Tooltip Popover */}
        {isEditable && hoverRect !== null && !anyDraggingOrResizing && !isSelected && (
          <div className="absolute -top-8 left-2 bg-stone-900/95 backdrop-blur-md text-white border border-stone-700/80 rounded-lg px-2.5 py-1 text-[10px] font-mono shadow-xl z-40 flex items-center gap-2 pointer-events-none animate-in fade-in duration-100">
            <span className="font-bold text-amber-400 uppercase tracking-wide">
              {BLOCK_TYPE_LABELS[block.type] || block.type}
            </span>
            <span className="text-stone-500">|</span>
            <span className="text-stone-300">
              {`${hoverRect.width}px × ${hoverRect.height}px`}
            </span>
            {block.isLocked && (
              <>
                <span className="text-stone-500">|</span>
                <span className="text-amber-300 font-bold flex items-center gap-1">
                  <Lock className="w-2.5 h-2.5" /> Locked
                </span>
              </>
            )}
          </div>
        )}

        {/* Drop indicator lines */}
        {dropPos === "before" && (
          <div className="absolute -top-2 inset-x-0 h-1 bg-stone-800 rounded-full z-40 pointer-events-none" />
        )}
        {dropPos === "after" && (
          <div className="absolute -bottom-2 inset-x-0 h-1 bg-stone-800 rounded-full z-40 pointer-events-none" />
        )}

        {/* Left handles: reorder grip + free move */}
        {isEditable && isSelected && !isPositionLocked && (
          <div className="absolute -top-3.5 left-2 flex items-center bg-stone-900 text-white rounded-lg shadow-md z-30 text-[10px] font-bold overflow-hidden">
            <span
              draggable
              onDragStart={(e) => {
                onSetDragBlockId(block.id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", block.id);
              }}
              onDragEnd={() => {
                onSetDragBlockId(null);
                onSetDropIndicator(null);
              }}
              className="flex items-center gap-1 px-2 py-1 hover:bg-stone-800 cursor-grab active:cursor-grabbing"
              title={isId ? "Seret untuk mengubah urutan blok" : "Drag to reorder block"}
            >
              <GripVertical className="w-3 h-3 text-stone-300" />
              <span className="hidden sm:inline">{isId ? "Urutkan" : "Reorder"}</span>
            </span>
            <span className="w-px h-4 bg-stone-700" />
            <span
              onMouseDown={(e) => onStartDrag(e, block.id)}
              className="flex items-center gap-1 px-2 py-1 hover:bg-stone-800 cursor-grab active:cursor-grabbing"
              title={isId ? "Tahan & geser untuk posisi bebas" : "Hold & drag for free positioning"}
            >
              <Move className="w-3 h-3 text-amber-300" />
              <span className="hidden sm:inline">{isId ? "Geser" : "Move"}</span>
              {isMoved && (
                <span className="font-mono text-[9px] text-stone-200 bg-stone-800 px-1 rounded">
                  ({block.x || 0}, {block.y || 0})
                </span>
              )}
            </span>
          </div>
        )}

        {/* Live drag tooltip */}
        {isDraggingThis && (
          <div className="absolute -top-9 left-1/2 -translate-x-1/2 bg-stone-900 text-white text-[10px] font-mono px-2.5 py-1 rounded-md shadow-xl z-50 flex items-center gap-1.5 pointer-events-none">
            <Move className="w-3 h-3 text-amber-300" />
            <span>
              X: {block.x || 0}px, Y: {block.y || 0}px {showGrid ? "(snap)" : ""}
            </span>
          </div>
        )}

        {/* Right floating toolbar */}
        {isEditable && isSelected && (
          <div className="absolute -top-3.5 right-2 flex items-center gap-0.5 bg-stone-900 text-white rounded-lg px-1.5 py-0.5 shadow-md z-30 text-[10px] font-bold">
            {isKop ? (
              <span className="text-amber-400 flex items-center gap-1 px-1">
                <Lock className="w-3 h-3" />
                <span>{isId ? "Kop Resmi Terkunci" : "Official Letterhead Locked"}</span>
              </span>
            ) : isFooter ? (
              <>
                <span className="text-amber-400 flex items-center gap-1 px-1">
                  <Lock className="w-3 h-3" />
                  <span>{isId ? "Footer Terkunci di Bawah" : "Pinned Bottom Footer"}</span>
                </span>
                <span className="w-px h-3.5 bg-stone-700 mx-0.5" />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectBlock(block.id);
                    onSetLeftReviewTab("COMMENTS");
                  }}
                  className="p-1 hover:bg-stone-800 text-stone-300 hover:text-white rounded cursor-pointer"
                  title={isId ? "Komentar Blok" : "Comment on block"}
                >
                  <MessageSquare className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteBlock(block.id);
                  }}
                  className="p-1 hover:bg-rose-600 rounded text-rose-300 hover:text-white cursor-pointer"
                  title={isId ? "Hapus Footer" : "Delete Footer"}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </>
            ) : (
              <>
                <span className="text-stone-400 font-mono px-1">#{idx + 1}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectBlock(block.id);
                    onSetLeftReviewTab("COMMENTS");
                  }}
                  className="p-1 hover:bg-stone-800 text-stone-300 hover:text-white rounded cursor-pointer"
                  title={isId ? "Komentar Blok" : "Comment on block"}
                >
                  <MessageSquare className="w-3 h-3" />
                </button>
                <span className="w-px h-3.5 bg-stone-700 mx-0.5" />
                {(
                  [
                    { v: "LEFT", icon: AlignLeft, label: isId ? "Rata Kiri" : "Align Left" },
                    { v: "CENTER", icon: AlignCenter, label: isId ? "Rata Tengah" : "Align Center" },
                    { v: "RIGHT", icon: AlignRight, label: isId ? "Rata Kanan" : "Align Right" },
                    { v: "JUSTIFY", icon: AlignJustify, label: isId ? "Rata Kiri-Kanan" : "Justify" },
                  ] as const
                ).map(({ v, icon: AIcon, label }) => {
                  const curA = normalizeHorizontalAlign(
                    block.alignment || block.align,
                    block.type === "HEADER"
                      ? "CENTER"
                      : block.type === "SIGNATURE_COLUMN" || block.type === "SIGNATURE_STAMP"
                      ? "RIGHT"
                      : "LEFT"
                  );
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateBlock(block.id, { alignment: v });
                      }}
                      className={cn(
                        "p-1 rounded cursor-pointer transition-colors",
                        curA === v
                          ? "bg-white text-stone-900"
                          : "text-stone-300 hover:bg-stone-800 hover:text-white"
                      )}
                      title={label}
                    >
                      <AIcon className="w-3 h-3" />
                    </button>
                  );
                })}
                <span className="w-px h-3.5 bg-stone-700 mx-0.5" />
                {isMoved && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onResetBlockPosition(block.id);
                    }}
                    className="p-1 hover:bg-stone-800 text-amber-300 hover:text-white rounded cursor-pointer"
                    title={isId ? "Reset posisi ke alur dokumen (0, 0)" : "Reset position to flow (0, 0)"}
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onMoveBlock(block.id, "UP");
                  }}
                  disabled={idx <= 1}
                  className="p-1 hover:bg-stone-800 disabled:opacity-30 rounded cursor-pointer"
                  title={isId ? "Pindah ke atas" : "Move up"}
                >
                  <ChevronUp className="w-3 h-3" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onMoveBlock(block.id, "DOWN");
                  }}
                  disabled={
                    idx >= (firstFooterIdx >= 0 ? firstFooterIdx - 1 : totalBlocksCount - 1)
                  }
                  className="p-1 hover:bg-stone-800 disabled:opacity-30 rounded cursor-pointer"
                  title={isId ? "Pindah ke bawah" : "Move down"}
                >
                  <ChevronDown className="w-3 h-3" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onDuplicateBlock(block.id);
                  }}
                  className="p-1 hover:bg-stone-800 rounded cursor-pointer"
                  title={isId ? "Duplikat (Ctrl+D)" : "Duplicate (Ctrl+D)"}
                >
                  <Copy className="w-3 h-3" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteBlock(block.id);
                  }}
                  className="p-1 hover:bg-rose-600 rounded text-rose-300 hover:text-white cursor-pointer"
                  title={isId ? "Hapus (Delete)" : "Delete (Del)"}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </>
            )}
          </div>
        )}

        {/* Resize handles */}
        {isEditable && isSelected && !isPositionLocked && (
          <>
            <div
              onMouseDown={(e) => onStartResize(e, block.id, "se")}
              className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-stone-900 border-2 border-white rounded-xs shadow-md cursor-nwse-resize z-40 hover:scale-125 transition-transform"
              title={isId ? "Tahan & geser untuk ubah ukuran" : "Hold & drag to resize"}
            />
            <div
              onMouseDown={(e) => onStartResize(e, block.id, "s")}
              className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-8 h-2 bg-stone-700/80 border border-white rounded-full shadow-2xs cursor-ns-resize z-40 hover:bg-stone-900 transition-colors"
            />
            <div
              onMouseDown={(e) => onStartResize(e, block.id, "e")}
              className="absolute top-1/2 -right-1 -translate-y-1/2 w-2 h-8 bg-stone-700/80 border border-white rounded-full shadow-2xs cursor-ew-resize z-40 hover:bg-stone-900 transition-colors"
            />
            {isResizingThis && liveDimensions && (
              <div className="absolute -bottom-8 right-0 bg-stone-900/90 text-white text-[10px] font-mono px-2 py-0.5 rounded shadow-lg z-50 pointer-events-none">
                {liveDimensions.width}px × {liveDimensions.height}px
              </div>
            )}
          </>
        )}

        {/* Block body */}
        <BlockContent
          block={block}
          editable={isEditable && !isKop && !isMergePreview}
          isId={isId}
          documentId={documentId}
          documentCode={effectiveDocCode}
          docType={docType}
          isApproved={isApproved}
          department={department}
          isSelected={isSelected}
          onUpdate={handleUpdate}
          onSelectBlock={handleSelectSelf}
          onTableColResizeStart={onTableColResizeStart}
          onTableRowResizeStart={onTableRowResizeStart}
          tocEntries={tocEntries}
          onJumpToBlock={onJumpToBlock}
          onRefreshToc={onRefreshToc}
          equationNumber={equationNumber}
          approvedByName={approvedByName}
          createdByName={createdByName}
        />

        {/* Footnote & Endnote Superscript Reference Badges */}
        {(blockFootnotes.length > 0 || blockEndnotes.length > 0) && (
          <div className="mt-0.5 flex flex-wrap items-center gap-1 select-none">
            {blockFootnotes.map((fn) => (
              <button
                key={fn.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSetLeftReviewTab("REFS");
                }}
                title={`Footnote [${fn.number}]: ${fn.text}`}
                className="text-[9px] font-mono font-bold text-stone-700 bg-stone-100 border border-stone-200 px-1 rounded cursor-pointer hover:bg-stone-200"
              >
                ^{fn.number}
              </button>
            ))}
            {blockEndnotes.map((en) => (
              <button
                key={en.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSetLeftReviewTab("REFS");
                }}
                title={`Endnote [e${en.number}]: ${en.text}`}
                className="text-[9px] font-mono font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1 rounded cursor-pointer hover:bg-amber-100"
              >
                ^e{en.number}
              </button>
            ))}
          </div>
        )}

        {/* Non-Printing Formatting Marks (¶) */}
        {showFormattingMarks && !isKop && (
          <span
            data-export-ignore="true"
            className="absolute bottom-1 right-1.5 text-[10px] font-mono text-stone-500/80 select-none pointer-events-none print:hidden"
            title={`Block: ${block.type} | Indent: ${block.indentLeftMm || 0}mm / 1st: ${block.firstLineIndentMm || 0}mm`}
          >
            {block.indentLeftMm || block.firstLineIndentMm
              ? `⇥${block.indentLeftMm || 0}mm `
              : ""}
            ¶
          </span>
        )}

        {/* Inline Redline Diff on Canvas */}
        {pendingTrackChangesForBlock.length > 0 && (
          <InlineRedlineDiffBanner
            change={pendingTrackChangesForBlock[pendingTrackChangesForBlock.length - 1]}
            mode={markupDisplayMode}
            onAccept={onAcceptTrackedChange}
            onReject={onRejectTrackedChange}
          />
        )}
      </div>
    </BlockHeightTracker>
  );
});

export type StudioDragStateAlias = DragState;
export type StudioResizeStateAlias = ResizeState;
