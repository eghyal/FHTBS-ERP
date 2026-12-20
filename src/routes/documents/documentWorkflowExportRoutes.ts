import { Router } from "express";
import crypto from "crypto";
import db from "../../db/database.ts";
import { outboxService } from "../../services/outboxService.ts";
import { type AuthenticatedRequest } from "../../middleware/auth.ts";
import { canUserApproveDepartment, normalizeDepartmentToRole } from "../../constants/rbac.ts";
import { isValidDailyAuthKey } from "../../utils/auth.ts";
import {
  createOnlyOfficeSession,
  extractBlocksFromDocxBuffer,
  generateDeterministicPdfBuffer,
  generateDocxBinaryBuffer,
  signDocumentAccessToken,
  verifyDocumentAccessToken,
} from "../../services/docxExportService.ts";
import {
  applyMailMergeToBlocks,
  exportBlocksToHtml,
  exportBlocksToMarkdown,
  exportBlocksToPlainText,
  extractDocumentMeta,
  stripMetaBlocks,
} from "../../services/documentExportService.ts";
import {
  initWorkspaceTable,
  generateNextDocumentCode,
  recordDocumentEvent,
  saveDocxArtifactToDisk,
  savePdfArtifactToDisk,
  workspaceDocPayloadSchema,
  workspaceDocUpdateSchema,
  resolveRoleAndDept,
  extractRoutingFromContent,
  synchronizeSignatureBlocksRouting,
  parseAndValidateBlocks,
  isExecutiveOrFc,
  isPrivateDraftStatus,
  canUserReadDocument,
  canUserMutateDraft,
  canTokenAccessPrivateDraft,
  getActiveLock,
} from "../documentRouteHelpers.ts";

export const documentWorkflowExportRouter = Router();

// 6. Submit Document for Approval (Atomic transaction + RBAC owner check + Idempotency) (P0-02, P0-04, P1-06)
const handleSubmitApproval = (req: any, res: any) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);

    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    const idempotencyKey =
      req.body?.idempotency_key || (req.headers["x-idempotency-key"] as string) || null;

    // Idempotent replay support
    if (
      existing.status === "PENDING_APPROVAL" &&
      idempotencyKey &&
      existing.idempotency_key === idempotencyKey
    ) {
      return res.json({
        success: true,
        idempotent: true,
        message: `Document ${existing.document_code} already submitted (idempotent).`,
        data: {
          id,
          status: "PENDING_APPROVAL",
          current_version: existing.current_version || 1,
          authorization_role: existing.authorization_role,
          authorization_department: existing.authorization_department,
        },
      });
    }

    if (existing.status === "APPROVED" || existing.status === "ARCHIVED") {
      return res.status(400).json({ error: `Cannot submit an already ${existing.status} document.` });
    }

    if (
      existing.status !== "DRAFT" &&
      existing.status !== "REVISION_REQUIRED" &&
      existing.status !== "PENDING_STAMP" &&
      existing.status !== "STAMPED"
    ) {
      return res.status(400).json({
        error: `Cannot submit document from status '${existing.status}'. Must be DRAFT, REVISION_REQUIRED, PENDING_STAMP, or STAMPED.`,
      });
    }

    // P0-02 Owner or FC/Admin verification
    if (!canUserMutateDraft(existing, authReq)) {
      return res.status(403).json({
        error: "Forbidden: Only the document creator or FC can submit this document for approval.",
      });
    }

    const {
      content,
      title,
      department,
      layout_preset,
      custom_width_mm,
      custom_height_mm,
      authorization_role,
      authorization_department,
      authorization_user_name,
    } = req.body || {};
    const nowIso = new Date().toISOString();

    let contentJson = existing.content_json;
    let parsedBlocks: any[] = [];
    try {
      parsedBlocks = JSON.parse(existing.content_json || "[]");
    } catch (_) {}

    const explicitRoute = resolveRoleAndDept(authorization_department, authorization_role);
    let finalAuthRole = explicitRoute?.role || authorization_role || existing.authorization_role;
    let finalAuthDept = explicitRoute?.department || authorization_department || existing.authorization_department;

    if (content !== undefined) {
      const checked = parseAndValidateBlocks(content);
      if (!checked.ok) {
        return res.status(400).json({ error: checked.error });
      }
      parsedBlocks = checked.blocks;
      const autoRoute = extractRoutingFromContent(parsedBlocks);
      if (autoRoute) {
        finalAuthRole = autoRoute.role;
        finalAuthDept = autoRoute.department;
        parsedBlocks = synchronizeSignatureBlocksRouting(parsedBlocks, finalAuthDept, finalAuthRole);
      } else {
        finalAuthRole = "HR_MANAGER";
        finalAuthDept = "HR";
      }
      contentJson = JSON.stringify(parsedBlocks);
    } else {
      const autoRoute = extractRoutingFromContent(parsedBlocks);
      if (autoRoute) {
        finalAuthRole = autoRoute.role;
        finalAuthDept = autoRoute.department;
        parsedBlocks = synchronizeSignatureBlocksRouting(parsedBlocks, finalAuthDept, finalAuthRole);
      } else {
        finalAuthRole = "HR_MANAGER";
        finalAuthDept = "HR";
      }
      contentJson = JSON.stringify(parsedBlocks);
    }

    const currentUserId = authReq.userId || authReq.user?.id || "system";
    const currentUsername = authReq.username || authReq.user?.username || "system";
    const currentUserRole = authReq.userRole || authReq.user?.role || "STAFF";
    const nextVersion = Number(existing.current_version || 1) + 1;
    const nextTitle = title?.trim() || existing.title;
    const nextCustomWidthMm = Number(custom_width_mm ?? existing.custom_width_mm) || 210;
    const nextCustomHeightMm = Number(custom_height_mm ?? existing.custom_height_mm) || 297;

    const docxArtifact = generateDocxBinaryBuffer({
      id,
      document_code: existing.document_code,
      title: nextTitle,
      document_type: existing.document_type,
      department: department || existing.department,
      layout_preset: (layout_preset || existing.layout_preset || "A4_PORTRAIT") as any,
      custom_width_mm: nextCustomWidthMm,
      custom_height_mm: nextCustomHeightMm,
      status: "PENDING_APPROVAL",
      blocks: parsedBlocks,
    });
    const docxPath = saveDocxArtifactToDisk(id, nextVersion, docxArtifact.buffer);

    const runTx = db.transaction(() => {
      db.prepare(`
        UPDATE workspace_documents SET
          title = COALESCE(?, title),
          department = COALESCE(?, department),
          layout_preset = COALESCE(?, layout_preset),
          custom_width_mm = ?,
          custom_height_mm = ?,
          current_version = ?,
          content_json = ?,
          docx_file_path = ?,
          file_hash = ?,
          authorization_role = ?,
          authorization_department = ?,
          authorization_user_name = COALESCE(?, authorization_user_name),
          status = 'PENDING_APPROVAL',
          idempotency_key = COALESCE(?, idempotency_key),
          updated_at = ?
        WHERE id = ?
      `).run(
        title?.trim() || null,
        department || null,
        layout_preset || null,
        nextCustomWidthMm,
        nextCustomHeightMm,
        nextVersion,
        contentJson,
        docxPath,
        docxArtifact.sha256,
        finalAuthRole,
        finalAuthDept,
        authorization_user_name ?? null,
        idempotencyKey,
        nowIso,
        id
      );

      const verId = `WSV-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      db.prepare(`
        INSERT INTO workspace_document_versions (
          id, document_id, version, file_path, file_hash, file_size,
          content_json, created_by_user_id, created_by_username, change_summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        verId,
        id,
        nextVersion,
        docxPath,
        docxArtifact.sha256,
        docxArtifact.size,
        contentJson,
        currentUserId,
        currentUsername,
        `Submitted for approval to ${finalAuthDept} (${finalAuthRole})`,
        nowIso
      );

      recordDocumentEvent({
        documentId: id,
        actorUserId: currentUserId,
        actorUsername: currentUsername,
        actorRole: currentUserRole,
        eventType: "SUBMITTED",
        fromStatus: existing.status,
        toStatus: "PENDING_APPROVAL",
        note: `Submitted to ${finalAuthDept} (${finalAuthRole})`,
        createdAt: nowIso,
      });

      // Clear editing lock upon submission
      db.prepare("DELETE FROM workspace_document_locks WHERE document_id = ?").run(id);

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        id,
        "UPDATE",
        {
          id,
          status: "PENDING_APPROVAL",
          current_version: nextVersion,
          file_hash: docxArtifact.sha256,
          authorization_role: finalAuthRole,
          authorization_department: finalAuthDept,
        }
      );
    });

    runTx();

    res.json({
      success: true,
      message: `Document ${existing.document_code} submitted for ${finalAuthRole} approval.`,
      data: {
        id,
        status: "PENDING_APPROVAL",
        current_version: nextVersion,
        file_hash: docxArtifact.sha256,
        authorization_role: finalAuthRole,
        authorization_department: finalAuthDept,
      },
    });
  } catch (err: any) {
    console.error("Error submitting document for approval:", err);
    res.status(500).json({ error: "Failed to submit document: " + err.message });
  }
};

