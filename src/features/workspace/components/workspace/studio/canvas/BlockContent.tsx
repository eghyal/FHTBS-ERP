import React, { useMemo, useRef, useState } from "react";
import {
  Plus,
  X,
  AlertTriangle,
  Lock,
  Upload,
  Landmark,
  CheckSquare,
  Image as ImageIcon,
  Clock,
  CheckCircle2,
  RefreshCw,
  Database,
} from "lucide-react";
import { cn } from "@/utils/format";
import { DocBlock } from "@/types/workspace";
import { useAuth } from "@/shared/contexts/AuthContext";
import { apiFetch } from "@/utils/api";
import { QrSigBadge, QrSigStampCard } from "@/shared/components/QrSigBadge";
import { normalizeDepartmentTitle } from "@/utils/signatureIdentity";
import {
  normalizeHorizontalAlign,
  normalizeVerticalAlign,
} from "@/services/docxExportService";
import {
  DEPARTMENT_ROUTING_CONFIG,
  readAndCompressImageFile,
  extractTierFromRole,
} from "@/features/workspace/components/workspace/studio/studioConfig";
import type { AutoTocEntry } from "@/services/documentExportService";
import { GridCraftTableEditor } from "@/features/workspace/components/workspace/studio/DocumentTableEditor";
import { WordcraftMathView } from "@/features/workspace/components/workspace/studio/DocumentMathView";
import { InlineInput, InlineTextarea } from "./InlineCanvasInputs";

export interface BlockContentProps {
  block: DocBlock;
  editable: boolean;
  isId: boolean;
  documentId: string | null;
  documentCode?: string | null;
  docType?: string;
  isApproved?: boolean;
  department: string;
  isSelected: boolean;
  onUpdate: (updates: Partial<DocBlock>) => void;
  onSelectBlock?: () => void;
  onTableColResizeStart?: (e: React.MouseEvent, blockId: string, colIndex: number, currentWidth: number) => void;
  onTableRowResizeStart?: (e: React.MouseEvent, blockId: string, rowIndex: number, currentHeight: number) => void;
  tocEntries?: AutoTocEntry[];
  onJumpToBlock?: (blockId: string) => void;
  onRefreshToc?: () => void;
  equationNumber?: number;
  approvedByName?: string;
  createdByName?: string;
}

