import React, { useRef } from "react";
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Plus,
  Minus,
  Trash2,
  Copy,
  ChevronUp,
  ChevronDown,
  Maximize2,
  ShieldCheck,
  Table as TableIcon,
  Grid3X3,
  RotateCcw,
  Lock,
  Check,
  Upload,
  Image as ImageIcon,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { cn } from "@/utils/format";
import { DocBlock, TargetDepartment } from "@/types/workspace";
import { ERP_DEPARTMENT_OPTIONS } from "@/constants/rbac";
import {
  normalizeHorizontalAlign,
  normalizeVerticalAlign,
} from "@/services/docxExportService";
import {
  readAndCompressImageFile,
  extractTierFromRole,
  SignatureApprovalTier,
} from "@/features/workspace/components/workspace/studio/studioConfig";
import {
  VerticalAlignTopIcon,
  VerticalAlignCenterIcon,
  VerticalAlignBottomIcon,
} from "@/features/workspace/components/workspace/studio/StudioIcons";

export interface BlockInspectorControlsProps {
  isId: boolean;
  selectedBlock: DocBlock;
  selectedIndex: number;
  blocksCount: number;
  lastBodyMovableIdx: number;
  docType: string;
  onUpdateBlock: (id: string, updates: Partial<DocBlock>) => void;
  onDeleteBlock: (id: string) => void;
  onDuplicateBlock: (id: string) => void;
  onMoveBlock: (id: string, dir: "UP" | "DOWN") => void;
  onResetPosition: (id: string) => void;
  onSnapBlockCanvas: (id: string, target: "LEFT" | "CENTER" | "RIGHT" | "RESET") => void;
}

