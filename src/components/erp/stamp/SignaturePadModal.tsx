import React, { useState, useRef, useEffect, useCallback } from "react";
import { PenTool, Type as TypeIcon, Upload, RotateCcw, Eraser, Check, BookmarkPlus, ImagePlus } from "lucide-react";
import { cn } from "@/utils/format";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  STAMP_INK_PALETTE,
  generateTypedSignaturePng,
  processCustomStampImage,
  trimAndExportPng,
  type ConvertedStampResult,
} from "@/utils/stampConverter";
import type { StampTemplatePayload } from "./FloatingTemplateWindow";

export interface SignaturePadModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultSignerName?: string;
  onInsertSignature: (template: StampTemplatePayload) => void;
  onSaveToLibrary?: (payload: {
    name: string;
    processed_data_url: string;
    ink_color: string;
    opacity: number;
    bg_threshold: number;
    distress_level: number;
  }) => Promise<void>;
}

interface StrokePoint {
  x: number;
  y: number;
}

interface DrawnStroke {
  color: string;
  width: number;
  points: StrokePoint[];
}

export const SignaturePadModal: React.FC<SignaturePadModalProps> = ({
  isOpen,
  onClose,
  defaultSignerName = "",
  onInsertSignature,
  onSaveToLibrary,
}) => {
  const [mode, setMode] = useState<"DRAW" | "TYPE" | "UPLOAD">("DRAW");
  const [inkColor, setInkColor] = useState<string>("#18181B");
  const [sigName, setSigName] = useState(
    defaultSignerName ? `${defaultSignerName} Signature` : "Personal Signature",
  );
  const [saving, setSaving] = useState(false);

  // Freehand Draw state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [strokeWidth, setStrokeWidth] = useState<number>(4);
  const [strokes, setStrokes] = useState<DrawnStroke[]>([]);
  const activeStrokeRef = useRef<DrawnStroke | null>(null);
  const isDrawingRef = useRef(false);

  // Typed Signature state
  const [typedText, setTypedText] = useState(defaultSignerName || "Authorized Signer");
  const [fontStyle, setFontStyle] = useState<"SCRIPT" | "SERIF" | "CLEAN">("SCRIPT");
  const [typedPreview, setTypedPreview] = useState<ConvertedStampResult | null>(null);

  // Upload Signature state
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const [uploadedPreview, setUploadedPreview] = useState<ConvertedStampResult | null>(null);
  const [uploadThreshold, setUploadThreshold] = useState(228);
  const [rawUploadSrc, setRawUploadSrc] = useState<string | null>(null);

  const redrawCanvas = useCallback((list: DrawnStroke[], active?: DrawnStroke | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const drawOne = (s: DrawnStroke) => {
      if (s.points.length === 0) return;
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      if (s.points.length === 1) {
        ctx.beginPath();
        ctx.arc(s.points[0].x, s.points[0].y, s.width / 2, 0, Math.PI * 2);
        ctx.fill();
        return;
      }

      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (let i = 1; i < s.points.length - 1; i++) {
        const midX = (s.points[i].x + s.points[i + 1].x) / 2;
        const midY = (s.points[i].y + s.points[i + 1].y) / 2;
        ctx.quadraticCurveTo(s.points[i].x, s.points[i].y, midX, midY);
      }
      const last = s.points[s.points.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    };

    for (const s of list) drawOne(s);
    if (active) drawOne(active);
  }, []);

  useEffect(() => {
    if (isOpen && mode === "DRAW") {
      redrawCanvas(strokes);
    }
  }, [isOpen, mode, strokes, redrawCanvas]);

  useEffect(() => {
    if (!isOpen || mode !== "TYPE") return;
    try {
      const res = generateTypedSignaturePng({
        text: typedText || "Signature",
        fontStyle,
        inkColor,
      });
      setTypedPreview(res);
    } catch {
      setTypedPreview(null);
    }
  }, [isOpen, mode, typedText, fontStyle, inkColor]);

  useEffect(() => {
    if (!rawUploadSrc) {
      setUploadedPreview(null);
      return;
    }
    let cancelled = false;
    processCustomStampImage({
      imageSource: rawUploadSrc,
      bgThreshold: uploadThreshold,
      inkColor,
      keepOriginalColor: false,
      distressLevel: 0,
      opacity: 0.96,
    })
      .then((res) => {
        if (!cancelled) setUploadedPreview(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [rawUploadSrc, uploadThreshold, inkColor]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    isDrawingRef.current = true;
    const stroke: DrawnStroke = {
      color: inkColor,
      width: strokeWidth,
      points: [pt],
    };
    activeStrokeRef.current = stroke;
    redrawCanvas(strokes, stroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    const pt = getCanvasPoint(e);
    activeStrokeRef.current.points.push(pt);
    redrawCanvas(strokes, activeStrokeRef.current);
  };

  const handlePointerUp = () => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    isDrawingRef.current = false;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    setStrokes((prev) => [...prev, finished]);
  };

  const buildActiveSignatureResult = (): ConvertedStampResult | null => {
    if (mode === "DRAW") {
      if (strokes.length === 0 || !canvasRef.current) return null;
      return trimAndExportPng(canvasRef.current, 10);
    }
    if (mode === "TYPE") {
      return typedPreview;
    }
    return uploadedPreview;
  };

  const handleInsert = async (alsoSave: boolean) => {
    const res = buildActiveSignatureResult();
    if (!res) return;
    const cleanName = sigName.trim() || "Signature";
    if (alsoSave && onSaveToLibrary) {
      try {
        setSaving(true);
        await onSaveToLibrary({
          name: cleanName,
          processed_data_url: res.dataUrl,
          ink_color: inkColor,
          opacity: 0.96,
          bg_threshold: uploadThreshold,
          distress_level: 0,
        });
      } finally {
        setSaving(false);
      }
    }

    onInsertSignature({
      stampName: cleanName,
      stampKind: "CUSTOM_IMAGE",
      elementCategory: "SIGNATURE",
      imageDataUrl: res.dataUrl,
      inkColor,
      opacity: 0.96,
      aspectRatio: res.aspectRatio,
    });
    onClose();
  };

  const canSubmit =
    mode === "DRAW"
      ? strokes.length > 0
      : mode === "TYPE"
        ? Boolean(typedText.trim() && typedPreview)
        : Boolean(uploadedPreview);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Signature Studio"
      description="Create a clean transparent signature by drawing, typing, or uploading."
      maxWidth="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <div className="flex items-center gap-2">
            {onSaveToLibrary && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!canSubmit || saving}
                isLoading={saving}
                onClick={() => handleInsert(true)}
                icon={<BookmarkPlus className="w-3.5 h-3.5" />}
              >
                Save & Insert
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!canSubmit || saving}
              onClick={() => handleInsert(false)}
              icon={<PenTool className="w-3.5 h-3.5" />}
            >
              Insert Signature
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Mode Switcher + Ink Selector */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center p-1 bg-stone-100 border border-stone-200 rounded-xl text-xs font-bold">
            <button
              type="button"
              onClick={() => setMode("DRAW")}
              className={cn(
                "px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors",
                mode === "DRAW" ? "bg-white text-stone-900 shadow-2xs" : "text-stone-600 hover:text-stone-900",
              )}
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>Draw</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("TYPE")}
              className={cn(
                "px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors",
                mode === "TYPE" ? "bg-white text-stone-900 shadow-2xs" : "text-stone-600 hover:text-stone-900",
              )}
            >
              <TypeIcon className="w-3.5 h-3.5" />
              <span>Type</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("UPLOAD")}
              className={cn(
                "px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors",
                mode === "UPLOAD" ? "bg-white text-stone-900 shadow-2xs" : "text-stone-600 hover:text-stone-900",
              )}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-stone-600">Ink:</span>
            {STAMP_INK_PALETTE.map((c) => (
              <button
                key={c.hex}
                type="button"
                onClick={() => setInkColor(c.hex)}
                title={c.name}
                className={cn(
                  "w-5 h-5 rounded-full border flex items-center justify-center cursor-pointer transition-transform",
                  inkColor === c.hex ? "scale-110 ring-2 ring-stone-900 ring-offset-1 border-white" : "border-stone-300",
                )}
                style={{ backgroundColor: c.hex }}
              >
                {inkColor === c.hex && <Check className="w-2.5 h-2.5 text-white" />}
              </button>
            ))}
          </div>
        </div>

        <Input
          label="Signature Label"
          value={sigName}
          onChange={(e) => setSigName(e.target.value)}
          placeholder="e.g. Finance Director Signature"
        />

        {mode === "DRAW" && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-stone-600">Pen Width:</span>
                {[2, 4, 6].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setStrokeWidth(w)}
                    className={cn(
                      "px-2 py-0.5 rounded border text-[11px] font-mono font-bold cursor-pointer",
                      strokeWidth === w
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50",
                    )}
                  >
                    {w}px
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={strokes.length === 0}
                  onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                  icon={<RotateCcw className="w-3 h-3" />}
                >
                  Undo Stroke
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={strokes.length === 0}
                  onClick={() => setStrokes([])}
                  icon={<Eraser className="w-3 h-3" />}
                >
                  Clear
                </Button>
              </div>
            </div>

            <div className="relative rounded-xl border border-stone-300 bg-white overflow-hidden">
              <canvas
                ref={canvasRef}
                width={680}
                height={240}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                className="w-full h-48 touch-none cursor-crosshair block"
              />
              {strokes.length === 0 && (
                <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center text-stone-400">
                  <span className="text-xs font-semibold">Sign here with mouse, stylus, or touch</span>
                  <div className="w-3/4 border-b border-dashed border-stone-200 mt-10" />
                </div>
              )}
            </div>
          </div>
        )}

        {mode === "TYPE" && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <Input
                label="Signer Full Name"
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                placeholder="Type your signature name..."
              />
              <div>
                <label className="text-xs font-semibold text-stone-600 block mb-1">
                  Calligraphy Style
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: "SCRIPT", label: "Script" },
                      { id: "SERIF", label: "Serif" },
                      { id: "CLEAN", label: "Modern" },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setFontStyle(st.id)}
                      className={cn(
                        "py-1.5 rounded-lg border text-xs font-bold cursor-pointer",
                        fontStyle === st.id
                          ? "bg-stone-900 text-white border-stone-900"
                          : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
                      )}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div
              className="h-36 rounded-xl border border-stone-200 flex items-center justify-center p-4"
              style={{
                backgroundImage:
                  "linear-gradient(45deg, #f5f5f4 25%, transparent 25%), linear-gradient(-45deg, #f5f5f4 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f5f5f4 75%), linear-gradient(-45deg, transparent 75%, #f5f5f4 75%)",
                backgroundSize: "14px 14px",
                backgroundPosition: "0 0, 0 7px, 7px -7px, -7px 0",
              }}
            >
              {typedPreview && (
                <img
                  src={typedPreview.dataUrl}
                  alt="Typed Signature Preview"
                  className="max-h-full max-w-full object-contain"
                />
              )}
            </div>
          </div>
        )}

        {mode === "UPLOAD" && (
          <div className="space-y-3">
            <input
              ref={uploadRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                  if (typeof reader.result === "string") setRawUploadSrc(reader.result);
                };
                reader.readAsDataURL(file);
              }}
            />

            <div
              onClick={() => uploadRef.current?.click()}
              className="h-40 rounded-xl border-2 border-dashed border-stone-300 hover:border-stone-500 flex items-center justify-center p-4 cursor-pointer"
              style={{
                backgroundImage:
                  "linear-gradient(45deg, #f5f5f4 25%, transparent 25%), linear-gradient(-45deg, #f5f5f4 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f5f5f4 75%), linear-gradient(-45deg, transparent 75%, #f5f5f4 75%)",
                backgroundSize: "14px 14px",
                backgroundPosition: "0 0, 0 7px, 7px -7px, -7px 0",
              }}
            >
              {uploadedPreview ? (
                <img
                  src={uploadedPreview.dataUrl}
                  alt="Signature Upload"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="bg-white/95 border border-stone-200 rounded-xl px-4 py-3 text-center space-y-1">
                  <ImagePlus className="w-5 h-5 text-stone-700 mx-auto" />
                  <div className="text-xs font-bold text-stone-900">Upload Signature Image</div>
                  <div className="text-[11px] text-stone-500">White paper background is automatically removed</div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 text-xs">
              <span className="font-semibold text-stone-600 w-28 shrink-0">Paper Removal</span>
              <input
                type="range"
                min={140}
                max={252}
                value={uploadThreshold}
                onChange={(e) => setUploadThreshold(Number(e.target.value))}
                className="flex-1 accent-stone-900 cursor-pointer"
              />
              <span className="font-mono text-stone-500 tabular-nums w-8 text-right">
                {uploadThreshold}
              </span>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
