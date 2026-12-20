import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Stamp,
  ArrowRight,
  ShieldCheck,
  FileText,
  Loader2,
  PenTool,
  Droplets,
  Files,
} from "lucide-react";
import { Modal } from "@/shared/ui/Modal";
import { Button } from "@/shared/ui/Button";
import { Select } from "@/shared/ui/Select";
import { useToast } from "@/shared/contexts/ToastContext";
import { useAuth } from "@/shared/contexts/AuthContext";
import { apiFetch } from "@/utils/api";
import { WORKFLOW_SIGNER_OPTIONS } from "@/constants/rbac";
import { cn } from "@/utils/format";
import {
  BatchStampQueueItem,
  StampIntent,
  buildStampStudioUrl,
  resolveStampModeForIntent,
  saveBatchStampQueue,
} from "@/services/documentStampHandoff";
import type { WorkspaceDocument, DocBlock, LayoutPreset } from "@/types/workspace";

export interface TransferToStampModalProps {
  isOpen: boolean;
  onClose: () => void;
  document: WorkspaceDocument | null;
  documents?: WorkspaceDocument[];
  liveContent?: DocBlock[];
  liveTitle?: string;
  livePreset?: LayoutPreset;
  defaultIntent?: StampIntent;
  returnUrl?: string;
  onBeforeTransferSave?: () => Promise<boolean>;
  onSuccessTransfer?: () => void;
  isId?: boolean;
}

const DEFAULT_APPROVER_OPTIONS = WORKFLOW_SIGNER_OPTIONS.filter(
  (o) => !["SUPERVISOR", "MANAGER"].includes(o.value),
);

const INTENT_OPTIONS: Array<{
  value: StampIntent;
  labelId: string;
  labelEn: string;
  descId: string;
  descEn: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    value: "STAMP",
    labelId: "Cap & Stempel",
    labelEn: "Stamp & Seal",
    descId: "Bubuhkan stempel perusahaan atau cap cabang",
    descEn: "Place company or branch stamps onto PDF",
    icon: Stamp,
  },
  {
    value: "SIGN",
    labelId: "Tanda Tangan",
    labelEn: "Sign Document",
    descId: "Buka alat tanda tangan digital langsung",
    descEn: "Launch directly with signature pad tool",
    icon: PenTool,
  },
  {
    value: "WATERMARK",
    labelId: "Watermark",
    labelEn: "Watermark",
    descId: "Tambahkan teks watermark / kerahasiaan",
    descEn: "Apply tiled or diagonal text watermark",
    icon: Droplets,
  },
  {
    value: "APPROVE",
    labelId: "Otorisasi QRSig",
    labelEn: "QRSig Approval",
    descId: "Wajibkan PIN Daily Auth & segel Ed25519",
    descEn: "Require Daily Auth PIN & Ed25519 QRSig",
    icon: ShieldCheck,
  },
];