documentWorkflowExportRouter.post("/api/workspace-documents/:id/submit", handleSubmitApproval);
documentWorkflowExportRouter.post("/api/workspace-documents/:id/submit-approval", handleSubmitApproval);

// 7. Approve Document (P0-02, P0-03, P0-07, P1-06)
documentWorkflowExportRouter.post("/api/workspace-documents/:id/approve", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;

    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    if (existing.status !== "PENDING_APPROVAL") {
      return res.status(400).json({
        error: `Cannot approve document with status '${existing.status}'. Only PENDING_APPROVAL documents can be approved.`,
      });
    }

    // P0-02 Department RBAC & Level Enforcement + SLA Escalation Override
    const userRole = authReq.userRole || authReq.user?.role || "";
    const userLevel = authReq.userLevel || authReq.user?.level || "STAFF";
    const authDept = existing.authorization_department || existing.department;
    const escalatedTo = existing.escalated_to || "";

    const isEscalatedTarget =
      escalatedTo &&
      (canUserApproveDepartment(userRole, escalatedTo, userLevel) ||
        userRole.toUpperCase() === escalatedTo.toUpperCase());

    if (
      !canUserApproveDepartment(userRole, authDept, userLevel) &&
      !canUserApproveDepartment(userRole, existing.authorization_role, userLevel) &&
      !isEscalatedTarget
    ) {
      return res.status(403).json({
        error: `Unauthorized: User role '${userRole}' (${userLevel}) does not have authority to approve documents for department '${authDept}' or role '${existing.authorization_role}'. Minimum SUPERVISOR or MANAGER level required.`,
      });
    }

    // P0-03 Verified identity strictly from JWT session
    const approverUserId = authReq.userId || authReq.user?.id || "system";
    const approverUsername = authReq.username || authReq.user?.username || "approver";
    const approverName = authReq.user?.name || approverUsername || "Authorized Approver";
    const nowIso = new Date().toISOString();

    // Optional 6-digit Daily Auth Key verification (when submitted from ERP AuthorizeDocModal)
    const rawPin = req.body?.pin || req.body?.daily_key || req.body?.authPin;
    if (rawPin && typeof rawPin === "string" && rawPin.trim() !== "") {
      if (!isValidDailyAuthKey(approverUsername, rawPin.trim())) {
        return res.status(400).json({
          error: "Invalid 6-digit Daily Auth Key. Please verify your active daily key in your profile header.",
        });
      }
    }
    const approvalNote = typeof req.body?.approval_note === "string" ? req.body.approval_note.trim() : "";

    let parsedBlocks: any[] = [];
    try {
      parsedBlocks = JSON.parse(existing.content_json || "[]");
    } catch (_) {}

    const curVer = Number(existing.current_version || 1);
    const approvedBlocks = (Array.isArray(parsedBlocks) ? parsedBlocks : []).map((b) => {
      if (
        b &&
        (b.type === "SIGNATURE_STAMP" ||
          b.type === "DUAL_SIGNATURE" ||
          b.type === "signature")
      ) {
        return {
          ...b,
          signatoryName: b.signatoryName || approverName,
        };
      }
      return b;
    });
    const approvedContentJson = JSON.stringify(approvedBlocks);

    const docxArtifact = generateDocxBinaryBuffer({
      id,
      document_code: existing.document_code,
      title: existing.title,
      document_type: existing.document_type,
      department: existing.department,
      layout_preset: existing.layout_preset || "A4_PORTRAIT",
      custom_width_mm: existing.custom_width_mm,
      custom_height_mm: existing.custom_height_mm,
      status: "APPROVED",
      blocks: approvedBlocks,
    });
    const docxPath = saveDocxArtifactToDisk(id, curVer, docxArtifact.buffer);

    const pdfArtifact = generateDeterministicPdfBuffer({
      id,
      document_code: existing.document_code,
      title: existing.title,
      document_type: existing.document_type,
      department: existing.department,
      layout_preset: existing.layout_preset || "A4_PORTRAIT",
      custom_width_mm: existing.custom_width_mm,
      custom_height_mm: existing.custom_height_mm,
      status: "APPROVED",
      authorization_department: existing.authorization_department,
      authorization_role: existing.authorization_role,
      approved_by: approverName,
      approved_at: nowIso,
      blocks: approvedBlocks,
    });
    const pdfPath = savePdfArtifactToDisk(id, curVer, pdfArtifact.buffer);

    const runTx = db.transaction(() => {
      db.prepare(`
        UPDATE workspace_documents SET
          status = 'APPROVED',
          content_json = ?,
          approved_by = ?,
          approved_by_user_id = ?,
          approved_by_username = ?,
          approved_by_role = ?,
          approved_at = ?,
          docx_file_path = ?,
          pdf_file_path = ?,
          file_hash = ?,
          approved_file_hash = ?,
          revision_note = NULL,
          locked_by_user_id = NULL,
          locked_by_username = NULL,
          locked_at = NULL,
          lock_expires_at = NULL,
          updated_at = ?
        WHERE id = ?
      `).run(
        approvedContentJson,
        approverName,
        approverUserId,
        approverUsername,
        userRole,
        nowIso,
        docxPath,
        pdfPath,
        docxArtifact.sha256,
        pdfArtifact.sha256,
        nowIso,
        id
      );

      db.prepare("DELETE FROM workspace_document_locks WHERE document_id = ?").run(id);

      try {
        db.prepare(`
          UPDATE workflow_approvals
          SET status = 'APPROVED', updated_at = ?
          WHERE document_type = 'Workspace Document' AND document_id = ?
        `).run(nowIso, id);
      } catch (_) {}

      recordDocumentEvent({
        documentId: id,
        actorUserId: approverUserId,
        actorUsername: approverUsername,
        actorRole: userRole,
        eventType: "APPROVED",
        fromStatus: "PENDING_APPROVAL",
        toStatus: "APPROVED",
        note: `Approved by ${approverName} (${userRole})${approvalNote ? ` — Note: ${approvalNote}` : ""}`,
        createdAt: nowIso,
      });

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        id,
        "UPDATE",
        {
          id,
          status: "APPROVED",
          approved_by: approverName,
          approved_by_username: approverUsername,
          approved_by_role: userRole,
          approved_at: nowIso,
          file_hash: docxArtifact.sha256,
          approved_file_hash: pdfArtifact.sha256,
        }
      );
    });

    runTx();

    res.json({
      success: true,
      message: `Document ${existing.document_code} has been officially APPROVED by ${approverName}.`,
      data: {
        id,
        status: "APPROVED",
        approved_by: approverName,
        approved_by_user_id: approverUserId,
        approved_by_username: approverUsername,
        approved_by_role: userRole,
        approved_at: nowIso,
        file_hash: docxArtifact.sha256,
        approved_file_hash: pdfArtifact.sha256,
      },
    });
  } catch (err: any) {
    console.error("Error approving workspace document:", err);
    res.status(500).json({ error: "Failed to approve document: " + err.message });
  }
});

// 8. Request Revision / Reject Document (P0-02, P0-03, P1-06)
documentWorkflowExportRouter.post("/api/workspace-documents/:id/revise", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const { revision_note } = req.body || {};

    if (!revision_note || typeof revision_note !== "string" || !revision_note.trim()) {
      return res.status(400).json({ error: "Revision note is required." });
    }

    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    if (existing.status !== "PENDING_APPROVAL") {
      return res.status(400).json({
        error: `Cannot request revision for document with status '${existing.status}'. Only PENDING_APPROVAL documents can be sent for revision.`,
      });
    }

    const userRole = authReq.userRole || authReq.user?.role || "";
    const authDept = existing.authorization_department || existing.department;

    if (
      !canUserApproveDepartment(userRole, authDept) &&
      !canUserApproveDepartment(userRole, existing.authorization_role)
    ) {
      return res.status(403).json({
        error: `Unauthorized: User role '${userRole}' does not have authority to reject/revise documents for department '${authDept}'.`,
      });
    }

    const reviserUserId = authReq.userId || authReq.user?.id || "system";
    const reviserUsername = authReq.username || authReq.user?.username || "manager";
    const reviserName = authReq.user?.name || reviserUsername || "Manager";
    const nowIso = new Date().toISOString();
    const formattedNote = `[${reviserName} (${userRole}) @ ${new Date().toLocaleDateString("id-ID")}] ${revision_note.trim()}`;

    const runTx = db.transaction(() => {
      db.prepare(`
        UPDATE workspace_documents SET
          status = 'REVISION_REQUIRED',
          revision_note = ?,
          updated_at = ?
        WHERE id = ?
      `).run(formattedNote, nowIso, id);

      recordDocumentEvent({
        documentId: id,
        actorUserId: reviserUserId,
        actorUsername: reviserUsername,
        actorRole: userRole,
        eventType: "REVISION_REQUESTED",
        fromStatus: "PENDING_APPROVAL",
        toStatus: "REVISION_REQUIRED",
        note: formattedNote,
        createdAt: nowIso,
      });

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        id,
        "UPDATE",
        { id, status: "REVISION_REQUIRED", revision_note: formattedNote }
      );
    });

    runTx();

    res.json({
      success: true,
      message: `Document ${existing.document_code} status set to Revision Required.`,
      data: {
        id,
        status: "REVISION_REQUIRED",
        revision_note: formattedNote,
      },
    });
  } catch (err: any) {
    console.error("Error requesting revision for workspace document:", err);
    res.status(500).json({ error: "Failed to request revision: " + err.message });
  }
});

