import { Router } from "express";
import crypto from "crypto";
import multer from "multer";
import { z } from "zod";
import db from "../db/database.ts";
import { hybridDb } from "../db/firestoreAdapter.ts";
import { scheduleImmediateWriteThrough, outboxService } from "../services/outboxService.ts";
import { requireAuth, getActor, type AuthenticatedRequest } from "../middleware/auth.ts";
import { canUserApproveDepartment, normalizeDepartmentToRole } from "../constants/rbac.ts";
import { isValidDailyAuthKey, isFcBodRole } from "../utils/auth.ts";
import { signDocumentQrSig } from "../utils/qrSignature.ts";
import {
  canUserAuthorizeWorkflowStep,
  ensureWorkflowApprovalRecord,
  normalizeWorkflowRoleToken,
} from "../services/workflowService.ts";
import { flattenStampedPdfBuffer, type StampPlacement } from "../services/stampPdfService.ts";

export const stampRouter = Router();

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const nameLower = String(file.originalname || "").toLowerCase();
    if (file.mimetype === "application/pdf" || nameLower.endsWith(".pdf")) {
      cb(null, true);
    } else {
      cb(new Error("Only PDF documents (.pdf) are supported in Stamp it!."));
    }
  },
});

const dynamicMetaSchema = z
  .object({
    label: z.string().max(80),
    subtitle: z.string().max(120).optional(),
    shape: z.enum(["RECTANGLE", "DOUBLE_BOX", "ROUND_SEAL", "MINIMAL_TAG"]),
    inkColor: z.string().max(32),
    includeDate: z.boolean().optional(),
    distressLevel: z.number().min(0).max(100).optional(),
    opacity: z.number().min(0.05).max(1).optional(),
  })
  .optional();

const watermarkMetaSchema = z
  .object({
    text: z.string().max(120).optional(),
    mode: z.enum(["SINGLE", "TILED"]),
    spacingX: z.number().min(0.1).max(0.9).optional(),
    spacingY: z.number().min(0.1).max(0.9).optional(),
    fontSize: z.number().min(8).max(96).optional(),
    color: z.string().max(32).optional(),
  })
  .optional();

const placementSchema = z.object({
  id: z.string().min(1).max(80),
  stampId: z.string().max(80).optional(),
  stampName: z.string().min(1).max(120),
  stampKind: z.enum(["CUSTOM_IMAGE", "PRESET_TEXT"]),
  elementCategory: z.enum(["STAMP", "SIGNATURE", "DYNAMIC_TEXT", "WATERMARK"]).optional(),
  imageDataUrl: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).max(4_000_000),
  inkColor: z.string().max(32).optional(),
  xPct: z.number().min(0).max(1),
  yPct: z.number().min(0).max(1),
  widthPct: z.number().min(0.01).max(1),
  heightPct: z.number().min(0.01).max(1),
  rotation: z.number().min(-180).max(180).default(0),
  opacity: z.number().min(0.05).max(1).default(0.9),
  flipX: z.boolean().optional().default(false),
  flipY: z.boolean().optional().default(false),
  pageNumber: z.number().int().min(1).max(500).default(1),
  applyToAll: z.boolean().default(false),
  pageTargetMode: z.enum(["SINGLE", "ALL", "RANGE", "ODD", "EVEN", "CUSTOM"]).optional(),
  pageRangeSpec: z.string().max(160).optional(),
  selected_pages: z.array(z.number().int().min(1).max(5000)).optional(),
  target_checklist: z.record(z.string(), z.any()).optional(),
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  tokenTemplate: z.string().max(240).optional(),
  dynamicMeta: dynamicMetaSchema,
  watermarkMeta: watermarkMetaSchema,
});

function ensureStampTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_custom_stamps (
      id TEXT PRIMARY KEY,
      owner_username TEXT NOT NULL,
      name TEXT NOT NULL,
      processed_data_url TEXT NOT NULL,
      original_data_url TEXT,
      ink_color TEXT DEFAULT '#18181B',
      opacity REAL DEFAULT 0.9,
      bg_threshold INTEGER DEFAULT 232,
      distress_level INTEGER DEFAULT 25,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS stamped_documents (
      id TEXT PRIMARY KEY,
      document_code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      stamp_type TEXT NOT NULL DEFAULT 'DIRECT',
      status TEXT NOT NULL DEFAULT 'DIRECT_COMPLETED',
      source_pdf_asset_id TEXT NOT NULL,
      source_pdf_filename TEXT,
      final_pdf_asset_id TEXT,
      page_count INTEGER NOT NULL DEFAULT 1,
      placements_json TEXT NOT NULL DEFAULT '[]',
      target_auth_role TEXT DEFAULT 'FINANCE_MANAGER',
      target_auth_dept TEXT DEFAULT 'FINANCE',
      created_by_username TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      approved_by_username TEXT,
      approved_by_name TEXT,
      approved_by_role TEXT,
      approved_at DATETIME,
      revision_note TEXT,
      qrsig_token TEXT,
      qrsig_kid TEXT,
      escalated_to TEXT,
      workflow_step_index INTEGER DEFAULT 0,
      workflow_total_steps INTEGER DEFAULT 1,
      workflow_current_role TEXT,
      step_started_at DATETIME,
      source_workspace_doc_id TEXT,
      source_workspace_doc_code TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
  try {
    db.exec(`ALTER TABLE stamped_documents ADD COLUMN source_workspace_doc_id TEXT`);
  } catch {}
  try {
    db.exec(`ALTER TABLE stamped_documents ADD COLUMN source_workspace_doc_code TEXT`);
  } catch {}
}

function saveBinaryToMediaAssets(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  prefix: string;
}): string {
  const id = `MED-${Date.now()}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  const cleanName = params.filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 90) || `${id}.pdf`;
  const dataBase64 = params.buffer.toString("base64");
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO media_assets (id, filename, mime_type, size_bytes, data_base64, prefix, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, cleanName, params.mimeType, params.buffer.length, dataBase64, params.prefix, createdAt);

  scheduleImmediateWriteThrough();
  void hybridDb
    .write("media_assets", id, {
      id,
      filename: cleanName,
      mime_type: params.mimeType,
      size_bytes: params.buffer.length,
      data_base64: dataBase64,
      prefix: params.prefix,
      created_at: createdAt,
    })
    .catch(() => {});

  return id;
}

function loadPdfBufferByAssetId(assetId: string): Buffer | null {
  const row = db
    .prepare("SELECT data_base64 FROM media_assets WHERE id = ? OR filename = ? LIMIT 1")
    .get(assetId, assetId) as { data_base64?: string } | undefined;
  if (!row?.data_base64) return null;
  return Buffer.from(row.data_base64, "base64");
}

function nextStampDocumentCode(): string {
  const now = new Date();
  const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`;
  const countRow = db
    .prepare("SELECT COUNT(*) as cnt FROM stamped_documents")
    .get() as { cnt: number } | undefined;
  const seq = (Number(countRow?.cnt) || 0) + 1;
  return `STP-${ym}-${String(seq).padStart(4, "0")}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
}

function resolveDeptFromTargetRole(targetRole: string, fallbackDept = "GENERAL"): string {
  const upper = String(targetRole || "").toUpperCase();
  if (upper === "FC" || upper === "BOD" || upper === "DIRECTOR") return "FC";
  const stripped = upper.replace(/_(MANAGER|SUPERVISOR|HEAD)$/, "");
  return normalizeDepartmentToRole(stripped || fallbackDept);
}

function checkCanUserApproveStampedDoc(
  doc: any,
  user: { role?: string; level?: string; username?: string },
): boolean {
  if (!user?.role) return false;
  if (isFcBodRole(user.role, user.level)) return true;

  const targetRole = normalizeWorkflowRoleToken(
    doc.workflow_current_role || doc.target_auth_role || "MANAGER",
    doc.target_auth_dept || "GENERAL",
  );
  return canUserAuthorizeWorkflowStep(user, {
    department: doc.target_auth_dept || "GENERAL",
    current_step_role: targetRole,
    escalated: Boolean(doc.escalated_to),
    escalated_to: doc.escalated_to,
  });
}

function parsePlacementsJson(raw: string): StampPlacement[] {
  try {
    const arr = JSON.parse(raw || "[]");
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function syncWorkspaceDocumentFromStamp(params: {
  workspaceDocId?: string | null;
  stampId: string;
  stampDocCode: string;
  stampStatus: string;
  finalPdfAssetId?: string | null;
  actorUsername: string;
  actorRole: string;
  nowIso: string;
}) {
  if (!params.workspaceDocId) return;
  try {
    const wsDoc = db
      .prepare("SELECT id, status FROM workspace_documents WHERE id = ?")
      .get(params.workspaceDocId) as { id: string; status: string } | undefined;
    if (!wsDoc) return;

    const finalPdfUrl = params.finalPdfAssetId ? `/api/media/${params.finalPdfAssetId}` : null;
    let nextStatus = wsDoc.status;
    let eventType = "SENT_TO_STAMP_STUDIO";
    let note = `Linked stamp ${params.stampDocCode} (${params.stampStatus})`;

    if (params.stampStatus === "APPROVED") {
      if (wsDoc.status !== "ARCHIVED") {
        nextStatus = "APPROVED";
      }
      eventType = "STAMP_QRSIG_AUTHORIZED";
      note = `Linked stamp ${params.stampDocCode} authorized via Stamp Studio QRSig`;
    } else if (params.stampStatus === "DIRECT_COMPLETED") {
      if (wsDoc.status !== "APPROVED" && wsDoc.status !== "ARCHIVED") {
        nextStatus = "STAMPED";
      }
      eventType = "STAMP_COMPLETED";
      note = `Stamped PDF generated in Stamp Studio (${params.stampDocCode})`;
    } else if (
      wsDoc.status === "DRAFT" ||
      wsDoc.status === "REVISION_REQUIRED"
    ) {
      nextStatus = "PENDING_STAMP";
    }

    db.prepare(`
      UPDATE workspace_documents
      SET stamp_job_id = ?,
          stamped_pdf_asset_id = COALESCE(?, stamped_pdf_asset_id),
          stamped_pdf_url = COALESCE(?, stamped_pdf_url),
          status = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      params.stampId,
      params.finalPdfAssetId || null,
      finalPdfUrl,
      nextStatus,
      params.nowIso,
      wsDoc.id,
    );

    db.prepare(`
      INSERT INTO workspace_document_events (
        id, document_id, actor_user_id, actor_username, actor_role,
        event_type, from_status, to_status, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      wsDoc.id,
      params.actorUsername,
      params.actorUsername,
      params.actorRole,
      eventType,
      wsDoc.status,
      nextStatus,
      note,
      params.nowIso,
    );
  } catch (syncErr) {
    console.warn("[StampRoutes] Failed to sync workspace document status:", syncErr);
  }
}

// 1. Custom Stamp Library
stampRouter.get("/api/stamps/custom", requireAuth, (req, res) => {
  try {
    ensureStampTables();
    const actor = getActor(req);
    const rows = db
      .prepare(
        `SELECT id, owner_username, name, processed_data_url, ink_color, opacity, bg_threshold, distress_level, created_at
         FROM user_custom_stamps
         WHERE LOWER(owner_username) = LOWER(?) OR owner_username = 'SYSTEM'
         ORDER BY created_at DESC`,
      )
      .all(actor);
    res.json({ success: true, data: rows });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load custom stamps." });
  }
});

stampRouter.post("/api/stamps/custom", requireAuth, (req, res) => {
  try {
    ensureStampTables();
    const actor = getActor(req);
    const schema = z.object({
      name: z.string().trim().min(1).max(80),
      processed_data_url: z
        .string()
        .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/)
        .max(4_000_000),
      ink_color: z.string().max(32).default("#18181B"),
      opacity: z.number().min(0.1).max(1).default(0.9),
      bg_threshold: z.number().int().min(100).max(255).default(232),
      distress_level: z.number().int().min(0).max(100).default(25),
    });

    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid custom stamp payload." });
    }

    const id = `CST-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const d = parsed.data;
    db.prepare(
      `INSERT INTO user_custom_stamps
       (id, owner_username, name, processed_data_url, ink_color, opacity, bg_threshold, distress_level)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, actor, d.name, d.processed_data_url, d.ink_color, d.opacity, d.bg_threshold, d.distress_level);

    const created = db.prepare("SELECT * FROM user_custom_stamps WHERE id = ?").get(id);
    res.json({ success: true, data: created });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to save custom stamp." });
  }
});

stampRouter.delete("/api/stamps/custom/:id", requireAuth, (req, res) => {
  try {
    ensureStampTables();
    const authReq = req as AuthenticatedRequest;
    const actor = getActor(req);
    const existing = db
      .prepare("SELECT * FROM user_custom_stamps WHERE id = ?")
      .get(req.params.id) as any;
    if (!existing) {
      return res.status(404).json({ error: "Custom stamp not found." });
    }
    if (
      String(existing.owner_username).toLowerCase() !== actor.toLowerCase() &&
      !isFcBodRole(authReq.userRole, authReq.userLevel)
    ) {
      return res.status(403).json({ error: "Forbidden: You may only delete your own custom stamps." });
    }
    db.prepare("DELETE FROM user_custom_stamps WHERE id = ?").run(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to delete custom stamp." });
  }
});

// 2. Upload Clean PDF Document (validates %PDF- header)
stampRouter.post(
  "/api/stamps/upload-pdf",
  requireAuth,
  (req, res, next) => {
    pdfUpload.single("file")(req, res, (err: any) => {
      if (err) {
        return res.status(400).json({ error: err.message || "PDF upload failed." });
      }
      next();
    });
  },
  (req, res) => {
    try {
      ensureStampTables();
      const file = req.file;
      if (!file || !file.buffer || file.buffer.length < 8) {
        return res.status(400).json({ error: "No PDF file provided." });
      }
      const headerSig = file.buffer.subarray(0, 5).toString("ascii");
      if (!headerSig.startsWith("%PDF-")) {
        return res.status(400).json({
          error: "Invalid file signature. Only authentic PDF documents are allowed.",
        });
      }

      const assetId = saveBinaryToMediaAssets({
        buffer: file.buffer,
        filename: file.originalname || "document.pdf",
        mimeType: "application/pdf",
        prefix: "stamp_source_pdf",
      });

      return res.json({
        success: true,
        assetId,
        url: `/api/media/${assetId}`,
        filename: file.originalname,
        size: file.buffer.length,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to store uploaded PDF." });
    }
  },
);

// 3. List Stamped Documents & Approval Queue
stampRouter.get("/api/stamps/documents", requireAuth, (req, res) => {
  try {
    ensureStampTables();
    const authReq = req as AuthenticatedRequest;
    const actor = getActor(req);
    const userRole = authReq.userRole || authReq.user?.role || "STAFF";
    const userLevel = authReq.userLevel || authReq.user?.level || "STAFF";
    const isExec = isFcBodRole(userRole, userLevel);
    const isApproverLevel = isExec || ["SUPERVISOR", "MANAGER"].includes(userLevel.toUpperCase());

    const rows = db
      .prepare("SELECT * FROM stamped_documents ORDER BY updated_at DESC, created_at DESC LIMIT 200")
      .all() as any[];

    const visible = rows
      .filter((doc) => {
        const isCreator = String(doc.created_by_username || "").toLowerCase() === actor.toLowerCase();
        if (isCreator || isExec) return true;
        if (doc.status === "DRAFT") return false;
        if (isApproverLevel && (doc.status === "PENDING_APPROVAL" || doc.status === "APPROVED")) {
          return (
            checkCanUserApproveStampedDoc(doc, { role: userRole, level: userLevel, username: actor }) ||
            String(doc.approved_by_username || "").toLowerCase() === actor.toLowerCase()
          );
        }
        return false;
      })
      .map((doc) => ({
        ...doc,
        placements: parsePlacementsJson(doc.placements_json),
        source_pdf_url: doc.source_pdf_asset_id ? `/api/media/${doc.source_pdf_asset_id}` : null,
        final_pdf_url: doc.final_pdf_asset_id ? `/api/media/${doc.final_pdf_asset_id}` : null,
        can_current_user_approve:
          doc.status === "PENDING_APPROVAL" &&
          checkCanUserApproveStampedDoc(doc, { role: userRole, level: userLevel, username: actor }),
      }));

    res.json({ success: true, data: visible });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load stamped documents." });
  }
});

// 4. Get Single Stamped Document
stampRouter.get("/api/stamps/documents/:id", requireAuth, (req, res) => {
  try {
    ensureStampTables();
    const authReq = req as AuthenticatedRequest;
    const actor = getActor(req);
    const userRole = authReq.userRole || authReq.user?.role || "STAFF";
    const userLevel = authReq.userLevel || authReq.user?.level || "STAFF";

    const doc = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(req.params.id) as any;
    if (!doc) {
      return res.status(404).json({ error: "Stamped document not found." });
    }

    const isCreator = String(doc.created_by_username || "").toLowerCase() === actor.toLowerCase();
    const canApprove = checkCanUserApproveStampedDoc(doc, {
      role: userRole,
      level: userLevel,
      username: actor,
    });
    if (doc.status === "DRAFT" && !isCreator && !isFcBodRole(userRole, userLevel)) {
      return res.status(403).json({ error: "Forbidden: Private stamped draft." });
    }

    res.json({
      success: true,
      data: {
        ...doc,
        placements: parsePlacementsJson(doc.placements_json),
        source_pdf_url: doc.source_pdf_asset_id ? `/api/media/${doc.source_pdf_asset_id}` : null,
        final_pdf_url: doc.final_pdf_asset_id ? `/api/media/${doc.final_pdf_asset_id}` : null,
        can_current_user_approve: doc.status === "PENDING_APPROVAL" && canApprove,
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to load stamped document." });
  }
});

// 5. Create Direct or Draft/Pending Stamped Document
stampRouter.post("/api/stamps/documents", requireAuth, async (req, res) => {
  try {
    ensureStampTables();
    const authReq = req as AuthenticatedRequest;
    const actor = getActor(req);
    const actorName = authReq.user?.name || actor;

    const schema = z.object({
      title: z.string().trim().min(1).max(160),
      stamp_type: z.enum(["DIRECT", "AUTHORIZED"]),
      submit_for_approval: z.boolean().optional().default(false),
      save_as_draft: z.boolean().optional().default(false),
      source_pdf_asset_id: z.string().min(1).max(120),
      source_pdf_filename: z.string().max(180).optional(),
      page_count: z.number().int().min(1).max(500).default(1),
      placements: z.array(placementSchema).min(1),
      target_auth_role: z.string().max(64).optional().default("FINANCE_MANAGER"),
      target_auth_dept: z.string().max(64).optional(),
      source_workspace_doc_id: z.string().max(120).optional(),
      source_workspace_doc_code: z.string().max(80).optional(),
    });

    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid stamped document payload. Ensure a PDF and at least one stamp placement are provided." });
    }
    const body = parsed.data;

    const sourceBuf = loadPdfBufferByAssetId(body.source_pdf_asset_id);
    if (!sourceBuf) {
      return res.status(400).json({ error: "Uploaded PDF asset could not be located." });
    }

    const id = `STPDOC-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const docCode = nextStampDocumentCode();
    const targetRole = normalizeWorkflowRoleToken(body.target_auth_role || "FINANCE_MANAGER");
    const targetDept = body.target_auth_dept
      ? normalizeDepartmentToRole(body.target_auth_dept)
      : resolveDeptFromTargetRole(targetRole);

    let status: string = "DIRECT_COMPLETED";
    if (body.save_as_draft) {
      status = "DRAFT";
    } else if (body.stamp_type === "AUTHORIZED") {
      status = body.submit_for_approval ? "PENDING_APPROVAL" : "DRAFT";
    }

    let finalAssetId: string | null = null;
    if (body.stamp_type === "DIRECT" && status === "DIRECT_COMPLETED") {
      const flattened = await flattenStampedPdfBuffer({
        sourcePdfBuffer: sourceBuf,
        placements: body.placements as StampPlacement[],
        mode: "DIRECT",
        documentCode: docCode,
        actorName,
      });
      finalAssetId = saveBinaryToMediaAssets({
        buffer: flattened.buffer,
        filename: `${docCode}_stamped.pdf`,
        mimeType: "application/pdf",
        prefix: "stamp_final_pdf",
      });
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO stamped_documents (
        id, document_code, title, stamp_type, status,
        source_pdf_asset_id, source_pdf_filename, final_pdf_asset_id, page_count,
        placements_json, target_auth_role, target_auth_dept,
        created_by_username, created_by_name,
        workflow_step_index, workflow_total_steps, workflow_current_role, step_started_at,
        source_workspace_doc_id, source_workspace_doc_code,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      docCode,
      body.title,
      body.stamp_type,
      status,
      body.source_pdf_asset_id,
      body.source_pdf_filename || "document.pdf",
      finalAssetId,
      body.page_count,
      JSON.stringify(body.placements),
      targetRole,
      targetDept,
      actor,
      actorName,
      0,
      1,
      body.stamp_type === "AUTHORIZED" ? targetRole : status === "DRAFT" ? "DRAFT" : "COMPLETED",
      status === "PENDING_APPROVAL" ? nowIso : null,
      body.source_workspace_doc_id || null,
      body.source_workspace_doc_code || null,
      nowIso,
      nowIso,
    );

    if (body.source_workspace_doc_id) {
      syncWorkspaceDocumentFromStamp({
        workspaceDocId: body.source_workspace_doc_id,
        stampId: id,
        stampDocCode: docCode,
        stampStatus: status,
        finalPdfAssetId: finalAssetId,
        actorUsername: actor,
        actorRole: authReq.userRole || "STAFF",
        nowIso,
      });
    }

    if (status === "PENDING_APPROVAL") {
      ensureWorkflowApprovalRecord({
        documentType: "Stamped Document",
        documentId: id,
        documentNumber: docCode,
        documentTitle: body.title,
        department: targetDept,
        amount: 0,
        createdAt: nowIso,
        forcedRoles: [targetRole],
      });
      outboxService.enqueue(db, "stamped_documents", id, "UPSERT", {
        document_code: docCode,
        title: body.title,
        target_auth_role: targetRole,
        created_by: actor,
      });
    }

    const saved = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(id) as any;
    res.json({
      success: true,
      data: {
        ...saved,
        placements: parsePlacementsJson(saved.placements_json),
        source_pdf_url: `/api/media/${saved.source_pdf_asset_id}`,
        final_pdf_url: saved.final_pdf_asset_id ? `/api/media/${saved.final_pdf_asset_id}` : null,
      },
    });
  } catch (err: any) {
    console.error("[StampRoutes] Create error:", err);
    res.status(500).json({ error: err?.message || "Failed to save stamped document." });
  }
});

