import React from "react";
import { Plus, ShieldCheck, X, GripVertical, Search, Lock } from "lucide-react";
import { cn } from "@/utils/format";
import { BlockCategory } from "@/types/workspace";
import {
  LibraryItem,
  LIBRARY_ITEMS,
  CATEGORY_META,
  LIB_DRAG_MIME,
} from "@/features/workspace/components/workspace/studio/studioConfig";

export interface BlockLibraryContentProps {
  libraryQuery: string;
  onLibraryQueryChange: (q: string) => void;
  sidebarTab: BlockCategory;
  onSidebarTabChange: (tab: BlockCategory) => void;
  filteredLibrary: LibraryItem[];
  onInsertBlock: (item: LibraryItem, atIndex?: number | null) => void;
}

export const BlockLibraryContent = React.memo(function BlockLibraryContent({
  libraryQuery,
  onLibraryQueryChange,
  sidebarTab,
  onSidebarTabChange,
  filteredLibrary,
  onInsertBlock,
}: BlockLibraryContentProps) {
  const renderLibraryItem = (item: LibraryItem) => {
    const Icon = item.icon;
    return (
      <button
        key={item.key}
        draggable={!item.locked}
        onDragStart={(e) => {
          if (item.locked) return;
          e.dataTransfer.setData(LIB_DRAG_MIME, item.key);
          e.dataTransfer.effectAllowed = "copy";
        }}
        onClick={() => onInsertBlock(item, null)}
        className={cn(
          "w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer group flex items-start gap-2.5",
          item.locked
            ? "border-amber-200 bg-amber-50/50 hover:bg-amber-50"
            : "border-stone-200 bg-white hover:border-stone-900 hover:bg-stone-50/80 hover:shadow-2xs"
        )}
        title={
          item.locked
            ? "Permanently installed on canvas"
            : "Click to insert, or drag onto the canvas"
        }
      >
        <span className={cn("w-8 h-8 rounded-lg flex items-center justify-center shrink-0", item.accent)}>
          <Icon className="w-4 h-4" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-stone-900 truncate">{item.labelEn}</span>
            {item.locked && <Lock className="w-3 h-3 text-amber-600 shrink-0" />}
          </span>
          <span className="block text-[10.5px] text-stone-500 leading-snug mt-0.5 line-clamp-2">
            {item.descEn}
          </span>
        </span>
        <span className="shrink-0 mt-1 text-stone-300 group-hover:text-stone-900 transition-colors">
          <Plus className="w-3.5 h-3.5" />
        </span>
      </button>
    );
  };

  return (
    <>
      <div className="p-3 border-b border-stone-200/80 space-y-2.5 bg-stone-50/60">
        <div className="relative">
          <input
            type="text"
            value={libraryQuery}
            onChange={(e) => onLibraryQueryChange(e.target.value)}
            placeholder="Search block templates…"
            className="w-full pl-8 pr-7 py-2 text-xs bg-white border border-stone-200 rounded-xl outline-none focus:border-stone-900 font-medium"
          />
          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          {libraryQuery && (
            <button
              type="button"
              onClick={() => onLibraryQueryChange("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="grid grid-cols-4 gap-1 bg-stone-200/70 p-1 rounded-xl">
          {(
            [
              { key: "BODY_TEXT", labelEn: "Content" },
              { key: "ADDRESS_TEMPLATE", labelEn: "Address" },
              { key: "SIGNATURE_COLUMN", labelEn: "Sign-off" },
              { key: "FOOTER_TEMPLATE", labelEn: "Footer" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                onSidebarTabChange(tab.key);
                onLibraryQueryChange("");
              }}
              className={cn(
                "py-1.5 px-1 rounded-lg text-[10px] font-bold tracking-tight transition-all cursor-pointer text-center truncate",
                sidebarTab === tab.key && !libraryQuery
                  ? "bg-stone-900 text-white shadow-2xs"
                  : "text-stone-600 hover:text-stone-900 hover:bg-white/50"
              )}
            >
              {tab.labelEn}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3 custom-scrollbar">
        {filteredLibrary.length === 0 && (
          <div className="text-center py-8 text-stone-400 text-xs space-y-2">
            <Search className="w-6 h-6 mx-auto text-stone-300" />
            <p>No matching blocks.</p>
          </div>
        )}
        {(Object.keys(CATEGORY_META) as BlockCategory[]).map((cat) => {
          const items = filteredLibrary.filter((i) => i.category === cat);
          if (items.length === 0) return null;
          return (
            <div key={cat} className="space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400 flex items-center justify-between">
                <span>{CATEGORY_META[cat].labelEn}</span>
                <span className="text-[9px] font-mono text-stone-400">{items.length}</span>
              </div>
              {cat === "SIGNATURE_COLUMN" && (
                <div className="bg-stone-100 border border-stone-200 rounded-xl p-2 text-[10px] text-stone-700 leading-snug flex gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-stone-900 shrink-0 mt-0.5" />
                  <span>
                    Adding a signature block auto-routes the document to that department. Without a signature, it routes to HR.
                  </span>
                </div>
              )}
              <div className="space-y-1.5">{items.map(renderLibraryItem)}</div>
            </div>
          );
        })}
      </div>

      <div className="p-2.5 border-t border-stone-200/80 bg-stone-50/60 text-[10px] text-stone-500 flex items-center gap-1.5">
        <GripVertical className="w-3.5 h-3.5 text-stone-400 shrink-0" />
        <span>Click or drag blocks onto the sheet.</span>
      </div>
    </>
  );
});

export interface QuickInsertModalProps {
  isId: boolean;
  quickInsertIndex: number;
  onClose: () => void;
  onInsertBlock: (item: LibraryItem, atIndex?: number | null) => void;
}

export const QuickInsertModal = React.memo(function QuickInsertModal({
  isId,
  quickInsertIndex,
  onClose,
  onInsertBlock,
}: QuickInsertModalProps) {
  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-stone-950/30 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[80vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-stone-100 flex items-center justify-between">
          <div>
            <div className="text-sm font-black text-stone-900">
              {isId ? "Sisipkan Blok Baru" : "Insert New Block"}
            </div>
            <div className="text-[11px] text-stone-500">
              {isId
                ? `Blok akan ditempatkan pada posisi #${quickInsertIndex + 1} dokumen.`
                : `Block will be placed at position #${quickInsertIndex + 1}.`}
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:bg-stone-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 sm:grid-cols-2 gap-2 custom-scrollbar">
          {LIBRARY_ITEMS.filter((i) => !i.locked).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                onClick={() => onInsertBlock(item, quickInsertIndex)}
                className="text-left p-2.5 rounded-xl border border-stone-200 bg-white hover:border-stone-400 hover:bg-stone-50 transition-all cursor-pointer flex items-start gap-2.5"
              >
                <span className={cn("w-8 h-8 rounded-lg flex items-center justify-center shrink-0", item.accent)}>
                  <Icon className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-stone-900 truncate">
                    {isId ? item.labelId : item.labelEn}
                  </span>
                  <span className="block text-[10px] text-stone-500 leading-snug mt-0.5 line-clamp-2">
                    {isId ? item.descId : item.descEn}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});
