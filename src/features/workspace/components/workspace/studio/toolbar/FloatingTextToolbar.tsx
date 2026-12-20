import React, { useState } from "react";
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Palette,
  Highlighter,
  CaseSensitive,
  Plus,
  Minus,
  X,
} from "lucide-react";
import { cn } from "@/utils/format";
import { DocBlock } from "@/types/workspace";
import {
  VerticalAlignTopIcon,
  VerticalAlignCenterIcon,
  VerticalAlignBottomIcon,
} from "@/features/workspace/components/workspace/studio/StudioIcons";

export interface FloatingTextToolbarProps {
  isId: boolean;
  x: number;
  y: number;
  selectedText: string;
  selectedBlock?: DocBlock | null;
  targetInput?: HTMLInputElement | HTMLTextAreaElement | null;
  onApplyStyle: (patch: Partial<DocBlock>) => void;
  onWrapText: (prefix: string, suffix: string) => void;
  onTransformCase: () => void;
  onClose: () => void;
}

export const FloatingTextToolbar = React.memo(function FloatingTextToolbar({
  isId,
  x,
  y,
  selectedBlock,
  onApplyStyle,
  onTransformCase,
  onClose,
}: FloatingTextToolbarProps) {
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [showHighlightPicker, setShowHighlightPicker] = useState(false);
  const [showSizeDropdown, setShowSizeDropdown] = useState(false);

  const colors = [
    { label: isId ? "Hitam" : "Black", value: "#18181b" },
    { label: isId ? "Abu-abu" : "Slate", value: "#475569" },
    { label: isId ? "Biru" : "Blue", value: "#2563eb" },
    { label: isId ? "Hijau" : "Emerald", value: "#059669" },
    { label: isId ? "Kuning" : "Amber", value: "#d97706" },
    { label: isId ? "Merah" : "Rose", value: "#e11d48" },
  ];

  const highlights = [
    { label: isId ? "Tanpa Sorotan" : "None", value: "" },
    { label: isId ? "Kuning Cerah" : "Yellow", value: "#fef08a" },
    { label: isId ? "Biru Muda" : "Cyan", value: "#bae6fd" },
    { label: isId ? "Hijau Muda" : "Green", value: "#bbf7d0" },
    { label: isId ? "Merah Muda" : "Pink", value: "#fecdd3" },
  ];

  const fontSizes = [10, 11, 12, 13, 14, 16, 18, 20, 24, 28];
  const currentFontSize = selectedBlock?.fontSize || 12;

  return (
    <div
      style={{
        left: `${x}px`,
        top: `${y}px`,
        transform: y < 70 ? "translate(-50%, 10px)" : "translate(-50%, -100%)",
      }}
      className="fixed z-[999] bg-stone-900/95 backdrop-blur-md text-white border border-stone-700/80 rounded-2xl shadow-2xl px-2 py-1.5 flex items-center gap-1 select-none animate-in fade-in zoom-in-95 duration-150"
      onMouseDown={(e) => {
        e.preventDefault();
      }}
    >
      <div
        className={cn(
          "absolute left-1/2 -translate-x-1/2 w-2.5 h-2.5 bg-stone-900/95 border-stone-700/80 rotate-45 pointer-events-none",
          y < 70 ? "-top-1.5 border-t border-l" : "-bottom-1.5 border-b border-r"
        )}
      />

      {/* 1. Styling Group */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={() => {
            if (selectedBlock) onApplyStyle({ isBold: !selectedBlock.isBold });
          }}
          title={isId ? "Tebal (Bold)" : "Bold"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            selectedBlock?.isBold ? "bg-stone-700 text-white font-black" : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <Bold className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => {
            if (selectedBlock) onApplyStyle({ isItalic: !selectedBlock.isItalic });
          }}
          title={isId ? "Miring (Italic)" : "Italic"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            selectedBlock?.isItalic ? "bg-stone-700 text-white" : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <Italic className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => {
            if (selectedBlock) onApplyStyle({ isUnderline: !selectedBlock.isUnderline });
          }}
          title={isId ? "Garis Bawah (Underline)" : "Underline"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            selectedBlock?.isUnderline ? "bg-stone-700 text-white" : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <Underline className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => {
            if (selectedBlock) onApplyStyle({ isStrikethrough: !selectedBlock.isStrikethrough });
          }}
          title={isId ? "Coret (Strikethrough)" : "Strikethrough"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            selectedBlock?.isStrikethrough ? "bg-stone-700 text-white" : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <Strikethrough className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="w-px h-4 bg-stone-700 mx-0.5" />

      {/* 2. Text Alignment Group */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={() => onApplyStyle({ alignment: "LEFT" })}
          title={isId ? "Rata Kiri" : "Align Left"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            (selectedBlock?.alignment || "LEFT") === "LEFT"
              ? "bg-stone-800 text-amber-400 font-bold"
              : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <AlignLeft className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onApplyStyle({ alignment: "CENTER" })}
          title={isId ? "Rata Tengah" : "Center"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            selectedBlock?.alignment === "CENTER"
              ? "bg-stone-800 text-amber-400 font-bold"
              : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <AlignCenter className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onApplyStyle({ alignment: "RIGHT" })}
          title={isId ? "Rata Kanan" : "Align Right"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            selectedBlock?.alignment === "RIGHT"
              ? "bg-stone-800 text-amber-400 font-bold"
              : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <AlignRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onApplyStyle({ alignment: "JUSTIFY" })}
          title={isId ? "Rata Kiri-Kanan (Justify)" : "Justify"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            selectedBlock?.alignment === "JUSTIFY"
              ? "bg-stone-800 text-amber-400 font-bold"
              : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <AlignJustify className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="w-px h-4 bg-stone-700 mx-0.5" />

      {/* 2b. Vertical Alignment Group */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={() => onApplyStyle({ verticalAlignment: "TOP" })}
          title={isId ? "Rata Atas (Vertical Top)" : "Vertical Top"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            (selectedBlock?.verticalAlignment || "TOP") === "TOP"
              ? "bg-stone-800 text-amber-400 font-bold"
              : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <VerticalAlignTopIcon className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onApplyStyle({ verticalAlignment: "MIDDLE" })}
          title={isId ? "Rata Tengah Vertikal (Vertical Middle)" : "Vertical Middle"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            selectedBlock?.verticalAlignment === "MIDDLE"
              ? "bg-stone-800 text-amber-400 font-bold"
              : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <VerticalAlignCenterIcon className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onApplyStyle({ verticalAlignment: "BOTTOM" })}
          title={isId ? "Rata Bawah (Vertical Bottom)" : "Vertical Bottom"}
          className={cn(
            "p-1.5 rounded-lg transition-colors cursor-pointer",
            selectedBlock?.verticalAlignment === "BOTTOM"
              ? "bg-stone-800 text-amber-400 font-bold"
              : "text-stone-300 hover:text-white hover:bg-stone-800"
          )}
        >
          <VerticalAlignBottomIcon className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="w-px h-4 bg-stone-700 mx-0.5" />

      {/* 3. Sizing */}
      <div className="relative flex items-center gap-0.5">
        <button
          type="button"
          onClick={() => onApplyStyle({ fontSize: Math.max(9, currentFontSize - 1) })}
          title={isId ? "Perkecil Teks (-1px)" : "Decrease font size"}
          className="p-1 rounded-md text-stone-300 hover:text-white hover:bg-stone-800 cursor-pointer"
        >
          <Minus className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={() => setShowSizeDropdown((v) => !v)}
          title={isId ? "Pilih Ukuran Font" : "Choose font size"}
          className="font-mono text-[11px] font-bold text-stone-200 px-1.5 py-0.5 hover:bg-stone-800 rounded cursor-pointer"
        >
          {currentFontSize}px
        </button>
        <button
          type="button"
          onClick={() => onApplyStyle({ fontSize: Math.min(48, currentFontSize + 1) })}
          title={isId ? "Perbesar Teks (+1px)" : "Increase font size"}
          className="p-1 rounded-md text-stone-300 hover:text-white hover:bg-stone-800 cursor-pointer"
        >
          <Plus className="w-3 h-3" />
        </button>

        {showSizeDropdown && (
          <div className="absolute top-full left-1/2 -translate-x-1/2 mt-1.5 bg-stone-800 border border-stone-700 rounded-xl shadow-xl py-1 px-1 flex flex-col gap-0.5 z-50">
            {fontSizes.map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => {
                  onApplyStyle({ fontSize: sz });
                  setShowSizeDropdown(false);
                }}
                className={cn(
                  "px-2 py-0.5 text-[10px] font-mono rounded hover:bg-stone-700 text-left cursor-pointer",
                  currentFontSize === sz ? "text-amber-400 font-bold bg-stone-700/60" : "text-stone-300"
                )}
              >
                {sz}px
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="w-px h-4 bg-stone-700 mx-0.5" />

      {/* 4. Text Color & Highlight */}
      <div className="relative flex items-center gap-0.5">
        <button
          type="button"
          onClick={() => {
            setShowColorPicker((v) => !v);
            setShowHighlightPicker(false);
          }}
          title={isId ? "Warna Teks" : "Text Color"}
          className="p-1.5 rounded-lg text-stone-300 hover:text-white hover:bg-stone-800 cursor-pointer relative"
        >
          <Palette className="w-3.5 h-3.5" />
          {selectedBlock?.textColor && (
            <span
              className="absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full border border-stone-900"
              style={{ backgroundColor: selectedBlock.textColor }}
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setShowHighlightPicker((v) => !v);
            setShowColorPicker(false);
          }}
          title={isId ? "Sorotan Latar (Highlight)" : "Text Highlight"}
          className="p-1.5 rounded-lg text-stone-300 hover:text-white hover:bg-stone-800 cursor-pointer relative"
        >
          <Highlighter className="w-3.5 h-3.5" />
          {selectedBlock?.highlightColor && (
            <span
              className="absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full border border-stone-900"
              style={{ backgroundColor: selectedBlock.highlightColor }}
            />
          )}
        </button>

        {showColorPicker && (
          <div className="absolute top-full right-0 mt-1.5 bg-stone-800 border border-stone-700 rounded-xl shadow-xl p-1.5 flex items-center gap-1.5 z-50">
            {colors.map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => {
                  onApplyStyle({ textColor: c.value });
                  setShowColorPicker(false);
                }}
                title={c.label}
                className="w-4 h-4 rounded-full border border-stone-600 hover:scale-125 transition-transform cursor-pointer"
                style={{ backgroundColor: c.value }}
              />
            ))}
          </div>
        )}

        {showHighlightPicker && (
          <div className="absolute top-full right-0 mt-1.5 bg-stone-800 border border-stone-700 rounded-xl shadow-xl p-1.5 flex items-center gap-1.5 z-50">
            {highlights.map((h) => (
              <button
                key={h.value || "none"}
                type="button"
                onClick={() => {
                  onApplyStyle({ highlightColor: h.value });
                  setShowHighlightPicker(false);
                }}
                title={h.label}
                className="w-4 h-4 rounded-full border border-stone-600 hover:scale-125 transition-transform cursor-pointer flex items-center justify-center text-[9px]"
                style={{ backgroundColor: h.value || "#292524" }}
              >
                {!h.value && <X className="w-2.5 h-2.5 text-stone-400" />}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="w-px h-4 bg-stone-700 mx-0.5" />

      <button
        type="button"
        onClick={onTransformCase}
        title={isId ? "Ubah Huruf Besar/Kecil (Case)" : "Toggle Text Case"}
        className="p-1.5 rounded-lg text-stone-300 hover:text-white hover:bg-stone-800 cursor-pointer"
      >
        <CaseSensitive className="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        onClick={onClose}
        title={isId ? "Tutup Toolbar" : "Close toolbar"}
        className="p-1 text-stone-400 hover:text-rose-400 transition-colors cursor-pointer ml-0.5"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
});