// 9. Clone Document (for creating a new revision draft from an APPROVED document)
documentWorkflowExportRouter.post("/api/workspace-documents/:id/clone", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;

    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    if (!canUserMutateDraft(existing, authReq)) {
      return res.status(403).json({
        error: "Forbidden: Anda tidak dapat melanjutkan atau membuat revisi dari dokumen milik pengguna lain.",
      });
    }

    const newDocId = "WSD-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6);
    const newDocCode = generateNextDocumentCode();
    const nowIso = new Date().toISOString();

    const createdByUserId = authReq.userId || authReq.user?.id || "system";
    const createdByUsername = authReq.username || authReq.user?.username || "system";
    const createdByName = authReq.user?.name || createdByUsername;
    const createdByRole = authReq.userRole || authReq.user?.role || "STAFF";
    const newTitle = existing.status === "APPROVED" ? `[Revisi] ${existing.title}` : `${existing.title} (Salinan)`;

    let parsedBlocks: any[] = [];
    try {
      parsedBlocks = JSON.parse(existing.content_json || "[]");
    } catch (_) {}

    const docxArtifact = generateDocxBinaryBuffer({
      id: newDocId,
      document_code: newDocCode,
      title: newTitle,
      document_type: existing.document_type,
      department: existing.department,
      layout_preset: existing.layout_preset || "A4_PORTRAIT",
      status: "DRAFT",
      blocks: parsedBlocks,
    });
    const docxPath = saveDocxArtifactToDisk(newDocId, 1, docxArtifact.buffer);

    const runTx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workspace_documents (
          id, document_code, title, document_type, created_by_user_id, created_by_username, created_by_name,
          department, content_format, current_version, content_json, docx_file_path, file_hash,
          layout_preset, authorization_role, authorization_department,
          authorization_user_name, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DOCX', 1, ?, ?, ?, ?, ?, ?, '', 'DRAFT', ?, ?)
      `).run(
        newDocId,
        newDocCode,
        newTitle,
        existing.document_type,
        createdByUserId,
        createdByUsername,
        createdByName,
        existing.department,
        existing.content_json,
        docxPath,
        docxArtifact.sha256,
        existing.layout_preset,
        existing.authorization_role,
        existing.authorization_department,
        nowIso,
        nowIso
      );

      const verId = `WSV-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      db.prepare(`
        INSERT INTO workspace_document_versions (
          id, document_id, version, file_path, file_hash, file_size,
          content_json, created_by_user_id, created_by_username, change_summary, created_at
        ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        verId,
        newDocId,
        docxPath,
        docxArtifact.sha256,
        docxArtifact.size,
        existing.content_json,
        createdByUserId,
        createdByUsername,
        `Cloned from ${existing.document_code}`,
        nowIso
      );

      recordDocumentEvent({
        documentId: newDocId,
        actorUserId: createdByUserId,
        actorUsername: createdByUsername,
        actorRole: createdByRole,
        eventType: "CREATED",
        fromStatus: null,
        toStatus: "DRAFT",
        note: `Cloned from ${existing.document_code} (${existing.id})`,
        createdAt: nowIso,
      });

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        newDocId,
        "CREATE",
        {
          id: newDocId,
          document_code: newDocCode,
          title: newTitle,
          status: "DRAFT",
          cloned_from: existing.id,
        }
      );
    });

    runTx();

    res.json({
      success: true,
      message: `Document cloned as new draft ${newDocCode}.`,
      data: {
        id: newDocId,
        document_code: newDocCode,
        title: newTitle,
        status: "DRAFT",
        current_version: 1,
        file_hash: docxArtifact.sha256,
      },
    });
  } catch (err: any) {
    console.error("Error cloning document:", err);
    res.status(500).json({ error: "Failed to clone document: " + err.message });
  }
});

// 10. Delete Document (P0-07)
documentWorkflowExportRouter.delete("/api/workspace-documents/:id", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);

    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    // P0-07 Immutability Guard: APPROVED, ARCHIVED, or PENDING_APPROVAL documents cannot be deleted
    if (existing.status === "APPROVED" || existing.status === "ARCHIVED") {
      return res.status(403).json({
        error: `Forbidden: ${existing.status} documents are legally locked and immutable records. They cannot be deleted.`,
      });
    }

    if (existing.status === "PENDING_APPROVAL") {
      return res.status(403).json({
        error: "Forbidden: Cannot delete a document while in PENDING_APPROVAL. Cancel submission first.",
      });
    }

    if (!canUserMutateDraft(existing, authReq)) {
      return res.status(403).json({
        error: "Forbidden: Anda tidak dapat menghapus dokumen milik pengguna lain.",
      });
    }

    const runTx = db.transaction(() => {
      db.prepare("DELETE FROM workspace_document_locks WHERE document_id = ?").run(id);
      db.prepare("DELETE FROM workspace_document_versions WHERE document_id = ?").run(id);
      db.prepare("DELETE FROM workspace_document_events WHERE document_id = ?").run(id);
      db.prepare("DELETE FROM workspace_documents WHERE id = ?").run(id);

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        id,
        "DELETE",
        { id, document_code: existing.document_code }
      );
    });

    runTx();

    res.json({ success: true, message: `Document ${existing.document_code} deleted.` });
  } catch (err: any) {
    console.error("Error deleting workspace document:", err);
    res.status(500).json({ error: "Failed to delete document: " + err.message });
  }
});

// 11. Cancel Submission (revert from PENDING_APPROVAL back to DRAFT)
documentWorkflowExportRouter.post("/api/workspace-documents/:id/cancel-submission", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);

    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    if (existing.status !== "PENDING_APPROVAL") {
      return res.status(400).json({
        error: "Only documents with status PENDING_APPROVAL can have submission cancelled.",
      });
    }

    if (!canUserMutateDraft(existing, authReq)) {
      return res.status(403).json({ error: "Forbidden: Only author or Admin can cancel submission." });
    }

    const actorUserId = authReq.userId || authReq.user?.id || "system";
    const actorUsername = authReq.username || authReq.user?.username || "system";
    const actorRole = authReq.userRole || authReq.user?.role || "STAFF";
    const nowIso = new Date().toISOString();

    const runTx = db.transaction(() => {
      db.prepare(`
        UPDATE workspace_documents
        SET status = 'DRAFT', idempotency_key = NULL, updated_at = ?
        WHERE id = ?
      `).run(nowIso, id);

      recordDocumentEvent({
        documentId: id,
        actorUserId,
        actorUsername,
        actorRole,
        eventType: "CANCELLED_SUBMISSION",
        fromStatus: "PENDING_APPROVAL",
        toStatus: "DRAFT",
        note: "Submission cancelled by author; reverted to DRAFT",
        createdAt: nowIso,
      });

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        id,
        "UPDATE",
        { id, status: "DRAFT" }
      );
    });

    runTx();

    res.json({
      success: true,
      message: "Document submission cancelled, reverted to DRAFT.",
      data: { id, status: "DRAFT" },
    });
  } catch (err: any) {
    console.error("Error cancelling submission:", err);
    res.status(500).json({ error: err.message });
  }
});

// 12. Archive Document (Strictly APPROVED -> ARCHIVED, FC / Admin only)
documentWorkflowExportRouter.post("/api/workspace-documents/:id/archive", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    const userRole = authReq.userRole || authReq.user?.role || "";
    if (!isExecutiveOrFc(userRole, authReq.userLevel)) {
      return res.status(403).json({
        error: "Forbidden: Only Factory Controller (FC) or Admin can archive approved documents.",
      });
    }

    if (existing.status !== "APPROVED") {
      return res.status(400).json({
        error: `Only APPROVED documents can be archived (current status: '${existing.status}').`,
      });
    }

    const actorUserId = authReq.userId || authReq.user?.id || "system";
    const actorUsername = authReq.username || authReq.user?.username || "system";
    const nowIso = new Date().toISOString();

    const runTx = db.transaction(() => {
      db.prepare(`UPDATE workspace_documents SET status = 'ARCHIVED', updated_at = ? WHERE id = ?`).run(
        nowIso,
        id
      );

      recordDocumentEvent({
        documentId: id,
        actorUserId,
        actorUsername,
        actorRole: userRole,
        eventType: "ARCHIVED",
        fromStatus: "APPROVED",
        toStatus: "ARCHIVED",
        note: "Archived by Factory Controller / Admin",
        createdAt: nowIso,
      });

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        id,
        "UPDATE",
        { id, status: "ARCHIVED" }
      );
    });

    runTx();

    res.json({
      success: true,
      message: "Document archived successfully.",
      data: { id, status: "ARCHIVED" },
    });
  } catch (err: any) {
    console.error("Error archiving document:", err);
    res.status(500).json({ error: err.message });
  }
});

// 13. Heartbeat Lock for Multi-User Safety (P0-08 / P0-09)
documentWorkflowExportRouter.post("/api/workspace-documents/:id/lock", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const currentUserId = authReq.userId || authReq.user?.id || "unknown";
    const currentUsername = authReq.username || authReq.user?.username || "unknown_user";
    const currentUserRole = authReq.userRole || authReq.user?.role || "STAFF";
    const forceTakeover = Boolean(req.body?.force) && isExecutiveOrFc(currentUserRole, authReq.userLevel);
    const action = req.body?.action || "acquire";

    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    if (!canUserReadDocument(existing, authReq) || !canUserMutateDraft(existing, authReq)) {
      return res.status(403).json({
        error: "Forbidden: Anda tidak dapat mengakses atau mengunci dokumen milik pengguna lain.",
      });
    }

    const activeLock = getActiveLock(id);

    if (action === "release" || action === "unlock") {
      if (
        activeLock &&
        activeLock.locked_by_username !== currentUsername &&
        !forceTakeover &&
        !isExecutiveOrFc(currentUserRole, authReq.userLevel)
      ) {
        return res.status(403).json({ error: "Cannot release a lock owned by another user." });
      }
      db.prepare("DELETE FROM workspace_document_locks WHERE document_id = ?").run(id);
      db.prepare(`
        UPDATE workspace_documents
        SET locked_by_user_id = NULL, locked_by_username = NULL, locked_at = NULL, lock_expires_at = NULL
        WHERE id = ?
      `).run(id);
      return res.json({ success: true, locked: false, message: "Lock released." });
    }

    if (existing.status === "APPROVED" || existing.status === "ARCHIVED") {
      return res.status(409).json({ error: `Cannot lock an ${existing.status} document: immutable record.` });
    }

    if (activeLock && activeLock.locked_by_username !== currentUsername && !forceTakeover) {
      return res.status(423).json({
        error: `Document is already locked by '${activeLock.locked_by_username}' until ${activeLock.expires_at}.`,
        code: "LOCKED_BY_OTHER_USER",
        locked_by: activeLock.locked_by_username,
        expires_at: activeLock.expires_at,
      });
    }

    const now = new Date();
    const expires = new Date(now.getTime() + 120000); // 2 minutes heartbeat
    const nowIso = now.toISOString();
    const expIso = expires.toISOString();

    const runTx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workspace_document_locks (document_id, locked_by_user_id, locked_by_username, locked_at, expires_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(document_id) DO UPDATE SET
          locked_by_user_id = excluded.locked_by_user_id,
          locked_by_username = excluded.locked_by_username,
          locked_at = excluded.locked_at,
          expires_at = excluded.expires_at
      `).run(id, currentUserId, currentUsername, nowIso, expIso);

      db.prepare(`
        UPDATE workspace_documents
        SET locked_by_user_id = ?, locked_by_username = ?, locked_at = ?, lock_expires_at = ?
        WHERE id = ?
      `).run(currentUserId, currentUsername, nowIso, expIso, id);
    });

    runTx();

    res.json({
      success: true,
      locked: true,
      data: {
        document_id: id,
        locked_by: currentUsername,
        locked_by_user_id: currentUserId,
        locked_at: nowIso,
        expires_at: expIso,
        current_version: Number(existing.current_version || 1),
      },
    });
  } catch (err: any) {
    console.error("Error updating document lock:", err);
    res.status(500).json({ error: err.message });
  }
});

