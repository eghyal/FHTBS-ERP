import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Stamp,
  Upload,
  Download,
  ShieldCheck,
  Send,
  Save,
  Layers,
  Trash2,
  Copy,
  CheckCircle2,
  AlertTriangle,
  Search,
  RotateCcw,
  Eye,
  EyeOff,
  FilePlus2,
  LayoutGrid,
  Maximize2,
  Minimize2,
  ArrowUp,
  ArrowDown,
  SlidersHorizontal,
  PenTool,
  Type as TypeIcon,
  Droplets,
  Lock,
  Unlock,
  CopyPlus,
  Edit3,
  FileText,
} from "lucide-react";
import { cn } from "@/utils/format";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { WORKFLOW_SIGNER_OPTIONS } from "@/constants/rbac";
import { ConfirmModal } from "@/shared/components/ConfirmModal";
import { AuthorizeDocModal } from "@/shared/erp/AuthorizeDocModal";
import { QrSigStampCard } from "@/shared/components/QrSigBadge";
import {
  Button,
  Card,
  Badge,
  Modal,
  Input,
  Select,
  Textarea,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
  TableSkeletonRows,
} from "@/shared/ui/index";
import { PdfStampCanvas } from "@/features/workspace/components/stamp/PdfStampCanvas";
import {
  CustomStampWorkshop,
  type SavedCustomStampRecord,
} from "@/features/workspace/components/stamp/CustomStampWorkshop";
import {
  FloatingTemplateWindow,
  type StampTemplatePayload,
} from "@/features/workspace/components/stamp/FloatingTemplateWindow";
import { SignaturePadModal } from "@/features/workspace/components/stamp/SignaturePadModal";
import { DynamicTextStampModal } from "@/features/workspace/components/stamp/DynamicTextStampModal";
import { WatermarkStudioModal } from "@/features/workspace/components/stamp/WatermarkStudioModal";
import { LivePdfPreviewModal } from "@/features/workspace/components/stamp/LivePdfPreviewModal";
import {
  AlignmentQuickGrid,
  PageTargetControl,
} from "@/features/workspace/components/stamp/PageTargetControl";
import {
  describePageTarget,
  resolveEffectivePageTargetMode,
} from "@/utils/stampPlacementUtils";
import {
  getPngAspectRatioFromDataUrl,
  type PageTargetMode,
  type StampPlacementItem,
} from "@/utils/stampConverter";
import {
  clearBatchStampQueue,
  parseStampStudioQuery,
  readBatchStampQueue,
  type BatchStampQueueItem,
  type StampIntent,
} from "@/services/documentStampHandoff";

interface StampedDocumentRecord {
  id: string;
  document_code: string;
  title: string;
  stamp_type: "DIRECT" | "AUTHORIZED";
  status: "DIRECT_COMPLETED" | "DRAFT" | "PENDING_APPROVAL" | "REVISION_REQUIRED" | "APPROVED";
  source_pdf_asset_id: string;
  source_pdf_filename?: string;
  final_pdf_asset_id?: string | null;
  source_pdf_url?: string | null;
  final_pdf_url?: string | null;
  page_count: number;
  placements: StampPlacementItem[];
  target_auth_role: string;
  target_auth_dept: string;
  created_by_username: string;
  created_by_name: string;
  approved_by_username?: string | null;
  approved_by_name?: string | null;
  approved_by_role?: string | null;
  approved_at?: string | null;
  revision_note?: string | null;
  qrsig_token?: string | null;
  qrsig_kid?: string | null;
  escalated_to?: string | null;
  can_current_user_approve?: boolean;
  source_workspace_doc_id?: string | null;
  source_workspace_doc_code?: string | null;
  created_at: string;
  updated_at: string;
}

const DEFAULT_ROLE_OPTIONS = WORKFLOW_SIGNER_OPTIONS.filter(
  (o) => !["SUPERVISOR", "MANAGER"].includes(o.value),
);

function getStatusBadge(doc: Pick<StampedDocumentRecord, "status">) {
  switch (doc.status) {
    case "APPROVED":
      return <Badge variant="success" size="sm">QRSig Approved</Badge>;
    case "DIRECT_COMPLETED":
      return <Badge variant="success" size="sm">Direct Stamped</Badge>;
    case "PENDING_APPROVAL":
      return <Badge variant="warning" size="sm">Pending Approval</Badge>;
    case "REVISION_REQUIRED":
      return <Badge variant="danger" size="sm">Revision</Badge>;
    default:
      return <Badge variant="neutral" size="sm">Draft</Badge>;
  }
}