export const BlockInspectorControls = React.memo(function BlockInspectorControls({
  isId,
  selectedBlock,
  selectedIndex,
  blocksCount,
  lastBodyMovableIdx,
  docType,
  onUpdateBlock,
  onDeleteBlock,
  onDuplicateBlock,
  onMoveBlock,
  onResetPosition,
  onSnapBlockCanvas,
}: BlockInspectorControlsProps) {
  const isFooter = selectedBlock.type === "FOOTER" || selectedBlock.type === "FOOTER_BLOCK";
  const isSignature =
    selectedBlock.type === "SIGNATURE_COLUMN" ||
    selectedBlock.type === "SIGNATURE_STAMP" ||
    selectedBlock.type === "DUAL_SIGNATURE";
  const isMoved = !isFooter && Boolean(selectedBlock.x || selectedBlock.y);

  const curHorizontalAlign = normalizeHorizontalAlign(
    selectedBlock.alignment || selectedBlock.align,
    selectedBlock.type === "HEADER"
      ? "CENTER"
      : selectedBlock.type === "SIGNATURE_COLUMN" || selectedBlock.type === "SIGNATURE_STAMP"
      ? "RIGHT"
      : "LEFT"
  );
  const curVerticalAlign = normalizeVerticalAlign(
    selectedBlock.verticalAlignment || selectedBlock.verticalAlign,
    "TOP"
  );

  const inspectorPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const handleInspectorPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const { dataUrl, width } = await readAndCompressImageFile(file);
      const cleanName = file.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
      onUpdateBlock(selectedBlock.id, {
        width: selectedBlock.width || width,
        mediaData: {
          ...(selectedBlock.mediaData || { mediaType: "IMAGE" }),
          mediaType: "IMAGE",
          imageUrl: dataUrl,
          widthPx: typeof selectedBlock.width === "number" ? selectedBlock.width : width,
          caption:
            selectedBlock.mediaData?.caption ||
            cleanName ||
            (isId ? "Keterangan Foto" : "Photo Caption"),
        },
      });
    } catch {
      // ignore invalid image read
    }
  };

  return (
    <div className="space-y-4">
      {isFooter ? (
        <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-xl space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] font-black text-amber-900 uppercase">
            <Lock className="w-3.5 h-3.5 text-amber-700" />
            <span>{isId ? "Posisi Footer Terkunci di Bawah" : "Footer Pinned at Bottom"}</span>
          </div>
          <p className="text-[10.5px] text-amber-800/90 leading-snug">
            {isId
              ? "Blok footer selalu menempel di dasar halaman dan otomatis naik sedikit di atas nomor halaman saat aktif."
              : "Footer stays anchored at the bottom of the page and shifts cleanly above page numbers when enabled."}
          </p>
        </div>
      ) : (
        <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-stone-700 uppercase">
              {isId ? "Posisi & Urutan Kanvas" : "Canvas Order & Position"}
            </span>
            <span className="text-[10px] font-mono font-bold text-stone-500">
              #{selectedIndex + 1} / {blocksCount}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => onMoveBlock(selectedBlock.id, "UP")}
              disabled={selectedIndex <= 1}
              className="py-1.5 px-2 rounded-lg text-[10.5px] font-bold bg-white hover:bg-stone-100 border border-stone-200 text-stone-700 disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1"
            >
              <ChevronUp className="w-3 h-3" /> {isId ? "Naik" : "Up"}
            </button>
            <button
              onClick={() => onMoveBlock(selectedBlock.id, "DOWN")}
              disabled={selectedIndex >= lastBodyMovableIdx}
              className="py-1.5 px-2 rounded-lg text-[10.5px] font-bold bg-white hover:bg-stone-100 border border-stone-200 text-stone-700 disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1"
            >
              <ChevronDown className="w-3 h-3" /> {isId ? "Turun" : "Down"}
            </button>
          </div>

          <div>
            <label className="text-[9.5px] font-bold text-stone-500 uppercase block mb-1">
              {isId ? "Ratakan Kotak Blok di Kanvas" : "Align Block Box on Canvas"}
            </label>
            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={() => onSnapBlockCanvas(selectedBlock.id, "LEFT")}
                className="py-1.5 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-stone-900 hover:text-white border border-stone-200 text-stone-700 cursor-pointer flex items-center justify-center gap-1 transition-colors"
                title={isId ? "Tempel ke margin kiri halaman" : "Snap block to left margin"}
              >
                <AlignLeft className="w-3 h-3" />
                <span>{isId ? "Kiri" : "Left"}</span>
              </button>
              <button
                type="button"
                onClick={() => onSnapBlockCanvas(selectedBlock.id, "CENTER")}
                className="py-1.5 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-stone-900 hover:text-white border border-stone-200 text-stone-700 cursor-pointer flex items-center justify-center gap-1 transition-colors"
                title={isId ? "Tengahkan kotak blok di halaman" : "Center block horizontally on page"}
              >
                <AlignCenter className="w-3 h-3" />
                <span>{isId ? "Tengah" : "Center"}</span>
              </button>
              <button
                type="button"
                onClick={() => onSnapBlockCanvas(selectedBlock.id, "RIGHT")}
                className="py-1.5 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-stone-900 hover:text-white border border-stone-200 text-stone-700 cursor-pointer flex items-center justify-center gap-1 transition-colors"
                title={isId ? "Tempel ke margin kanan halaman" : "Snap block to right margin"}
              >
                <AlignRight className="w-3 h-3" />
                <span>{isId ? "Kanan" : "Right"}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <div>
              <label className="text-[9.5px] font-bold text-stone-500 uppercase block mb-0.5">
                Offset X (px)
              </label>
              <input
                type="number"
                value={selectedBlock.x || 0}
                onChange={(e) =>
                  onUpdateBlock(selectedBlock.id, {
                    x: Number.isFinite(parseInt(e.target.value, 10))
                      ? parseInt(e.target.value, 10)
                      : 0,
                  })
                }
                className="w-full px-2 py-1 text-xs font-mono font-bold bg-white border border-stone-200 rounded-lg outline-none focus:border-stone-900"
              />
            </div>
            <div>
              <label className="text-[9.5px] font-bold text-stone-500 uppercase block mb-0.5">
                Offset Y (px)
              </label>
              <input
                type="number"
                value={selectedBlock.y || 0}
                onChange={(e) =>
                  onUpdateBlock(selectedBlock.id, {
                    y: Number.isFinite(parseInt(e.target.value, 10))
                      ? parseInt(e.target.value, 10)
                      : 0,
                  })
                }
                className="w-full px-2 py-1 text-xs font-mono font-bold bg-white border border-stone-200 rounded-lg outline-none focus:border-stone-900"
              />
            </div>
          </div>

          {isMoved && (
            <button
              onClick={() => onResetPosition(selectedBlock.id)}
              className="w-full py-1.5 px-2 rounded-lg text-[10.5px] font-bold bg-stone-900 hover:bg-stone-800 text-white cursor-pointer flex items-center justify-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              {isId ? "Reset ke Posisi Normal (0, 0)" : "Reset to Natural Flow (0, 0)"}
            </button>
          )}
        </div>
      )}

      {/* Universal Content Alignment & Typography */}
      <div className="space-y-2.5">
        <div>
          <label className="text-[10px] font-bold text-stone-600 uppercase block mb-1.5">
            {isId ? "Perataan Teks & Konten (Horizontal)" : "Horizontal Text & Content Alignment"}
          </label>
          <div className="grid grid-cols-4 gap-1 bg-stone-100 p-1 rounded-xl">
            {(
              [
                { v: "LEFT", icon: AlignLeft, label: isId ? "Rata Kiri" : "Align Left" },
                { v: "CENTER", icon: AlignCenter, label: isId ? "Rata Tengah" : "Center" },
                { v: "RIGHT", icon: AlignRight, label: isId ? "Rata Kanan" : "Align Right" },
                { v: "JUSTIFY", icon: AlignJustify, label: isId ? "Rata Kiri-Kanan" : "Justify" },
              ] as const
            ).map(({ v, icon: AIcon, label }) => (
              <button
                key={v}
                type="button"
                onClick={() => {
                  if (selectedBlock.type === "TABLE" && selectedBlock.tableData) {
                    const colAlignVal: "left" | "center" | "right" =
                      v === "CENTER" ? "center" : v === "RIGHT" ? "right" : "left";
                    const updatedCols = selectedBlock.tableData.headers.map(() => colAlignVal);
                    onUpdateBlock(selectedBlock.id, {
                      alignment: v,
                      columnAlignments: updatedCols,
                      tableData: {
                        ...selectedBlock.tableData,
                        columnAlignments: updatedCols,
                      },
                    });
                  } else {
                    onUpdateBlock(selectedBlock.id, { alignment: v });
                  }
                }}
                title={label}
                className={cn(
                  "py-1.5 rounded-lg flex items-center justify-center cursor-pointer transition-all",
                  curHorizontalAlign === v
                    ? "bg-stone-900 shadow-2xs text-white font-bold"
                    : "text-stone-500 hover:text-stone-900 hover:bg-white/60"
                )}
              >
                <AIcon className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-[10px] font-bold text-stone-600 uppercase block mb-1.5">
            {isId ? "Perataan Vertikal (Dalam Blok)" : "Vertical Alignment (Inside Block)"}
          </label>
          <div className="grid grid-cols-3 gap-1 bg-stone-100 p-1 rounded-xl">
            {(
              [
                { v: "TOP", icon: VerticalAlignTopIcon, label: isId ? "Atas" : "Top" },
                { v: "MIDDLE", icon: VerticalAlignCenterIcon, label: isId ? "Tengah" : "Middle" },
                { v: "BOTTOM", icon: VerticalAlignBottomIcon, label: isId ? "Bawah" : "Bottom" },
              ] as const
            ).map(({ v, icon: VIcon, label }) => (
              <button
                key={v}
                type="button"
                onClick={() => onUpdateBlock(selectedBlock.id, { verticalAlignment: v })}
                title={label}
                className={cn(
                  "py-1.5 rounded-lg flex items-center justify-center gap-1 text-[10px] font-bold cursor-pointer transition-all",
                  curVerticalAlign === v
                    ? "bg-stone-900 shadow-2xs text-white font-bold"
                    : "text-stone-500 hover:text-stone-900 hover:bg-white/60"
                )}
              >
                <VIcon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {(selectedBlock.type === "HEADER" ||
          selectedBlock.type === "TEXT" ||
          selectedBlock.type === "CALLOUT" ||
          selectedBlock.type === "LIST_POINTS") && (
          <div>
            <label className="text-[10px] font-bold text-stone-600 uppercase block mb-1.5">
              {isId ? "Gaya & Ukuran Font" : "Style & Font Size"}
            </label>
            <div className="flex items-center gap-1 bg-stone-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => onUpdateBlock(selectedBlock.id, { isBold: !selectedBlock.isBold })}
                title={isId ? "Tebal (Bold)" : "Bold"}
                className={cn(
                  "p-1.5 rounded-lg flex-1 flex items-center justify-center transition-all cursor-pointer",
                  selectedBlock.isBold ? "bg-stone-900 shadow-2xs text-white font-black" : "text-stone-500 hover:text-stone-900"
                )}
              >
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onUpdateBlock(selectedBlock.id, { isItalic: !selectedBlock.isItalic })}
                title={isId ? "Miring (Italic)" : "Italic"}
                className={cn(
                  "p-1.5 rounded-lg flex-1 flex items-center justify-center transition-all cursor-pointer",
                  selectedBlock.isItalic ? "bg-stone-900 shadow-2xs text-white" : "text-stone-500 hover:text-stone-900"
                )}
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onUpdateBlock(selectedBlock.id, { isUnderline: !selectedBlock.isUnderline })}
                title={isId ? "Garis Bawah (Underline)" : "Underline"}
                className={cn(
                  "p-1.5 rounded-lg flex-1 flex items-center justify-center transition-all cursor-pointer",
                  selectedBlock.isUnderline ? "bg-stone-900 shadow-2xs text-white" : "text-stone-500 hover:text-stone-900"
                )}
              >
                <Underline className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onUpdateBlock(selectedBlock.id, { isStrikethrough: !selectedBlock.isStrikethrough })}
                title={isId ? "Coret (Strikethrough)" : "Strikethrough"}
                className={cn(
                  "p-1.5 rounded-lg flex-1 flex items-center justify-center transition-all cursor-pointer",
                  selectedBlock.isStrikethrough ? "bg-stone-900 shadow-2xs text-white" : "text-stone-500 hover:text-stone-900"
                )}
              >
                <Strikethrough className="w-3.5 h-3.5" />
              </button>

              <div className="w-px h-4 bg-stone-300 mx-0.5" />

              <button
                type="button"
                onClick={() =>
                  onUpdateBlock(selectedBlock.id, {
                    fontSize: Math.max(9, (selectedBlock.fontSize || 12) - 1),
                  })
                }
                title={isId ? "Perkecil font (-1px)" : "Decrease font size"}
                className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200 cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="font-mono text-[10.5px] font-bold text-stone-700 px-1 min-w-[28px] text-center">
                {selectedBlock.fontSize || 12}px
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdateBlock(selectedBlock.id, {
                    fontSize: Math.min(48, (selectedBlock.fontSize || 12) + 1),
                  })
                }
                title={isId ? "Perbesar font (+1px)" : "Increase font size"}
                className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-200 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Callout style */}
      {selectedBlock.type === "CALLOUT" && (
        <div>
          <label className="text-[10px] font-bold text-stone-600 uppercase block mb-1.5">
            {isId ? "Gaya Catatan" : "Callout Style"}
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { v: "WARNING", label: isId ? "Penting" : "Warning", cls: "bg-amber-100 text-amber-800 border-amber-300" },
                { v: "INFO", label: "Info", cls: "bg-stone-100 text-stone-800 border-stone-300" },
                { v: "SUCCESS", label: isId ? "Sukses" : "Success", cls: "bg-emerald-100 text-emerald-800 border-emerald-300" },
              ] as const
            ).map(({ v, label, cls }) => (
              <button
                key={v}
                onClick={() => onUpdateBlock(selectedBlock.id, { style: v })}
                className={cn(
                  "py-1.5 rounded-lg text-[10.5px] font-bold border cursor-pointer transition-all",
                  cls,
                  selectedBlock.style === v ? "ring-2 ring-stone-900/20" : "opacity-60 hover:opacity-100"
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Photo / Image Inspector Controls */}
      {selectedBlock.type === "IMAGE" && (
        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-3">
          <input
            ref={inspectorPhotoInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleInspectorPhotoChange}
          />
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black text-stone-900 uppercase flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5 text-stone-700" />
              <span>{isId ? "Pengaturan Foto & Caption" : "Photo & Caption Settings"}</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => inspectorPhotoInputRef.current?.click()}
              className="flex-1 py-2 px-3 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>
                {selectedBlock.mediaData?.imageUrl
                  ? isId
                    ? "Ganti Foto"
                    : "Replace Photo"
                  : isId
                  ? "Unggah Foto"
                  : "Upload Photo"}
              </span>
            </button>
            {selectedBlock.mediaData?.imageUrl && (
              <button
                type="button"
                onClick={() =>
                  onUpdateBlock(selectedBlock.id, {
                    mediaData: {
                      ...(selectedBlock.mediaData || { mediaType: "IMAGE" }),
                      imageUrl: "",
                    },
                  })
                }
                className="py-2 px-2.5 rounded-lg bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 text-[11px] font-bold cursor-pointer"
                title={isId ? "Hapus gambar dari bingkai" : "Clear image"}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div>
            <label className="text-[9.5px] font-bold text-stone-700 uppercase block mb-1">
              {isId ? "Ukuran Cepat Lebar Foto" : "Quick Photo Width Presets"}
            </label>
            <div className="grid grid-cols-4 gap-1">
              {[
                { label: "25%", w: 200 },
                { label: "50%", w: 360 },
                { label: "75%", w: 520 },
                { label: "100%", w: 680 },
              ].map((p) => {
                const curW =
                  selectedBlock.mediaData?.widthPx ||
                  (typeof selectedBlock.width === "number" ? selectedBlock.width : 440);
                return (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() =>
                      onUpdateBlock(selectedBlock.id, {
                        width: p.w,
                        mediaData: {
                          ...(selectedBlock.mediaData || { mediaType: "IMAGE" }),
                          widthPx: p.w,
                        },
                      })
                    }
                    className={cn(
                      "py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors",
                      curW === p.w
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
                    )}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="text-[9.5px] font-bold text-stone-700 uppercase block mb-1">
              {isId ? "Perataan Posisi Foto" : "Photo Alignment"}
            </label>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { v: "LEFT", icon: AlignLeft, label: isId ? "Kiri" : "Left" },
                  { v: "CENTER", icon: AlignCenter, label: isId ? "Tengah" : "Center" },
                  { v: "RIGHT", icon: AlignRight, label: isId ? "Kanan" : "Right" },
                ] as const
              ).map(({ v, icon: AIcon, label }) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onUpdateBlock(selectedBlock.id, { alignment: v })}
                  className={cn(
                    "py-1.5 px-2 rounded-lg text-[10px] font-bold border flex items-center justify-center gap-1 cursor-pointer transition-colors",
                    curHorizontalAlign === v
                      ? "bg-stone-900 text-white border-stone-900"
                      : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
                  )}
                >
                  <AIcon className="w-3 h-3" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-[9.5px] font-bold text-stone-700 uppercase block mb-1">
              {isId ? "Caption / Keterangan Foto" : "Photo Caption"}
            </label>
            <input
              type="text"
              value={selectedBlock.mediaData?.caption ?? selectedBlock.content ?? ""}
              onChange={(e) =>
                onUpdateBlock(selectedBlock.id, {
                  content: e.target.value,
                  mediaData: {
                    ...(selectedBlock.mediaData || { mediaType: "IMAGE" }),
                    caption: e.target.value,
                  },
                })
              }
              placeholder={
                isId
                  ? "Tulis keterangan foto (kosongkan jika tanpa caption)…"
                  : "Enter photo caption (leave blank to hide)…"
              }
              className="w-full px-2.5 py-1.5 text-[11px] bg-white border border-stone-200 rounded-lg outline-none focus:border-stone-500 font-medium text-stone-800"
            />
          </div>
        </div>
      )}

      {/* GridCraft Table Inspector Controls */}
      {selectedBlock.type === "TABLE" && selectedBlock.tableData && (
        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black text-stone-900 uppercase flex items-center gap-1.5">
              <TableIcon className="w-3.5 h-3.5 text-stone-700" />
              <span>{isId ? "Pengaturan Tabel GridCraft" : "GridCraft Table Settings"}</span>
            </span>
            <span className="font-mono tabular-nums text-[10px] font-bold text-stone-600 bg-white px-2 py-0.5 rounded border border-stone-200">
              {selectedBlock.tableData.rows.length}R × {selectedBlock.tableData.headers.length}C
            </span>
          </div>

          <div className="flex items-center justify-between bg-white px-2.5 py-2 rounded-lg border border-stone-200">
            <div>
              <div className="text-[10.5px] font-bold text-stone-800">
                {isId ? "Baris Selang-Seling (Zebra)" : "Zebra Alternating Rows"}
              </div>
              <div className="text-[9.5px] text-stone-500">
                {isId ? "Warna latar baris genap otomatis" : "Subtle shading on alternating rows"}
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdateBlock(selectedBlock.id, {
                  tableData: {
                    ...selectedBlock.tableData!,
                    zebraStriping: !selectedBlock.tableData!.zebraStriping,
                  },
                })
              }
              className={cn(
                "px-2.5 py-1 rounded-md text-[10px] font-bold border transition-colors cursor-pointer",
                selectedBlock.tableData.zebraStriping
                  ? "bg-stone-900 text-white border-stone-900"
                  : "bg-stone-100 text-stone-600 border-stone-200 hover:bg-stone-200"
              )}
            >
              {selectedBlock.tableData.zebraStriping ? "ON" : "OFF"}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() =>
                onUpdateBlock(selectedBlock.id, {
                  tableData: {
                    ...selectedBlock.tableData!,
                    colWidths: undefined,
                  },
                })
              }
              className="py-1.5 px-2 rounded-lg bg-white hover:bg-stone-100 text-stone-700 border border-stone-200 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
              title={isId ? "Samakan lebar seluruh kolom" : "Distribute column widths equally"}
            >
              <Grid3X3 className="w-3 h-3 text-stone-500" />
              <span>{isId ? "Samakan Kolom" : "Equalize Cols"}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateBlock(selectedBlock.id, {
                  tableData: {
                    ...selectedBlock.tableData!,
                    rowHeights: undefined,
                  },
                })
              }
              className="py-1.5 px-2 rounded-lg bg-white hover:bg-stone-100 text-stone-700 border border-stone-200 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
              title={isId ? "Reset tinggi seluruh baris ke otomatis" : "Reset all row heights to auto"}
            >
              <RotateCcw className="w-3 h-3 text-stone-500" />
              <span>{isId ? "Reset Tinggi" : "Auto Row Height"}</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              onClick={() => {
                const td = selectedBlock.tableData!;
                const colCount = td.headers.length;
                onUpdateBlock(selectedBlock.id, {
                  tableData: {
                    ...td,
                    rows: [...td.rows, Array.from({ length: colCount }, () => "")],
                  },
                });
              }}
              className="py-1.5 px-2 rounded-lg bg-white hover:bg-stone-100 text-stone-700 border border-stone-200 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
            >
              <Plus className="w-3 h-3" />
              <span>{isId ? "Baris" : "Row"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const td = selectedBlock.tableData!;
                const nextColNum = td.headers.length + 1;
                onUpdateBlock(selectedBlock.id, {
                  tableData: {
                    ...td,
                    headers: [
                      ...td.headers,
                      isId ? `Kolom ${nextColNum}` : `Column ${nextColNum}`,
                    ],
                    rows: td.rows.map((r) => [...r, ""]),
                  },
                });
              }}
              className="py-1.5 px-2 rounded-lg bg-white hover:bg-stone-100 text-stone-700 border border-stone-200 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
            >
              <Plus className="w-3 h-3" />
              <span>{isId ? "Kolom" : "Col"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const td = selectedBlock.tableData!;
                const colCount = td.headers.length;
                const lastRowIdx = td.rows.length;
                const summaryRow = Array.from({ length: colCount }, (_, ci) => {
                  if (ci === 0) return "TOTAL";
                  if (lastRowIdx === 0) return "0";
                  const colLetter = String.fromCharCode(65 + (ci % 26));
                  return `=SUM(${colLetter}1:${colLetter}${lastRowIdx})`;
                });
                const nextMeta = { ...(td.cellMeta || {}) };
                for (let ci = 0; ci < colCount; ci++) {
                  nextMeta[`${lastRowIdx}:${ci}`] = {
                    ...(nextMeta[`${lastRowIdx}:${ci}`] || {}),
                    bold: true,
                    backgroundColor: "#F5F5F4",
                    textAlign: ci === 0 ? "left" : "right",
                  };
                }
                onUpdateBlock(selectedBlock.id, {
                  tableData: {
                    ...td,
                    rows: [...td.rows, summaryRow],
                    cellMeta: nextMeta,
                  },
                });
              }}
              className="py-1.5 px-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
              title={isId ? "Tambah baris TOTAL (=SUM) otomatis" : "Append automatic TOTAL (=SUM) row"}
            >
              <span className="font-mono font-black">Σ</span>
              <span>Total</span>
            </button>
          </div>
        </div>
      )}

      {/* Footer Template Variant Selector & Editable Text Fields */}
      {(selectedBlock.type === "FOOTER" || selectedBlock.type === "FOOTER_BLOCK") && (
        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-3">
          <div>
            <label className="text-[10px] font-bold text-stone-700 uppercase block mb-1.5">
              {isId ? "Model Template Footer ERP" : "ERP Footer Template Variant"}
            </label>
            <div className="grid grid-cols-1 gap-1.5">
              {(
                [
                  { v: "ERP_STANDARD", label: isId ? "Standar Verifikasi Digital ERP" : "Standard ERP Digital Verification" },
                  { v: "BANK_PAYMENT", label: isId ? "Instruksi Pembayaran & Rekening Bank" : "Bank Account & Payment Instructions" },
                  { v: "ISO_COMPLIANCE", label: isId ? "Kendali Mutu ISO 9001:2015" : "ISO 9001:2015 Quality Control" },
                  { v: "CONFIDENTIAL", label: isId ? "Klausul Kerahasiaan Internal" : "Strict Confidentiality Notice" },
                ] as const
              ).map(({ v, label }) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onUpdateBlock(selectedBlock.id, { footerVariant: v })}
                  className={cn(
                    "p-2 rounded-lg text-left text-[11px] font-bold border transition-all flex items-center justify-between cursor-pointer",
                    (selectedBlock.footerVariant || "ERP_STANDARD") === v
                      ? "bg-stone-900 text-white border-stone-900"
                      : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
                  )}
                >
                  <span>{label}</span>
                  {(selectedBlock.footerVariant || "ERP_STANDARD") === v && (
                    <Check className="w-3.5 h-3.5 text-white" />
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-1 border-t border-stone-200">
            <div>
              <label className="text-[9.5px] font-bold text-stone-600 uppercase block mb-0.5">
                {isId ? "Teks Verifikasi Kiri" : "Left Verification Statement"}
              </label>
              <input
                type="text"
                value={
                  selectedBlock.footerLeftText ??
                  selectedBlock.title ??
                  "This document is computationally issued and validated. Valid without physical signature."
                }
                onChange={(e) =>
                  onUpdateBlock(selectedBlock.id, {
                    footerLeftText: e.target.value,
                    title: e.target.value,
                  })
                }
                className="w-full px-2 py-1.5 text-[11px] bg-white border border-stone-200 rounded-lg outline-none focus:border-stone-900"
              />
            </div>
            <div>
              <label className="text-[9.5px] font-bold text-stone-600 uppercase block mb-0.5">
                {isId ? "Judul Kanan Atas" : "Right Top Document Label"}
              </label>
              <input
                type="text"
                value={
                  selectedBlock.footerRightText ??
                  selectedBlock.content ??
                  (docType ? docType.replace(/_/g, " ") : "OFFICIAL ERP DOCUMENT")
                }
                onChange={(e) =>
                  onUpdateBlock(selectedBlock.id, {
                    footerRightText: e.target.value,
                    content: e.target.value,
                  })
                }
                className="w-full px-2 py-1.5 text-[11px] font-bold uppercase bg-white border border-stone-200 rounded-lg outline-none focus:border-stone-900"
              />
            </div>
            <div>
              <label className="text-[9.5px] font-bold text-stone-600 uppercase block mb-0.5">
                {isId ? "Subjudul Kanan Bawah" : "Right Bottom Subtitle"}
              </label>
              <input
                type="text"
                value={selectedBlock.subtitle ?? "OFFICIAL WORKSPACE DOCUMENT"}
                onChange={(e) =>
                  onUpdateBlock(selectedBlock.id, {
                    subtitle: e.target.value,
                  })
                }
                className="w-full px-2 py-1.5 text-[11px] uppercase bg-white border border-stone-200 rounded-lg outline-none focus:border-stone-900"
              />
            </div>
          </div>
        </div>
      )}

      {/* Signature routing config */}
      {isSignature && (
        <div className="p-3 rounded-xl bg-stone-100 border border-stone-200 space-y-3">
          <div className="font-bold text-stone-900 flex items-center justify-between gap-1.5">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-stone-900" />
              <span>Signature Routing Target</span>
            </span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-stone-900 text-white">
              AUTO-ROUTE
            </span>
          </div>
          <div>
            <label className="text-[10px] font-bold text-stone-700 block mb-1">
              Target Department *
            </label>
            <select
              value={selectedBlock.targetDepartment || "HR"}
              onChange={(e) =>
                onUpdateBlock(selectedBlock.id, {
                  targetDepartment: e.target.value as TargetDepartment,
                })
              }
              className="w-full text-xs p-2 bg-white border border-stone-300 rounded-lg font-bold text-stone-900 outline-none cursor-pointer"
            >
              {ERP_DEPARTMENT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-bold text-stone-700 block mb-1">
              Required Approval Role *
            </label>
            <div className="grid grid-cols-3 gap-1">
              {(["SUPERVISOR", "MANAGER", "FC"] as SignatureApprovalTier[]).map((tier) => {
                const activeTier = extractTierFromRole(
                  selectedBlock.targetRole,
                  selectedBlock.targetDepartment
                );
                return (
                  <button
                    key={tier}
                    type="button"
                    onClick={() =>
                      onUpdateBlock(selectedBlock.id, {
                        targetRole: tier,
                        ...(tier === "FC" ? { targetDepartment: "FC" as TargetDepartment } : {}),
                      })
                    }
                    className={cn(
                      "py-1.5 px-2 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors",
                      activeTier === tier
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50"
                    )}
                  >
                    {tier === "FC" ? "FC" : tier === "SUPERVISOR" ? "Supervisor" : "Manager"}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <label className="text-[10px] font-bold text-stone-700 block mb-1">
              Signatory Title
            </label>
            <input
              type="text"
              value={selectedBlock.signatoryTitle || ""}
              onChange={(e) => onUpdateBlock(selectedBlock.id, { signatoryTitle: e.target.value })}
              className="w-full text-xs p-2 bg-white border border-stone-200 rounded-lg font-medium outline-none focus:border-stone-900"
            />
          </div>
        </div>
      )}

      {/* Container size */}
      <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold text-stone-700 uppercase flex items-center gap-1">
            <Maximize2 className="w-3.5 h-3.5 text-stone-700" />
            <span>Container Size</span>
          </span>
          <span className="text-[10px] text-stone-600 font-mono font-bold">
            {selectedBlock.width ? `${selectedBlock.width}px` : "100%"} ×{" "}
            {selectedBlock.height ? `${selectedBlock.height}px` : "Auto"}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <button
            onClick={() => onUpdateBlock(selectedBlock.id, { width: undefined, height: undefined, x: 0 })}
            className="py-1 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-stone-900 hover:text-white border border-stone-200 text-stone-700 cursor-pointer transition-colors"
          >
            100%
          </button>
          <button
            onClick={() => onUpdateBlock(selectedBlock.id, { width: 540 })}
            className="py-1 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-stone-900 hover:text-white border border-stone-200 text-stone-700 cursor-pointer transition-colors"
          >
            75%
          </button>
          <button
            onClick={() => onUpdateBlock(selectedBlock.id, { width: 360 })}
            className="py-1 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-stone-900 hover:text-white border border-stone-200 text-stone-700 cursor-pointer transition-colors"
          >
            50%
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 pt-0.5">
          <div>
            <label className="text-[9.5px] font-bold text-stone-500 uppercase block mb-0.5">
              Width (px)
            </label>
            <input
              type="number"
              min={180}
              max={1100}
              placeholder="Auto (100%)"
              value={typeof selectedBlock.width === "number" ? selectedBlock.width : ""}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10);
                onUpdateBlock(selectedBlock.id, {
                  width: Number.isFinite(val) && val > 0 ? val : undefined,
                });
              }}
              className="w-full px-2 py-1 text-xs font-mono font-bold bg-white border border-stone-200 rounded-lg outline-none focus:border-stone-900"
            />
          </div>
          <div>
            <label className="text-[9.5px] font-bold text-stone-500 uppercase block mb-0.5">
              Min Height (px)
            </label>
            <input
              type="number"
              min={36}
              max={1400}
              placeholder="Auto"
              value={typeof selectedBlock.height === "number" ? selectedBlock.height : ""}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10);
                onUpdateBlock(selectedBlock.id, {
                  height: Number.isFinite(val) && val > 0 ? val : undefined,
                });
              }}
              className="w-full px-2 py-1 text-xs font-mono font-bold bg-white border border-stone-200 rounded-lg outline-none focus:border-stone-900"
            />
          </div>
        </div>
      </div>

      {/* Duplicate / delete */}
      <div className="pt-2 border-t border-stone-100 flex items-center gap-2">
        <Button
          size="xs"
          variant="outline"
          onClick={() => onDuplicateBlock(selectedBlock.id)}
          className="flex-1 rounded-xl text-xs font-bold gap-1"
        >
          <Copy className="w-3.5 h-3.5" />
          <span>Duplicate</span>
        </Button>
        <Button
          size="xs"
          variant="outline"
          onClick={() => onDeleteBlock(selectedBlock.id)}
          className="flex-1 rounded-xl text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 border-rose-200 gap-1"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Delete</span>
        </Button>
      </div>
    </div>
  );
});