// 13b. Release Lock
documentWorkflowExportRouter.delete("/api/workspace-documents/:id/lock", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const currentUsername = authReq.username || authReq.user?.username || "";
    const currentUserRole = authReq.userRole || authReq.user?.role || "";

    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }
    if (!canUserReadDocument(existing, authReq) || (isPrivateDraftStatus(existing.status) && !canUserMutateDraft(existing, authReq))) {
      return res.status(403).json({ error: "Forbidden: Anda tidak dapat membuka kunci dokumen milik pengguna lain." });
    }

    const activeLock = getActiveLock(id);
    if (
      activeLock &&
      activeLock.locked_by_username !== currentUsername &&
      !isExecutiveOrFc(currentUserRole, authReq.userLevel)
    ) {
      return res.status(403).json({ error: "Cannot release a lock owned by another user." });
    }

    db.prepare("DELETE FROM workspace_document_locks WHERE document_id = ?").run(id);
    db.prepare(`
      UPDATE workspace_documents
      SET locked_by_user_id = NULL, locked_by_username = NULL, locked_at = NULL, lock_expires_at = NULL
      WHERE id = ?
    `).run(id);

    res.json({ success: true, message: "Lock released." });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 14. Document Version History (P0-09)
documentWorkflowExportRouter.get("/api/workspace-documents/:id/versions", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }
    if (!canUserReadDocument(existing, authReq)) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const rawVersions: any[] = db
      .prepare(`
        SELECT * FROM workspace_document_versions
        WHERE document_id = ?
        ORDER BY version DESC
      `)
      .all(id);

    const versions = rawVersions.map((v) => ({
      ...v,
      documentId: v.document_id,
      contentHash: v.file_hash,
      docxPath: v.file_path,
      createdBy: v.created_by_user_id,
      createdByName: v.created_by_username,
      changeSummary: v.change_summary,
      createdAt: v.created_at,
    }));

    res.json({ success: true, data: versions, versions });
  } catch (err: any) {
    console.error("Error fetching document versions:", err);
    res.status(500).json({ error: err.message });
  }
});

// 14b. Document Audit Events History (P1-07)
documentWorkflowExportRouter.get("/api/workspace-documents/:id/events", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }
    if (!canUserReadDocument(existing, authReq)) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const rawEvents: any[] = db
      .prepare(`
        SELECT * FROM workspace_document_events
        WHERE document_id = ?
        ORDER BY created_at DESC
      `)
      .all(id);

    const events = rawEvents.map((e) => ({
      ...e,
      documentId: e.document_id,
      eventType: e.event_type,
      actorId: e.actor_user_id,
      actorName: e.actor_username,
      actorRole: e.actor_role,
      previousStatus: e.from_status,
      nextStatus: e.to_status,
      notes: e.note,
      createdAt: e.created_at,
    }));

    res.json({ success: true, data: events, events });
  } catch (err: any) {
    console.error("Error fetching document events:", err);
    res.status(500).json({ error: err.message });
  }
});