export default function StampItPage() {
  const { user, token } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Top-level Studio Workspace Tabs
  const [activeTab, setActiveTab] = useState<"STUDIO" | "TEMPLATES" | "QUEUE">("STUDIO");
  // Left Rail: strictly ONLY 2 tabs ("STAMP" & "LAYER")
  const [railTab, setRailTab] = useState<"STAMP" | "LAYER">("STAMP");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [floatingPaletteOpen, setFloatingPaletteOpen] = useState(true);

  const [savedStamps, setSavedStamps] = useState<SavedCustomStampRecord[]>([]);
  const [loadingSavedStamps, setLoadingSavedStamps] = useState(false);

  const [documents, setDocuments] = useState<StampedDocumentRecord[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [queueFilter, setQueueFilter] = useState<
    "ALL" | "ACTION_REQUIRED" | "PENDING" | "DRAFTS" | "APPROVED" | "DIRECT"
  >("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceContainerRef = useRef<HTMLDivElement | null>(null);

  const [editingDoc, setEditingDoc] = useState<StampedDocumentRecord | null>(null);
  const [sourceWorkspaceDocId, setSourceWorkspaceDocId] = useState<string | null>(null);
  const [sourceWorkspaceDocCode, setSourceWorkspaceDocCode] = useState<string | null>(null);
  const [stampIntent, setStampIntent] = useState<StampIntent | null>(null);
  const [returnUrl, setReturnUrl] = useState<string>("/document-workspace");
  const [batchQueue, setBatchQueue] = useState<BatchStampQueueItem[]>([]);
  const [completedBatchIds, setCompletedBatchIds] = useState<string[]>([]);
  const [docTitle, setDocTitle] = useState("");
  const [stampType, setStampType] = useState<"DIRECT" | "AUTHORIZED">("DIRECT");
  const [targetAuthRole, setTargetAuthRole] = useState<string>("FINANCE_MANAGER");
  const [sourcePdfAssetId, setSourcePdfAssetId] = useState<string | null>(null);
  const [sourcePdfFilename, setSourcePdfFilename] = useState<string>("");
  const [pdfSource, setPdfSource] = useState<ArrayBuffer | string | null>(null);
  const [pageCount, setPageCount] = useState<number>(1);
  const [pageAspectRatio, setPageAspectRatio] = useState<number>(595 / 842);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [placements, setPlacements] = useState<StampPlacementItem[]>([]);
  const [selectedPlacementId, setSelectedPlacementId] = useState<string | null>(null);

  // Undo / Redo Studio History
  const [undoPast, setUndoPast] = useState<StampPlacementItem[][]>([]);
  const [redoFuture, setRedoFuture] = useState<StampPlacementItem[][]>([]);
  const placementsRef = useRef<StampPlacementItem[]>(placements);
  placementsRef.current = placements;

  // Canvas Studio Aids & Stirling-PDF Modals
  const [showGrid, setShowGrid] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [dynamicTextModalOpen, setDynamicTextModalOpen] = useState(false);
  const [watermarkModalOpen, setWatermarkModalOpen] = useState(false);
  const [livePreviewOpen, setLivePreviewOpen] = useState(false);
  const [cloningRevision, setCloningRevision] = useState(false);

  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [submittingDoc, setSubmittingDoc] = useState(false);

  const [authModalDoc, setAuthModalDoc] = useState<StampedDocumentRecord | null>(null);
  const [authorizing, setAuthorizing] = useState(false);

  const [reviseModalDoc, setReviseModalDoc] = useState<StampedDocumentRecord | null>(null);
  const [revisionNote, setRevisionNote] = useState("");
  const [revising, setRevising] = useState(false);

  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<StampedDocumentRecord | null>(null);

  const authHeaders = useMemo(() => {
    const h: Record<string, string> = {};
    if (token) h.Authorization = `Bearer ${token}`;
    if (user?.username) {
      h["remote-user"] = user.username;
      h["x-user-email"] = user.username;
    }
    return h;
  }, [token, user?.username]);

  const fetchCustomStamps = useCallback(async () => {
    try {
      setLoadingSavedStamps(true);
      const res = await apiFetch("/api/stamps/custom", {}, user?.username);
      if (res.ok) setSavedStamps(res.data?.data || []);
    } finally {
      setLoadingSavedStamps(false);
    }
  }, [user?.username]);

  const fetchDocuments = useCallback(async () => {
    try {
      setLoadingDocs(true);
      const res = await apiFetch("/api/stamps/documents", {}, user?.username);
      if (res.ok) setDocuments(res.data?.data || []);
    } finally {
      setLoadingDocs(false);
    }
  }, [user?.username]);

  useEffect(() => {
    fetchCustomStamps();
    fetchDocuments();
  }, [fetchCustomStamps, fetchDocuments]);

  const loadDocumentIntoStudio = useCallback(
    async (docId: string) => {
      try {
        const res = await apiFetch(`/api/stamps/documents/${docId}`, {}, user?.username);
        if (!res.ok || !res.data?.data) {
          showToast(res.error || "Unable to open stamped document.", "error");
          return;
        }
        const doc: StampedDocumentRecord = res.data.data;
        setEditingDoc(doc);
        setSourceWorkspaceDocId(doc.source_workspace_doc_id || null);
        setSourceWorkspaceDocCode(doc.source_workspace_doc_code || null);
        setDocTitle(doc.title);
        setStampType(doc.stamp_type);
        setTargetAuthRole(doc.target_auth_role || "FINANCE_MANAGER");
        setSourcePdfAssetId(doc.source_pdf_asset_id);
        setSourcePdfFilename(doc.source_pdf_filename || `${doc.document_code}.pdf`);
        setPageCount(doc.page_count || 1);
        setCurrentPage(1);
        const loadedPlacements = Array.isArray(doc.placements) ? doc.placements : [];
        setPlacements(loadedPlacements);
        setUndoPast([]);
        setRedoFuture([]);
        setSelectedPlacementId(loadedPlacements[0]?.id || null);

        const pdfUrl =
          doc.status === "APPROVED" && doc.final_pdf_url
            ? doc.final_pdf_url
            : doc.source_pdf_url || `/api/media/${doc.source_pdf_asset_id}`;
        const resp = await fetch(pdfUrl, {
          credentials: "same-origin",
          headers: authHeaders,
        });
        if (resp.ok) {
          setPdfSource(await resp.arrayBuffer());
        } else {
          setPdfSource(pdfUrl);
        }
        setActiveTab("STUDIO");
      } catch (err) {
        console.error("[StampIt] Failed loading doc into studio:", err);
        showToast("Failed to load PDF document.", "error");
      }
    },
    [user?.username, authHeaders, showToast],
  );

  const loadBatchItemIntoStudio = useCallback(
    (item: BatchStampQueueItem) => {
      setEditingDoc(null);
      setSourceWorkspaceDocId(item.documentId);
      setSourceWorkspaceDocCode(item.documentCode);
      setSourcePdfAssetId(item.assetId);
      setPdfSource(`/api/media/${item.assetId}`);
      setSourcePdfFilename(item.filename || `${item.documentCode}.pdf`);
      setDocTitle(item.title);
      setStampType(item.mode);
      setTargetAuthRole(item.role || "FINANCE_MANAGER");
      setStampIntent(item.intent);
      setCurrentPage(1);
      setPlacements([]);
      setUndoPast([]);
      setRedoFuture([]);
      setSelectedPlacementId(null);
      setActiveTab("STUDIO");
    },
    [],
  );

  useEffect(() => {
    const parsed = parseStampStudioQuery(searchParams);
    if (parsed.docIdParam) {
      if (parsed.returnUrl) setReturnUrl(parsed.returnUrl);
      if (parsed.intent) setStampIntent(parsed.intent);
      loadDocumentIntoStudio(parsed.docIdParam);
      setSearchParams({}, { replace: true });
      return;
    }

    if (parsed.workspaceDocId || parsed.assetId || parsed.title) {
      if (parsed.workspaceDocId) setSourceWorkspaceDocId(parsed.workspaceDocId);
      if (parsed.workspaceDocCode) setSourceWorkspaceDocCode(parsed.workspaceDocCode);
      if (parsed.assetId) {
        setSourcePdfAssetId(parsed.assetId);
        setPdfSource(`/api/media/${parsed.assetId}`);
      }
      if (parsed.filename) setSourcePdfFilename(parsed.filename);
      if (parsed.title) setDocTitle(parsed.title);
      if (parsed.mode) setStampType(parsed.mode);
      if (parsed.role) setTargetAuthRole(parsed.role);
      if (parsed.intent) setStampIntent(parsed.intent);
      if (parsed.returnUrl) setReturnUrl(parsed.returnUrl);

      if (parsed.batchIds.length > 1) {
        const queued = readBatchStampQueue().filter((q) =>
          parsed.batchIds.includes(q.documentId),
        );
        if (queued.length > 1) {
          setBatchQueue(queued);
          setCompletedBatchIds([]);
        }
      }

      setActiveTab("STUDIO");
      if (parsed.intent === "SIGN") setSignatureModalOpen(true);
      else if (parsed.intent === "WATERMARK") setWatermarkModalOpen(true);

      showToast(
        parsed.workspaceDocCode
          ? `Workspace document ${parsed.workspaceDocCode} loaded into Stamp Studio.`
          : parsed.title
            ? `${parsed.title} ready in Stamp Studio.`
            : "Document loaded into Stamp Studio.",
        "info",
      );
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, loadDocumentIntoStudio, showToast]);

  const resetStudio = () => {
    setEditingDoc(null);
    setSourceWorkspaceDocId(null);
    setSourceWorkspaceDocCode(null);
    setStampIntent(null);
    setReturnUrl("/document-workspace");
    setBatchQueue([]);
    setCompletedBatchIds([]);
    clearBatchStampQueue();
    setDocTitle("");
    setStampType("DIRECT");
    setTargetAuthRole("FINANCE_MANAGER");
    setSourcePdfAssetId(null);
    setSourcePdfFilename("");
    setPdfSource(null);
    setPageCount(1);
    setPageAspectRatio(595 / 842);
    setCurrentPage(1);
    setPlacements([]);
    setUndoPast([]);
    setRedoFuture([]);
    setSelectedPlacementId(null);
    setRailTab("STAMP");
    setFloatingPaletteOpen(true);
  };

  const processSelectedPdfFile = useCallback(
    async (file: File) => {
      if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
        showToast("Only PDF files (.pdf) are supported.", "error");
        return;
      }
      if (file.size > 12 * 1024 * 1024) {
        showToast("Maximum PDF file size is 12 MB.", "error");
        return;
      }

      try {
        setUploadingPdf(true);
        const localBuf = await file.arrayBuffer();
        const formData = new FormData();
        formData.append("file", file);

        const uploadRes = await fetch("/api/stamps/upload-pdf", {
          method: "POST",
          credentials: "same-origin",
          headers: authHeaders,
          body: formData,
        });
        const json = await uploadRes.json().catch(() => ({}));
        if (!uploadRes.ok || !json?.assetId) {
          showToast(json?.error || "Failed to upload PDF.", "error");
          return;
        }

        setEditingDoc(null);
        setSourcePdfAssetId(json.assetId);
        setSourcePdfFilename(file.name);
        if (!docTitle.trim()) {
          setDocTitle(file.name.replace(/\.pdf$/i, ""));
        }
        setPdfSource(localBuf);
        setCurrentPage(1);
        setPlacements([]);
        setUndoPast([]);
        setRedoFuture([]);
        setSelectedPlacementId(null);
        setFloatingPaletteOpen(true);
        showToast(`PDF "${file.name}" ready for stamping.`, "success");
      } catch (err) {
        console.error("[StampIt] Upload PDF error:", err);
        showToast("Failed to upload PDF file.", "error");
      } finally {
        setUploadingPdf(false);
      }
    },
    [authHeaders, docTitle, showToast],
  );

  const handlePdfInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) processSelectedPdfFile(file);
  };

  const handleSaveCustomStamp = async (payload: {
    name: string;
    processed_data_url: string;
    ink_color: string;
    opacity: number;
    bg_threshold: number;
    distress_level: number;
  }) => {
    const res = await apiFetch(
      "/api/stamps/custom",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      user?.username,
    );
    if (res.ok) {
      showToast(`Saved "${payload.name}" to Saved Stamps.`, "success");
      await fetchCustomStamps();
    } else {
      showToast(res.error || "Failed to save custom stamp.", "error");
    }
  };

  const handleDeleteCustomStamp = async (id: string) => {
    const res = await apiFetch(`/api/stamps/custom/${id}`, { method: "DELETE" }, user?.username);
    if (res.ok) {
      showToast("Saved template deleted.", "success");
      setSavedStamps((prev) => prev.filter((s) => s.id !== id));
    } else {
      showToast(res.error || "Unable to delete stamp.", "error");
    }
  };

  const pushUndoSnapshot = useCallback((snapshot?: StampPlacementItem[]) => {
    const base = snapshot || placementsRef.current;
    setUndoPast((past) => [...past.slice(-39), base]);
    setRedoFuture([]);
  }, []);

  const handleUndo = useCallback(() => {
    setUndoPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setRedoFuture((future) => [placementsRef.current, ...future.slice(0, 39)]);
      setPlacements(previous);
      if (selectedPlacementId && !previous.some((p) => p.id === selectedPlacementId)) {
        setSelectedPlacementId(previous[0]?.id || null);
      }
      return past.slice(0, -1);
    });
  }, [selectedPlacementId]);

  const handleRedo = useCallback(() => {
    setRedoFuture((future) => {
      if (future.length === 0) return future;
      const [next, ...rest] = future;
      setUndoPast((past) => [...past.slice(-39), placementsRef.current]);
      setPlacements(next);
      return rest;
    });
  }, []);

  // Supports drag-and-drop, click-to-place, Signature Pad, Dynamic Text, and Watermark placement
  const handlePlaceStamp = useCallback(
    (
      stamp: StampTemplatePayload,
      dropCoords?: { xCenterPct: number; yCenterPct: number },
      overrides?: {
        rotation?: number;
        pageTargetMode?: PageTargetMode;
        pageRangeSpec?: string;
      },
    ) => {
      if (!sourcePdfAssetId) {
        showToast("Upload or drop a PDF document first.", "warning");
        return;
      }

      const isAuthMode = stampType === "AUTHORIZED";
      const isSignature = stamp.elementCategory === "SIGNATURE";
      const isWatermark = stamp.elementCategory === "WATERMARK";
      const rawAspect =
        getPngAspectRatioFromDataUrl(stamp.imageDataUrl) ?? stamp.aspectRatio;
      const imgAspect = Math.max(0.15, Math.min(8, Number(rawAspect) || 1.6));
      const safePageAspect = Math.max(0.25, Math.min(4, pageAspectRatio || 595 / 842));

      let widthPct: number;
      let heightPct: number;
      if (isAuthMode) {
        widthPct = 0.27;
        const baseAspectH = (widthPct * safePageAspect) / Math.max(0.3, imgAspect);
        heightPct = Math.max(0.12, Math.min(0.45, baseAspectH + 0.048));
      } else if (isWatermark) {
        widthPct = stamp.watermarkMeta?.mode === "TILED" ? 0.26 : 0.62;
        heightPct = (widthPct * safePageAspect) / imgAspect;
        if (heightPct > 0.45) {
          heightPct = 0.45;
          widthPct = Math.max(0.1, Math.min(0.75, (heightPct * imgAspect) / safePageAspect));
          heightPct = (widthPct * safePageAspect) / imgAspect;
        }
      } else {
        widthPct = isSignature ? 0.22 : imgAspect < 1.25 ? 0.19 : 0.24;
        heightPct = (widthPct * safePageAspect) / imgAspect;
        if (heightPct > 0.36) {
          heightPct = 0.36;
          widthPct = Math.max(0.05, Math.min(0.45, (heightPct * imgAspect) / safePageAspect));
          heightPct = (widthPct * safePageAspect) / imgAspect;
        } else if (heightPct < 0.05) {
          heightPct = 0.05;
          widthPct = Math.max(0.05, Math.min(0.42, (heightPct * imgAspect) / safePageAspect));
          heightPct = (widthPct * safePageAspect) / imgAspect;
        }
      }

      const defaultCenter = isWatermark && !dropCoords;
      const xPct = dropCoords
        ? Math.max(0, Math.min(1 - widthPct, dropCoords.xCenterPct - widthPct / 2))
        : defaultCenter
          ? Math.max(0, 0.5 - widthPct / 2)
          : Math.max(0, 0.94 - widthPct);
      const yPct = dropCoords
        ? Math.max(0, Math.min(1 - heightPct, dropCoords.yCenterPct - heightPct / 2))
        : defaultCenter
          ? Math.max(0, 0.5 - heightPct / 2)
          : Math.max(0, Math.min(1 - heightPct, 0.72 + (placementsRef.current.length % 3) * 0.03));

      const targetMode: PageTargetMode =
        overrides?.pageTargetMode || (pageCount > 1 && !isSignature ? "ALL" : "SINGLE");

      const newId = `PLC-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const newItem: StampPlacementItem = {
        id: newId,
        stampId: stamp.stampId,
        stampName: stamp.stampName,
        stampKind: stamp.stampKind,
        elementCategory: stamp.elementCategory || "STAMP",
        imageDataUrl: stamp.imageDataUrl,
        inkColor: stamp.inkColor,
        xPct,
        yPct,
        widthPct,
        heightPct,
        rotation: overrides?.rotation ?? (isAuthMode || isSignature ? 0 : -6),
        opacity: stamp.opacity || 0.9,
        flipX: false,
        flipY: false,
        pageNumber: currentPage,
        applyToAll: targetMode === "ALL",
        pageTargetMode: targetMode,
        pageRangeSpec: overrides?.pageRangeSpec,
        tokenTemplate: stamp.tokenTemplate,
        dynamicMeta: stamp.dynamicMeta,
        watermarkMeta: stamp.watermarkMeta,
      };

      pushUndoSnapshot();
      setPlacements((prev) => [...prev, newItem]);
      setSelectedPlacementId(newId);
    },
    [sourcePdfAssetId, stampType, pageAspectRatio, currentPage, pageCount, pushUndoSnapshot, showToast],
  );

  const handleUpdatePlacement = useCallback(
    (
      id: string,
      patch: Partial<StampPlacementItem>,
      options?: { recordHistory?: boolean },
    ) => {
      if (options?.recordHistory !== false) {
        pushUndoSnapshot();
      }
      setPlacements((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    },
    [pushUndoSnapshot],
  );

  const handleDeletePlacement = useCallback(
    (id: string) => {
      const target = placementsRef.current.find((p) => p.id === id);
      if (target?.locked) {
        showToast("Unlock layer before deleting.", "warning");
        return;
      }
      pushUndoSnapshot();
      setPlacements((prev) => prev.filter((p) => p.id !== id));
      setSelectedPlacementId((prev) => (prev === id ? null : prev));
    },
    [pushUndoSnapshot, showToast],
  );

  const handleDuplicatePlacement = useCallback(
    (id: string) => {
      const target = placementsRef.current.find((p) => p.id === id);
      if (!target) return;
      pushUndoSnapshot();
      const dup: StampPlacementItem = {
        ...target,
        locked: false,
        id: `PLC-${Date.now()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
        xPct: Math.min(0.84, target.xPct + 0.04),
        yPct: Math.min(0.84, target.yPct + 0.04),
      };
      setPlacements((prev) => [...prev, dup]);
      setSelectedPlacementId(dup.id);
    },
    [pushUndoSnapshot],
  );

  const handleReorderPlacement = useCallback(
    (id: string, direction: "forward" | "backward") => {
      const idx = placementsRef.current.findIndex((p) => p.id === id);
      if (idx === -1) return;
      const swapIdx = direction === "forward" ? idx + 1 : idx - 1;
      if (swapIdx < 0 || swapIdx >= placementsRef.current.length) return;
      pushUndoSnapshot();
      setPlacements((prev) => {
        const copy = [...prev];
        const [item] = copy.splice(idx, 1);
        copy.splice(swapIdx, 0, item);
        return copy;
      });
    },
    [pushUndoSnapshot],
  );

  const downloadPdfById = async (docId: string, filenameBase: string) => {
    try {
      const resp = await fetch(`/api/stamps/documents/${docId}/download`, {
        credentials: "same-origin",
        headers: authHeaders,
      });
      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        showToast(errJson?.error || "Failed to download PDF.", "error");
        return;
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${filenameBase}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      showToast("Failed to download PDF.", "error");
    }
  };

  const handleCloneRevision = async (docToClone: StampedDocumentRecord) => {
    try {
      setCloningRevision(true);
      const res = await apiFetch(
        `/api/stamps/documents/${docToClone.id}/clone-revision`,
        { method: "POST" },
        user?.username,
      );
      if (!res.ok || !res.data?.data) {
        showToast(res.error || "Failed to create revision copy.", "error");
        return;
      }
      const cloned: StampedDocumentRecord = res.data.data;
      showToast(`Created editable revision draft ${cloned.document_code}.`, "success");
      await fetchDocuments();
      await loadDocumentIntoStudio(cloned.id);
    } finally {
      setCloningRevision(false);
    }
  };

  const handleSubmitDocument = async (opts: {
    submitForApproval?: boolean;
    saveAsDraft?: boolean;
    downloadAfter?: boolean;
  }) => {
    if (!sourcePdfAssetId) {
      showToast("Upload a PDF file first.", "warning");
      return;
    }
    if (placements.length === 0) {
      showToast("Place at least one stamp, signature, or watermark onto the PDF.", "warning");
      return;
    }
    const cleanTitle =
      docTitle.trim() || sourcePdfFilename.replace(/\.pdf$/i, "") || "Stamped Document";
    const submitForApproval = Boolean(opts.submitForApproval);
    const saveAsDraft = Boolean(opts.saveAsDraft);

    try {
      setSubmittingDoc(true);

      // Update existing Draft, Revision, Direct Completed, or Pending Approval document in-place
      if (
        editingDoc &&
        ["DRAFT", "REVISION_REQUIRED", "DIRECT_COMPLETED", "PENDING_APPROVAL"].includes(
          editingDoc.status,
        )
      ) {
        const res = await apiFetch(
          `/api/stamps/documents/${editingDoc.id}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: cleanTitle,
              stamp_type: ["DRAFT", "REVISION_REQUIRED"].includes(editingDoc.status)
                ? stampType
                : undefined,
              placements,
              target_auth_role: targetAuthRole,
              submit_for_approval: submitForApproval,
              save_as_draft: saveAsDraft,
              finalize_direct: stampType === "DIRECT" && !saveAsDraft,
            }),
          },
          user?.username,
        );
        if (!res.ok || !res.data?.data) {
          showToast(res.error || "Failed to update stamped document.", "error");
          return;
        }
        const updated: StampedDocumentRecord = res.data.data;
        setEditingDoc(updated);
        await fetchDocuments();

        if (saveAsDraft) {
          showToast(`Saved draft ${updated.document_code}.`, "success");
        } else if (updated.status === "DIRECT_COMPLETED") {
          showToast(`Updated & re-stamped ${updated.document_code}.`, "success");
          if (opts.downloadAfter) {
            await downloadPdfById(updated.id, `${updated.document_code}_STAMPED`);
          }
        } else if (submitForApproval) {
          showToast(`Submitted ${updated.document_code} for approval.`, "success");
        } else if (updated.status === "PENDING_APPROVAL") {
          showToast(`Updated placements for ${updated.document_code}.`, "success");
        } else {
          showToast(`Saved draft ${updated.document_code}.`, "success");
        }
        return;
      }

      const res = await apiFetch(
        "/api/stamps/documents",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: cleanTitle,
            stamp_type: stampType,
            submit_for_approval: stampType === "AUTHORIZED" ? submitForApproval : false,
            save_as_draft: saveAsDraft,
            source_pdf_asset_id: sourcePdfAssetId,
            source_pdf_filename: sourcePdfFilename || "document.pdf",
            page_count: pageCount,
            placements,
            target_auth_role: targetAuthRole,
            source_workspace_doc_id: sourceWorkspaceDocId || undefined,
            source_workspace_doc_code: sourceWorkspaceDocCode || undefined,
          }),
        },
        user?.username,
      );

      if (!res.ok || !res.data?.data) {
        showToast(res.error || "Failed to save document.", "error");
        return;
      }

      const created: StampedDocumentRecord = res.data.data;
      setEditingDoc(created);
      if (sourceWorkspaceDocId) {
        setCompletedBatchIds((prev) =>
          prev.includes(sourceWorkspaceDocId) ? prev : [...prev, sourceWorkspaceDocId],
        );
      }
      await fetchDocuments();

      if (saveAsDraft) {
        showToast(`Saved draft ${created.document_code}.`, "success");
      } else if (stampType === "DIRECT") {
        showToast(`PDF ${created.document_code} stamped.`, "success");
        if (opts.downloadAfter !== false) {
          await downloadPdfById(created.id, `${created.document_code}_STAMPED`);
        }
      } else if (submitForApproval) {
        showToast(`Submitted ${created.document_code} to ${created.target_auth_role}.`, "success");
      } else {
        showToast(`Draft ${created.document_code} saved.`, "success");
      }
    } finally {
      setSubmittingDoc(false);
    }
  };

  const handleAuthorizeWithPin = async (pin: string) => {
    if (!authModalDoc) return;
    try {
      setAuthorizing(true);
      const res = await apiFetch(
        `/api/stamps/documents/${authModalDoc.id}/authorize`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pin }),
        },
        user?.username,
      );
      if (!res.ok || !res.data?.data) {
        showToast(res.error || "Authorization failed.", "error");
        return;
      }

      const approvedDoc: StampedDocumentRecord = res.data.data;
      showToast(`${approvedDoc.document_code} authorized with Ed25519 QRSig.`, "success");
      setAuthModalDoc(null);
      await fetchDocuments();

      if (editingDoc?.id === approvedDoc.id) {
        setEditingDoc(approvedDoc);
        if (approvedDoc.final_pdf_url) {
          const resp = await fetch(approvedDoc.final_pdf_url, {
            credentials: "same-origin",
            headers: authHeaders,
          });
          if (resp.ok) setPdfSource(await resp.arrayBuffer());
        }
      }
    } finally {
      setAuthorizing(false);
    }
  };

  const handleReturnRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviseModalDoc) return;
    if (!revisionNote.trim()) {
      showToast("Enter revision note.", "warning");
      return;
    }

    try {
      setRevising(true);
      const res = await apiFetch(
        `/api/stamps/documents/${reviseModalDoc.id}/revise`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision_note: revisionNote.trim() }),
        },
        user?.username,
      );
      if (!res.ok) {
        showToast(res.error || "Failed to return document.", "error");
        return;
      }
      showToast(`Returned ${reviseModalDoc.document_code} for revision.`, "warning");
      setReviseModalDoc(null);
      setRevisionNote("");
      await fetchDocuments();
      if (editingDoc?.id === reviseModalDoc.id) {
        loadDocumentIntoStudio(reviseModalDoc.id);
      }
    } finally {
      setRevising(false);
    }
  };

  const handleDeleteDocument = async () => {
    if (!confirmDeleteDoc) return;
    const target = confirmDeleteDoc;
    setConfirmDeleteDoc(null);
    const res = await apiFetch(`/api/stamps/documents/${target.id}`, { method: "DELETE" }, user?.username);
    if (res.ok) {
      showToast(`Deleted ${target.document_code}.`, "success");
      setDocuments((prev) => prev.filter((d) => d.id !== target.id));
      if (editingDoc?.id === target.id) resetStudio();
    } else {
      showToast(res.error || "Failed to delete document.", "error");
    }
  };

  // Direct & Pending Approval documents stay editable in-place; Approved QRSig is sealed & clones to Revision Draft
  const isStudioLocked = Boolean(editingDoc && editingDoc.status === "APPROVED");

  const canvasVisualMode: "DIRECT" | "DRAFT" | "APPROVED" = useMemo(() => {
    if (editingDoc?.status === "APPROVED") return "APPROVED";
    if (stampType === "AUTHORIZED" || editingDoc?.stamp_type === "AUTHORIZED") {
      return "DRAFT";
    }
    return "DIRECT";
  }, [editingDoc?.status, editingDoc?.stamp_type, stampType]);

  const selectedPlacement = useMemo(
    () => placements.find((p) => p.id === selectedPlacementId) || null,
    [placements, selectedPlacementId],
  );

  const pendingActionCount = useMemo(
    () => documents.filter((d) => d.can_current_user_approve).length,
    [documents],
  );

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((d) => {
      if (queueFilter === "ACTION_REQUIRED" && !d.can_current_user_approve) return false;
      if (queueFilter === "PENDING" && d.status !== "PENDING_APPROVAL") return false;
      if (queueFilter === "DRAFTS" && !["DRAFT", "REVISION_REQUIRED"].includes(d.status)) return false;
      if (queueFilter === "APPROVED" && d.status !== "APPROVED") return false;
      if (queueFilter === "DIRECT" && d.status !== "DIRECT_COMPLETED") return false;

      if (!q) return true;
      return (
        d.document_code.toLowerCase().includes(q) ||
        d.title.toLowerCase().includes(q) ||
        (d.created_by_name || "").toLowerCase().includes(q) ||
        (d.target_auth_role || "").toLowerCase().includes(q)
      );
    });
  }, [documents, queueFilter, searchQuery]);

  return (
    <div
      className={cn(
        "flex flex-col bg-stone-100 overflow-hidden",
        isFullscreen
          ? "fixed inset-0 z-50 h-screen"
          : "w-full flex-1 min-h-0 h-[calc(100dvh-51px)] sm:h-[calc(100dvh-57px)] md:h-[calc(100dvh-63px)]",
      )}
    >
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={handlePdfInputChange}
      />

      {/* Native Full-Studio Top Command Bar (3-Column Grid keeps center tabs 100% stationary) */}
      <header className="h-12 px-3 sm:px-4 bg-white border-b border-stone-200 grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3 shrink-0 z-30">
        {/* Left Zone: Module Lockup + Active Doc Indicator */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-stone-900 text-white flex items-center justify-center">
              <Stamp className="w-3.5 h-3.5" />
            </div>
            <span className="text-sm font-bold text-stone-900 tracking-tight whitespace-nowrap hidden sm:inline">
              Stamp it!
            </span>
          </div>

          {activeTab === "STUDIO" && (sourcePdfFilename || editingDoc) && (
            <>
              <div className="h-4 w-px bg-stone-200 hidden sm:block" />
              <div className="hidden md:flex items-center gap-2 min-w-0 text-xs text-stone-600">
                <span className="font-medium text-stone-800 truncate max-w-[180px]">
                  {editingDoc?.document_code || sourcePdfFilename}
                </span>
                {editingDoc && getStatusBadge(editingDoc)}
              </div>
            </>
          )}
        </div>

        {/* Center Zone: 3 Dedicated Workspace Tabs locked at dead-center */}
        <div className="justify-self-center flex items-center p-1 bg-stone-100 border border-stone-200/80 rounded-xl gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab("STUDIO")}
            className={cn(
              "px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
              activeTab === "STUDIO"
                ? "bg-white text-stone-900 shadow-2xs"
                : "text-stone-600 hover:text-stone-900",
            )}
          >
            <Stamp className="w-3.5 h-3.5" />
            <span>Stamp Studio</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("TEMPLATES")}
            className={cn(
              "px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
              activeTab === "TEMPLATES"
                ? "bg-white text-stone-900 shadow-2xs"
                : "text-stone-600 hover:text-stone-900",
            )}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Template Stamp</span>
            <span className="text-[10px] font-mono text-stone-400 tabular-nums">
              {savedStamps.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("QUEUE")}
            className={cn(
              "px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
              activeTab === "QUEUE"
                ? "bg-white text-stone-900 shadow-2xs"
                : "text-stone-600 hover:text-stone-900",
            )}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Archive & Queue</span>
            {pendingActionCount > 0 && (
              <span className="px-1.5 py-0.2 rounded bg-stone-900 text-white text-[10px] font-mono tabular-nums">
                {pendingActionCount}
              </span>
            )}
          </button>
        </div>

        {/* Right Zone: Primary Contextual Studio Actions */}
        <div className="justify-self-end flex items-center gap-1.5 min-w-0 shrink-0">
          {activeTab === "STUDIO" ? (
            <>
              {!editingDoc && (
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  isLoading={uploadingPdf}
                  onClick={() => pdfInputRef.current?.click()}
                  icon={<Upload className="w-3.5 h-3.5" />}
                >
                  <span className="hidden sm:inline">
                    {sourcePdfFilename ? "Replace PDF" : "Upload PDF"}
                  </span>
                </Button>
              )}

              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={resetStudio}
                icon={<FilePlus2 className="w-3.5 h-3.5" />}
                title="New Stamping Session"
              >
                <span className="hidden xl:inline">New</span>
              </Button>

              <div className="h-4 w-px bg-stone-200 mx-0.5 hidden sm:block" />

              {!editingDoc || ["DRAFT", "REVISION_REQUIRED"].includes(editingDoc.status) ? (
                stampType === "DIRECT" ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      disabled={!sourcePdfAssetId || placements.length === 0 || submittingDoc}
                      onClick={() => handleSubmitDocument({ saveAsDraft: true })}
                      icon={<Save className="w-3.5 h-3.5" />}
                    >
                      Save Draft
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="xs"
                      disabled={!sourcePdfAssetId || placements.length === 0 || submittingDoc}
                      isLoading={submittingDoc}
                      onClick={() => handleSubmitDocument({ downloadAfter: true })}
                      icon={<Download className="w-3.5 h-3.5" />}
                    >
                      Stamp & Download PDF
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      disabled={!sourcePdfAssetId || placements.length === 0 || submittingDoc}
                      onClick={() => handleSubmitDocument({ saveAsDraft: true })}
                      icon={<Save className="w-3.5 h-3.5" />}
                    >
                      Save Draft
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="xs"
                      disabled={!sourcePdfAssetId || placements.length === 0 || submittingDoc}
                      isLoading={submittingDoc}
                      onClick={() => handleSubmitDocument({ submitForApproval: true })}
                      icon={<Send className="w-3.5 h-3.5" />}
                    >
                      Submit
                    </Button>
                  </>
                )
              ) : editingDoc.status === "DIRECT_COMPLETED" ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={placements.length === 0 || submittingDoc}
                    isLoading={submittingDoc}
                    onClick={() => handleSubmitDocument({ downloadAfter: false })}
                    icon={<Save className="w-3.5 h-3.5" />}
                  >
                    Save Re-Edit
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    disabled={placements.length === 0 || submittingDoc}
                    onClick={() => handleSubmitDocument({ downloadAfter: true })}
                    icon={<Download className="w-3.5 h-3.5" />}
                  >
                    Update & Download
                  </Button>
                </>
              ) : editingDoc.status === "PENDING_APPROVAL" ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={placements.length === 0 || submittingDoc}
                    isLoading={submittingDoc}
                    onClick={() => handleSubmitDocument({ submitForApproval: true })}
                    icon={<Save className="w-3.5 h-3.5" />}
                  >
                    Save Layout
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => downloadPdfById(editingDoc.id, `${editingDoc.document_code}_DRAFT`)}
                    icon={<Download className="w-3.5 h-3.5" />}
                  >
                    Draft PDF
                  </Button>
                  {editingDoc.can_current_user_approve && (
                    <>
                      <Button
                        type="button"
                        variant="danger_soft"
                        size="xs"
                        onClick={() => {
                          setReviseModalDoc(editingDoc);
                          setRevisionNote("");
                        }}
                        icon={<RotateCcw className="w-3.5 h-3.5" />}
                      >
                        Revise
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        size="xs"
                        onClick={() => setAuthModalDoc(editingDoc)}
                        icon={<ShieldCheck className="w-3.5 h-3.5" />}
                      >
                        Authorize PIN
                      </Button>
                    </>
                  )}
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    isLoading={cloningRevision}
                    onClick={() => handleCloneRevision(editingDoc)}
                    icon={<CopyPlus className="w-3.5 h-3.5" />}
                  >
                    Revision Copy
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    onClick={() =>
                      downloadPdfById(
                        editingDoc.id,
                        `${editingDoc.document_code}_${editingDoc.status}`,
                      )
                    }
                    icon={<Download className="w-3.5 h-3.5" />}
                  >
                    Download PDF
                  </Button>
                </>
              )}
            </>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => setActiveTab("STUDIO")}
              icon={<Stamp className="w-3.5 h-3.5" />}
            >
              Open Studio
            </Button>
          )}

          <button
            type="button"
            onClick={() => setIsFullscreen((f) => !f)}
            className="h-7 w-7 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-stone-600 flex items-center justify-center cursor-pointer"
            title={isFullscreen ? "Exit Fullscreen" : "Fullscreen Workspace"}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* Active View Body */}
      {activeTab === "STUDIO" && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Linked from Workspace Document / Batch Handoff Strip */}
          {(sourceWorkspaceDocId || batchQueue.length > 1 || stampIntent || returnUrl !== "/document-workspace") && (
            <div className="px-4 py-1.5 bg-indigo-50 border-b border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-900 shrink-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <FileText className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                {sourceWorkspaceDocId ? (
                  <>
                    <span className="font-bold">Linked to Workspace:</span>
                    <span className="font-mono text-indigo-700 font-semibold">
                      {sourceWorkspaceDocCode || sourceWorkspaceDocId}
                    </span>
                  </>
                ) : (
                  <span className="font-bold">{docTitle || "ERP Stamp Session"}</span>
                )}
                {stampIntent && (
                  <span className="px-1.5 py-0.5 rounded bg-indigo-100 border border-indigo-300 text-[10px] font-mono font-bold text-indigo-800 uppercase">
                    {stampIntent}
                  </span>
                )}
                {batchQueue.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1 ml-1 pl-2 border-l border-indigo-200">
                    <span className="text-[10px] font-bold text-indigo-700 uppercase mr-0.5">
                      Batch ({batchQueue.length}):
                    </span>
                    {batchQueue.map((item) => {
                      const isCurrent = item.documentId === sourceWorkspaceDocId;
                      const isDone = completedBatchIds.includes(item.documentId);
                      return (
                        <button
                          key={item.documentId}
                          type="button"
                          onClick={() => loadBatchItemIntoStudio(item)}
                          className={cn(
                            "px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border transition-colors cursor-pointer",
                            isCurrent
                              ? "bg-indigo-700 text-white border-indigo-700"
                              : isDone
                                ? "bg-emerald-100 text-emerald-800 border-emerald-300 hover:bg-emerald-200"
                                : "bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-100",
                          )}
                          title={item.title}
                        >
                          {isDone ? `✓ ${item.documentCode}` : item.documentCode}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => navigate(returnUrl || "/document-workspace")}
                className="inline-flex items-center gap-1 font-bold text-indigo-700 hover:text-indigo-950 underline underline-offset-2 cursor-pointer shrink-0"
              >
                <span>
                  {returnUrl === "/procurement" ? "Back to Procurement" : "Back to Document Workspace"}
                </span>
              </button>
            </div>
          )}

          {/* Optional Revision / Direct Re-Edit / Pending / Approved Strip */}
          {editingDoc?.status === "REVISION_REQUIRED" && editingDoc.revision_note && (
            <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 flex items-center gap-2 text-xs text-rose-900 shrink-0">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              <span className="font-bold">Revision:</span>
              <span className="truncate">{editingDoc.revision_note}</span>
            </div>
          )}

          {editingDoc?.status === "DIRECT_COMPLETED" && (
            <div className="px-4 py-1.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-xs text-amber-900 shrink-0">
              <div className="flex items-center gap-2">
                <Edit3 className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span className="font-bold">Re-Edit Mode Active:</span>
                <span>
                  Adjust stamp positions, sizes, or pages freely, then click Update &amp; Download to re-render cleanly from source PDF.
                </span>
              </div>
            </div>
          )}

          {editingDoc?.status === "PENDING_APPROVAL" && (
            <div className="px-4 py-1.5 bg-sky-50 border-b border-sky-200 flex items-center justify-between gap-2 text-xs text-sky-900 shrink-0">
              <div className="flex items-center gap-2">
                <Edit3 className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span className="font-bold">Pending Approval · Editable Layout:</span>
                <span>
                  You can fine-tune placement or target approver before PIN authorization, then click Save Layout.
                </span>
              </div>
            </div>
          )}

          {editingDoc?.status === "APPROVED" && (
            <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-2 text-xs text-emerald-900 shrink-0">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="font-bold">
                  Digitally Authorized ({editingDoc.approved_by_role || "AUTHORIZER"})
                </span>
                <span className="text-emerald-700 font-mono">
                  · {editingDoc.qrsig_kid || "Ed25519 QRSig"}
                </span>
              </div>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                isLoading={cloningRevision}
                onClick={() => handleCloneRevision(editingDoc)}
                icon={<CopyPlus className="w-3.5 h-3.5" />}
              >
                Create Revision Copy
              </Button>
            </div>
          )}

          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* Slim Left Rail: STRICTLY ONLY 2 MENUS — "Stamp" and "Layer" */}
            <aside className="w-[272px] shrink-0 bg-white border-r border-stone-200 flex flex-col overflow-hidden">
              <div className="p-2 border-b border-stone-100 grid grid-cols-2 gap-1 bg-stone-50/70 shrink-0">
                <button
                  type="button"
                  onClick={() => setRailTab("STAMP")}
                  className={cn(
                    "py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer",
                    railTab === "STAMP"
                      ? "bg-white text-stone-900 border border-stone-200 shadow-2xs"
                      : "text-stone-500 hover:text-stone-900",
                  )}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Stamp</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRailTab("LAYER")}
                  className={cn(
                    "py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer",
                    railTab === "LAYER"
                      ? "bg-white text-stone-900 border border-stone-200 shadow-2xs"
                      : "text-stone-500 hover:text-stone-900",
                  )}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span className="tabular-nums">Layer ({placements.length})</span>
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
                {railTab === "STAMP" && (
                  <>
                    <Input
                      label="Document Title"
                      placeholder="e.g. Purchase Order"
                      disabled={isStudioLocked}
                      value={docTitle}
                      onChange={(e) => setDocTitle(e.target.value)}
                      className="py-1.5 text-xs"
                    />

                    <div className="space-y-1.5 p-3 rounded-xl border border-stone-200 bg-stone-50/70">
                      <label className="flex items-start gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={stampType === "AUTHORIZED"}
                          disabled={Boolean(editingDoc && !["DRAFT", "REVISION_REQUIRED"].includes(editingDoc.status))}
                          onChange={(e) => setStampType(e.target.checked ? "AUTHORIZED" : "DIRECT")}
                          className="mt-0.5 w-4 h-4 rounded border-stone-300 text-stone-900 focus:ring-stone-900 focus:ring-offset-0 cursor-pointer disabled:opacity-50"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="text-xs font-bold text-stone-900 block leading-tight">
                            Require QRSig Authorization (Type 2)
                          </span>
                          <span className="text-[11px] text-stone-500 block mt-0.5 leading-snug">
                            {stampType === "AUTHORIZED"
                              ? "Grayscale draft locked behind Daily Auth PIN & Ed25519 QRSig signature."
                              : "Direct Stamp (Type 1): Instant export with re-editable placement layout."}
                          </span>
                        </div>
                      </label>
                    </div>

                    {stampType === "AUTHORIZED" && (
                      <Select
                        label="Approver Role"
                        disabled={isStudioLocked}
                        value={targetAuthRole}
                        onChange={(e) => setTargetAuthRole(e.target.value)}
                        className="py-1.5 text-xs"
                      >
                        {DEFAULT_ROLE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </Select>
                    )}

                    {/* Floating Template Window + Stirling-PDF Creation Tools */}
                    {!isStudioLocked && (
                      <div className="pt-2 border-t border-stone-100 space-y-2">
                        <Button
                          type="button"
                          variant={floatingPaletteOpen ? "primary" : "secondary"}
                          size="sm"
                          fullWidth
                          onClick={() => setFloatingPaletteOpen((v) => !v)}
                          icon={<LayoutGrid className="w-3.5 h-3.5" />}
                        >
                          {floatingPaletteOpen ? "Hide Template Window" : "Open Template Window"}
                        </Button>

                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            disabled={!sourcePdfAssetId}
                            onClick={() => setSignatureModalOpen(true)}
                            className="p-2 rounded-xl border border-stone-200 bg-white hover:border-stone-900 disabled:opacity-45 flex flex-col items-center gap-1 text-[10px] font-bold text-stone-700 cursor-pointer"
                            title="Draw, Type or Upload Signature"
                          >
                            <PenTool className="w-3.5 h-3.5 text-amber-600" />
                            <span>Sign Pad</span>
                          </button>
                          <button
                            type="button"
                            disabled={!sourcePdfAssetId}
                            onClick={() => setDynamicTextModalOpen(true)}
                            className="p-2 rounded-xl border border-stone-200 bg-white hover:border-stone-900 disabled:opacity-45 flex flex-col items-center gap-1 text-[10px] font-bold text-stone-700 cursor-pointer"
                            title="Create Dynamic Text Stamp"
                          >
                            <TypeIcon className="w-3.5 h-3.5 text-indigo-600" />
                            <span>Text Stamp</span>
                          </button>
                          <button
                            type="button"
                            disabled={!sourcePdfAssetId}
                            onClick={() => setWatermarkModalOpen(true)}
                            className="p-2 rounded-xl border border-stone-200 bg-white hover:border-stone-900 disabled:opacity-45 flex flex-col items-center gap-1 text-[10px] font-bold text-stone-700 cursor-pointer"
                            title="Add Page Watermark"
                          >
                            <Droplets className="w-3.5 h-3.5 text-sky-600" />
                            <span>Watermark</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setActiveTab("TEMPLATES")}
                          className="w-full text-center text-[11px] font-semibold text-stone-600 hover:text-stone-900 underline underline-offset-2 cursor-pointer"
                        >
                          Manage Templates ({savedStamps.length} saved)
                        </button>
                      </div>
                    )}

                    {/* Selected Element Inspector: Page Target + 9-Point Snap + Precision Coordinates */}
                    {!isStudioLocked && selectedPlacement && (
                      <div className="pt-3 border-t border-stone-100 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-stone-600">
                            Selected Element
                          </span>
                          <span className="text-[10px] font-semibold text-stone-500 truncate max-w-[120px]">
                            {selectedPlacement.stampName}
                          </span>
                        </div>

                        <PageTargetControl
                          placement={selectedPlacement}
                          currentPage={currentPage}
                          totalPages={pageCount}
                          disabled={isStudioLocked}
                          onChange={(patch) => handleUpdatePlacement(selectedPlacement.id, patch)}
                        />

                        {selectedPlacement.watermarkMeta?.mode !== "TILED" && (
                          <>
                            <AlignmentQuickGrid
                              placement={selectedPlacement}
                              disabled={isStudioLocked}
                              onAlign={(xPct, yPct) =>
                                handleUpdatePlacement(selectedPlacement.id, { xPct, yPct })
                              }
                            />

                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="text-[10px] font-semibold text-stone-500 block mb-0.5">
                                  X (%)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={95}
                                  disabled={selectedPlacement.locked}
                                  value={Math.round(selectedPlacement.xPct * 100)}
                                  onChange={(e) => {
                                    const val = Math.max(0, Math.min(95, Number(e.target.value) || 0)) / 100;
                                    handleUpdatePlacement(selectedPlacement.id, {
                                      xPct: Math.min(1 - selectedPlacement.widthPct, val),
                                    });
                                  }}
                                  className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-stone-200 rounded-lg focus:outline-none focus:border-stone-600 disabled:bg-stone-50"
                                />
                              </div>
                              <div>
                                <label className="text-[10px] font-semibold text-stone-500 block mb-0.5">
                                  Y (%)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={95}
                                  disabled={selectedPlacement.locked}
                                  value={Math.round(selectedPlacement.yPct * 100)}
                                  onChange={(e) => {
                                    const val = Math.max(0, Math.min(95, Number(e.target.value) || 0)) / 100;
                                    handleUpdatePlacement(selectedPlacement.id, {
                                      yPct: Math.min(1 - selectedPlacement.heightPct, val),
                                    });
                                  }}
                                  className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-stone-200 rounded-lg focus:outline-none focus:border-stone-600 disabled:bg-stone-50"
                                />
                              </div>
                              <div>
                                <label className="text-[10px] font-semibold text-stone-500 block mb-0.5">
                                  Width (%)
                                </label>
                                <input
                                  type="number"
                                  min={5}
                                  max={88}
                                  disabled={selectedPlacement.locked}
                                  value={Math.round(selectedPlacement.widthPct * 100)}
                                  onChange={(e) => {
                                    const rawW = Math.max(4, Math.min(88, Number(e.target.value) || 20)) / 100;
                                    const ratio = selectedPlacement.heightPct / Math.max(0.01, selectedPlacement.widthPct);
                                    const minWForH = 0.03 / Math.max(0.05, ratio);
                                    const maxWForH = 0.88 / Math.max(0.05, ratio);
                                    const nextW = Math.max(Math.max(0.04, minWForH), Math.min(Math.min(0.88, maxWForH), rawW));
                                    const nextH = nextW * ratio;
                                    handleUpdatePlacement(selectedPlacement.id, {
                                      xPct: Math.min(selectedPlacement.xPct, Math.max(0, 1 - nextW)),
                                      yPct: Math.min(selectedPlacement.yPct, Math.max(0, 1 - nextH)),
                                      widthPct: nextW,
                                      heightPct: nextH,
                                    });
                                  }}
                                  className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-stone-200 rounded-lg focus:outline-none focus:border-stone-600 disabled:bg-stone-50"
                                />
                              </div>
                              <div>
                                <label className="text-[10px] font-semibold text-stone-500 block mb-0.5">
                                  Angle (°)
                                </label>
                                <input
                                  type="number"
                                  min={-180}
                                  max={180}
                                  disabled={selectedPlacement.locked}
                                  value={Math.round(selectedPlacement.rotation || 0)}
                                  onChange={(e) => {
                                    const deg = Math.max(-180, Math.min(180, Number(e.target.value) || 0));
                                    handleUpdatePlacement(selectedPlacement.id, { rotation: deg });
                                  }}
                                  className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-stone-200 rounded-lg focus:outline-none focus:border-stone-600 disabled:bg-stone-50"
                                />
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </>
                )}

                {railTab === "LAYER" && (
                  <div className="space-y-2">
                    {placements.length === 0 ? (
                      <div className="py-10 text-center space-y-1.5">
                        <Layers className="w-6 h-6 text-stone-300 mx-auto" />
                        <div className="text-xs font-semibold text-stone-700">No Layers Yet</div>
                        <p className="text-[11px] text-stone-400">
                          Drag a template, sign, or add a watermark to create a layer.
                        </p>
                      </div>
                    ) : (
                      placements.map((p, idx) => {
                        const isSel = selectedPlacementId === p.id;
                        const mode = resolveEffectivePageTargetMode(p);
                        return (
                          <div
                            key={p.id}
                            onClick={() => {
                              setSelectedPlacementId(p.id);
                              if (mode === "SINGLE") setCurrentPage(p.pageNumber);
                            }}
                            className={cn(
                              "p-2.5 rounded-xl border transition-colors cursor-pointer space-y-2",
                              isSel
                                ? "border-stone-900 bg-stone-50"
                                : "border-stone-200 bg-white hover:border-stone-300",
                              p.hidden && "opacity-55",
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <img
                                  src={p.imageDataUrl}
                                  alt={p.stampName}
                                  className={cn(
                                    "w-8 h-8 object-contain rounded border border-stone-200 bg-white p-0.5 shrink-0",
                                    canvasVisualMode === "DRAFT" && "grayscale opacity-70",
                                  )}
                                  style={{
                                    transform: `scale(${p.flipX ? -1 : 1}, ${p.flipY ? -1 : 1})`,
                                  }}
                                />
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-stone-900 truncate">
                                    {p.stampName}
                                  </div>
                                  <div className="text-[11px] font-mono text-stone-500 tabular-nums">
                                    {describePageTarget(p, pageCount)} · {p.rotation}°
                                  </div>
                                </div>
                              </div>

                              {!isStudioLocked && (
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleUpdatePlacement(p.id, { hidden: !p.hidden });
                                    }}
                                    className="p-1 text-stone-400 hover:text-stone-800 cursor-pointer"
                                    title={p.hidden ? "Show Layer" : "Hide Layer"}
                                  >
                                    {p.hidden ? (
                                      <EyeOff className="w-3 h-3 text-stone-500" />
                                    ) : (
                                      <Eye className="w-3 h-3" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleUpdatePlacement(p.id, { locked: !p.locked });
                                    }}
                                    className="p-1 text-stone-400 hover:text-amber-600 cursor-pointer"
                                    title={p.locked ? "Unlock Position" : "Lock Position"}
                                  >
                                    {p.locked ? (
                                      <Lock className="w-3 h-3 text-amber-600" />
                                    ) : (
                                      <Unlock className="w-3 h-3" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === placements.length - 1}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleReorderPlacement(p.id, "forward");
                                    }}
                                    className="p-1 text-stone-400 hover:text-stone-800 disabled:opacity-30 cursor-pointer"
                                    title="Bring Forward"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleReorderPlacement(p.id, "backward");
                                    }}
                                    className="p-1 text-stone-400 hover:text-stone-800 disabled:opacity-30 cursor-pointer"
                                    title="Send Backward"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDuplicatePlacement(p.id);
                                    }}
                                    className="p-1 text-stone-400 hover:text-stone-800 cursor-pointer"
                                    title="Duplicate"
                                  >
                                    <Copy className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeletePlacement(p.id);
                                    }}
                                    className="p-1 text-stone-400 hover:text-rose-600 cursor-pointer"
                                    title="Delete"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>

                            {!isStudioLocked && isSel && (
                              <div className="pt-2 border-t border-stone-100" onClick={(e) => e.stopPropagation()}>
                                <PageTargetControl
                                  placement={p}
                                  currentPage={currentPage}
                                  totalPages={pageCount}
                                  disabled={isStudioLocked}
                                  onChange={(patch) => handleUpdatePlacement(p.id, patch)}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Quiet Single-Line Document Summary at Bottom of Rail */}
              <div className="px-3.5 py-2 border-t border-stone-100 bg-stone-50/70 text-[11px] font-mono text-stone-500 tabular-nums flex items-center justify-between shrink-0">
                <span>{pageCount} pg</span>
                <span>{placements.length} layer</span>
              </div>
            </aside>

            {/* Interactive PDF Preview Canvas + Floating Template Stamp Window */}
            <PdfStampCanvas
              pdfSource={pdfSource}
              placements={placements}
              selectedPlacementId={selectedPlacementId}
              onSelectPlacement={setSelectedPlacementId}
              onUpdatePlacement={handleUpdatePlacement}
              onBeginGesture={() => pushUndoSnapshot()}
              onDeletePlacement={handleDeletePlacement}
              onDuplicatePlacement={handleDuplicatePlacement}
              onReorderPlacement={handleReorderPlacement}
              onPageCountDetected={setPageCount}
              onPageSizeDetected={(sz) => setPageAspectRatio(sz.aspectRatio)}
              onDropPdfFile={processSelectedPdfFile}
              onDropTemplate={handlePlaceStamp}
              onTriggerUploadPdf={() => pdfInputRef.current?.click()}
              isTemplatesOpen={floatingPaletteOpen}
              onToggleTemplates={() => setFloatingPaletteOpen((v) => !v)}
              onOpenSignaturePad={() => setSignatureModalOpen(true)}
              onOpenDynamicTextModal={() => setDynamicTextModalOpen(true)}
              onOpenWatermarkModal={() => setWatermarkModalOpen(true)}
              onOpenLivePreview={() => setLivePreviewOpen(true)}
              canUndo={undoPast.length > 0}
              canRedo={redoFuture.length > 0}
              onUndo={handleUndo}
              onRedo={handleRedo}
              showGrid={showGrid}
              onToggleGrid={() => setShowGrid((g) => !g)}
              snapEnabled={snapEnabled}
              onToggleSnap={() => setSnapEnabled((s) => !s)}
              workspaceContainerRef={workspaceContainerRef}
              floatingOverlay={
                !isStudioLocked ? (
                  <FloatingTemplateWindow
                    isOpen={floatingPaletteOpen}
                    onClose={() => setFloatingPaletteOpen(false)}
                    savedStamps={savedStamps}
                    loadingSaved={loadingSavedStamps}
                    disabled={!sourcePdfAssetId}
                    onPlaceStamp={(tpl) => handlePlaceStamp(tpl)}
                    onOpenTemplateBuilder={() => setActiveTab("TEMPLATES")}
                    containerRef={workspaceContainerRef}
                  />
                ) : null
              }
              currentPage={currentPage}
              onPageChange={setCurrentPage}
              visualMode={canvasVisualMode}
              locked={isStudioLocked}
              hidePlacementsOverlay={Boolean(
                editingDoc?.status === "APPROVED" && editingDoc?.final_pdf_url,
              )}
              docId={editingDoc?.id}
              docCode={editingDoc?.document_code}
              actorName={user?.name || user?.username}
              approverUsername={editingDoc?.approved_by_username}
              approverName={editingDoc?.approved_by_name}
              approverRole={editingDoc?.approved_by_role}
              approvedAt={editingDoc?.approved_at}
              qrsigToken={editingDoc?.qrsig_token}
              qrsigKid={editingDoc?.qrsig_kid}
            />
          </div>
        </div>
      )}

      {/* Separated Dedicated Tab: Template Stamp (Output: Saved Stamps only) */}
      {activeTab === "TEMPLATES" && (
        <CustomStampWorkshop
          savedStamps={savedStamps}
          loadingSaved={loadingSavedStamps}
          onSaveCustomStamp={handleSaveCustomStamp}
          onDeleteCustomStamp={handleDeleteCustomStamp}
          onGoToStudio={() => {
            setFloatingPaletteOpen(true);
            setActiveTab("STUDIO");
          }}
        />
      )}

      {/* Archive & Approval Queue Tab */}
      {activeTab === "QUEUE" && (
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 bg-stone-50">
          <div className="max-w-7xl mx-auto">
            <Card padding="none">
              <div className="p-4 border-b border-stone-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-stone-100 rounded-xl border border-stone-200/70">
                  {(
                    [
                      { id: "ALL", label: "All" },
                      { id: "ACTION_REQUIRED", label: `My Approval (${pendingActionCount})` },
                      { id: "PENDING", label: "Pending" },
                      { id: "DRAFTS", label: "Drafts" },
                      { id: "APPROVED", label: "QRSig Approved" },
                      { id: "DIRECT", label: "Direct" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setQueueFilter(tab.id)}
                      className={cn(
                        "px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap",
                        queueFilter === tab.id
                          ? "bg-white text-stone-900 shadow-2xs"
                          : "text-stone-600 hover:text-stone-900",
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full lg:w-64">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search code or title..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-stone-50 border border-stone-200 rounded-lg focus:outline-none focus:border-stone-500"
                  />
                </div>
              </div>

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Document</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Prepared By</TableHead>
                    <TableHead>Authority / QRSig</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredDocuments.map((doc) => (
                    <TableRow key={doc.id}>
                      <TableCell>
                        <div className="space-y-0.5">
                          <div className="font-mono text-xs font-bold text-stone-900 tabular-nums">
                            {doc.document_code}
                          </div>
                          <div className="text-xs font-semibold text-stone-700 line-clamp-1">
                            {doc.title}
                          </div>
                          <div className="text-[11px] text-stone-400 font-mono tabular-nums">
                            {doc.page_count} pg · {doc.placements?.length || 0} stamp
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="space-y-1">
                          {getStatusBadge(doc)}
                          <div className="text-[11px] text-stone-500">
                            {doc.stamp_type === "DIRECT" ? "Direct" : "Authorized"}
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="text-xs font-semibold text-stone-800">
                          {doc.created_by_name || doc.created_by_username}
                        </div>
                        <div className="text-[11px] font-mono text-stone-400 tabular-nums">
                          {new Date(doc.created_at).toLocaleDateString("id-ID")}
                        </div>
                      </TableCell>

                      <TableCell>
                        {doc.status === "APPROVED" ? (
                          <QrSigStampCard
                            docType="STAMPED_DOCUMENT"
                            docId={doc.id}
                            docRef={doc.document_code}
                            slot="AUTHORIZER"
                            signerIdentifier={doc.approved_by_username}
                            issuedAt={doc.approved_at}
                            token={doc.qrsig_token}
                            kidOverride={doc.qrsig_kid}
                            title="Digitally Authorized"
                            fallbackValue={doc.qrsig_token || undefined}
                            compact
                          />
                        ) : doc.stamp_type === "AUTHORIZED" ? (
                          <div className="text-xs font-mono font-bold text-stone-700">
                            {doc.target_auth_role}
                          </div>
                        ) : (
                          <span className="text-xs text-stone-400">—</span>
                        )}
                      </TableCell>

                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            onClick={() => loadDocumentIntoStudio(doc.id)}
                            icon={
                              doc.status === "APPROVED" ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <Edit3 className="w-3.5 h-3.5" />
                              )
                            }
                          >
                            {doc.status === "APPROVED"
                              ? "View"
                              : ["DIRECT_COMPLETED", "PENDING_APPROVAL"].includes(doc.status)
                                ? "Re-Edit"
                                : "Open"}
                          </Button>

                          {doc.status === "APPROVED" && (
                            <Button
                              type="button"
                              size="xs"
                              variant="secondary"
                              onClick={() => handleCloneRevision(doc)}
                              icon={<CopyPlus className="w-3.5 h-3.5" />}
                              title="Clone into editable Revision Draft"
                            >
                              Revise Copy
                            </Button>
                          )}

                          {doc.can_current_user_approve && doc.status === "PENDING_APPROVAL" && (
                            <Button
                              type="button"
                              size="xs"
                              variant="primary"
                              onClick={() => setAuthModalDoc(doc)}
                              icon={<ShieldCheck className="w-3.5 h-3.5" />}
                            >
                              Authorize
                            </Button>
                          )}

                          <Button
                            type="button"
                            size="icon-xs"
                            variant="secondary"
                            onClick={() =>
                              downloadPdfById(doc.id, `${doc.document_code}_${doc.status}`)
                            }
                            title="Download PDF"
                            icon={<Download className="w-3.5 h-3.5" />}
                          />

                          <Button
                            type="button"
                            size="icon-xs"
                            variant="danger_soft"
                            onClick={() => setConfirmDeleteDoc(doc)}
                            title="Delete"
                            icon={<Trash2 className="w-3.5 h-3.5 text-rose-600" />}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}

                  {loadingDocs && filteredDocuments.length === 0 && (
                    <TableSkeletonRows colSpan={5} columns={5} rows={4} />
                  )}

                  {!loadingDocs && filteredDocuments.length === 0 && (
                    <TableEmpty
                      colSpan={5}
                      message="No stamped PDF documents found."
                    />
                  )}
                </TableBody>
              </Table>
            </Card>
          </div>
        </div>
      )}

      {authModalDoc && (
        <AuthorizeDocModal
          isOpen={Boolean(authModalDoc)}
          onClose={() => setAuthModalDoc(null)}
          docType="Stamped Document"
          docNumber={authModalDoc.document_code}
          docId={authModalDoc.id}
          subtitle="OFFICIAL STAMP ACTIVATION & Ed25519 QRSIG RELEASE"
          status={authModalDoc.status}
          partnerLabel="Prepared By"
          partnerName={authModalDoc.created_by_name || authModalDoc.created_by_username}
          projectName={authModalDoc.title}
          isSubmitting={authorizing}
          onAuthorize={handleAuthorizeWithPin}
          submitLabel="Sign & Activate Stamp"
          approvalTitle="Daily Auth PIN + Ed25519 QRSig"
          approvalDescription="Enter your 6-digit Daily Auth PIN to remove the DRAFT mark, restore official color, and embed Ed25519 QRSig onto the PDF."
        />
      )}

      <Modal
        isOpen={Boolean(reviseModalDoc)}
        onClose={() => setReviseModalDoc(null)}
        title="Return Draft for Revision"
        description={
          reviseModalDoc ? `${reviseModalDoc.document_code} · ${reviseModalDoc.title}` : undefined
        }
        maxWidth="md"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setReviseModalDoc(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="stamp-revision-form"
              variant="danger"
              size="sm"
              isLoading={revising}
            >
              Return for Revision
            </Button>
          </div>
        }
      >
        <form id="stamp-revision-form" onSubmit={handleReturnRevision} className="space-y-3">
          <Textarea
            label="Revision Note"
            required
            rows={3}
            placeholder="Describe required stamp or placement adjustments..."
            value={revisionNote}
            onChange={(e) => setRevisionNote(e.target.value)}
          />
        </form>
      </Modal>

      <ConfirmModal
        isOpen={Boolean(confirmDeleteDoc)}
        title="Delete Stamped Document"
        message={`Delete "${confirmDeleteDoc?.document_code}"? This cannot be undone.`}
        onConfirm={handleDeleteDocument}
        onCancel={() => setConfirmDeleteDoc(null)}
      />

      <SignaturePadModal
        isOpen={signatureModalOpen}
        onClose={() => setSignatureModalOpen(false)}
        defaultSignerName={user?.name || user?.username || ""}
        onSaveToLibrary={handleSaveCustomStamp}
        onInsertSignature={(tpl) =>
          handlePlaceStamp(tpl, undefined, { rotation: 0, pageTargetMode: "SINGLE" })
        }
      />

      <DynamicTextStampModal
        isOpen={dynamicTextModalOpen}
        onClose={() => setDynamicTextModalOpen(false)}
        currentPage={currentPage}
        totalPages={pageCount}
        docCode={editingDoc?.document_code}
        actorName={user?.name || user?.username}
        onInsertDynamicStamp={(tpl, target) =>
          handlePlaceStamp(tpl, undefined, {
            pageTargetMode: target.mode,
            pageRangeSpec: target.rangeSpec,
          })
        }
      />

      <WatermarkStudioModal
        isOpen={watermarkModalOpen}
        onClose={() => setWatermarkModalOpen(false)}
        currentPage={currentPage}
        totalPages={pageCount}
        docCode={editingDoc?.document_code}
        savedStamps={savedStamps}
        onInsertWatermark={(tpl, opts) =>
          handlePlaceStamp(tpl, undefined, {
            rotation: opts.rotation,
            pageTargetMode: opts.pageMode,
            pageRangeSpec: opts.rangeSpec,
          })
        }
      />

      <LivePdfPreviewModal
        isOpen={livePreviewOpen}
        onClose={() => setLivePreviewOpen(false)}
        sourcePdfAssetId={sourcePdfAssetId}
        stampType={stampType}
        docCode={editingDoc?.document_code}
        docTitle={docTitle}
        placements={placements}
        authHeaders={authHeaders}
      />
    </div>
  );
}