export const TransferToStampModal: React.FC<TransferToStampModalProps> = ({
  isOpen,
  onClose,
  document: singleDoc,
  documents: batchDocs,
  liveContent,
  liveTitle,
  livePreset,
  defaultIntent = "STAMP",
  returnUrl = "/document-workspace",
  onBeforeTransferSave,
  onSuccessTransfer,
  isId = false,
}) => {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { user } = useAuth();

  const targetDocs = React.useMemo(() => {
    if (Array.isArray(batchDocs) && batchDocs.length > 0) return batchDocs;
    return singleDoc ? [singleDoc] : [];
  }, [batchDocs, singleDoc]);

  const primaryDoc = targetDocs[0] || null;
  const isBatch = targetDocs.length > 1;

  const [intent, setIntent] = useState<StampIntent>(defaultIntent);
  const [requireAuth, setRequireAuth] = useState(defaultIntent === "APPROVE");
  const [targetRole, setTargetRole] = useState(
    primaryDoc?.authorization_role || "FINANCE_MANAGER",
  );
  const [isTransferring, setIsTransferring] = useState(false);
  const [stepLabel, setStepLabel] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setIntent(defaultIntent);
      setRequireAuth(defaultIntent === "APPROVE");
      setTargetRole(primaryDoc?.authorization_role || "FINANCE_MANAGER");
    }
  }, [isOpen, defaultIntent, primaryDoc?.id, primaryDoc?.authorization_role]);

  if (!isOpen || !primaryDoc) return null;

  const displayTitle = isBatch
    ? `${targetDocs.length} Selected Documents`
    : liveTitle || primaryDoc.title;
  const displayPreset = livePreset || primaryDoc.layout_preset || "A4_PORTRAIT";
  const effectiveMode = resolveStampModeForIntent(intent, requireAuth);

  const handleSelectIntent = (nextIntent: StampIntent) => {
    setIntent(nextIntent);
    if (nextIntent === "APPROVE") {
      setRequireAuth(true);
    }
  };

  const handleStartTransfer = async () => {
    setIsTransferring(true);
    setStepLabel(isId ? "Menyimpan perubahan terbaru..." : "Ensuring latest edits are saved...");
    try {
      if (!isBatch && onBeforeTransferSave) {
        const savedOk = await onBeforeTransferSave();
        if (!savedOk) {
          showToast(
            isId
              ? "Gagal menyimpan perubahan dokumen sebelum transfer."
              : "Failed to save latest changes before transfer.",
            "error",
          );
          setIsTransferring(false);
          setStepLabel(null);
          return;
        }
      }

      setStepLabel(
        isId
          ? isBatch
            ? `Menyiapkan PDF untuk ${targetDocs.length} dokumen...`
            : "Merender berkas PDF presisi dokumen..."
          : isBatch
          ? `Preparing PDFs for ${targetDocs.length} documents...`
          : "Rendering precision clean PDF...",
      );

      if (isBatch) {
        const res = await apiFetch(
          "/api/workspace-documents/batch-handoff-stamp",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              documentIds: targetDocs.map((d) => d.id),
              intent,
              mode: effectiveMode,
              targetRole: effectiveMode === "AUTHORIZED" ? targetRole : undefined,
              returnUrl,
            }),
          },
          user?.username,
        );

        if (!res.ok || !Array.isArray(res.data?.data) || res.data.data.length === 0) {
          showToast(res.error || "Failed to prepare batch PDFs for Stamp Studio.", "error");
          setIsTransferring(false);
          setStepLabel(null);
          return;
        }

        const preparedItems: BatchStampQueueItem[] = res.data.data.map((item: any) => ({
          documentId: item.documentId,
          documentCode: item.documentCode,
          title: item.title,
          assetId: item.assetId,
          filename: item.sourcePdfFilename || `${item.documentCode}.pdf`,
          mode: item.mode === "AUTHORIZED" ? "AUTHORIZED" : "DIRECT",
          role: item.targetRole || targetRole || "FINANCE_MANAGER",
          intent,
        }));

        saveBatchStampQueue(preparedItems);
        onSuccessTransfer?.();
        onClose();

        const first = preparedItems[0];
        const targetUrl = buildStampStudioUrl({
          document_id: first.documentId,
          document_code: first.documentCode,
          file_ref: first.assetId,
          file_name: first.filename,
          title: first.title,
          intent,
          mode: first.mode,
          required_approvers: [first.role],
          return_url: returnUrl,
          batch_ids: preparedItems.map((i) => i.documentId),
        });
        navigate(targetUrl);
        showToast(
          isId
            ? `${preparedItems.length} dokumen berhasil dikirim ke antrean Stamp Studio.`
            : `${preparedItems.length} documents shifted to Stamp Studio queue.`,
          "success",
        );
        return;
      }

      saveBatchStampQueue([]);
      const res = await apiFetch(
        `/api/workspace-documents/${primaryDoc.id}/handoff-stamp`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: liveTitle || primaryDoc.title,
            layout_preset: displayPreset,
            content: liveContent && liveContent.length > 0 ? liveContent : undefined,
            intent,
            mode: effectiveMode,
            targetRole:
              effectiveMode === "AUTHORIZED"
                ? targetRole
                : primaryDoc.authorization_role || "FINANCE_MANAGER",
            returnUrl,
          }),
        },
        user?.username,
      );

      if (!res.ok || !res.data?.data) {
        showToast(res.error || "Failed to prepare PDF for Stamp Studio.", "error");
        setIsTransferring(false);
        setStepLabel(null);
        return;
      }

      const payload = res.data.data;
      setStepLabel(isId ? "Membuka Stamp it! Studio..." : "Opening Stamp it! Studio...");

      onSuccessTransfer?.();

      const targetUrl = buildStampStudioUrl({
        document_id: primaryDoc.id,
        document_code: primaryDoc.document_code,
        file_ref: payload.assetId,
        file_name: payload.sourcePdfFilename || `${primaryDoc.document_code}.pdf`,
        title: payload.title || liveTitle || primaryDoc.title,
        intent,
        mode: effectiveMode,
        required_approvers: [
          effectiveMode === "AUTHORIZED"
            ? targetRole
            : primaryDoc.authorization_role || "FINANCE_MANAGER",
        ],
        return_url: payload.returnUrl || returnUrl,
      });

      onClose();
      navigate(targetUrl);
      showToast(
        isId
          ? `Dokumen ${primaryDoc.document_code} berhasil dialihkan ke Stamp Studio.`
          : `Document ${primaryDoc.document_code} shifted to Stamp Studio.`,
        "success",
      );
    } catch (err: any) {
      console.error("[TransferToStamp] Transfer error:", err);
      showToast(err?.message || "Failed to transfer document.", "error");
    } finally {
      setIsTransferring(false);
      setStepLabel(null);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={isTransferring ? () => {} : onClose}
      maxWidth="md"
      title={
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-stone-900 text-white flex items-center justify-center shrink-0">
            {isBatch ? <Files className="w-4 h-4" /> : <Stamp className="w-4 h-4" />}
          </div>
          <div>
            <h3 className="text-sm font-bold text-stone-900 leading-tight">
              {isBatch
                ? isId
                  ? `Kirim ${targetDocs.length} Dokumen ke Stamp it! Studio`
                  : `Batch Shift (${targetDocs.length}) to Stamp it! Studio`
                : isId
                ? "Peralihan ke Stamp it! Studio"
                : "Shift to Stamp it! Studio"}
            </h3>
            <p className="text-[11px] text-stone-500 font-mono">
              {isBatch
                ? targetDocs.map((d) => d.document_code).slice(0, 3).join(", ") +
                  (targetDocs.length > 3 ? ` +${targetDocs.length - 3}` : "")
                : `${primaryDoc.document_code} · ${displayPreset}`}
            </p>
          </div>
        </div>
      }
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isTransferring}
            onClick={onClose}
          >
            {isId ? "Batal" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            isLoading={isTransferring}
            onClick={handleStartTransfer}
            icon={<ArrowRight className="w-3.5 h-3.5" />}
          >
            {isId ? "Buka di Stamp Studio" : "Open in Stamp Studio"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-xs text-stone-700">
        {/* Source Document Context Card */}
        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono font-bold text-stone-500 uppercase tracking-wider">
              {isBatch
                ? isId
                  ? "Antrean Dokumen Batch"
                  : "Batch Document Queue"
                : isId
                ? "Dokumen Sumber Workspace"
                : "Source Workspace Document"}
            </span>
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-white border border-stone-200 text-stone-700">
              {isBatch
                ? `${targetDocs.length} PDF`
                : `v${primaryDoc.current_version || primaryDoc.version || 1}`}
            </span>
          </div>
          <div className="font-bold text-stone-900 text-xs sm:text-sm line-clamp-2">
            {displayTitle}
          </div>
          {isBatch ? (
            <div className="flex flex-wrap gap-1 pt-1">
              {targetDocs.map((d) => (
                <span
                  key={d.id}
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white border border-stone-200 text-stone-700"
                >
                  {d.document_code}
                </span>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[11px] text-stone-500 flex-wrap">
              <span>{primaryDoc.document_type}</span>
              <span>·</span>
              <span>{primaryDoc.department}</span>
              <span>·</span>
              <span>{displayPreset}</span>
            </div>
          )}
        </div>

        {/* Stamp Intent Picker */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-stone-500">
            {isId ? "Pilih Tujuan Stamp Studio" : "Select Studio Intent"}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {INTENT_OPTIONS.map((opt) => {
              const IconComp = opt.icon;
              const active = intent === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleSelectIntent(opt.value)}
                  className={cn(
                    "p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-start gap-2",
                    active
                      ? "bg-stone-900 text-white border-stone-900 shadow-2xs"
                      : "bg-white text-stone-800 border-stone-200 hover:border-stone-400",
                  )}
                >
                  <IconComp
                    className={cn(
                      "w-4 h-4 shrink-0 mt-0.5",
                      active ? "text-amber-300" : "text-stone-500",
                    )}
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold leading-tight">
                      {isId ? opt.labelId : opt.labelEn}
                    </div>
                    <div
                      className={cn(
                        "text-[10px] leading-snug mt-0.5",
                        active ? "text-stone-300" : "text-stone-500",
                      )}
                    >
                      {isId ? opt.descId : opt.descEn}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Informational Notice */}
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-sky-50/70 border border-sky-200 text-sky-900 text-[11px]">
          <FileText className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            {isId
              ? "Sistem akan merender PDF bersih dari dokumen ini secara otomatis, menandai status PENDING_STAMP, dan membuka Stamp it! Studio."
              : "Clean PDFs will be rendered and queued automatically, marking workspace status as PENDING_STAMP while keeping full back-navigation."}
          </div>
        </div>

        {/* Stamping Mode Checkbox */}
        <div className="p-3.5 rounded-xl border border-stone-200 bg-white space-y-3">
          <label className="flex items-start gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={effectiveMode === "AUTHORIZED"}
              disabled={intent === "APPROVE"}
              onChange={(e) => setRequireAuth(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-stone-300 text-stone-900 focus:ring-stone-900 focus:ring-offset-0 cursor-pointer disabled:opacity-60"
            />
            <div className="min-w-0 flex-1">
              <span className="text-xs font-bold text-stone-900 block leading-tight">
                {isId
                  ? "Wajibkan Otorisasi QRSig (Tipe 2)"
                  : "Require QRSig Authorization (Type 2)"}
              </span>
              <span className="text-[11px] text-stone-500 block mt-0.5 leading-snug">
                {effectiveMode === "AUTHORIZED"
                  ? isId
                    ? "Dokumen akan diproses sebagai Draft Grayscale dan memerlukan Daily PIN pejabat otorisasi sebelum segel warna & token Ed25519 QRSig dibubuhkan."
                    : "Draft will render in Grayscale and require Daily Auth PIN approval from the selected role before the final color seal and Ed25519 token are stamped."
                  : isId
                    ? "Direct Stamp (Tipe 1): Stempel dapat langsung diunduh dan posisi dapat diedit ulang sewaktu-waktu."
                    : "Direct Stamp (Type 1): Instant export with fully re-editable stamp placements."}
              </span>
            </div>
          </label>

          {effectiveMode === "AUTHORIZED" && (
            <div className="pt-2 border-t border-stone-100">
              <Select
                label={isId ? "Pejabat Target Otorisasi" : "Target Authorizer Role"}
                value={targetRole}
                onChange={(e) => setTargetRole(e.target.value)}
                className="py-1 text-xs"
              >
                {DEFAULT_APPROVER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>

        {/* Live Transfer Status Spinner */}
        {isTransferring && (
          <div className="p-3 rounded-xl bg-stone-100 border border-stone-200 flex items-center gap-2.5 text-stone-700 font-medium">
            <Loader2 className="w-4 h-4 animate-spin text-stone-900" />
            <span className="text-xs">{stepLabel}</span>
          </div>
        )}
      </div>
    </Modal>
  );
};