// 15. Restore Document Version (P0-09 & P1-06)
const handleRestoreVersion = (req: any, res: any) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const version = req.params.version ?? req.body?.version;

    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    if (existing.status === "APPROVED" || existing.status === "ARCHIVED" || existing.status === "PENDING_APPROVAL") {
      return res.status(403).json({
        error: `Cannot restore version while document is in '${existing.status}' status.`,
      });
    }

    if (!canUserMutateDraft(existing, authReq)) {
      return res.status(403).json({
        error: "Forbidden: Only the document author or Factory Controller can restore versions.",
      });
    }

    const targetVersion: any = db
      .prepare(`
        SELECT * FROM workspace_document_versions
        WHERE document_id = ? AND version = ?
      `)
      .get(id, Number(version));

    if (!targetVersion) {
      return res.status(404).json({ error: `Version ${version} not found for document.` });
    }

    let restoredBlocks: any[] = [];
    try {
      restoredBlocks = JSON.parse(targetVersion.content_json || "[]");
    } catch (_) {}

    const currentUserId = authReq.userId || authReq.user?.id || "system";
    const currentUsername = authReq.username || authReq.user?.username || "system";
    const currentUserRole = authReq.userRole || authReq.user?.role || "STAFF";
    const nextVersion = Number(existing.current_version || 1) + 1;
    const nowIso = new Date().toISOString();

    const docxArtifact = generateDocxBinaryBuffer({
      id,
      document_code: existing.document_code,
      title: existing.title,
      document_type: existing.document_type,
      department: existing.department,
      layout_preset: existing.layout_preset || "A4_PORTRAIT",
      status: existing.status,
      blocks: restoredBlocks,
    });
    const docxPath = saveDocxArtifactToDisk(id, nextVersion, docxArtifact.buffer);

    const runTx = db.transaction(() => {
      db.prepare(`
        UPDATE workspace_documents
        SET content_json = ?, current_version = ?, docx_file_path = ?, file_hash = ?, updated_at = ?
        WHERE id = ?
      `).run(targetVersion.content_json, nextVersion, docxPath, docxArtifact.sha256, nowIso, id);

      const verId = `WSV-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      db.prepare(`
        INSERT INTO workspace_document_versions (
          id, document_id, version, file_path, file_hash, file_size,
          content_json, created_by_user_id, created_by_username, change_summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        verId,
        id,
        nextVersion,
        docxPath,
        docxArtifact.sha256,
        docxArtifact.size,
        targetVersion.content_json,
        currentUserId,
        currentUsername,
        `Restored from v${version} as v${nextVersion}`,
        nowIso
      );

      recordDocumentEvent({
        documentId: id,
        actorUserId: currentUserId,
        actorUsername: currentUsername,
        actorRole: currentUserRole,
        eventType: "VERSION_RESTORED",
        fromStatus: existing.status,
        toStatus: existing.status,
        note: `Restored content from version ${version} into version ${nextVersion}`,
        createdAt: nowIso,
      });

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        id,
        "UPDATE",
        {
          id,
          current_version: nextVersion,
          file_hash: docxArtifact.sha256,
          restored_from_version: Number(version),
        }
      );
    });

    runTx();

    const updatedDoc = {
      id,
      version: nextVersion,
      current_version: nextVersion,
      restored_from: Number(version),
      file_hash: docxArtifact.sha256,
      content: restoredBlocks,
    };

    res.json({
      success: true,
      message: `Restored document to version ${version} (saved as revision v${nextVersion}).`,
      data: updatedDoc,
      document: updatedDoc,
    });
  } catch (err: any) {
    console.error("Error restoring document version:", err);
    res.status(500).json({ error: err.message });
  }
};

documentWorkflowExportRouter.post("/api/workspace-documents/:id/restore-version", handleRestoreVersion);
documentWorkflowExportRouter.post("/api/workspace-documents/:id/versions/:version/restore", handleRestoreVersion);

// 15b. Migrate Legacy Blocks to Canonical DOCX Format (Section 8.7)
documentWorkflowExportRouter.post("/api/workspace-documents/:id/migrate-docx", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);

    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    if (!canUserMutateDraft(existing, authReq)) {
      return res.status(403).json({ error: "Forbidden: Hanya pembuat dokumen yang dapat mengubah format dokumen ini." });
    }

    let parsedBlocks: any[] = [];
    try {
      parsedBlocks = JSON.parse(existing.content_json || "[]");
    } catch (_) {}

    const currentUserId = authReq.userId || authReq.user?.id || "system";
    const currentUsername = authReq.username || authReq.user?.username || "system";
    const currentUserRole = authReq.userRole || authReq.user?.role || "STAFF";
    const nextVersion = Number(existing.current_version || 1) + 1;
    const nowIso = new Date().toISOString();

    const docxArtifact = generateDocxBinaryBuffer({
      id,
      document_code: existing.document_code,
      title: existing.title,
      document_type: existing.document_type,
      department: existing.department,
      layout_preset: existing.layout_preset || "A4_PORTRAIT",
      status: existing.status,
      blocks: parsedBlocks,
    });
    const docxPath = saveDocxArtifactToDisk(id, nextVersion, docxArtifact.buffer);

    const runTx = db.transaction(() => {
      db.prepare(`
        UPDATE workspace_documents
        SET content_format = 'DOCX',
            legacy_content_json = COALESCE(legacy_content_json, content_json),
            current_version = ?,
            docx_file_path = ?,
            file_hash = ?,
            updated_at = ?
        WHERE id = ?
      `).run(nextVersion, docxPath, docxArtifact.sha256, nowIso, id);

      const verId = `WSV-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      db.prepare(`
        INSERT INTO workspace_document_versions (
          id, document_id, version, file_path, file_hash, file_size,
          content_json, created_by_user_id, created_by_username, change_summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        verId,
        id,
        nextVersion,
        docxPath,
        docxArtifact.sha256,
        docxArtifact.size,
        existing.content_json,
        currentUserId,
        currentUsername,
        "Migrated LEGACY_BLOCKS to canonical DOCX format",
        nowIso
      );

      recordDocumentEvent({
        documentId: id,
        actorUserId: currentUserId,
        actorUsername: currentUsername,
        actorRole: currentUserRole,
        eventType: "MIGRATED_TO_DOCX",
        fromStatus: existing.status,
        toStatus: existing.status,
        note: `Migrated to canonical DOCX v${nextVersion} (SHA-256: ${docxArtifact.sha256.slice(0, 16)})`,
        createdAt: nowIso,
      });

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        id,
        "UPDATE",
        {
          id,
          content_format: "DOCX",
          current_version: nextVersion,
          file_hash: docxArtifact.sha256,
        }
      );
    });

    runTx();

    res.json({
      success: true,
      message: `Document ${existing.document_code} migrated to canonical DOCX format (v${nextVersion}).`,
      data: {
        id,
        content_format: "DOCX",
        current_version: nextVersion,
        file_hash: docxArtifact.sha256,
        docx_file_path: docxPath,
      },
    });
  } catch (err: any) {
    console.error("Error migrating document to DOCX:", err);
    res.status(500).json({ error: err.message });
  }
});

// 16. OnlyOffice Editor Session Gateway (GET & POST) (P0-10 & Section 8.5)
const handleEditorSession = (req: any, res: any) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const doc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);

    if (!doc) {
      return res.status(404).json({ error: "Document not found" });
    }

    if (!canUserReadDocument(doc, authReq)) {
      return res.status(403).json({ error: "Forbidden: You do not have access to open this editor session." });
    }

    const currentUserId = authReq.userId || authReq.user?.id || "guest";
    const currentUsername = authReq.username || authReq.user?.username || "Guest";
    const currentUserRole = authReq.userRole || authReq.user?.role || "GUEST";
    const canEdit =
      (doc.status === "DRAFT" || doc.status === "REVISION_REQUIRED") &&
      canUserMutateDraft(doc, authReq);

    const host = req.get("host") || "localhost:3000";
    const protocol = req.protocol || "http";
    const serverUrl = `${protocol}://${host}`;

    const sessionData = createOnlyOfficeSession({
      documentId: doc.id,
      documentTitle: doc.title,
      documentCode: doc.document_code,
      currentVersion: Number(doc.current_version || 1),
      user: {
        id: currentUserId,
        name: currentUsername,
        role: currentUserRole,
      },
      isApprovedOrLocked: !canEdit,
      serverUrl,
    });

    res.json({ success: true, data: sessionData });
  } catch (err: any) {
    console.error("Error creating editor session:", err);
    res.status(500).json({ error: err.message });
  }
};

documentWorkflowExportRouter.get("/api/workspace-documents/:id/editor-session", handleEditorSession);
documentWorkflowExportRouter.post("/api/workspace-documents/:id/editor-session", handleEditorSession);

// 17. OnlyOffice Document File Stream Gateway (Protected by HMAC-SHA256 Signed Token or Session ACL)
documentWorkflowExportRouter.get("/api/workspace-documents/:id/file", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const rawToken =
      (req.query.token as string) ||
      (req.headers["x-document-token"] as string) ||
      undefined;

    const doc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!doc) {
      return res.status(404).json({ error: "Document not found" });
    }

    // Security Gate: Verify signed token if provided; otherwise require valid authenticated user with read ACL
    if (rawToken) {
      const verification = verifyDocumentAccessToken(rawToken, id, ["file", "session"]);
      if (!verification.valid) {
        return res.status(403).json({
          error: `Forbidden: Invalid or expired file access token (${verification.reason}).`,
        });
      }
      if (!canTokenAccessPrivateDraft(doc, verification.payload, authReq)) {
        return res.status(403).json({
          error: "Forbidden: Draft documents are private to their creator.",
        });
      }
    } else if (!authReq.userId || !canUserReadDocument(doc, authReq)) {
      return res.status(403).json({
        error: "Forbidden: Valid signed document token or authorized session required to stream DOCX file.",
      });
    }

    let parsedBlocks: any[] = [];
    try {
      parsedBlocks = JSON.parse(doc.content_json || "[]");
    } catch (_) {}

    const docxArtifact = generateDocxBinaryBuffer({
      id: doc.id,
      document_code: doc.document_code,
      title: doc.title,
      document_type: doc.document_type,
      department: doc.department,
      layout_preset: doc.layout_preset || "A4_PORTRAIT",
      custom_width_mm: doc.custom_width_mm,
      custom_height_mm: doc.custom_height_mm,
      status: doc.status,
      blocks: parsedBlocks,
    });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${(doc.document_code || "document").replace(/[^a-zA-Z0-9_-]/g, "_")}.docx"`
    );
    res.setHeader("X-Document-SHA256", docxArtifact.sha256);
    res.setHeader("X-Document-Version", String(doc.current_version || 1));
    res.send(Buffer.from(docxArtifact.buffer));
  } catch (err: any) {
    console.error("Error serving document file:", err);
    res.status(500).json({ error: err.message });
  }
});

