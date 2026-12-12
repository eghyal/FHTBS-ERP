import React, { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import { ChevronLeft, ChevronRight, Download, Loader2, ZoomIn, ZoomOut } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import type { StampPlacementItem } from "@/utils/stampConverter";

export interface LivePdfPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  sourcePdfAssetId: string | null;
  stampType: "DIRECT" | "AUTHORIZED";
  docCode?: string;
  docTitle?: string;
  placements: StampPlacementItem[];
  authHeaders: Record<string, string>;
}

export const LivePdfPreviewModal: React.FC<LivePdfPreviewModalProps> = ({
  isOpen,
  onClose,
  sourcePdfAssetId,
  stampType,
  docCode,
  docTitle,
  placements,
  authHeaders,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [zoom, setZoom] = useState(1.0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!isOpen || !sourcePdfAssetId) return;
    let cancelled = false;
    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    const loadPreview = async () => {
      setLoading(true);
      setError(null);
      setPdfDoc(null);
      setPageNum(1);
      try {
        const resp = await fetch("/api/stamps/preview", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders,
          },
          body: JSON.stringify({
            source_pdf_asset_id: sourcePdfAssetId,
            stamp_type: stampType,
            document_code: docCode || "PREVIEW",
            placements,
          }),
        });
        if (!resp.ok) {
          const j = await resp.json().catch(() => ({}));
          throw new Error(j?.error || "Failed to generate flattened preview.");
        }
        const buf = new Uint8Array(await resp.arrayBuffer());
        if (cancelled) return;
        setPdfBytes(buf);

        activeTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
        const doc = await activeTask.promise;
        if (cancelled) {
          activeTask.destroy().catch(() => {});
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
      } catch (err: any) {
        if (!cancelled) setError(err?.message || "Unable to render preview.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadPreview();
    return () => {
      cancelled = true;
      if (activeTask) activeTask.destroy().catch(() => {});
    };
  }, [isOpen, sourcePdfAssetId, stampType, docCode, placements, authHeaders]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: any = null;

    const drawPage = async () => {
      try {
        const page = await pdfDoc.getPage(Math.max(1, Math.min(pageNum, pdfDoc.numPages)));
        if (cancelled || !canvasRef.current) return;
        const baseVp = page.getViewport({ scale: 1 });
        const fit = Math.min(1.35, Math.max(0.7, 640 / baseVp.width)) * zoom;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssVp = page.getViewport({ scale: fit });
        const renderVp = page.getViewport({ scale: fit * dpr });

        const canvas = canvasRef.current;
        canvas.width = Math.round(renderVp.width);
        canvas.height = Math.round(renderVp.height);
        canvas.style.width = `${Math.round(cssVp.width)}px`;
        canvas.style.height = `${Math.round(cssVp.height)}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        renderTask = page.render({ canvasContext: ctx, viewport: renderVp, canvas });
        await renderTask.promise;
      } catch {
        // Ignore cancelled renders
      }
    };

    drawPage();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {}
    };
  }, [pdfDoc, pageNum, zoom]);

  const handleDownloadPreview = () => {
    if (!pdfBytes) return;
    const blob = new Blob([pdfBytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${docCode || docTitle || "STAMP_PREVIEW"}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Live Flattened PDF Preview"
      description={
        stampType === "AUTHORIZED"
          ? "Preview renders Type 2 Draft Grayscale seals before Daily PIN authorization."
          : "Exact output PDF flattened directly from your current studio placements."
      }
      maxWidth="3xl"
      footer={
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
              <button
                type="button"
                disabled={pageNum <= 1}
                onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                className="h-7 w-7 flex items-center justify-center hover:bg-stone-50 disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2.5 text-xs font-mono font-bold tabular-nums border-x border-stone-200">
                {pageNum}/{numPages}
              </span>
              <button
                type="button"
                disabled={pageNum >= numPages}
                onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
                className="h-7 w-7 flex items-center justify-center hover:bg-stone-50 disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center border border-stone-200 rounded-lg bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
                className="h-7 w-7 flex items-center justify-center hover:bg-stone-50 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-xs font-mono font-bold tabular-nums border-x border-stone-200">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
                className="h-7 w-7 flex items-center justify-center hover:bg-stone-50 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!pdfBytes}
              onClick={handleDownloadPreview}
              icon={<Download className="w-3.5 h-3.5" />}
            >
              Download Preview
            </Button>
            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              Back to Studio
            </Button>
          </div>
        </div>
      }
    >
      <div className="bg-stone-200/80 rounded-xl border border-stone-200 min-h-[420px] max-h-[65vh] overflow-auto flex items-start justify-center p-4">
        {loading ? (
          <div className="m-auto flex flex-col items-center gap-2 text-stone-600">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span className="text-xs font-semibold">Rendering flattened PDF preview...</span>
          </div>
        ) : error ? (
          <div className="m-auto p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {error}
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            className="bg-white shadow-md border border-stone-300 shrink-0"
          />
        )}
      </div>
    </Modal>
  );
};
