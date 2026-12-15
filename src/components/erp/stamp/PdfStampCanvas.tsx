import React, { useEffect, useRef, useState, useCallback } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCw,
  RotateCcw,
  Trash2,
  Layers,
  CheckCircle2,
  Upload,
  FlipHorizontal2,
  FlipVertical2,
  AlignCenterHorizontal,
  AlignCenterVertical,
  Copy,
  PanelLeft,
  Lock,
  Unlock,
  Minus,
  Plus,
  ArrowUp,
  ArrowDown,
  FileText,
  LayoutGrid,
  Undo2,
  Redo2,
  Grid3X3,
  Magnet,
  Eye,
  PenTool,
  Droplets,
  Type as TypeIcon,
} from "lucide-react";
import { cn } from "@/utils/format";
import { QrSigBadge } from "@/components/shared/QrSigBadge";
import { formatAnonymousQrSigCode } from "@/utils/sealFormatting";
import {
  doesPlacementApplyToPage,
  hasDynamicTokens,
  resolveStampTokens,
} from "@/utils/stampPlacementUtils";
import {
  generatePresetTextStampPng,
  getPngAspectRatioFromDataUrl,
  resolveSealInkPalette,
  type StampPlacementItem,
} from "@/utils/stampConverter";
import {
  STAMP_TEMPLATE_DRAG_MIME,
  type StampTemplatePayload,
} from "./FloatingTemplateWindow";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

export interface PdfStampCanvasProps {
  pdfSource: ArrayBuffer | Uint8Array | string | null;
  placements: StampPlacementItem[];
  selectedPlacementId: string | null;
  onSelectPlacement: (id: string | null) => void;
  onUpdatePlacement: (
    id: string,
    patch: Partial<StampPlacementItem>,
    options?: { recordHistory?: boolean },
  ) => void;
  onBeginGesture?: () => void;
  onDeletePlacement: (id: string) => void;
  onDuplicatePlacement: (id: string) => void;
  onReorderPlacement?: (id: string, direction: "forward" | "backward") => void;
  onPageCountDetected?: (count: number) => void;
  onPageSizeDetected?: (size: { width: number; height: number; aspectRatio: number }) => void;
  onDropPdfFile?: (file: File) => void;
  onDropTemplate?: (
    template: StampTemplatePayload,
    coords: { xCenterPct: number; yCenterPct: number },
  ) => void;
  onTriggerUploadPdf?: () => void;
  isTemplatesOpen?: boolean;
  onToggleTemplates?: () => void;
  onOpenSignaturePad?: () => void;
  onOpenDynamicTextModal?: () => void;
  onOpenWatermarkModal?: () => void;
  onOpenLivePreview?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  showGrid?: boolean;
  onToggleGrid?: () => void;
  snapEnabled?: boolean;
  onToggleSnap?: () => void;
  workspaceContainerRef?: React.RefObject<HTMLDivElement | null>;
  floatingOverlay?: React.ReactNode;
  currentPage: number;
  onPageChange: (page: number) => void;
  visualMode: "DIRECT" | "DRAFT" | "APPROVED";
  locked?: boolean;
  hidePlacementsOverlay?: boolean;
  docId?: string;
  docCode?: string;
  actorName?: string | null;
  approverUsername?: string | null;
  approverName?: string | null;
  approverRole?: string | null;
  approvedAt?: string | null;
  qrsigToken?: string | null;
  qrsigKid?: string | null;
}

interface PageSize {
  width: number;
  height: number;
}

type ResizeHandleDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const PdfStampCanvas: React.FC<PdfStampCanvasProps> = ({
  pdfSource,
  placements,
  selectedPlacementId,
  onSelectPlacement,
  onUpdatePlacement,
  onBeginGesture,
  onDeletePlacement,
  onDuplicatePlacement,
  onReorderPlacement,
  onPageCountDetected,
  onPageSizeDetected,
  onDropPdfFile,
  onDropTemplate,
  onTriggerUploadPdf,
  isTemplatesOpen = false,
  onToggleTemplates,
  onOpenSignaturePad,
  onOpenDynamicTextModal,
  onOpenWatermarkModal,
  onOpenLivePreview,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  showGrid = false,
  onToggleGrid,
  snapEnabled = true,
  onToggleSnap,
  workspaceContainerRef,
  floatingOverlay,
  currentPage,
  onPageChange,
  visualMode,
  locked = false,
  hidePlacementsOverlay = false,
  docId,
  docCode,
  actorName,
  approverUsername,
  approverName: _approverName,
  approverRole: _approverRole,
  approvedAt,
  qrsigToken,
  qrsigKid: _qrsigKid,
}) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [zoom, setZoom] = useState<number>(1.0);
  const [showThumbs, setShowThumbs] = useState<boolean>(true);
  const [lockAspectRatio, setLockAspectRatio] = useState<boolean>(true);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<PageSize>({ width: 595, height: 842 });
  const [thumbs, setThumbs] = useState<{ page: number; dataUrl: string }[]>([]);
  const [snapGuide, setSnapGuide] = useState<{
    xGuide: number | null;
    yGuide: number | null;
  }>({
    xGuide: null,
    yGuide: null,
  });
  const [activeRotationReadout, setActiveRotationReadout] = useState<number | null>(null);
  const [isDragFileOver, setIsDragFileOver] = useState(false);
  const [isTemplateDragOverPage, setIsTemplateDragOverPage] = useState(false);

  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageOverlayRef = useRef<HTMLDivElement | null>(null);
  const internalWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const effectiveWorkspaceRef = workspaceContainerRef || internalWorkspaceRef;
  const renderTaskRef = useRef<any>(null);
  const onPageSizeDetectedRef = useRef(onPageSizeDetected);
  onPageSizeDetectedRef.current = onPageSizeDetected;

  const selectedPlacement = placements.find((p) => p.id === selectedPlacementId) || null;

  // Load PDF binary or URL into pdf.js
  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let activeDoc: pdfjsLib.PDFDocumentProxy | null = null;

    const load = async () => {
      if (!pdfSource) {
        setPdfDoc(null);
        setNumPages(0);
        setThumbs([]);
        return;
      }
      setLoadingPdf(true);
      setPdfError(null);
      try {
        const srcClone =
          pdfSource instanceof Uint8Array
            ? { data: new Uint8Array(pdfSource) }
            : pdfSource instanceof ArrayBuffer
              ? { data: new Uint8Array(pdfSource.slice(0)) }
              : { url: pdfSource, withCredentials: true };

        loadingTask = pdfjsLib.getDocument(srcClone);
        activeDoc = await loadingTask.promise;
        if (cancelled) {
          loadingTask.destroy().catch(() => {});
          return;
        }
        setPdfDoc(activeDoc);
        setNumPages(activeDoc.numPages);
        setLoadingPdf(false);
        onPageCountDetected?.(activeDoc.numPages);

        const renderThumb = async (pageNum: number) => {
          const pg = await activeDoc!.getPage(pageNum);
          if (cancelled) return null;
          const vp = pg.getViewport({ scale: 0.22 });
          const c = document.createElement("canvas");
          c.width = Math.max(40, Math.round(vp.width));
          c.height = Math.max(56, Math.round(vp.height));
          const cctx = c.getContext("2d");
          let dataUrl: string | null = null;
          if (cctx) {
            await pg.render({ canvasContext: cctx, viewport: vp, canvas: c }).promise;
            if (!cancelled) {
              dataUrl = c.toDataURL("image/png");
            }
          }
          c.width = 0;
          c.height = 0;
          return dataUrl ? { page: pageNum, dataUrl } : null;
        };

        const waitForIdle = () =>
          new Promise<void>((resolve) => {
            const w = window as any;
            if (typeof w.requestIdleCallback === "function") {
              w.requestIdleCallback(() => resolve(), { timeout: 120 });
            } else {
              window.setTimeout(resolve, 16);
            }
          });

        const maxThumbs = Math.min(activeDoc.numPages, 24);
        const collected: { page: number; dataUrl: string }[] = [];
        setThumbs([]);

        // Render page 1 immediately so sidebar preview appears promptly
        if (maxThumbs >= 1 && !cancelled) {
          const first = await renderThumb(1);
          if (first && !cancelled) {
            collected.push(first);
            setThumbs([...collected]);
          }
        }

        // Queue remaining thumbnails lazily during idle windows without stalling main canvas
        for (let p = 2; p <= maxThumbs; p++) {
          if (cancelled) break;
          await waitForIdle();
          if (cancelled) break;
          const thumb = await renderThumb(p);
          if (thumb && !cancelled) {
            collected.push(thumb);
            if (p === maxThumbs || collected.length % 3 === 0) {
              setThumbs([...collected]);
            }
          }
        }
        if (!cancelled && collected.length > 0) {
          setThumbs([...collected]);
        }
      } catch (err: any) {
        if (!cancelled) {
          console.error("[PdfStampCanvas] Failed to load PDF:", err);
          setPdfError(err?.message || "Unable to parse PDF file.");
          setPdfDoc(null);
          setLoadingPdf(false);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
      if (loadingTask) {
        loadingTask.destroy().catch(() => {});
      } else if (activeDoc) {
        activeDoc.cleanup().catch(() => {});
      }
    };
  }, [pdfSource]); // eslint-disable-line react-hooks/exhaustive-deps

  // Render active page to main canvas
  useEffect(() => {
    let cancelled = false;
    const renderActivePage = async () => {
      if (!pdfDoc || !mainCanvasRef.current) return;
      const safePage = Math.max(1, Math.min(currentPage, pdfDoc.numPages));
      if (safePage !== currentPage) {
        onPageChange(safePage);
        return;
      }

      try {
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {}
        }
        const page = await pdfDoc.getPage(safePage);
        if (cancelled || !mainCanvasRef.current) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min(1.45, Math.max(0.7, 680 / baseViewport.width));
        const displayScale = fitScale * zoom;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const cssViewport = page.getViewport({ scale: displayScale });
        const renderViewport = page.getViewport({ scale: displayScale * dpr });

        const canvas = mainCanvasRef.current;
        canvas.width = Math.round(renderViewport.width);
        canvas.height = Math.round(renderViewport.height);
        canvas.style.width = `${Math.round(cssViewport.width)}px`;
        canvas.style.height = `${Math.round(cssViewport.height)}px`;
        const nextW = Math.round(cssViewport.width);
        const nextH = Math.round(cssViewport.height);
        setPageSize({
          width: nextW,
          height: nextH,
        });
        onPageSizeDetectedRef.current?.({
          width: baseViewport.width,
          height: baseViewport.height,
          aspectRatio: baseViewport.width / Math.max(1, baseViewport.height),
        });

        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const task = page.render({ canvasContext: ctx, viewport: renderViewport, canvas });
        renderTaskRef.current = task;
        await task.promise;
      } catch (err: any) {
        if (err?.name !== "RenderingCancelledException" && !cancelled) {
          console.warn("[PdfStampCanvas] Page render warning:", err);
        }
      }
    };

    renderActivePage();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
      }
    };
  }, [pdfDoc, currentPage, zoom, onPageChange]);

  // Keyboard shortcuts for fine-grained stamp control + undo/redo
  useEffect(() => {
    if (locked) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        if (onUndo && canUndo) {
          e.preventDefault();
          onUndo();
        }
        return;
      }
      if ((mod && e.key.toLowerCase() === "y") || (mod && e.shiftKey && e.key.toLowerCase() === "z")) {
        if (onRedo && canRedo) {
          e.preventDefault();
          onRedo();
        }
        return;
      }

      if (!selectedPlacement || selectedPlacement.locked) return;

      const step = e.shiftKey ? 0.02 : 0.005;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onUpdatePlacement(selectedPlacement.id, {
          xPct: Math.max(0, selectedPlacement.xPct - step),
        });
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onUpdatePlacement(selectedPlacement.id, {
          xPct: Math.min(1 - selectedPlacement.widthPct, selectedPlacement.xPct + step),
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        onUpdatePlacement(selectedPlacement.id, {
          yPct: Math.max(0, selectedPlacement.yPct - step),
        });
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        onUpdatePlacement(selectedPlacement.id, {
          yPct: Math.min(1 - selectedPlacement.heightPct, selectedPlacement.yPct + step),
        });
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        onDeletePlacement(selectedPlacement.id);
      } else if (e.key === "[") {
        e.preventDefault();
        onUpdatePlacement(selectedPlacement.id, {
          rotation: ((selectedPlacement.rotation || 0) - 15) < -180
            ? (selectedPlacement.rotation || 0) + 345
            : (selectedPlacement.rotation || 0) - 15,
        });
      } else if (e.key === "]") {
        e.preventDefault();
        onUpdatePlacement(selectedPlacement.id, {
          rotation: ((selectedPlacement.rotation || 0) + 15) > 180
            ? (selectedPlacement.rotation || 0) - 345
            : (selectedPlacement.rotation || 0) + 15,
        });
      } else if (e.key.toLowerCase() === "h") {
        e.preventDefault();
        onUpdatePlacement(selectedPlacement.id, { flipX: !selectedPlacement.flipX });
      } else if (e.key.toLowerCase() === "v") {
        e.preventDefault();
        onUpdatePlacement(selectedPlacement.id, { flipY: !selectedPlacement.flipY });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [locked, selectedPlacement, onUpdatePlacement, onDeletePlacement, onUndo, onRedo, canUndo, canRedo]);

  // Drag position with center / third / margin magnetic snap guides
  const beginDrag = useCallback(
    (e: React.PointerEvent, p: StampPlacementItem) => {
      if (locked) return;
      e.preventDefault();
      e.stopPropagation();
      onSelectPlacement(p.id);
      if (p.locked || p.watermarkMeta?.mode === "TILED") return;

      const overlay = stageOverlayRef.current;
      if (!overlay) return;
      const rect = overlay.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const origXPct = p.xPct;
      const origYPct = p.yPct;
      onBeginGesture?.();

      let rafId: number | null = null;
      let latestEvent: PointerEvent | null = null;

      const applyDragMove = (moveEvent: PointerEvent) => {
        const dxPct = (moveEvent.clientX - startX) / Math.max(1, rect.width);
        const dyPct = (moveEvent.clientY - startY) / Math.max(1, rect.height);
        let nextX = Math.max(0, Math.min(1 - p.widthPct, origXPct + dxPct));
        let nextY = Math.max(0, Math.min(1 - p.heightPct, origYPct + dyPct));

        let xGuide: number | null = null;
        let yGuide: number | null = null;

        if (snapEnabled && !moveEvent.altKey) {
          const centerX = nextX + p.widthPct / 2;
          const centerY = nextY + p.heightPct / 2;
          const margin = 0.05;
          const snapTol = 0.014;

          if (Math.abs(centerX - 0.5) < snapTol) {
            nextX = 0.5 - p.widthPct / 2;
            xGuide = 0.5;
          } else if (Math.abs(nextX - margin) < snapTol) {
            nextX = margin;
            xGuide = margin;
          } else if (Math.abs(nextX + p.widthPct - (1 - margin)) < snapTol) {
            nextX = 1 - margin - p.widthPct;
            xGuide = 1 - margin;
          }

          if (Math.abs(centerY - 0.5) < snapTol) {
            nextY = 0.5 - p.heightPct / 2;
            yGuide = 0.5;
          } else if (Math.abs(nextY - margin) < snapTol) {
            nextY = margin;
            yGuide = margin;
          } else if (Math.abs(nextY + p.heightPct - (1 - margin)) < snapTol) {
            nextY = 1 - margin - p.heightPct;
            yGuide = 1 - margin;
          }
        }

        setSnapGuide({ xGuide, yGuide });
        onUpdatePlacement(p.id, { xPct: nextX, yPct: nextY }, { recordHistory: false });
      };

      const onMove = (moveEvent: PointerEvent) => {
        latestEvent = moveEvent;
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (latestEvent) {
            const ev = latestEvent;
            latestEvent = null;
            applyDragMove(ev);
          }
        });
      };

      const onUp = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (latestEvent) {
          const ev = latestEvent;
          latestEvent = null;
          applyDragMove(ev);
        }
        setSnapGuide({ xGuide: null, yGuide: null });
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [locked, snapEnabled, onSelectPlacement, onBeginGesture, onUpdatePlacement],
  );

  // Full 8-handle resize (4 corners + 4 edges) with strict proportional lock
  const beginResize = useCallback(
    (e: React.PointerEvent, p: StampPlacementItem, dir: ResizeHandleDir) => {
      if (locked || p.locked) return;
      e.preventDefault();
      e.stopPropagation();

      const overlay = stageOverlayRef.current;
      if (!overlay) return;
      const rect = overlay.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const origX = p.xPct;
      const origY = p.yPct;
      const origW = p.widthPct;
      const origH = p.heightPct;
      const naturalPngAspect =
        visualMode === "DIRECT" ? getPngAspectRatioFromDataUrl(p.imageDataUrl) : null;
      const aspectPx =
        naturalPngAspect && naturalPngAspect > 0
          ? 1 / naturalPngAspect
          : (origH * rect.height) / Math.max(1, origW * rect.width);
      const isCorner = dir === "nw" || dir === "ne" || dir === "se" || dir === "sw";
      onBeginGesture?.();

      let rafId: number | null = null;
      let latestEvent: PointerEvent | null = null;

      const applyResizeMove = (moveEvent: PointerEvent) => {
        const dxPct = (moveEvent.clientX - startX) / Math.max(1, rect.width);
        const dyPct = (moveEvent.clientY - startY) / Math.max(1, rect.height);
        const keepRatio = lockAspectRatio && !moveEvent.altKey;

        if (keepRatio) {
          const minW = Math.max(0.04, (0.03 * rect.height) / Math.max(1, rect.width * aspectPx));
          const minH = Math.max(0.03, (0.04 * rect.width * aspectPx) / Math.max(1, rect.height));

          if (isCorner) {
            const maxWByX = dir.includes("e") ? 0.98 - origX : origX + origW;
            const maxHByY = dir.includes("s") ? 0.98 - origY : origY + origH;
            const maxWByY = (maxHByY * rect.height) / Math.max(1, rect.width * aspectPx);
            const maxW = Math.max(minW, Math.min(maxWByX, maxWByY, 0.92));

            let proposedW: number;
            if (Math.abs(dxPct * rect.width) >= Math.abs(dyPct * rect.height)) {
              proposedW = dir.includes("e") ? origW + dxPct : origW - dxPct;
            } else {
              const proposedH = dir.includes("s") ? origH + dyPct : origH - dyPct;
              proposedW = (proposedH * rect.height) / Math.max(1, rect.width * aspectPx);
            }

            const nextW = Math.max(minW, Math.min(maxW, proposedW));
            const nextH = (nextW * rect.width * aspectPx) / Math.max(1, rect.height);
            const nextX = dir.includes("w") ? origX + origW - nextW : origX;
            const nextY = dir.includes("n") ? origY + origH - nextH : origY;

            onUpdatePlacement(
              p.id,
              {
                xPct: nextX,
                yPct: nextY,
                widthPct: nextW,
                heightPct: nextH,
              },
              { recordHistory: false },
            );
            return;
          }

          if (dir === "e" || dir === "w") {
            const centerY = origY + origH / 2;
            const maxH = 2 * Math.min(centerY, 0.98 - centerY);
            const maxWByX = dir === "e" ? 0.98 - origX : origX + origW;
            const maxWByY = (maxH * rect.height) / Math.max(1, rect.width * aspectPx);
            const maxW = Math.max(minW, Math.min(maxWByX, maxWByY, 0.92));
            const proposedW = dir === "e" ? origW + dxPct : origW - dxPct;
            const nextW = Math.max(minW, Math.min(maxW, proposedW));
            const nextH = (nextW * rect.width * aspectPx) / Math.max(1, rect.height);
            const nextX = dir === "w" ? origX + origW - nextW : origX;
            const nextY = Math.max(0, Math.min(1 - nextH, centerY - nextH / 2));

            onUpdatePlacement(
              p.id,
              {
                xPct: nextX,
                yPct: nextY,
                widthPct: nextW,
                heightPct: nextH,
              },
              { recordHistory: false },
            );
            return;
          }

          // dir === "n" || dir === "s"
          const centerX = origX + origW / 2;
          const maxW = 2 * Math.min(centerX, 0.98 - centerX);
          const maxHByY = dir === "s" ? 0.98 - origY : origY + origH;
          const maxHByX = (maxW * rect.width * aspectPx) / Math.max(1, rect.height);
          const maxH = Math.max(minH, Math.min(maxHByY, maxHByX, 0.92));
          const proposedH = dir === "s" ? origH + dyPct : origH - dyPct;
          const nextH = Math.max(minH, Math.min(maxH, proposedH));
          const nextW = (nextH * rect.height) / Math.max(1, rect.width * aspectPx);
          const nextY = dir === "n" ? origY + origH - nextH : origY;
          const nextX = Math.max(0, Math.min(1 - nextW, centerX - nextW / 2));

          onUpdatePlacement(
            p.id,
            {
              xPct: nextX,
              yPct: nextY,
              widthPct: nextW,
              heightPct: nextH,
            },
            { recordHistory: false },
          );
          return;
        }

        let nextX = origX;
        let nextY = origY;
        let nextW = origW;
        let nextH = origH;

        if (dir.includes("e")) {
          nextW = Math.max(0.05, Math.min(0.95 - origX, origW + dxPct));
        }
        if (dir.includes("w")) {
          const maxShift = origW - 0.05;
          const shift = Math.max(-origX, Math.min(maxShift, dxPct));
          nextX = origX + shift;
          nextW = origW - shift;
        }
        if (dir.includes("s")) {
          nextH = Math.max(0.035, Math.min(0.95 - origY, origH + dyPct));
        }
        if (dir.includes("n")) {
          const maxShift = origH - 0.035;
          const shift = Math.max(-origY, Math.min(maxShift, dyPct));
          nextY = origY + shift;
          nextH = origH - shift;
        }

        onUpdatePlacement(
          p.id,
          {
            xPct: nextX,
            yPct: nextY,
            widthPct: nextW,
            heightPct: nextH,
          },
          { recordHistory: false },
        );
      };

      const onMove = (moveEvent: PointerEvent) => {
        latestEvent = moveEvent;
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (latestEvent) {
            const ev = latestEvent;
            latestEvent = null;
            applyResizeMove(ev);
          }
        });
      };

      const onUp = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (latestEvent) {
          const ev = latestEvent;
          latestEvent = null;
          applyResizeMove(ev);
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [locked, lockAspectRatio, visualMode, onBeginGesture, onUpdatePlacement],
  );

  // Direct on-canvas 360-degree rotation stem drag
  const beginRotate = useCallback(
    (e: React.PointerEvent, p: StampPlacementItem) => {
      if (locked || p.locked) return;
      e.preventDefault();
      e.stopPropagation();

      const overlay = stageOverlayRef.current;
      if (!overlay) return;
      const rect = overlay.getBoundingClientRect();
      const cx = rect.left + (p.xPct + p.widthPct / 2) * rect.width;
      const cy = rect.top + (p.yPct + p.heightPct / 2) * rect.height;
      onBeginGesture?.();

      let rafId: number | null = null;
      let latestEvent: PointerEvent | null = null;

      const applyRotateMove = (moveEvent: PointerEvent) => {
        const rad = Math.atan2(moveEvent.clientY - cy, moveEvent.clientX - cx);
        // Top handle sits at -90deg relative to horizontal axis
        let deg = Math.round((rad * 180) / Math.PI + 90);
        while (deg > 180) deg -= 360;
        while (deg < -180) deg += 360;
        if (moveEvent.shiftKey) {
          deg = Math.round(deg / 15) * 15;
        }
        setActiveRotationReadout(deg);
        onUpdatePlacement(p.id, { rotation: deg }, { recordHistory: false });
      };

      const onMove = (moveEvent: PointerEvent) => {
        latestEvent = moveEvent;
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (latestEvent) {
            const ev = latestEvent;
            latestEvent = null;
            applyRotateMove(ev);
          }
        });
      };

      const onUp = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (latestEvent) {
          const ev = latestEvent;
          latestEvent = null;
          applyRotateMove(ev);
        }
        setActiveRotationReadout(null);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [locked, onBeginGesture, onUpdatePlacement],
  );

  const scaleSelectedBy = (factor: number) => {
    if (!selectedPlacement || locked) return;
    const curW = selectedPlacement.widthPct;
    const curH = selectedPlacement.heightPct;
    const minFactor = Math.max(0.04 / Math.max(0.01, curW), 0.03 / Math.max(0.01, curH));
    const maxFactor = Math.min(0.88 / Math.max(0.01, curW), 0.88 / Math.max(0.01, curH));
    const effectiveFactor = Math.max(minFactor, Math.min(maxFactor, factor));
    const nextW = curW * effectiveFactor;
    const nextH = curH * effectiveFactor;
    const cx = selectedPlacement.xPct + curW / 2;
    const cy = selectedPlacement.yPct + curH / 2;
    const nextX = Math.max(0, Math.min(1 - nextW, cx - nextW / 2));
    const nextY = Math.max(0, Math.min(1 - nextH, cy - nextH / 2));
    onUpdatePlacement(selectedPlacement.id, {
      xPct: nextX,
      yPct: nextY,
      widthPct: nextW,
      heightPct: nextH,
    });
  };

  const rotateSelectedBy = (delta: number) => {
    if (!selectedPlacement || locked) return;
    let deg = (selectedPlacement.rotation || 0) + delta;
    while (deg > 180) deg -= 360;
    while (deg < -180) deg += 360;
    onUpdatePlacement(selectedPlacement.id, { rotation: deg });
  };

  const handleStageDragOver = (e: React.DragEvent) => {
    if (locked) return;
    if (onDropPdfFile && e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      setIsDragFileOver(true);
    }
  };

  const handleStageDrop = (e: React.DragEvent) => {
    setIsDragFileOver(false);
    if (locked || !onDropPdfFile) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      e.preventDefault();
      onDropPdfFile(file);
    }
  };

  const handlePageDragOver = (e: React.DragEvent) => {
    if (locked || !onDropTemplate) return;
    if (e.dataTransfer.types.includes(STAMP_TEMPLATE_DRAG_MIME)) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      setIsTemplateDragOverPage(true);
    }
  };

  const handlePageDragLeave = () => {
    setIsTemplateDragOverPage(false);
  };

  const handlePageDrop = (e: React.DragEvent) => {
    setIsTemplateDragOverPage(false);
    if (locked || !onDropTemplate) return;
    const raw = e.dataTransfer.getData(STAMP_TEMPLATE_DRAG_MIME);
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      const template = JSON.parse(raw) as StampTemplatePayload;
      const overlay = stageOverlayRef.current;
      if (!overlay) return;
      const rect = overlay.getBoundingClientRect();
      const xCenterPct = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const yCenterPct = Math.max(0.05, Math.min(0.95, (e.clientY - rect.top) / Math.max(1, rect.height)));
      onDropTemplate(template, { xCenterPct, yCenterPct });
    } catch {
      // Ignore invalid drag payload
    }
  };

  const activePagePlacements = placements.filter((p) =>
    doesPlacementApplyToPage(p, currentPage, Math.max(1, numPages)),
  );

  return (
    <div
      ref={effectiveWorkspaceRef}
      className="flex flex-col flex-1 min-w-0 min-h-0 h-full relative bg-[#EAE8E3]"
      onDragOver={handleStageDragOver}
      onDragLeave={() => setIsDragFileOver(false)}
      onDrop={handleStageDrop}
    >
      {/* Unified Interactive Workspace Preview Toolbar */}
      <div className="px-3 py-1.5 bg-white border-b border-stone-200 flex flex-wrap items-center justify-between gap-2 min-h-[44px] shrink-0 z-20">
        {/* Left: Templates, Stirling-PDF Quick Tools, Page Nav, Zoom, Grid/Snap, Undo/Redo */}
        <div className="flex flex-wrap items-center gap-1.5">
          {!locked && onToggleTemplates && (
            <button
              type="button"
              onClick={onToggleTemplates}
              className={cn(
                "h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
                isTemplatesOpen
                  ? "bg-stone-900 text-white border-stone-900"
                  : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
              )}
              title="Toggle Floating Template Stamp Window"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Templates</span>
            </button>
          )}

          {/* Stirling-PDF Adopted Quick Studio Tools: Sign, Text Stamp, Watermark */}
          {!locked && pdfSource && (
            <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
              {onOpenSignaturePad && (
                <button
                  type="button"
                  onClick={onOpenSignaturePad}
                  className="h-7 px-2 text-[11px] font-bold text-stone-700 hover:bg-stone-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  title="Signature Pad (Draw / Type / Upload)"
                >
                  <PenTool className="w-3.5 h-3.5 text-amber-600" />
                  <span className="hidden 2xl:inline">Sign</span>
                </button>
              )}
              {onOpenDynamicTextModal && (
                <button
                  type="button"
                  onClick={onOpenDynamicTextModal}
                  className="h-7 px-2 border-l border-stone-200 text-[11px] font-bold text-stone-700 hover:bg-stone-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  title="Dynamic Text Stamp ({DATE}, {PAGE}, {DOC_CODE})"
                >
                  <TypeIcon className="w-3.5 h-3.5 text-indigo-600" />
                  <span className="hidden 2xl:inline">Text Stamp</span>
                </button>
              )}
              {onOpenWatermarkModal && (
                <button
                  type="button"
                  onClick={onOpenWatermarkModal}
                  className="h-7 px-2 border-l border-stone-200 text-[11px] font-bold text-stone-700 hover:bg-stone-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  title="Add Page Watermark (Single or Tiled)"
                >
                  <Droplets className="w-3.5 h-3.5 text-sky-600" />
                  <span className="hidden 2xl:inline">Watermark</span>
                </button>
              )}
            </div>
          )}

          {/* Undo / Redo Studio Controls */}
          {!locked && (onUndo || onRedo) && (
            <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 disabled:opacity-30 cursor-pointer"
                title="Undo (Ctrl+Z)"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                className="h-7 w-7 flex items-center justify-center border-l border-stone-200 text-stone-700 hover:bg-stone-50 disabled:opacity-30 cursor-pointer"
                title="Redo (Ctrl+Y)"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Grid & Snap Guides */}
          {!locked && pdfSource && (onToggleGrid || onToggleSnap) && (
            <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
              {onToggleGrid && (
                <button
                  type="button"
                  onClick={onToggleGrid}
                  className={cn(
                    "h-7 w-7 flex items-center justify-center transition-colors cursor-pointer",
                    showGrid
                      ? "bg-stone-900 text-white"
                      : "text-stone-600 hover:bg-stone-50",
                  )}
                  title="Toggle Precision Grid Overlay"
                >
                  <Grid3X3 className="w-3.5 h-3.5" />
                </button>
              )}
              {onToggleSnap && (
                <button
                  type="button"
                  onClick={onToggleSnap}
                  className={cn(
                    "h-7 w-7 flex items-center justify-center border-l border-stone-200 transition-colors cursor-pointer",
                    snapEnabled
                      ? "bg-indigo-600 text-white"
                      : "text-stone-600 hover:bg-stone-50",
                  )}
                  title={snapEnabled ? "Smart Snap Enabled" : "Smart Snap Disabled"}
                >
                  <Magnet className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {pdfSource && numPages > 1 && (
            <button
              type="button"
              onClick={() => setShowThumbs((v) => !v)}
              className={cn(
                "h-7 w-7 rounded-lg border flex items-center justify-center transition-colors cursor-pointer",
                showThumbs
                  ? "bg-stone-900 text-white border-stone-900"
                  : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50",
              )}
              title="Toggle Page Thumbnails"
            >
              <PanelLeft className="w-3.5 h-3.5" />
            </button>
          )}

          {pdfSource && (
            <>
              <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => onPageChange(Math.max(1, currentPage - 1))}
                  className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 disabled:opacity-35 cursor-pointer"
                  title="Previous Page"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 text-[11px] font-mono font-bold text-stone-800 tabular-nums border-x border-stone-200">
                  {currentPage}/{Math.max(1, numPages)}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= numPages}
                  onClick={() => onPageChange(Math.min(numPages, currentPage + 1))}
                  className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 disabled:opacity-35 cursor-pointer"
                  title="Next Page"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.1).toFixed(2))))}
                  className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 cursor-pointer"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1.0)}
                  className="px-2 h-7 text-[11px] font-mono font-bold text-stone-700 hover:bg-stone-50 tabular-nums border-x border-stone-200 cursor-pointer"
                  title="Reset Zoom to 100%"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.1).toFixed(2))))}
                  className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 cursor-pointer"
                  title="Zoom In"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Center: Dynamic Selected Stamp Manipulation Controls */}
        {pdfSource && !locked && selectedPlacement && !selectedPlacement.locked ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Size / Resize Controls */}
            <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => scaleSelectedBy(0.88)}
                className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 cursor-pointer"
                title="Shrink Stamp (-12%)"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-[11px] font-mono font-bold text-stone-800 tabular-nums border-x border-stone-200">
                {Math.round(selectedPlacement.widthPct * 100)}%
              </span>
              <button
                type="button"
                onClick={() => scaleSelectedBy(1.12)}
                className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 cursor-pointer"
                title="Grow Stamp (+12%)"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLockAspectRatio((v) => !v)}
                className={cn(
                  "h-7 w-7 flex items-center justify-center border-l border-stone-200 transition-colors cursor-pointer",
                  lockAspectRatio
                    ? "bg-stone-100 text-stone-900"
                    : "bg-white text-stone-400 hover:text-stone-700",
                )}
                title={lockAspectRatio ? "Aspect Ratio Locked" : "Aspect Ratio Unlocked"}
              >
                {lockAspectRatio ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
              </button>
            </div>

            {/* Mirror Controls */}
            <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
              <button
                type="button"
                onClick={() =>
                  onUpdatePlacement(selectedPlacement.id, { flipX: !selectedPlacement.flipX })
                }
                className={cn(
                  "h-7 w-7 flex items-center justify-center transition-colors cursor-pointer",
                  selectedPlacement.flipX
                    ? "bg-stone-900 text-white"
                    : "text-stone-700 hover:bg-stone-50",
                )}
                title="Mirror Horizontal (Shortcut: H)"
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdatePlacement(selectedPlacement.id, { flipY: !selectedPlacement.flipY })
                }
                className={cn(
                  "h-7 w-7 flex items-center justify-center border-l border-stone-200 transition-colors cursor-pointer",
                  selectedPlacement.flipY
                    ? "bg-stone-900 text-white"
                    : "text-stone-700 hover:bg-stone-50",
                )}
                title="Mirror Vertical (Shortcut: V)"
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Rotation Controls */}
            <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => rotateSelectedBy(-15)}
                className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 cursor-pointer"
                title="Rotate -15° (Shortcut: [)"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onUpdatePlacement(selectedPlacement.id, { rotation: 0 })}
                className="px-2 h-7 text-[11px] font-mono font-bold text-stone-800 hover:bg-stone-50 tabular-nums border-x border-stone-200 cursor-pointer"
                title="Click to reset rotation to 0°"
              >
                {selectedPlacement.rotation || 0}°
              </button>
              <button
                type="button"
                onClick={() => rotateSelectedBy(15)}
                className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 cursor-pointer"
                title="Rotate +15° (Shortcut: ])"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Alignment & Layer Order */}
            <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
              <button
                type="button"
                onClick={() =>
                  onUpdatePlacement(selectedPlacement.id, {
                    xPct: 0.5 - selectedPlacement.widthPct / 2,
                  })
                }
                className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 cursor-pointer"
                title="Center Horizontally"
              >
                <AlignCenterHorizontal className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdatePlacement(selectedPlacement.id, {
                    yPct: 0.5 - selectedPlacement.heightPct / 2,
                  })
                }
                className="h-7 w-7 flex items-center justify-center border-l border-stone-200 text-stone-700 hover:bg-stone-50 cursor-pointer"
                title="Center Vertically"
              >
                <AlignCenterVertical className="w-3.5 h-3.5" />
              </button>
              {onReorderPlacement && (
                <>
                  <button
                    type="button"
                    onClick={() => onReorderPlacement(selectedPlacement.id, "forward")}
                    className="h-7 w-7 flex items-center justify-center border-l border-stone-200 text-stone-700 hover:bg-stone-50 cursor-pointer"
                    title="Bring Forward"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onReorderPlacement(selectedPlacement.id, "backward")}
                    className="h-7 w-7 flex items-center justify-center border-l border-stone-200 text-stone-700 hover:bg-stone-50 cursor-pointer"
                    title="Send Backward"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>

            {/* Opacity Slider inline */}
            <div
              className="hidden xl:flex items-center gap-1.5 px-2 h-7 border border-stone-200 rounded-lg bg-white"
              title="Stamp Opacity"
            >
              <span className="text-[10px] font-mono font-bold text-stone-500 tabular-nums w-7">
                {Math.round(selectedPlacement.opacity * 100)}%
              </span>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={selectedPlacement.opacity}
                onChange={(e) =>
                  onUpdatePlacement(selectedPlacement.id, {
                    opacity: Number(e.target.value),
                  })
                }
                className="w-16 accent-stone-900 cursor-pointer"
              />
            </div>

            {/* Apply to All Pages Quick Toggle */}
            <button
              type="button"
              onClick={() => {
                const nextAll = !(selectedPlacement.applyToAll || selectedPlacement.pageTargetMode === "ALL");
                const nextPages = nextAll
                  ? Array.from({ length: Math.max(1, numPages) }, (_, i) => i + 1)
                  : [currentPage];
                onUpdatePlacement(selectedPlacement.id, {
                  applyToAll: nextAll,
                  pageTargetMode: nextAll ? "ALL" : "SINGLE",
                  selected_pages: nextPages,
                });
              }}
              className={cn(
                "h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap",
                selectedPlacement.applyToAll || selectedPlacement.pageTargetMode === "ALL"
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
              )}
              title="Apply this element at identical position across every page"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>All Pages</span>
            </button>

            {/* Duplicate & Delete */}
            <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => onDuplicatePlacement(selectedPlacement.id)}
                className="h-7 w-7 flex items-center justify-center text-stone-700 hover:bg-stone-50 cursor-pointer"
                title="Duplicate Element"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDeletePlacement(selectedPlacement.id)}
                className="h-7 w-7 flex items-center justify-center border-l border-stone-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                title="Delete Element (Del)"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : pdfSource && !locked && selectedPlacement?.locked ? (
          <div className="flex items-center gap-2 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
            <Lock className="w-3.5 h-3.5" />
            <span>Layer locked</span>
            <button
              type="button"
              onClick={() => onUpdatePlacement(selectedPlacement.id, { locked: false })}
              className="underline font-bold cursor-pointer hover:text-amber-900"
            >
              Unlock
            </button>
          </div>
        ) : pdfSource ? (
          <div className="text-[11px] text-stone-500 hidden sm:block">
            {locked
              ? visualMode === "APPROVED"
                ? "Verified document locked (use Revision Copy to re-edit)"
                : "Submitted for authorization"
              : placements.length > 0
                ? "Click any element to resize, mirror, rotate, or target pages"
                : "Drag a template, draw a signature, or add a watermark onto the page"}
          </div>
        ) : null}

        {/* Right: Live Preview Trigger + Concise Status Indicator */}
        <div className="flex items-center gap-2 ml-auto">
          {pdfSource && onOpenLivePreview && placements.length > 0 && (
            <button
              type="button"
              onClick={onOpenLivePreview}
              className="h-7 px-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              title="Preview flattened output PDF before saving or downloading"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Live Preview</span>
            </button>
          )}
          {visualMode === "DRAFT" && pdfSource && (
            <span className="text-[11px] font-bold text-stone-600">Draft Grayscale</span>
          )}
          {visualMode === "APPROVED" && pdfSource && (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Ed25519 QRSig</span>
            </span>
          )}
        </div>
      </div>

      {/* Canvas Split: Collapsible Thumbnails + Interactive Stage */}
      {!pdfSource ? (
        <div
          className={cn(
            "flex-1 min-h-0 flex flex-col items-center justify-center p-8 text-center transition-colors",
            isDragFileOver ? "bg-stone-200/80" : "bg-[#EAE8E3]",
          )}
        >
          <div className="max-w-sm bg-white border border-stone-200 rounded-2xl p-7 shadow-2xs space-y-3">
            <div className="w-11 h-11 rounded-xl bg-stone-100 border border-stone-200 flex items-center justify-center text-stone-700 mx-auto">
              <FileText className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-stone-900">Drop PDF Document Here</h3>
              <p className="text-xs text-stone-500">
                Load a single or multi-page PDF up to 12 MB to begin stamping.
              </p>
            </div>
            {onTriggerUploadPdf && (
              <button
                type="button"
                onClick={onTriggerUploadPdf}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Choose PDF File</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Page Thumbnails Rail */}
          {numPages > 1 && showThumbs && (
            <div className="w-24 shrink-0 bg-white border-r border-stone-200 overflow-y-auto p-2 space-y-2 hidden sm:block">
              {Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => {
                const thumb = thumbs.find((t) => t.page === pageNum);
                const hasStamp = placements.some((p) =>
                  doesPlacementApplyToPage(p, pageNum, numPages),
                );
                const isActive = currentPage === pageNum;

                return (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => onPageChange(pageNum)}
                    className={cn(
                      "w-full rounded-lg border p-1 transition-all flex flex-col items-center gap-1 cursor-pointer",
                      isActive
                        ? "border-stone-900 bg-stone-50 ring-1 ring-stone-900/15"
                        : "border-stone-200 bg-white hover:border-stone-400",
                    )}
                  >
                    {thumb ? (
                      <img
                        src={thumb.dataUrl}
                        alt={`Page ${pageNum}`}
                        className="w-full h-auto rounded-xs border border-stone-100 object-contain"
                      />
                    ) : (
                      <div className="w-full h-20 bg-stone-100 rounded-xs flex items-center justify-center text-[10px] font-mono text-stone-400">
                        {pageNum}
                      </div>
                    )}
                    <div className="flex items-center justify-between w-full px-0.5 text-[10px] font-mono font-bold text-stone-600 tabular-nums">
                      <span>{pageNum}</span>
                      {hasStamp && (
                        <span className="w-1.5 h-1.5 rounded-full bg-stone-900" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Interactive PDF Sheet Stage */}
          <div
            className="flex-1 overflow-auto p-5 sm:p-7 flex items-start justify-center relative"
            onClick={() => onSelectPlacement(null)}
          >
            {loadingPdf && (
              <div className="absolute inset-0 bg-stone-100/80 z-20 flex items-center justify-center">
                <div className="px-4 py-2 rounded-xl bg-white border border-stone-200 text-xs font-bold text-stone-700 shadow-2xs">
                  Loading PDF...
                </div>
              </div>
            )}

            {pdfError ? (
              <div className="m-auto p-5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 max-w-md text-center">
                {pdfError}
              </div>
            ) : (
              <div
                ref={stageOverlayRef}
                onDragOver={handlePageDragOver}
                onDragLeave={handlePageDragLeave}
                onDrop={handlePageDrop}
                className={cn(
                  "relative bg-white shadow-[0_14px_40px_-14px_rgba(24,24,27,0.28)] border select-none shrink-0 transition-shadow",
                  isTemplateDragOverPage
                    ? "border-stone-900 ring-2 ring-stone-900/30"
                    : "border-stone-300/80",
                )}
                style={{ width: pageSize.width, height: pageSize.height }}
                onClick={(e) => e.stopPropagation()}
              >
                <canvas ref={mainCanvasRef} className="block" />

                {isTemplateDragOverPage && (
                  <div className="absolute inset-0 bg-stone-900/5 border-2 border-dashed border-stone-900/50 pointer-events-none z-30 flex items-center justify-center">
                    <span className="px-3 py-1.5 rounded-lg bg-stone-900 text-white text-xs font-bold shadow">
                      Drop stamp onto page
                    </span>
                  </div>
                )}

                {/* Optional Drafting Grid & Safe-Margin Overlay */}
                {showGrid && !locked && (
                  <div className="absolute inset-0 pointer-events-none z-15">
                    {/* Safe 5% print margins */}
                    <div className="absolute inset-[5%] border border-dashed border-sky-400/50" />
                    {/* Rule of thirds & center crosshairs */}
                    <div className="absolute top-0 bottom-0 left-1/3 w-px bg-stone-400/20" />
                    <div className="absolute top-0 bottom-0 left-2/3 w-px bg-stone-400/20" />
                    <div className="absolute left-0 right-0 top-1/3 h-px bg-stone-400/20" />
                    <div className="absolute left-0 right-0 top-2/3 h-px bg-stone-400/20" />
                    <div className="absolute top-0 bottom-0 left-1/2 w-px border-l border-dashed border-sky-400/45" />
                    <div className="absolute left-0 right-0 top-1/2 h-px border-t border-dashed border-sky-400/45" />
                  </div>
                )}

                {/* Smart Magnetic Snap Guides */}
                {snapGuide.xGuide !== null && (
                  <div
                    className="absolute top-0 bottom-0 -translate-x-px w-px border-l border-dashed border-indigo-500 pointer-events-none z-35"
                    style={{ left: `${snapGuide.xGuide * 100}%` }}
                  />
                )}
                {snapGuide.yGuide !== null && (
                  <div
                    className="absolute left-0 right-0 -translate-y-px h-px border-t border-dashed border-indigo-500 pointer-events-none z-35"
                    style={{ top: `${snapGuide.yGuide * 100}%` }}
                  />
                )}

                {/* Stamp Overlays on Active Page (Unified Single-Container Stamp + Left Ink-Matched QRSig) */}
                {!hidePlacementsOverlay &&
                  activePagePlacements.map((p, index) => {
                    const isSelected = selectedPlacementId === p.id && !locked;
                    const isDraftGray = visualMode === "DRAFT";
                    const isApprovedSeal = visualMode === "APPROVED";
                    const isAuthorizedSeal = isDraftGray || isApprovedSeal;
                    const sx = p.flipX ? -1 : 1;
                    const sy = p.flipY ? -1 : 1;

                    // Tiled repeating watermark preview layer (Direct / Preview mode)
                    if (!isAuthorizedSeal && p.watermarkMeta?.mode === "TILED") {
                      const stepXPct = Math.max(0.16, Math.min(0.7, p.watermarkMeta.spacingX || 0.34));
                      const stepYPct = Math.max(0.14, Math.min(0.7, p.watermarkMeta.spacingY || 0.24));
                      const cols = Math.max(1, Math.ceil((1 - stepXPct * 0.45) / stepXPct));
                      const rows = Math.max(1, Math.ceil((1 - stepYPct * 0.45) / stepYPct));
                      const wmText = p.watermarkMeta.text
                        ? resolveStampTokens(p.watermarkMeta.text, {
                            pageNumber: currentPage,
                            totalPages: Math.max(1, numPages),
                            documentCode: docCode || "PREVIEW",
                            actorName: actorName || undefined,
                          }).toUpperCase()
                        : "";
                      const wmColor = p.watermarkMeta.color || p.inkColor || "#64748B";
                      const wmFontPx = Math.max(
                        10,
                        Math.round(((p.watermarkMeta.fontSize || 24) * pageSize.width) / 595),
                      );

                      return (
                        <div
                          key={p.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!locked) onSelectPlacement(p.id);
                          }}
                          className={cn(
                            "absolute inset-0 overflow-hidden pointer-events-auto",
                            isSelected && "ring-2 ring-inset ring-sky-500/70",
                          )}
                          style={{
                            zIndex: isSelected ? 22 : 8 + index,
                            opacity: Math.max(0.05, Math.min(0.65, p.opacity || 0.18)),
                          }}
                        >
                          {Array.from({ length: rows }).map((_, rIdx) =>
                            Array.from({ length: cols }).map((__, cIdx) => {
                              const topPct = (stepYPct * 0.45 + rIdx * stepYPct) * 100;
                              const leftPct = (stepXPct * 0.45 + cIdx * stepXPct) * 100;
                              return (
                                <div
                                  key={`${rIdx}-${cIdx}`}
                                  className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none select-none whitespace-nowrap"
                                  style={{
                                    left: `${leftPct}%`,
                                    top: `${topPct}%`,
                                    transform: `translate(-50%, -50%) rotate(${p.rotation || 0}deg) scale(${sx}, ${sy})`,
                                  }}
                                >
                                  {wmText ? (
                                    <span
                                      className="font-black uppercase tracking-wider"
                                      style={{ color: wmColor, fontSize: `${wmFontPx}px` }}
                                    >
                                      {wmText}
                                    </span>
                                  ) : (
                                    <img
                                      src={p.imageDataUrl}
                                      alt={p.stampName}
                                      draggable={false}
                                      className="object-contain"
                                      style={{
                                        width: `${Math.max(40, (p.widthPct || 0.22) * pageSize.width)}px`,
                                      }}
                                    />
                                  )}
                                </div>
                              );
                            }),
                          )}
                        </div>
                      );
                    }

                    // Dynamic per-page preview PNG when tokens ({PAGE}, {DATE}, etc.) exist
                    let displayImageUrl = p.imageDataUrl;
                    if (
                      !isAuthorizedSeal &&
                      p.dynamicMeta &&
                      (hasDynamicTokens(p.dynamicMeta.label) ||
                        hasDynamicTokens(p.dynamicMeta.subtitle) ||
                        hasDynamicTokens(p.tokenTemplate))
                    ) {
                      try {
                        displayImageUrl = generatePresetTextStampPng({
                          label: p.dynamicMeta.label,
                          subtitle: p.dynamicMeta.subtitle,
                          shape: p.dynamicMeta.shape,
                          inkColor: p.dynamicMeta.inkColor,
                          includeDate: p.dynamicMeta.includeDate,
                          distressLevel: p.dynamicMeta.distressLevel ?? 16,
                          opacity: 1,
                          tokenContext: {
                            pageNumber: currentPage,
                            totalPages: Math.max(1, numPages),
                            documentCode: docCode || "PREVIEW",
                            actorName: actorName || undefined,
                          },
                        }).dataUrl;
                      } catch {
                        displayImageUrl = p.imageDataUrl;
                      }
                    }

                    const pxW = p.widthPct * pageSize.width;
                    const pxH = p.heightPct * pageSize.height;
                    const pad = Math.max(3, Math.min(6, Math.min(pxW, pxH) * 0.055));
                    const innerW = Math.max(24, pxW - pad * 2);
                    const innerH = Math.max(16, pxH - pad * 2);
                    const colGap = Math.max(4, Math.min(7, innerW * 0.04));
                    const qrBoxSize = Math.round(
                      Math.max(20, Math.min(68, Math.min(innerH, innerW * 0.36))),
                    );
                    const qrInnerSize = Math.max(16, qrBoxSize - 4);
                    const rightW = Math.max(20, innerW - qrBoxSize - colGap);

                    const ink = isDraftGray
                      ? { hex: "#64748B", r: 100, g: 116, b: 139 }
                      : resolveSealInkPalette(p.inkColor);

                    const anonCode = formatAnonymousQrSigCode(_qrsigKid, "ED25519 QRSIG");
                    const datePart = approvedAt ? String(approvedAt).slice(0, 10) : "";
                    const qrSubline =
                      datePart && rightW >= 82 ? `${anonCode} · ${datePart}` : anonCode;

                    return (
                      <div
                        key={p.id}
                        onPointerDown={(e) => beginDrag(e, p)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!locked) onSelectPlacement(p.id);
                        }}
                        className={cn(
                          "absolute",
                          locked || p.locked ? "cursor-default" : "cursor-move",
                          isSelected &&
                            (p.locked
                              ? "ring-1.5 ring-dashed ring-amber-500"
                              : "ring-1.5 ring-stone-900"),
                        )}
                        style={{
                          left: `${p.xPct * 100}%`,
                          top: `${p.yPct * 100}%`,
                          width: `${p.widthPct * 100}%`,
                          height: `${p.heightPct * 100}%`,
                          zIndex: isSelected ? 25 : 10 + index,
                        }}
                      >
                        {!isAuthorizedSeal ? (
                          <div
                            className="w-full h-full relative flex items-center justify-center overflow-hidden"
                            style={{
                              transform: `rotate(${p.rotation || 0}deg)`,
                              opacity: p.opacity || 0.9,
                            }}
                          >
                            <img
                              src={displayImageUrl}
                              alt={p.stampName}
                              draggable={false}
                              className="w-full h-full object-contain pointer-events-none select-none"
                              style={{ transform: `scale(${sx}, ${sy})` }}
                            />
                          </div>
                        ) : (
                          <div
                            className="w-full h-full relative overflow-hidden rounded-lg flex flex-row items-center pointer-events-none select-none shadow-[0_1px_4px_rgba(0,0,0,0.06)]"
                            style={{
                              transform: `rotate(${p.rotation || 0}deg)`,
                              padding: `${pad}px`,
                              gap: `${colGap}px`,
                              borderWidth: "1px",
                              borderStyle: isDraftGray ? "dashed" : "solid",
                              borderColor: isDraftGray
                                ? "rgba(100, 116, 139, 0.5)"
                                : `rgba(${ink.r}, ${ink.g}, ${ink.b}, 0.34)`,
                              background: isDraftGray
                                ? "rgba(248, 250, 252, 0.94)"
                                : `linear-gradient(rgba(${ink.r}, ${ink.g}, ${ink.b}, 0.04), rgba(${ink.r}, ${ink.g}, ${ink.b}, 0.04)), rgba(255, 255, 255, 0.96)`,
                            }}
                          >
                            {/* Left Column: Ink-Matched Upright QR Code */}
                            <div
                              className={cn(
                                "shrink-0 rounded-[4px] flex items-center justify-center overflow-hidden",
                                isDraftGray && "border border-dashed border-slate-400 bg-slate-100/80",
                              )}
                              style={{
                                width: `${qrBoxSize}px`,
                                height: `${qrBoxSize}px`,
                                padding: isDraftGray ? undefined : "2px",
                                ...(isDraftGray
                                  ? {}
                                  : {
                                      backgroundColor: "#FFFFFF",
                                      border: `1px solid rgba(${ink.r}, ${ink.g}, ${ink.b}, 0.22)`,
                                    }),
                              }}
                            >
                              {isDraftGray ? (
                                <span className="text-[8px] font-mono font-bold text-slate-500 tracking-wider">
                                  QR
                                </span>
                              ) : (
                                <QrSigBadge
                                  docType="STAMPED_DOCUMENT"
                                  docId={docId || docCode || "STAMP"}
                                  docRef={docCode}
                                  slot="AUTHORIZER"
                                  signerIdentifier={approverUsername}
                                  issuedAt={approvedAt}
                                  token={qrsigToken}
                                  fallbackValue={qrsigToken || undefined}
                                  size={qrInnerSize}
                                  fgColor={ink.hex}
                                  bgColor="#FFFFFF"
                                />
                              )}
                            </div>

                            {/* Right Column: Stamp Artwork (Top) + Divider + QRSig Code Info (Bottom) */}
                            <div className="flex-1 min-w-0 h-full flex flex-col justify-between overflow-hidden">
                              <div
                                className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden"
                                style={{
                                  opacity: isDraftGray
                                    ? Math.min(0.55, (p.opacity || 0.9) * 0.58)
                                    : p.opacity || 0.92,
                                }}
                              >
                                <img
                                  src={p.imageDataUrl}
                                  alt={p.stampName}
                                  draggable={false}
                                  className={cn(
                                    "w-full h-full object-contain pointer-events-none select-none",
                                    isDraftGray && "grayscale contrast-90",
                                  )}
                                  style={{ transform: `scale(${sx}, ${sy})` }}
                                />
                              </div>

                              {/* Hairline divider in matching stamp ink */}
                              <div
                                className="w-full h-px shrink-0 my-[2px]"
                                style={{
                                  backgroundColor: isDraftGray
                                    ? "rgba(100, 116, 139, 0.28)"
                                    : `rgba(${ink.r}, ${ink.g}, ${ink.b}, 0.22)`,
                                }}
                              />

                              {/* QRSig Code Information directly below stamp */}
                              <div className="shrink-0 w-full flex flex-col justify-center overflow-hidden leading-none">
                                {isDraftGray ? (
                                  <>
                                    <div className="text-[7.5px] font-black uppercase tracking-tight text-slate-700 truncate">
                                      DRAFT · AWAITING QRSIG
                                    </div>
                                    {pxH >= 58 && rightW >= 64 && (
                                      <div className="text-[6.5px] font-mono text-slate-500 mt-[2px] truncate">
                                        PENDING AUTHORIZATION
                                      </div>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <div
                                      className="text-[7.5px] font-black uppercase tracking-tight truncate"
                                      style={{ color: ink.hex }}
                                    >
                                      {rightW >= 78 ? "DIGITALLY AUTHORIZED" : "VERIFIED E-SIGN"}
                                    </div>
                                    <div
                                      className="text-[6.5px] font-mono mt-[2px] truncate"
                                      style={{ color: `rgba(${ink.r}, ${ink.g}, ${ink.b}, 0.82)` }}
                                    >
                                      {qrSubline}
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Robust 8-Handle Resize + Top Rotation Knob (hidden when layer is locked) */}
                        {isSelected && !p.locked && (
                          <>
                            {/* Top Rotation Stem + Knob */}
                            <div className="absolute -top-7 left-1/2 -translate-x-1/2 flex flex-col items-center z-30">
                              <div
                                onPointerDown={(e) => beginRotate(e, p)}
                                className="w-5 h-5 rounded-full bg-white border-2 border-stone-900 shadow flex items-center justify-center cursor-grab active:cursor-grabbing hover:bg-stone-900 hover:text-white transition-colors"
                                title="Drag to rotate (Hold Shift to snap 15°)"
                              >
                                <RotateCw className="w-2.5 h-2.5" />
                              </div>
                              <div className="w-px h-2 bg-stone-900" />
                              {activeRotationReadout !== null && (
                                <span className="absolute -top-6 px-1.5 py-0.5 rounded bg-stone-900 text-white text-[10px] font-mono font-bold tabular-nums whitespace-nowrap shadow">
                                  {activeRotationReadout}°
                                </span>
                              )}
                            </div>

                            {/* 4 Corner Handles */}
                            <div
                              onPointerDown={(e) => beginResize(e, p, "nw")}
                              className="absolute -left-1.5 -top-1.5 w-3 h-3 rounded-xs bg-white border-2 border-stone-900 cursor-nwse-resize z-30"
                            />
                            <div
                              onPointerDown={(e) => beginResize(e, p, "ne")}
                              className="absolute -right-1.5 -top-1.5 w-3 h-3 rounded-xs bg-white border-2 border-stone-900 cursor-nesw-resize z-30"
                            />
                            <div
                              onPointerDown={(e) => beginResize(e, p, "se")}
                              className="absolute -right-1.5 -bottom-1.5 w-3 h-3 rounded-xs bg-white border-2 border-stone-900 cursor-nwse-resize z-30"
                            />
                            <div
                              onPointerDown={(e) => beginResize(e, p, "sw")}
                              className="absolute -left-1.5 -bottom-1.5 w-3 h-3 rounded-xs bg-white border-2 border-stone-900 cursor-nesw-resize z-30"
                            />

                            {/* 4 Edge Stretch Handles */}
                            <div
                              onPointerDown={(e) => beginResize(e, p, "n")}
                              className="absolute left-1/2 -translate-x-1/2 -top-1 w-4 h-2 rounded-xs bg-white border border-stone-900 cursor-ns-resize z-30"
                            />
                            <div
                              onPointerDown={(e) => beginResize(e, p, "s")}
                              className="absolute left-1/2 -translate-x-1/2 -bottom-1 w-4 h-2 rounded-xs bg-white border border-stone-900 cursor-ns-resize z-30"
                            />
                            <div
                              onPointerDown={(e) => beginResize(e, p, "w")}
                              className="absolute top-1/2 -translate-y-1/2 -left-1 w-2 h-4 rounded-xs bg-white border border-stone-900 cursor-ew-resize z-30"
                            />
                            <div
                              onPointerDown={(e) => beginResize(e, p, "e")}
                              className="absolute top-1/2 -translate-y-1/2 -right-1 w-2 h-4 rounded-xs bg-white border border-stone-900 cursor-ew-resize z-30"
                            />
                          </>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Draggable Floating Template Stamp Window Overlay */}
      {floatingOverlay}
    </div>
  );
};