// 18. OnlyOffice Callback Webhook (Protected by Signed Token / HMAC Verification)
documentWorkflowExportRouter.post("/api/workspace-documents/:id/callback", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const rawToken =
      (req.query.token as string) ||
      (req.headers["x-document-token"] as string) ||
      req.body?.token ||
      undefined;

    const doc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!doc) {
      return res.status(404).json({ error: 1, message: "Document not found" });
    }

    // Security Gate: Verify callback token or authenticated editor session
    let actorUserId = authReq.userId || authReq.user?.id || "onlyoffice";
    let actorUsername = authReq.username || authReq.user?.username || "onlyoffice";
    let actorRole = authReq.userRole || authReq.user?.role || "STAFF";

    if (rawToken) {
      const verification = verifyDocumentAccessToken(rawToken, id, ["callback", "session"]);
      if (!verification.valid) {
        return res.status(403).json({
          error: 1,
          message: `Forbidden: Invalid or expired callback token (${verification.reason}).`,
        });
      }
      if (verification.payload?.mode !== "edit") {
        return res.status(403).json({
          error: 1,
          message: "Forbidden: View-only token cannot commit callback changes.",
        });
      }
      if (!canTokenAccessPrivateDraft(doc, verification.payload, authReq)) {
        return res.status(403).json({
          error: 1,
          message: "Forbidden: Draft documents can only be modified by their creator.",
        });
      }
      actorUserId = verification.payload.userId;
      actorUsername = verification.payload.userId;
      actorRole = verification.payload.role;
    } else if (!authReq.userId || !canUserMutateDraft(doc, authReq)) {
      return res.status(403).json({
        error: 1,
        message: "Forbidden: Unsigned callback rejected.",
      });
    }

    if (doc.status === "APPROVED" || doc.status === "ARCHIVED" || doc.status === "PENDING_APPROVAL") {
      return res.status(403).json({
        error: 1,
        message: `Forbidden: Cannot save callback changes to document with status '${doc.status}'.`,
      });
    }

    const { status, url, blocks, docxBase64 } = req.body || {};

    // OnlyOffice status 2 (Ready for saving) or 6 (Force save)
    if (status === 2 || status === 6 || Array.isArray(blocks) || typeof docxBase64 === "string") {
      let updatedBlocks: any[] | null = null;
      if (Array.isArray(blocks)) {
        updatedBlocks = blocks;
      } else if (typeof docxBase64 === "string" && docxBase64.length > 0) {
        const buf = new Uint8Array(Buffer.from(docxBase64, "base64"));
        updatedBlocks = extractBlocksFromDocxBuffer(buf);
      }

      if (!updatedBlocks) {
        try {
          updatedBlocks = JSON.parse(doc.content_json || "[]");
        } catch (_) {
          updatedBlocks = [];
        }
      }

      const contentJson = JSON.stringify(updatedBlocks);
      const nextVersion = Number(doc.current_version || 1) + 1;
      const nowIso = new Date().toISOString();

      const docxArtifact = generateDocxBinaryBuffer({
        id: doc.id,
        document_code: doc.document_code,
        title: doc.title,
        document_type: doc.document_type,
        department: doc.department,
        layout_preset: doc.layout_preset || "A4_PORTRAIT",
        status: doc.status,
        blocks: updatedBlocks ?? [],
      });
      const docxPath = saveDocxArtifactToDisk(doc.id, nextVersion, docxArtifact.buffer);

      const runTx = db.transaction(() => {
        db.prepare(`
          UPDATE workspace_documents
          SET content_json = ?, current_version = ?, docx_file_path = ?, file_hash = ?, updated_at = ?
          WHERE id = ?
        `).run(contentJson, nextVersion, docxPath, docxArtifact.sha256, nowIso, id);

        const verId = `WSV-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        db.prepare(`
          INSERT INTO workspace_document_versions (
            id, document_id, version, file_path, file_hash, file_size,
            content_json, created_by_user_id, created_by_username, change_summary, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          verId,
          id,
          nextVersion,
          docxPath,
          docxArtifact.sha256,
          docxArtifact.size,
          contentJson,
          actorUserId,
          actorUsername,
          `Saved via OnlyOffice callback (status ${status || 2})`,
          nowIso
        );

        recordDocumentEvent({
          documentId: id,
          actorUserId,
          actorUsername,
          actorRole,
          eventType: "UPDATED",
          fromStatus: doc.status,
          toStatus: doc.status,
          note: `OnlyOffice callback save v${nextVersion}${url ? ` (${url})` : ""}`,
          createdAt: nowIso,
        });

        outboxService.enqueue(
          db,
          "WORKSPACE_DOCUMENTS",
          id,
          "UPDATE",
          {
            id,
            current_version: nextVersion,
            file_hash: docxArtifact.sha256,
          }
        );
      });

      runTx();
    }

    res.json({ error: 0 });
  } catch (err: any) {
    console.error("Error handling OnlyOffice callback:", err);
    res.status(500).json({ error: 1, message: err.message });
  }
});

// 19. Deterministic PDF Export & Verification Endpoint (GET & POST)
const handleExportPdf = (req: any, res: any) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const rawToken =
      (req.query.token as string) ||
      (req.headers["x-document-token"] as string) ||
      req.body?.token ||
      undefined;

    const doc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!doc) {
      return res.status(404).json({ error: "Document not found" });
    }

    if (rawToken) {
      const verification = verifyDocumentAccessToken(rawToken, id, ["pdf", "file", "session"]);
      if (!verification.valid) {
        return res.status(403).json({ error: `Forbidden: ${verification.reason}` });
      }
      if (!canTokenAccessPrivateDraft(doc, verification.payload, authReq)) {
        return res.status(403).json({
          error: "Forbidden: Draft documents are private to their creator.",
        });
      }
    } else if (!authReq.userId || !canUserReadDocument(doc, authReq)) {
      return res.status(403).json({
        error: "Forbidden: You do not have permission to export this document.",
      });
    }

    let parsedBlocks: any[] = [];
    try {
      parsedBlocks = JSON.parse(doc.content_json || "[]");
    } catch (_) {}

    const pdfArtifact = generateDeterministicPdfBuffer({
      id: doc.id,
      document_code: doc.document_code,
      title: doc.title,
      document_type: doc.document_type,
      department: doc.department,
      layout_preset: doc.layout_preset || "A4_PORTRAIT",
      custom_width_mm: doc.custom_width_mm,
      custom_height_mm: doc.custom_height_mm,
      status: doc.status,
      authorization_department: doc.authorization_department,
      authorization_role: doc.authorization_role,
      approved_by: doc.approved_by,
      approved_at: doc.approved_at,
      blocks: parsedBlocks,
    });

    const curVer = Number(doc.current_version || 1);
    const pdfPath = savePdfArtifactToDisk(doc.id, curVer, pdfArtifact.buffer);

    const actorUserId = authReq.userId || authReq.user?.id || "system";
    const actorUsername = authReq.username || authReq.user?.username || "system";
    const actorRole = authReq.userRole || authReq.user?.role || "STAFF";

    recordDocumentEvent({
      documentId: id,
      actorUserId,
      actorUsername,
      actorRole,
      eventType: "EXPORTED_PDF",
      fromStatus: doc.status,
      toStatus: doc.status,
      note: `Generated deterministic PDF (${pdfArtifact.pageSize.orientation}, SHA-256: ${pdfArtifact.sha256.slice(0, 16)})`,
    });

    const wantsBinary =
      req.method === "GET" ||
      req.query.download === "1" ||
      req.query.format === "binary" ||
      (req.headers.accept && req.headers.accept.includes("application/pdf"));

    if (wantsBinary) {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${(doc.document_code || "document").replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf"`
      );
      res.setHeader("X-Document-SHA256", pdfArtifact.sha256);
      return res.send(Buffer.from(pdfArtifact.buffer));
    }

    const pdfDownloadToken = signDocumentAccessToken({
      docId: doc.id,
      version: curVer,
      purpose: "pdf",
      userId: actorUserId,
      role: actorRole,
      mode: "view",
    });

    res.json({
      success: true,
      message: `Deterministic PDF generated for ${doc.document_code}`,
      data: {
        document_id: doc.id,
        document_code: doc.document_code,
        title: doc.title,
        status: doc.status,
        layout_preset: doc.layout_preset || "A4_PORTRAIT",
        page_size: pdfArtifact.pageSize,
        file_path: pdfPath,
        file_size: pdfArtifact.size,
        sha256: pdfArtifact.sha256,
        download_url: `/api/workspace-documents/${doc.id}/export/pdf?token=${encodeURIComponent(pdfDownloadToken)}&download=1`,
        ready_for_print: true,
      },
    });
  } catch (err: any) {
    console.error("Error exporting PDF:", err);
    res.status(500).json({ error: err.message });
  }
};

