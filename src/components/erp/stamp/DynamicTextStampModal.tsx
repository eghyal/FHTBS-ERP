import React, { useState, useMemo } from "react";
import { Type as TypeIcon, Check, Sparkles } from "lucide-react";
import { cn } from "@/utils/format";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import {
  STAMP_INK_PALETTE,
  generatePresetTextStampPng,
  type PageTargetMode,
} from "@/utils/stampConverter";
import type { StampTemplatePayload } from "./FloatingTemplateWindow";

export interface DynamicTextStampModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentPage: number;
  totalPages: number;
  docCode?: string;
  actorName?: string;
  onInsertDynamicStamp: (
    template: StampTemplatePayload,
    pageTarget: { mode: PageTargetMode; rangeSpec?: string },
  ) => void;
}

const TOKEN_CHIPS = [
  { token: "{DATE}", hint: "YYYY-MM-DD" },
  { token: "{TIME}", hint: "HH:mm" },
  { token: "{PAGE}", hint: "Page #" },
  { token: "{TOTAL_PAGES}", hint: "Total" },
  { token: "{DOC_CODE}", hint: "Code" },
  { token: "{USER}", hint: "Author" },
] as const;

export const DynamicTextStampModal: React.FC<DynamicTextStampModalProps> = ({
  isOpen,
  onClose,
  currentPage,
  totalPages,
  docCode,
  actorName,
  onInsertDynamicStamp,
}) => {
  const [label, setLabel] = useState("CONTROLLED COPY");
  const [subtitle, setSubtitle] = useState("HAL. {PAGE}/{TOTAL_PAGES} · {DOC_CODE}");
  const [shape, setShape] = useState<"DOUBLE_BOX" | "RECTANGLE" | "ROUND_SEAL" | "MINIMAL_TAG">(
    "DOUBLE_BOX",
  );
  const [inkColor, setInkColor] = useState<string>(STAMP_INK_PALETTE[0].hex);
  const [includeDate, setIncludeDate] = useState(true);
  const [opacity, setOpacity] = useState(0.92);
  const [distress, setDistress] = useState(14);
  const [pageMode, setPageMode] = useState<PageTargetMode>(totalPages > 1 ? "ALL" : "SINGLE");
  const [rangeSpec, setRangeSpec] = useState("1");

  const preview = useMemo(() => {
    try {
      return generatePresetTextStampPng({
        label: label || "STAMP",
        subtitle,
        shape,
        inkColor,
        includeDate,
        distressLevel: distress,
        opacity,
        tokenContext: {
          pageNumber: currentPage,
          totalPages,
          documentCode: docCode || "STP-DRAFT",
          actorName: actorName || "STAFF",
        },
      });
    } catch {
      return null;
    }
  }, [label, subtitle, shape, inkColor, includeDate, distress, opacity, currentPage, totalPages, docCode, actorName]);

  const appendToken = (token: string, target: "label" | "subtitle") => {
    if (target === "label") {
      setLabel((prev) => (prev ? `${prev} ${token}`.trim() : token));
    } else {
      setSubtitle((prev) => (prev ? `${prev} ${token}`.trim() : token));
    }
  };

  const handleInsert = () => {
    if (!preview) return;
    onInsertDynamicStamp(
      {
        stampName: label.trim() || "Text Stamp",
        stampKind: "PRESET_TEXT",
        elementCategory: "DYNAMIC_TEXT",
        imageDataUrl: preview.dataUrl,
        inkColor,
        opacity,
        aspectRatio: preview.aspectRatio,
        tokenTemplate: `${label} ${subtitle}`.trim(),
        dynamicMeta: {
          label: label.trim() || "STAMP",
          subtitle: subtitle.trim(),
          shape,
          inkColor,
          includeDate,
          distressLevel: distress,
          opacity,
        },
      },
      { mode: pageMode, rangeSpec },
    );
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Dynamic Text Stamp"
      description="Insert customizable corporate text stamps with dynamic per-page tokens."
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
            disabled={!preview || !label.trim()}
            onClick={handleInsert}
            icon={<TypeIcon className="w-3.5 h-3.5" />}
          >
            Place Text Stamp
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Live Preview */}
        <div
          className="h-36 rounded-xl border border-stone-200 flex items-center justify-center p-4"
          style={{
            backgroundImage:
              "linear-gradient(45deg, #f5f5f4 25%, transparent 25%), linear-gradient(-45deg, #f5f5f4 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f5f5f4 75%), linear-gradient(-45deg, transparent 75%, #f5f5f4 75%)",
            backgroundSize: "14px 14px",
            backgroundPosition: "0 0, 0 7px, 7px -7px, -7px 0",
          }}
        >
          {preview && (
            <img
              src={preview.dataUrl}
              alt="Text Stamp Preview"
              className="max-h-full max-w-full object-contain"
            />
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Primary Stamp Text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. RECEIVED / CONTROLLED"
          />
          <Input
            label="Subtitle / Dynamic Line"
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            placeholder="e.g. HAL. {PAGE}/{TOTAL_PAGES}"
          />
        </div>

        {/* Stirling-PDF Style Dynamic Token Injector */}
        <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-200 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-stone-700">
            <Sparkles className="w-3.5 h-3.5 text-amber-600" />
            <span>Insert Dynamic Token into Subtitle (evaluated per page):</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {TOKEN_CHIPS.map((t) => (
              <button
                key={t.token}
                type="button"
                onClick={() => appendToken(t.token, "subtitle")}
                className="px-2 py-1 rounded-md border border-stone-200 bg-white hover:border-stone-900 text-[11px] font-mono font-bold text-stone-800 cursor-pointer"
                title={`Insert ${t.token} (${t.hint})`}
              >
                {t.token}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 items-end">
          <Select
            label="Border Style"
            value={shape}
            onChange={(e) => setShape(e.target.value as any)}
          >
            <option value="DOUBLE_BOX">Double Box</option>
            <option value="RECTANGLE">Single Box</option>
            <option value="ROUND_SEAL">Round Seal</option>
            <option value="MINIMAL_TAG">Minimal Underline</option>
          </Select>

          <Select
            label="Page Target"
            value={pageMode}
            onChange={(e) => setPageMode(e.target.value as PageTargetMode)}
          >
            <option value="SINGLE">Active Page ({currentPage})</option>
            <option value="ALL">All Pages ({totalPages})</option>
            <option value="ODD">Odd Pages Only</option>
            <option value="EVEN">Even Pages Only</option>
            <option value="RANGE">Custom Range (1,3-5)</option>
          </Select>

          <label className="flex items-center gap-2 pb-2.5 text-xs font-medium text-stone-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeDate}
              onChange={(e) => setIncludeDate(e.target.checked)}
              className="rounded text-stone-900"
            />
            Append Auto Date
          </label>
        </div>

        {pageMode === "RANGE" && (
          <Input
            label="Page Range Expression"
            value={rangeSpec}
            onChange={(e) => setRangeSpec(e.target.value)}
            placeholder="e.g. 1,3-5"
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-stone-600">Ink:</span>
            {STAMP_INK_PALETTE.map((c) => (
              <button
                key={c.hex}
                type="button"
                onClick={() => setInkColor(c.hex)}
                className={cn(
                  "w-5 h-5 rounded-md border flex items-center justify-center cursor-pointer",
                  inkColor === c.hex
                    ? "ring-2 ring-stone-900 ring-offset-1 border-white"
                    : "border-stone-300",
                )}
                style={{ backgroundColor: c.hex }}
              >
                {inkColor === c.hex && <Check className="w-2.5 h-2.5 text-white" />}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-4 text-xs">
            <label className="flex items-center gap-2">
              <span className="font-semibold text-stone-600">Opacity</span>
              <input
                type="range"
                min={0.35}
                max={1}
                step={0.05}
                value={opacity}
                onChange={(e) => setOpacity(Number(e.target.value))}
                className="w-20 accent-stone-900 cursor-pointer"
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="font-semibold text-stone-600">Grain</span>
              <input
                type="range"
                min={0}
                max={50}
                value={distress}
                onChange={(e) => setDistress(Number(e.target.value))}
                className="w-20 accent-stone-900 cursor-pointer"
              />
            </label>
          </div>
        </div>
      </div>
    </Modal>
  );
};
