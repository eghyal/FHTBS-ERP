import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Upload,
  Stamp,
  BookmarkPlus,
  Trash2,
  Loader2,
  Check,
  Search,
  ArrowRight,
  ImagePlus,
} from "lucide-react";
import { cn } from "@/utils/format";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  STAMP_INK_PALETTE,
  processCustomStampImage,
  generatePresetTextStampPng,
  type ConvertedStampResult,
} from "@/utils/stampConverter";

export interface SavedCustomStampRecord {
  id: string;
  owner_username: string;
  name: string;
  processed_data_url: string;
  ink_color: string;
  opacity: number;
  bg_threshold: number;
  distress_level: number;
  created_at: string;
}

export interface TemplateStampBuilderProps {
  savedStamps: SavedCustomStampRecord[];
  loadingSaved?: boolean;
  onSaveCustomStamp: (payload: {
    name: string;
    processed_data_url: string;
    ink_color: string;
    opacity: number;
    bg_threshold: number;
    distress_level: number;
  }) => Promise<void>;
  onDeleteCustomStamp: (id: string) => Promise<void>;
  onGoToStudio?: () => void;
}

const PRESET_LABELS = [
  "APPROVED",
  "VERIFIED",
  "RECEIVED",
  "PAID",
  "CONFIDENTIAL",
  "ORIGINAL",
];