documentWorkflowExportRouter.get("/api/workspace-documents/:id/export/pdf", handleExportPdf);
documentWorkflowExportRouter.post("/api/workspace-documents/:id/export/pdf", handleExportPdf);

// 19B. Workspace-to-Stamp Studio Handoff Helpers & Endpoints
function executePrepareStampForDoc(params: {
  doc: any;
  authReq: AuthenticatedRequest;
  titleOverride?: string;
  layoutPresetOverride?: string;
  customWidthOverride?: number | null;
  customHeightOverride?: number | null;
  contentOverride?: any[];
  intent?: string;
  targetRoleOverride?: string;
  markPendingStamp?: boolean;
}) {
  const { doc, authReq } = params;
  let parsedBlocks: any[] = [];
  if (Array.isArray(params.contentOverride) && params.contentOverride.length > 0) {
    parsedBlocks = params.contentOverride;
  } else {
    try {
      parsedBlocks = JSON.parse(doc.content_json || "[]");
    } catch (_) {}
  }

  const effectiveTitle = params.titleOverride || doc.title;
  const effectivePreset = params.layoutPresetOverride || doc.layout_preset || "A4_PORTRAIT";
  const effectiveCustomW = params.customWidthOverride ?? doc.custom_width_mm;
  const effectiveCustomH = params.customHeightOverride ?? doc.custom_height_mm;

  const pdfArtifact = generateDeterministicPdfBuffer({
    id: doc.id,
    document_code: doc.document_code,
    title: effectiveTitle,
    document_type: doc.document_type,
    department: doc.department,
    layout_preset: effectivePreset,
    custom_width_mm: effectiveCustomW,
    custom_height_mm: effectiveCustomH,
    status: doc.status,
    authorization_department: doc.authorization_department,
    authorization_role: doc.authorization_role,
    approved_by: doc.approved_by,
    approved_at: doc.approved_at,
    blocks: parsedBlocks,
  });

  const assetId = `MED-${Date.now()}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const filename = `${doc.document_code}_clean.pdf`;
  const createdAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO media_assets (id, filename, mime_type, size_bytes, data_base64, prefix, created_at)
    VALUES (?, ?, 'application/pdf', ?, ?, 'stamp_source_pdf', ?)
  `).run(
    assetId,
    filename,
    pdfArtifact.buffer.length,
    Buffer.from(pdfArtifact.buffer).toString("base64"),
    createdAt
  );

  const actorUserId = authReq.userId || authReq.user?.id || "system";
  const actorUsername = authReq.username || authReq.user?.username || "system";
  const actorRole = authReq.userRole || authReq.user?.role || "STAFF";
  const normalizedIntent = String(params.intent || "STAMP").trim().toUpperCase();
  const canTransitionToPendingStamp =
    params.markPendingStamp &&
    (doc.status === "DRAFT" || doc.status === "REVISION_REQUIRED");
  const nextStatus = canTransitionToPendingStamp ? "PENDING_STAMP" : doc.status;

  if (canTransitionToPendingStamp || params.intent) {
    db.prepare(`
      UPDATE workspace_documents
      SET status = ?,
          stamp_intent = ?,
          updated_at = ?
      WHERE id = ?
    `).run(nextStatus, normalizedIntent, createdAt, doc.id);
  }

  recordDocumentEvent({
    documentId: doc.id,
    actorUserId,
    actorUsername,
    actorRole,
    eventType: "SENT_TO_STAMP_STUDIO",
    fromStatus: doc.status,
    toStatus: nextStatus,
    note: `Generated clean PDF (${filename}) and prepared Stamp Studio handoff (Intent: ${normalizedIntent}).`,
    createdAt,
  });

  return {
    assetId,
    sourcePdfUrl: `/api/media/${assetId}`,
    sourcePdfFilename: filename,
    documentId: doc.id,
    documentCode: doc.document_code,
    title: effectiveTitle,
    pageCount: 1,
    targetRole: params.targetRoleOverride || doc.authorization_role || "FINANCE_MANAGER",
    targetDept: doc.authorization_department || doc.department || "FINANCE",
    documentStatus: nextStatus,
    intent: normalizedIntent,
  };
}

documentWorkflowExportRouter.post("/api/workspace-documents/:id/prepare-stamp", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const doc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!doc) {
      return res.status(404).json({ error: "Workspace document not found" });
    }
    if (!canUserReadDocument(doc, authReq)) {
      return res.status(403).json({ error: "Forbidden: Not authorized to read this document." });
    }

    const data = executePrepareStampForDoc({
      doc,
      authReq,
      titleOverride: req.body?.title,
      layoutPresetOverride: req.body?.layout_preset,
      customWidthOverride: req.body?.custom_width_mm,
      customHeightOverride: req.body?.custom_height_mm,
      contentOverride: req.body?.content,
      intent: req.body?.intent,
      targetRoleOverride: req.body?.targetRole,
      markPendingStamp: req.body?.markPendingStamp !== false,
    });

    res.json({ success: true, data });
  } catch (err: any) {
    console.error("Error preparing stamp handoff:", err);
    res.status(500).json({ error: err.message || "Failed to prepare PDF for Stamp Studio." });
  }
});

documentWorkflowExportRouter.post("/api/workspace-documents/:id/handoff-stamp", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const doc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!doc) {
      return res.status(404).json({ error: "Workspace document not found" });
    }
    if (!canUserReadDocument(doc, authReq)) {
      return res.status(403).json({ error: "Forbidden: Not authorized to hand off this document." });
    }

    const intent = String(req.body?.intent || "STAMP").trim().toUpperCase();
    const targetRole = req.body?.targetRole || doc.authorization_role || "FINANCE_MANAGER";
    const data = executePrepareStampForDoc({
      doc,
      authReq,
      titleOverride: req.body?.title,
      layoutPresetOverride: req.body?.layout_preset,
      customWidthOverride: req.body?.custom_width_mm,
      customHeightOverride: req.body?.custom_height_mm,
      contentOverride: req.body?.content,
      intent,
      targetRoleOverride: targetRole,
      markPendingStamp: true,
    });

    const returnUrl =
      typeof req.body?.returnUrl === "string" && req.body.returnUrl.startsWith("/")
        ? req.body.returnUrl
        : "/document-workspace";

    res.json({
      success: true,
      data: {
        ...data,
        mode:
          req.body?.mode === "AUTHORIZED" || intent === "APPROVE"
            ? "AUTHORIZED"
            : "DIRECT",
        returnUrl,
      },
    });
  } catch (err: any) {
    console.error("Error handing off document to Stamp Studio:", err);
    res.status(500).json({ error: err.message || "Failed to hand off document to Stamp Studio." });
  }
});

documentWorkflowExportRouter.post("/api/workspace-documents/batch-handoff-stamp", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const documentIds: string[] = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.map((d: any) => String(d || "").trim()).filter(Boolean)
      : [];

    if (documentIds.length === 0 || documentIds.length > 25) {
      return res.status(400).json({ error: "Select between 1 and 25 documents for batch stamp handoff." });
    }

    const intent = String(req.body?.intent || "STAMP").trim().toUpperCase();
    const targetRole = req.body?.targetRole;
    const requestedMode =
      req.body?.mode === "AUTHORIZED" || intent === "APPROVE" ? "AUTHORIZED" : "DIRECT";

    const prepared: any[] = [];
    for (const docId of documentIds) {
      const doc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(docId);
      if (!doc || !canUserReadDocument(doc, authReq)) continue;
      const item = executePrepareStampForDoc({
        doc,
        authReq,
        intent,
        targetRoleOverride: targetRole || doc.authorization_role || "FINANCE_MANAGER",
        markPendingStamp: true,
      });
      prepared.push({
        ...item,
        mode: requestedMode,
      });
    }

    if (prepared.length === 0) {
      return res.status(403).json({ error: "No authorized documents were eligible for stamp handoff." });
    }

    res.json({
      success: true,
      count: prepared.length,
      data: prepared,
    });
  } catch (err: any) {
    console.error("Error executing batch stamp handoff:", err);
    res.status(500).json({ error: err.message || "Failed to execute batch stamp handoff." });
  }
});

