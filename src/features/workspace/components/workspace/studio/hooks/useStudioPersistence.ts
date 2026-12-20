import React, { useState, useEffect, useCallback } from "react";
import {
  DocBlock,
  DocumentMetaEnvelope,
  LayoutPreset,
  TargetDepartment,
} from "@/types/workspace";
import { apiFetch } from "@/utils/api";
import { extractDocumentMeta, stripMetaBlocks } from "@/services/documentExportService";

interface UseStudioPersistenceParams {
  documentId?: string | null;
  initialVersion?: number;
  initialStatus?: string;
  actorUsername: string;
  isSaving?: boolean;
  dirty: boolean;
  docTitle: string;
  docType: string;
  department: string;
  layoutPreset: LayoutPreset;
  customWidthMm: number;
  customHeightMm: number;
  targetAuthRole: string;
  targetAuthDept: TargetDepartment;
  targetAuthName: string;
  getBlocksWithMeta: () => DocBlock[];
  hydrateImportedMeta: (meta: DocumentMetaEnvelope) => void;
  applyBlocks: (next: DocBlock[], opts?: { history?: boolean }) => void;
  setDocTitle: React.Dispatch<React.SetStateAction<string>>;
  setLayoutPreset: React.Dispatch<React.SetStateAction<LayoutPreset>>;
  setDirty: React.Dispatch<React.SetStateAction<boolean>>;
  setLastSavedAt: React.Dispatch<React.SetStateAction<Date | null>>;
  notify: (text: string, tone?: "info" | "success" | "error") => void;
}

