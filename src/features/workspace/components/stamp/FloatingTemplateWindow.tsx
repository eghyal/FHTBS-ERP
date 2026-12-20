import React, { useState, useMemo, useRef, useEffect } from "react";
import {
  GripHorizontal,
  Minus,
  Maximize2,
  X,
  Search,
  Plus,
  Stamp,
  Move,
} from "lucide-react";
import { cn } from "@/utils/format";
import {
  generatePresetTextStampPng,
  getPngAspectRatioFromDataUrl,
  type DynamicStampMeta,
  type StampElementCategory,
  type WatermarkMeta,
} from "@/utils/stampConverter";
import type { SavedCustomStampRecord } from "./CustomStampWorkshop";

export const STAMP_TEMPLATE_DRAG_MIME = "application/x-stamp-template";

export interface StampTemplatePayload {
  stampId?: string;
  stampName: string;
  stampKind: "CUSTOM_IMAGE" | "PRESET_TEXT";
  elementCategory?: StampElementCategory;
  imageDataUrl: string;
  inkColor: string;
  opacity: number;
  aspectRatio: number;
  tokenTemplate?: string;
  dynamicMeta?: DynamicStampMeta;
  watermarkMeta?: WatermarkMeta;
}

export interface FloatingTemplateWindowProps {
  isOpen: boolean;
  onClose: () => void;
  savedStamps: SavedCustomStampRecord[];
  loadingSaved?: boolean;
  disabled?: boolean;
  onPlaceStamp: (template: StampTemplatePayload) => void;
  onOpenTemplateBuilder: () => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
}

const QUICK_SEALS_CONFIG = [
  { label: "APPROVED", inkColor: "#047857" },
  { label: "VERIFIED", inkColor: "#1D4ED8" },
  { label: "RECEIVED", inkColor: "#18181B" },
  { label: "PAID", inkColor: "#B91C1C" },
  { label: "CONFIDENTIAL", inkColor: "#6D28D9" },
] as const;