// 6. Update Draft, Revision, Direct Completed, or Pending Approval Document (Re-edit & Re-flatten)
stampRouter.put("/api/stamps/documents/:id", requireAuth, async (req, res) => {
  try {
    ensureStampTables();
    const authReq = req as AuthenticatedRequest;
    const actor = getActor(req);
    const actorName = authReq.user?.name || actor;
    const existing = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(req.params.id) as any;
    if (!existing) {
      return res.status(404).json({ error: "Stamped document not found." });
    }
    if (existing.status === "APPROVED") {
      return res.status(400).json({
        error: "QRSig Approved documents are cryptographically sealed. Create a Revision Copy instead.",
      });
    }
    if (!["DRAFT", "REVISION_REQUIRED", "DIRECT_COMPLETED", "PENDING_APPROVAL"].includes(existing.status)) {
      return res.status(400).json({ error: `Cannot edit document in status '${existing.status}'.` });
    }
    if (
      String(existing.created_by_username).toLowerCase() !== actor.toLowerCase() &&
      !isFcBodRole(authReq.userRole, authReq.userLevel)
    ) {
      return res.status(403).json({ error: "Forbidden: Only the document creator or FC can modify this document." });
    }

    const schema = z.object({
      title: z.string().trim().min(1).max(160).optional(),
      stamp_type: z.enum(["DIRECT", "AUTHORIZED"]).optional(),
      placements: z.array(placementSchema).min(1).optional(),
      target_auth_role: z.string().max(64).optional(),
      submit_for_approval: z.boolean().optional(),
      save_as_draft: z.boolean().optional(),
      finalize_direct: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid update payload." });
    }

    const nextTitle = parsed.data.title || existing.title;
    const effectiveStampType: "DIRECT" | "AUTHORIZED" =
      ["DRAFT", "REVISION_REQUIRED"].includes(existing.status) && parsed.data.stamp_type
        ? parsed.data.stamp_type
        : existing.stamp_type;

    const nextPlacementsArr = (parsed.data.placements || parsePlacementsJson(existing.placements_json)) as StampPlacement[];
    const nextPlacements = JSON.stringify(nextPlacementsArr);
    const nextRole = normalizeWorkflowRoleToken(
      parsed.data.target_auth_role || existing.target_auth_role || "FINANCE_MANAGER",
    );
    const nextDept = resolveDeptFromTargetRole(nextRole, existing.target_auth_dept);
    const nowIso = new Date().toISOString();

    let nextStatus = existing.status;
    let nextFinalAssetId: string | null = existing.final_pdf_asset_id || null;

    if (parsed.data.save_as_draft) {
      nextStatus = "DRAFT";
      if (effectiveStampType === "DIRECT") {
        nextFinalAssetId = null;
      }
    } else if (effectiveStampType === "DIRECT") {
      if (parsed.data.finalize_direct || existing.status === "DIRECT_COMPLETED" || !parsed.data.save_as_draft) {
        const sourceBuf = loadPdfBufferByAssetId(existing.source_pdf_asset_id);
        if (!sourceBuf) {
          return res.status(404).json({ error: "Clean source PDF binary could not be located." });
        }
        const flattened = await flattenStampedPdfBuffer({
          sourcePdfBuffer: sourceBuf,
          placements: nextPlacementsArr,
          mode: "DIRECT",
          documentCode: existing.document_code,
          actorName,
        });
        nextFinalAssetId = saveBinaryToMediaAssets({
          buffer: flattened.buffer,
          filename: `${existing.document_code}_stamped.pdf`,
          mimeType: "application/pdf",
          prefix: "stamp_final_pdf",
        });
        nextStatus = "DIRECT_COMPLETED";
      }
    } else {
      if (parsed.data.submit_for_approval) {
        nextStatus = "PENDING_APPROVAL";
      } else if (existing.status === "PENDING_APPROVAL") {
        nextStatus = "PENDING_APPROVAL";
      }
    }

    db.prepare(
      `UPDATE stamped_documents
       SET title = ?, stamp_type = ?, placements_json = ?, target_auth_role = ?, target_auth_dept = ?,
           status = ?, final_pdf_asset_id = ?, workflow_current_role = ?, step_started_at = COALESCE(step_started_at, ?),
           revision_note = CASE WHEN ? = 'PENDING_APPROVAL' THEN NULL ELSE revision_note END,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      nextTitle,
      effectiveStampType,
      nextPlacements,
      nextRole,
      nextDept,
      nextStatus,
      nextFinalAssetId,
      effectiveStampType === "AUTHORIZED" ? nextRole : nextStatus === "DRAFT" ? "DRAFT" : "COMPLETED",
      nextStatus === "PENDING_APPROVAL" ? nowIso : null,
      nextStatus,
      nowIso,
      existing.id,
    );

    if (nextStatus === "PENDING_APPROVAL") {
      ensureWorkflowApprovalRecord({
        documentType: "Stamped Document",
        documentId: existing.id,
        documentNumber: existing.document_code,
        documentTitle: nextTitle,
        department: nextDept,
        amount: 0,
        createdAt: nowIso,
        forcedRoles: [nextRole],
      });
    } else if (nextStatus === "DRAFT" && existing.status === "PENDING_APPROVAL") {
      db.prepare(
        `UPDATE workflow_approvals SET status = 'DRAFT', updated_at = ? WHERE document_type = 'Stamped Document' AND document_id = ?`,
      ).run(nowIso, existing.id);
    }

    if (existing.source_workspace_doc_id) {
      syncWorkspaceDocumentFromStamp({
        workspaceDocId: existing.source_workspace_doc_id,
        stampId: existing.id,
        stampDocCode: existing.document_code,
        stampStatus: nextStatus,
        finalPdfAssetId: nextFinalAssetId,
        actorUsername: actor,
        actorRole: authReq.userRole || "STAFF",
        nowIso,
      });
    }

    const updated = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(existing.id) as any;
    res.json({
      success: true,
      data: {
        ...updated,
        placements: parsePlacementsJson(updated.placements_json),
        source_pdf_url: `/api/media/${updated.source_pdf_asset_id}`,
        final_pdf_url: updated.final_pdf_asset_id ? `/api/media/${updated.final_pdf_asset_id}` : null,
      },
    });
  } catch (err: any) {
    console.error("[StampRoutes] Update error:", err);
    res.status(500).json({ error: err?.message || "Failed to update stamped document." });
  }
});

// 6B. Clone Approved (or Completed) Document into Editable Revision Draft
stampRouter.post("/api/stamps/documents/:id/clone-revision", requireAuth, (req, res) => {
  try {
    ensureStampTables();
    const authReq = req as AuthenticatedRequest;
    const actor = getActor(req);
    const actorName = authReq.user?.name || actor;
    const existing = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(req.params.id) as any;
    if (!existing) {
      return res.status(404).json({ error: "Stamped document not found." });
    }

    const newId = `STPDOC-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const newCode = nextStampDocumentCode();
    const nowIso = new Date().toISOString();
    const baseTitle = String(existing.title || "Document").replace(/\s*\(Revision(?:\s*\d+)?\)$/i, "");
    const newTitle = `${baseTitle} (Revision)`;

    db.prepare(
      `INSERT INTO stamped_documents (
        id, document_code, title, stamp_type, status,
        source_pdf_asset_id, source_pdf_filename, final_pdf_asset_id, page_count,
        placements_json, target_auth_role, target_auth_dept,
        created_by_username, created_by_name,
        workflow_step_index, workflow_total_steps, workflow_current_role,
        source_workspace_doc_id, source_workspace_doc_code,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'DRAFT', ?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, 1, 'DRAFT', ?, ?, ?, ?)`,
    ).run(
      newId,
      newCode,
      newTitle,
      existing.stamp_type || "AUTHORIZED",
      existing.source_pdf_asset_id,
      existing.source_pdf_filename || `${newCode}.pdf`,
      existing.page_count || 1,
      existing.placements_json || "[]",
      existing.target_auth_role || "FINANCE_MANAGER",
      existing.target_auth_dept || "FINANCE",
      actor,
      actorName,
      existing.source_workspace_doc_id || null,
      existing.source_workspace_doc_code || null,
      nowIso,
      nowIso,
    );

    const cloned = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(newId) as any;
    res.json({
      success: true,
      data: {
        ...cloned,
        placements: parsePlacementsJson(cloned.placements_json),
        source_pdf_url: `/api/media/${cloned.source_pdf_asset_id}`,
        final_pdf_url: null,
      },
    });
  } catch (err: any) {
    console.error("[StampRoutes] Clone revision error:", err);
    res.status(500).json({ error: err?.message || "Failed to create editable revision draft." });
  }
});

// 6C. Stateless Live Flattened PDF Preview Stream (no DB side-effects)
stampRouter.post("/api/stamps/preview", requireAuth, async (req, res) => {
  try {
    ensureStampTables();
    const authReq = req as AuthenticatedRequest;
    const actorName = authReq.user?.name || getActor(req);

    const schema = z.object({
      source_pdf_asset_id: z.string().min(1).max(120),
      stamp_type: z.enum(["DIRECT", "AUTHORIZED"]).default("DIRECT"),
      document_code: z.string().max(80).optional(),
      placements: z.array(placementSchema).default([]),
    });

    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid preview request payload." });
    }

    const sourceBuf = loadPdfBufferByAssetId(parsed.data.source_pdf_asset_id);
    if (!sourceBuf) {
      return res.status(404).json({ error: "Source PDF asset not found." });
    }

    const flattened = await flattenStampedPdfBuffer({
      sourcePdfBuffer: sourceBuf,
      placements: parsed.data.placements as StampPlacement[],
      mode: parsed.data.stamp_type === "AUTHORIZED" ? "DRAFT" : "DIRECT",
      documentCode: parsed.data.document_code || "PREVIEW",
      actorName,
    });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Cache-Control", "no-store");
    return res.send(flattened.buffer);
  } catch (err: any) {
    console.error("[StampRoutes] Live preview error:", err);
    res.status(500).json({ error: err?.message || "Failed to generate PDF preview." });
  }
});

// 7. Helper to execute final Daily PIN + Ed25519 QRSig Authorization & PDF Flattening
export async function finalizeStampedDocumentWithQrSig(params: {
  docId: string;
  approverUsername: string;
  approverName: string;
  approverRole: string;
  approverLevel: string;
  pin: string;
}): Promise<{ ok: boolean; statusCode?: number; error?: string; doc?: any }> {
  ensureStampTables();
  const doc = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(params.docId) as any;
  if (!doc) {
    return { ok: false, statusCode: 404, error: "Stamped document not found." };
  }
  if (doc.status !== "PENDING_APPROVAL") {
    return {
      ok: false,
      statusCode: 400,
      error: `Only PENDING_APPROVAL documents can be authorized (current: ${doc.status}).`,
    };
  }
  if (
    !checkCanUserApproveStampedDoc(doc, {
      role: params.approverRole,
      level: params.approverLevel,
      username: params.approverUsername,
    })
  ) {
    return {
      ok: false,
      statusCode: 403,
      error: `Forbidden: Role '${params.approverRole}' (${params.approverLevel}) is not authorized for target '${doc.target_auth_role}'.`,
    };
  }

  if (!params.pin || !isValidDailyAuthKey(params.approverUsername, params.pin.trim())) {
    return {
      ok: false,
      statusCode: 400,
      error: "Invalid 6-digit Daily Auth PIN. Please verify your active PIN in profile settings.",
    };
  }

  const nowIso = new Date().toISOString();
  const qrsig = signDocumentQrSig({
    signerIdentifier: params.approverUsername,
    docType: "STAMPED_DOCUMENT",
    docId: doc.id,
    docRef: doc.document_code,
    slot: "AUTHORIZER",
    issuedAt: nowIso,
  });

  if (!qrsig) {
    return { ok: false, statusCode: 500, error: "Failed to generate Ed25519 QRSig signature." };
  }

  const sourceBuf = loadPdfBufferByAssetId(doc.source_pdf_asset_id);
  if (!sourceBuf) {
    return { ok: false, statusCode: 404, error: "Source PDF binary missing from storage." };
  }

  const placements = parsePlacementsJson(doc.placements_json);
  const flattened = await flattenStampedPdfBuffer({
    sourcePdfBuffer: sourceBuf,
    placements,
    mode: "APPROVED",
    documentCode: doc.document_code,
    actorName: doc.created_by_name || doc.created_by_username,
    qrsigToken: qrsig.token,
    qrsigKid: qrsig.signer.kid,
    approverName: params.approverName,
    approverRole: params.approverRole,
    approvedAt: nowIso,
  });

  const finalAssetId = saveBinaryToMediaAssets({
    buffer: flattened.buffer,
    filename: `${doc.document_code}_QRSIG_SIGNED.pdf`,
    mimeType: "application/pdf",
    prefix: "stamp_final_pdf",
  });

  db.transaction(() => {
    db.prepare(
      `UPDATE stamped_documents
       SET status = 'APPROVED',
           final_pdf_asset_id = ?,
           approved_by_username = ?,
           approved_by_name = ?,
           approved_by_role = ?,
           approved_at = ?,
           qrsig_token = ?,
           qrsig_kid = ?,
           workflow_step_index = 1,
           workflow_total_steps = 1,
           workflow_current_role = 'COMPLETED',
           revision_note = NULL,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      finalAssetId,
      params.approverUsername,
      params.approverName,
      params.approverRole,
      nowIso,
      qrsig.token,
      qrsig.signer.kid,
      nowIso,
      doc.id,
    );

    const existingWfaRow = db
      .prepare("SELECT approved_steps_json, current_step_role FROM workflow_approvals WHERE document_type = 'Stamped Document' AND document_id = ?")
      .get(doc.id) as { approved_steps_json?: string; current_step_role?: string } | undefined;
    let existingSteps: any[] = [];
    try {
      existingSteps = JSON.parse(existingWfaRow?.approved_steps_json || "[]");
    } catch {}
    if (!Array.isArray(existingSteps) || existingSteps.length === 0) {
      existingSteps = [
        {
          step_index: 0,
          required_role: existingWfaRow?.current_step_role || doc.target_auth_role || "MANAGER",
          approved_by_username: params.approverUsername,
          approved_by_name: params.approverName,
          approved_by_role: params.approverRole,
          approved_by_level: params.approverLevel,
          approved_at: nowIso,
          note: `Authorized via Daily Auth PIN & Ed25519 QRSig (${qrsig.signer.kid})`,
          via_escalation: Boolean(doc.escalated_to),
        },
      ];
    }

    db.prepare(
      `UPDATE workflow_approvals
       SET status = 'APPROVED',
           approved_steps_json = ?,
           current_step_index = 1,
           completed_at = ?,
           updated_at = ?
       WHERE document_type = 'Stamped Document' AND document_id = ?`,
    ).run(JSON.stringify(existingSteps), nowIso, nowIso, doc.id);

    db.prepare(
      `INSERT INTO workflow_audit_logs (id, username, action, target_type, target_id, changes)
       VALUES (?, ?, 'STAMP_QRSIG_AUTHORIZE', 'STAMPED_DOCUMENT', ?, ?)`,
    ).run(
      crypto.randomUUID(),
      params.approverUsername,
      doc.document_code,
      JSON.stringify({
        doc_id: doc.id,
        qrsig_kid: qrsig.signer.kid,
        final_pdf_asset_id: finalAssetId,
      }),
    );
  })();

  if (doc.source_workspace_doc_id) {
    syncWorkspaceDocumentFromStamp({
      workspaceDocId: doc.source_workspace_doc_id,
      stampId: doc.id,
      stampDocCode: doc.document_code,
      stampStatus: "APPROVED",
      finalPdfAssetId: finalAssetId,
      actorUsername: params.approverUsername,
      actorRole: params.approverRole,
      nowIso,
    });
  }

  outboxService.enqueue(db, "stamped_documents", doc.id, "UPSERT", {
    document_code: doc.document_code,
    approved_by: params.approverUsername,
    qrsig_kid: qrsig.signer.kid,
  });

  const updated = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(doc.id) as any;
  return {
    ok: true,
    doc: {
      ...updated,
      placements: parsePlacementsJson(updated.placements_json),
      source_pdf_url: `/api/media/${updated.source_pdf_asset_id}`,
      final_pdf_url: `/api/media/${updated.final_pdf_asset_id}`,
    },
  };
}

// 8. Authorize Type 2 Draft with Daily PIN -> Color Stamp + Ed25519 QRSig Final PDF
stampRouter.post("/api/stamps/documents/:id/authorize", requireAuth, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const actor = getActor(req);
    const actorName = authReq.user?.name || actor;
    const userRole = authReq.userRole || authReq.user?.role || "STAFF";
    const userLevel = authReq.userLevel || authReq.user?.level || "STAFF";
    const pin = String(req.body?.pin || req.body?.authPin || "").trim();

    const result = await finalizeStampedDocumentWithQrSig({
      docId: req.params.id,
      approverUsername: actor,
      approverName: actorName,
      approverRole: userRole,
      approverLevel: userLevel,
      pin,
    });

    if (!result.ok) {
      return res.status(result.statusCode || 400).json({ error: result.error });
    }

    res.json({
      success: true,
      message: `Document ${result.doc.document_code} authorized with Ed25519 QRSig and finalized.`,
      data: result.doc,
    });
  } catch (err: any) {
    console.error("[StampRoutes] Authorize error:", err);
    res.status(500).json({ error: err?.message || "Failed to authorize stamped document." });
  }
});

// 9. Return Type 2 Pending Document for Revision
stampRouter.post("/api/stamps/documents/:id/revise", requireAuth, (req, res) => {
  try {
    ensureStampTables();
    const authReq = req as AuthenticatedRequest;
    const actor = getActor(req);
    const userRole = authReq.userRole || authReq.user?.role || "STAFF";
    const userLevel = authReq.userLevel || authReq.user?.level || "STAFF";

    const doc = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(req.params.id) as any;
    if (!doc) return res.status(404).json({ error: "Stamped document not found." });
    if (doc.status !== "PENDING_APPROVAL") {
      return res.status(400).json({ error: "Only pending documents can be returned for revision." });
    }
    if (!checkCanUserApproveStampedDoc(doc, { role: userRole, level: userLevel, username: actor })) {
      return res.status(403).json({ error: "Forbidden: Not authorized to revise this document." });
    }

    const note = String(req.body?.revision_note || req.body?.note || "").trim();
    if (!note) {
      return res.status(400).json({ error: "Revision note is required." });
    }

    const nowIso = new Date().toISOString();
    db.transaction(() => {
      db.prepare(
        `UPDATE stamped_documents
         SET status = 'REVISION_REQUIRED', revision_note = ?, updated_at = ?
         WHERE id = ?`,
      ).run(note, nowIso, doc.id);

      db.prepare(
        `UPDATE workflow_approvals
         SET status = 'REVISION', updated_at = ?
         WHERE document_type = 'Stamped Document' AND document_id = ?`,
      ).run(nowIso, doc.id);
    })();

    res.json({ success: true, message: "Document returned to creator for revision." });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to return document for revision." });
  }
});

// 10. Download Stamped PDF (handles Type 2 DRAFT grayscale+DRAFT watermark preview vs APPROVED official color+QRsig PDF)
stampRouter.get("/api/stamps/documents/:id/download", requireAuth, async (req, res) => {
  try {
    ensureStampTables();
    const doc = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(req.params.id) as any;
    if (!doc) return res.status(404).json({ error: "Stamped document not found." });

    if (doc.final_pdf_asset_id && (doc.status === "APPROVED" || doc.status === "DIRECT_COMPLETED")) {
      const finalBuf = loadPdfBufferByAssetId(doc.final_pdf_asset_id);
      if (finalBuf) {
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${doc.document_code}_${doc.status}.pdf"`,
        );
        return res.send(finalBuf);
      }
    }

    // Generate on-demand DRAFT grayscale preview PDF with DRAFT remark
    const sourceBuf = loadPdfBufferByAssetId(doc.source_pdf_asset_id);
    if (!sourceBuf) return res.status(404).json({ error: "Source PDF missing." });

    const placements = parsePlacementsJson(doc.placements_json);
    const flattened = await flattenStampedPdfBuffer({
      sourcePdfBuffer: sourceBuf,
      placements,
      mode: doc.status === "APPROVED" ? "APPROVED" : doc.stamp_type === "DIRECT" ? "DIRECT" : "DRAFT",
      documentCode: doc.document_code,
      actorName: doc.created_by_name || doc.created_by_username,
      qrsigToken: doc.qrsig_token,
      qrsigKid: doc.qrsig_kid,
      approverName: doc.approved_by_name,
      approverRole: doc.approved_by_role,
      approvedAt: doc.approved_at,
    });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${doc.document_code}_${doc.status}.pdf"`,
    );
    return res.send(flattened.buffer);
  } catch (err: any) {
    console.error("[StampRoutes] Download error:", err);
    res.status(500).json({ error: err?.message || "Failed to export stamped PDF." });
  }
});

// 11. Delete Draft / Completed Record
stampRouter.delete("/api/stamps/documents/:id", requireAuth, (req, res) => {
  try {
    ensureStampTables();
    const authReq = req as AuthenticatedRequest;
    const actor = getActor(req);
    const doc = db.prepare("SELECT * FROM stamped_documents WHERE id = ?").get(req.params.id) as any;
    if (!doc) return res.status(404).json({ error: "Document not found." });
    if (
      String(doc.created_by_username).toLowerCase() !== actor.toLowerCase() &&
      !isFcBodRole(authReq.userRole, authReq.userLevel)
    ) {
      return res.status(403).json({ error: "Forbidden." });
    }
    db.prepare("DELETE FROM workflow_approvals WHERE document_type = 'Stamped Document' AND document_id = ?").run(doc.id);
    db.prepare("DELETE FROM stamped_documents WHERE id = ?").run(doc.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Failed to delete document." });
  }
});