documentWorkflowExportRouter.post("/api/workspace-documents/:id/complete-stamp", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const doc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!doc) {
      return res.status(404).json({ error: "Workspace document not found" });
    }
    if (!canUserReadDocument(doc, authReq)) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const stampJobId = req.body?.stampJobId || null;
    const stampDocumentCode = req.body?.stampDocumentCode || null;
    const assetId = req.body?.assetId || null;
    const finalPdfUrl =
      req.body?.finalPdfUrl || (assetId ? `/api/media/${assetId}` : doc.stamped_pdf_url || null);
    const approved = Boolean(req.body?.approved);
    const nowIso = new Date().toISOString();

    let nextStatus = doc.status;
    if (doc.status !== "APPROVED" && doc.status !== "ARCHIVED") {
      nextStatus = approved ? "APPROVED" : "STAMPED";
    }

    db.prepare(`
      UPDATE workspace_documents
      SET stamp_job_id = COALESCE(?, stamp_job_id),
          stamped_pdf_asset_id = COALESCE(?, stamped_pdf_asset_id),
          stamped_pdf_url = COALESCE(?, stamped_pdf_url),
          status = ?,
          updated_at = ?
      WHERE id = ?
    `).run(stampJobId, assetId, finalPdfUrl, nextStatus, nowIso, id);

    recordDocumentEvent({
      documentId: id,
      actorUserId: authReq.userId || authReq.user?.id || "system",
      actorUsername: authReq.username || authReq.user?.username || "system",
      actorRole: authReq.userRole || authReq.user?.role || "STAFF",
      eventType: approved ? "STAMP_QRSIG_AUTHORIZED" : "STAMP_COMPLETED",
      fromStatus: doc.status,
      toStatus: nextStatus,
      note: `Stamp job ${stampDocumentCode || stampJobId || "completed"} synced to workspace document.`,
      createdAt: nowIso,
    });

    res.json({
      success: true,
      data: {
        id,
        status: nextStatus,
        stamp_job_id: stampJobId,
        stamped_pdf_asset_id: assetId,
        stamped_pdf_url: finalPdfUrl,
      },
    });
  } catch (err: any) {
    console.error("Error completing workspace stamp callback:", err);
    res.status(500).json({ error: err.message || "Failed to record stamp completion." });
  }
});

// 20. Batch Mail Merge Draft Generator (Clone template per selected ERP record)
documentWorkflowExportRouter.post("/api/workspace-documents/:id/batch-merge", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const records: any[] = Array.isArray(req.body?.records) ? req.body.records : [];
    const customBlocks: any[] | null = Array.isArray(req.body?.content) ? req.body.content : null;
    const baseTitle: string | undefined = typeof req.body?.title === "string" ? req.body.title : undefined;

    if (records.length === 0 || records.length > 25) {
      return res.status(400).json({ error: "Select between 1 and 25 ERP records for batch generation." });
    }

    const templateDoc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!templateDoc && !customBlocks) {
      return res.status(404).json({ error: "Template document not found." });
    }
    if (templateDoc && !canUserReadDocument(templateDoc, authReq)) {
      return res.status(403).json({ error: "Forbidden" });
    }

    let sourceBlocks: any[] = customBlocks || [];
    if (!customBlocks && templateDoc) {
      try {
        sourceBlocks = JSON.parse(templateDoc.content_json || "[]");
      } catch (_) {
        sourceBlocks = [];
      }
    }

    const createdByUserId = authReq.userId || authReq.user?.id || "system";
    const createdByUsername = authReq.username || authReq.user?.username || "system";
    const createdByName = authReq.user?.name || createdByUsername;
    const createdByRole = authReq.userRole || authReq.user?.role || "STAFF";
    const nowIso = new Date().toISOString();
    const createdDocs: Array<{ id: string; document_code: string; title: string }> = [];

    const runTx = db.transaction(() => {
      for (const rec of records) {
        const mergedBlocks = applyMailMergeToBlocks(sourceBlocks, rec);
        const docId = "WSD-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6);
        const docCode = generateNextDocumentCode();
        const titlePrefix = baseTitle || templateDoc?.title || "ERP Document";
        const mergedTitle = `${titlePrefix} — ${rec.label || rec.code || docCode}`.slice(0, 180);
        const contentJson = JSON.stringify(mergedBlocks);

        const docxArtifact = generateDocxBinaryBuffer({
          id: docId,
          document_code: docCode,
          title: mergedTitle,
          document_type: templateDoc?.document_type || "MEMORANDUM",
          department: templateDoc?.department || "GENERAL",
          layout_preset: templateDoc?.layout_preset || "A4_PORTRAIT",
          custom_width_mm: templateDoc?.custom_width_mm || 210,
          custom_height_mm: templateDoc?.custom_height_mm || 297,
          status: "DRAFT",
          blocks: mergedBlocks,
        });
        const docxPath = saveDocxArtifactToDisk(docId, 1, docxArtifact.buffer);

        db.prepare(`
          INSERT INTO workspace_documents (
            id, document_code, title, document_type, created_by_user_id, created_by_username, created_by_name,
            department, content_format, current_version, content_json, docx_file_path, file_hash,
            layout_preset, custom_width_mm, custom_height_mm, authorization_role, authorization_department,
            authorization_user_name, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DOCX', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?)
        `).run(
          docId,
          docCode,
          mergedTitle,
          templateDoc?.document_type || "MEMORANDUM",
          createdByUserId,
          createdByUsername,
          createdByName,
          templateDoc?.department || "GENERAL",
          contentJson,
          docxPath,
          docxArtifact.sha256,
          templateDoc?.layout_preset || "A4_PORTRAIT",
          templateDoc?.custom_width_mm || 210,
          templateDoc?.custom_height_mm || 297,
          templateDoc?.authorization_role || "HR_MANAGER",
          templateDoc?.authorization_department || "HR",
          templateDoc?.authorization_user_name || "",
          nowIso,
          nowIso
        );

        const verId = `WSV-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        db.prepare(`
          INSERT INTO workspace_document_versions (
            id, document_id, version, file_path, file_hash, file_size,
            content_json, created_by_user_id, created_by_username, change_summary, created_at
          ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          verId,
          docId,
          docxPath,
          docxArtifact.sha256,
          docxArtifact.size,
          contentJson,
          createdByUserId,
          createdByUsername,
          `Batch mail-merge draft (${rec.sourceType || "ERP"}: ${rec.label || rec.code})`,
          nowIso
        );

        recordDocumentEvent({
          documentId: docId,
          actorUserId: createdByUserId,
          actorUsername: createdByUsername,
          actorRole: createdByRole,
          eventType: "CREATED",
          fromStatus: null,
          toStatus: "DRAFT",
          note: `Generated via batch mail merge from ${templateDoc?.document_code || "Studio"}`,
          createdAt: nowIso,
        });

        outboxService.enqueue(db, "WORKSPACE_DOCUMENTS", docId, "CREATE", {
          id: docId,
          document_code: docCode,
          title: mergedTitle,
          status: "DRAFT",
          current_version: 1,
          file_hash: docxArtifact.sha256,
        });

        createdDocs.push({ id: docId, document_code: docCode, title: mergedTitle });
      }
    });

    runTx();
    res.json({
      success: true,
      count: createdDocs.length,
      data: createdDocs,
    });
  } catch (err: any) {
    console.error("Error running batch mail merge:", err);
    res.status(500).json({ error: "Batch mail merge failed: " + err.message });
  }
});

// 21. Deterministic Multi-Format Export (.html, .md, .txt)
documentWorkflowExportRouter.get("/api/workspace-documents/:id/export/:fmt", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id, fmt } = req.params;
    const format = String(fmt || "").toLowerCase();
    if (!["html", "md", "txt"].includes(format)) {
      return res.status(400).json({ error: "Unsupported format. Use html, md, or txt." });
    }

    const doc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);
    if (!doc) return res.status(404).json({ error: "Document not found" });
    if (!canUserReadDocument(doc, authReq)) return res.status(403).json({ error: "Forbidden" });

    let blocks: any[] = [];
    try {
      blocks = JSON.parse(doc.content_json || "[]");
    } catch (_) {}

    const meta = extractDocumentMeta(blocks);
    const safeCode = (doc.document_code || doc.id || "document").replace(/[^a-zA-Z0-9_-]/g, "_");

    if (format === "html") {
      const html = exportBlocksToHtml(blocks, meta, {
        title: doc.title,
        documentCode: doc.document_code,
        department: doc.department,
        status: doc.status,
      });
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${safeCode}.html"`);
      return res.send(html);
    }

    if (format === "md") {
      const md = exportBlocksToMarkdown(blocks, meta, doc.title);
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${safeCode}.md"`);
      return res.send(md);
    }

    const txt = exportBlocksToPlainText(blocks, meta, doc.title);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeCode}.txt"`);
    return res.send(txt);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

