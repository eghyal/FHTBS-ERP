import React, { useState, useMemo } from "react";
import { Droplets, Check } from "lucide-react";
import { cn } from "@/utils/format";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import {
  STAMP_INK_PALETTE,
  generateWatermarkTextPng,
  getPngAspectRatioFromDataUrl,
  type PageTargetMode,
} from "@/utils/stampConverter";
import { resolveStampTokens } from "@/utils/stampPlacementUtils";
import type { SavedCustomStampRecord } from "./CustomStampWorkshop";
import type { StampTemplatePayload } from "./FloatingTemplateWindow";

export interface WatermarkStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentPage: number;
  totalPages: number;
  docCode?: string;
  savedStamps: SavedCustomStampRecord[];
  onInsertWatermark: (
    template: StampTemplatePayload,
    options: {
      rotation: number;
      pageMode: PageTargetMode;
      rangeSpec?: string;
    },
  ) => void;
}

const PRESET_WATERMARKS = ["CONFIDENTIAL", "INTERNAL USE ONLY", "COPY · {DOC_CODE}", "DO NOT DISTRIBUTE"];

export const WatermarkStudioModal: React.FC<WatermarkStudioModalProps> = ({
  isOpen,
  onClose,
  currentPage,
  totalPages,
  docCode,
  savedStamps,
  onInsertWatermark,
}) => {
  const [sourceKind, setSourceKind] = useState<"TEXT" | "IMAGE">("TEXT");
  const [layoutMode, setLayoutMode] = useState<"TILED" | "SINGLE">("TILED");
  const [text, setText] = useState("CONFIDENTIAL");
  const [color, setColor] = useState<string>("#64748B");
  const [fontSize, setFontSize] = useState(26);
  const [rotation, setRotation] = useState(-35);
  const [opacity, setOpacity] = useState(0.18);
  const [spacingPct, setSpacingPct] = useState(0.34);
  const [selectedStampId, setSelectedStampId] = useState<string>(savedStamps[0]?.id || "");
  const [pageMode, setPageMode] = useState<PageTargetMode>("ALL");
  const [rangeSpec, setRangeSpec] = useState("1");

  const selectedSavedStamp = savedStamps.find((s) => s.id === selectedStampId) || savedStamps[0] || null;

  const textWatermarkPng = useMemo(() => {
    try {
      return generateWatermarkTextPng({
        text: text || "CONFIDENTIAL",
        color,
        fontSize,
        opacity: 1,
        tokenContext: { pageNumber: currentPage, totalPages, documentCode: docCode || "PREVIEW" },
      });
    } catch {
      return null;
    }
  }, [text, color, fontSize, currentPage, totalPages, docCode]);

  const resolvedPreviewText = useMemo(
    () =>
      resolveStampTokens(text || "CONFIDENTIAL", {
        pageNumber: currentPage,
        totalPages,
        documentCode: docCode || "PREVIEW",
      }).toUpperCase(),
    [text, currentPage, totalPages, docCode],
  );

  const handleApply = () => {
    if (sourceKind === "TEXT") {
      if (!textWatermarkPng || !text.trim()) return;
      onInsertWatermark(
        {
          stampName: `Watermark: ${text.trim().slice(0, 24)}`,
          stampKind: "PRESET_TEXT",
          elementCategory: "WATERMARK",
          imageDataUrl: textWatermarkPng.dataUrl,
          inkColor: color,
          opacity,
          aspectRatio: textWatermarkPng.aspectRatio,
          watermarkMeta: {
            text: text.trim(),
            mode: layoutMode,
            spacingX: spacingPct,
            spacingY: Math.max(0.16, spacingPct * 0.72),
            fontSize,
            color,
          },
        },
        { rotation, pageMode, rangeSpec },
      );
      onClose();
      return;
    }

    if (!selectedSavedStamp) return;
    onInsertWatermark(
      {
        stampId: selectedSavedStamp.id,
        stampName: `Watermark: ${selectedSavedStamp.name}`,
        stampKind: "CUSTOM_IMAGE",
        elementCategory: "WATERMARK",
        imageDataUrl: selectedSavedStamp.processed_data_url,
        inkColor: selectedSavedStamp.ink_color || "#64748B",
        opacity,
        aspectRatio: getPngAspectRatioFromDataUrl(selectedSavedStamp.processed_data_url) || 1.4,
        watermarkMeta: {
          mode: layoutMode,
          spacingX: spacingPct,
          spacingY: Math.max(0.16, spacingPct * 0.72),
          color: selectedSavedStamp.ink_color,
        },
      },
      { rotation, pageMode, rangeSpec },
    );
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Watermark Studio"
      description="Add single centered or tiled diagonal watermarks across selected PDF pages."
      maxWidth="lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={sourceKind === "TEXT" ? !text.trim() : !selectedSavedStamp}
            onClick={handleApply}
            icon={<Droplets className="w-3.5 h-3.5" />}
          >
            Add Watermark
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-4">
        {/* Miniature Live Sheet Preview */}
        <div className="bg-stone-100 border border-stone-200 rounded-xl p-3 flex items-center justify-center">
          <div className="w-40 h-56 bg-white border border-stone-300 shadow-xs relative overflow-hidden flex items-center justify-center">
            {layoutMode === "TILED" ? (
              <div
                className="inset-0 absolute overflow-hidden"
                style={{ opacity: Math.max(0.12, opacity) }}
              >
                {[0.2, 0.5, 0.8].map((top) =>
                  [0.25, 0.75].map((left) => (
                    <div
                      key={`${top}-${left}`}
                      className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-black text-[9px] tracking-wider"
                      style={{
                        top: `${top * 100}%`,
                        left: `${left * 100}%`,
                        color,
                        transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
                      }}
                    >
                      {sourceKind === "TEXT" ? resolvedPreviewText : selectedSavedStamp?.name || "LOGO"}
                    </div>
                  )),
                )}
              </div>
            ) : (
              <div
                className="font-black text-xs tracking-wider text-center px-2"
                style={{
                  opacity: Math.max(0.15, opacity),
                  color,
                  transform: `rotate(${rotation}deg)`,
                }}
              >
                {sourceKind === "TEXT" ? (
                  resolvedPreviewText
                ) : selectedSavedStamp ? (
                  <img
                    src={selectedSavedStamp.processed_data_url}
                    alt="Watermark Logo"
                    className="w-24 h-24 object-contain"
                  />
                ) : null}
              </div>
            )}
          </div>
        </div>

        {/* Configurator Controls */}
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="flex p-0.5 bg-stone-100 border border-stone-200 rounded-lg text-xs font-bold">
              <button
                type="button"
                onClick={() => setSourceKind("TEXT")}
                className={cn(
                  "flex-1 py-1 rounded-md cursor-pointer",
                  sourceKind === "TEXT" ? "bg-white text-stone-900 shadow-2xs" : "text-stone-600",
                )}
              >
                Text
              </button>
              <button
                type="button"
                onClick={() => setSourceKind("IMAGE")}
                className={cn(
                  "flex-1 py-1 rounded-md cursor-pointer",
                  sourceKind === "IMAGE" ? "bg-white text-stone-900 shadow-2xs" : "text-stone-600",
                )}
              >
                Saved Logo
              </button>
            </div>

            <div className="flex p-0.5 bg-stone-100 border border-stone-200 rounded-lg text-xs font-bold">
              <button
                type="button"
                onClick={() => setLayoutMode("TILED")}
                className={cn(
                  "flex-1 py-1 rounded-md cursor-pointer",
                  layoutMode === "TILED" ? "bg-white text-stone-900 shadow-2xs" : "text-stone-600",
                )}
              >
                Tiled Grid
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode("SINGLE")}
                className={cn(
                  "flex-1 py-1 rounded-md cursor-pointer",
                  layoutMode === "SINGLE" ? "bg-white text-stone-900 shadow-2xs" : "text-stone-600",
                )}
              >
                Single Center
              </button>
            </div>
          </div>

          {sourceKind === "TEXT" ? (
            <>
              <Input
                label="Watermark Text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="e.g. CONFIDENTIAL · {DOC_CODE}"
              />
              <div className="flex flex-wrap gap-1">
                {PRESET_WATERMARKS.map((pw) => (
                  <button
                    key={pw}
                    type="button"
                    onClick={() => setText(pw)}
                    className="px-2 py-0.5 rounded border border-stone-200 bg-stone-50 hover:bg-stone-100 text-[10px] font-bold text-stone-700 cursor-pointer"
                  >
                    {pw}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <Select
              label="Select Saved Stamp / Logo"
              value={selectedSavedStamp?.id || ""}
              onChange={(e) => setSelectedStampId(e.target.value)}
            >
              {savedStamps.length === 0 ? (
                <option value="">No saved stamps available</option>
              ) : (
                savedStamps.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))
              )}
            </Select>
          )}

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="flex justify-between mb-1">
                <span className="font-semibold text-stone-600">Opacity</span>
                <span className="font-mono text-stone-500">{Math.round(opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.06}
                max={0.55}
                step={0.02}
                value={opacity}
                onChange={(e) => setOpacity(Number(e.target.value))}
                className="w-full accent-stone-900 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <span className="font-semibold text-stone-600">Angle</span>
                <span className="font-mono text-stone-500">{rotation}°</span>
              </div>
              <input
                type="range"
                min={-60}
                max={60}
                step={5}
                value={rotation}
                onChange={(e) => setRotation(Number(e.target.value))}
                className="w-full accent-stone-900 cursor-pointer"
              />
            </div>

            {sourceKind === "TEXT" && (
              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-semibold text-stone-600">Font Size</span>
                  <span className="font-mono text-stone-500">{fontSize}pt</span>
                </div>
                <input
                  type="range"
                  min={14}
                  max={56}
                  step={2}
                  value={fontSize}
                  onChange={(e) => setFontSize(Number(e.target.value))}
                  className="w-full accent-stone-900 cursor-pointer"
                />
              </div>
            )}

            {layoutMode === "TILED" && (
              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-semibold text-stone-600">Tile Spacing</span>
                  <span className="font-mono text-stone-500">{Math.round(spacingPct * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={0.55}
                  step={0.02}
                  value={spacingPct}
                  onChange={(e) => setSpacingPct(Number(e.target.value))}
                  className="w-full accent-stone-900 cursor-pointer"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <Select
              label="Target Pages"
              value={pageMode}
              onChange={(e) => setPageMode(e.target.value as PageTargetMode)}
            >
              <option value="ALL">All Pages ({totalPages})</option>
              <option value="SINGLE">Active Page ({currentPage})</option>
              <option value="ODD">Odd Pages</option>
              <option value="EVEN">Even Pages</option>
              <option value="RANGE">Custom Range (1,3-5)</option>
            </Select>

            {sourceKind === "TEXT" && (
              <div className="pb-1.5 flex items-center gap-1.5">
                <span className="text-xs font-semibold text-stone-600 mr-1">Color:</span>
                {[{ hex: "#64748B", name: "Slate" }, ...STAMP_INK_PALETTE].map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setColor(c.hex)}
                    className={cn(
                      "w-5 h-5 rounded-full border flex items-center justify-center cursor-pointer",
                      color === c.hex ? "ring-2 ring-stone-900 ring-offset-1 border-white" : "border-stone-300",
                    )}
                    style={{ backgroundColor: c.hex }}
                  >
                    {color === c.hex && <Check className="w-2.5 h-2.5 text-white" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {pageMode === "RANGE" && (
            <Input
              label="Custom Page Range"
              value={rangeSpec}
              onChange={(e) => setRangeSpec(e.target.value)}
              placeholder="e.g. 1,3-5"
            />
          )}
        </div>
      </div>
    </Modal>
  );
};