export const CustomStampWorkshop: React.FC<TemplateStampBuilderProps> = ({
  savedStamps,
  loadingSaved = false,
  onSaveCustomStamp,
  onDeleteCustomStamp,
  onGoToStudio,
}) => {
  const [builderMode, setBuilderMode] = useState<"UPLOAD" | "SEAL">("UPLOAD");
  const [libraryQuery, setLibraryQuery] = useState("");

  // Image converter state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rawImageUrl, setRawImageUrl] = useState<string | null>(null);
  const [isImageDragOver, setIsImageDragOver] = useState(false);
  const [stampName, setStampName] = useState("Company Stamp");
  const [bgThreshold, setBgThreshold] = useState(232);
  const [distressLevel, setDistressLevel] = useState(24);
  const [opacity, setOpacity] = useState(0.92);
  const [inkColor, setInkColor] = useState<string>(STAMP_INK_PALETTE[0].hex);
  const [keepOriginalColor, setKeepOriginalColor] = useState(false);
  const [converted, setConverted] = useState<ConvertedStampResult | null>(null);
  const [converting, setConverting] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);

  // Corporate seal builder state
  const [sealLabel, setSealLabel] = useState("APPROVED");
  const [sealSubtitle, setSealSubtitle] = useState("FHTBS");
  const [sealShape, setSealShape] = useState<"DOUBLE_BOX" | "ROUND_SEAL" | "RECTANGLE">("DOUBLE_BOX");
  const [sealIncludeDate, setSealIncludeDate] = useState(true);
  const [sealInkColor, setSealInkColor] = useState<string>(STAMP_INK_PALETTE[0].hex);
  const [sealDistress, setSealDistress] = useState(20);
  const [sealOpacity, setSealOpacity] = useState(0.92);
  const [sealName, setSealName] = useState("Approved Seal");
  const [sealPreview, setSealPreview] = useState<ConvertedStampResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!rawImageUrl) {
      setConverted(null);
      return;
    }

    const run = async () => {
      setConverting(true);
      try {
        const res = await processCustomStampImage({
          imageSource: rawImageUrl,
          bgThreshold,
          inkColor,
          keepOriginalColor,
          distressLevel,
          opacity,
        });
        if (!cancelled) setConverted(res);
      } catch (err) {
        console.error("[TemplateStamp] Image conversion failed:", err);
      } finally {
        if (!cancelled) setConverting(false);
      }
    };

    const timer = setTimeout(run, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [rawImageUrl, bgThreshold, inkColor, keepOriginalColor, distressLevel, opacity]);

  useEffect(() => {
    try {
      const res = generatePresetTextStampPng({
        label: sealLabel || "APPROVED",
        subtitle: sealSubtitle,
        shape: sealShape,
        inkColor: sealInkColor,
        includeDate: sealIncludeDate,
        distressLevel: sealDistress,
        opacity: sealOpacity,
      });
      setSealPreview(res);
    } catch {
      setSealPreview(null);
    }
  }, [sealLabel, sealSubtitle, sealShape, sealInkColor, sealIncludeDate, sealDistress, sealOpacity]);

  const loadRawFile = (file: File) => {
    if (!file.type.startsWith("image/")) return;
    const baseName = file.name.replace(/\.[^/.]+$/, "").slice(0, 48) || "Custom Stamp";
    setStampName(baseName);

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setRawImageUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleImageFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) loadRawFile(file);
  };

  const handleSaveConvertedImage = async () => {
    if (!converted || savingTemplate) return;
    setSavingTemplate(true);
    try {
      await onSaveCustomStamp({
        name: stampName.trim() || "Custom Stamp",
        processed_data_url: converted.dataUrl,
        ink_color: keepOriginalColor ? "#18181B" : inkColor,
        opacity,
        bg_threshold: bgThreshold,
        distress_level: distressLevel,
      });
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleSaveSealTemplate = async () => {
    if (!sealPreview || savingTemplate) return;
    setSavingTemplate(true);
    try {
      await onSaveCustomStamp({
        name: sealName.trim() || sealLabel.trim() || "Corporate Seal",
        processed_data_url: sealPreview.dataUrl,
        ink_color: sealInkColor,
        opacity: sealOpacity,
        bg_threshold: 240,
        distress_level: sealDistress,
      });
    } finally {
      setSavingTemplate(false);
    }
  };

  const filteredSaved = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    if (!q) return savedStamps;
    return savedStamps.filter((s) => s.name.toLowerCase().includes(q));
  }, [savedStamps, libraryQuery]);

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row bg-stone-50 overflow-hidden">
      {/* Left: Template Converter & Seal Builder */}
      <div className="w-full lg:w-[460px] xl:w-[500px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-stone-200 flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-stone-200 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-stone-900">Template Stamp Creator</h2>
            <p className="text-xs text-stone-500">Convert images or generate seals into Saved Stamps</p>
          </div>

          <div className="flex items-center p-0.5 bg-stone-100 border border-stone-200 rounded-lg text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setBuilderMode("UPLOAD")}
              className={cn(
                "px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap",
                builderMode === "UPLOAD"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900",
              )}
            >
              Image
            </button>
            <button
              type="button"
              onClick={() => setBuilderMode("SEAL")}
              className={cn(
                "px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap",
                builderMode === "SEAL"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-600 hover:text-stone-900",
              )}
            >
              Seal
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {builderMode === "UPLOAD" ? (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={handleImageFileSelect}
              />

              {/* Live Checkerboard Preview & Dropzone */}
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsImageDragOver(true);
                }}
                onDragLeave={() => setIsImageDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsImageDragOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) loadRawFile(file);
                }}
                className={cn(
                  "relative h-48 rounded-xl border-2 border-dashed flex flex-col items-center justify-center p-4 overflow-hidden cursor-pointer transition-colors",
                  isImageDragOver
                    ? "border-stone-900 bg-stone-100"
                    : "border-stone-300 hover:border-stone-500",
                )}
                style={{
                  backgroundImage:
                    "linear-gradient(45deg, #f3f4f6 25%, transparent 25%), linear-gradient(-45deg, #f3f4f6 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f3f4f6 75%), linear-gradient(-45deg, transparent 75%, #f3f4f6 75%)",
                  backgroundSize: "16px 16px",
                  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
                }}
              >
                {converting ? (
                  <Loader2 className="w-6 h-6 animate-spin text-stone-600" />
                ) : converted ? (
                  <img
                    src={converted.dataUrl}
                    alt="Converted Stamp Preview"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <div className="bg-white/95 border border-stone-200 rounded-xl px-4 py-3 text-center space-y-1 shadow-2xs">
                    <ImagePlus className="w-5 h-5 text-stone-700 mx-auto" />
                    <div className="text-xs font-bold text-stone-900">
                      Click or drop stamp image here
                    </div>
                    <div className="text-[11px] text-stone-500">
                      PNG, JPG, WebP, SVG · Auto white background removal
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  icon={<Upload className="w-3.5 h-3.5" />}
                >
                  {rawImageUrl ? "Replace Image" : "Upload Image"}
                </Button>
                {converted && (
                  <span className="text-[11px] font-mono text-stone-500 tabular-nums ml-auto">
                    {converted.width}×{converted.height}px
                  </span>
                )}
              </div>

              <Input
                label="Template Name"
                value={stampName}
                onChange={(e) => setStampName(e.target.value)}
                placeholder="e.g. Finance Official Stamp"
              />

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-stone-600">Ink</span>
                  <div className="flex items-center gap-1.5">
                    {STAMP_INK_PALETTE.map((c) => (
                      <button
                        key={c.hex}
                        type="button"
                        disabled={keepOriginalColor}
                        onClick={() => setInkColor(c.hex)}
                        title={c.name}
                        className={cn(
                          "w-5 h-5 rounded-md border flex items-center justify-center transition-transform cursor-pointer disabled:opacity-40",
                          !keepOriginalColor && inkColor === c.hex
                            ? "scale-110 ring-2 ring-stone-900 ring-offset-1 border-white"
                            : "border-stone-300",
                        )}
                        style={{ backgroundColor: c.hex }}
                      >
                        {!keepOriginalColor && inkColor === c.hex && (
                          <Check className="w-2.5 h-2.5 text-white" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keepOriginalColor}
                    onChange={(e) => setKeepOriginalColor(e.target.checked)}
                    className="rounded text-stone-900"
                  />
                  Keep Original
                </label>
              </div>

              <div className="space-y-3 pt-1 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-stone-600 w-24 shrink-0">BG Removal</span>
                  <input
                    type="range"
                    min={130}
                    max={252}
                    value={bgThreshold}
                    onChange={(e) => setBgThreshold(Number(e.target.value))}
                    className="flex-1 accent-stone-900 cursor-pointer"
                  />
                  <span className="font-mono text-stone-500 tabular-nums w-9 text-right">
                    {bgThreshold}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-stone-600 w-24 shrink-0">Ink Grain</span>
                  <input
                    type="range"
                    min={0}
                    max={80}
                    value={distressLevel}
                    onChange={(e) => setDistressLevel(Number(e.target.value))}
                    className="flex-1 accent-stone-900 cursor-pointer"
                  />
                  <span className="font-mono text-stone-500 tabular-nums w-9 text-right">
                    {distressLevel}%
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-stone-600 w-24 shrink-0">Opacity</span>
                  <input
                    type="range"
                    min={0.25}
                    max={1}
                    step={0.05}
                    value={opacity}
                    onChange={(e) => setOpacity(Number(e.target.value))}
                    className="flex-1 accent-stone-900 cursor-pointer"
                  />
                  <span className="font-mono text-stone-500 tabular-nums w-9 text-right">
                    {Math.round(opacity * 100)}%
                  </span>
                </div>
              </div>
            </>
          ) : (
            <>
              <div
                className="h-44 rounded-xl border border-stone-200 flex items-center justify-center p-4 overflow-hidden"
                style={{
                  backgroundImage:
                    "linear-gradient(45deg, #f3f4f6 25%, transparent 25%), linear-gradient(-45deg, #f3f4f6 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f3f4f6 75%), linear-gradient(-45deg, transparent 75%, #f3f4f6 75%)",
                  backgroundSize: "16px 16px",
                  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
                }}
              >
                {sealPreview && (
                  <img
                    src={sealPreview.dataUrl}
                    alt="Corporate Seal Preview"
                    className="max-h-full max-w-full object-contain"
                  />
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {PRESET_LABELS.map((lbl) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => {
                      setSealLabel(lbl);
                      setSealName(`${lbl.charAt(0)}${lbl.slice(1).toLowerCase()} Seal`);
                    }}
                    className={cn(
                      "px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer",
                      sealLabel === lbl
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50",
                    )}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <Input
                label="Saved Template Name"
                value={sealName}
                onChange={(e) => setSealName(e.target.value)}
                placeholder="e.g. Finance Approved Seal"
              />

              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Seal Text"
                  value={sealLabel}
                  onChange={(e) => setSealLabel(e.target.value)}
                />
                <Input
                  label="Subtitle"
                  value={sealSubtitle}
                  onChange={(e) => setSealSubtitle(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-2 gap-3 items-end">
                <Select
                  label="Shape"
                  value={sealShape}
                  onChange={(e) => setSealShape(e.target.value as any)}
                >
                  <option value="DOUBLE_BOX">Double Box</option>
                  <option value="RECTANGLE">Classic Box</option>
                  <option value="ROUND_SEAL">Round Seal</option>
                </Select>
                <label className="flex items-center gap-2 pb-2.5 text-xs font-medium text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sealIncludeDate}
                    onChange={(e) => setSealIncludeDate(e.target.checked)}
                    className="rounded text-stone-900"
                  />
                  Include Auto Date
                </label>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-stone-600">Ink</span>
                  <div className="flex items-center gap-1.5">
                    {STAMP_INK_PALETTE.map((c) => (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() => setSealInkColor(c.hex)}
                        title={c.name}
                        className={cn(
                          "w-5 h-5 rounded-md border flex items-center justify-center cursor-pointer",
                          sealInkColor === c.hex
                            ? "ring-2 ring-stone-900 ring-offset-1 border-white"
                            : "border-stone-300",
                        )}
                        style={{ backgroundColor: c.hex }}
                      >
                        {sealInkColor === c.hex && <Check className="w-2.5 h-2.5 text-white" />}
                      </button>
                    ))}
                  </div>
                </div>
                <span className="text-xs font-mono text-stone-500 tabular-nums">
                  {Math.round(sealOpacity * 100)}%
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="font-semibold text-stone-600 block mb-1">Ink Grain</span>
                  <input
                    type="range"
                    min={0}
                    max={75}
                    value={sealDistress}
                    onChange={(e) => setSealDistress(Number(e.target.value))}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                </div>
                <div>
                  <span className="font-semibold text-stone-600 block mb-1">Opacity</span>
                  <input
                    type="range"
                    min={0.3}
                    max={1}
                    step={0.05}
                    value={sealOpacity}
                    onChange={(e) => setSealOpacity(Number(e.target.value))}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                </div>
              </div>
            </>
          )}
        </div>

        {/* Dedicated Save Output Footer */}
        <div className="px-5 py-3.5 border-t border-stone-200 bg-stone-50/70 flex items-center justify-between gap-3">
          <span className="text-xs text-stone-500">Output: Saved Stamp library</span>
          {builderMode === "UPLOAD" ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!converted || savingTemplate}
              isLoading={savingTemplate}
              onClick={handleSaveConvertedImage}
              icon={<BookmarkPlus className="w-4 h-4" />}
            >
              Save Template
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!sealPreview || savingTemplate}
              isLoading={savingTemplate}
              onClick={handleSaveSealTemplate}
              icon={<BookmarkPlus className="w-4 h-4" />}
            >
              Save Template
            </Button>
          )}
        </div>
      </div>

      {/* Right: Saved Stamps Library Gallery */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="px-6 py-3.5 bg-white border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-stone-900">Saved Stamps</h2>
            <span className="text-xs font-mono text-stone-500 tabular-nums">
              {savedStamps.length}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={libraryQuery}
                onChange={(e) => setLibraryQuery(e.target.value)}
                placeholder="Filter saved stamps..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-stone-50 border border-stone-200 rounded-lg focus:outline-none focus:border-stone-500"
              />
            </div>

            {onGoToStudio && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onGoToStudio}
                rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
              >
                Stamp Studio
              </Button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {loadingSaved ? (
            <div aria-hidden="true" className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="bg-white border border-stone-200 rounded-xl p-3 space-y-2.5"
                >
                  <Skeleton rounded="lg" className="h-28 w-full" />
                  <Skeleton className="h-3.5 w-24" />
                  <Skeleton className="h-3 w-12" />
                </div>
              ))}
            </div>
          ) : filteredSaved.length === 0 ? (
            <div className="max-w-md mx-auto my-12 bg-white border border-stone-200 rounded-2xl p-8 text-center space-y-2">
              <Stamp className="w-8 h-8 text-stone-400 mx-auto" />
              <div className="text-sm font-bold text-stone-900">
                {savedStamps.length === 0 ? "No Saved Stamps Yet" : "No Matching Templates"}
              </div>
              <p className="text-xs text-stone-500">
                {savedStamps.length === 0
                  ? "Convert a scanned stamp image or customize a seal on the left, then save it here for drag & drop in Stamp Studio."
                  : "Try another template name."}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredSaved.map((s) => (
                <div
                  key={s.id}
                  className="bg-white border border-stone-200 rounded-xl p-3 flex flex-col gap-2.5 hover:border-stone-400 transition-colors"
                >
                  <div
                    className="h-28 rounded-lg border border-stone-100 flex items-center justify-center p-2.5 overflow-hidden"
                    style={{
                      backgroundImage:
                        "linear-gradient(45deg, #f5f5f4 25%, transparent 25%), linear-gradient(-45deg, #f5f5f4 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f5f5f4 75%), linear-gradient(-45deg, transparent 75%, #f5f5f4 75%)",
                      backgroundSize: "12px 12px",
                      backgroundPosition: "0 0, 0 6px, 6px -6px, -6px 0",
                    }}
                  >
                    <img
                      src={s.processed_data_url}
                      alt={s.name}
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>

                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-stone-900 truncate">{s.name}</div>
                      <div className="flex items-center gap-1.5 text-[11px] font-mono text-stone-500 tabular-nums mt-0.5">
                        <span
                          className="w-2.5 h-2.5 rounded-xs border border-stone-200 shrink-0"
                          style={{ backgroundColor: s.ink_color || "#18181B" }}
                        />
                        <span>{Math.round((s.opacity || 0.9) * 100)}%</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteCustomStamp(s.id)}
                      className="p-1.5 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                      title="Delete template"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
