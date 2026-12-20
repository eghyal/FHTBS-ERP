import React from "react";
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  ChevronDown,
  Building2,
  MapPin,
  PenTool,
  ShieldCheck,
  Sparkles,
  Layers,
  AlertTriangle,
  Table as TableIcon,
  ListOrdered,
  Type,
  Lock,
  Upload,
  Calculator,
  CheckSquare,
  SeparatorHorizontal,
  FileCheck2,
  Image as ImageIcon,
  Columns3,
  Sigma,
  Square,
  Paintbrush,
} from "lucide-react";
import { cn } from "@/utils/format";
import { DocBlock } from "@/types/workspace";
import { VISUAL_STYLES_GALLERY } from "@/services/documentThemes";
import { LIBRARY_ITEMS } from "@/features/workspace/components/workspace/studio/studioConfig";

export type OpenToolbarMenu =
  | "text"
  | "address"
  | "signature"
  | "footer"
  | "export"
  | "crossref"
  | null;

interface RibbonHomeTabProps {
  isEditable: boolean;
  selectedBlock: DocBlock | null;
  showStyleInspector: boolean;
  onUpdateBlock: (id: string, updates: Partial<DocBlock>) => void;
  onApplyStylePreset: (preset: NonNullable<DocBlock["stylePreset"]>) => void;
  onToggleStyleInspector: () => void;
}