export const FloatingTemplateWindow: React.FC<FloatingTemplateWindowProps> = ({
  isOpen,
  onClose,
  savedStamps,
  loadingSaved = false,
  disabled = false,
  onPlaceStamp,
  onOpenTemplateBuilder,
  containerRef,
}) => {
  const [minimized, setMinimized] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const windowRef = useRef<HTMLDivElement | null>(null);
  const aspectCacheRef = useRef<Record<string, number>>({});

  // Pre-generate quick seals cleanly for instant drag-and-drop
  const quickSeals = useMemo(() => {
    return QUICK_SEALS_CONFIG.map((cfg) => {
      try {
        const res = generatePresetTextStampPng({
          label: cfg.label,
          subtitle: "FHTBS",
          shape: "DOUBLE_BOX",
          inkColor: cfg.inkColor,
          includeDate: true,
          distressLevel: 18,
          opacity: 0.92,
        });
        return {
          key: cfg.label,
          stampName: cfg.label,
          stampKind: "PRESET_TEXT" as const,
          imageDataUrl: res.dataUrl,
          inkColor: cfg.inkColor,
          opacity: 0.92,
          aspectRatio: res.aspectRatio,
        };
      } catch {
        return null;
      }
    }).filter(Boolean) as Array<StampTemplatePayload & { key: string }>;
  }, []);

  // Position initially in top-right corner of workspace preview container
  useEffect(() => {
    if (!isOpen || pos !== null) return;
    const parent = containerRef.current;
    if (!parent) return;
    const width = 280;
    setPos({
      left: Math.max(16, parent.clientWidth - width - 20),
      top: 58,
    });
  }, [isOpen, pos, containerRef]);

  // Keep inside bounds on resize
  useEffect(() => {
    if (!isOpen || !pos) return;
    const handleResize = () => {
      const parent = containerRef.current;
      const win = windowRef.current;
      if (!parent || !win) return;
      const maxLeft = Math.max(8, parent.clientWidth - win.offsetWidth - 8);
      const maxTop = Math.max(8, parent.clientHeight - win.offsetHeight - 8);
      setPos((prev) =>
        prev
          ? {
              left: Math.min(maxLeft, Math.max(8, prev.left)),
              top: Math.min(maxTop, Math.max(8, prev.top)),
            }
          : prev,
      );
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [isOpen, pos, containerRef]);

  const startWindowDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();

    const parent = containerRef.current;
    const win = windowRef.current;
    if (!parent || !win) return;

    const currentLeft = pos?.left ?? Math.max(16, parent.clientWidth - win.offsetWidth - 20);
    const currentTop = pos?.top ?? 58;
    const startX = e.clientX;
    const startY = e.clientY;

    const onMove = (me: PointerEvent) => {
      const maxLeft = Math.max(8, parent.clientWidth - win.offsetWidth - 8);
      const maxTop = Math.max(8, parent.clientHeight - win.offsetHeight - 8);
      setPos({
        left: Math.max(8, Math.min(maxLeft, currentLeft + (me.clientX - startX))),
        top: Math.max(8, Math.min(maxTop, currentTop + (me.clientY - startY))),
      });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleDragStart = (
    e: React.DragEvent<HTMLElement>,
    payload: StampTemplatePayload,
  ) => {
    if (disabled) {
      e.preventDefault();
      return;
    }
    const imgEl = e.currentTarget.querySelector("img");
    const resolvedPayload: StampTemplatePayload =
      imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0
        ? { ...payload, aspectRatio: imgEl.naturalWidth / imgEl.naturalHeight }
        : payload;

    e.dataTransfer.effectAllowed = "copy";
    e.dataTransfer.setData(STAMP_TEMPLATE_DRAG_MIME, JSON.stringify(resolvedPayload));
    // Also set fallback text for browsers requiring non-empty text drag data
    e.dataTransfer.setData("text/plain", resolvedPayload.stampName);

    if (imgEl) {
      try {
        e.dataTransfer.setDragImage(imgEl, imgEl.clientWidth / 2, imgEl.clientHeight / 2);
      } catch {
        // Ignore if browser disallows custom drag image
      }
    }
  };

  const filteredSaved = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return savedStamps;
    return savedStamps.filter((s) => s.name.toLowerCase().includes(q));
  }, [savedStamps, query]);

  const filteredQuick = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return quickSeals;
    return quickSeals.filter((s) => s.stampName.toLowerCase().includes(q));
  }, [quickSeals, query]);

  if (!isOpen) return null;

  return (
    <div
      ref={windowRef}
      style={
        pos
          ? { left: pos.left, top: pos.top }
          : { right: 20, top: 58 }
      }
      className={cn(
        "absolute z-35 bg-white/95 backdrop-blur-md border border-stone-200/90 rounded-2xl shadow-[0_18px_40px_-14px_rgba(24,24,27,0.22)] flex flex-col overflow-hidden transition-shadow select-none",
        minimized ? "w-56" : "w-[280px] max-h-[calc(100%-76px)]",
      )}
    >
      {/* Draggable Floating Window Header */}
      <div
        onPointerDown={startWindowDrag}
        className="px-3 py-2 bg-stone-50/90 border-b border-stone-200/80 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          <span className="text-xs font-bold text-stone-900 truncate">Template Stamp</span>
          <span className="text-[10px] font-mono text-stone-500 tabular-nums">
            {savedStamps.length + quickSeals.length}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setMinimized((m) => !m)}
            className="p-1 rounded-md text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 cursor-pointer"
            title={minimized ? "Expand Palette" : "Minimize Palette"}
          >
            {minimized ? <Maximize2 className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 cursor-pointer"
            title="Close Window"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          {/* Search + Create Template Link */}
          <div className="p-2.5 border-b border-stone-100 flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="w-3 h-3 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search templates..."
                className="w-full pl-7 pr-2 py-1 text-[11px] bg-stone-50 border border-stone-200 rounded-lg focus:outline-none focus:border-stone-500"
              />
            </div>
            <button
              type="button"
              onClick={onOpenTemplateBuilder}
              className="h-7 px-2 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-bold text-stone-800 inline-flex items-center gap-1 cursor-pointer shrink-0"
              title="Open Template Stamp Creator"
            >
              <Plus className="w-3 h-3" />
              <span>New</span>
            </button>
          </div>

          {/* Scrollable Draggable Templates Grid */}
          <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
            {/* Saved Custom Stamps */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                  Saved Stamps ({filteredSaved.length})
                </span>
              </div>

              {loadingSaved ? (
                <div className="py-4 text-center text-[11px] text-stone-400">
                  Loading templates...
                </div>
              ) : filteredSaved.length === 0 ? (
                <div className="p-3 rounded-xl border border-dashed border-stone-200 bg-stone-50/60 text-center space-y-1.5">
                  <Stamp className="w-4 h-4 text-stone-400 mx-auto" />
                  <p className="text-[11px] text-stone-500">
                    {savedStamps.length === 0
                      ? "No saved templates yet."
                      : "No saved templates match."}
                  </p>
                  {savedStamps.length === 0 && (
                    <button
                      type="button"
                      onClick={onOpenTemplateBuilder}
                      className="text-[11px] font-bold text-stone-900 underline underline-offset-2 hover:text-stone-700 cursor-pointer"
                    >
                      Create in Template Stamp
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5">
                  {filteredSaved.map((s) => {
                    const buildPayload = (): StampTemplatePayload => ({
                      stampId: s.id,
                      stampName: s.name,
                      stampKind: "CUSTOM_IMAGE",
                      imageDataUrl: s.processed_data_url,
                      inkColor: s.ink_color || "#18181B",
                      opacity: s.opacity || 0.9,
                      aspectRatio:
                        aspectCacheRef.current[s.id] ||
                        getPngAspectRatioFromDataUrl(s.processed_data_url) ||
                        1.6,
                    });

                    return (
                      <div
                        key={s.id}
                        draggable={!disabled}
                        onDragStart={(e) => handleDragStart(e, buildPayload())}
                        onClick={(e) => {
                          if (disabled) return;
                          const imgEl = e.currentTarget.querySelector("img");
                          const base = buildPayload();
                          onPlaceStamp(
                            imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0
                              ? { ...base, aspectRatio: imgEl.naturalWidth / imgEl.naturalHeight }
                              : base,
                          );
                        }}
                        className={cn(
                          "group rounded-xl border border-stone-200 bg-white p-1.5 flex flex-col gap-1 transition-all",
                          disabled
                            ? "opacity-50 cursor-not-allowed"
                            : "cursor-grab active:cursor-grabbing hover:border-stone-900 hover:shadow-xs",
                        )}
                        title={disabled ? "Upload a PDF first" : `Drag onto PDF or click to place "${s.name}"`}
                      >
                        <div className="h-14 rounded-lg bg-stone-50 border border-stone-100 flex items-center justify-center p-1 overflow-hidden">
                          <img
                            src={s.processed_data_url}
                            alt={s.name}
                            draggable={false}
                            onLoad={(e) => {
                              const img = e.currentTarget;
                              if (img.naturalWidth && img.naturalHeight) {
                                aspectCacheRef.current[s.id] =
                                  img.naturalWidth / img.naturalHeight;
                              }
                            }}
                            className="max-h-full max-w-full object-contain pointer-events-none"
                          />
                        </div>
                        <span className="text-[10px] font-bold text-stone-800 truncate px-0.5">
                          {s.name}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quick Corporate Seals */}
            {filteredQuick.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-stone-100">
                <div className="px-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                    Quick Seals
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {filteredQuick.map((qSeal) => (
                    <div
                      key={qSeal.key}
                      draggable={!disabled}
                      onDragStart={(e) => handleDragStart(e, qSeal)}
                      onClick={() => !disabled && onPlaceStamp(qSeal)}
                      className={cn(
                        "group rounded-xl border border-stone-200 bg-white p-1.5 flex flex-col gap-1 transition-all",
                        disabled
                          ? "opacity-50 cursor-not-allowed"
                          : "cursor-grab active:cursor-grabbing hover:border-stone-900 hover:shadow-xs",
                      )}
                      title={disabled ? "Upload a PDF first" : `Drag onto PDF or click to place "${qSeal.stampName}"`}
                    >
                      <div className="h-12 rounded-lg bg-stone-50 border border-stone-100 flex items-center justify-center p-1 overflow-hidden">
                        <img
                          src={qSeal.imageDataUrl}
                          alt={qSeal.stampName}
                          draggable={false}
                          className="max-h-full max-w-full object-contain pointer-events-none"
                        />
                      </div>
                      <span className="text-[10px] font-bold text-stone-700 truncate px-0.5">
                        {qSeal.stampName}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Native Interaction Hint Footer */}
          <div className="px-3 py-1.5 bg-stone-50 border-t border-stone-100 flex items-center gap-1.5 text-[10px] text-stone-500">
            <Move className="w-3 h-3 shrink-0 text-stone-400" />
            <span>
              {disabled
                ? "Load a PDF document to enable drop"
                : "Drag template onto PDF page or click"}
            </span>
          </div>
        </>
      )}
    </div>
  );
};