export const BlockContent = React.memo(function BlockContent({
  block,
  editable,
  isId,
  documentId,
  documentCode,
  docType,
  isApproved,
  department,
  isSelected,
  onUpdate,
  onSelectBlock,
  onTableColResizeStart,
  onTableRowResizeStart,
  tocEntries = [],
  onJumpToBlock,
  onRefreshToc,
  equationNumber,
  approvedByName,
  createdByName,
}: BlockContentProps) {
  const { user } = useAuth();
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [erpLookupLoading, setErpLookupLoading] = useState(false);
  const [erpLookupOptions, setErpLookupOptions] = useState<Array<{
    id: string;
    code: string;
    label: string;
    sourceType: string;
    fields: Record<string, string>;
  }>>([]);
  const [erpPickerOpen, setErpPickerOpen] = useState(false);

  const loadErpRecords = async (sourceType: string) => {
    setErpLookupLoading(true);
    try {
      const res = await apiFetch(
        `/api/workspace-documents/mail-merge-sources?type=${encodeURIComponent(sourceType)}`,
        {},
        user?.username
      );
      const list = Array.isArray(res.data?.data) ? res.data.data : [];
      setErpLookupOptions(list);
      setErpPickerOpen(true);
    } finally {
      setErpLookupLoading(false);
    }
  };

  const handlePhotoUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const { dataUrl, width } = await readAndCompressImageFile(file);
      const cleanName = file.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
      const nextWidth = typeof block.width === "number" ? block.width : width;
      onUpdate({
        width: nextWidth,
        mediaData: {
          ...(block.mediaData || { mediaType: "IMAGE" }),
          mediaType: "IMAGE",
          imageUrl: dataUrl,
          widthPx: nextWidth,
          caption:
            block.mediaData?.caption ||
            cleanName ||
            (isId ? "Keterangan Foto / Dokumentasi Lapangan" : "Photo Caption / Field Documentation"),
        },
      });
    } catch {
      // ignore
    }
  };

  const updateAddress = (field: keyof NonNullable<DocBlock["addressData"]>, value: string) => {
    onUpdate({ addressData: { ...block.addressData, [field]: value } });
  };

  const updateListItem = (idx: number, value: string) => {
    const items = [...(block.listItems || [])];
    items[idx] = value;
    onUpdate({ listItems: items });
  };
  const addListItem = (afterIdx: number) => {
    const items = [...(block.listItems || [])];
    items.splice(afterIdx + 1, 0, "");
    onUpdate({ listItems: items });
  };
  const removeListItem = (idx: number) => {
    const items = [...(block.listItems || [])];
    items.splice(idx, 1);
    onUpdate({ listItems: items });
  };

  const normalizedMetaList = useMemo(() => {
    if (Array.isArray(block.metaData) && block.metaData.length > 0) {
      return block.metaData.map((m: any) => ({
        key: String(m?.key ?? m?.label ?? ""),
        value: String(m?.value ?? ""),
      }));
    }
    if (Array.isArray(block.metadataRows) && block.metadataRows.length > 0) {
      return block.metadataRows.map((m: any) => ({
        key: String(m?.label ?? m?.key ?? ""),
        value: String(m?.value ?? ""),
      }));
    }
    const metaObj = block.metaData as any;
    if (metaObj && Array.isArray(metaObj.items) && metaObj.items.length > 0) {
      return metaObj.items.map((m: any) => ({
        key: String(m?.label ?? m?.key ?? ""),
        value: String(m?.value ?? ""),
      }));
    }
    return [];
  }, [block.metaData, block.metadataRows]);

  const updateMeta = (idx: number, field: "key" | "value", value: string) => {
    const meta = [...normalizedMetaList];
    meta[idx] = { ...meta[idx], [field]: value };
    onUpdate({ metaData: meta });
  };
  const addMeta = () => {
    onUpdate({ metaData: [...normalizedMetaList, { key: "", value: "" }] });
  };
  const removeMeta = (idx: number) => {
    const meta = [...normalizedMetaList];
    meta.splice(idx, 1);
    onUpdate({ metaData: meta });
  };

  const defaultAlign =
    block.type === "HEADER"
      ? "CENTER"
      : block.type === "SIGNATURE_COLUMN" || block.type === "SIGNATURE_STAMP"
      ? "RIGHT"
      : "LEFT";
  const normAlign = normalizeHorizontalAlign(block.alignment || block.align, defaultAlign);
  const normVAlign = normalizeVerticalAlign(block.verticalAlignment || block.verticalAlign, "TOP");

  const alignClass =
    normAlign === "CENTER"
      ? "text-center"
      : normAlign === "RIGHT"
      ? "text-right"
      : normAlign === "JUSTIFY"
      ? "text-justify"
      : "text-left";

  const vJustifyClass =
    normVAlign === "MIDDLE"
      ? "justify-center"
      : normVAlign === "BOTTOM"
      ? "justify-end"
      : "justify-start";

  const flexRowJustifyClass =
    normAlign === "CENTER"
      ? "justify-center"
      : normAlign === "RIGHT"
      ? "justify-end"
      : "justify-start";

  const blockTextStyle: React.CSSProperties = {
    fontSize: block.fontSize ? `${block.fontSize}px` : undefined,
    fontWeight: block.isBold ? 700 : undefined,
    fontStyle: block.isItalic ? "italic" : undefined,
    textDecoration:
      block.isUnderline && block.isStrikethrough
        ? "underline line-through"
        : block.isUnderline
        ? "underline"
        : block.isStrikethrough
        ? "line-through"
        : undefined,
    color: block.textColor || undefined,
    backgroundColor: block.highlightColor || undefined,
  };

  switch (block.type) {
    /* --- 1. OFFICIAL LETTERHEAD (locked, read-only) --- */
    case "OFFICIAL_LETTERHEAD":
    case "letterhead": {
      const effectiveRef = documentCode || documentId || `DOC/ERP/${new Date().getFullYear()}`;
      return (
        <div className="w-full border-b-[2.5px] border-black pb-3 mb-2 bg-white relative z-10 flex items-center gap-4 shrink-0 select-none">
          <div className="w-13 h-13 shrink-0 flex items-center justify-center">
            <img
              src={block.logoUrl || "/logo.png"}
              alt="Logo"
              className="w-full h-full object-contain"
              referrerPolicy="no-referrer"
              crossOrigin="anonymous"
              onError={(e) => {
                (e.target as HTMLElement).style.display = "none";
              }}
            />
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="font-black text-black tracking-tight uppercase leading-none mb-1 text-base sm:text-lg">
              {block.companyName || block.title || "CV. BATU EMAS GROUP"}
            </h1>
            <div className="font-semibold text-stone-700 leading-normal text-[10.5px]">
              {block.addressLine ||
                block.addressData?.streetAddress ||
                "Dusun Petahunan, Jajag, Gambiran, Banyuwangi Regency, East Java 68486"}
              <br />
              <span className="font-bold text-black">Phone:</span> {block.addressData?.phone || "0811-1111-3993"}{" "}
              &nbsp;|&nbsp; <span className="font-bold text-black">Email:</span>{" "}
              {block.addressData?.email || "pavingjoss@gmail.com"}
            </div>
          </div>
          <div className="flex items-center gap-3 text-right shrink-0">
            <div className="flex flex-col items-end">
              <div className="font-bold tracking-widest uppercase mb-0.5 text-[9px] text-stone-500">
                {isApproved ? "Valid Doc ID:" : "Doc Ref ID:"}
              </div>
              <div className="font-mono font-bold text-black border border-stone-300 px-2 py-0.5 bg-stone-50 rounded-xs text-[10px]">
                {effectiveRef}
              </div>
            </div>
            {isApproved ? (
              <div className="w-11 h-11 bg-white border border-stone-300 p-0.5 flex items-center justify-center shrink-0 rounded-xs shadow-2xs">
                <QrSigBadge
                  docType={docType || "WORKSPACE_DOC"}
                  docId={effectiveRef}
                  docRef={effectiveRef}
                  signerIdentifier={approvedByName || "Authorized Manager"}
                  size={38}
                />
              </div>
            ) : (
              <div className="h-11 px-2.5 bg-stone-50 border border-dashed border-stone-300 flex flex-col items-center justify-center shrink-0 rounded-xs">
                <span className="text-[7.5px] font-black uppercase tracking-wider text-stone-500 leading-none mb-0.5">
                  PENDING
                </span>
                <span className="text-[7px] font-bold uppercase tracking-wider text-stone-400 leading-none">
                  AUTH
                </span>
              </div>
            )}
          </div>
        </div>
      );
    }

    /* --- 2. ADDRESS BLOCKS --- */
    case "SENDER_ADDRESS":
    case "RECIPIENT_ADDRESS":
    case "PROJECT_SITE_ADDRESS": {
      const palette =
        block.type === "RECIPIENT_ADDRESS"
          ? "bg-stone-50 border-stone-300"
          : block.type === "PROJECT_SITE_ADDRESS"
          ? "bg-emerald-50/50 border-emerald-200/80"
          : "bg-stone-50 border-stone-200";
      const labelColor =
        block.type === "RECIPIENT_ADDRESS"
          ? "text-stone-700"
          : block.type === "PROJECT_SITE_ADDRESS"
          ? "text-emerald-700"
          : "text-stone-400";
      const a = block.addressData || {};
      return (
        <div
          className={cn(
            "border rounded-xl p-3.5 space-y-1 text-xs w-full h-full min-h-full flex flex-col",
            vJustifyClass,
            alignClass,
            palette
          )}
        >
          <InlineInput
            editable={editable}
            value={block.title || ""}
            onChange={(v) => onUpdate({ title: v })}
            onFocus={onSelectBlock}
            placeholder={isId ? "Label blok alamat" : "Address block label"}
            className={cn("text-[10px] font-black uppercase tracking-wider", labelColor, alignClass)}
          />
          <InlineInput
            editable={editable}
            value={a.companyName || ""}
            onChange={(v) => updateAddress("companyName", v)}
            onFocus={onSelectBlock}
            placeholder={isId ? "Nama perusahaan / penerima" : "Company / recipient name"}
            className={cn("font-bold text-stone-900 text-sm", alignClass)}
          />
          <InlineInput
            editable={editable}
            value={a.division || a.siteLocation || ""}
            onChange={(v) =>
              updateAddress(block.type === "PROJECT_SITE_ADDRESS" ? "siteLocation" : "division", v)
            }
            onFocus={onSelectBlock}
            placeholder={isId ? "Divisi / lokasi site" : "Division / site location"}
            className={cn("text-stone-700 font-medium", alignClass)}
          />
          <InlineInput
            editable={editable}
            value={a.streetAddress || ""}
            onChange={(v) => updateAddress("streetAddress", v)}
            onFocus={onSelectBlock}
            placeholder={isId ? "Alamat jalan" : "Street address"}
            className={cn("text-stone-600 text-[11px]", alignClass)}
          />
          <div className={cn("flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-stone-500 font-mono", flexRowJustifyClass)}>
            <InlineInput
              editable={editable}
              value={a.contactPerson || ""}
              onChange={(v) => updateAddress("contactPerson", v)}
              onFocus={onSelectBlock}
              placeholder={isId ? "Kontak person" : "Contact person"}
              className={cn("flex-1 min-w-40", alignClass)}
            />
            <InlineInput
              editable={editable}
              value={a.phone || ""}
              onChange={(v) => updateAddress("phone", v)}
              onFocus={onSelectBlock}
              placeholder={isId ? "Telepon" : "Phone"}
              className={cn("w-44", alignClass)}
            />
          </div>
        </div>
      );
    }

    /* --- 3. HEADER --- */
    case "HEADER":
      return (
        <div
          className={cn("space-y-1 py-2 w-full h-full min-h-full flex flex-col", vJustifyClass, alignClass)}
          style={blockTextStyle}
        >
          <InlineInput
            editable={editable}
            value={block.title || ""}
            onChange={(v) => onUpdate({ title: v })}
            onFocus={onSelectBlock}
            placeholder={isId ? "JUDUL DOKUMEN" : "DOCUMENT TITLE"}
            style={{ fontSize: block.fontSize ? `${block.fontSize}px` : undefined }}
            className={cn("text-lg font-black tracking-tight text-stone-950 uppercase", alignClass)}
          />
          {(block.content || (editable && isSelected)) && (
            <InlineInput
              editable={editable}
              value={block.content || ""}
              onChange={(v) => onUpdate({ content: v })}
              onFocus={onSelectBlock}
              placeholder="NO: REF/PJ/001"
              className={cn("text-xs font-bold text-stone-500 font-mono tracking-wider", alignClass)}
            />
          )}
        </div>
      );

    /* --- 4. TEXT PARAGRAPH --- */
    case "TEXT":
      return (
        <div className={cn("w-full h-full min-h-full flex flex-col flex-1", vJustifyClass, alignClass)}>
          <InlineTextarea
            editable={editable}
            value={block.content || ""}
            onChange={(v) => onUpdate({ content: v })}
            onFocus={onSelectBlock}
            placeholder={isId ? "Ketik isi paragraf di sini..." : "Type paragraph content here..."}
            style={blockTextStyle}
            className={cn(
              "text-xs text-stone-800 leading-relaxed w-full",
              alignClass,
              block.isBold ? "font-bold text-stone-950" : "font-normal"
            )}
          />
        </div>
      );

    /* --- 5. CALLOUT --- */
    case "CALLOUT":
      return (
        <div
          className={cn(
            "p-4 rounded-xl border space-y-1 text-xs w-full h-full min-h-full flex flex-col",
            vJustifyClass,
            alignClass,
            block.style === "WARNING"
              ? "bg-amber-50/80 border-amber-300"
              : block.style === "SUCCESS"
              ? "bg-emerald-50/80 border-emerald-300"
              : "bg-stone-50 border-stone-300"
          )}
        >
          <div className={cn("font-bold flex items-center gap-1.5 uppercase text-[11px] tracking-wide shrink-0", flexRowJustifyClass)}>
            <AlertTriangle
              className={cn(
                "w-3.5 h-3.5 shrink-0",
                block.style === "WARNING"
                  ? "text-amber-600"
                  : block.style === "SUCCESS"
                  ? "text-emerald-600"
                  : "text-stone-700"
              )}
            />
            <InlineInput
              editable={editable}
              value={block.title || ""}
              onChange={(v) => onUpdate({ title: v })}
              onFocus={onSelectBlock}
              placeholder={isId ? "Judul catatan" : "Callout title"}
              className={cn("uppercase", alignClass)}
            />
          </div>
          <InlineTextarea
            editable={editable}
            value={block.content || ""}
            onChange={(v) => onUpdate({ content: v })}
            onFocus={onSelectBlock}
            placeholder={isId ? "Isi catatan penting..." : "Callout content..."}
            style={blockTextStyle}
            className={cn(
              "leading-relaxed text-stone-800 w-full",
              alignClass,
              block.isBold ? "font-bold" : "font-medium"
            )}
          />
        </div>
      );

    /* --- 6. LIST POINTS & CHECKLIST --- */
    case "LIST_POINTS":
    case "CHECKLIST":
    case "list": {
      const isChecklist = block.listStyle === "CHECKLIST" || block.type === "CHECKLIST";
      const isBullet = !isChecklist && block.listStyle === "BULLET";
      return (
        <div
          className={cn("space-y-1.5 text-xs text-stone-800 w-full h-full min-h-full flex flex-col", vJustifyClass, alignClass)}
          style={blockTextStyle}
        >
          {(block.title || (editable && isSelected)) && (
            <InlineInput
              editable={editable}
              value={block.title || ""}
              onChange={(v) => onUpdate({ title: v })}
              onFocus={onSelectBlock}
              placeholder={isId ? "Judul daftar (opsional)" : "List title (optional)"}
              className={cn("font-bold text-stone-900", alignClass)}
            />
          )}
          <ol className="space-y-1">
            {(block.listItems || []).map((item, liIdx) => (
              <li key={liIdx} className={cn("flex items-start gap-2 group/li", flexRowJustifyClass)}>
                {isChecklist ? (
                  <CheckSquare className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                ) : isBullet ? (
                  <span className="text-stone-400 font-bold shrink-0 w-5 text-center select-none">•</span>
                ) : (
                  <span className="text-stone-400 font-bold shrink-0 w-5 text-right select-none">
                    {liIdx + 1}.
                  </span>
                )}
                <InlineInput
                  editable={editable}
                  value={item}
                  onChange={(v) => updateListItem(liIdx, v)}
                  onEnter={() => addListItem(liIdx)}
                  onFocus={onSelectBlock}
                  placeholder={isId ? "Tulis poin..." : "Write a point..."}
                  className={cn("flex-1 leading-relaxed", alignClass)}
                />
                {editable && isSelected && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removeListItem(liIdx);
                    }}
                    className="opacity-0 group-hover/li:opacity-100 p-0.5 text-stone-300 hover:text-rose-500 transition-opacity cursor-pointer shrink-0"
                    title={isId ? "Hapus poin" : "Remove point"}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </li>
            ))}
          </ol>
          {editable && isSelected && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                addListItem((block.listItems || []).length - 1);
              }}
              className={cn("text-[10px] font-bold text-stone-900 hover:text-stone-700 flex items-center gap-1 cursor-pointer", flexRowJustifyClass)}
            >
              <Plus className="w-3 h-3" />
              {isId ? "Tambah poin" : "Add point"}
            </button>
          )}
        </div>
      );
    }

    /* --- 7. TABLE (GridCraft-Inspired Interactive Spreadsheet Engine) --- */
    case "TABLE": {
      const vAlignClass =
        normVAlign === "TOP"
          ? "align-top"
          : normVAlign === "BOTTOM"
          ? "align-bottom"
          : "align-middle";

      return (
        <GridCraftTableEditor
          block={block}
          editable={editable}
          isSelected={isSelected}
          isId={isId}
          alignClass={alignClass}
          vAlignClass={vAlignClass}
          normAlign={normAlign}
          onUpdate={onUpdate}
          onSelectBlock={onSelectBlock}
          onTableColResizeStart={onTableColResizeStart}
          onTableRowResizeStart={onTableRowResizeStart}
        />
      );
    }

    /* --- 8. METADATA GRID --- */
    case "METADATA_GRID":
    case "metadata":
      return (
        <div className="space-y-2 w-full">
          {(block.title || (editable && isSelected)) && (
            <InlineInput
              editable={editable}
              value={block.title || ""}
              onChange={(v) => onUpdate({ title: v })}
              onFocus={onSelectBlock}
              placeholder={isId ? "Judul grid (opsional)" : "Grid title (optional)"}
              className={cn("font-bold text-stone-900 text-xs", alignClass)}
            />
          )}
          <div className="grid grid-cols-2 gap-2 text-xs">
            {normalizedMetaList.map((m: { key: string; value: string }, mIdx: number) => (
              <div
                key={mIdx}
                className="p-2.5 bg-stone-50 border border-stone-200 rounded-xl flex items-center gap-2 group/meta"
              >
                <InlineInput
                  editable={editable}
                  value={m.key}
                  onChange={(v) => updateMeta(mIdx, "key", v)}
                  onFocus={onSelectBlock}
                  placeholder={isId ? "Label" : "Key"}
                  className="font-bold text-stone-600 w-28 shrink-0"
                />
                <InlineInput
                  editable={editable}
                  value={m.value}
                  onChange={(v) => updateMeta(mIdx, "value", v)}
                  onFocus={onSelectBlock}
                  placeholder={isId ? "Nilai" : "Value"}
                  className="font-mono font-bold text-stone-900 flex-1 text-right"
                />
                {editable && isSelected && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removeMeta(mIdx);
                    }}
                    className="opacity-0 group-hover/meta:opacity-100 text-stone-300 hover:text-rose-500 cursor-pointer shrink-0 transition-opacity"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
          {editable && isSelected && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                addMeta();
              }}
              className="text-[10px] font-bold text-stone-900 hover:text-stone-700 flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              {isId ? "Tambah metadata" : "Add metadata"}
            </button>
          )}
        </div>
      );

    /* --- 8B. LIVE ERP RECORD METADATA BLOCK --- */
    case "ERP_FIELD": {
      const erpMeta = block.erpFieldMeta || {
        sourceType: "PO",
        entityCode: "",
        entityLabel: "",
        fields: normalizedMetaList,
      };
      const fields =
        Array.isArray(erpMeta.fields) && erpMeta.fields.length > 0
          ? erpMeta.fields
          : normalizedMetaList;

      const applyErpRecord = (rec: {
        id: string;
        code: string;
        label: string;
        sourceType: string;
        fields: Record<string, string>;
      }) => {
        const mappedFields = Object.entries(rec.fields || {})
          .filter(([, val]) => val !== undefined && String(val).trim() !== "")
          .slice(0, 6)
          .map(([k, val]) => ({
            key: k.replace(/_/g, " ").toUpperCase(),
            value: String(val),
          }));
        const nextFields =
          mappedFields.length > 0
            ? mappedFields
            : [
                { key: "RECORD CODE", value: rec.code || rec.id },
                { key: "LABEL", value: rec.label || rec.code },
              ];
        onUpdate({
          title: `${rec.sourceType} Reference — ${rec.code || rec.label}`,
          metaData: nextFields,
          erpFieldMeta: {
            sourceType: rec.sourceType,
            entityId: rec.id,
            entityCode: rec.code,
            entityLabel: rec.label,
            syncedAt: new Date().toISOString(),
            fields: nextFields,
          },
        });
        setErpPickerOpen(false);
      };

      return (
        <div className="space-y-2.5 w-full rounded-xl border border-indigo-200 bg-indigo-50/35 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-900 text-white text-[9.5px] font-mono font-bold uppercase shrink-0">
                <Database className="w-3 h-3" />
                {erpMeta.sourceType || "ERP"}
              </span>
              <InlineInput
                editable={editable}
                value={block.title || ""}
                onChange={(v) => onUpdate({ title: v })}
                onFocus={onSelectBlock}
                placeholder={isId ? "Judul referensi data ERP" : "Linked ERP record title"}
                className={cn("font-bold text-stone-900 text-xs flex-1", alignClass)}
              />
            </div>

            {editable && isSelected && (
              <div
                className="flex items-center gap-1 shrink-0 print:hidden"
                data-export-ignore="true"
                onClick={(e) => e.stopPropagation()}
              >
                <select
                  value={erpMeta.sourceType || "PO"}
                  onChange={(e) =>
                    onUpdate({
                      erpFieldMeta: {
                        ...erpMeta,
                        sourceType: e.target.value,
                      },
                    })
                  }
                  className="text-[10px] font-mono font-bold bg-white border border-indigo-200 rounded px-1.5 py-0.5 text-stone-700"
                >
                  <option value="PO">PO</option>
                  <option value="PROJECT">PROJECT</option>
                  <option value="QUOTATION">QUOTATION</option>
                  <option value="CUSTOMER">CUSTOMER</option>
                  <option value="VENDOR">VENDOR</option>
                </select>
                <button
                  type="button"
                  disabled={erpLookupLoading}
                  onClick={() => loadErpRecords(erpMeta.sourceType || "PO")}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-700 hover:bg-indigo-800 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={cn("w-3 h-3", erpLookupLoading && "animate-spin")} />
                  <span>{erpLookupLoading ? "Loading..." : "Pick Live ERP Record"}</span>
                </button>
              </div>
            )}
          </div>

          {editable && isSelected && erpPickerOpen && (
            <div
              className="p-2 rounded-lg bg-white border border-indigo-200 shadow-sm space-y-1 max-h-40 overflow-y-auto print:hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between text-[10px] font-bold text-stone-500 px-1">
                <span>Select {erpMeta.sourceType || "ERP"} record ({erpLookupOptions.length})</span>
                <button
                  type="button"
                  onClick={() => setErpPickerOpen(false)}
                  className="text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
              {erpLookupOptions.length === 0 ? (
                <div className="text-[11px] text-stone-500 px-1 py-2">No live records found for this entity type.</div>
              ) : (
                erpLookupOptions.slice(0, 12).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => applyErpRecord(opt)}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-indigo-50 flex items-center justify-between gap-2 text-[11px] cursor-pointer"
                  >
                    <span className="font-mono font-bold text-indigo-800 shrink-0">{opt.code}</span>
                    <span className="text-stone-700 truncate flex-1">{opt.label}</span>
                  </button>
                ))
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 text-xs">
            {fields.map((m: { key: string; value: string }, mIdx: number) => (
              <div
                key={mIdx}
                className="p-2 bg-white border border-indigo-100 rounded-lg flex items-center gap-2"
              >
                <span className="font-bold text-stone-500 text-[10px] uppercase w-28 shrink-0 truncate">
                  {m.key}
                </span>
                <InlineInput
                  editable={editable}
                  value={m.value}
                  onChange={(v) => {
                    const nextFields = [...fields];
                    nextFields[mIdx] = { ...nextFields[mIdx], value: v };
                    onUpdate({
                      metaData: nextFields,
                      erpFieldMeta: { ...erpMeta, fields: nextFields },
                    });
                  }}
                  onFocus={onSelectBlock}
                  className="font-mono font-bold text-stone-900 flex-1 text-right text-[11px]"
                />
              </div>
            ))}
          </div>
        </div>
      );
    }

    /* --- 9. SIGNATURE COLUMN / STAMP --- */
    case "SIGNATURE_COLUMN":
    case "SIGNATURE_STAMP":
    case "signature": {
      const targetDeptKey = block.targetDepartment || "HR";
      const deptCfg =
        DEPARTMENT_ROUTING_CONFIG[targetDeptKey] ||
        DEPARTMENT_ROUTING_CONFIG.HR;
      const roleTier = extractTierFromRole(block.targetRole, targetDeptKey);
      const effectiveRef = documentCode || documentId || `DOC/ERP/${new Date().getFullYear()}`;

      return (
        <div className="mt-6 pt-3 border-t border-stone-200">
          <div className={cn("flex", flexRowJustifyClass)}>
            <div className="w-64 text-center">
              <div className="text-xs font-black uppercase tracking-wider text-stone-900 mb-2">
                Authorized By
              </div>
              <div className="min-h-14 flex items-center justify-center my-1.5">
                {isApproved ? (
                  <QrSigStampCard
                    docType={docType || "WORKSPACE_DOC"}
                    docId={effectiveRef}
                    slot="AUTH"
                    signerIdentifier={block.signatoryName}
                    title="Electronically Authorized"
                    subtitle={`${targetDeptKey} • ${roleTier}`}
                    compact
                  />
                ) : (
                  <div className="flex items-center gap-2 border border-dashed border-stone-300 bg-stone-50/80 px-3 py-1.5 rounded-lg">
                    <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <div className="text-left">
                      <div className="text-[9px] font-black text-stone-600 uppercase leading-none mb-0.5">
                        Awaiting Authorization
                      </div>
                      <div className="text-[8px] font-mono text-stone-500 leading-none">
                        Route: {targetDeptKey} · {roleTier}
                      </div>
                    </div>
                  </div>
                )}
              </div>
              <div className="mt-1 border-t border-stone-300 pt-1.5 flex flex-col items-center normal-case">
                <InlineInput
                  editable={editable}
                  value={block.signatoryName || ""}
                  onChange={(v) => onUpdate({ signatoryName: v })}
                  onFocus={onSelectBlock}
                  placeholder="( Signer Full Name )"
                  className="text-[13px] font-bold text-stone-900 leading-tight normal-case text-center tracking-normal"
                />
                <InlineInput
                  editable={editable}
                  value={block.signatoryTitle || deptCfg.signatoryTitleEn}
                  onChange={(v) => onUpdate({ signatoryTitle: v })}
                  onFocus={onSelectBlock}
                  placeholder="Department Level"
                  className="text-[10px] font-medium text-stone-600 leading-tight mt-0.5 normal-case text-center tracking-normal"
                />
              </div>
            </div>
          </div>
        </div>
      );
    }

    /* --- 10. DUAL SIGNATURE --- */
    case "DUAL_SIGNATURE": {
      const targetDeptKey = block.targetDepartment || "HR";
      const deptCfg =
        DEPARTMENT_ROUTING_CONFIG[targetDeptKey] ||
        DEPARTMENT_ROUTING_CONFIG.HR;
      const roleTier = extractTierFromRole(block.targetRole, targetDeptKey);
      const effectiveRef = documentCode || documentId || `DOC/ERP/${new Date().getFullYear()}`;

      return (
        <div className="mt-6 pt-3 border-t border-stone-200 grid grid-cols-2 gap-8 text-center">
          <div>
            <div className="text-xs font-black uppercase tracking-wider text-stone-900 mb-2">
              Prepared By
            </div>
            <div className="h-14 flex items-center justify-center my-1.5">
              <div className="flex items-center gap-2 border border-stone-200 bg-stone-50 px-3 py-1.5 rounded-lg">
                <CheckCircle2 className="w-3.5 h-3.5 text-stone-600 shrink-0" />
                <div className="text-left">
                  <div className="text-[9px] font-black text-stone-800 uppercase leading-none mb-0.5">
                    Originator Recorded
                  </div>
                  <div className="text-[8px] font-mono text-stone-500 leading-none">
                    {department || "General"} Dept
                  </div>
                </div>
              </div>
            </div>
            <div className="mt-1 border-t border-stone-300 pt-1.5 flex flex-col items-center normal-case">
              <div className="text-[13px] font-bold text-stone-900 leading-tight normal-case text-center tracking-normal">
                {createdByName || `${department || "General"} Officer`}
              </div>
              <div className="text-[10px] font-medium text-stone-600 leading-tight mt-0.5 normal-case text-center tracking-normal">
                {normalizeDepartmentTitle(department || "General")} Staff
              </div>
            </div>
          </div>

          <div>
            <div className="text-xs font-black uppercase tracking-wider text-stone-900 mb-2">
              Authorized By
            </div>
            <div className="min-h-14 flex items-center justify-center my-1.5">
              {isApproved ? (
                <QrSigStampCard
                  docType={docType || "WORKSPACE_DOC"}
                  docId={effectiveRef}
                  slot="AUTH"
                  signerIdentifier={block.signatoryName}
                  title="Electronically Authorized"
                  subtitle={`${targetDeptKey} • ${roleTier}`}
                  compact
                />
              ) : (
                <div className="flex items-center gap-2 border border-dashed border-stone-300 bg-stone-50/80 px-3 py-1.5 rounded-lg">
                  <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <div className="text-left">
                    <div className="text-[9px] font-black text-stone-600 uppercase leading-none mb-0.5">
                      Awaiting Authorization
                    </div>
                    <div className="text-[8px] font-mono text-stone-500 leading-none">
                      Route: {targetDeptKey} · {roleTier}
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="mt-1 border-t border-stone-300 pt-1.5 flex flex-col items-center normal-case">
              <InlineInput
                editable={editable}
                value={block.signatoryName || ""}
                onChange={(v) => onUpdate({ signatoryName: v })}
                onFocus={onSelectBlock}
                placeholder="( Signer Full Name )"
                className="text-[13px] font-bold text-stone-900 leading-tight normal-case text-center tracking-normal"
              />
              <InlineInput
                editable={editable}
                value={block.signatoryTitle || deptCfg.signatoryTitleEn}
                onChange={(v) => onUpdate({ signatoryTitle: v })}
                onFocus={onSelectBlock}
                placeholder="Department Level"
                className="text-[10px] font-medium text-stone-600 leading-tight mt-0.5 normal-case text-center tracking-normal"
              />
            </div>
          </div>
        </div>
      );
    }

    /* ---------- 12. ERP FOOTER TEMPLATES ---------- */
    case "FOOTER":
    case "FOOTER_BLOCK": {
      const variant = block.footerVariant || "ERP_STANDARD";
      const rawLeft = block.footerLeftText ?? block.title ?? "";
      const isDefaultVerificationText =
        !rawLeft ||
        rawLeft ===
          "This document has been digitally authorized and computationally verified within the CV. Batu Emas Group ERP Ecosystem." ||
        rawLeft ===
          "This document is computationally issued and validated. Valid without physical signature." ||
        rawLeft ===
          "This document has been digitally authorized and computationally verified. Legally valid with system verification.";

      const leftVal = isDefaultVerificationText
        ? isApproved
          ? "This document has been digitally authorized and computationally verified. Legally valid with system verification."
          : "This document is computationally issued and validated. Valid without physical signature."
        : rawLeft;

      const rawRight = block.footerRightText ?? block.content ?? "";
      const rightVal =
        !rawRight || rawRight === "OFFICIAL ERP SYSTEM DOCUMENT"
          ? docType
            ? docType.replace(/_/g, " ")
            : "OFFICIAL ERP DOCUMENT"
          : rawRight;
      const rightSubtitle = block.subtitle ?? "OFFICIAL WORKSPACE DOCUMENT";
      const refDisplay = documentCode || documentId || `DOC/ERP/${new Date().getFullYear()}`;

      if (variant === "BANK_PAYMENT") {
        return (
          <div className="w-full pt-3 border-t-2 border-black z-20 bg-white shrink-0">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-3 text-[10px] text-stone-700">
              <div className="space-y-1 flex-1 min-w-0">
                <div className="font-bold text-black uppercase tracking-wide flex items-center gap-1.5">
                  <Landmark className="w-3.5 h-3.5 text-black shrink-0" />
                  <span>OFFICIAL CORPORATE BANK ACCOUNT & PAYMENT INSTRUCTIONS</span>
                </div>
                <InlineInput
                  editable={editable}
                  value={leftVal}
                  onChange={(v) => onUpdate({ footerLeftText: v, title: v })}
                  onFocus={onSelectBlock}
                  placeholder="Bank Details & Account Number..."
                  className="font-bold text-black uppercase tracking-wide text-[10px]"
                />
                <div className="text-[9px] text-stone-500 uppercase tracking-wide leading-tight">
                  Official system registry reference: {refDisplay}. Please include Document Reference on bank transfer receipt.
                </div>
              </div>
              <div className="text-right shrink-0 w-48">
                <InlineInput
                  editable={editable}
                  value={rightVal}
                  onChange={(v) => onUpdate({ footerRightText: v, content: v })}
                  onFocus={onSelectBlock}
                  placeholder="FINANCE CONTROL"
                  className="text-[10px] text-black block font-bold uppercase tracking-wide text-right"
                />
                <div className="text-[9px] text-stone-500 block uppercase tracking-wide">
                  FINANCE & TREASURY CONTROL
                </div>
              </div>
            </div>
          </div>
        );
      }

      if (variant === "ISO_COMPLIANCE") {
        return (
          <div className="w-full pt-3 border-t-2 border-black z-20 bg-white shrink-0">
            <div className="grid grid-cols-3 gap-2 text-[10px] border border-stone-300 bg-stone-50 p-2.5">
              <div>
                <span className="text-stone-500 block uppercase text-[9px] tracking-wide">QUALITY STANDARD</span>
                <span className="font-bold text-black uppercase tracking-wide">ISO 9001:2015 QMS</span>
              </div>
              <div className="text-center border-x border-stone-300 px-2">
                <span className="text-stone-500 block uppercase text-[9px] tracking-wide">CONTROL STATUS</span>
                <InlineInput
                  editable={editable}
                  value={leftVal}
                  onChange={(v) => onUpdate({ footerLeftText: v, title: v })}
                  onFocus={onSelectBlock}
                  className="font-bold text-black uppercase tracking-wide text-center text-[10px]"
                />
              </div>
              <div className="text-right">
                <span className="text-stone-500 block uppercase text-[9px] tracking-wide">DISTRIBUTION</span>
                <InlineInput
                  editable={editable}
                  value={rightVal}
                  onChange={(v) => onUpdate({ footerRightText: v, content: v })}
                  onFocus={onSelectBlock}
                  className="font-bold text-black uppercase tracking-wide text-right text-[10px]"
                />
              </div>
            </div>
          </div>
        );
      }

      if (variant === "CONFIDENTIAL") {
        return (
          <div className="w-full pt-3 border-t-2 border-black z-20 bg-white shrink-0 flex items-center justify-between gap-4 text-[10px]">
            <div className="flex items-center gap-2 text-black flex-1 min-w-0">
              <Lock className="w-3.5 h-3.5 text-black shrink-0" />
              <div className="flex-1 min-w-0">
                <span className="font-bold uppercase tracking-wide block text-black text-[10px] leading-tight mb-0.5">
                  STRICTLY CONFIDENTIAL — INTERNAL CORPORATE USE ONLY
                </span>
                <InlineInput
                  editable={editable}
                  value={leftVal}
                  onChange={(v) => onUpdate({ footerLeftText: v, title: v })}
                  onFocus={onSelectBlock}
                  className="text-stone-500 uppercase tracking-wide text-[9px]"
                />
              </div>
            </div>
            <div className="text-right max-w-[30%] shrink-0 w-48">
              <InlineInput
                editable={editable}
                value={rightVal}
                onChange={(v) => onUpdate({ footerRightText: v, content: v })}
                onFocus={onSelectBlock}
                className="text-right font-bold text-black uppercase tracking-wide text-[10px]"
              />
              <span className="text-[9px] text-stone-500 block uppercase tracking-wide">
                Ref: {refDisplay}
              </span>
            </div>
          </div>
        );
      }

      return (
        <div className="w-full pt-3 border-t-2 border-black z-20 bg-white shrink-0">
          <div className="flex justify-between items-end gap-4">
            <div className="max-w-[70%] flex-1 min-w-0">
              <InlineInput
                editable={editable}
                value={leftVal}
                onChange={(v) => onUpdate({ footerLeftText: v, title: v })}
                onFocus={onSelectBlock}
                className="text-[10px] text-black font-bold uppercase tracking-wide leading-tight mb-1"
              />
              <div className="text-[9px] text-stone-500 uppercase tracking-wide leading-tight">
                Official system registry reference: {refDisplay}.
              </div>
            </div>
            <div className="text-right max-w-[30%] w-56 shrink-0">
              <InlineInput
                editable={editable}
                value={rightVal}
                onChange={(v) => onUpdate({ footerRightText: v, content: v })}
                onFocus={onSelectBlock}
                className="text-[10px] text-black block font-bold uppercase tracking-wide text-right"
              />
              <InlineInput
                editable={editable}
                value={rightSubtitle}
                onChange={(v) => onUpdate({ subtitle: v })}
                onFocus={onSelectBlock}
                className="text-[9px] text-stone-500 block uppercase tracking-wide text-right"
              />
            </div>
          </div>
        </div>
      );
    }

    /* ---------- 13. SECTION DIVIDER ---------- */
    case "DIVIDER":
    case "divider":
      return (
        <div className="py-2">
          <hr className="border-t-2 border-stone-900" />
        </div>
      );

    /* ---------- 14. PHOTO / IMAGE BLOCK ---------- */
    case "IMAGE":
    case "image": {
      const imgUrl = block.mediaData?.imageUrl || "";
      const captionVal = block.mediaData?.caption ?? block.content ?? "";
      const imgHeightPx = block.mediaData?.heightPx || (typeof block.height === "number" ? block.height : undefined);

      return (
        <div className={cn("w-full flex flex-col gap-2", alignClass)}>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handlePhotoUploadChange}
          />

          {imgUrl ? (
            <div className="relative group/img w-full">
              <div className="overflow-hidden rounded-lg border border-stone-200 bg-stone-50/40">
                <img
                  src={imgUrl}
                  alt={captionVal || "Document Photo"}
                  style={{
                    width: "100%",
                    height: imgHeightPx ? `${imgHeightPx}px` : "auto",
                    objectFit: imgHeightPx ? "cover" : "contain",
                  }}
                  className="block w-full select-none"
                />
              </div>

              {editable && isSelected && (
                <div
                  className="absolute bottom-2 right-2 flex items-center gap-1 bg-stone-900/90 backdrop-blur-xs text-white px-2 py-1 rounded-lg shadow-lg text-[10px] font-bold z-20 print:hidden"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="px-2 py-0.5 rounded bg-stone-900 hover:bg-stone-800 text-white flex items-center gap-1 cursor-pointer"
                    title={isId ? "Ganti Foto" : "Replace Photo"}
                  >
                    <Upload className="w-3 h-3" />
                    <span>{isId ? "Ganti Foto" : "Replace"}</span>
                  </button>
                  <span className="w-px h-3.5 bg-stone-700 mx-0.5" />
                  {[
                    { label: "50%", w: 360 },
                    { label: "75%", w: 520 },
                    { label: "100%", w: 680 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() =>
                        onUpdate({
                          width: p.w,
                          mediaData: {
                            ...(block.mediaData || { mediaType: "IMAGE" }),
                            widthPx: p.w,
                          },
                        })
                      }
                      className="px-1.5 py-0.5 rounded hover:bg-stone-800 text-stone-200 hover:text-white cursor-pointer font-mono"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div
              onClick={(e) => {
                e.stopPropagation();
                if (onSelectBlock) onSelectBlock();
                if (editable) photoInputRef.current?.click();
              }}
              className={cn(
                "w-full min-h-[180px] rounded-xl border-2 border-dashed border-stone-300 bg-stone-50 hover:bg-stone-100/80 transition-colors flex flex-col items-center justify-center p-6 text-center gap-2",
                editable ? "cursor-pointer" : "cursor-default"
              )}
            >
              <div className="w-10 h-10 rounded-xl bg-stone-200/80 text-stone-700 flex items-center justify-center">
                <ImageIcon className="w-5 h-5" />
              </div>
              <div className="text-xs font-bold text-stone-800">
                {isId ? "Klik untuk Mengunggah Foto Dokumentasi" : "Click to Upload Documentation Photo"}
              </div>
              <div className="text-[10.5px] text-stone-500 max-w-xs">
                {isId
                  ? "Format JPG, PNG, atau WEBP. Ukuran foto dapat di-resize bebas dengan menarik sudut blok."
                  : "Supports JPG, PNG, WEBP. Freely resize by dragging the block corners."}
              </div>
            </div>
          )}

          {(captionVal || (editable && isSelected)) && (
            <InlineInput
              editable={editable}
              value={captionVal}
              onChange={(v) =>
                onUpdate({
                  content: v,
                  mediaData: {
                    ...(block.mediaData || { mediaType: "IMAGE" }),
                    caption: v,
                  },
                })
              }
              onFocus={onSelectBlock}
              placeholder={
                isId
                  ? "Ketik caption / keterangan foto di sini (opsional)…"
                  : "Type photo caption here (optional)…"
              }
              className={cn("text-[11px] italic text-stone-600 font-medium", alignClass)}
            />
          )}
        </div>
      );
    }

    case "PAGE_BREAK": {
      if (!editable) {
        return <div className="h-0 break-after-page print:break-after-page" aria-hidden="true" />;
      }
      return (
        <div className="py-2 flex items-center gap-3 select-none">
          <div className="flex-1 border-t-2 border-dashed border-stone-300" />
          <span className="px-2.5 py-0.5 rounded-md bg-stone-100 border border-stone-200 text-[10px] font-mono font-bold uppercase tracking-wider text-stone-500 whitespace-nowrap">
            {isId ? "Pemisah Halaman" : "Page Break"}
          </span>
          <div className="flex-1 border-t-2 border-dashed border-stone-300" />
        </div>
      );
    }

    case "COLUMN_BREAK": {
      if (!editable) {
        return <div className="h-0 break-after-column" aria-hidden="true" />;
      }
      return (
        <div className="py-1.5 flex items-center gap-2 select-none" style={{ breakAfter: "column" }}>
          <div className="flex-1 border-t border-dashed border-amber-400" />
          <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-[9.5px] font-mono font-bold uppercase tracking-wider text-amber-800 whitespace-nowrap">
            {isId ? "Pemisah Kolom" : "Column Break"}
          </span>
          <div className="flex-1 border-t border-dashed border-amber-400" />
        </div>
      );
    }

    case "TOC": {
      const maxLevel = block.tocMaxLevel || 3;
      const filteredToc = tocEntries.filter((e) => e.level <= maxLevel);
      return (
        <div className="rounded-lg border border-stone-200 bg-stone-50/70 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-200">
            <InlineInput
              value={block.title || "Table of Contents"}
              onChange={(v) => onUpdate({ title: v })}
              editable={editable}
              onFocus={onSelectBlock}
              placeholder="Table of Contents"
              className="text-sm font-bold uppercase tracking-wider text-stone-900"
            />
            {editable && isSelected && (
              <div
                className="flex items-center gap-1.5 shrink-0 print:hidden"
                data-export-ignore="true"
                onClick={(e) => e.stopPropagation()}
              >
                <select
                  value={maxLevel}
                  onChange={(e) =>
                    onUpdate({ tocMaxLevel: Number(e.target.value) as 1 | 2 | 3 })
                  }
                  className="text-[10px] font-mono font-bold bg-white border border-stone-300 rounded px-1.5 py-0.5 text-stone-700"
                  title="Heading Depth"
                >
                  <option value={1}>H1</option>
                  <option value={2}>H1–H2</option>
                  <option value={3}>H1–H3</option>
                </select>
                {onRefreshToc && (
                  <button
                    type="button"
                    onClick={onRefreshToc}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-stone-900 text-white hover:bg-stone-800 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-2.5 h-2.5" /> Refresh
                  </button>
                )}
              </div>
            )}
          </div>
          {filteredToc.length === 0 ? (
            <p className="text-xs italic text-stone-500">
              Add Heading or titled section blocks to auto-populate the Table of Contents.
            </p>
          ) : (
            <div className="space-y-1.5">
              {filteredToc.map((entry) => (
                <button
                  key={`${entry.blockId}-${entry.title}`}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToBlock?.(entry.blockId);
                  }}
                  style={{ paddingLeft: `${(entry.level - 1) * 14}px` }}
                  className="w-full flex items-baseline gap-2 text-left group hover:bg-stone-100 rounded px-1 py-0.5 cursor-pointer transition-colors"
                >
                  <span
                    className={cn(
                      "text-xs text-stone-800 group-hover:text-stone-950 truncate",
                      entry.level === 1 ? "font-bold" : "font-medium"
                    )}
                  >
                    {entry.title}
                  </span>
                  <span className="flex-1 border-b border-dotted border-stone-300 min-w-[20px]" />
                  <span className="text-[11px] font-mono tabular-nums font-bold text-stone-600 shrink-0">
                    {entry.pageNumber}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      );
    }

    case "EQUATION": {
      return (
        <WordcraftMathView
          latex={block.equationLatex || block.content || ""}
          equationNumber={equationNumber}
          numbered={block.equationNumbered !== false}
          label={block.equationLabel}
          isSelected={editable && isSelected}
          onChangeLatex={
            editable
              ? (next) => onUpdate({ equationLatex: next, content: next })
              : undefined
          }
          onChangeLabel={
            editable
              ? (next) => onUpdate({ equationLabel: next })
              : undefined
          }
          onToggleNumbered={
            editable
              ? (next) => onUpdate({ equationNumbered: next })
              : undefined
          }
        />
      );
    }

    case "TEXT_BOX": {
      const tone = block.textBoxTone || "NEUTRAL";
      const borderStyle = block.textBoxBorderStyle || "SOLID";
      const widthPct = block.textBoxWidthPercent || 100;
      const toneClasses: Record<string, string> = {
        NEUTRAL: "bg-stone-50 border-stone-300 text-stone-900",
        WARNING: "bg-amber-50/70 border-amber-300 text-amber-950",
        ACCENT: "bg-emerald-50/70 border-emerald-300 text-emerald-950",
        INFO: "bg-slate-50 border-slate-300 text-slate-900",
      };
      const borderClasses: Record<string, string> = {
        SOLID: "border",
        DASHED: "border border-dashed",
        DOUBLE: "border-4 border-double",
      };
      return (
        <div
          style={{ width: `${widthPct}%` }}
          className={cn(
            "rounded-lg p-3.5 space-y-1.5 mx-auto",
            toneClasses[tone] || toneClasses.NEUTRAL,
            borderClasses[borderStyle] || borderClasses.SOLID
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <InlineInput
              value={block.title || ""}
              onChange={(v) => onUpdate({ title: v })}
              editable={editable}
              onFocus={onSelectBlock}
              placeholder="Callout Title…"
              className="text-xs font-bold uppercase tracking-wider"
            />
            {editable && isSelected && (
              <div
                className="flex items-center gap-1 shrink-0 print:hidden"
                data-export-ignore="true"
                onClick={(e) => e.stopPropagation()}
              >
                <select
                  value={tone}
                  onChange={(e) =>
                    onUpdate({ textBoxTone: e.target.value as DocBlock["textBoxTone"] })
                  }
                  className="text-[9.5px] font-semibold bg-white border border-stone-300 rounded px-1 py-0.5 text-stone-700"
                >
                  <option value="NEUTRAL">Neutral</option>
                  <option value="INFO">Info</option>
                  <option value="WARNING">Warning</option>
                  <option value="ACCENT">Accent</option>
                </select>
                <select
                  value={borderStyle}
                  onChange={(e) =>
                    onUpdate({
                      textBoxBorderStyle: e.target.value as DocBlock["textBoxBorderStyle"],
                    })
                  }
                  className="text-[9.5px] font-semibold bg-white border border-stone-300 rounded px-1 py-0.5 text-stone-700"
                >
                  <option value="SOLID">Solid</option>
                  <option value="DASHED">Dashed</option>
                  <option value="DOUBLE">Double</option>
                </select>
                <select
                  value={widthPct}
                  onChange={(e) =>
                    onUpdate({ textBoxWidthPercent: Number(e.target.value) })
                  }
                  className="text-[9.5px] font-mono bg-white border border-stone-300 rounded px-1 py-0.5 text-stone-700"
                >
                  <option value={100}>100%</option>
                  <option value={80}>80%</option>
                  <option value={60}>60%</option>
                </select>
              </div>
            )}
          </div>
          <InlineTextarea
            value={block.content || ""}
            onChange={(v) => onUpdate({ content: v })}
            editable={editable}
            onFocus={onSelectBlock}
            placeholder="Write highlighted notes, executive summary, or callout instructions…"
            className="text-xs leading-relaxed"
          />
        </div>
      );
    }

    default:
      return null;
  }
});
