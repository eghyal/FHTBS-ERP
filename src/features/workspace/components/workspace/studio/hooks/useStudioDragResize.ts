import React, { useState, useEffect, useCallback } from "react";
import { DocBlock } from "@/types/workspace";
import {
  BLOCK_TYPE_LABELS,
  DragGuideState,
  DragState,
  ResizeState,
} from "@/features/workspace/components/workspace/studio/studioConfig";

interface UseStudioDragResizeParams {
  isId: boolean;
  zoomLevel: number;
  showGrid: boolean;
  blocksRef: React.MutableRefObject<DocBlock[]>;
  sheetRef: React.RefObject<HTMLDivElement | null>;
  blocksContainerRef: React.RefObject<HTMLDivElement | null>;
  setBlocksState: React.Dispatch<React.SetStateAction<DocBlock[]>>;
  setSelectedBlockId: React.Dispatch<React.SetStateAction<string | null>>;
  applyBlocks: (next: DocBlock[], opts?: { history?: boolean }) => void;
  updateBlock: (id: string, updates: Partial<DocBlock>) => void;
}

export function useStudioDragResize({
  isId,
  zoomLevel,
  showGrid,
  blocksRef,
  sheetRef,
  blocksContainerRef,
  setBlocksState,
  setSelectedBlockId,
  applyBlocks,
  updateBlock,
}: UseStudioDragResizeParams) {
  const [dragging, setDragging] = useState<DragState | null>(null);
  const [resizing, setResizing] = useState<ResizeState | null>(null);
  const [liveDimensions, setLiveDimensions] = useState<{ width: number; height: number } | null>(null);
  const [alignGuides, setAlignGuides] = useState<DragGuideState | null>(null);

  const [selectionToolbar, setSelectionToolbar] = useState<{
    visible: boolean;
    x: number;
    y: number;
    selectedText: string;
    targetInput: HTMLInputElement | HTMLTextAreaElement | null;
    blockId?: string | null;
  }>({
    visible: false,
    x: 0,
    y: 0,
    selectedText: "",
    targetInput: null,
    blockId: null,
  });

  const [dragBlockId, setDragBlockId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{ id: string; pos: "before" | "after" } | null>(null);

  const [tableResizing, setTableResizing] = useState<{
    blockId: string;
    type: "col" | "row";
    index: number;
    startX: number;
    startY: number;
    initialSize: number;
  } | null>(null);

  const handleTableColResizeStart = useCallback(
    (e: React.MouseEvent, blockId: string, colIndex: number, currentWidth: number) => {
      e.stopPropagation();
      e.preventDefault();
      setTableResizing({
        blockId,
        type: "col",
        index: colIndex,
        startX: e.clientX,
        startY: e.clientY,
        initialSize: currentWidth || 120,
      });
    },
    []
  );

  const handleTableRowResizeStart = useCallback(
    (e: React.MouseEvent, blockId: string, rowIndex: number, currentHeight: number) => {
      e.stopPropagation();
      e.preventDefault();
      setTableResizing({
        blockId,
        type: "row",
        index: rowIndex,
        startX: e.clientX,
        startY: e.clientY,
        initialSize: currentHeight || 36,
      });
    },
    []
  );

  /* ---------- Free-position drag with Smart Magnetic Alignment ---------- */
  useEffect(() => {
    if (!dragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      const zoomFactor = zoomLevel / 100;
      const deltaX = (e.clientX - dragging.startX) / zoomFactor;
      const deltaY = (e.clientY - dragging.startY) / zoomFactor;

      let newX = Math.round(dragging.initialX + deltaX);
      let newY = Math.round(dragging.initialY + deltaY);
      if (showGrid) {
        newX = Math.round(newX / 10) * 10;
        newY = Math.round(newY / 10) * 10;
      }

      let snappedVertical: { x: number; label: string } | undefined;
      let snappedHorizontal: { y: number; label: string } | undefined;

      const movingEl = document.getElementById("doc-container-" + dragging.blockId);
      const containerEl = blocksContainerRef.current;
      const sheetEl = sheetRef.current;
      if (movingEl && (containerEl || sheetEl)) {
        const SNAP_THRESHOLD = 7;
        const blockW = movingEl.offsetWidth;
        const blockH = movingEl.offsetHeight;

        const naturalLeft = movingEl.offsetLeft;
        const naturalTop = movingEl.offsetTop;

        const candidateLeft = naturalLeft + newX;
        const candidateRight = candidateLeft + blockW;
        const candidateCenterX = candidateLeft + blockW / 2;

        const candidateTop = naturalTop + newY;
        const candidateBottom = candidateTop + blockH;
        const candidateCenterY = candidateTop + blockH / 2;

        const contentWidth = containerEl ? containerEl.clientWidth : sheetEl!.clientWidth - 96;
        const contentHeight = containerEl ? containerEl.clientHeight : sheetEl!.clientHeight - 96;
        const contentCenterX = contentWidth / 2;
        const contentCenterY = contentHeight / 2;

        if (Math.abs(candidateCenterX - contentCenterX) <= SNAP_THRESHOLD) {
          newX = Math.round(contentCenterX - naturalLeft - blockW / 2);
          snappedVertical = {
            x: Math.round(contentCenterX),
            label: isId ? "Garis Tengah Kanvas (Center X)" : "Canvas Center X",
          };
        } else if (Math.abs(candidateLeft - 0) <= SNAP_THRESHOLD) {
          newX = Math.round(0 - naturalLeft);
          snappedVertical = {
            x: 0,
            label: isId ? "Batas Margin Kiri (0px)" : "Left Margin (0px)",
          };
        } else if (Math.abs(candidateRight - contentWidth) <= SNAP_THRESHOLD) {
          newX = Math.round(contentWidth - naturalLeft - blockW);
          snappedVertical = {
            x: Math.round(contentWidth),
            label: isId ? "Batas Margin Kanan" : "Right Margin",
          };
        }

        if (Math.abs(newY) <= SNAP_THRESHOLD) {
          newY = 0;
          snappedHorizontal = {
            y: Math.round(naturalTop),
            label: isId ? "Posisi Alur Normal (Y: 0px)" : "Natural Flow (Y: 0px)",
          };
        } else if (Math.abs(candidateCenterY - contentCenterY) <= SNAP_THRESHOLD) {
          newY = Math.round(contentCenterY - naturalTop - blockH / 2);
          snappedHorizontal = {
            y: Math.round(contentCenterY),
            label: isId ? "Garis Tengah Kanvas (Vertikal)" : "Canvas Vertical Center",
          };
        }

        for (const other of blocksRef.current) {
          if (other.id === dragging.blockId) continue;
          const otherEl = document.getElementById("doc-container-" + other.id);
          if (!otherEl) continue;

          const otherW = otherEl.offsetWidth;
          const otherH = otherEl.offsetHeight;
          const otherLeft = otherEl.offsetLeft + (other.x || 0);
          const otherRight = otherLeft + otherW;
          const otherCenterX = otherLeft + otherW / 2;

          const otherTop = otherEl.offsetTop + (other.y || 0);
          const otherBottom = otherTop + otherH;
          const otherCenterY = otherTop + otherH / 2;
          const otherLabel = other.title || BLOCK_TYPE_LABELS[other.type] || other.type;

          if (!snappedVertical && Math.abs(candidateCenterX - otherCenterX) <= SNAP_THRESHOLD) {
            newX = Math.round(otherCenterX - naturalLeft - blockW / 2);
            snappedVertical = {
              x: Math.round(otherCenterX),
              label: isId ? `Sejajar Tengah (${otherLabel})` : `Align Center (${otherLabel})`,
            };
          }
          if (!snappedVertical && Math.abs(candidateLeft - otherLeft) <= SNAP_THRESHOLD) {
            newX = Math.round(otherLeft - naturalLeft);
            snappedVertical = {
              x: Math.round(otherLeft),
              label: isId ? `Rata Kiri (${otherLabel})` : `Align Left (${otherLabel})`,
            };
          }
          if (!snappedVertical && Math.abs(candidateRight - otherRight) <= SNAP_THRESHOLD) {
            newX = Math.round(otherRight - naturalLeft - blockW);
            snappedVertical = {
              x: Math.round(otherRight),
              label: isId ? `Rata Kanan (${otherLabel})` : `Align Right (${otherLabel})`,
            };
          }

          if (!snappedHorizontal && Math.abs(candidateCenterY - otherCenterY) <= SNAP_THRESHOLD) {
            newY = Math.round(otherCenterY - naturalTop - blockH / 2);
            snappedHorizontal = {
              y: Math.round(otherCenterY),
              label: isId ? `Sejajar Tengah Y (${otherLabel})` : `Align Middle Y (${otherLabel})`,
            };
          }
          if (!snappedHorizontal && Math.abs(candidateTop - otherTop) <= SNAP_THRESHOLD) {
            newY = Math.round(otherTop - naturalTop);
            snappedHorizontal = {
              y: Math.round(otherTop),
              label: isId ? `Rata Atas (${otherLabel})` : `Align Top (${otherLabel})`,
            };
          }
          if (!snappedHorizontal && Math.abs(candidateBottom - otherBottom) <= SNAP_THRESHOLD) {
            newY = Math.round(otherBottom - naturalTop - blockH);
            snappedHorizontal = {
              y: Math.round(otherBottom),
              label: isId ? `Rata Bawah (${otherLabel})` : `Align Bottom (${otherLabel})`,
            };
          }
        }
      }

      setAlignGuides(
        snappedVertical || snappedHorizontal
          ? { vertical: snappedVertical, horizontal: snappedHorizontal }
          : null
      );

      newX = Math.max(-160, Math.min(820, newX));
      newY = Math.max(-120, Math.min(4000, newY));

      const next = blocksRef.current.map((b) =>
        b.id === dragging.blockId ? { ...b, x: newX, y: newY } : b
      );
      blocksRef.current = next;
      setBlocksState(next);
    };

    const handleMouseUp = () => {
      setAlignGuides(null);
      applyBlocks(blocksRef.current);
      setDragging(null);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [dragging, zoomLevel, showGrid, applyBlocks, isId, blocksRef, blocksContainerRef, sheetRef, setBlocksState]);

  const handleStartDrag = useCallback(
    (e: React.MouseEvent, blockId: string) => {
      e.preventDefault();
      e.stopPropagation();
      const currentBlock = blocksRef.current.find((b) => b.id === blockId);
      if (
        !currentBlock ||
        currentBlock.isLocked ||
        currentBlock.type === "OFFICIAL_LETTERHEAD" ||
        currentBlock.type === "FOOTER" ||
        currentBlock.type === "FOOTER_BLOCK"
      ) {
        return;
      }
      setSelectedBlockId(blockId);
      setDragging({
        blockId,
        startX: e.clientX,
        startY: e.clientY,
        initialX: currentBlock.x || 0,
        initialY: currentBlock.y || 0,
      });
    },
    [blocksRef, setSelectedBlockId]
  );

  /* ---------- Resize handles ---------- */
  useEffect(() => {
    if (!resizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      const zoomFactor = zoomLevel / 100;
      const deltaX = (e.clientX - resizing.startX) / zoomFactor;
      const deltaY = (e.clientY - resizing.startY) / zoomFactor;

      let newWidth = resizing.startWidth;
      let newHeight = resizing.startHeight;
      if (resizing.handle === "se" || resizing.handle === "e") {
        newWidth = Math.max(220, Math.min(780, Math.round(resizing.startWidth + deltaX)));
        if (showGrid) newWidth = Math.round(newWidth / 10) * 10;
      }
      if (resizing.handle === "se" || resizing.handle === "s") {
        newHeight = Math.max(60, Math.min(1200, Math.round(resizing.startHeight + deltaY)));
        if (showGrid) newHeight = Math.round(newHeight / 10) * 10;
      }
      setLiveDimensions({ width: newWidth, height: newHeight });
      const next = blocksRef.current.map((b) =>
        b.id === resizing.blockId
          ? {
              ...b,
              width: newWidth,
              height: newHeight,
              ...(b.type === "IMAGE" || b.type === "image"
                ? {
                    mediaData: {
                      ...(b.mediaData || { mediaType: "IMAGE" }),
                      widthPx: newWidth,
                      heightPx: newHeight,
                    },
                  }
                : {}),
            }
          : b
      );
      blocksRef.current = next;
      setBlocksState(next);
    };

    const handleMouseUp = () => {
      applyBlocks(blocksRef.current);
      setResizing(null);
      setLiveDimensions(null);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [resizing, zoomLevel, showGrid, applyBlocks, blocksRef, setBlocksState]);

  const handleStartResize = useCallback(
    (e: React.MouseEvent, blockId: string, handle: "se" | "e" | "s") => {
      e.preventDefault();
      e.stopPropagation();
      const containerElem = document.getElementById(`doc-container-${blockId}`);
      if (!containerElem) return;
      const rect = containerElem.getBoundingClientRect();
      const currentBlock = blocksRef.current.find((b) => b.id === blockId);
      if (
        !currentBlock ||
        currentBlock.isLocked ||
        currentBlock.type === "OFFICIAL_LETTERHEAD" ||
        currentBlock.type === "FOOTER" ||
        currentBlock.type === "FOOTER_BLOCK"
      ) {
        return;
      }
      const startW = typeof currentBlock?.width === "number" ? currentBlock.width : rect.width;
      const startH = typeof currentBlock?.height === "number" ? currentBlock.height : rect.height;
      setResizing({
        blockId,
        handle,
        startX: e.clientX,
        startY: e.clientY,
        startWidth: startW,
        startHeight: startH,
      });
      setLiveDimensions({ width: Math.round(startW), height: Math.round(startH) });
    },
    [blocksRef]
  );

  /* ---------- Table Column & Row Resizing ---------- */
  useEffect(() => {
    if (!tableResizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      const zoomFactor = zoomLevel / 100;
      const targetBlock = blocksRef.current.find((b) => b.id === tableResizing.blockId);
      if (!targetBlock || !targetBlock.tableData) return;

      if (tableResizing.type === "col") {
        const deltaX = (e.clientX - tableResizing.startX) / zoomFactor;
        const newWidth = Math.max(40, Math.round(tableResizing.initialSize + deltaX));
        const colWidths = [
          ...(targetBlock.tableData.colWidths || targetBlock.tableData.headers.map(() => 120)),
        ];
        colWidths[tableResizing.index] = newWidth;
        updateBlock(targetBlock.id, {
          tableData: {
            ...targetBlock.tableData,
            colWidths,
          },
        });
      } else {
        const deltaY = (e.clientY - tableResizing.startY) / zoomFactor;
        const newHeight = Math.max(24, Math.round(tableResizing.initialSize + deltaY));
        const rowHeights = [
          ...(targetBlock.tableData.rowHeights || targetBlock.tableData.rows.map(() => 36)),
        ];
        rowHeights[tableResizing.index] = newHeight;
        updateBlock(targetBlock.id, {
          tableData: {
            ...targetBlock.tableData,
            rowHeights,
          },
        });
      }
    };

    const handleMouseUp = () => {
      setTableResizing(null);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [tableResizing, zoomLevel, updateBlock, blocksRef]);

  /* ---------- Selection & Floating Text Toolbar ---------- */
  useEffect(() => {
    const handleSelection = () => {
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA") &&
        sheetRef.current?.contains(activeEl)
      ) {
        const input = activeEl as HTMLInputElement | HTMLTextAreaElement;
        const start = input.selectionStart ?? 0;
        const end = input.selectionEnd ?? 0;
        if (start !== end) {
          const text = input.value.slice(start, end).trim();
          if (text.length > 0) {
            const rect = input.getBoundingClientRect();
            const container = input.closest("[data-block-id]");
            const blockId = container?.getAttribute("data-block-id") || null;
            if (blockId) {
              setSelectedBlockId(blockId);
            }
            setSelectionToolbar({
              visible: true,
              x: rect.left + rect.width / 2,
              y: Math.max(12, rect.top - 54),
              selectedText: text,
              targetInput: input,
              blockId,
            });
            return;
          }
        }
      }

      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        if (sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          if (sheetRef.current && sheetRef.current.contains(range.commonAncestorContainer)) {
            const rect = range.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              const node = range.commonAncestorContainer;
              const elem = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
              const container = elem?.closest?.("[data-block-id]");
              const blockId = container?.getAttribute("data-block-id") || null;
              if (blockId) {
                setSelectedBlockId(blockId);
              }
              setSelectionToolbar({
                visible: true,
                x: rect.left + rect.width / 2,
                y: Math.max(12, rect.top - 54),
                selectedText: sel.toString(),
                targetInput: null,
                blockId,
              });
              return;
            }
          }
        }
      }

      setSelectionToolbar((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    };

    document.addEventListener("selectionchange", handleSelection);
    window.addEventListener("mouseup", handleSelection);
    window.addEventListener("keyup", handleSelection);
    return () => {
      document.removeEventListener("selectionchange", handleSelection);
      window.removeEventListener("mouseup", handleSelection);
      window.removeEventListener("keyup", handleSelection);
    };
  }, [sheetRef, setSelectedBlockId]);

  const handleWrapSelection = useCallback(
    (prefix: string, suffix: string) => {
      if (selectionToolbar.targetInput) {
        const input = selectionToolbar.targetInput;
        const start = input.selectionStart ?? 0;
        const end = input.selectionEnd ?? 0;
        const val = input.value;
        const sel = val.slice(start, end);
        let newVal: string;
        if (
          sel.startsWith(prefix) &&
          sel.endsWith(suffix) &&
          sel.length >= prefix.length + suffix.length
        ) {
          newVal =
            val.slice(0, start) +
            sel.slice(prefix.length, sel.length - suffix.length) +
            val.slice(end);
        } else {
          newVal = val.slice(0, start) + prefix + sel + suffix + val.slice(end);
        }
        const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
          input instanceof HTMLTextAreaElement
            ? window.HTMLTextAreaElement.prototype
            : window.HTMLInputElement.prototype,
          "value"
        )?.set;
        if (nativeInputValueSetter) {
          nativeInputValueSetter.call(input, newVal);
        } else {
          input.value = newVal;
        }
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    },
    [selectionToolbar.targetInput]
  );

  const handleTransformCase = useCallback(() => {
    if (selectionToolbar.targetInput) {
      const input = selectionToolbar.targetInput;
      const start = input.selectionStart ?? 0;
      const end = input.selectionEnd ?? 0;
      const val = input.value;
      const sel = val.slice(start, end);
      let transformed: string;
      if (sel === sel.toUpperCase()) {
        transformed = sel.toLowerCase();
      } else if (sel === sel.toLowerCase()) {
        transformed = sel.replace(/\b\w/g, (c) => c.toUpperCase());
      } else {
        transformed = sel.toUpperCase();
      }
      const newVal = val.slice(0, start) + transformed + val.slice(end);
      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
        input instanceof HTMLTextAreaElement
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype,
        "value"
      )?.set;
      if (nativeInputValueSetter) {
        nativeInputValueSetter.call(input, newVal);
      } else {
        input.value = newVal;
      }
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }, [selectionToolbar.targetInput]);

  return {
    dragging,
    resizing,
    liveDimensions,
    alignGuides,
    selectionToolbar,
    setSelectionToolbar,
    dragBlockId,
    setDragBlockId,
    dropIndicator,
    setDropIndicator,
    tableResizing,
    handleTableColResizeStart,
    handleTableRowResizeStart,
    handleStartDrag,
    handleStartResize,
    handleWrapSelection,
    handleTransformCase,
  };
}
