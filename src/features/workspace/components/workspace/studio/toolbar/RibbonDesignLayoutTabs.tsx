import React from "react";
import { SlidersHorizontal, Columns3, Square } from "lucide-react";
import { cn } from "@/utils/format";
import { DocPageSetup, DocThemeId, LayoutPreset } from "@/types/workspace";
import { ERP_DEPARTMENT_OPTIONS, normalizeDepartmentToRole } from "@/constants/rbac";
import { WORDCRAFT_THEME_LIST } from "@/services/documentThemes";
import { PAPER_FORMAT_OPTIONS } from "@/features/workspace/components/workspace/studio/studioConfig";

interface RibbonDesignTabProps {
  isEditable: boolean;
  pageSetup: DocPageSetup;
  docType: string;
  department: string;
  onApplyDocumentTheme: (themeId: DocThemeId) => void;
  onUpdatePageSetup: (patch: Partial<DocPageSetup>) => void;
  onChangeDocType: (docType: string) => void;
  onChangeDepartment: (dept: string) => void;
}

export const RibbonDesignTab = React.memo(function RibbonDesignTab({
  isEditable,
  pageSetup,
  docType,
  department,
  onApplyDocumentTheme,
  onUpdatePageSetup,
  onChangeDocType,
  onChangeDepartment,
}: RibbonDesignTabProps) {
  return (
    <div className="flex items-center justify-between gap-2 w-full flex-wrap">
      <div className="flex items-center gap-1.5 flex-wrap">
        <div className="flex items-center gap-1 bg-stone-50 p-0.5 rounded-lg border border-stone-200 overflow-x-auto">
          {WORDCRAFT_THEME_LIST.map((theme) => {
            const active = (pageSetup.themeId || "CORPORATE_STONE") === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                disabled={!isEditable}
                onClick={() => onApplyDocumentTheme(theme.id)}
                className={cn(
                  "px-2 py-1 rounded-md text-[10.5px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50",
                  active ? "bg-stone-900 text-white" : "text-stone-700 hover:bg-white"
                )}
                title={theme.subtitle}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                  style={{ backgroundColor: theme.accentColor }}
                />
                <span>{theme.name}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={!isEditable}
          onClick={() => onUpdatePageSetup({ pageBorder: !pageSetup.pageBorder })}
          className={cn(
            "px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50",
            pageSetup.pageBorder
              ? "bg-stone-900 text-white border-stone-900"
              : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
          )}
        >
          <Square className="w-3.5 h-3.5" />
          <span>Page Border</span>
        </button>

        <div className="flex items-center gap-1.5 bg-stone-50 px-2 py-1 rounded-lg border border-stone-200">
          <span className="text-[10px] font-bold uppercase text-stone-500">Watermark</span>
          <input
            type="text"
            disabled={!isEditable}
            value={pageSetup.watermarkText || ""}
            onChange={(e) => onUpdatePageSetup({ watermarkText: e.target.value })}
            placeholder="None"
            className="w-24 text-[11px] font-semibold bg-white border border-stone-200 rounded px-1.5 py-0.5 text-stone-800 outline-none focus:border-stone-700"
          />
        </div>
      </div>

      <div className="flex items-center gap-1.5 ml-auto">
        <div className="flex items-center gap-1.5 bg-stone-50 px-2 py-1 rounded-lg border border-stone-200">
          <span className="text-[10px] font-bold uppercase text-stone-500">Type</span>
          <select
            value={docType}
            disabled={!isEditable}
            onChange={(e) => onChangeDocType(e.target.value)}
            className="text-[11px] font-bold bg-transparent text-stone-900 outline-none cursor-pointer disabled:opacity-60"
          >
            <option value="MEMORANDUM">Memorandum</option>
            <option value="INTERNAL_POLICY">Internal Policy / SOP</option>
            <option value="AUTHORIZATION_LETTER">Authorization Letter</option>
            <option value="SURAT_PERINTAH">Work Order Letter</option>
            <option value="BERITA_ACARA">Handover Certificate</option>
            <option value="LAINNYA">Other</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5 bg-stone-50 px-2 py-1 rounded-lg border border-stone-200">
          <span className="text-[10px] font-bold uppercase text-stone-500">Origin</span>
          <select
            value={normalizeDepartmentToRole(department)}
            disabled={!isEditable}
            onChange={(e) => onChangeDepartment(e.target.value)}
            className="text-[11px] font-bold bg-transparent text-stone-900 outline-none cursor-pointer disabled:opacity-60"
          >
            {ERP_DEPARTMENT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
});

interface RibbonLayoutTabProps {
  isEditable: boolean;
  layoutPreset: LayoutPreset;
  customWidthMm: number;
  customHeightMm: number;
  pageSetup: DocPageSetup;
  editingHeaderFooter: "HEADER" | "FOOTER" | null;
  onChangeLayoutPreset: (preset: LayoutPreset) => void;
  onChangeCustomWidthMm: (w: number) => void;
  onChangeCustomHeightMm: (h: number) => void;
  onUpdatePageSetup: (patch: Partial<DocPageSetup>) => void;
  onSetEditingHeaderFooter: (zone: "HEADER" | "FOOTER" | null) => void;
  onOpenPageSetupModal: () => void;
}

export const RibbonLayoutTab = React.memo(function RibbonLayoutTab({
  isEditable,
  layoutPreset,
  customWidthMm,
  customHeightMm,
  pageSetup,
  editingHeaderFooter,
  onChangeLayoutPreset,
  onChangeCustomWidthMm,
  onChangeCustomHeightMm,
  onUpdatePageSetup,
  onSetEditingHeaderFooter,
  onOpenPageSetupModal,
}: RibbonLayoutTabProps) {
  return (
    <div className="flex items-center justify-between gap-2 w-full flex-wrap">
      <div className="flex items-center gap-1.5 flex-wrap">
        <div className="flex items-center gap-1.5 bg-stone-50 px-2 py-1 rounded-lg border border-stone-200">
          <span className="text-[10px] font-bold uppercase text-stone-500">Paper</span>
          <select
            value={layoutPreset}
            onChange={(e) => onChangeLayoutPreset(e.target.value as LayoutPreset)}
            className="text-[11px] font-bold bg-transparent text-stone-900 outline-none cursor-pointer"
          >
            {PAPER_FORMAT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {layoutPreset === "CUSTOM" && (
          <div className="flex items-center gap-1 bg-stone-50 px-2 py-1 rounded-lg border border-stone-200 text-[10px] font-mono tabular-nums">
            <input
              type="number"
              min={60}
              max={600}
              value={customWidthMm}
              onChange={(e) =>
                onChangeCustomWidthMm(Math.max(60, Math.min(600, Number(e.target.value) || 210)))
              }
              className="w-12 px-1 py-0.5 bg-white border border-stone-300 rounded text-center font-bold text-stone-900"
              title="Width (mm)"
            />
            <span className="text-stone-400">×</span>
            <input
              type="number"
              min={80}
              max={840}
              value={customHeightMm}
              onChange={(e) =>
                onChangeCustomHeightMm(Math.max(80, Math.min(840, Number(e.target.value) || 297)))
              }
              className="w-12 px-1 py-0.5 bg-white border border-stone-300 rounded text-center font-bold text-stone-900"
              title="Height (mm)"
            />
            <span className="text-stone-500 font-sans font-bold">mm</span>
          </div>
        )}

        <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
          <span className="px-1.5 text-[10px] font-bold uppercase text-stone-500">Margins</span>
          {[
            { label: "10mm", val: 10 },
            { label: "18mm", val: 18 },
            { label: "25mm", val: 25 },
          ].map((m) => (
            <button
              key={m.val}
              type="button"
              onClick={() =>
                onUpdatePageSetup({
                  marginTopMm: m.val,
                  marginRightMm: m.val,
                  marginBottomMm: m.val,
                  marginLeftMm: m.val,
                })
              }
              className={cn(
                "px-2 py-1 rounded-md text-[10.5px] font-mono font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors",
                pageSetup.marginTopMm === m.val && pageSetup.marginLeftMm === m.val
                  ? "bg-stone-900 text-white"
                  : "text-stone-700 hover:bg-white"
              )}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
          <span className="px-1.5 text-[10px] font-bold uppercase text-stone-500 flex items-center gap-1">
            <Columns3 className="w-3 h-3" /> Cols
          </span>
          {([1, 2, 3] as const).map((cnt) => (
            <button
              key={cnt}
              type="button"
              disabled={!isEditable}
              onClick={() => onUpdatePageSetup({ columnsCount: cnt })}
              className={cn(
                "px-2 py-1 rounded-md text-[10.5px] font-mono font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-45",
                (pageSetup.columnsCount || 1) === cnt
                  ? "bg-stone-900 text-white"
                  : "text-stone-700 hover:bg-white"
              )}
            >
              {cnt}
            </button>
          ))}
          {(pageSetup.columnsCount || 1) > 1 && (
            <select
              disabled={!isEditable}
              value={pageSetup.columnGapMm ?? 8}
              onChange={(e) => onUpdatePageSetup({ columnGapMm: Number(e.target.value) })}
              className="px-1.5 py-1 text-[10px] font-mono font-bold bg-transparent text-stone-700 outline-none cursor-pointer"
              title="Column Gap (mm)"
            >
              <option value={4}>4mm</option>
              <option value={8}>8mm</option>
              <option value={12}>12mm</option>
            </select>
          )}
        </div>

        <div className="flex items-center gap-0.5 bg-stone-50 p-0.5 rounded-lg border border-stone-200">
          <button
            type="button"
            disabled={!isEditable}
            onClick={() =>
              onSetEditingHeaderFooter(editingHeaderFooter === "HEADER" ? null : "HEADER")
            }
            className={cn(
              "px-2 py-1 rounded-md text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-45",
              editingHeaderFooter === "HEADER"
                ? "bg-stone-900 text-white"
                : "text-stone-700 hover:bg-white"
            )}
          >
            Edit Header
          </button>
          <button
            type="button"
            disabled={!isEditable}
            onClick={() =>
              onSetEditingHeaderFooter(editingHeaderFooter === "FOOTER" ? null : "FOOTER")
            }
            className={cn(
              "px-2 py-1 rounded-md text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-45",
              editingHeaderFooter === "FOOTER"
                ? "bg-stone-900 text-white"
                : "text-stone-700 hover:bg-white"
            )}
          >
            Edit Footer
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenPageSetupModal}
        className="px-2.5 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-100 text-[11px] font-bold text-stone-800 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ml-auto"
      >
        <SlidersHorizontal className="w-3.5 h-3.5 text-stone-600" />
        <span>Page Setup…</span>
      </button>
    </div>
  );
});