export function useStudioPersistence({
  documentId,
  initialVersion = 1,
  initialStatus,
  actorUsername,
  isSaving,
  dirty,
  docTitle,
  docType,
  department,
  layoutPreset,
  customWidthMm,
  customHeightMm,
  targetAuthRole,
  targetAuthDept,
  targetAuthName,
  getBlocksWithMeta,
  hydrateImportedMeta,
  applyBlocks,
  setDocTitle,
  setLayoutPreset,
  setDirty,
  setLastSavedAt,
  notify,
}: UseStudioPersistenceParams) {
  const [serverVersion, setServerVersion] = useState<number>(initialVersion || 1);
  const [autosaveState, setAutosaveState] = useState<
    "idle" | "saving" | "saved" | "error" | "conflict"
  >("idle");
  const [autosaveError, setAutosaveError] = useState<string | null>(null);
  const [lockInfo, setLockInfo] = useState<{
    lockedBy: string | null;
    expiresAt: string | null;
    isLockedByOther: boolean;
  }>({ lockedBy: null, expiresAt: null, isLockedByOther: false });

  const canAutoPersist = Boolean(
    documentId &&
      initialStatus !== "APPROVED" &&
      initialStatus !== "ARCHIVED" &&
      initialStatus !== "PENDING_APPROVAL"
  );

  const acquireOrRefreshLock = useCallback(
    async (force = false) => {
      if (!canAutoPersist || !documentId) return;
      try {
        const res = await apiFetch(
          `/api/workspace-documents/${encodeURIComponent(documentId)}/lock`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "acquire", force }),
          },
          actorUsername
        );
        if (res.status === 423) {
          const d = (res.data as any) || {};
          setLockInfo({
            lockedBy: d.locked_by || "another user",
            expiresAt: d.expires_at || null,
            isLockedByOther: true,
          });
          return;
        }
        if (res.ok) {
          const d = (res.data as any)?.data || {};
          setLockInfo({
            lockedBy: d.locked_by || actorUsername,
            expiresAt: d.expires_at || null,
            isLockedByOther: false,
          });
          if (typeof d.current_version === "number" && d.current_version > serverVersion) {
            setServerVersion(d.current_version);
          }
        }
      } catch {
        // non-blocking lock heartbeat
      }
    },
    [canAutoPersist, documentId, actorUsername, serverVersion]
  );

  useEffect(() => {
    if (!canAutoPersist || !documentId) return;
    acquireOrRefreshLock(false);
    const interval = setInterval(() => {
      acquireOrRefreshLock(false);
    }, 90000);
    return () => {
      clearInterval(interval);
      apiFetch(
        `/api/workspace-documents/${encodeURIComponent(documentId)}/lock`,
        { method: "DELETE" },
        actorUsername
      ).catch(() => {});
    };
  }, [canAutoPersist, documentId, actorUsername]);

  const performAutosave = useCallback(async () => {
    if (!canAutoPersist || !documentId || lockInfo.isLockedByOther || isSaving) return;
    setAutosaveState("saving");
    setAutosaveError(null);
    try {
      const contentWithMeta = getBlocksWithMeta();
      const res = await apiFetch(
        `/api/workspace-documents/${encodeURIComponent(documentId)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: docTitle.trim() || "Untitled Document",
            document_type: docType,
            department: department || "General",
            content: contentWithMeta,
            layout_preset: layoutPreset,
            custom_width_mm: layoutPreset === "CUSTOM" ? customWidthMm : null,
            custom_height_mm: layoutPreset === "CUSTOM" ? customHeightMm : null,
            authorization_role: targetAuthRole,
            authorization_department: targetAuthDept,
            authorization_user_name: targetAuthName.trim(),
            expected_version: serverVersion,
            autosave: true,
          }),
        },
        actorUsername
      );
      if (res.status === 409) {
        const d = (res.data as any) || {};
        setAutosaveState("conflict");
        setAutosaveError(
          d.error ||
            `Version conflict: server is at v${d.current_version ?? serverVersion + 1}. Reload latest version.`
        );
        return;
      }
      if (res.status === 423) {
        const d = (res.data as any) || {};
        setLockInfo({
          lockedBy: d.locked_by || "another user",
          expiresAt: d.expires_at || null,
          isLockedByOther: true,
        });
        setAutosaveState("error");
        setAutosaveError(d.error || "Document locked by another user.");
        return;
      }
      if (!res.ok) {
        const d = (res.data as any) || {};
        setAutosaveState("error");
        setAutosaveError(d.error || "Autosave failed.");
        return;
      }
      const returnedVersion = (res.data as any)?.data?.current_version;
      if (typeof returnedVersion === "number") setServerVersion(returnedVersion);
      setAutosaveState("saved");
      setAutosaveError(null);
      setDirty(false);
      setLastSavedAt(new Date());
    } catch (err: any) {
      setAutosaveState("error");
      setAutosaveError(err?.message || "Network error during autosave.");
    }
  }, [
    canAutoPersist,
    documentId,
    lockInfo.isLockedByOther,
    isSaving,
    getBlocksWithMeta,
    docTitle,
    docType,
    department,
    layoutPreset,
    customWidthMm,
    customHeightMm,
    targetAuthRole,
    targetAuthDept,
    targetAuthName,
    serverVersion,
    actorUsername,
    setDirty,
    setLastSavedAt,
  ]);

  useEffect(() => {
    if (!dirty || !canAutoPersist || lockInfo.isLockedByOther || autosaveState === "conflict") return;
    const timer = setTimeout(() => {
      performAutosave();
    }, 2500);
    return () => clearTimeout(timer);
  }, [dirty, canAutoPersist, lockInfo.isLockedByOther, autosaveState, performAutosave]);

  const reloadLatestFromServer = useCallback(async () => {
    if (!documentId) return;
    try {
      const res = await apiFetch(
        `/api/workspace-documents/${encodeURIComponent(documentId)}`,
        {},
        actorUsername
      );
      if (!res.ok) {
        notify("Failed to reload latest document version.", "error");
        return;
      }
      const d = (res.data as any)?.data || res.data;
      if (!d) return;
      const rawContent = Array.isArray(d.content)
        ? d.content
        : typeof d.content_json === "string"
        ? JSON.parse(d.content_json || "[]")
        : [];
      const meta = extractDocumentMeta(rawContent);
      hydrateImportedMeta(meta);
      applyBlocks(stripMetaBlocks(rawContent), { history: false });
      if (d.title) setDocTitle(d.title);
      if (d.layout_preset) setLayoutPreset(d.layout_preset);
      if (typeof d.current_version === "number") setServerVersion(d.current_version);
      setDirty(false);
      setAutosaveState("saved");
      setAutosaveError(null);
      notify(`Reloaded latest server revision (v${d.current_version || 1}).`, "success");
    } catch {
      notify("Error reloading latest server document.", "error");
    }
  }, [
    documentId,
    actorUsername,
    hydrateImportedMeta,
    applyBlocks,
    setDocTitle,
    setLayoutPreset,
    setDirty,
    notify,
  ]);

  const forceTakeEditLock = useCallback(async () => {
    await acquireOrRefreshLock(true);
    notify("Edit lock refreshed.", "info");
  }, [acquireOrRefreshLock, notify]);

  return {
    serverVersion,
    setServerVersion,
    autosaveState,
    setAutosaveState,
    autosaveError,
    setAutosaveError,
    lockInfo,
    setLockInfo,
    performAutosave,
    reloadLatestFromServer,
    forceTakeEditLock,
  };
}