export const RibbonHomeTab = React.memo(function RibbonHomeTab({
  isEditable,
  selectedBlock,
  showStyleInspector,
  onUpdateBlock,
  onApplyStylePreset,
  onToggleStyleInspector,
}: RibbonHomeTabProps) {
  return (
    <div className="flex items-center justify-between gap-2 w-full flex-wrap">
      <div className="flex items-center gap-1.5 flex-wrap">
        <div className="flex items-center gap-1 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
          <select
            disabled={!isEditable || !selectedBlock}
            value={selectedBlock?.fontFamily || "Inter, sans-serif"}
            onChange={(e) =>
              selectedBlock && onUpdateBlock(selectedBlock.id, { fontFamily: e.target.value })
            }
            className="px-1.5 py-1 text-[11px] font-semibold bg-transparent text-stone-800 outline-none cursor-pointer disabled:opacity-45"
            title="Font Family"
          >
            <option value="Inter, sans-serif">Inter</option>
            <option value="Georgia, serif">Georgia Serif</option>
            <option value="Times New Roman, serif">Times Classic</option>
            <option value="JetBrains Mono, monospace">JetBrains Mono</option>
            <option value="Arial, sans-serif">Arial</option>
          </select>
          <div className="w-px h-4 bg-stone-200" />
          <select
            disabled={!isEditable || !selectedBlock}
            value={selectedBlock?.fontSize || 12}
            onChange={(e) =>
              selectedBlock && onUpdateBlock(selectedBlock.id, { fontSize: Number(e.target.value) })
            }
            className="px-1 py-1 text-[11px] font-mono font-bold bg-transparent text-stone-800 outline-none cursor-pointer disabled:opacity-45"
            title="Font Size"
          >
            {[9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28].map((sz) => (
              <option key={sz} value={sz}>
                {sz}pt
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
          {(
            [
              { key: "isBold", icon: Bold, label: "Bold" },
              { key: "isItalic", icon: Italic, label: "Italic" },
              { key: "isUnderline", icon: Underline, label: "Underline" },
              { key: "isStrikethrough", icon: Strikethrough, label: "Strikethrough" },
            ] as const
          ).map(({ key, icon: Icon, label }) => {
            const active = Boolean(selectedBlock?.[key]);
            return (
              <button
                key={key}
                type="button"
                disabled={!isEditable || !selectedBlock}
                onClick={() =>
                  selectedBlock && onUpdateBlock(selectedBlock.id, { [key]: !selectedBlock[key] })
                }
                className={cn(
                  "p-1.5 rounded-md transition-colors cursor-pointer disabled:opacity-35",
                  active ? "bg-stone-900 text-white" : "text-stone-700 hover:bg-white"
                )}
                title={label}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
          {(
            [
              { v: "LEFT", icon: AlignLeft, label: "Align Left" },
              { v: "CENTER", icon: AlignCenter, label: "Center" },
              { v: "RIGHT", icon: AlignRight, label: "Align Right" },
              { v: "JUSTIFY", icon: AlignJustify, label: "Justify" },
            ] as const
          ).map(({ v, icon: Icon, label }) => (
            <button
              key={v}
              type="button"
              disabled={!isEditable || !selectedBlock}
              onClick={() => selectedBlock && onUpdateBlock(selectedBlock.id, { alignment: v })}
              className={cn(
                "p-1.5 rounded-md transition-colors cursor-pointer disabled:opacity-35",
                selectedBlock?.alignment === v
                  ? "bg-stone-900 text-white"
                  : "text-stone-700 hover:bg-white"
              )}
              title={label}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
          <div className="w-px h-4 bg-stone-200 mx-0.5" />
          <select
            disabled={!isEditable || !selectedBlock}
            value={selectedBlock?.lineHeight || 1.5}
            onChange={(e) =>
              selectedBlock && onUpdateBlock(selectedBlock.id, { lineHeight: Number(e.target.value) })
            }
            className="px-1.5 py-1 text-[10.5px] font-mono font-bold bg-transparent text-stone-700 outline-none cursor-pointer disabled:opacity-40"
            title="Line Spacing"
          >
            <option value={1.15}>1.15×</option>
            <option value={1.35}>1.35×</option>
            <option value={1.5}>1.5×</option>
            <option value={1.75}>1.75×</option>
            <option value={2.0}>2.0×</option>
          </select>
        </div>

        <div className="flex items-center gap-1 bg-stone-50 p-0.5 rounded-lg border border-stone-200 overflow-x-auto max-w-full">
          {VISUAL_STYLES_GALLERY.map((preset) => {
            const isActive = (selectedBlock?.stylePreset || "NORMAL") === preset.preset;
            return (
              <button
                key={preset.preset}
                type="button"
                disabled={!isEditable || !selectedBlock}
                onClick={() => onApplyStylePreset(preset.preset)}
                className={cn(
                  "px-2 py-1 rounded-md text-[10.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-40",
                  isActive ? "bg-stone-900 text-white" : "text-stone-700 hover:bg-white"
                )}
                title={preset.label}
              >
                {preset.shortLabel}
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        onClick={onToggleStyleInspector}
        className={cn(
          "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ml-auto",
          showStyleInspector
            ? "bg-stone-900 text-white border-stone-900"
            : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
        )}
      >
        <Paintbrush className="w-3.5 h-3.5" />
        <span>Style Inspector</span>
      </button>
    </div>
  );
});

interface RibbonInsertTabProps {
  isEditable: boolean;
  isApproved: boolean;
  blocksLength: number;
  openMenu: OpenToolbarMenu;
  ribbonPhotoInputRef: React.RefObject<HTMLInputElement | null>;
  docxInputRef: React.RefObject<HTMLInputElement | null>;
  onSetOpenMenu: React.Dispatch<React.SetStateAction<OpenToolbarMenu>>;
  onQuickInsertByKey: (itemKey: string) => void;
  onSetQuickInsertIndex: (idx: number) => void;
  onSwitchToEdit: () => void;
}

export const RibbonInsertTab = React.memo(function RibbonInsertTab({
  isEditable,
  isApproved,
  blocksLength,
  openMenu,
  ribbonPhotoInputRef,
  docxInputRef,
  onSetOpenMenu,
  onQuickInsertByKey,
  onSetQuickInsertIndex,
  onSwitchToEdit,
}: RibbonInsertTabProps) {
  if (!isEditable) {
    return (
      <div className="flex items-center justify-between w-full py-0.5 text-xs text-stone-600">
        <span className="flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-stone-400" />
          <span>
            {isApproved
              ? "Document is permanently approved and locked. Clone a revision to insert or edit blocks."
              : "Preview mode is active. Switch back to Edit mode to insert blocks."}
          </span>
        </span>
        {!isApproved && (
          <button
            type="button"
            onClick={onSwitchToEdit}
            className="px-2.5 py-1 rounded-md bg-stone-900 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0"
          >
            Switch to Edit
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center gap-1.5 flex-wrap">
        <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
          <button
            type="button"
            onClick={() => onQuickInsertByKey("HEADER")}
            className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-700 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Insert Document Heading"
          >
            <Type className="w-3.5 h-3.5" />
            <span>Heading</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickInsertByKey("TEXT")}
            className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-700 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Insert Narrative Paragraph"
          >
            <AlignLeft className="w-3.5 h-3.5" />
            <span>Paragraph</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickInsertByKey("TEXT_BOX")}
            className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-700 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Insert Framed Text Box Callout"
          >
            <Square className="w-3.5 h-3.5" />
            <span>Text Box</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickInsertByKey("EQUATION")}
            className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-700 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Insert LaTeX Math Equation"
          >
            <Sigma className="w-3.5 h-3.5" />
            <span>Equation</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickInsertByKey("METADATA_GRID")}
            className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-700 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Insert Reference Grid"
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Meta Grid</span>
          </button>

          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => onSetOpenMenu((m) => (m === "text" ? null : "text"))}
              className={cn(
                "px-2 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                openMenu === "text" ? "bg-stone-900 text-white" : "text-stone-700 hover:bg-white"
              )}
            >
              <ListOrdered className="w-3.5 h-3.5" />
              <span>Lists</span>
              <ChevronDown className="w-3 h-3" />
            </button>
            {openMenu === "text" && (
              <div className="absolute left-0 top-full mt-1.5 w-64 bg-white border border-stone-200 rounded-xl shadow-xl p-1.5 z-50 space-y-0.5">
                {[
                  { key: "LIST_POINTS", icon: ListOrdered, label: "Numbered Policy Points" },
                  { key: "CHECKLIST_BLOCK", icon: CheckSquare, label: "QC / Handover Checklist" },
                  { key: "TERMS_BLOCK", icon: FileCheck2, label: "Commercial Terms & Clauses" },
                  { key: "CALLOUT", icon: AlertTriangle, label: "Important Callout Box" },
                  { key: "DIVIDER", icon: SeparatorHorizontal, label: "Section Divider Line" },
                ].map((it) => {
                  const IIcon = it.icon;
                  return (
                    <button
                      key={it.key}
                      type="button"
                      onClick={() => onQuickInsertByKey(it.key)}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-stone-100 flex items-center gap-2 text-xs font-semibold text-stone-800 cursor-pointer"
                    >
                      <IIcon className="w-4 h-4 text-stone-600 shrink-0" />
                      <span>{it.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
          <button
            type="button"
            onClick={() => onQuickInsertByKey("TABLE")}
            className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-700 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Insert Specification Table"
          >
            <TableIcon className="w-3.5 h-3.5" />
            <span>Table</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickInsertByKey("BUDGET_TABLE")}
            className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-700 hover:bg-stone-900 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Insert Auto-Sum Budget Table"
          >
            <Calculator className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Budget</span>
          </button>
        </div>

        <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
          <button
            type="button"
            onClick={() => ribbonPhotoInputRef.current?.click()}
            className="px-2 py-1 rounded-md text-[11px] font-bold bg-stone-900 hover:bg-stone-800 text-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Upload Photo from Device"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Photo</span>
          </button>
          {!isApproved && (
            <button
              type="button"
              onClick={() => docxInputRef.current?.click()}
              className="px-2 py-1 rounded-md text-[11px] font-bold text-stone-700 hover:bg-white flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              title="Import .DOCX File"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden md:inline">.DOCX</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => onSetOpenMenu((m) => (m === "address" ? null : "address"))}
              className={cn(
                "px-2 py-1 rounded-lg text-[11px] font-bold border flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                openMenu === "address"
                  ? "bg-stone-900 text-white border-stone-900"
                  : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
              )}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Address</span>
              <ChevronDown className="w-3 h-3" />
            </button>
            {openMenu === "address" && (
              <div className="absolute left-0 top-full mt-1.5 w-64 bg-white border border-stone-200 rounded-xl shadow-xl p-1.5 z-50 space-y-0.5">
                {[
                  { key: "RECIPIENT_ADDRESS", icon: Building2, label: "Recipient / Partner Address (To)" },
                  { key: "SENDER_ADDRESS", icon: MapPin, label: "Sender Identity (From)" },
                  { key: "PROJECT_SITE_ADDRESS", icon: MapPin, label: "Project Delivery Site" },
                ].map((it) => {
                  const IIcon = it.icon;
                  return (
                    <button
                      key={it.key}
                      type="button"
                      onClick={() => onQuickInsertByKey(it.key)}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-stone-100 flex items-center gap-2 text-xs font-semibold text-stone-800 cursor-pointer"
                    >
                      <IIcon className="w-4 h-4 text-stone-600 shrink-0" />
                      <span>{it.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => onSetOpenMenu((m) => (m === "signature" ? null : "signature"))}
              className={cn(
                "px-2 py-1 rounded-lg text-[11px] font-bold border flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                openMenu === "signature"
                  ? "bg-stone-900 text-white border-stone-900"
                  : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
              )}
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>Sign-off</span>
              <ChevronDown className="w-3 h-3" />
            </button>
            {openMenu === "signature" && (
              <div className="absolute left-0 top-full mt-1.5 w-72 bg-white border border-stone-200 rounded-xl shadow-xl p-1.5 z-50 space-y-0.5 max-h-80 overflow-y-auto custom-scrollbar">
                <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-stone-400">
                  Signature Block Format
                </div>
                {LIBRARY_ITEMS.filter((i) => i.category === "SIGNATURE_COLUMN").map((it) => {
                  const IIcon = it.icon;
                  return (
                    <button
                      key={it.key}
                      type="button"
                      onClick={() => onQuickInsertByKey(it.key)}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-stone-100 flex items-center gap-2 text-xs font-semibold text-stone-800 cursor-pointer"
                    >
                      <IIcon className="w-4 h-4 text-stone-700 shrink-0" />
                      <span className="truncate">{it.labelEn}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => onSetOpenMenu((m) => (m === "footer" ? null : "footer"))}
              className={cn(
                "px-2 py-1 rounded-lg text-[11px] font-bold border flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                openMenu === "footer"
                  ? "bg-stone-900 text-white border-stone-900"
                  : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
              )}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Footer</span>
              <ChevronDown className="w-3 h-3" />
            </button>
            {openMenu === "footer" && (
              <div className="absolute right-0 sm:left-0 top-full mt-1.5 w-68 bg-white border border-stone-200 rounded-xl shadow-xl p-1.5 z-50 space-y-0.5">
                {LIBRARY_ITEMS.filter((i) => i.category === "FOOTER_TEMPLATE").map((it) => {
                  const IIcon = it.icon;
                  return (
                    <button
                      key={it.key}
                      type="button"
                      onClick={() => onQuickInsertByKey(it.key)}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-stone-100 flex items-center gap-2 text-xs font-semibold text-stone-800 cursor-pointer"
                    >
                      <IIcon className="w-4 h-4 text-stone-700 shrink-0" />
                      <span className="truncate">{it.labelEn}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 ml-auto">
        <button
          type="button"
          onClick={() => onQuickInsertByKey("PAGE_BREAK")}
          className="px-2 py-1 rounded-lg text-[11px] font-bold bg-white border border-stone-200 text-stone-700 hover:bg-stone-100 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Insert Explicit Page Break"
        >
          <SeparatorHorizontal className="w-3.5 h-3.5 text-stone-600" />
          <span>Page Break</span>
        </button>
        <button
          type="button"
          onClick={() => onQuickInsertByKey("COLUMN_BREAK")}
          className="px-2 py-1 rounded-lg text-[11px] font-bold bg-white border border-stone-200 text-stone-700 hover:bg-stone-100 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Insert Column Break (for multi-column pages)"
        >
          <Columns3 className="w-3.5 h-3.5 text-stone-600" />
          <span className="hidden lg:inline">Col Break</span>
        </button>
        <button
          type="button"
          onClick={() => onSetQuickInsertIndex(blocksLength)}
          className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-stone-900 text-white hover:bg-stone-800 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          title="Open Full Block Catalog"
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
          <span>All</span>
        </button>
      </div>
    </>
  );
});
